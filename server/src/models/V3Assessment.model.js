const mongoose = require('mongoose');
const { VERSION } = require('../services/AssessmentRubric/policy');
const { Schema } = mongoose;

const review = new Schema({
  action: { type: String, enum: ['CONFIRM', 'CORRECT', 'UNRESOLVED', 'REANALYZE', 'ADD_OBSERVATION', 'ADD_SCOPED_OBSERVATION'], required: true },
  criterionId: { type: String, required: true },
  reason: { type: String, maxlength: 500 },
  approvedLevel: { type: Number, min: 0, max: 4, default: null },
  evidenceIds: { type: [String], default: undefined },
  accessScope: { type: Schema.Types.Mixed },
  actor: { type: Schema.Types.ObjectId, required: true },
  at: { type: Date, required: true }
}, { _id: false, strict: 'throw' });

const artifact = new Schema({
  status: { type: String, enum: ['IN_PROGRESS', 'READY', 'UNAVAILABLE'], required: true },
  key: { type: String, required: true },
  attempt: String, until: Date, at: { type: Date, required: true },
  code: String,
  classification: String,
  consented: Boolean,
  revokedAt: Date,
  revokedReason: String,
  authorizedAt: Date,
  privacyVersion: String,
  digest: String,
  content: Schema.Types.Mixed,
  processing: Schema.Types.Mixed
}, { _id: false, strict: 'throw' });

const schema = new Schema({
  owner: { type: Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  project: { type: Schema.Types.ObjectId, ref: 'IntelligenceJob', required: true, immutable: true },
  snapshotId: { type: String, required: true, immutable: true },
  rubricVersion: { type: String, enum: [VERSION], required: true, immutable: true },
  evidencePolicyVersion: { type: String, immutable: true },
  revision: { type: Number, default: 0, min: 0, required: true },
  consentRevokedAt: Date,
  consentRevokedReason: String,
  artifacts: { type: Map, of: artifact, default: {} },
  projectKnowledge: { type: Schema.Types.Mixed, default: undefined },
  reviews: { type: [review], default: [] }
}, { timestamps: true, strict: 'throw' });
schema.index({ owner: 1, project: 1, snapshotId: 1, rubricVersion: 1 }, { unique: true });
module.exports = mongoose.model('V3Assessment', schema);

