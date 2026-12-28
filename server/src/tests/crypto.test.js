const CryptoService = require('../services/CryptoService');
const fs = require('fs');

describe('CryptoService (Phase 4)', () => {
  it('should initialize and generate Ed25519 keys', () => {
    // If keys don't exist, it should generate them
    expect(CryptoService.privateKey).toBeDefined();
    expect(CryptoService.publicKey).toBeDefined();
    expect(fs.existsSync(CryptoService.privateKeyPath)).toBe(true);
  });

  it('should cryptographically sign and verify a payload', () => {
    const payload = {
      projectSummary: { totalFiles: 10 },
      fileAnalyses: [{ filePath: 'test.js' }]
    };

    const signature = CryptoService.signReport(payload);
    expect(typeof signature).toBe('string');
    expect(signature.length).toBeGreaterThan(0);

    const isValid = CryptoService.verifyReport(payload, signature);
    expect(isValid).toBe(true);
  });

  it('should reject tampered payloads', () => {
    const payload = { data: 'original' };
    const signature = CryptoService.signReport(payload);

    const tamperedPayload = { data: 'tampered' };
    const isValid = CryptoService.verifyReport(tamperedPayload, signature);
    expect(isValid).toBe(false);
  });

  it('signs canonical AuditReport fields deterministically via signAuditReport and detects field tampering via verifyAuditReport', () => {
    const sampleReport = {
      _id: '6b0f1d000000000000000001',
      submissionName: 'clean-mern-shop.zip',
      submissionArchiveHash: 'abc123def456',
      iso5055Health: {
        overallScore: 89,
        maintainability: { score: 96 },
        reliability: { score: 68 },
        security: { score: 100 }
      },
      rubricEvaluation: {
        preset: 'genai_viva',
        codeHealthWeight: 0.3,
        vivaWeight: 0.7,
        vivaScore: 90,
        finalScore: 90
      },
      evidenceConfidence: { score: 85 }
    };

    const sig = CryptoService.signAuditReport(sampleReport);
    expect(typeof sig).toBe('string');
    expect(sig.length).toBe(128); // 64-byte Ed25519 signature in hex

    const validCheck = CryptoService.verifyAuditReport({ ...sampleReport, auditSignature: sig });
    expect(validCheck.valid).toBe(true);
    expect(validCheck.algorithm).toBe('Ed25519');
    expect(validCheck.signedFields).toContain('finalScore');

    const tamperedFinalGrade = {
      ...sampleReport,
      auditSignature: sig,
      rubricEvaluation: { ...sampleReport.rubricEvaluation, finalScore: 99 }
    };
    const tamperedGradeCheck = CryptoService.verifyAuditReport(tamperedFinalGrade);
    expect(tamperedGradeCheck.valid).toBe(false);

    const tamperedIsoScore = {
      ...sampleReport,
      auditSignature: sig,
      iso5055Health: { ...sampleReport.iso5055Health, overallScore: 100 }
    };
    const tamperedIsoCheck = CryptoService.verifyAuditReport(tamperedIsoScore);
    expect(tamperedIsoCheck.valid).toBe(false);

    const confBaseline = {
      ...sampleReport,
      provenance: { evidenceConfidence: { score: 40 } },
      evidenceConfidence: { score: 40 }
    };
    const confSig = CryptoService.signAuditReport(confBaseline);
    expect(CryptoService.verifyAuditReport({ ...confBaseline, auditSignature: confSig }).valid).toBe(true);

    const tamperedTopLevelConf = {
      ...confBaseline,
      auditSignature: confSig,
      evidenceConfidence: { score: 95 }
    };
    expect(CryptoService.verifyAuditReport(tamperedTopLevelConf).valid).toBe(false);
  });
});
