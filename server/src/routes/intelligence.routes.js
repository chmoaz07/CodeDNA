
const express = require('express');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { intakeRoster } = require('../services/VivaV3/roster');
const { VivaError } = require('../services/VivaV3/policy');
const multer = require('multer');
const mongoose = require('mongoose');
const rateLimit = require('express-rate-limit');
const Job = require('../models/IntelligenceJob.model');
const { protect, restrictTo } = require('../middleware/auth.middleware');
const { canonicalRepository } = require('../services/ProjectIntelligence/acquisition');
const jobs = require('../services/ProjectIntelligence/jobs');
const automation = require('../services/Reasoning/automationPolicy');
const { intakeLimits } = require('../services/ProjectIntelligence/policy');
const { redactModelInput } = require('../utils/modelPrivacy');
const { DIMENSIONS, SEVERITIES, OUTCOMES } = require('../services/ProjectQuality/registry');
const { compareReviewFindings, groupKey, guidance, isReviewFinding, reviewBrief } = require('../services/ProjectQuality/review');

const router = express.Router();
const readRate = rateLimit({ windowMs: 60_000, max: 180 });
const submitRate = rateLimit({ windowMs: 60_000, max: 10 });
const baseSelect = 'title state phase attempt createdAt finishedAt error';
const headerFields = Object.fromEntries(baseSelect.split(' ').concat(
  ['schemaVersion', 'snapshotId', 'compatibility', 'coverage', 'topology', 'processing', 'sourceIdentity', 'entities.kind'].map((name) => 'result.' + name)
).concat('quality.analysisStatus','automation.state','automation.step','automation.classification','automation.externalBlocked','automation.consentRevoked','automation.reason','automation.issues').map((name) => [name, 1]));
let uploads = 0;

router.use(protect, restrictTo('evaluator'), readRate);

function reject(res, status, code, message) {
  return res.status(status).json({ success: false, code, message });
}

function summary(job) {
  const { _id, title, state, phase, attempt, createdAt, finishedAt, error, result, quality } = job;
  return { id: _id, title, state, phase, attempt, createdAt, finishedAt, error,
    automation:job.automation ? {
      state:job.automation.state,
      step:job.automation.step,
      classification:job.automation.classification || 'UNKNOWN',
      externalBlocked:Boolean(job.automation.externalBlocked),
      consentRevoked:Boolean(job.automation.consentRevoked),
      reason:job.automation.reason || null,
      issues:job.automation.issues || {}
    } : null,
    intelligence: result && {
      schemaVersion: result.schemaVersion, snapshotId: result.snapshotId, compatibility: result.compatibility,
      coverage: result.coverage, topology: result.topology, processing: result.processing, sourceIdentity: result.sourceIdentity,
      qualityStatus: quality?.analysisStatus || null,
      readiness: {
        schema:'codedna.project-readiness/1',
        detected:{frontend:[...new Set(result.topology?.packages?.flatMap(p=>p.frameworks||[])||[])],
          express:Boolean(result.compatibility?.layers?.backend?.length),mongo:Boolean(result.compatibility?.layers?.database?.length)},
        scope:result.compatibility?.status,
        parsing:{parsed:result.coverage?.parsed,eligible:result.coverage?.parseEligible},
        integration:result.compatibility?.integration,
        quality:quality?.analysisStatus||'UNAVAILABLE',
        standardizedViva:require('../services/VivaV3/questions').standardReady(result,quality)?'SOURCE_ELIGIBLE':'EVIDENCE_REQUIRED',
        limitedViva:require('../services/VivaV3/questions').limitedReady(result,quality)?'EVIDENCE_LIMITED_AVAILABLE':'UNAVAILABLE',
        finalReport:'INDIVIDUAL_ASSESSMENT_REQUIRED'
      }
    }
  };
}

function upload(req, res, next) {
  if (!jobs.enabled()) return reject(res, 503, 'INTAKE_DISABLED', 'New intake is disabled in this deployment.');
  if (uploads >= 2) return reject(res, 429, 'INTAKE_BUSY', 'Source uploads are busy. Try again shortly.');
  const limits = intakeLimits();
  uploads++;
  const receive = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => {
        const root = jobs.root();
        fs.promises.mkdir(root, { recursive: true, mode: 0o700 })
          .then(() => fs.promises.lstat(root))
          .then((entry) => {
            if (!entry.isDirectory() || entry.isSymbolicLink()) throw new Error('INTAKE_STORAGE_UNAVAILABLE');
            cb(null, root);
          })
          .catch(cb);
      },
      filename: (_req, _file, cb) => cb(null, crypto.randomUUID() + '.zip')
    }),
    limits: { fileSize: limits.archiveBytes, files: 1, fields: 4, parts: 5, fieldSize: 16384 },
    fileFilter: (_req, file, cb) => {
      if (/\.zip$/i.test(file.originalname)) return cb(null, true);
      return cb(new Error('ZIP_REQUIRED'));
    }
  }).single('codebase');
  let released = false;
  const release = () => {
    if (!released) { released = true; uploads--; }
  };
  const onAbort = () => {
    release();
    void jobs.releaseFile(req.file?.filename);
  };
  req.once('aborted', onAbort);
  receive(req, res, (error) => {
    release();
    req.off('aborted', onAbort);
    if (req.aborted) return void jobs.releaseFile(req.file?.filename);
    if (!error) return next();
    if (error.code === 'LIMIT_FILE_SIZE') return reject(res, 413, 'ARCHIVE_LIMIT', 'The ZIP exceeds the upload limit.');
    return reject(res, 400, 'UPLOAD_INVALID', 'Submit one ZIP file or one public GitHub repository URL.');
  });
}

async function fileDigest(file) {
  const hash = crypto.createHash('sha256');
  for await (const slice of fs.createReadStream(file)) hash.update(slice);
  return hash.digest('hex');
}

router.get('/processing-options', (_req, res) => res.json(automation.capabilities()));
router.post('/', submitRate, upload, async (req, res, next) => {
  let transferred = false;
  try {
    const supplied = req.body?.gitUrl;
    const repository = canonicalRepository(supplied);
    if ((req.file && supplied) || (!req.file && !repository)) {
      return reject(res, 400, 'INVALID_SOURCE', 'Choose one ZIP archive or enter a public HTTPS GitHub repository URL.');
    }
    const key = req.get('Idempotency-Key');
    if (key && !/^[a-z0-9_.-]{8,100}$/i.test(key)) return reject(res, 400, 'INVALID_KEY', 'The submission key is invalid.');
    const label = req.body?.displayName;
    if (label !== undefined && (typeof label !== 'string' || label.length > 100 || /[\x00-\x1f]/.test(label))) return reject(res, 400, 'INVALID_TITLE', 'Use a project name up to 100 characters.');
    const title = label?.trim() ? redactModelInput(label.trim()) : req.file ? redactModelInput(path.basename(req.file.originalname)).slice(0, 160) : repository.slug;
    const source = req.file ? {
      type: 'zip', fileId: req.file.filename, requestHash: await fileDigest(req.file.path)
    } : { type: 'github', url: repository.url, requestHash: repository.slug };
    const suppliedRoster = intakeRoster(req.body?.participants);
    const classification = automation.intakeMode(req.body?.processing,source,suppliedRoster.length > 0);
    const roster = classification === 'SYNTHETIC_TEST'
      ? (suppliedRoster.length > 0 && automation.demoModeEnabled()
          ? suppliedRoster.map((entry) => ({ ...entry, demo: true }))
          : [{name:'Demo participant',registration:'DEMO-01',key:'demo-01',demo:true}])
      : suppliedRoster;
    const rosterRequestHash = roster.length ? crypto.createHash('sha256')
      .update(JSON.stringify(roster.map(({name,registration})=>[name,registration]))).digest('hex') : undefined;
    const conditions = { owner: req.user._id, idempotencyKey: key };
    const existing = key ? await Job.findOne(conditions).select("+rosterRequestHash") : null;
    const existingResponse = (job) => job.source.requestHash === source.requestHash && job.source.type === source.type &&
      job.rosterRequestHash === rosterRequestHash && (job.automation?.classification || 'UNKNOWN') === classification
      ? res.status(202).json({ success: true, job: summary(job) })
      : reject(res, 409, 'IDEMPOTENCY_CONFLICT', 'The submission key is already used for a different project.');
    if (existing) return existingResponse(existing);
    const queued = await Job.countDocuments({ state: { $in: ['QUEUED', 'RUNNING'] } });
    if (queued >= intakeLimits().backlog) return reject(res, 429, 'QUEUE_FULL', 'The analysis queue is full. Try again shortly.');
    let job;
    try {
      job = await Job.create({ owner:req.user._id,source,title,roster,rosterRequestHash,idempotencyKey:key || undefined,
        automation:{classification,state:'PENDING',step:0,nextAt:new Date()} });
    } catch (error) {
      const duplicate = key && error.code === 11000 && await Job.findOne(conditions).select("+rosterRequestHash");
      if (duplicate) return existingResponse(duplicate);
      throw error;
    }
    transferred = true;
    jobs.start();
    return res.status(202).json({ success: true, job: summary(job) });
  } catch (error) {
    if (error instanceof VivaError) return reject(res,error.status,error.code,error.message);
    next(error);
  } finally {
    if (!transferred) await jobs.releaseFile(req.file?.filename);
  }
});

router.get('/', async (req, res, next) => {
  try {
    const filter = { owner: req.user._id };
    const search = req.query.search;
    if (search !== undefined) {
      if (typeof search !== 'string' || search.length > 120) return reject(res, 400, 'INVALID_SEARCH', 'Use a shorter project title.');
      filter.title = { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
    }
    const cursor = req.query.before;
    if (cursor !== undefined) {
      if (typeof cursor !== 'string' || !mongoose.isObjectIdOrHexString(cursor)) return reject(res, 400, 'INVALID_ID', 'The list cursor is invalid.');
      filter._id = { $lt: cursor };
    }
    const found = await Job.find(filter).select(baseSelect + ' source.type result.compatibility.stack result.sourceIdentity.type').sort({ _id: -1 }).limit(21).lean();
    const items = found.slice(0, 20);
    return res.json({ success: true, projects: items.map(job => ({...summary({...job,result:undefined}),stack:job.result?.compatibility?.stack || null,sourceType:job.source?.type || job.result?.sourceIdentity?.type || null})), nextCursor: found.length > 20 ? items.at(-1)._id : null });
  } catch (error) { next(error); }
});

router.param('id', (req, res, next, value) => {
  if (!mongoose.isObjectIdOrHexString(value)) return reject(res, 400, 'INVALID_ID', 'The project identifier is invalid.');
  req.intelligenceScope = { _id: value, owner: req.user._id };
  next();
});

router.get('/:id', async (req, res, next) => {
  try {
    const [job] = await Job.aggregate([
      { $match: { _id: new mongoose.Types.ObjectId(req.params.id), owner: req.user._id } },
      { $project: headerFields }
    ]);
    if (!job) return reject(res, 404, 'PROJECT_NOT_FOUND', 'Project intelligence was not found.');
    return res.json({ success: true, job: summary(job) });
  } catch (error) { next(error); }
});

const COLLECTIONS = { entities: 'entities', flows: 'featureFlows', files: 'manifest.files', relationships: 'relationships' };

router.get('/:id/evidence', async (req, res, next) => {
  try {
    const kind = typeof req.query.collection === 'string' ? req.query.collection : 'entities';
    const key = Object.hasOwn(COLLECTIONS, kind) && COLLECTIONS[kind];
    const offset = Number(req.query.offset || 0);
    if (!key || !Number.isSafeInteger(offset) || offset < 0 || offset > 10000) {
      return reject(res, 400, 'INVALID_PAGE', 'The evidence page is invalid.');
    }
    const [job] = await Job.aggregate([
      { $match: { _id: new mongoose.Types.ObjectId(req.params.id), owner: req.user._id } },
      { $project: { snapshotId: '$result.snapshotId', items: { $slice: [{ $ifNull: ['$result.' + key, []] }, offset, 41] } } }
    ]);
    if (!job) return reject(res, 404, 'PROJECT_NOT_FOUND', 'Project intelligence was not found.');
    if (!job.snapshotId) return reject(res, 409, 'EVIDENCE_PENDING', 'This project does not have saved evidence yet.');
    return res.json({ success: true, snapshotId: job.snapshotId, collection: kind,
      items: job.items.slice(0, 40), nextOffset: job.items.length > 40 ? offset + 40 : null });
  } catch (error) { next(error); }
});

router.get('/:id/excerpts/:referenceId', async (req, res, next) => {
  const { referenceId } = req.params;
  const { snapshotId, view = 'excerpt' } = req.query;
  res.set('Cache-Control', 'private, no-store');
  if (!/^(?:ev|qf)_[a-f0-9]{24}$/.test(referenceId) || typeof snapshotId !== 'string' ||
      !/^snap_[a-f0-9]{64}$/.test(snapshotId) || !['excerpt', 'file'].includes(view)) {
    return reject(res, 400, 'INVALID_EXCERPT_REFERENCE', 'Select a valid source evidence reference and snapshot.');
  }
  try {
    const quality = referenceId.startsWith('qf_');
    const [job] = await Job.aggregate([
      { $match: qualityMatch(req) },
      { $project: {
        snapshotId: '$result.snapshotId', retainedSnapshot: '$sourceEvidence.snapshotId', expiry: '$sourceEvidenceExpiresAt',
        policy: '$sourceEvidence.policy', manifest: '$result.manifest.files', files: '$sourceEvidence.files',
        reference: { $arrayElemAt: [{ $filter: { input: { $ifNull: [quality ? '$quality.findings' : '$result.entities', []] },
          as: 'entry', cond: { $eq: [quality ? '$$entry.findingId' : '$$entry.id', referenceId] } } }, 0] },
        qualitySnapshot: '$quality.snapshotId',
        item: { $arrayElemAt: [{ $filter: { input: { $ifNull: ['$sourceEvidence.items', []] },
          as: 'entry', cond: { $eq: ['$$entry.referenceId', referenceId] } } }, 0] }
      } },
      { $set: {
        location: quality ? { $arrayElemAt: ['$reference.sourceReferences', 0] } : '$reference.location',
        referenceSnapshot: quality ? '$qualitySnapshot' : '$reference.snapshotId'
      } },
      { $set: { file: { $cond: [
        { $or: [{ $literal: view === 'file' }, { $eq: [{ $type: '$item' }, 'missing'] }] },
        { $arrayElemAt: [{ $filter: { input: { $ifNull: ['$files', []] },
          as: 'file', cond: { $eq: ['$$file.path', { $ifNull: ['$item.path', '$location.path'] }] } } }, 0] },
        '$$REMOVE'
      ] } } },
      { $unset: ['files', 'reference'] }
    ]);
    const evidence = require('../services/ProjectIntelligence/excerpts');
    if (!job || job.snapshotId !== snapshotId || job.retainedSnapshot !== snapshotId)
      return reject(res, 404, 'EXCERPT_UNAVAILABLE', 'Source is unavailable for this snapshot. Analyze the original submission again to collect readable evidence.');
    if (!(job.expiry > new Date()))
      return reject(res, 404, 'EXCERPT_EXPIRED', 'The source retention window ended. Analyze the original submission again.');
    if (job.policy === evidence.LEGACY_POLICY)
      return reject(res, 409, 'EXCERPT_REANALYSIS_REQUIRED', 'This snapshot retained masked excerpts only. Analyze the original submission again to view readable source.');
    const manifest = job.manifest?.find(file => file.path === (job.item?.path ?? job.location?.path));
    const item = job.item ?? (job.referenceSnapshot === snapshotId
      ? evidence.excerptFromFile(job.file, snapshotId, manifest, referenceId, job.location) : null);
    if (job.policy !== evidence.POLICY || !evidence.validate(item, snapshotId, manifest))
      return reject(res, 404, 'EXCERPT_UNAVAILABLE', 'Source lines for this reference were outside the retained evidence. The graph location is still available.');
    if (view === 'file' && (!item.fullFileAvailable || !evidence.validateFile(job.file, snapshotId, manifest)))
      return reject(res, 404, 'SOURCE_FILE_UNAVAILABLE', 'Only the surrounding evidence lines were retained for this file.');
    return res.json({ excerpt: item, ...(view === 'file' ? { file: job.file } : {}), policy: job.policy, expiresAt: job.expiry });
  } catch (error) { next(error); }
});

const QUALITY_SUMMARY = ['analysisStatus', 'snapshotId', 'schemaVersion', 'engineVersion',
  'rulePolicyVersion', 'intelligenceSchemaVersion', 'intelligenceAnalyzerVersion', 'dimensions', 'coverage',
  'ruleResults', 'limitations', 'processing', 'failure'];

function qualityMatch(req) {
  return { _id: new mongoose.Types.ObjectId(req.params.id), owner: req.user._id };
}

function unavailable(job) {
  if (job.quality?.analysisStatus === 'FAILED') return 'FAILED';
  if (job.status) return job.status;
  if (job.phase === 'QUALITY_ANALYZING' && job.state === 'RUNNING') return 'ANALYZING';
  if (['QUEUED', 'RUNNING', 'FAILED', 'CANCELLED'].includes(job.state)) return 'NOT_STARTED';
  return 'REANALYSIS_REQUIRED';
}

function qualityRead(req, res, next) {
  res.set('Cache-Control', 'private, no-store');
  const { snapshotId } = req.query;
  if (snapshotId !== undefined && (typeof snapshotId !== 'string' || !/^snap_[a-f0-9]{64}$/.test(snapshotId))) {
    return reject(res, 400, 'INVALID_SNAPSHOT', 'The quality snapshot identifier is invalid.');
  }
  next();
}

function qualitySnapshotChanged(req, job) {
  return req.query.snapshotId !== undefined &&
    (job.resultSnapshot !== req.query.snapshotId ||
      (job.qualitySnapshot != null && job.qualitySnapshot !== req.query.snapshotId));
}

const qualityChanged = res => reject(res, 409, 'QUALITY_SNAPSHOT_CHANGED', 'The source snapshot changed. Reload the project to review its current evidence.');
const snapshotFields = { resultSnapshot: '$result.snapshotId', qualitySnapshot: '$quality.snapshotId' };

router.get('/:id/quality', qualityRead, async (req, res, next) => {
  try {
    const [job] = await Job.aggregate([
      { $match: qualityMatch(req) },
      { $project: { state: 1, phase: 1, ...snapshotFields,
        ...Object.fromEntries(QUALITY_SUMMARY.map((name) => ['quality.' + name, 1])),
        briefFindings: { $map: { input: { $ifNull: ['$quality.findings', []] }, as: 'finding',
          in: Object.fromEntries(['findingId', 'ruleId', 'title', 'dimension', 'outcome', 'severity', 'evidenceStrength', 'description', 'recommendation']
            .map(name => [name, '$$finding.' + name])) } }
      } }
    ]);
    if (!job) return reject(res, 404, 'PROJECT_NOT_FOUND', 'Project intelligence was not found.');
    if (qualitySnapshotChanged(req, job)) return qualityChanged(res);
    const analysisStatus = job.quality?.analysisStatus || unavailable(job);
    const review = ['READY', 'PARTIAL'].includes(analysisStatus) && job.resultSnapshot === job.qualitySnapshot
      ? { brief: reviewBrief(job.briefFindings, job.quality.ruleResults), guidance } : undefined;
    return res.json({ success: true, analysisStatus, quality: job.quality || null,
      review,
      message: analysisStatus === 'REANALYSIS_REQUIRED' ? 'Quality analysis is unavailable. Submit the source again to analyze it.' : undefined });
  } catch (error) { next(error); }
});

router.get('/:id/quality/findings', qualityRead, async (req, res, next) => {
  try {
    const { dimension, severity, outcome, view, offset = '0', limit = '20' } = req.query;
    const formats = [[dimension, Object.keys(DIMENSIONS)], [severity, SEVERITIES], [outcome, OUTCOMES], [view, ['review']]];
    if (formats.some(([value, choices]) => value !== undefined && !choices.includes(value)) ||
        typeof offset !== 'string' || !/^\d{1,4}$/.test(offset) ||
        typeof limit !== 'string' || !/^\d{1,2}$/.test(limit) || +limit < 1 || +limit > 40) {
      return reject(res, 400, 'INVALID_FINDINGS_FILTER', 'Check the quality filter, page size or offset.');
    }
    const constraints = Object.entries({ dimension, severity, outcome }).filter(([, value]) => value !== undefined)
      .map(([key, value]) => ({ $eq: ['$$finding.' + key, value] }));
    const [job] = await Job.aggregate([
      { $match: qualityMatch(req) },
      { $project: { state: 1, phase: 1, status: '$quality.analysisStatus', ...snapshotFields,
        items: { $filter: { input: { $ifNull: ['$quality.findings', []] },
          as: 'finding', cond: constraints.length ? { $and: constraints } : true } } } }
    ]);
    if (!job) return reject(res, 404, 'PROJECT_NOT_FOUND', 'Project intelligence was not found.');
    if (qualitySnapshotChanged(req, job)) return qualityChanged(res);
    // The stored ledger is already capped. Order the whole matching set before slicing a page.
    const items = view === 'review' ? job.items.filter(isReviewFinding).sort(compareReviewFindings) : job.items;
    const groupTotals = {};
    for (const finding of items) {
      const key = groupKey(finding);
      groupTotals[key] = (groupTotals[key] || 0) + 1;
    }
    const end = +offset + +limit;
    return res.json({ success: true, analysisStatus: unavailable(job), snapshotId: job.qualitySnapshot,
      items: items.slice(+offset, end), total: items.length, groupTotals, nextOffset: items.length > end ? end : null });
  } catch (error) { next(error); }
});

router.get('/:id/quality/findings/:findingId', qualityRead, async (req, res, next) => {
  try {
    if (!/^qf_[a-f0-9]{24}$/.test(req.params.findingId)) return reject(res, 400, 'INVALID_FINDING_ID', 'The finding identifier is invalid.');
    const [job] = await Job.aggregate([
      { $match: qualityMatch(req) },
      { $project: { ...snapshotFields,
        finding: { $arrayElemAt: [{ $filter: { input: { $ifNull: ['$quality.findings', []] },
          as: 'finding', cond: { $eq: ['$$finding.findingId', req.params.findingId] } } }, 0] } } }
    ]);
    if (!job) return reject(res, 404, 'FINDING_NOT_FOUND', 'Quality finding was not found.');
    if (qualitySnapshotChanged(req, job)) return qualityChanged(res);
    if (!job.finding) return reject(res, 404, 'FINDING_NOT_FOUND', 'Quality finding was not found.');
    return res.json({ success: true, snapshotId: job.qualitySnapshot, finding: job.finding });
  } catch (error) { next(error); }
});

router.post('/:id/cancel', async (req, res, next) => {
  try {
    const job = await Job.findOneAndUpdate({ ...req.intelligenceScope, state: { $in: ['QUEUED', 'RUNNING'] } }, {
      $set: { state: 'CANCELLED', phase: 'CANCELLED', finishedAt: new Date() },
      $unset: { lease: '', leaseUntil: '' }
    }).lean();
    if (!job) {
      const existing = await Job.findOne(req.intelligenceScope).select(baseSelect).lean();
      if (!existing) return reject(res, 404, 'PROJECT_NOT_FOUND', 'Project intelligence was not found.');
      if (existing.state === 'CANCELLED') return res.json({ success: true, state: 'CANCELLED' });
      return reject(res, 409, 'PROJECT_FINISHED', 'The job has already finished.');
    }
    await jobs.releaseFile(job.source.fileId);
    return res.json({ success: true, state: 'CANCELLED' });
  } catch (error) { next(error); }
});

module.exports = router;
