const { Types } = require('mongoose');
const { requireViva } = require('./policy');
const MAX_ROSTER = 25;
const normalize = value => value.normalize('NFKC').trim().replace(/\s+/gu, ' ');

function identity(input) {
  const { name, registration } = input || {};
  requireViva(typeof name === 'string' && typeof registration === 'string' &&
    name.length <= 120 && registration.length <= 80 && !/[\p{Cc}\p{Cf}]/u.test(name + registration),
  400, 'INVALID_IDENTITY', 'Enter a participant name and local registration ID.');
  const label = normalize(name);
  const localId = normalize(registration);
  requireViva(label && label.length <= 80 && localId && localId.length <= 48,
    400, 'INVALID_IDENTITY', 'Use a name up to 80 characters and a local ID up to 48 characters.');
  return { name:label, registration:localId, key:localId.toLowerCase() };
}

function intakeRoster(value) {
  if (value === undefined) return [];
  let rows;
  try { rows = JSON.parse(value); } catch { rows = null; }
  requireViva(Array.isArray(rows) && rows.length <= MAX_ROSTER,400,'INVALID_ROSTER','Register up to 25 participants.');
  const members = rows.map(identity);
  requireViva(new Set(members.map(row=>row.key)).size === members.length,
    409,'DUPLICATE_REGISTRATION','Each local ID must be unique in this project.');
  return members.map(row=>({...row,_id:new Types.ObjectId()}));
}

module.exports = { identity, intakeRoster, MAX_ROSTER };
