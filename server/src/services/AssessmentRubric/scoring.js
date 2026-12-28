const { rubric, byId, VERSION, SCALE } = require('./policy');

function score({ rubricVersion, criteria, participantState = 'VIVA_PENDING' }) {
  if (rubricVersion !== VERSION || !Array.isArray(criteria)) throw new Error('Unsupported rubric.');
  const approved = new Map();
  const seen = new Set();
  for (const row of criteria) {
    if (!Object.hasOwn(byId, row.criterionId) || seen.has(row.criterionId)) throw new Error('Invalid criterion.');
    seen.add(row.criterionId);
    if (row.approvedLevel == null) continue;
    const participantReady = byId[row.criterionId].pillar === 'PROJECT_QUALITY' || participantState === 'VIVA_APPROVED';
    if (!SCALE.includes(row.approvedLevel) || row.status !== 'APPROVED' ||
        row.sufficiency !== 'ELIGIBLE_FOR_PROVISIONAL_RECOMMENDATION' || !participantReady) throw new Error('Invalid approval.');
    approved.set(row.criterionId, row.approvedLevel * 5);
  }
  function pillar(name) {
    const rows = rubric.criteria.filter((row) => row.pillar === name);
    const pending = rows.filter(({ id }) => !approved.has(id)).map(({ id }) => id);
    const units = rows.reduce((sum, { id }) => sum + (approved.get(id) ?? 0), 0);
    return { assessedMarks: units / 2, assessedMaximum: (rows.length - pending.length) * 10,
      subtotal: pending.length ? null : units / 2, maximum: 50, pending };
  }
  const projectQuality = pillar('PROJECT_QUALITY');
  const developerUnderstanding = pillar('DEVELOPER_UNDERSTANDING');
  const total = participantState === 'VIVA_APPROVED' && projectQuality.subtotal !== null && developerUnderstanding.subtotal !== null
    ? projectQuality.subtotal + developerUnderstanding.subtotal : null;
  return { projectQuality, developerUnderstanding, total, maximum: 100 };
}
// Reuse the approved calculation while keeping proposals in a separate projection.
function proposedScore(quality, domains = []) {
  const supported = [...quality,...domains].map(row => ({
    criterionId:row.criterionId, approvedLevel:row.approvedLevel ?? row.proposedLevel ?? null,
    status:'APPROVED', sufficiency:row.sufficiency || 'ELIGIBLE_FOR_PROVISIONAL_RECOMMENDATION',
  })).filter(row=>row.sufficiency==='ELIGIBLE_FOR_PROVISIONAL_RECOMMENDATION');
  return score({rubricVersion:VERSION,criteria:supported,participantState:'VIVA_APPROVED'});
}
module.exports = { score, proposedScore };

