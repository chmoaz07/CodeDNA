const { ownedReport } = require('../utils/ownedAssessment')
const ProvenanceEngine = require('../services/ProvenanceEngine')
/**
 * src/controllers/audit.controller.js
 * Handles incoming HTTP requests for auditing and reporting.
 * Dispatches audit tasks asynchronously to the queue manager.
 */
const fs = require('fs')
const crypto = require('crypto')
const mongoose = require('mongoose')
const AuditReport = require('../models/AuditReport.model')
const queueService = require('../services/queueService')
const logger = require('../utils/logger')
const { isOutOfScopeReport } = require('../utils/reportGuards')

const isEvaluator = (user) => Boolean(user && user.role === 'evaluator')

function sanitizeCandidateField(value, maxLen) {
  if (typeof value !== 'string') return ''
  return value.trim().slice(0, maxLen)
}

/**
 * POST /api/audit/submit
 * Accepts codebase zip or Git URL, creates pending report, triggers async queue, returns 202.
 */
const submitAudit = async (req, res, next) => {
  const uploadedFilePath = req.file?.path
  const gitUrl = req.body?.gitUrl

  try {
    if (!isEvaluator(req.user)) {
      return res.status(403).json({ success: false, message: 'Forbidden: Only evaluators may submit repositories for audit.' })
    }

    if (!req.file && !gitUrl) {
      return res.status(400).json({ success: false, message: 'No file uploaded or Git URL provided.' })
    }

    if (gitUrl && !ProvenanceEngine.isValidGitUrl(gitUrl)) {
      if (uploadedFilePath) await fs.promises.unlink(uploadedFilePath).catch(() => {});
      return res.status(400).json({ success: false, message: 'Use a public HTTPS GitHub repository URL.' })
    }

    let submissionName = 'unknown'
    if (req.file) {
      submissionName = req.file.originalname || 'unknown.zip'
    } else if (gitUrl) {
      submissionName = gitUrl.split('/').pop().replace('.git', '') || 'git-repo'
    }

    const candidateInfo = {
      name: sanitizeCandidateField(req.body?.candidateName, 120),
      regNo: sanitizeCandidateField(req.body?.candidateRegNo, 60),
      email: sanitizeCandidateField(req.body?.candidateEmail, 160).toLowerCase()
    }

    const report = await AuditReport.create({
      user: req.user._id,
      submissionName,
      candidateInfo,
      status: 'pending',
      progress: 0,
      progressPhase: 'Queued in pipeline'
    })

    logger.info(`[Audit Controller] Queuing report ${report._id} for async execution`)

    const sourcePayload = gitUrl || uploadedFilePath
    const sourceType = gitUrl ? 'git' : 'zip'

    // If both gitUrl and file were sent, unlink unused uploaded file
    if (gitUrl && uploadedFilePath) {
      try { fs.unlinkSync(uploadedFilePath) } catch {}
    }

    await queueService.addAuditJob(report._id.toString(), sourcePayload, req.user._id.toString(), sourceType)

    res.status(202).json({
      success: true,
      message: 'Audit submitted and queued for background analysis.',
      reportId: report._id,
      status: 'pending'
    })
  } catch (error) {
    if (uploadedFilePath) {
      try { fs.unlinkSync(uploadedFilePath) } catch {}
    }
    next(error)
  }
}

/**
 * GET /api/audit/history
 * List only the authenticated evaluator?s reports.
 */
const getAuditHistory = async (req, res, next) => {
  try {
    if (!isEvaluator(req.user)) {
      return res.status(403).json({ success: false, message: 'Forbidden: Evaluator role required.' })
    }

    const selectFields =
      'user candidateInfo submissionName status iso5055Health rubricEvaluation projectEngineeringQuality verifiedDeveloperCompetency evidenceConfidence projectBlueprint.stackProfile projectBlueprint.summaryCounts vivaGenerationModel roleFit progress progressPhase createdAt auditSignature submissionArchiveHash'

    const filter = { user: req.user._id }
    const reports = await AuditReport.find(filter)
      .select(selectFields)
      .populate('user', 'name email role department')
      .sort({ createdAt: -1 })

    return res.status(200).json({
      success: true,
      scope: 'mine',
      count: reports.length,
      reports
    })
  } catch (error) {
    next(error)
  }
}

/**
 * GET /api/audit/:id
 * Get a single audit report by ID for evaluators.
 */
const getAuditById = async (req, res, next) => {
  try {
    if (!isEvaluator(req.user)) {
      return res.status(403).json({ success: false, message: 'Forbidden: Evaluator role required.' })
    }
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid audit report ID.' })
    }

    const report = await ownedReport(req.user._id, { _id: req.params.id }).lean()

    if (!report) {
      return res.status(404).json({ success: false, message: 'Audit report not found.' })
    }

    res.status(200).json({ success: true, report })
  } catch (error) {
    next(error)
  }
}

function diffOrNull(targetVal, baseVal) {
  if (targetVal === null || targetVal === undefined || baseVal === null || baseVal === undefined) return null
  const t = Number(targetVal)
  const b = Number(baseVal)
  if (!Number.isFinite(t) || !Number.isFinite(b)) return null
  return t - b
}

function summarizeReportForCompare(rep) {
  const counts = rep.projectBlueprint?.summaryCounts || {}
  const modelsCount = counts.modelsCount ?? (rep.projectBlueprint?.models?.length || 0)
  const routesCount = counts.routesCount ?? (rep.projectBlueprint?.routes?.length || 0)
  const featureFlowsCount = counts.featureFlowsCount ?? (rep.projectBlueprint?.featureFlows?.length || 0)
  const violationsCount = Array.isArray(rep.fileAnalyses)
    ? rep.fileAnalyses.reduce((sum, fa) => sum + (fa.violations?.length || 0), 0)
    : 0

  return {
    _id: rep._id,
    submissionName: rep.submissionName,
    candidateInfo: rep.candidateInfo || null,
    createdAt: rep.createdAt,
    stackType: rep.projectBlueprint?.stackProfile?.frameworkType || 'Full-Stack-JS',
    iso5055Health: {
      overallScore: rep.iso5055Health?.overallScore ?? rep.projectEngineeringQuality?.overallScore ?? null,
      maintainability: rep.iso5055Health?.maintainability || null,
      reliability: rep.iso5055Health?.reliability || null,
      security: rep.iso5055Health?.security || null
    },
    rubricEvaluation: rep.rubricEvaluation || null,
    soloSummary: rep.verifiedDeveloperCompetency?.soloSummary || null,
    evidenceConfidence: {
      score: rep.evidenceConfidence?.score ?? null
    },
    blueprintCounts: {
      modelsCount,
      routesCount,
      featureFlowsCount,
      violationsCount
    }
  }
}

function formatSignedDelta(n) {
  return n > 0 ? `+${n}` : String(n)
}

/**
 * GET /api/audit/compare
 * Compare two completed audit reports with v2.0 ISO/IEC 5055, Rubric, SOLO, and Blueprint deltas.
 */
const compareAudits = async (req, res, next) => {
  try {
    const { baseId, targetId } = req.query
    if (typeof baseId !== 'string' || typeof targetId !== 'string' ||
        !mongoose.Types.ObjectId.isValid(baseId) || !mongoose.Types.ObjectId.isValid(targetId)) {
      return res.status(400).json({ success: false, message: 'Valid baseId and targetId are required.' })
    }
    if (String(baseId) === String(targetId)) {
      return res.status(400).json({ success: false, message: 'baseId and targetId must be different reports.' })
    }

    const [baseDoc, targetDoc] = await Promise.all([
      ownedReport(req.user._id, { _id: baseId }),
      ownedReport(req.user._id, { _id: targetId })
    ])

    if (!baseDoc || !targetDoc) {
      return res.status(404).json({ success: false, message: 'One or both reports not found.' })
    }

    if (!isEvaluator(req.user)) {
      return res.status(403).json({ success: false, message: 'Unauthorized comparison: evaluator role required.' })
    }

    if (baseDoc.status !== 'completed' || targetDoc.status !== 'completed') {
      return res.status(400).json({ success: false, message: 'Both reports must have completed status to compare.' })
    }

    if (isOutOfScopeReport(baseDoc) || isOutOfScopeReport(targetDoc)) {
      return res.status(400).json({
        success: false,
        message: 'Cannot compare out-of-scope non-MERN/MEAN submissions.'
      })
    }

    const base = summarizeReportForCompare(baseDoc)
    const target = summarizeReportForCompare(targetDoc)

    const deltas = {
      codeHealthDelta: diffOrNull(target.iso5055Health.overallScore, base.iso5055Health.overallScore),
      maintainabilityDelta: diffOrNull(target.iso5055Health.maintainability?.score, base.iso5055Health.maintainability?.score),
      reliabilityDelta: diffOrNull(target.iso5055Health.reliability?.score, base.iso5055Health.reliability?.score),
      securityDelta: diffOrNull(target.iso5055Health.security?.score, base.iso5055Health.security?.score),
      vivaScoreDelta: diffOrNull(
        target.rubricEvaluation?.vivaScore ?? targetDoc.verifiedDeveloperCompetency?.overallScore,
        base.rubricEvaluation?.vivaScore ?? baseDoc.verifiedDeveloperCompetency?.overallScore
      ),
      finalScoreDelta: diffOrNull(target.rubricEvaluation?.finalScore, base.rubricEvaluation?.finalScore),
      confidenceDelta: diffOrNull(target.evidenceConfidence.score, base.evidenceConfidence.score),
      modelsDelta: diffOrNull(target.blueprintCounts.modelsCount, base.blueprintCounts.modelsCount),
      routesDelta: diffOrNull(target.blueprintCounts.routesCount, base.blueprintCounts.routesCount),
      featureFlowsDelta: diffOrNull(target.blueprintCounts.featureFlowsCount, base.blueprintCounts.featureFlowsCount),
      violationsDelta: diffOrNull(target.blueprintCounts.violationsCount, base.blueprintCounts.violationsCount)
    }

    const parts = []
    if (deltas.codeHealthDelta !== null) {
      if (deltas.codeHealthDelta === 0) {
        parts.push('Code Health remained unchanged (0 pts)')
      } else {
        const dir = deltas.codeHealthDelta > 0 ? 'improved' : 'declined'
        parts.push(`Code Health ${dir} by ${formatSignedDelta(deltas.codeHealthDelta)} pts`)
      }
    }
    if (deltas.securityDelta !== null && deltas.securityDelta !== 0) {
      parts.push(`Security Hygiene shifted by ${formatSignedDelta(deltas.securityDelta)} pts`)
    }
    if (deltas.finalScoreDelta !== null) {
      parts.push(`Composite Final Grade changed by ${formatSignedDelta(deltas.finalScoreDelta)} pts`)
    }
    const verdictSummary = parts.length > 0
      ? `${parts.join(' and ')} between ${base.submissionName} and ${target.submissionName}.`
      : `Compared ${base.submissionName} against ${target.submissionName} with matching headline metrics.`

    return res.status(200).json({
      success: true,
      base,
      target,
      deltas,
      verdictSummary
    })
  } catch (error) {
    next(error)
  }
}

/**
 * POST /api/audit/:id/share
 * Generates a public shareable link for a report (evaluator access).
 */
const shareReport = async (req, res, next) => {
  try {
    if (!isEvaluator(req.user)) {
      return res.status(403).json({ success: false, message: 'Forbidden: Evaluator role required.' })
    }
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid audit report ID.' })
    }
    const report = await ownedReport(req.user._id, { _id: req.params.id }).select('user publicSlug isPublic status')
    if (!report) return res.status(404).json({ success: false, message: 'Report not found.' })
    if (report.status !== 'completed') {
      return res.status(400).json({ success: false, message: 'Only completed reports can be shared.' })
    }

    if (!report.publicSlug) {
      report.publicSlug = crypto.randomBytes(5).toString('hex')
    }
    report.isPublic = true
    await report.save()

    const publicUrl = `${process.env.CLIENT_URL || 'http://localhost:5173'}/report/${report.publicSlug}`
    return res.status(200).json({
      success: true,
      publicSlug: report.publicSlug,
      publicUrl,
      message: 'Report is now publicly accessible via the shared link.'
    })
  } catch (error) {
    next(error)
  }
}

/**
 * DELETE /api/audit/:id/share
 * Revokes the public link for a report.
 */
const unshareReport = async (req, res, next) => {
  try {
    if (!isEvaluator(req.user)) {
      return res.status(403).json({ success: false, message: 'Forbidden: Evaluator role required.' })
    }
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid audit report ID.' })
    }
    const report = await ownedReport(req.user._id, { _id: req.params.id }).select('user isPublic')
    if (!report) return res.status(404).json({ success: false, message: 'Report not found.' })
    report.isPublic = false
    await report.save()
    return res.status(200).json({ success: true, message: 'Public link revoked.' })
  } catch (error) {
    next(error)
  }
}

/**
 * GET /api/audit/public/:slug
 * Returns an anonymized report for public viewing. No auth required.
 * Returns an allowlisted summary with no participant identity, raw code or viva transcript.
 */
const getPublicReport = async (req, res, next) => {
  try {
    const report = await AuditReport.findOne({ publicSlug: req.params.slug, isPublic: true })
    if (!report) {
      return res.status(404).json({ success: false, message: 'Public report not found or link has been revoked.' })
    }

    const iso = report.iso5055Health;
    const rubric = report.rubricEvaluation;
    const solo = report.verifiedDeveloperCompetency?.soloSummary;
    const verdict = report.mastermindVerdict;
    const publicSummary = {
      submissionName: report.submissionName,
      createdAt: report.createdAt,
      auditSignature: report.auditSignature,
      iso5055Health: iso && {
        overallScore: iso.overallScore,
        maintainability: { score: iso.maintainability?.score },
        reliability: { score: iso.reliability?.score },
        security: { score: iso.security?.score }
      },
      rubricEvaluation: rubric && {
        codeHealthScore: rubric.codeHealthScore,
        vivaScore: rubric.vivaScore,
        finalScore: rubric.finalScore,
        status: rubric.status,
        label: rubric.label,
        codeHealthWeight: rubric.codeHealthWeight,
        vivaWeight: rubric.vivaWeight
      },
      projectEngineeringQuality: { overallScore: report.projectEngineeringQuality?.overallScore },
      projectBlueprint: {
        stackProfile: { frameworkType: report.projectBlueprint?.stackProfile?.frameworkType },
        summaryCounts: report.projectBlueprint?.summaryCounts
      },
      verifiedDeveloperCompetency: { soloSummary: solo && { level: solo.level, label: solo.label } },
      evidenceConfidence: { score: report.evidenceConfidence?.score },
      mastermindVerdict: verdict && {
        modelUsed: verdict.modelUsed,
        executiveVerdict: { headline: 'Evaluation summary', summaryNarrative: 'The evaluator shared this summary.' }
      },
      provenance: {
        sourceType: report.provenance?.sourceType,
        commitCount: report.provenance?.commitCount,
        evidenceConfidence: { status: report.provenance?.evidenceConfidence?.status }
      }
    };
    return res.status(200).json({ success: true, report: publicSummary });
  } catch (error) {
    next(error)
  }
}

/**
 * POST /api/audit/:id/mastermind
 * Triggers or re-runs XAI Mastermind forensic synthesis for an existing audit report.
 */
const triggerMastermind = async (req, res, next) => {
  try {
    if (!isEvaluator(req.user)) {
      return res.status(403).json({ success: false, message: 'Forbidden: Evaluator role required.' })
    }

    const { id } = req.params
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid audit report ID.' })
    }
    const report = await ownedReport(req.user._id, { _id: id })
    if (!report) {
      return res.status(404).json({ success: false, message: 'Audit report not found.' })
    }
    if (report.status !== 'completed') {
      return res.status(400).json({ success: false, message: 'Audit must be completed before running Mastermind synthesis.' })
    }
    if (isOutOfScopeReport(report)) {
      return res.status(400).json({
        success: false,
        message: 'Out-of-scope non-MERN/MEAN submissions do not support Mastermind synthesis.'
      })
    }

    const { runGeminiMastermind, buildForensicDigest } = require('../services/geminiMastermind')
    const vivaService = require('../services/vivaService')
    const cryptoService = require('../services/CryptoService')

    const digest = buildForensicDigest(report)
    const mastermindResult = await runGeminiMastermind(digest)

    if (!mastermindResult) {
      return res.status(500).json({ success: false, message: 'Mastermind synthesis could not be completed.' })
    }

    const { modelUsed: resolvedModel, ...verdictPayload } = mastermindResult
    report.mastermindVerdict = {
      ...verdictPayload,
      generatedAt: new Date(),
      modelUsed: resolvedModel || 'deterministic-fallback',
      digestVersion: 'v2'
    }

    // Backfill Phase 3 Viva Question Bank if missing on an older audit report
    if (!Array.isArray(report.vivaQuestionBank) || report.vivaQuestionBank.length === 0) {
      const bankResult = await vivaService.generateVivaQuestionBank({
        projectBlueprint: report.projectBlueprint,
        fileAnalyses: report.fileAnalyses || [],
        iso5055Health: report.iso5055Health,
        provenance: report.provenance
      })
      report.vivaQuestionBank = bankResult.questions || []
      report.vivaGenerationModel = bankResult.modelUsed || 'deterministic-blueprint'
      report.vivaQuestions = vivaService.selectDefenseQuestions(report.vivaQuestionBank, 5)
    }

    try {
      report.auditSignature = cryptoService.signAuditReport(report)
    } catch (sigErr) {
      logger.warn(`[AuditController] Signature update failed: ${sigErr.message}`)
    }

    await report.save()

    const safeReport = (typeof report.toObject === 'function' ? report.toObject() : report)

    return res.status(200).json({
      success: true,
      message: 'Mastermind forensic synthesis generated successfully.',
      mastermindVerdict: safeReport.mastermindVerdict,
      report: safeReport
    })
  } catch (err) {
    next(err)
  }
}

/**
 * PATCH /api/audit/:id/rubric
 * Recalculates composite rubric grade using an evaluator preset or custom weights,
 * re-signs the report, and persists the updated rubricEvaluation.
 */
const updateAuditRubric = async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid audit report ID.' })
    }
    const report = await ownedReport(req.user._id, { _id: req.params.id })
    if (!report) {
      return res.status(404).json({ success: false, message: 'Audit report not found.' })
    }

    if (!isEvaluator(req.user)) {
      return res.status(403).json({ success: false, message: 'Forbidden: Only evaluators may update rubric weights.' })
    }

    if (report.status !== 'completed') {
      return res.status(400).json({ success: false, message: 'Audit must be completed before updating rubric weights.' })
    }

    if (isOutOfScopeReport(report)) {
      return res.status(400).json({
        success: false,
        message: 'Out-of-scope non-MERN/MEAN reports do not support rubric scoring.'
      })
    }

    const { preset = 'genai_viva', codeHealthWeight, vivaWeight } = req.body || {}
    const ScoringEngine = require('../services/ScoringEngine/ScoringEngine')
    const cryptoService = require('../services/CryptoService')

    const codeHealthScore =
      report.iso5055Health?.overallScore ??
      report.projectEngineeringQuality?.overallScore ??
      0
    const vivaScore =
      report.rubricEvaluation?.vivaScore ??
      report.verifiedDeveloperCompetency?.overallScore ??
      null

    let rubricEvaluation
    try {
      rubricEvaluation = ScoringEngine.computeFinalGrade(
        codeHealthScore,
        vivaScore,
        preset,
        preset === 'custom' ? { codeHealthWeight, vivaWeight } : null
      )
    } catch (calcErr) {
      return res.status(calcErr.status || 400).json({ success: false, message: calcErr.message })
    }

    report.rubricEvaluation = rubricEvaluation
    try {
      report.auditSignature = cryptoService.signAuditReport(report)
    } catch (sigErr) {
      logger.warn(`[AuditController] Signature update failed during rubric recalculation: ${sigErr.message}`)
    }

    await report.save()

    return res.status(200).json({
      success: true,
      rubricEvaluation: report.rubricEvaluation,
      auditSignature: report.auditSignature
    })
  } catch (err) {
    next(err)
  }
}

/**
 * GET /api/audit/:id/viva-bank
 * Evaluator-only endpoint returning the full categorized 10-15 question Viva Bank
 * with plain-English answer guides, blind vibe-coding red flags, and SOLO context.
 */
const getVivaBank = async (req, res, next) => {
  try {
    if (!isEvaluator(req.user)) {
      return res.status(403).json({ success: false, message: 'Forbidden: Only evaluators may view the Viva Question Bank.' })
    }
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid audit report ID.' })
    }

    const report = await ownedReport(req.user._id, { _id: req.params.id })
    if (!report) {
      return res.status(404).json({ success: false, message: 'Audit report not found.' })
    }

    if (report.status !== 'completed') {
      return res.status(400).json({ success: false, message: 'Audit must be completed before accessing the Viva Question Bank.' })
    }

    if (isOutOfScopeReport(report)) {
      return res.status(400).json({
        success: false,
        message: 'Viva Question Bank is unavailable for out-of-scope non-MERN/MEAN submissions.'
      })
    }

    const vivaService = require('../services/vivaService')
    let questions = report.vivaQuestionBank || []
    let modelUsed = report.vivaGenerationModel || 'deterministic-blueprint'

    if (questions.length === 0) {
      const bp = report.projectBlueprint || vivaService._inferLightweightBlueprint(report.fileAnalyses || [])
      questions = vivaService._buildDeterministicQuestionBank({
        projectBlueprint: bp,
        fileAnalyses: report.fileAnalyses || [],
        iso5055Health: report.iso5055Health,
        provenance: report.provenance
      })
      modelUsed = 'deterministic-blueprint'
    }

    return res.status(200).json({
      success: true,
      reportId: report._id,
      submissionName: report.submissionName,
      modelUsed,
      categories: vivaService.VIVA_CATEGORIES,
      totalQuestions: questions.length,
      questions
    })
  } catch (err) {
    next(err)
  }
}

/**
 * GET /api/audit/:id/verify
 * Verifies an AuditReport's canonical Ed25519 signature live against stored report fields.
 */
const verifyAuditSignature = async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid audit report ID.' })
    }
    const report = await ownedReport(req.user._id, { _id: req.params.id })
    if (!report) {
      return res.status(404).json({ success: false, message: 'Audit report not found.' })
    }

    if (!isEvaluator(req.user)) {
      return res.status(403).json({ success: false, message: 'Forbidden: Evaluator role required to verify report.' })
    }

    const cryptoService = require('../services/CryptoService')
    const result = cryptoService.verifyAuditReport(report)

    return res.status(200).json({
      success: true,
      verified: result.valid,
      algorithm: result.algorithm,
      reportId: report._id,
      auditSignature: report.auditSignature || null,
      verifiedAt: result.verifiedAt,
      signedFields: result.signedFields,
      reason: result.reason
    })
  } catch (err) {
    next(err)
  }
}

/**
 * GET /api/audit/public/:slug/verify
 * Public verification endpoint for a shared report slug (no auth required, zero sensitive info).
 */
const verifyPublicAuditSignature = async (req, res, next) => {
  try {
    const report = await AuditReport.findOne({ publicSlug: req.params.slug, isPublic: true })
    if (!report) {
      return res.status(404).json({ success: false, message: 'Public report not found or link has been revoked.' })
    }

    const cryptoService = require('../services/CryptoService')
    const result = cryptoService.verifyAuditReport(report)

    return res.status(200).json({
      success: true,
      verified: result.valid,
      algorithm: result.algorithm,
      verifiedAt: result.verifiedAt,
      signedFields: result.signedFields,
      reason: result.reason
    })
  } catch (err) {
    next(err)
  }
}

module.exports = {
  submitAudit,
  getAuditHistory,
  getAuditById,
  compareAudits,
  shareReport,
  unshareReport,
  getPublicReport,
  triggerMastermind,
  updateAuditRubric,
  getVivaBank,
  verifyAuditSignature,
  verifyPublicAuditSignature
}
