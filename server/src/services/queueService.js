/**
 * src/services/queueService.js
 * Pure Node.js asynchronous job queue for running multi-step codebase audits.
 * Uses BullMQ/Redis when available and falls back to an in-process scheduler otherwise.
 */
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { extractProjectArchive, isExcludedPart, MAX_ENTRIES, MAX_FILE_BYTES, MAX_TOTAL_BYTES } = require('../utils/intakeSafety')
const { Queue, Worker } = require('bullmq')
const Redis = require('ioredis')
const logger = require('../utils/logger')

const AuditReport = require('../models/AuditReport.model')
const { classifyAll } = require('./IntakeEngine/Tier1.LexicalClassifier')
const StructuralEngine = require('./StructuralEngine/StructuralEngine')
const ProjectBlueprintExtractor = require('./StructuralEngine/ProjectBlueprintExtractor')
const ScoringEngine = require('./ScoringEngine/ScoringEngine')
const ArtifactForensics = require('./StructuralEngine/ArtifactForensics')
const { analyzeTestCoverage } = require('./StructuralEngine/TestCoverageAnalyzer')
const { analyzeSecurityPatterns } = require('./StructuralEngine/SecurityPatternAnalyzer')
const { runGeminiMastermind, buildForensicDigest } = require('./geminiMastermind')
const { sanitizePath } = require('../utils/pathSanitizer')

const REDIS_URL = process.env.REDIS_URL || 'redis://127.0.0.1:6379'

let auditQueue = null
let auditWorker = null
let redisClient = null
let isRedisAvailable = false

const collectFiles = async (dirPath) => {
  const results = []
  let bloatedDependencies = []
  let entriesSeen = 0
  let fileBytes = 0

  const walk = async (dir) => {
    const entries = await fs.promises.readdir(dir, { withFileTypes: true })
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name)

      if (isExcludedPart(entry.name)) {
        continue
      }

      if (++entriesSeen > MAX_ENTRIES) throw new Error('Project exceeds the source entry limit.')
      if (entry.isFile()) {
        const { size } = await fs.promises.stat(fullPath)
        fileBytes += size
        if (size > MAX_FILE_BYTES || fileBytes > MAX_TOTAL_BYTES) {
          throw new Error('Project exceeds the source size limits.')
        }
      }

      if (entry.isFile() && entry.name === 'package.json') {
        try {
          const packageData = JSON.parse(await fs.promises.readFile(fullPath, 'utf-8'))
          bloatedDependencies = bloatedDependencies.concat(Object.keys(packageData.dependencies || {}))
          results.push(fullPath)
        } catch (e) {
          logger.warn(`[Package Intercept] Failed to parse: ${fullPath}`)
        }
        continue
      }

      if (entry.isDirectory()) {
        await walk(fullPath)
      } else if (entry.isFile()) {
        results.push(fullPath)
      }
    }
  }
  await walk(dirPath)
  return { results, bloatedDependencies }
}

const hashFile = async (filePath) => {
  const content = await fs.promises.readFile(filePath)
  return crypto.createHash('sha256').update(content).digest('hex')
}

const cleanupDir = async (dirPath) => {
  try {
    await fs.promises.rm(dirPath, { recursive: true, force: true })
  } catch (err) {
    logger.warn(`[Queue Cleanup] Could not delete temp dir: ${err.message}`)
  }
}

// ── Pipeline Runner ──────────────────────────────────────────────────────────
const runAuditPipeline = async (reportId, sourcePayload, userId, updateProgress, sourceType = 'zip') => {
  let extractionDir = null
  const uploadedFilePath = sourceType === 'zip' ? sourcePayload : null
  let provenance = null
  let submissionArchiveHash = null

  const User = require('../models/User.model')

  logger.info(`[Queue Worker] Starting pure-Node audit job ${reportId} (Type: ${sourceType})...`)

  try {
    const reportMeta = await AuditReport.findById(reportId).select('candidateInfo').lean()
    const candidateEmail = reportMeta?.candidateInfo?.email?.trim() || null
    const ProvenanceEngine = require('./ProvenanceEngine')
    const extractionRoot = path.join(__dirname, '..', '..', 'temp')
    await fs.promises.mkdir(extractionRoot, { recursive: true })
    extractionDir = await fs.promises.mkdtemp(path.join(extractionRoot, 'extract-'))

    if (sourceType === 'zip') {
      await updateProgress(10, 'Extracting Archive')
      await extractProjectArchive(uploadedFilePath, extractionDir)

      submissionArchiveHash = await hashFile(uploadedFilePath)

      provenance = {
        sourceType: 'zip',
        evidenceConfidence: {
          score: 10,
          explanation: 'Standard ZIP upload. No repository history or signatures present.',
          status: 'No History'
        }
      }
    } else if (sourceType === 'git') {
      await updateProgress(10, 'Cloning Repository')
      const gitUrl = sourcePayload
      await ProvenanceEngine.cloneRepository(gitUrl, extractionDir)

      await updateProgress(20, 'Analyzing Provenance')
      provenance = await ProvenanceEngine.analyzeProvenance(extractionDir, candidateEmail)
    }

    const { results: allFiles, bloatedDependencies } = await collectFiles(extractionDir)
    logger.info(`[Queue Worker] Extracted ${allFiles.length} files`)

    if (allFiles.length === 0) {
      throw new Error('No valid files found in the source.')
    }

    const isMernOrMean = bloatedDependencies.some((dep) =>
      ['react', '@angular/core', 'express', 'mongoose', 'mongodb', 'next'].includes(dep.toLowerCase())
    )

    if (!isMernOrMean) {
      logger.info(`[Queue Worker] Non-MERN/MEAN stack detected for job ${reportId}. Aborting deep scan.`)

      const CryptoService = require('./CryptoService')
      const submissionDoc = await AuditReport.findById(reportId).select('submissionName').lean()
      const submissionName = submissionDoc?.submissionName || ''

      const mastermindVerdict = {
        executiveVerdict: {
          headline: 'Non-MERN/MEAN Project Detected',
          summaryNarrative: 'The uploaded project does not appear to be a recognized MERN or MEAN stack application (missing core dependencies such as React, Angular, Express, Next.js, or Mongoose). CodeDNA specializes in full-stack JavaScript/TypeScript frameworks.',
          confidenceScore: 100,
          primaryRiskCategory: 'STACK_OUT_OF_SCOPE'
        },
        architecturalFindings: [],
        evaluatorFocusAreas: []
      }

      const outOfScopePayload = {
        status: 'completed',
        progress: 100,
        progressPhase: 'Completed (Stack Out of Scope)',
        provenance,
        submissionArchiveHash,
        totalFilesScanned: allFiles.length,
        backendFilesAnalyzed: 0,
        declaredDependencies: Array.from(new Set(bloatedDependencies)),
        mastermindVerdict: {
          ...mastermindVerdict,
          generatedAt: new Date(),
          modelUsed: 'deterministic-stack-gate',
          digestVersion: 'v2'
        },
        fileAnalyses: [],
        iso5055Health: null,
        projectBlueprint: null,
        rubricEvaluation: {
          preset: 'genai_viva',
          label: 'GenAI-Era Viva Focus',
          codeHealthWeight: 0.3,
          vivaWeight: 0.7,
          codeHealthScore: null,
          provisionalCodeHealthScore: null,
          vivaScore: null,
          finalScore: null,
          status: 'out_of_scope'
        },
        projectEngineeringQuality: { overallScore: null },
        verifiedDeveloperCompetency: { overallScore: null },
        evidenceConfidence: {
          score: 0,
          factors: {
            repositoryCompleteness: false,
            gitHistoryPresent: false,
            providerIdentityMatch: false,
            vivaCompleted: false,
            liveEditCompleted: false,
            testEvidencePresent: false,
            evaluatorVerified: false
          }
        }
      }

      outOfScopePayload.auditSignature = CryptoService.signAuditReport({
        _id: reportId,
        submissionName,
        ...outOfScopePayload
      })

      await AuditReport.findByIdAndUpdate(reportId, outOfScopePayload)

      await User.findByIdAndUpdate(userId, { $inc: { auditCount: 1 } })
      return
    }

    await updateProgress(25, 'Intake AST Classification')
    let fileManifest = await classifyAll(allFiles, extractionDir)

    // Assign any Tier-1 ambiguous JS/TS files safely to 'shared' so StructuralEngine analyzes them
    fileManifest = fileManifest.map((f) =>
      f.layer === 'ambiguous'
        ? { ...f, layer: 'shared', exclusionReason: 'Normalized ambiguous file to shared AST scope' }
        : f
    )

    const analyzableFiles = fileManifest
      .filter((f) => ['backend', 'frontend', 'shared', 'configuration'].includes(f.layer) && f.parseStatus === 'success')
      .map((f) => path.join(extractionDir, f.relativePath))

    if (analyzableFiles.length === 0) {
      throw new Error('No valid source code files were identified for analysis.')
    }

    await updateProgress(50, 'Structural AST Analysis')
    const structuralEngine = new StructuralEngine()
    structuralEngine.basePath = extractionDir
    const structuralReport = await structuralEngine.runAnalysis(analyzableFiles, fileManifest)

    const fileAnalysesClean = structuralReport.fileAnalyses.map((fa) => {
      const cleanFilePath = sanitizePath(fa.filePath)
      const mappedFunctions = (fa.functions || []).map((fn) => ({
        name: fn.name || 'anonymous',
        lineStart: fn.start_line || 1,
        lineEnd: fn.end_line || fn.start_line || 1,
        snippet: (fn.body || '').slice(0, 1200)
      }))
      const cleanViolations = (fa.violations || []).map((v) => ({
        ...v,
        filePath: sanitizePath(v.filePath || cleanFilePath),
        filename: path.basename(cleanFilePath),
        baseFilePath: v.baseFilePath ? sanitizePath(v.baseFilePath) : undefined,
        functionName: v.functionName
      }))
      return {
        filePath: cleanFilePath,
        layer: fa.layer || 'unknown',
        moduleRoles: fa.moduleRoles || [],
        linesOfCode: fa.linesOfCode,
        isGodModule: fa.isGodModule,
        violations: cleanViolations,
        imports: fa.imports,
        codeContent: fa.codeContent,
        avgComplexity: fa._avgCC || 0,
        maxNesting: fa._maxNest || 0,
        errorCoverage: fa.errorHandlingCoverage || 0,
        functions: mappedFunctions
      }
    })

    await updateProgress(75, 'Forensics, Security & Test Analysis')
    // Preserve AST function style telemetry (quoteStyle/hasTabIndent/namingStyle) for forensics
    const forensicsAnalyses = structuralReport.fileAnalyses.map((fa) => ({
      ...fa,
      filePath: sanitizePath(fa.filePath)
    }))
    const forensics = new ArtifactForensics()
    const zipPath = sourceType === 'zip' ? sourcePayload : null
    const artifactForensicsResult = forensics.runDiagnostics(
      extractionDir,
      zipPath,
      forensicsAnalyses
    )
    artifactForensicsResult.bloatedDependencies = bloatedDependencies

    let declaredDependencies = []
    try {
      const packageJsonPath = path.join(extractionDir, 'package.json')
      await fs.promises.access(packageJsonPath)
      const pkg = JSON.parse(await fs.promises.readFile(packageJsonPath, 'utf-8'))
      declaredDependencies = Object.keys(pkg.dependencies || {})
    } catch {
      // No root package.json; rely on collected bloatedDependencies if needed
    }

    const dependencyTrustScore = artifactForensicsResult.dependencyAudit?.anomalyScore !== undefined
      ? (100 - artifactForensicsResult.dependencyAudit.anomalyScore) / 100
      : null

    let testingResult = null
    try {
      testingResult = await analyzeTestCoverage(allFiles, extractionDir)
      logger.info(`[Queue Worker] Test coverage score: ${testingResult.score}/100 (${testingResult.testFileCount} test files, ${testingResult.assertionCount} assertions)`)
    } catch (testErr) {
      logger.warn(`[Queue Worker] Test coverage analysis failed: ${testErr.message}`)
    }

    let projectBlueprint = null
    try {
      const combinedDeclaredDeps = Array.from(new Set([...declaredDependencies, ...bloatedDependencies]))
      projectBlueprint = await ProjectBlueprintExtractor.extractBlueprint(
        analyzableFiles,
        fileManifest,
        { ...structuralReport, fileAnalyses: fileAnalysesClean },
        {
          extractionDir,
          declaredDependencies: combinedDeclaredDeps,
          testFileCount: testingResult?.testFileCount ?? null
        }
      )
      if (projectBlueprint?.summaryCounts && typeof testingResult?.testFileCount === 'number') {
        projectBlueprint.summaryCounts.testFiles = testingResult.testFileCount
      }
      logger.info(
        `[Queue Worker] Blueprint extracted: ${projectBlueprint.models.length} models, ` +
        `${projectBlueprint.routes.length} routes, ${projectBlueprint.controllers.length} controllers, ` +
        `${projectBlueprint.frontendPages.length} UI modules, ${projectBlueprint.featureFlows.length} feature flows`
      )
    } catch (bpErr) {
      logger.warn(`[Queue Worker] Blueprint extraction failed: ${bpErr.message}`)
    }

    let securityResult = null
    try {
      securityResult = analyzeSecurityPatterns(fileAnalysesClean)
      logger.info(`[Queue Worker] Security score: ${securityResult.score}/100 (${securityResult.totalCritical} critical, ${securityResult.totalHigh} high patterns)`)
    } catch (secErr) {
      logger.warn(`[Queue Worker] Security pattern analysis failed: ${secErr.message}`)
    }

    await updateProgress(85, 'Scoring & Cryptographic Signing')
    const scoringEngine = new ScoringEngine()
    const reportData = scoringEngine.generateAssessmentReport({
      structuralReport,
      dependencyTrustScore,
      provenance,
      testingResult,
      securityResult
    })

    const CryptoService = require('./CryptoService')

    // ── Lean Forensic Digest for Gemini XAI ───────────────────────────────────
    const submissionDoc = await AuditReport.findById(reportId).select('submissionName').lean()
    const submissionName = submissionDoc?.submissionName || ''
    const forensicDigest = buildForensicDigest({
      submissionName,
      totalFilesScanned: allFiles.length,
      backendFilesAnalyzed: analyzableFiles.length,
      provenance,
      iso5055Health: reportData.iso5055Health,
      projectEngineeringQuality: reportData.projectEngineeringQuality,
      projectBlueprint,
      evidenceConfidence: reportData.evidenceConfidence,
      fileAnalyses: fileAnalysesClean
    })

    await updateProgress(92, 'Gemini Synthesis & Viva Prep')
    const vivaService = require('./vivaService')

    const [mastermindResult, vivaBankResult] = await Promise.all([
      runGeminiMastermind(forensicDigest).catch((err) => {
        logger.warn(`[Queue Worker] Mastermind synthesis error: ${err.message}`)
        return null
      }),
      vivaService.generateVivaQuestionBank({
        projectBlueprint,
        fileAnalyses: fileAnalysesClean,
        iso5055Health: reportData.iso5055Health,
        provenance
      })
    ])

    let mastermindVerdict = null
    let mastermindModelUsed = 'deterministic-fallback'
    if (mastermindResult) {
      const { modelUsed: resolvedModel, ...verdictPayload } = mastermindResult
      mastermindModelUsed = resolvedModel || 'deterministic-fallback'
      mastermindVerdict = verdictPayload

      if (Array.isArray(mastermindVerdict.architecturalFindings)) {
        mastermindVerdict.architecturalFindings.forEach((f) => {
          if (f.file) f.file = sanitizePath(f.file)
        })
      }
      if (Array.isArray(mastermindVerdict.evaluatorFocusAreas)) {
        mastermindVerdict.evaluatorFocusAreas.forEach((area) => {
          if (area.targetFile) area.targetFile = sanitizePath(area.targetFile)
        })
      }
    }

    const vivaQuestionBank = vivaBankResult?.questions || []
    const vivaGenerationModel = vivaBankResult?.modelUsed || 'deterministic-blueprint'
    const vivaQuestions = vivaService.selectDefenseQuestions(vivaQuestionBank, 5)
    logger.info(`[Queue Worker] Generated ${vivaQuestionBank.length}-question Viva Bank (${vivaGenerationModel}) and 5-part defense subset for report ${reportId}.`)

    let cleanDependencyGraph = null
    if (structuralReport.dependencyGraph) {
      cleanDependencyGraph = {
        nodes: (structuralReport.dependencyGraph.nodes || []).map((n) => ({
          ...n,
          id: sanitizePath(n.id)
        })),
        edges: (structuralReport.dependencyGraph.edges || []).map((e) => ({
          ...e,
          source: sanitizePath(e.source),
          target: sanitizePath(e.target)
        }))
      }
    }

    const finalPayload = {
      status: 'completed',
      progress: 100,
      progressPhase: 'Audit Complete',
      provenance,
      submissionArchiveHash,
      fileManifest,
      totalFilesScanned: allFiles.length,
      backendFilesAnalyzed: analyzableFiles.length,
      fileAnalyses: fileAnalysesClean,
      artifactForensics: artifactForensicsResult,
      dependencyGraph: cleanDependencyGraph,
      declaredDependencies,
      vivaQuestions,
      vivaQuestionBank,
      vivaGenerationModel,
      iso5055Health: reportData.iso5055Health,
      rubricEvaluation: reportData.rubricEvaluation,
      projectBlueprint,
      projectEngineeringQuality: reportData.projectEngineeringQuality,
      verifiedDeveloperCompetency: reportData.verifiedDeveloperCompetency,
      evidenceConfidence: reportData.evidenceConfidence,
      roleFit: reportData.roleFit,
      ...(mastermindVerdict ? {
        mastermindVerdict: {
          ...mastermindVerdict,
          generatedAt: new Date(),
          modelUsed: mastermindModelUsed,
          digestVersion: 'v2'
        }
      } : {})
    }

    finalPayload.auditSignature = CryptoService.signAuditReport({
      _id: reportId,
      submissionName,
      ...finalPayload
    })

    await AuditReport.findByIdAndUpdate(reportId, finalPayload)

    await User.findByIdAndUpdate(userId, { $inc: { auditCount: 1 } })
    logger.info(`[Queue Worker] Job ${reportId} completed successfully!`)
  } catch (error) {
    logger.error(`[Queue Worker] Job ${reportId} failed: ${error.message}`)
    await AuditReport.findByIdAndUpdate(reportId, {
      status: 'failed',
      progress: 0,
      progressPhase: 'Failed',
      errorMessage: error.message
    })
  } finally {
    if (sourceType === 'zip' && uploadedFilePath) {
      try {
        await fs.promises.access(uploadedFilePath)
        await fs.promises.unlink(uploadedFilePath)
      } catch {}
    }
    if (extractionDir) {
      await cleanupDir(extractionDir)
    }
  }
}

// ── Initialize Redis and BullMQ ──────────────────────────────────────────────
const initQueue = () => {
  try {
    redisClient = new Redis(REDIS_URL, {
      maxRetriesPerRequest: null,
      showFriendlyErrorStack: true,
      enableReadyCheck: true,
      connectTimeout: 2000,
      retryStrategy: (times) => (times > 3 ? null : Math.min(times * 200, 1000))
    })

    redisClient.on('ready', () => {
      if (!isRedisAvailable) {
        isRedisAvailable = true
        logger.info('[Queue Service] Redis connected. BullMQ active.')
        auditQueue = new Queue('AuditQueue', { connection: redisClient })
        auditWorker = new Worker('AuditQueue', async (job) => {
          const { reportId, sourcePayload, userId, sourceType } = job.data
          const updateProgress = async (pct, phase) => {
            await AuditReport.findByIdAndUpdate(reportId, {
              status: 'processing',
              progress: pct,
              progressPhase: phase
            })
            await job.updateProgress(pct)
          }
          await runAuditPipeline(reportId, sourcePayload, userId, updateProgress, sourceType)
        }, { connection: redisClient, concurrency: 2 })
      }
    })

    redisClient.on('error', (err) => {
      if (isRedisAvailable) {
        logger.warn(`[Queue Service] Redis connection lost: ${err.message}`)
        isRedisAvailable = false
      }
    })
  } catch (err) {
    logger.warn(`[Queue Service] Redis offline. Using fallback execution mode.`)
  }
}

if (process.env.NODE_ENV !== 'test') {
  initQueue()
}

exports.runAuditPipeline = runAuditPipeline

exports.addAuditJob = async (reportId, sourcePayload, userId, sourceType = 'zip') => {
  const updateProgressFallback = async (pct, phase) => {
    await AuditReport.findByIdAndUpdate(reportId, {
      status: 'processing',
      progress: pct,
      progressPhase: phase
    })
  }

  if (isRedisAvailable && auditQueue) {
    try {
      await auditQueue.add('processAudit', { reportId, sourcePayload, userId, sourceType })
      logger.info(`[Queue Service] Job ${reportId} added to Redis BullMQ.`)
      return
    } catch (err) {
      logger.warn(`[Queue Service] BullMQ add failed: ${err.message}. Executing in-process fallback.`)
    }
  } else {
    logger.info(`[Queue Service] Redis offline — running job ${reportId} via in-process fallback.`)
  }

  setImmediate(() => {
    runAuditPipeline(reportId, sourcePayload, userId, updateProgressFallback, sourceType)
      .catch((err) => logger.error(`[Queue Fallback] Uncaught exception: ${err.message}`))
  })
}
