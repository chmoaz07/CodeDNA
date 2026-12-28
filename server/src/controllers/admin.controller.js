/**
 * @file src/controllers/admin.controller.js
 * @description Platform Governance & System Administration endpoints (`/api/admin/*`).
 * Strictly gated to `role === 'admin'`. Never computes or modifies evaluation grades.
 */
'use strict';

const crypto = require('crypto');
const mongoose = require('mongoose');
const User = require('../models/User.model');
const AuditReport = require('../models/AuditReport.model');
const AssessmentSession = require('../models/AssessmentSession.model');
const IntelligenceJob = require('../models/IntelligenceJob.model');
const V3ParticipantAssessment = require('../models/V3ParticipantAssessment.model');
const cryptoService = require('../services/CryptoService');

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function sanitizeUser(u, auditCountOverride, projectCountOverride) {
  return {
    _id: u._id,
    name: u.name,
    email: u.email,
    role: u.role,
    isActive: u.isActive !== false,
    department: u.department || '',
    auditCount: typeof auditCountOverride === 'number' ? auditCountOverride : (u.auditCount || 0),
    projectCount: typeof projectCountOverride === 'number' ? projectCountOverride : 0,
    createdAt: u.createdAt,
  };
}

/**
 * GET /api/admin/overview
 * Live database, stack, AI engine, and system health telemetry.
 */
exports.getOverview = async (req, res, next) => {
  try {
    const v3AnalyzedStates = ['INTELLIGENCE_READY', 'PARTIALLY_SUPPORTED', 'UNSUPPORTED', 'INSUFFICIENT_EVIDENCE'];
    const [
      totalUsers,
      evaluators,
      activeEvaluators,
      suspendedEvaluators,
      admins,
      totalAudits,
      completedAudits,
      processingAudits,
      failedAudits,
      outOfScopeAudits,
      vivaFinalizedAudits,
      publicLinksActive,
      mernCount,
      meanCount,
      liveGeminiAudits,
      v3ProjectsTotal,
      v3ProjectsReady,
      v3ProjectsLimited,
      v3ProjectsInProgress,
      v3ProjectsFailed,
      v3MernCount,
      v3MeanCount,
      v3AssessmentStats,
    ] = await Promise.all([
      User.countDocuments({}),
      User.countDocuments({ role: 'evaluator' }),
      User.countDocuments({ role: 'evaluator', isActive: { $ne: false } }),
      User.countDocuments({ role: 'evaluator', isActive: false }),
      User.countDocuments({ role: 'admin' }),
      AuditReport.countDocuments({}),
      AuditReport.countDocuments({ status: 'completed', 'rubricEvaluation.status': { $ne: 'out_of_scope' } }),
      AuditReport.countDocuments({ status: { $in: ['pending', 'processing'] } }),
      AuditReport.countDocuments({ status: 'failed' }),
      AuditReport.countDocuments({ 'rubricEvaluation.status': 'out_of_scope' }),
      AuditReport.countDocuments({ 'rubricEvaluation.status': 'finalized' }),
      AuditReport.countDocuments({ isPublic: true }),
      AuditReport.countDocuments({
        status: 'completed',
        'rubricEvaluation.status': { $ne: 'out_of_scope' },
        'projectBlueprint.stackProfile.frameworkType': /^MERN/i,
      }),
      AuditReport.countDocuments({
        status: 'completed',
        'rubricEvaluation.status': { $ne: 'out_of_scope' },
        'projectBlueprint.stackProfile.frameworkType': /^MEAN/i,
      }),
      AuditReport.countDocuments({
        status: 'completed',
        'mastermindVerdict.modelUsed': /^gemini/i,
      }),
      IntelligenceJob.countDocuments({}),
      IntelligenceJob.countDocuments({ state: 'INTELLIGENCE_READY' }),
      IntelligenceJob.countDocuments({ state: { $in: ['PARTIALLY_SUPPORTED', 'UNSUPPORTED', 'INSUFFICIENT_EVIDENCE'] } }),
      IntelligenceJob.countDocuments({ state: { $in: ['QUEUED', 'RUNNING'] } }),
      IntelligenceJob.countDocuments({ state: { $in: ['FAILED', 'CANCELLED'] } }),
      IntelligenceJob.countDocuments({ state: { $in: v3AnalyzedStates }, 'result.compatibility.stack': 'MERN' }),
      IntelligenceJob.countDocuments({ state: { $in: v3AnalyzedStates }, 'result.compatibility.stack': 'MEAN' }),
      V3ParticipantAssessment.aggregate([
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            cancelled: { $sum: { $cond: [{ $eq: ['$phase', 'CANCELLED'] }, 1, 0] } },
            preparationFailed: { $sum: { $cond: [{ $eq: ['$phase', 'PREPARATION_FAILED'] }, 1, 0] } },
            submitted: { $sum: { $cond: [{ $eq: ['$phase', 'SUBMITTED'] }, 1, 0] } },
            approved: { $sum: { $cond: [{ $eq: ['$phase', 'APPROVED'] }, 1, 0] } },
            readyToStart: {
              $sum: {
                $cond: [{ $in: ['$phase', ['PREPARING', 'READY', 'HANDOFF_PENDING']] }, 1, 0],
              },
            },
            inProgress: {
              $sum: {
                $cond: [
                  {
                    $in: [
                      '$phase',
                      ['INTRO', 'ACTIVE', 'ASSESSING', 'PAUSED', 'AWAITING_COMPLETION'],
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
            issuedReports: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $gt: ['$issuedReportCount', 0] },
                      { $ne: ['$withdrawal.to', 'WITHDRAWN'] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
            withdrawnReports: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $gt: ['$issuedReportCount', 0] },
                      { $eq: ['$withdrawal.to', 'WITHDRAWN'] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
          },
        },
      ]),
    ]);

    const otherCompleted = Math.max(0, completedAudits - mernCount - meanCount);
    const deterministicFallbackAudits = Math.max(
      0,
      completedAudits - liveGeminiAudits
    );
    const v3AnalyzedCount = v3ProjectsReady + v3ProjectsLimited;
    const v3OtherCount = Math.max(0, v3AnalyzedCount - v3MernCount - v3MeanCount);
    const v3Stats = v3AssessmentStats[0] || {};
    const v3Cancelled = v3Stats.cancelled || 0;
    const v3AssessmentsTotal = v3Stats.total || 0;

    const dbConnected = mongoose.connection.readyState === 1;
    const dbHost = mongoose.connection.host || '';
    const isLocalHost = dbHost === '127.0.0.1' || dbHost === 'localhost';
    const dbMode = dbConnected
      ? (isLocalHost ? 'Local Persistent WiredTiger' : 'MongoDB Atlas')
      : 'Disconnected';

    let ed25519KeyReady = false;
    let publicKeyFingerprint = null;
    try {
      const pubPem = cryptoService.getPublicKeyPem();
      if (pubPem) {
        ed25519KeyReady = true;
        publicKeyFingerprint = crypto
          .createHash('sha256')
          .update(pubPem)
          .digest('hex')
          .slice(0, 16);
      }
    } catch {
      ed25519KeyReady = false;
    }

    return res.status(200).json({
      success: true,
      users: {
        total: totalUsers,
        evaluators,
        activeEvaluators,
        suspendedEvaluators,
        admins,
      },
      v3: {
        projects: {
          total: v3ProjectsTotal,
          ready: v3ProjectsReady,
          partialOrLimited: v3ProjectsLimited,
          inProgress: v3ProjectsInProgress,
          failed: v3ProjectsFailed,
          byStack: {
            MERN: v3MernCount,
            MEAN: v3MeanCount,
            Other: v3OtherCount,
          },
        },
        assessments: {
          total: v3AssessmentsTotal,
          active: v3Stats.inProgress || 0,
          activeExaminations: v3Stats.inProgress || 0,
          readyToStart: v3Stats.readyToStart || 0,
          inProgress: v3Stats.inProgress || 0,
          submitted: v3Stats.submitted || 0,
          approved: v3Stats.approved || 0,
          preparationFailed: v3Stats.preparationFailed || 0,
          cancelled: v3Cancelled,
        },
        reports: {
          issued: v3Stats.issuedReports || 0,
          withdrawn: v3Stats.withdrawnReports || 0,
          totalWithHistory: (v3Stats.issuedReports || 0) + (v3Stats.withdrawnReports || 0),
        },
      },
      audits: {
        total: totalAudits,
        completed: completedAudits,
        processing: processingAudits,
        failed: failedAudits,
        outOfScope: outOfScopeAudits,
        vivaFinalized: vivaFinalizedAudits,
        publicLinksActive,
        byStack: {
          MERN: mernCount,
          MEAN: meanCount,
          Other: otherCompleted,
        },
      },
      aiEngine: (() => {
        const provMod = require('../services/providers/gemini');
        const activeCfg = provMod.provider.config();
        const fallbackCfg = provMod.fallbackConfiguration(activeCfg, process.env);
        return {
          reasoning: provMod.provider.status(),
          telemetry: provMod.provider.telemetry(),
          fallbackEnabled: Boolean(activeCfg.fallbackEnabled),
          fallbackProvider: fallbackCfg?.enabled ? fallbackCfg.provider : null,
          groqConfigured: Boolean(process.env.GROQ_API_KEY && process.env.GROQ_API_KEY.trim()),
          geminiConfigured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim()),
          liveGeminiAudits,
          deterministicFallbackAudits,
        };
      })(),
      systemHealth: {
        dbConnected,
        dbMode,
        ed25519KeyReady,
        publicKeyFingerprint,
        uptimeSeconds: Math.round(process.uptime()),
        nodeVersion: process.version,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/admin/users
 * Lists platform accounts with live audit counts from AuditReport collection.
 */
exports.listUsers = async (req, res, next) => {
  try {
    const query = {};
    const { role, search } = req.query || {};

    if (role && ['evaluator', 'admin'].includes(String(role))) {
      query.role = String(role);
    }

    if (search && String(search).trim()) {
      const rx = new RegExp(escapeRegExp(String(search).trim()), 'i');
      query.$or = [{ name: rx }, { email: rx }, { department: rx }];
    }

    const [users, counts, projectCounts] = await Promise.all([
      User.find(query).select('-password').sort({ createdAt: -1 }).lean(),
      AuditReport.aggregate([{ $group: { _id: '$user', count: { $sum: 1 } } }]),
      IntelligenceJob.aggregate([{ $group: { _id: '$owner', count: { $sum: 1 } } }]),
    ]);

    const countMap = new Map(counts.map((c) => [String(c._id), c.count]));
    const projectMap = new Map(projectCounts.map((c) => [String(c._id), c.count]));
    const formatted = users.map((u) => sanitizeUser(u, countMap.get(String(u._id)) || 0, projectMap.get(String(u._id)) || 0));

    return res.status(200).json({
      success: true,
      count: formatted.length,
      users: formatted,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/admin/users
 * Provisions a new evaluator or administrator account.
 */
exports.createUser = async (req, res, next) => {
  try {
    const { name, email, password, role = 'evaluator', department = '' } = req.body || {};

    if (!name || typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ success: false, message: 'Name is required.' });
    }
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (!cleanEmail || !/^\S+@\S+\.\S+$/.test(cleanEmail)) {
      return res.status(400).json({ success: false, message: 'A valid email address is required.' });
    }
    if (!password || typeof password !== 'string' || password.length < 8) {
      return res.status(400).json({ success: false, message: 'Password must be at least 8 characters.' });
    }
    if (!['evaluator', 'admin'].includes(role)) {
      return res.status(400).json({ success: false, message: `Invalid role: ${role}. Must be 'evaluator' or 'admin'.` });
    }

    const existing = await User.findOne({ email: cleanEmail }).select('_id');
    if (existing) {
      return res.status(409).json({ success: false, message: 'An account with this email already exists.' });
    }

    const created = await User.create({
      name: name.trim().slice(0, 100),
      email: cleanEmail,
      password,
      role,
      isActive: true,
      department: typeof department === 'string' ? department.trim().slice(0, 120) : '',
    });

    return res.status(201).json({
      success: true,
      user: sanitizeUser(created, 0),
    });
  } catch (error) {
    next(error);
  }
};

/**
 * PATCH /api/admin/users/:id/status
 * Activates or suspends an evaluator/admin account.
 */
exports.updateUserStatus = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { isActive } = req.body || {};

    if (typeof isActive !== 'boolean') {
      return res.status(400).json({ success: false, message: 'Boolean isActive is required.' });
    }
    if (String(id) === String(req.user._id)) {
      return res.status(400).json({ success: false, message: 'You cannot suspend or alter status on your own session account.' });
    }

    const target = await User.findById(id).select('-password');
    if (!target) {
      return res.status(404).json({ success: false, message: 'User account not found.' });
    }

    if (target.role === 'admin' && isActive === false) {
      const remainingActiveAdmins = await User.countDocuments({
        role: 'admin',
        isActive: { $ne: false },
        _id: { $ne: target._id },
      });
      if (remainingActiveAdmins === 0) {
        return res.status(400).json({ success: false, message: 'Cannot suspend the last remaining active administrator.' });
      }
    }

    target.isActive = isActive;
    await target.save();

    return res.status(200).json({
      success: true,
      user: sanitizeUser(target),
    });
  } catch (error) {
    next(error);
  }
};

/**
 * DELETE /api/admin/users/:id
 * Deletes a user account with self-deletion and last-admin protection.
 */
exports.deleteUser = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (String(id) === String(req.user._id)) {
      return res.status(400).json({ success: false, message: 'You cannot delete your own active administrator account.' });
    }

    const target = await User.findById(id).select('_id email role');
    if (!target) {
      return res.status(404).json({ success: false, message: 'User account not found.' });
    }

    if (target.role === 'admin') {
      const remainingActiveAdmins = await User.countDocuments({
        role: 'admin',
        isActive: { $ne: false },
        _id: { $ne: target._id },
      });
      if (remainingActiveAdmins === 0) {
        return res.status(400).json({ success: false, message: 'Cannot delete the last remaining active administrator.' });
      }
    }

    await User.deleteOne({ _id: target._id });

    return res.status(200).json({
      success: true,
      message: `Account ${target.email} removed.`,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/admin/audits
 * Audit moderation metadata list (zero source code or answer keys exposed).
 */
exports.listAudits = async (req, res, next) => {
  try {
    const { filter = 'all' } = req.query || {};
    const query = {};

    if (filter === 'failed') {
      query.status = 'failed';
    } else if (filter === 'out_of_scope') {
      query['rubricEvaluation.status'] = 'out_of_scope';
    } else if (filter === 'public') {
      query.isPublic = true;
    }

    const audits = await AuditReport.find(query)
      .select(
        'user submissionName status rubricEvaluation.status isPublic publicSlug mastermindVerdict.modelUsed projectBlueprint.stackProfile.frameworkType createdAt'
      )
      .populate('user', 'name email department')
      .sort({ createdAt: -1 })
      .lean();

    return res.status(200).json({
      success: true,
      count: audits.length,
      audits,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * PATCH /api/admin/audits/:id/revoke-share
 * Disables a public share link without touching scores or audit metrics.
 */
exports.revokeShareLink = async (req, res, next) => {
  try {
    const { id } = req.params;
    const report = await AuditReport.findById(id).select('_id isPublic');
    if (!report) {
      return res.status(404).json({ success: false, message: 'Audit report not found.' });
    }

    await AuditReport.updateOne(
      { _id: report._id },
      { $set: { isPublic: false }, $unset: { publicSlug: 1 } }
    );

    return res.status(200).json({
      success: true,
      reportId: String(report._id),
    });
  } catch (error) {
    next(error);
  }
};

/**
 * DELETE /api/admin/audits/:id
 * Deletes an audit report and any linked AssessmentSession documents.
 */
exports.deleteAudit = async (req, res, next) => {
  try {
    const { id } = req.params;
    const report = await AuditReport.findById(id).select('_id user');
    if (!report) {
      return res.status(404).json({ success: false, message: 'Audit report not found.' });
    }

    const ownerId = report.user;
    const sessionResult = await AssessmentSession.deleteMany({ reportId: report._id });
    await AuditReport.deleteOne({ _id: report._id });

    if (ownerId) {
      const remainingCount = await AuditReport.countDocuments({ user: ownerId });
      await User.findByIdAndUpdate(ownerId, { auditCount: remainingCount });
    }

    return res.status(200).json({
      success: true,
      deletedReportId: String(report._id),
      deletedSessions: sessionResult.deletedCount || 0,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/admin/audits/cleanup
 * Bulk moderation cleanup for `failed` or `out_of_scope` reports and their sessions.
 */
exports.cleanupAudits = async (req, res, next) => {
  try {
    const { scope } = req.body || {};
    if (!['failed', 'out_of_scope'].includes(scope)) {
      return res.status(400).json({ success: false, message: "Cleanup scope must be 'failed' or 'out_of_scope'." });
    }

    const query = scope === 'failed'
      ? { status: 'failed' }
      : { 'rubricEvaluation.status': 'out_of_scope' };

    const matching = await AuditReport.find(query).select('_id user').lean();
    const ids = matching.map((r) => r._id);
    const affectedUsers = [...new Set(matching.map((r) => (r.user ? String(r.user) : null)).filter(Boolean))];

    if (ids.length > 0) {
      await AssessmentSession.deleteMany({ reportId: { $in: ids } });
      await AuditReport.deleteMany({ _id: { $in: ids } });
      for (const uid of affectedUsers) {
        const remainingCount = await AuditReport.countDocuments({ user: uid });
        await User.findByIdAndUpdate(uid, { auditCount: remainingCount });
      }
    }

    return res.status(200).json({
      success: true,
      scope,
      deletedCount: ids.length,
    });
  } catch (error) {
    next(error);
  }
};
