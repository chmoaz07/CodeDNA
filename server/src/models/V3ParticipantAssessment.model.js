const mongoose = require('mongoose');
const { VERSION, RUBRIC } = require('../services/VivaV3/policy');
const { Schema } = mongoose;
const mixed = Schema.Types.Mixed;
const providerBudget = new Schema({
  requests: { type: Number, default: 0 }, reservedTokens: { type: Number, default: 0 },
  measuredTokens: { type: Number, default: 0 }
}, { _id: false, strict: 'throw' });
const schema = new Schema({
  owner: { type: Schema.Types.ObjectId, required: true, immutable: true },
  project: { type: Schema.Types.ObjectId, required: true, immutable: true },
  projectAssessment: { type: Schema.Types.ObjectId, required: true, immutable: true },
  snapshotId: { type: String, required: true, immutable: true },
  rubricVersion: { type: String, enum: [RUBRIC], default: RUBRIC, immutable: true },
  policyVersion: { type: String, enum: [VERSION], default: VERSION, immutable: true },
  rosterMember: {type:Schema.Types.ObjectId,immutable:true},
  participantRegistration: {type:String,immutable:true},
  participantLabel: { type: String, maxlength: 80, required: true },
  attemptId: { type: String, required: true, immutable: true },
  revision: { type: Number, default: 0, required: true },
  phase: { type: String, required: true, enum: ['PREPARING', 'PREPARATION_FAILED', 'READY', 'HANDOFF_PENDING',
    'INTRO', 'ACTIVE', 'ASSESSING', 'PAUSED', 'AWAITING_COMPLETION', 'SUBMITTED', 'APPROVED', 'CANCELLED'] },
  pinnedQuality: { type: mixed, required: true },
  privacy: { type: mixed, required: true },
  catalogue: mixed, plan: mixed, preparation: mixed,
  config: mixed,
  planApprovedAt: Date,
  planApprovedBy: Schema.Types.ObjectId,
  planApprovedDigest: String,
  planApprovedRevision: Number,
  supplementaryQuestions: { type: [mixed], default: [] },
  handoffHash: { type: String, select: false }, handoffUntil: Date,
  sessionHash: { type: String, select: false }, sessionUntil: Date,
  cursor: { type: Number, default: 0 },
  followup: mixed, followupCount: { type: Number, default: 0 }, processing: mixed,
  evaluation: mixed,
  holisticReview: mixed,
  budget: { type: providerBudget, default: () => ({}) },
  answers: { type: [mixed], default: [] },
  reviews: { type: [mixed], default: [] },
  withdrawal: { type: mixed, select: false },
  issuedReportCount: { type: Number, default: 0 },
  reportHistory: { type: [mixed], select: false, default: undefined },
  completedAt: Date, approvedAt: Date
}, { timestamps: true, strict: 'throw' });
schema.index({ "evaluation.status":1, updatedAt:1 },{sparse:true});
schema.index({ owner: 1, project: 1, createdAt: -1 });
schema.index({ handoffHash: 1 }, { unique: true, partialFilterExpression: { handoffHash: { $type: 'string' } } });
schema.index({ sessionHash: 1 }, { unique: true, partialFilterExpression: { sessionHash: { $type: 'string' } } });
module.exports = mongoose.model('V3ParticipantAssessment', schema);

