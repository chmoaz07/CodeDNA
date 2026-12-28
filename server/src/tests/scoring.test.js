const fs = require('fs');
const path = require('path');
const ScoringEngine = require('../services/ScoringEngine/ScoringEngine');
const StructuralEngine = require('../services/StructuralEngine/StructuralEngine');
const { analyzeTestCoverage } = require('../services/StructuralEngine/TestCoverageAnalyzer');
const { analyzeSecurityPatterns } = require('../services/StructuralEngine/SecurityPatternAnalyzer');

describe('ScoringEngine (ISO/IEC 5055:2021 & Configurable Rubrics)', () => {
  let scoringEngine;

  beforeEach(() => {
    scoringEngine = new ScoringEngine();
  });

  const baseInput = {
    structuralReport: {
      fileAnalyses: [
        { filePath: 'backend/controllers/order.js', _maxNest: 2, errorHandlingCoverage: 0.8, codeContent: 'async function run() {}', violations: [] }
      ],
      projectSummary: {
        avgCyclomaticComplexity: 5,
        maxNestingDepth: 2,
        godModuleFiles: [],
        totalDRYViolations: 2,
        avgErrorHandlingCoverage: 0.8
      }
    },
    dependencyTrustScore: 0.95,
    provenance: {
      sourceType: 'git',
      commitCount: 50,
      evidenceConfidence: { status: 'Provider Identity Matched' }
    },
    testingResult: {
      score: 60,
      testFileCount: 2,
      assertionCount: 10,
      evidence: '2 test file(s) found across 5 source files.'
    },
    securityResult: {
      score: 90,
      totalCritical: 0,
      totalHigh: 0,
      totalMedium: 1,
      hasHelmet: true,
      hasRateLimit: true,
      evidence: 'Security scan found: 1 medium-risk pattern.'
    }
  };

  it('computes ISO/IEC 5055 3-dimension scores and aligns overallScore transparently', () => {
    const report = scoringEngine.generateAssessmentReport(baseInput);
    const iso = report.iso5055Health;

    expect(iso.standard).toBe('ISO/IEC 5055:2021');
    expect(iso.maintainability.label).toBe('Code Structure & Cleanliness');
    expect(iso.reliability.label).toBe('Crash & Error Safety');
    expect(iso.security.label).toBe('Security Hygiene');

    // Reliability = 80 * 0.7 + 60 * 0.3 = 56 + 18 = 74
    expect(iso.reliability.score).toBe(74);
    expect(iso.security.score).toBe(90);

    const expectedComposite = Math.round(
      iso.maintainability.score * 0.40 +
      iso.reliability.score * 0.30 +
      iso.security.score * 0.30
    );
    expect(iso.overallScore).toBe(expectedComposite);
    expect(report.projectEngineeringQuality.overallScore).toBe(expectedComposite);
    expect(report.projectEngineeringQuality.documentation).toBeUndefined();
    expect(report.projectEngineeringQuality.dependencies.score).toBe(95);
  });

  it('produces zero hardcoded 50s and returns real 0/null when tests or security signals are absent', () => {
    const noTestsNoSecurity = {
      structuralReport: baseInput.structuralReport,
      dependencyTrustScore: null,
      provenance: { sourceType: 'zip' },
      testingResult: { score: 0, testFileCount: 0, assertionCount: 0, evidence: 'No test files detected.' },
      securityResult: null
    };

    const report = scoringEngine.generateAssessmentReport(noTestsNoSecurity);

    expect(report.iso5055Health.security.score).toBe(0);
    expect(report.projectEngineeringQuality.testing.score).toBe(0);
    expect(report.projectEngineeringQuality.dependencies.score).toBeNull();
    expect(report.verifiedDeveloperCompetency.overallScore).toBeNull();

    // Unavailable pre-viva / unscanned roleFit dimensions must be null, never 50
    expect(report.roleFit.frontend).toBeNull();
    expect(report.roleFit.fullStack).toBeNull();
    expect(report.roleFit.backend).toBeNull();
    expect(report.roleFit.security).toBeNull();
    expect(report.roleFit.testing).toBe(Math.round(0 * 0.6 + report.iso5055Health.reliability.score * 0.4));
  });

  it('computes real testEvidencePresent and honest evidenceConfidence penalties', () => {
    const withGitAndTests = scoringEngine.generateAssessmentReport(baseInput);
    // 100 - 45 (missingViva) = 55
    expect(withGitAndTests.evidenceConfidence.score).toBe(55);
    expect(withGitAndTests.evidenceConfidence.factors.gitHistoryPresent).toBe(true);
    expect(withGitAndTests.evidenceConfidence.factors.testEvidencePresent).toBe(true);

    const staticOnly = scoringEngine.generateAssessmentReport({
      ...baseInput,
      provenance: { sourceType: 'zip' },
      testingResult: { score: 0, testFileCount: 0, assertionCount: 0 }
    });
    // 100 - 15 (missingGit) - 45 (missingViva) - 10 (missingTests) = 30
    expect(staticOnly.evidenceConfidence.score).toBe(30);
    expect(staticOnly.evidenceConfidence.factors.gitHistoryPresent).toBe(false);
    expect(staticOnly.evidenceConfidence.factors.testEvidencePresent).toBe(false);
  });

  it('supports configurable rubric presets and provisional vs finalized grades', () => {
    const provisional = ScoringEngine.computeFinalGrade(80, null, 'genai_viva');
    expect(provisional).toMatchObject({
      preset: 'genai_viva',
      codeHealthWeight: 0.30,
      vivaWeight: 0.70,
      codeHealthScore: 80,
      provisionalCodeHealthScore: 80,
      vivaScore: null,
      finalScore: null,
      status: 'awaiting_viva'
    });

    // GenAI Viva (30/70): 80 * 0.3 + 90 * 0.7 = 24 + 63 = 87
    const genaiFinal = ScoringEngine.computeFinalGrade(80, 90, 'genai_viva');
    expect(genaiFinal.finalScore).toBe(87);
    expect(genaiFinal.status).toBe('finalized');

    // Balanced Capstone (50/50): 80 * 0.5 + 90 * 0.5 = 85
    const balancedFinal = ScoringEngine.computeFinalGrade(80, 90, 'balanced_capstone');
    expect(balancedFinal.finalScore).toBe(85);

    // Code Heavy (60/40): 80 * 0.6 + 60 * 0.4 = 48 + 24 = 72
    const codeHeavyFinal = ScoringEngine.computeFinalGrade(80, 60, 'code_heavy_audit');
    expect(codeHeavyFinal.finalScore).toBe(72);

    // Custom weights (0.4 / 0.6): 80 * 0.4 + 90 * 0.6 = 32 + 54 = 86
    const customFinal = ScoringEngine.computeFinalGrade(80, 90, 'custom', { codeHealthWeight: 0.4, vivaWeight: 0.6 });
    expect(customFinal.finalScore).toBe(86);

    // Invalid weights must throw HTTP 400
    expect(() => ScoringEngine.computeFinalGrade(80, 90, 'custom', { codeHealthWeight: 0.4, vivaWeight: 0.4 })).toThrow();
    expect(() => ScoringEngine.computeFinalGrade(80, 90, 'custom', { codeHealthWeight: -0.1, vivaWeight: 1.1 })).toThrow();
    expect(() => ScoringEngine.computeFinalGrade(80, 90, 'unknown_preset')).toThrow();
  });

  it('scores benchmarks/clean-mern-shop strictly higher than benchmarks/debt-mern-shop on every ISO/IEC 5055 dimension', async () => {
    const collectFiles = (dir) => {
      const out = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...collectFiles(full));
        else out.push(full);
      }
      return out;
    };

    const scoreFixtureDir = async (fixtureName) => {
      const rootDir = path.resolve(__dirname, 'fixtures/benchmarks', fixtureName);
      const allFiles = collectFiles(rootDir);
      const sourceFiles = allFiles.filter((f) => /\.(js|jsx|ts|tsx)$/.test(f) && !f.includes('.test.'));
      const engine = new StructuralEngine(rootDir);
      const structuralReport = await engine.runAnalysis(sourceFiles, []);
      const testingResult = await analyzeTestCoverage(allFiles, rootDir);
      const securityResult = analyzeSecurityPatterns(structuralReport.fileAnalyses);
      return scoringEngine.generateAssessmentReport({
        structuralReport,
        testingResult,
        securityResult,
        provenance: { sourceType: 'zip' }
      }).iso5055Health;
    };

    const cleanIso = await scoreFixtureDir('clean-mern-shop');
    const debtIso = await scoreFixtureDir('debt-mern-shop');

    expect(cleanIso.maintainability.score).toBeGreaterThan(debtIso.maintainability.score);
    expect(cleanIso.reliability.score).toBeGreaterThan(debtIso.reliability.score);
    expect(cleanIso.security.score).toBeGreaterThan(debtIso.security.score);
    expect(cleanIso.overallScore).toBeGreaterThan(debtIso.overallScore);
  });

  it('keeps iso5055Health.reliability.issueCount strictly equal to listed error-handling violations even when testFileCount is 0', () => {
    const report = scoringEngine.generateAssessmentReport({
      structuralReport: {
        fileAnalyses: [
          {
            filePath: 'backend/controllers/orderController.js',
            _maxNest: 2,
            errorHandlingCoverage: 0,
            codeContent: 'const x = async () => await a();',
            violations: [
              { violationType: 'Unhandled Promise / Missing Error Control Block', issueType: 'Error Handling', severity: 'critical' },
              { violationType: 'Unhandled Promise / Missing Error Control Block', issueType: 'Error Handling', severity: 'critical' }
            ]
          }
        ],
        projectSummary: {
          avgCyclomaticComplexity: 2,
          avgErrorHandlingCoverage: 0,
          totalDRYViolations: 0,
          godModuleFiles: []
        }
      },
      testingResult: { score: 0, testFileCount: 0, assertionCount: 0 },
      securityResult: { score: 90, totalCritical: 0, totalHigh: 0, totalMedium: 0 },
      provenance: { sourceType: 'zip' }
    });

    expect(report.iso5055Health.reliability.issueCount).toBe(2);
  });
});
