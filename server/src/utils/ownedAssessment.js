const AuditReport = require('../models/AuditReport.model');
const AssessmentSession = require('../models/AssessmentSession.model');

function ownedReport(userId, conditions = {}) {
  return AuditReport.findOne({ ...conditions, user: userId });
}

async function ownedSession(userId, sessionId) {
  const session = await AssessmentSession.findById(sessionId);
  if (!session || !(await AuditReport.exists({ _id: session.reportId, user: userId }))) {
    return null;
  }
  return session;
}

module.exports = { ownedReport, ownedSession };
