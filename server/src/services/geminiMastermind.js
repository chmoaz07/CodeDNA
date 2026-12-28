/**
 * @file server/src/services/geminiMastermind.js
 * @description CodeDNA v2.0 Explainable AI (XAI) Synthesis Service.
 * Produces plain-English executive verdicts, architectural findings, and viva focus
 * areas grounded strictly in projectBlueprint, ISO/IEC 5055 health, AST hotspots, and Git provenance.
 */

'use strict';

const { generateStructuredJson } = require('../config/gemini.config');
const { sanitizePath } = require('../utils/pathSanitizer');
const logger = require('../utils/logger');

const MASTERMIND_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    executiveVerdict: {
      type: 'OBJECT',
      description: 'Concise top-level verdict for university FYP evaluators.',
      properties: {
        headline: {
          type: 'STRING',
          description: 'Plain-English summary sentence (max 16 words).'
        },
        summaryNarrative: {
          type: 'STRING',
          description: 'Three to four clear sentences readable in 15 seconds, citing actual project modules, ISO/IEC 5055 scores, and Git history status.'
        },
        confidenceScore: {
          type: 'NUMBER',
          description: 'Integer 0 to 100 aligned strictly with observed evidence completeness (Git history, test evidence, static coverage).'
        },
        primaryRiskCategory: {
          type: 'STRING',
          enum: [
            'WELL_STRUCTURED_PROJECT',
            'MODERATE_ENGINEERING_GAPS',
            'HIGH_VERIFICATION_PRIORITY',
            'INCOMPLETE_EVIDENCE',
            'STACK_OUT_OF_SCOPE'
          ],
          description: 'Overall engineering and oral-verification priority classification.'
        }
      },
      required: ['headline', 'summaryNarrative', 'confidenceScore', 'primaryRiskCategory']
    },
    architecturalFindings: {
      type: 'ARRAY',
      description: 'Two to five plain-English observations tied to actual files, models, routes, or ISO/IEC 5055 dimensions.',
      minItems: 2,
      maxItems: 5,
      items: {
        type: 'OBJECT',
        properties: {
          area: { type: 'STRING', description: 'Domain area e.g. Maintainability, Reliability, Security, Architecture, Data Layer' },
          severity: { type: 'STRING', enum: ['info', 'warning', 'critical'] },
          explanation: { type: 'STRING', description: 'Plain-English explanation referencing concrete evidence.' },
          file: { type: 'STRING', description: 'Relevant project-relative file path.' }
        },
        required: ['area', 'severity', 'explanation', 'file']
      }
    },
    evaluatorFocusAreas: {
      type: 'ARRAY',
      description: 'Three to five practical viva defense probing topics tied to real feature flows or engineering risk areas.',
      minItems: 3,
      maxItems: 5,
      items: {
        type: 'OBJECT',
        properties: {
          topic: { type: 'STRING', description: 'Short probing topic title.' },
          targetFile: { type: 'STRING', description: 'Target project-relative file path.' },
          rationale: { type: 'STRING', description: 'Why evaluators should verify developer comprehension here.' }
        },
        required: ['topic', 'targetFile', 'rationale']
      }
    }
  },
  required: ['executiveVerdict', 'architecturalFindings', 'evaluatorFocusAreas']
};

const SYSTEM_PROMPT = `You are a Senior University Computer Science FYP Evaluator and Software Engineering Reviewer specializing in MERN and MEAN web applications.

You will receive a structured forensic digest built strictly from deterministic Babel AST inspection:
- projectBlueprintSummary: detected stack, Mongoose models, mounted Express routes, controllers, frontend pages/state, and end-to-end feature flows.
- iso5055Health: Code Structure & Cleanliness (Maintainability), Crash & Error Safety (Reliability), and Security Hygiene scores.
- provenance: whether Git history or only a ZIP archive was submitted, commit count, and active days.
- topAstHotspots & fileMetrics: real functions/files with complexity, nesting, duplication, or missing error boundaries.

RULES:
1. Ground every finding and viva focus area strictly in filenames, models, routes, flows, and scores present in the digest. Never invent files or scores.
2. Write clear, conversational English so any CS professor can read the summary in 15 seconds.
3. Align confidenceScore strictly with available verification evidence (lower when ZIP-only or missing tests; higher only with verified Git history and rich codebase coverage).
4. Do NOT claim plagiarism or unauthorized code authorship from static metrics alone; frame areas as engineering gaps or oral-verification priorities.
5. Output valid JSON conforming strictly to the provided schema.`;

/**
 * Normalizes a forensic digest from either an AuditReport document or pipeline snapshot.
 */
function buildForensicDigest(report) {
  if (!report || typeof report !== 'object') return null;

  const fileAnalyses = Array.isArray(report.fileAnalyses) ? report.fileAnalyses : [];
  const topAstHotspots = fileAnalyses
    .flatMap((f) => (f.violations || []).map((v) => ({
      file: sanitizePath(f.filePath),
      function: v.functionName || 'module',
      type: v.violationType || v.issueType || 'Structural Issue',
      line: v.lineStart || 1,
      severity: v.severity || 'warning'
    })))
    .filter((v) => /complex|nest|dry|error|security|coupled|oversized/i.test(v.type))
    .slice(0, 15);

  const fileMetrics = fileAnalyses.slice(0, 30).map((f) => ({
    file: sanitizePath(f.filePath),
    layer: f.layer || 'shared',
    linesOfCode: f.linesOfCode || 0,
    avgComplexity: f.avgComplexity || 0,
    maxNesting: f.maxNesting || 0,
    isOversizedModule: Boolean(f.isGodModule),
    violationCount: f.violations?.length ?? 0,
    functionCount: f.functions?.length ?? 0
  }));

  const bp = report.projectBlueprint;
  const projectBlueprintSummary = bp ? {
    stackProfile: bp.stackProfile,
    models: (bp.models || []).slice(0, 15).map((m) => ({
      name: m.name,
      file: m.file,
      fields: (m.fields || []).slice(0, 8),
      references: m.references || []
    })),
    routes: (bp.routes || []).slice(0, 25).map((r) => `${r.method} ${r.path} -> ${r.handlerName} (${r.file})`),
    controllers: (bp.controllers || []).slice(0, 20).map((c) => ({
      name: c.name,
      file: c.file,
      modelsReferenced: c.modelsReferenced || [],
      hasTryCatch: Boolean(c.hasTryCatch)
    })),
    frontendPages: (bp.frontendPages || []).slice(0, 20).map((p) => ({
      name: p.name,
      file: p.file,
      kind: p.kind,
      apiCalls: p.apiCalls || []
    })),
    featureFlows: (bp.featureFlows || []).slice(0, 8)
  } : (report.projectBlueprintSummary || null);

  const iso = report.iso5055Health;
  const eng = report.projectEngineeringQuality;

  return {
    submissionName: report.submissionName || 'Project Submission',
    totalFilesScanned: report.totalFilesScanned ?? fileAnalyses.length,
    backendFilesAnalyzed: report.backendFilesAnalyzed ?? fileAnalyses.length,
    provenance: report.provenance ? {
      sourceType: report.provenance.sourceType,
      commitCount: report.provenance.commitCount || 0,
      activeDevelopmentDays: report.provenance.activeDevelopmentDays || 0,
      authorCount: report.provenance.authorship?.length ?? 0,
      evidenceConfidenceScore: report.provenance.evidenceConfidence?.score ?? 0,
      evidenceStatus: report.provenance.evidenceConfidence?.status || 'No History'
    } : null,
    iso5055Health: iso ? {
      standard: iso.standard,
      overallScore: iso.overallScore,
      maintainability: iso.maintainability ? { score: iso.maintainability.score, summary: iso.maintainability.plainEnglishSummary } : null,
      reliability: iso.reliability ? { score: iso.reliability.score, summary: iso.reliability.plainEnglishSummary } : null,
      security: iso.security ? { score: iso.security.score, summary: iso.security.plainEnglishSummary } : null
    } : {
      standard: 'ISO/IEC 5055:2021',
      overallScore: eng?.overallScore ?? null,
      maintainability: eng?.maintainability ? { score: eng.maintainability.score, summary: eng.maintainability.evidence } : null,
      reliability: eng?.reliability ? { score: eng.reliability.score, summary: eng.reliability.evidence } : null,
      security: eng?.security ? { score: eng.security.score, summary: eng.security.evidence } : null
    },
    evidenceConfidence: report.evidenceConfidence?.score ?? null,
    projectBlueprintSummary,
    topAstHotspots,
    fileMetrics
  };
}

/**
 * Deterministic plain-English fallback verdict when Gemini API is offline or unavailable.
 */
function generateFallbackVerdict(forensicDigest) {
  if (!forensicDigest || typeof forensicDigest !== 'object') return null;

  const files = forensicDigest.fileMetrics || [];
  const hotspots = forensicDigest.topAstHotspots || forensicDigest.topComplexityHotspots || [];
  const bp = forensicDigest.projectBlueprintSummary || {};
  const iso = forensicDigest.iso5055Health || forensicDigest.engineeringQuality || {};
  const overallScore = iso.overallScore ?? 0;
  const prov = forensicDigest.provenance || {};
  const hasGit = prov.sourceType === 'git' && (prov.commitCount || 0) > 0;
  const totalFiles = forensicDigest.totalFilesScanned || forensicDigest.backendFilesAnalyzed || files.length || 0;

  let primaryRiskCategory = 'WELL_STRUCTURED_PROJECT';
  if (totalFiles === 0) {
    primaryRiskCategory = 'STACK_OUT_OF_SCOPE';
  } else if (!hasGit && overallScore < 65) {
    primaryRiskCategory = 'HIGH_VERIFICATION_PRIORITY';
  } else if (!hasGit) {
    primaryRiskCategory = 'INCOMPLETE_EVIDENCE';
  } else if (overallScore < 65 || hotspots.length >= 4) {
    primaryRiskCategory = 'MODERATE_ENGINEERING_GAPS';
  }

  const baseConfidence = forensicDigest.evidenceConfidence ?? (hasGit ? 55 : 30);
  const confidenceScore = Math.max(15, Math.min(95, Math.round(baseConfidence)));

  const models = bp.models || [];
  const routes = bp.routes || [];
  const pages = bp.frontendPages || [];
  const flows = bp.featureFlows || [];

  const headlineMap = {
    WELL_STRUCTURED_PROJECT: 'Well-structured project with verified repository history and sound engineering fundamentals.',
    MODERATE_ENGINEERING_GAPS: 'Working full-stack implementation with localized reliability or maintainability gaps to review.',
    HIGH_VERIFICATION_PRIORITY: 'Engineering gaps paired with missing Git history require focused viva verification.',
    INCOMPLETE_EVIDENCE: 'Static codebase analyzed cleanly; oral viva is essential since Git commit history is absent.',
    STACK_OUT_OF_SCOPE: 'Project contains insufficient in-scope source modules for full-stack evaluation.'
  };

  const stackLabel = bp.stackProfile?.frameworkType || 'JavaScript/TypeScript';
  const gitSentence = hasGit
    ? `Repository history records ${prov.commitCount} commit(s) across ${prov.activeDevelopmentDays || 1} active day(s).`
    : 'No Git commit history was included in this submission (ZIP snapshot only).';

  const summaryNarrative =
    `Analyzed ${totalFiles} project file(s) using deterministic Babel AST inspection across the ${stackLabel} architecture ` +
    `(${models.length} model(s), ${routes.length} route(s), ${pages.length} UI module(s)). ` +
    `ISO/IEC 5055 composite code health scored ${overallScore}/100 with ${hotspots.length} AST hotspot(s) flagged. ` +
    `${gitSentence}`;

  const defaultFile = files[0]?.file || models[0]?.file || 'app.js';
  const architecturalFindings = [];

  if (iso.maintainability) {
    architecturalFindings.push({
      area: 'Maintainability',
      severity: (iso.maintainability.score ?? 100) < 60 ? 'warning' : 'info',
      explanation: iso.maintainability.summary || `Code structure & cleanliness scored ${iso.maintainability.score ?? 0}/100.`,
      file: hotspots[0]?.file || defaultFile
    });
  }
  if (iso.reliability) {
    architecturalFindings.push({
      area: 'Reliability',
      severity: (iso.reliability.score ?? 100) < 65 ? 'warning' : 'info',
      explanation: iso.reliability.summary || `Crash & error safety scored ${iso.reliability.score ?? 0}/100.`,
      file: bp.controllers?.[0]?.file || defaultFile
    });
  }
  if (iso.security) {
    architecturalFindings.push({
      area: 'Security',
      severity: (iso.security.score ?? 100) < 70 ? 'critical' : 'info',
      explanation: iso.security.summary || `Security hygiene scored ${iso.security.score ?? 0}/100.`,
      file: defaultFile
    });
  }
  while (architecturalFindings.length < 2) {
    architecturalFindings.push({
      area: 'Architecture',
      severity: 'info',
      explanation: `Extracted ${flows.length} stitched feature flow(s) and ${models.length} data schema(s) across the codebase.`,
      file: defaultFile
    });
  }

  const evaluatorFocusAreas = [];
  if (flows[0]) {
    evaluatorFocusAreas.push({
      topic: `${flows[0].featureName} Request Lifecycle`,
      targetFile: flows[0].frontendFiles?.[0] || bp.controllers?.[0]?.file || defaultFile,
      rationale: `Ask the student to trace ${flows[0].endpoints?.[0] || 'this core endpoint'} through middleware, controller execution, and Mongoose schema persistence.`
    });
  }
  if (bp.controllers?.[0]) {
    evaluatorFocusAreas.push({
      topic: `Controller Error Handling in ${bp.controllers[0].name}`,
      targetFile: bp.controllers[0].file,
      rationale: 'Verify whether the student understands database failure handling, status codes, and input validation in this core handler.'
    });
  }
  if (models[0]) {
    evaluatorFocusAreas.push({
      topic: `Schema Design & Relationships (${models[0].name})`,
      targetFile: models[0].file,
      rationale: 'Probe why specific fields and MongoDB references were structured this way and how schema changes impact downstream APIs.'
    });
  }
  if (hotspots[0]) {
    evaluatorFocusAreas.push({
      topic: `Refactoring AST Hotspot (${hotspots[0].function})`,
      targetFile: hotspots[0].file,
      rationale: `Explore why "${hotspots[0].type}" was flagged on line ${hotspots[0].line} and how the logic could be simplified cleanly.`
    });
  }
  while (evaluatorFocusAreas.length < 3) {
    evaluatorFocusAreas.push({
      topic: 'End-to-End Application Architecture',
      targetFile: defaultFile,
      rationale: 'Verify how frontend UI actions communicate with backend routes, middleware, and persistent storage.'
    });
  }

  return {
    executiveVerdict: {
      headline: headlineMap[primaryRiskCategory] || headlineMap.MODERATE_ENGINEERING_GAPS,
      summaryNarrative,
      confidenceScore,
      primaryRiskCategory
    },
    architecturalFindings: architecturalFindings.slice(0, 5),
    evaluatorFocusAreas: evaluatorFocusAreas.slice(0, 5),
    modelUsed: 'deterministic-fallback'
  };
}

/**
 * Runs XAI executive synthesis via centralized Gemini config, falling back deterministically if offline.
 */
async function runGeminiMastermind(forensicDigest) {
  const startTime = Date.now();
  try {
    if (!forensicDigest || typeof forensicDigest !== 'object') {
      logger.warn('[Mastermind] Invalid forensicDigest provided — skipping.');
      return null;
    }

    const digestString = JSON.stringify(forensicDigest, null, 2);
    const result = await generateStructuredJson({
      systemInstruction: SYSTEM_PROMPT,
      userPrompt: `Analyze this CodeDNA v2.0 project forensic digest and generate the evaluator synthesis:\n\n${digestString}`,
      responseSchema: MASTERMIND_RESPONSE_SCHEMA,
      temperature: 0.2,
      topP: 0.8,
      maxOutputTokens: 4096,
      tag: 'Mastermind'
    });

    if (result?.parsed?.executiveVerdict && Array.isArray(result.parsed.architecturalFindings) && Array.isArray(result.parsed.evaluatorFocusAreas)) {
      const elapsed = Date.now() - startTime;
      logger.info(`[Mastermind] XAI synthesis complete in ${elapsed}ms via ${result.modelUsed}. Risk: ${result.parsed.executiveVerdict.primaryRiskCategory}`);
      return { ...result.parsed, modelUsed: result.modelUsed };
    }

    logger.info('[Mastermind] Using deterministic v2.0 fallback synthesis from ISO/IEC 5055 & blueprint telemetry.');
    return generateFallbackVerdict(forensicDigest);
  } catch (err) {
    logger.warn(`[Mastermind] Unexpected error during XAI synthesis: ${err.message}. Returning deterministic fallback.`);
    return generateFallbackVerdict(forensicDigest);
  }
}

module.exports = { runGeminiMastermind, buildForensicDigest, generateFallbackVerdict };
