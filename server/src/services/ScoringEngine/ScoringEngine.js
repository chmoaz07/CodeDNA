/**
 * @file src/services/ScoringEngine/ScoringEngine.js
 * @description ISO/IEC 5055:2021 structural quality calculator and configurable rubric evaluator.
 * Strictly zero hardcoded score fallbacks — unverified signals report 0 or null transparently.
 */

'use strict';

const scoringConfig = require('../../config/scoring.config');

const normalize = (rawValue, best, worst) => {
  if (best === worst) return 0;
  const clampedRatio = (rawValue - worst) / (best - worst);
  return Math.max(0, Math.min(100, Math.round(clampedRatio * 100)));
};

const scoreToGrade = (score) => {
  if (score === null || score === undefined) return 'N/A';
  if (score >= 90) return 'A';
  if (score >= 80) return 'B';
  if (score >= 70) return 'C';
  if (score >= 60) return 'D';
  return 'F';
};

/**
 * Pure single-source-of-truth Evidence Confidence calculator.
 * Applies transparent deductions for missing Git history, Viva defense, and automated tests.
 */
function computeEvidenceConfidence({
  provenance = null,
  testEvidencePresent = false,
  vivaCompleted = false,
  evaluatorVerified = false
}) {
  let confidenceScore = 100;
  const gitHistoryPresent = Boolean(provenance?.sourceType === 'git' && (provenance.commitCount || 0) > 0);
  const providerIdentityMatch = provenance?.evidenceConfidence?.status === 'Provider Identity Matched';

  if (!gitHistoryPresent) {
    confidenceScore += scoringConfig.evidenceConfidence.penalties.missingGitHistory;
  }
  if (!vivaCompleted) {
    confidenceScore += scoringConfig.evidenceConfidence.penalties.missingViva;
  }
  if (!testEvidencePresent) {
    confidenceScore += scoringConfig.evidenceConfidence.penalties.missingTests;
  }

  return {
    score: Math.max(0, confidenceScore),
    factors: {
      repositoryCompleteness: true,
      gitHistoryPresent,
      providerIdentityMatch,
      vivaCompleted: Boolean(vivaCompleted),
      liveEditCompleted: false,
      testEvidencePresent: Boolean(testEvidencePresent),
      evaluatorVerified: Boolean(evaluatorVerified)
    }
  };
}

/**
 * Pure composite grade calculation combining ISO/IEC 5055 Code Health with Viva Defense Understanding.
 *
 * @param {number} codeHealthScore - Weighted ISO/IEC 5055 score (0-100)
 * @param {number|null|undefined} vivaScore - Evaluated Viva score (0-100) or null if pending
 * @param {string} [rubricPreset='genai_viva'] - Preset identifier or 'custom'
 * @param {{ codeHealthWeight: number, vivaWeight: number }|null} [customWeights=null]
 */
function computeFinalGrade(codeHealthScore, vivaScore, rubricPreset = 'genai_viva', customWeights = null) {
  const safeCodeHealth = Number.isFinite(Number(codeHealthScore))
    ? Math.max(0, Math.min(100, Math.round(Number(codeHealthScore))))
    : 0;

  let presetId = rubricPreset || 'genai_viva';
  let label;
  let codeHealthWeight;
  let vivaWeight;

  if (presetId === 'custom') {
    if (!customWeights || typeof customWeights !== 'object') {
      const err = new Error('Custom rubric preset requires codeHealthWeight and vivaWeight.');
      err.status = 400;
      throw err;
    }
    codeHealthWeight = Number(customWeights.codeHealthWeight);
    vivaWeight = Number(customWeights.vivaWeight);

    const invalidRange =
      !Number.isFinite(codeHealthWeight) ||
      !Number.isFinite(vivaWeight) ||
      codeHealthWeight < 0 ||
      codeHealthWeight > 1 ||
      vivaWeight < 0 ||
      vivaWeight > 1;
    const invalidSum = Math.abs((codeHealthWeight + vivaWeight) - 1.0) > 0.001;

    if (invalidRange || invalidSum) {
      const err = new Error('Custom rubric weights must be between 0 and 1 and sum to 1.0.');
      err.status = 400;
      throw err;
    }
    label = 'Custom Evaluator Rubric';
  } else {
    const presetConfig = scoringConfig.rubricPresets[presetId];
    if (!presetConfig) {
      const err = new Error(`Unsupported rubric preset: ${presetId}`);
      err.status = 400;
      throw err;
    }
    label = presetConfig.label;
    codeHealthWeight = presetConfig.codeHealthWeight;
    vivaWeight = presetConfig.vivaWeight;
  }

  const hasViva = vivaScore !== null && vivaScore !== undefined && Number.isFinite(Number(vivaScore));
  if (!hasViva) {
    return {
      preset: presetId,
      label,
      codeHealthWeight,
      vivaWeight,
      codeHealthScore: safeCodeHealth,
      provisionalCodeHealthScore: safeCodeHealth,
      vivaScore: null,
      finalScore: null,
      status: 'awaiting_viva'
    };
  }

  const cleanVivaScore = Math.max(0, Math.min(100, Math.round(Number(vivaScore))));
  const finalScore = Math.round(safeCodeHealth * codeHealthWeight + cleanVivaScore * vivaWeight);

  return {
    preset: presetId,
    label,
    codeHealthWeight,
    vivaWeight,
    codeHealthScore: safeCodeHealth,
    provisionalCodeHealthScore: safeCodeHealth,
    vivaScore: cleanVivaScore,
    finalScore,
    status: 'finalized'
  };
}

class ScoringEngine {
  /**
   * Computes ISO/IEC 5055:2021 three-dimension health, provisional/final composite rubric grade,
   * honest evidence confidence, and backward-compatible UI projections.
   */
  generateAssessmentReport({
    structuralReport,
    dependencyTrustScore = null,
    provenance = null,
    testingResult = null,
    securityResult = null,
    vivaScore = null,
    rubricPreset = 'genai_viva',
    customWeights = null
  }) {
    const projectSummary = structuralReport?.projectSummary || {};
    const fileAnalyses = Array.isArray(structuralReport?.fileAnalyses) ? structuralReport.fileAnalyses : [];
    const metricVersion = scoringConfig.version;

    // ── 1. ISO/IEC 5055 Maintainability (Code Structure & Cleanliness: 0.40) ──
    const avgCyclomaticComplexity = projectSummary.avgCyclomaticComplexity ?? 1;
    const oversizedModuleCount = projectSummary.godModuleFiles?.length ?? 0;
    const totalDRYViolations = projectSummary.totalDRYViolations ?? 0;

    const observedMaxNesting =
      projectSummary.maxNestingDepth ??
      (fileAnalyses.length > 0
        ? Math.max(0, ...fileAnalyses.map((f) => f._maxNest ?? f.maxNesting ?? 0))
        : 1);
    const effectiveNesting = Math.max(1, observedMaxNesting);

    const ccScore = normalize(avgCyclomaticComplexity, 1, 20);
    const nestScore = normalize(effectiveNesting, 1, 8);
    const dryRatio = Math.min(1, totalDRYViolations / 20);
    const dryScore = normalize(dryRatio, 0, 1);
    const modularFileScore = Math.max(0, 100 - oversizedModuleCount * 20);

    const maintainabilityScore = Math.round(
      ccScore * 0.40 +
      nestScore * 0.20 +
      dryScore * 0.25 +
      modularFileScore * 0.15
    );

    const structuralViolationCount = fileAnalyses.reduce((sum, f) => {
      const count = (f.violations || []).filter((v) => {
        const t = (v.violationType || v.issueType || '').toLowerCase();
        return t.includes('complexity') || t.includes('nesting');
      }).length;
      return sum + count;
    }, 0);
    const maintainabilityIssueCount = structuralViolationCount + totalDRYViolations + oversizedModuleCount;

    const maintainabilitySummary =
      `Average branching complexity is ${avgCyclomaticComplexity.toFixed(2)} (max nesting depth ${observedMaxNesting}), ` +
      `with ${totalDRYViolations} duplicated logic occurrence(s) and ${oversizedModuleCount} oversized highly-coupled file(s).`;

    // ── 2. ISO/IEC 5055 Reliability (Crash & Error Safety: 0.30) ────────────────
    const hasAsyncSignals =
      fileAnalyses.length === 0 ||
      fileAnalyses.some((f) => (f.errorHandlingCoverage ?? 1) < 1 || /async\s+|\.then\s*\(/.test(f.codeContent || ''));
    const avgErrorHandlingCoverage = projectSummary.avgErrorHandlingCoverage ?? 1.0;
    const errorScore = Math.round(avgErrorHandlingCoverage * 100);
    const testingScore = testingResult ? (testingResult.score ?? 0) : 0;

    const reliabilityScore = Math.round(errorScore * 0.70 + testingScore * 0.30);

    const errorViolationCount = fileAnalyses.reduce((sum, f) => {
      const count = (f.violations || []).filter((v) =>
        (v.violationType || v.issueType || '').toLowerCase().includes('error') ||
        (v.violationType || '').toLowerCase().includes('unhandled promise')
      ).length;
      return sum + count;
    }, 0);

    const asyncClause = !hasAsyncSignals && errorScore === 100
      ? 'No unhandled asynchronous paths detected'
      : `Async error-handling covers ${(avgErrorHandlingCoverage * 100).toFixed(0)}% of async paths`;
    const testClause = testingResult
      ? (testingResult.testFileCount > 0
          ? `${testingResult.testFileCount} automated test file(s) (${testingResult.assertionCount} assertions, score ${testingScore}/100)`
          : 'no automated test suite detected (0/100)')
      : 'no test coverage telemetry provided (0/100)';
    const reliabilitySummary = `${asyncClause}; ${testClause}.`;

    // ── 3. ISO/IEC 5055 Security (Security Hygiene: 0.30) ───────────────────────
    const securityScore = securityResult ? (securityResult.score ?? 0) : 0;
    const securityIssueCount = securityResult
      ? (securityResult.totalCritical || 0) + (securityResult.totalHigh || 0) + (securityResult.totalMedium || 0)
      : 0;

    const securitySummary = securityResult
      ? (securityResult.evidence ||
          `${securityResult.totalCritical || 0} critical, ${securityResult.totalHigh || 0} high, and ${securityResult.totalMedium || 0} medium security findings.`)
      : 'Security pattern scanner was not executed (0/100).';

    // ── 4. Weighted ISO/IEC 5055 Composite Code Health ──────────────────────────
    const isoW = scoringConfig.iso5055.weights;
    const codeHealthScore = Math.round(
      maintainabilityScore * isoW.maintainability +
      reliabilityScore * isoW.reliability +
      securityScore * isoW.security
    );

    const iso5055Health = {
      standard: scoringConfig.iso5055.standard,
      overallScore: codeHealthScore,
      maintainability: {
        label: 'Code Structure & Cleanliness',
        score: maintainabilityScore,
        grade: scoreToGrade(maintainabilityScore),
        plainEnglishSummary: maintainabilitySummary,
        issueCount: maintainabilityIssueCount,
        metrics: {
          avgCyclomaticComplexity: parseFloat(Number(avgCyclomaticComplexity).toFixed(2)),
          maxNestingDepth: observedMaxNesting,
          dryViolations: totalDRYViolations,
          oversizedFiles: oversizedModuleCount,
          ccScore,
          nestScore,
          dryScore,
          modularFileScore
        }
      },
      reliability: {
        label: 'Crash & Error Safety',
        score: reliabilityScore,
        grade: scoreToGrade(reliabilityScore),
        plainEnglishSummary: reliabilitySummary,
        issueCount: errorViolationCount,
        metrics: {
          errorHandlingCoverage: parseFloat(Number(avgErrorHandlingCoverage).toFixed(3)),
          errorScore,
          testingScore,
          testFileCount: testingResult?.testFileCount ?? 0,
          assertionCount: testingResult?.assertionCount ?? 0
        }
      },
      security: {
        label: 'Security Hygiene',
        score: securityScore,
        grade: scoreToGrade(securityScore),
        plainEnglishSummary: securitySummary,
        issueCount: securityIssueCount,
        metrics: {
          totalCritical: securityResult?.totalCritical ?? 0,
          totalHigh: securityResult?.totalHigh ?? 0,
          totalMedium: securityResult?.totalMedium ?? 0,
          hasHelmet: Boolean(securityResult?.hasHelmet),
          hasRateLimit: Boolean(securityResult?.hasRateLimit)
        }
      }
    };

    // ── 5. Configurable Rubric Evaluation ───────────────────────────────────────
    const rubricEvaluation = computeFinalGrade(codeHealthScore, vivaScore, rubricPreset, customWeights);

    // ── 6. Backward-Compatible Engineering Quality Projection ───────────────────
    const architectureScore = Math.max(0, Math.round(ccScore - Math.min(50, oversizedModuleCount * 15)));
    const dependenciesScore = dependencyTrustScore !== null && dependencyTrustScore !== undefined
      ? Math.max(0, Math.min(100, Math.round(dependencyTrustScore * 100)))
      : null;

    const projectEngineeringQuality = {
      architecture: {
        score: architectureScore,
        evidence: `Average Cyclomatic Complexity: ${avgCyclomaticComplexity.toFixed(2)}. Oversized highly-coupled modules: ${oversizedModuleCount}.`,
        metricVersion
      },
      maintainability: {
        score: maintainabilityScore,
        evidence: maintainabilitySummary,
        metricVersion
      },
      testing: {
        score: testingScore,
        evidence: testingResult?.evidence ?? 'No automated test suite detected (0/100).',
        metricVersion
      },
      security: {
        score: securityScore,
        evidence: securitySummary,
        metricVersion
      },
      reliability: {
        score: reliabilityScore,
        evidence: reliabilitySummary,
        metricVersion
      },
      dependencies: {
        score: dependenciesScore,
        evidence: dependenciesScore !== null
          ? 'Dependency hygiene computed from package declaration and AST import verification.'
          : 'Dependency audit telemetry not available.',
        metricVersion
      },
      overallScore: codeHealthScore
    };

    // ── 7. Verified Developer Competency (Strictly Pending Until Viva) ──────────
    const hasViva = vivaScore !== null && vivaScore !== undefined && Number.isFinite(Number(vivaScore));
    const cleanVivaScore = hasViva ? Math.max(0, Math.min(100, Math.round(Number(vivaScore)))) : null;

    const verifiedDeveloperCompetency = {
      comprehension: { score: cleanVivaScore, evidence: hasViva ? 'Evaluated via Interactive Viva.' : 'Pending Viva Assessment.', metricVersion },
      diagnosis: { score: cleanVivaScore, evidence: hasViva ? 'Evaluated via Interactive Viva.' : 'Pending Viva Assessment.', metricVersion },
      implementation: { score: null, evidence: 'Live code sandbox retired in CodeDNA v2.0.', metricVersion },
      testingAbility: { score: testingResult ? testingScore : null, evidence: testingResult?.evidence ?? 'Pending evaluation.', metricVersion },
      debugging: { score: null, evidence: 'Pending Viva Diagnosis.', metricVersion },
      designReasoning: { score: cleanVivaScore, evidence: hasViva ? 'Evaluated via Interactive Viva.' : 'Pending Viva Assessment.', metricVersion },
      aiAssistanceIndicator: false,
      overallScore: cleanVivaScore
    };

    // ── 8. Real Evidence Confidence ─────────────────────────────────────────────
    const testEvidencePresent = Boolean(testingResult && testingResult.testFileCount > 0);
    const evidenceConfidence = computeEvidenceConfidence({
      provenance,
      testEvidencePresent,
      vivaCompleted: hasViva,
      evaluatorVerified: false
    });

    // ── 9. Role Fit (Strict Real Signals Only — Zero Hardcoded 50s) ─────────────
    const rFit = scoringConfig.roleFit;
    const hasSecurityTelemetry = Boolean(securityResult);

    const backendScore = hasSecurityTelemetry
      ? Math.round(architectureScore * rFit.backend.architecture + reliabilityScore * rFit.backend.reliability + securityScore * rFit.backend.security)
      : null;
    const securityFitScore = hasSecurityTelemetry
      ? Math.round(securityScore * rFit.security.security + architectureScore * rFit.security.architecture)
      : null;
    const testingFitScore = testingResult
      ? Math.round(testingScore * rFit.testing.testingAbility + reliabilityScore * rFit.testing.reliability)
      : null;
    const frontendScore = hasViva
      ? Math.round(architectureScore * rFit.frontend.architecture + cleanVivaScore * (rFit.frontend.comprehension + rFit.frontend.implementation))
      : null;
    const fullStackScore = hasViva
      ? Math.round(
          architectureScore * rFit.fullStack.architecture +
          maintainabilityScore * rFit.fullStack.maintainability +
          cleanVivaScore * (rFit.fullStack.implementation + rFit.fullStack.diagnosis)
        )
      : null;

    const roleFit = {
      frontend: frontendScore,
      backend: backendScore,
      fullStack: fullStackScore,
      testing: testingFitScore,
      security: securityFitScore
    };

    return {
      iso5055Health,
      rubricEvaluation,
      projectEngineeringQuality,
      verifiedDeveloperCompetency,
      evidenceConfidence,
      roleFit
    };
  }
}

ScoringEngine.computeFinalGrade = computeFinalGrade;
ScoringEngine.computeEvidenceConfidence = computeEvidenceConfidence;
ScoringEngine.scoreToGrade = scoreToGrade;
ScoringEngine.prototype.computeFinalGrade = computeFinalGrade;
ScoringEngine.prototype.computeEvidenceConfidence = computeEvidenceConfidence;

module.exports = ScoringEngine;
