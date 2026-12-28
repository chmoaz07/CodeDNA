/**
 * @file src/routes/audit.routes.js
 * @description Express router for audit submission and retrieval endpoints.
 */

const express = require('express');
const {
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
  verifyPublicAuditSignature,
} = require('../controllers/audit.controller');
const { exportAuditReport } = require('../controllers/pdf.controller');
const { protect, restrictTo } = require('../middleware/auth.middleware');
const upload = require('../middleware/upload.middleware');
const rateLimit = require('express-rate-limit');

const router = express.Router();

// ─── Public routes (no auth required) ───────────────────────────────────────
router.get('/public/:slug/verify', verifyPublicAuditSignature);
router.get('/public/:slug', getPublicReport);

// ─── Auth-protected routes (Evaluator Workbench Only — Admin blocked 403) ─────
router.use(protect, restrictTo('evaluator'));

const uploadLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 10,
  message: { success: false, message: 'Too many audits submitted, please try again after an hour.' }
});

const heavyActionLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 20,
  message: { success: false, message: 'Too many PDF/AI requests, please wait briefly and try again.' }
});

router.post('/submit', require('../middleware/historicalOnly'), uploadLimiter, (req, res, next) => {
  if (process.env.NODE_ENV === 'production') {
    return res.status(503).json({ success: false, message: 'Legacy assessment intake is disabled in this deployment.' });
  }
  next();
}, upload.single('codebase'), submitAudit);
router.get('/history', getAuditHistory);
router.get('/compare', compareAudits);
router.post('/:id/share', require('../middleware/historicalOnly'), shareReport);
router.delete('/:id/share', unshareReport);
router.get('/:id/export', heavyActionLimiter, exportAuditReport);
router.post('/:id/mastermind', require('../middleware/historicalOnly'), heavyActionLimiter, triggerMastermind);
router.patch('/:id/rubric', require('../middleware/historicalOnly'), updateAuditRubric);
router.get('/:id/viva-bank', getVivaBank);
router.get('/:id/verify', verifyAuditSignature);
router.get('/:id', getAuditById);

module.exports = router;
