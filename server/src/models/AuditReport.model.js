/**
 * @file src/models/AuditReport.model.js
 * @description Mongoose schema for CodeDNA forensic audit reports.
 * Phase 1 XAI: Added mastermindVerdict to persist Gemini Mastermind synthesis.
 */

const mongoose = require('mongoose');

const CodeViolationSchema = new mongoose.Schema(
  {
    id: { type: String }, // UUID/Identifier
    filename: { type: String }, // Name of the file
    violationType: { type: String, required: true }, // Flex/dynamic description (e.g. Callback Hell)
    message: { type: String },
    severity: { type: String, enum: ['warning', 'critical'], default: 'warning' },
    lineStart: { type: Number, required: true },
    lineEnd: { type: Number, required: true },
    snippet: { type: String, required: true },
    recommendation: { type: String }, // Refactoring action plan text
    remediation: {
      explanation: { type: String },
      suggestedRefactor: { type: String },
    },
  },
  { _id: false }
);

const FunctionSummarySchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    lineStart: { type: Number, required: true },
    lineEnd: { type: Number, required: true },
    snippet: { type: String, default: "" },
  },
  { _id: false }
);

// --- Sub-schema: Per-file structural analysis ---
const FileAnalysisSchema = new mongoose.Schema(
  {
    filePath: { type: String, required: true },
    layer: { type: String, default: 'unknown' },
    moduleRoles: [{ type: String }],
    linesOfCode: { type: Number, default: 0 },
    isGodModule: { type: Boolean, default: false },
    
    // Line-by-line structural issues discovered via AST parsing
    violations: [CodeViolationSchema],
    
    // Dependencies imported by this file (used for coupling graph)
    imports: [{ type: String }],

    // Extracted function boundaries and snippets
    functions: [FunctionSummarySchema],
    
    // Metric highlights for fast UI rendering
    avgComplexity: { type: Number, default: 0 },
    maxNesting: { type: Number, default: 0 },
    errorCoverage: { type: Number, default: 0 },

    // Full code content stored in the DB for Monaco rendering
    codeContent: { type: String, default: "" },
  },
  { _id: false }
);

// --- Sub-schema: The Phase 6 Evidence Metric ---
const EvidenceMetricSchema = new mongoose.Schema(
  {
    score: { type: Number, min: 0, max: 100, default: null },
    evidence: { type: String, default: 'Pending analysis.' },
    fileReferences: [{ type: String }],
    lineReferences: [{ type: String }],
    rubric: { type: String, default: 'Standardized evaluation metric.' },
    metricVersion: { type: String, default: 'v2.0.0' },
    confidence: { type: Number, min: 0, max: 100, default: 0 },
    improvementRecommendation: { type: String, default: '' },
  },
  { _id: false }
);

const ProjectEngineeringQualitySchema = new mongoose.Schema(
  {
    architecture: EvidenceMetricSchema,
    maintainability: EvidenceMetricSchema,
    testing: EvidenceMetricSchema,
    security: EvidenceMetricSchema,
    reliability: EvidenceMetricSchema,
    dependencies: EvidenceMetricSchema,
    documentation: EvidenceMetricSchema,
    overallScore: { type: Number, min: 0, max: 100, default: null }
  },
  { _id: false }
);

const VerifiedDeveloperCompetencySchema = new mongoose.Schema(
  {
    comprehension: EvidenceMetricSchema,
    diagnosis: EvidenceMetricSchema,
    implementation: EvidenceMetricSchema,
    testingAbility: EvidenceMetricSchema,
    debugging: EvidenceMetricSchema,
    designReasoning: EvidenceMetricSchema,
    aiAssistanceIndicator: { type: Boolean, default: false }, // Zero-weight, optional signal
    overallScore: { type: Number, min: 0, max: 100, default: null },
    soloSummary: {
      level: { type: Number, min: 1, max: 5, default: null },
      label: { type: String, default: null },
      gradedMode: { type: String, default: null }
    }
  },
  { _id: false }
);

const EvidenceConfidenceSchema = new mongoose.Schema(
  {
    score: { type: Number, min: 0, max: 100, default: 0 },
    factors: {
      repositoryCompleteness: { type: Boolean, default: false },
      gitHistoryPresent: { type: Boolean, default: false },
      providerIdentityMatch: { type: Boolean, default: false },
      vivaCompleted: { type: Boolean, default: false },
      liveEditCompleted: { type: Boolean, default: false },
      testEvidencePresent: { type: Boolean, default: false },
      evaluatorVerified: { type: Boolean, default: false }
    }
  },
  { _id: false }
);

const RoleFitSchema = new mongoose.Schema(
  {
    frontend: { type: Number, min: 0, max: 100, default: null },
    backend: { type: Number, min: 0, max: 100, default: null },
    fullStack: { type: Number, min: 0, max: 100, default: null },
    testing: { type: Number, min: 0, max: 100, default: null },
    security: { type: Number, min: 0, max: 100, default: null }
  },
  { _id: false }
);

// ---------------------------------------------------------------------------
// Phase 2 v2.0: ISO/IEC 5055 Health, Rubric Evaluation & Project Blueprint
// ---------------------------------------------------------------------------

const ISO5055DimensionSchema = new mongoose.Schema(
  {
    label: { type: String, required: true },
    score: { type: Number, min: 0, max: 100, default: 0 },
    grade: { type: String, default: 'N/A' },
    plainEnglishSummary: { type: String, default: '' },
    issueCount: { type: Number, default: 0 },
    metrics: { type: mongoose.Schema.Types.Mixed, default: {} }
  },
  { _id: false }
);

const ISO5055HealthSchema = new mongoose.Schema(
  {
    standard: { type: String, default: 'ISO/IEC 5055:2021' },
    overallScore: { type: Number, min: 0, max: 100, default: null },
    maintainability: ISO5055DimensionSchema,
    reliability: ISO5055DimensionSchema,
    security: ISO5055DimensionSchema
  },
  { _id: false }
);

const RubricEvaluationSchema = new mongoose.Schema(
  {
    preset: { type: String, default: 'genai_viva' },
    label: { type: String, default: 'GenAI-Era Viva Focus' },
    codeHealthWeight: { type: Number, min: 0, max: 1, default: 0.30 },
    vivaWeight: { type: Number, min: 0, max: 1, default: 0.70 },
    codeHealthScore: { type: Number, min: 0, max: 100, default: null },
    provisionalCodeHealthScore: { type: Number, min: 0, max: 100, default: null },
    vivaScore: { type: Number, min: 0, max: 100, default: null },
    finalScore: { type: Number, min: 0, max: 100, default: null },
    status: { type: String, enum: ['awaiting_viva', 'finalized', 'out_of_scope'], default: 'awaiting_viva' }
  },
  { _id: false }
);

const ProjectBlueprintSchema = new mongoose.Schema(
  {
    stackProfile: {
      frameworkType: { type: String, default: 'Full-Stack-JS' },
      frontendFramework: { type: String, default: 'None' },
      backendFramework: { type: String, default: 'None' },
      database: { type: String, default: 'None' },
      stateManagement: [{ type: String }],
      authMechanisms: [{ type: String }],
      realtime: { type: Boolean, default: false }
    },
    models: [
      {
        name: { type: String },
        file: { type: String },
        fields: [{ type: String }],
        references: [{ type: String }],
        hasTimestamps: { type: Boolean, default: false }
      }
    ],
    routes: [
      {
        method: { type: String },
        path: { type: String },
        file: { type: String },
        middlewares: [{ type: String }],
        handlerName: { type: String }
      }
    ],
    controllers: [
      {
        name: { type: String },
        file: { type: String },
        isAsync: { type: Boolean, default: false },
        hasTryCatch: { type: Boolean, default: false },
        modelsReferenced: [{ type: String }],
        httpStatusCodes: [{ type: Number }],
        lineStart: { type: Number },
        lineEnd: { type: Number },
        snippet: { type: String }
      }
    ],
    frontendPages: [
      {
        name: { type: String },
        file: { type: String },
        kind: { type: String, enum: ['page', 'component', 'state-slice', 'service'] },
        hooksOrDecorators: [{ type: String }],
        apiCalls: [{ type: String }],
        stateSlicesUsed: [{ type: String }]
      }
    ],
    featureFlows: [
      {
        featureName: { type: String },
        frontendFiles: [{ type: String }],
        endpoints: [{ type: String }],
        middlewares: [{ type: String }],
        controllers: [{ type: String }],
        models: [{ type: String }],
        summary: { type: String }
      }
    ],
    summaryCounts: {
      totalFiles: { type: Number, default: 0 },
      frontendFiles: { type: Number, default: 0 },
      backendFiles: { type: Number, default: 0 },
      sharedFiles: { type: Number, default: 0 },
      testFiles: { type: Number, default: 0 },
      modelsCount: { type: Number, default: 0 },
      routesCount: { type: Number, default: 0 },
      controllersCount: { type: Number, default: 0 },
      pagesCount: { type: Number, default: 0 },
      featureFlowsCount: { type: Number, default: 0 }
    }
  },
  { _id: false }
);

// ---------------------------------------------------------------------------
// Phase 1 XAI: Gemini Mastermind Verdict Sub-Schemas
// These mirror the JSON response schema in geminiMastermind.js exactly.
// ---------------------------------------------------------------------------

const MastermindExecutiveVerdictSchema = new mongoose.Schema(
  {
    headline: { type: String, default: null },
    summaryNarrative: { type: String, default: null },
    confidenceScore: { type: Number, min: 0, max: 100, default: null },
    primaryRiskCategory: {
      type: String,
      enum: [
        'WELL_STRUCTURED_PROJECT',
        'MODERATE_ENGINEERING_GAPS',
        'HIGH_VERIFICATION_PRIORITY',
        'INCOMPLETE_EVIDENCE',
        'STACK_OUT_OF_SCOPE',
        null
      ],
      default: null
    }
  },
  { _id: false }
);

const ArchitecturalFindingSchema = new mongoose.Schema(
  {
    area: { type: String, required: true },
    severity: { type: String, enum: ['info', 'warning', 'critical'], default: 'info' },
    explanation: { type: String, required: true },
    file: { type: String, default: 'app.js' }
  },
  { _id: false }
);

const EvaluatorFocusAreaSchema = new mongoose.Schema(
  {
    topic: { type: String, required: true },
    targetFile: { type: String, default: 'app.js' },
    rationale: { type: String, required: true }
  },
  { _id: false }
);

const MastermindVerdictSchema = new mongoose.Schema(
  {
    executiveVerdict:      { type: MastermindExecutiveVerdictSchema, default: null },
    architecturalFindings: [ArchitecturalFindingSchema],
    evaluatorFocusAreas:   [EvaluatorFocusAreaSchema],
    outlierAttributions:   [mongoose.Schema.Types.Mixed],
    adversarialVivaSuite:  [mongoose.Schema.Types.Mixed],
    // Metadata
    generatedAt:  { type: Date, default: null },
    modelUsed:    { type: String, default: 'deterministic-fallback' },
    digestVersion: { type: String, default: 'v2' }
  },
  { _id: false }
);

const VivaQuestionSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    part: { type: Number, default: 1 },
    category: { type: String, default: 'system_overview' },
    categoryLabel: { type: String, default: 'System Overview & Architecture' },
    academicBasis: { type: String, default: '' },
    difficulty: { type: String, enum: ['basic', 'intermediate', 'applied'], default: 'intermediate' },
    plainEnglishContext: { type: String, default: '' },
    targetFunction: { type: String, default: 'Project Module' },
    targetFile: { type: String, default: 'Codebase' },
    functionName: { type: String, default: 'Project Module' },
    fileName: { type: String, default: 'Codebase' },
    metricType: { type: String, default: 'general' },
    metricValue: { type: String, default: 'Architectural Defense' },
    question: { type: String, required: true },
    expectedAnswerGuide: [{ type: String }],
    redFlagIndicator: { type: String, default: '' },
    expectedConcepts: [{ type: String }],
    codeSnippet: { type: String }
  },
  { _id: false }
);

// --- Root Audit Report Schema ---
const AuditReportSchema = new mongoose.Schema(
  {
    vivaQuestions: [VivaQuestionSchema],
    vivaQuestionBank: [VivaQuestionSchema],
    vivaGenerationModel: { type: String, default: 'deterministic-blueprint' },

    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    submissionName: {
      type: String,
      required: true,
      trim: true,
    },
    candidateInfo: {
      name: { type: String, trim: true, maxlength: 120, default: '' },
      regNo: { type: String, trim: true, maxlength: 60, default: '' },
      email: { type: String, trim: true, lowercase: true, maxlength: 160, default: '' },
    },
    status: {
      type: String,
      enum: ['pending', 'processing', 'completed', 'failed'],
      default: 'pending',
      index: true,
    },
    progress: { type: Number, default: 0 },
    progressPhase: { type: String, default: 'Pending Ingestion' },
    errorMessage: { type: String, default: null },

    // Ingestion manifest
    fileManifest: [
      {
        relativePath: { type: String, required: true },
        language: { type: String, enum: ['javascript', 'typescript', 'jsx', 'tsx', 'unknown'] },
        framework: { type: String, enum: ['react', 'angular', 'express', 'node', 'mongoose', 'none', 'unknown'] },
        layer: { type: String, enum: ['frontend', 'backend', 'shared', 'test', 'configuration', 'generated', 'unsupported'] },
        sourceHash: { type: String },
        size: { type: Number },
        parseStatus: { type: String, enum: ['success', 'failed', 'skipped'] },
        exclusionReason: { type: String, default: null },
      },
    ],
    totalFilesScanned: { type: Number, default: 0 },
    backendFilesAnalyzed: { type: Number, default: 0 },

    // Repository Provenance (Phase 4)
    provenance: {
      sourceType: { type: String, enum: ['zip', 'git'], default: 'zip' },
      repositoryUrl: { type: String, default: null },
      branch: { type: String, default: null },
      headCommit: { type: String, default: null },
      commitCount: { type: Number, default: 0 },
      activeDevelopmentDays: { type: Number, default: 0 },
      authorship: [
        {
          author: { type: String },
          email: { type: String },
          commitCount: { type: Number },
          additions: { type: Number },
          deletions: { type: Number },
          isVerified: { type: Boolean, default: false }
        }
      ],
      evidenceConfidence: {
        score: { type: Number, min: 0, max: 100, default: 0 },
        explanation: { type: String, default: "No repository history provided." },
        status: { type: String, enum: ['No History', 'Repository History Observed', 'Provider Identity Matched', 'Candidate Authorship Verified'], default: 'No History' }
      }
    },

    // Core structural file analyses
    fileAnalyses: [FileAnalysisSchema],

    // Final competency and quality evaluation (ISO/IEC 5055 + Rubric + Backward-compatible projections)
    iso5055Health: { type: ISO5055HealthSchema, default: null },
    rubricEvaluation: { type: RubricEvaluationSchema, default: null },
    projectBlueprint: { type: ProjectBlueprintSchema, default: null },
    projectEngineeringQuality: ProjectEngineeringQualitySchema,
    verifiedDeveloperCompetency: VerifiedDeveloperCompetencySchema,
    evidenceConfidence: EvidenceConfidenceSchema,
    roleFit: RoleFitSchema,

    // Integrity hash & documentation artifacts
    artifactForensics: { type: mongoose.Schema.Types.Mixed, default: null },
    dependencyGraph: { type: mongoose.Schema.Types.Mixed, default: null },
    declaredDependencies: [{ type: String }],
    submissionArchiveHash: { type: String, default: null }, // Store raw zip hash
    auditSignature: { type: String, default: null }, // Ed25519 cryptographic signature replacing raw hash

    // --- Phase 2.0: Public share link ---
    // A short slug that allows unauthenticated viewing of a report.
    // null = report not yet made public. Set by the share endpoint.
    publicSlug: { type: String, unique: true, sparse: true },
    isPublic: { type: Boolean, default: false },

    // --- Phase 1 XAI: Gemini Mastermind Synthesis ---
    // Populated by geminiMastermind.runGeminiMastermind() after pipeline completes.
    // null = not yet generated or API unavailable.
    mastermindVerdict: { type: MastermindVerdictSchema, default: null },

  },
  {
    timestamps: true,
  }
);

AuditReportSchema.index({ createdAt: -1 });
AuditReportSchema.index({ user: 1, createdAt: -1 });

module.exports = mongoose.model('AuditReport', AuditReportSchema);
