/**
 * @file src/services/CryptoService.js
 * @description Manages cryptographic Ed25519 keypairs for generating canonical,
 * tamper-evident report signatures and live verification across MongoDB round-trips.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const logger = require('../utils/logger');

class CryptoService {
  constructor() {
    this.keyDir = process.env.CODEDNA_PROFILE === 'defense' ? path.join(process.env.CODEDNA_REPORT_KEY_DIR, 'legacy') : path.join(process.cwd(), '.keys');
    this.privateKeyPath = path.join(this.keyDir, 'codedna_ed25519.pem');
    this.publicKeyPath = path.join(this.keyDir, 'codedna_ed25519.pub');
    this.privateKey = null;
    this.publicKey = null;
  }

  /**
   * Initializes the keypair. Generates a new one if it doesn't exist.
   */
  init() {
    if (!fs.existsSync(this.keyDir)) {
      fs.mkdirSync(this.keyDir, { recursive: true, mode: 0o700 });
    }

    const hasPrivateKey = fs.existsSync(this.privateKeyPath);
    const hasPublicKey = fs.existsSync(this.publicKeyPath);
    if (!hasPrivateKey && !hasPublicKey && process.env.NODE_ENV !== 'production') {
      this.generateKeys();
      return;
    }
    if (!hasPrivateKey || !hasPublicKey) throw new Error('The report signing keypair is incomplete or missing.');

    const privateKey = crypto.createPrivateKey(fs.readFileSync(this.privateKeyPath));
    const publicKey = crypto.createPublicKey(fs.readFileSync(this.publicKeyPath));
    const publicFromPrivate = crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'der' });
    const suppliedPublic = publicKey.export({ type: 'spki', format: 'der' });
    if (privateKey.asymmetricKeyType !== 'ed25519' || !publicFromPrivate.equals(suppliedPublic)) {
      throw new Error('Report signing keys are invalid or do not match.');
    }
    this.privateKey = privateKey;
    this.publicKey = publicKey;
  }

  generateKeys() {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');

    const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' });
    const publicPem = publicKey.export({ type: 'spki', format: 'pem' });

    fs.writeFileSync(this.privateKeyPath, privatePem, { mode: 0o600, flag: 'wx' });
    fs.writeFileSync(this.publicKeyPath, publicPem, { mode: 0o644, flag: 'wx' });

    this.privateKey = privateKey;
    this.publicKey = publicKey;

    logger.info('[CryptoService] New Ed25519 keypair generated and saved to .keys/');
  }

  /**
   * Signs an arbitrary payload using the server's private Ed25519 key.
   * @param {Object|string} payload
   * @returns {string} Hex encoded signature
   */
  signReport(payload) {
    if (!this.privateKey) this.init();

    const dataString = typeof payload === 'string' ? payload : JSON.stringify(payload);
    const signature = crypto.sign(null, Buffer.from(dataString, 'utf-8'), this.privateKey);
    return signature.toString('hex');
  }

  /**
   * Verifies a signature against an arbitrary payload using the server's public key.
   * @param {Object|string} payload
   * @param {string} signatureHex
   * @returns {boolean}
   */
  verifyReport(payload, signatureHex) {
    if (!this.publicKey) this.init();

    const dataString = typeof payload === 'string' ? payload : JSON.stringify(payload);
    return crypto.verify(
      null,
      Buffer.from(dataString, 'utf-8'),
      this.publicKey,
      Buffer.from(signatureHex, 'hex')
    );
  }

  /**
   * Builds a strict, sorted-key deterministic payload from an AuditReport
   * (plain object or Mongoose document) for reproducible Ed25519 verification.
   */
  buildSignablePayload(report) {
    const r = report && typeof report.toObject === 'function' ? report.toObject() : (report || {});
    const canonical = {
      schemaVersion: 'codedna-v2.0',
      reportId: String(r._id || r.reportId || ''),
      submissionName: String(r.submissionName || ''),
      submissionArchiveHash: r.submissionArchiveHash || null,
      codeHealthScore: r.iso5055Health?.overallScore ?? r.projectEngineeringQuality?.overallScore ?? null,
      maintainabilityScore: r.iso5055Health?.maintainability?.score ?? null,
      reliabilityScore: r.iso5055Health?.reliability?.score ?? null,
      securityScore: r.iso5055Health?.security?.score ?? null,
      rubricPreset: r.rubricEvaluation?.preset || 'genai_viva',
      codeHealthWeight: r.rubricEvaluation?.codeHealthWeight ?? null,
      vivaWeight: r.rubricEvaluation?.vivaWeight ?? null,
      vivaScore: r.rubricEvaluation?.vivaScore ?? r.verifiedDeveloperCompetency?.overallScore ?? null,
      finalScore: r.rubricEvaluation?.finalScore ?? null,
      evidenceConfidenceScore: r.evidenceConfidence?.score ?? null
    };

    return Object.keys(canonical)
      .sort()
      .reduce((acc, key) => {
        acc[key] = canonical[key];
        return acc;
      }, {});
  }

  /**
   * Signs an AuditReport's canonical deterministic payload.
   * @param {Object} report
   * @returns {string} Hex encoded Ed25519 signature
   */
  signAuditReport(report) {
    return this.signReport(this.buildSignablePayload(report));
  }

  /**
   * Verifies an AuditReport's stored Ed25519 auditSignature against its canonical fields.
   * @param {Object} report
   * @returns {{ valid: boolean, algorithm: string, signedFields: string[], verifiedAt: string, reason: string }}
   */
  verifyAuditReport(report) {
    const verifiedAt = new Date().toISOString();
    const payload = this.buildSignablePayload(report);
    const signedFields = Object.keys(payload);
    const signatureHex = report?.auditSignature;

    if (!signatureHex || typeof signatureHex !== 'string') {
      return {
        valid: false,
        algorithm: 'Ed25519',
        signedFields,
        verifiedAt,
        reason: 'No Ed25519 auditSignature is attached to this report.'
      };
    }

    if (!/^[0-9a-fA-F]+$/.test(signatureHex) || signatureHex.length % 2 !== 0) {
      return {
        valid: false,
        algorithm: 'Ed25519',
        signedFields,
        verifiedAt,
        reason: 'Stored auditSignature has malformed hexadecimal encoding.'
      };
    }

    try {
      const valid = this.verifyReport(payload, signatureHex);
      return {
        valid: Boolean(valid),
        algorithm: 'Ed25519',
        signedFields,
        verifiedAt,
        reason: valid
          ? 'Ed25519 signature valid — canonical report metrics are unmodified since signing.'
          : 'Signature mismatch — report metrics or identity were modified after signing.'
      };
    } catch (err) {
      return {
        valid: false,
        algorithm: 'Ed25519',
        signedFields,
        verifiedAt,
        reason: `Signature verification error: ${err.message}`
      };
    }
  }

  getPublicKeyPem() {
    if (!this.publicKey) this.init();
    return this.publicKey.export({ type: 'spki', format: 'pem' });
  }
}

const cryptoService = new CryptoService();
try {
  cryptoService.init();
} catch (err) {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Install the existing Ed25519 keypair before starting production.');
  }
  logger.warn('[CryptoService] Signing keys are unavailable. Existing files were preserved.');
}

module.exports = cryptoService;
