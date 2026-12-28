
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { Worker } = require('node:worker_threads');
const Job = require('../../models/IntelligenceJob.model');
const log = require('../../utils/logger');
const { IntakeError, intakeLimits } = require('./policy');
const { assertQuality } = require('../ProjectQuality/contract');

const REQUEST_WINDOW_MS = 60 * 60 * 1000;
const TICK_MS = 1000;
const FILE_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\.zip$/i;
const root = () => path.resolve(process.env.CODEDNA_INTAKE_SPOOL || path.join(__dirname, '../../../uploads'), 'codedna-intelligence-v1');
const enabled = () => process.env.NODE_ENV !== 'production';
let timer;
let ticking = false;
let lastSweep = 0;
const workers = new Map();

function filePath(id) {
  if (!id || !FILE_ID.test(id)) return null;
  return path.join(root(), id);
}

async function releaseFile(id) {
  const file = filePath(id);
  if (!file) return;
  const directory = await fs.lstat(root()).catch(() => null);
  if (directory?.isDirectory() && !directory.isSymbolicLink()) await fs.unlink(file).catch((error) => {
    if (error.code !== 'ENOENT') log.warn('[ProjectIntelligence] A spool file could not be released.');
  });
}

function runWorker(job, limits) {
  const source = { ...job.source };
  if (source.type === 'zip') source.filePath = filePath(source.fileId);
  if (source.type === 'zip' && !source.filePath) {
    return Promise.reject(new IntakeError('RESUBMISSION_REQUIRED', 'The upload is unavailable. Submit it again.'));
  }
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, 'worker.js'), {
      workerData: { source, limits }, env: {},
      resourceLimits: { maxOldGenerationSizeMb: 192, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 }
    });
    const deadline = setTimeout(() => {
      void worker.terminate();
      reject(new IntakeError('ANALYSIS_TIMEOUT', 'The project exceeded its processing time limit.'));
    }, limits.jobMs);
    workers.set(String(job._id), worker);
    let pending = Promise.resolve();
    worker.on('message', (message) => {
      if (message.phase) {
        pending = pending.then(() => Job.updateOne({ _id: job._id, lease: job.lease, state: 'RUNNING' }, { phase: message.phase }))
          .catch(() => log.warn('[ProjectIntelligence] A stage update could not be saved.'));
      } else if (message.error) {
        const { code, message: details, retryable } = message.error;
        reject(new IntakeError(code, details, retryable));
      } else if (message.result) {
        pending.then(() => resolve(message.result), reject);
      }
    });
    worker.once('error', error => reject(error.code==='ERR_WORKER_OUT_OF_MEMORY'
      ? new IntakeError('WORKER_MEMORY_LIMIT','The selected source exceeded the analysis memory limit. Submit a smaller application scope.')
      : new IntakeError('WORKER_FAILED','The isolated analysis worker stopped unexpectedly. Retry the original submission to collect fresh diagnostics.')));
    worker.once('exit', () => {
      clearTimeout(deadline);
      workers.delete(String(job._id));
      if (worker.threadId === -1) pending.finally(() => reject(new IntakeError('WORKER_STOPPED', 'Processing stopped before the result was saved.')));
    });
  });
}

async function processJob(job, limits) {
  const gate = { _id: job._id, lease: job.lease, state: 'RUNNING' };
  try {
    const { quality: workerQuality, sourceEvidence,...result } = await runWorker(job, limits);
    let quality = workerQuality;
    if (quality && quality.analysisStatus !== 'FAILED') {
      try {
        assertQuality(quality, result);
      } catch {
        quality = { analysisStatus: 'FAILED', snapshotId: result.snapshotId,
          failure: 'Quality evidence could not be validated. Intelligence remains available.' };
      }
    }
    const state = result.compatibility.status === 'SUPPORTED' ? 'INTELLIGENCE_READY' : result.compatibility.status;
    const update = await Job.updateOne(gate, {
      $set: { state, phase: state, result, ...(quality ? { quality } : {}),
        ...(sourceEvidence?.items.length?{sourceEvidence,sourceEvidenceExpiresAt:new Date(Date.now()+require('./excerpts').RETENTION_MS)}:{}),
        finishedAt: new Date() },
      $unset: { lease: '', leaseUntil: '', error: '' }
    });
    if (update.modifiedCount) await releaseFile(job.source.fileId);
  } catch (failure) {
    const retry = job.source.type === 'github' && failure.retryable && job.attempt < 2;
    const update = await Job.updateOne(gate, retry ? {
      $set: { state: 'QUEUED', phase: 'WAITING_RETRY', nextAt: new Date(Date.now() + 2000) },
      $unset: { lease: '', leaseUntil: '' }
    } : {
      $set: { state: 'FAILED', phase: 'FAILED', finishedAt: new Date(),
        error: { code: failure instanceof IntakeError ? failure.code : 'SAVING_FAILED',
          message: failure instanceof IntakeError ? failure.message : 'The project could not be saved. Submit it again.' } },
      $unset: { lease: '', leaseUntil: '' }
    });
    if (update.modifiedCount && !retry) await releaseFile(job.source.fileId);
  } finally {
    if (job.source.fileId && await Job.exists({ _id: job._id, state: 'CANCELLED' })) {
      await releaseFile(job.source.fileId);
    }
  }
}

async function recoverJobs(now = new Date()) {
  const expired = { state: 'RUNNING', leaseUntil: { $lt: now } };
  await Job.updateMany({ ...expired, attempt: { $lt: 2 } }, {
    $set: { state: 'QUEUED', phase: 'RECOVERING', nextAt: now },
    $unset: { lease: '', leaseUntil: '' }
  });
  await Job.updateMany({ ...expired, attempt: { $gte: 2 } }, {
    $set: { state: 'FAILED', phase: 'FAILED', finishedAt: now,
      error: { code: 'RESUBMISSION_REQUIRED', message: 'The job was interrupted. Submit the project again.' } },
    $unset: { lease: '', leaseUntil: '' }
  });
  await Job.updateMany({ state: 'QUEUED', createdAt: { $lt: new Date(now.getTime() - REQUEST_WINDOW_MS) } }, {
    $set: { state: 'FAILED', phase: 'FAILED', finishedAt: now,
      error: { code: 'RESUBMISSION_REQUIRED', message: 'The job expired before processing. Submit the project again.' } }
  });
}

async function sweepFiles(now = Date.now()) {
  let directory;
  const stat = await fs.lstat(root()).catch(() => null);
  if (!stat?.isDirectory() || stat.isSymbolicLink()) return;
  try { directory = await fs.opendir(root()); } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  let scanned = 0;
  for await (const entry of directory) {
    if (++scanned > 500) break;
    const file = filePath(entry.name);
    if (!file || !entry.isFile()) continue;
    const stat = await fs.lstat(file).catch(() => null);
    if (!stat?.isFile() || now - stat.mtimeMs < REQUEST_WINDOW_MS) continue;
    const live = await Job.exists({ 'source.fileId': entry.name, state: { $in: ['QUEUED', 'RUNNING'] } });
    if (!live) await releaseFile(entry.name);
  }
}

async function tick() {
  if (!enabled() || ticking || Job.db.readyState !== 1) return;
  ticking = true;
  try {
    const limits = intakeLimits();
    const now = new Date();
    await recoverJobs(now);
    if (Date.now() - lastSweep >= 60000) {
      lastSweep = Date.now();
      await sweepFiles();
      await Job.updateMany({sourceEvidenceExpiresAt:{$lte:now}},{$unset:{sourceEvidence:'',sourceEvidenceExpiresAt:''}});
    }
    for (const [id, worker] of workers) {
      if (await Job.exists({ _id: id, state: 'CANCELLED' })) void worker.terminate();
    }
    const available = limits.concurrency - workers.size;
    for (let i = 0; i < available; i++) {
      const lease = crypto.randomUUID();
      const leaseUntil = new Date(Date.now() + limits.jobMs + 20000);
      const job = await Job.findOneAndUpdate({ state: 'QUEUED', nextAt: { $lte: now } }, {
        $set: { state: 'RUNNING', phase: 'ACQUIRING', lease, leaseUntil },
        $inc: { attempt: 1 }
      }, { new: true, sort: { createdAt: 1 } }).lean();
      if (!job) break;
      void processJob(job, limits).catch(() => log.warn('[ProjectIntelligence] A job update failed and will be recovered by its lease.'));
    }
  } finally {
    ticking = false;
  }
}

function start() {
  if (timer || !enabled()) return;
  require('../Reasoning/automation').start();
  timer = setInterval(() => void tick().catch(() => log.warn('[ProjectIntelligence] The job dispatcher will retry.')), TICK_MS);
  timer.unref();
}

function stop() {
  clearInterval(timer);
  timer = null;
  require('../Reasoning/automation').stop();
  return Promise.allSettled([...workers.values()].map((worker) => worker.terminate()));
}

module.exports = { enabled, root, releaseFile, start, stop, tick, recoverJobs, sweepFiles };
