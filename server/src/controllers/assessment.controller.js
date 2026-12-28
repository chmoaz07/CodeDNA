const mongoose = require('mongoose');
const { ownedReport, ownedSession } = require('../utils/ownedAssessment');
const AssessmentSession = require('../models/AssessmentSession.model');
const AuditReport = require('../models/AuditReport.model');
const vivaService = require('../services/vivaService');
const { isOutOfScopeReport } = require('../utils/reportGuards');

const isEvaluator = (user) => Boolean(user && user.role === 'evaluator');

function sanitizeQuestionForMode(q, mode = 'student_defense') {
  const plain = typeof q?.toObject === 'function' ? q.toObject() : { ...(q || {}) };
  if (mode !== 'professor_live') {
    delete plain.expectedAnswerGuide;
    delete plain.redFlagIndicator;
    delete plain.expectedConcepts;
    delete plain.evaluatorAnswerKey;
  }
  return plain;
}

function sanitizeSessionForUser(sessionDoc) {
  const obj = typeof sessionDoc.toObject === 'function' ? sessionDoc.toObject() : { ...sessionDoc };
  const mode = obj.mode || 'student_defense';
  if (mode !== 'professor_live' && Array.isArray(obj.questions)) {
    obj.questions = obj.questions.map((q) => sanitizeQuestionForMode(q, mode));
  }
  return obj;
}

function mapQuestionForSession(q, index) {
  const targetFile = q.targetFile || q.fileName || 'Codebase';
  const targetFunction = q.targetFunction || q.functionName || 'Module';
  return {
    id: q.id || `viva-q-${index + 1}`,
    part: q.part || index + 1,
    category: q.category || 'system_overview',
    categoryLabel: q.categoryLabel || q.category || 'System Overview & Architecture',
    academicBasis: q.academicBasis || '',
    difficulty: q.difficulty || 'intermediate',
    plainEnglishContext: q.plainEnglishContext || '',
    targetFunction,
    targetFile,
    functionName: targetFunction,
    fileName: targetFile,
    metricType: q.metricType || 'viva',
    metricValue: q.metricValue || q.categoryLabel || 'Architecture',
    question: q.question,
    expectedAnswerGuide: Array.isArray(q.expectedAnswerGuide) ? q.expectedAnswerGuide : [],
    redFlagIndicator: q.redFlagIndicator || '',
    expectedConcepts: Array.isArray(q.expectedConcepts) ? q.expectedConcepts : [],
    codeSnippet: q.codeSnippet || ''
  };
}

exports.startSession = async (req, res, next) => {
  try {
    if (!isEvaluator(req.user)) {
      return res.status(403).json({ message: 'Forbidden: Only evaluators may start Viva assessment sessions.' });
    }

    const { reportId, mode = 'professor_live', questionCount = 5, forceReset = false } = req.body || {};

    if (!['student_defense', 'professor_live'].includes(mode)) {
      return res.status(400).json({ message: `Invalid assessment mode: ${mode}` });
    }

    if (typeof reportId !== 'string' || !mongoose.Types.ObjectId.isValid(reportId)) {
      return res.status(400).json({ message: 'Valid reportId is required.' });
    }

    const report = await ownedReport(req.user._id, { _id: reportId });
    if (!report) {
      return res.status(404).json({ message: 'Report not found' });
    }

    if (report.status !== 'completed') {
      return res.status(400).json({ message: 'Audit must be completed before starting Viva assessment.' });
    }

    if (isOutOfScopeReport(report)) {
      return res.status(400).json({
        success: false,
        message: 'Viva defense sessions are unavailable for out-of-scope non-MERN/MEAN submissions.'
      });
    }

    const sessionQuery = mode === 'professor_live'
      ? { reportId, mode: 'professor_live' }
      : { reportId, mode: { $in: ['student_defense', null] } };

    let session = await AssessmentSession.findOne(sessionQuery);
    const isLegacy = session && (!session.questions || session.questions.length < 5);

    if (!session || forceReset || isLegacy) {
      if (session && (forceReset || isLegacy)) {
        await AssessmentSession.deleteOne({ _id: session._id });
      }

      let questionBank = Array.isArray(report.vivaQuestionBank) ? report.vivaQuestionBank : [];
      if (questionBank.length < 5) {
        const bankResult = await vivaService.generateVivaQuestionBank({
          projectBlueprint: report.projectBlueprint,
          fileAnalyses: report.fileAnalyses || [],
          iso5055Health: report.iso5055Health,
          provenance: report.provenance
        });
        questionBank = bankResult.questions || [];
        report.vivaQuestionBank = questionBank;
        report.vivaGenerationModel = bankResult.modelUsed || 'deterministic-blueprint';
        report.vivaQuestions = vivaService.selectDefenseQuestions(questionBank, 5);
        await report.save();
      }

      const selectedQuestions = mode === 'professor_live'
        ? questionBank.map((q, idx) => mapQuestionForSession({ ...((typeof q.toObject === 'function') ? q.toObject() : q), part: idx + 1 }, idx))
        : vivaService.selectDefenseQuestions(questionBank, Math.max(5, Math.min(10, parseInt(questionCount, 10) || 5))).map(mapQuestionForSession);

      session = new AssessmentSession({
        reportId,
        candidateId: report.user || req.user._id,
        evaluatorId: mode === 'professor_live' ? req.user._id : null,
        mode,
        questions: selectedQuestions,
        status: 'in-progress'
      });
      await session.save();
    }

    const resolvedMode = session.mode || mode;
    const safeQuestions = (session.questions || []).map((q) => sanitizeQuestionForMode(q, resolvedMode));

    res.json({
      sessionId: session._id,
      mode: resolvedMode,
      status: session.status,
      questions: safeQuestions,
      responses: session.responses,
      finalRubric: session.finalRubric
    });
  } catch (error) {
    next(error);
  }
};

exports.answerQuestion = async (req, res, next) => {
  try {
    if (!isEvaluator(req.user)) {
      return res.status(403).json({ message: 'Forbidden: Evaluator role required.' });
    }

    const { id } = req.params;
    const { questionId, answer } = req.body || {};

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid session ID.' });
    }
    if (!questionId || typeof answer !== 'string') {
      return res.status(400).json({ message: 'questionId and string answer are required.' });
    }

    const session = await ownedSession(req.user._id, id);
    if (!session) return res.status(404).json({ message: 'Session not found' });

    if (session.status !== 'in-progress') return res.status(400).json({ message: 'Session is not active' });

    if ((session.mode || 'student_defense') !== 'student_defense' || !session.questions.some((question) => question.id === questionId)) {
      return res.status(400).json({ message: 'Question is not part of this written session.' });
    }

    const responseIndex = session.responses.findIndex((r) => r.questionId === questionId);
    if (responseIndex >= 0) {
      session.responses[responseIndex].answer = answer;
    } else {
      session.responses.push({ questionId, answer });
    }
    session.markModified('responses');

    await session.save();
    res.json({ message: 'Answer saved' });
  } catch (error) {
    next(error);
  }
};

exports.submitSession = async (req, res, next) => {
  try {
    if (!isEvaluator(req.user)) {
      return res.status(403).json({ message: 'Forbidden: Evaluator role required.' });
    }

    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid session ID.' });
    }

    const session = await ownedSession(req.user._id, id);

    if (!session) return res.status(404).json({ message: 'Session not found' });

    if (session.status === 'scored' || session.status === 'submitted') {
      return res.status(400).json({ message: 'Assessment session has already been submitted or scored.' });
    }

    session.status = 'submitted';
    session.timing = session.timing || {};
    session.timing.submittedAt = new Date();
    await session.save();

    const report = await AuditReport.findById(session.reportId);
    const evaluation = await vivaService.evaluateVivaSession(session, report);

    res.json({
      success: true,
      message: 'Viva Assessment submitted and evaluated successfully',
      evaluation,
      session: sanitizeSessionForUser(session)
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/assessment/:id/live-grade
 * Professor Live Viva Mode: Accepts SOLO 1-5 ratings per probed question, recalculates
 * composite final grade & evidenceConfidence, re-signs AuditReport, and returns synchronized state.
 */
exports.liveGradeSession = async (req, res, next) => {
  try {
    if (!isEvaluator(req.user)) {
      return res.status(403).json({ message: 'Forbidden: Only evaluators may submit live SOLO grades.' });
    }

    const { id } = req.params;
    const { ratings, evaluatorNotes = '', isApproved } = req.body || {};

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid session ID.' });
    }

    if (!Array.isArray(ratings) || ratings.length === 0) {
      return res.status(400).json({ message: 'ratings array with at least one SOLO rating is required.' });
    }

    const session = await ownedSession(req.user._id, id);
    if (!session) return res.status(404).json({ message: 'Session not found' });

    const qMap = new Map((session.questions || []).map((q) => [q.id, q.category || 'system_overview']));
    const categoryBuckets = new Map();
    const ratedScores = [];

    session.responses = session.responses || [];

    for (const r of ratings) {
      if (!r || !r.questionId) {
        return res.status(400).json({ message: 'Each rating must include questionId and soloLevel (1-5).' });
      }

      let defaultScore;
      try {
        defaultScore = vivaService.getScoreForSoloLevel(r.soloLevel);
      } catch (levelErr) {
        return res.status(400).json({ message: levelErr.message });
      }

      const soloLevel = Number(r.soloLevel);
      const soloMeta = vivaService.SOLO_LEVELS[soloLevel];
      let finalItemScore = defaultScore;

      if (r.score !== undefined && r.score !== null) {
        const parsedScore = Number(r.score);
        if (!Number.isFinite(parsedScore) || parsedScore < 0 || parsedScore > 100) {
          return res.status(400).json({ message: `Invalid score for question ${r.questionId}: must be 0..100.` });
        }
        finalItemScore = Math.round(parsedScore);
      }

      ratedScores.push(finalItemScore);
      const catKey = qMap.get(r.questionId) || 'system_overview';
      const arr = categoryBuckets.get(catKey) || [];
      arr.push(finalItemScore);
      categoryBuckets.set(catKey, arr);

      let resp = session.responses.find((x) => x.questionId === r.questionId);
      if (!resp) {
        session.responses.push({ questionId: r.questionId, answer: '[Live Oral Defense]' });
        resp = session.responses[session.responses.length - 1];
      }
      resp.soloLevel = soloLevel;
      resp.soloLabel = soloMeta.label;
      resp.evaluatorScore = finalItemScore;
      resp.evaluatorFeedback = String(r.notes || soloMeta.description).trim();
      resp.understandingLevel = soloMeta.label;
      resp.gradedBy = 'professor_live';
    }
    session.markModified('responses');

    const overallScore = Math.round(ratedScores.reduce((a, b) => a + b, 0) / ratedScores.length);
    const overallSolo = vivaService.scoreToSolo(overallScore);

    const categoryBreakdown = {};
    for (const [cat, scores] of categoryBuckets.entries()) {
      categoryBreakdown[cat] = Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);
    }

    session.mode = 'professor_live';
    session.evaluatorId = req.user._id;
    session.status = 'scored';
    session.timing = session.timing || {};
    session.timing.scoredAt = new Date();
    session.finalRubric = {
      overallScore,
      soloLevel: overallSolo.level,
      soloLabel: overallSolo.label,
      categoryBreakdown,
      evaluatorNotes: String(evaluatorNotes || '').trim(),
      isApproved: typeof isApproved === 'boolean' ? isApproved : overallScore >= 50,
      gradedBy: 'professor_live'
    };

    await session.save();

    const report = await AuditReport.findById(session.reportId);
    const syncResult = await vivaService.syncReportAfterViva(report, session, session.finalRubric);

    return res.status(200).json({
      success: true,
      session: sanitizeSessionForUser(session),
      rubricEvaluation: syncResult?.rubricEvaluation ?? report?.rubricEvaluation ?? null,
      evidenceConfidence: syncResult?.evidenceConfidence ?? report?.evidenceConfidence ?? null,
      auditSignature: syncResult?.auditSignature ?? report?.auditSignature ?? null
    });
  } catch (error) {
    next(error);
  }
};

exports.getSession = async (req, res, next) => {
  try {
    if (!isEvaluator(req.user)) {
      return res.status(403).json({ message: 'Forbidden: Evaluator role required.' });
    }

    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid session ID.' });
    }
    const session = await ownedSession(req.user._id, id);
    if (!session) return res.status(404).json({ message: 'Session not found' });

    res.json({
      success: true,
      session: sanitizeSessionForUser(session)
    });
  } catch (error) {
    next(error);
  }
};

exports.getSessionByReport = async (req, res, next) => {
  try {
    if (!isEvaluator(req.user)) {
      return res.status(403).json({ success: false, message: 'Forbidden: Evaluator role required.' });
    }

    const { reportId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(reportId)) {
      return res.status(400).json({ success: false, message: 'Invalid report ID.' });
    }
    const report = await ownedReport(req.user._id, { _id: reportId }).select('user');
    if (!report) {
      return res.status(404).json({ success: false, message: 'Audit report not found.' });
    }

    const requestedMode = req.query?.mode;
    const query = requestedMode === 'professor_live'
      ? { reportId, mode: 'professor_live' }
      : requestedMode === 'student_defense'
        ? { reportId, mode: { $in: ['student_defense', null] } }
        : { reportId };

    let session = !requestedMode
      ? await AssessmentSession.findOne({ ...query, status: 'scored' }).sort({ updatedAt: -1 })
      : null;
    if (!session) {
      session = await AssessmentSession.findOne(query).sort({ updatedAt: -1 });
    }
    if (!session) {
      return res.status(200).json({ success: true, session: null });
    }

    res.json({
      success: true,
      session: sanitizeSessionForUser(session)
    });
  } catch (error) {
    next(error);
  }
};

exports.scoreSession = async (req, res, next) => {
  try {
    if (!isEvaluator(req.user)) {
      return res.status(403).json({ message: 'Forbidden: Only evaluators may score assessments.' });
    }

    const { id } = req.params;
    const { overallScore, evaluatorNotes, isApproved } = req.body || {};

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid session ID.' });
    }

    const session = await ownedSession(req.user._id, id);
    if (!session) return res.status(404).json({ message: 'Session not found' });

    const cleanScore = Math.max(0, Math.min(100, Math.round(Number(overallScore) || 0)));
    const solo = vivaService.scoreToSolo(cleanScore);

    session.finalRubric = {
      overallScore: cleanScore,
      soloLevel: solo.level,
      soloLabel: solo.label,
      categoryBreakdown: session.finalRubric?.categoryBreakdown || {},
      evaluatorNotes,
      isApproved: typeof isApproved === 'boolean' ? isApproved : cleanScore >= 50,
      gradedBy: 'professor_live'
    };
    session.evaluatorId = req.user._id;
    session.status = 'scored';
    session.timing = session.timing || {};
    session.timing.scoredAt = new Date();

    await session.save();

    const report = await AuditReport.findById(session.reportId);
    const syncResult = await vivaService.syncReportAfterViva(report, session, session.finalRubric);

    res.json({
      message: 'Assessment scored',
      rubric: session.finalRubric,
      rubricEvaluation: syncResult?.rubricEvaluation ?? null,
      evidenceConfidence: syncResult?.evidenceConfidence ?? null,
      auditSignature: syncResult?.auditSignature ?? null
    });
  } catch (error) {
    next(error);
  }
};
