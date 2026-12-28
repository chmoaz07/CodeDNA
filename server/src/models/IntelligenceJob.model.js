
const mongoose = require('mongoose');

const STATES = ['QUEUED', 'RUNNING', 'INTELLIGENCE_READY', 'PARTIALLY_SUPPORTED',
  'UNSUPPORTED', 'INSUFFICIENT_EVIDENCE', 'FAILED', 'CANCELLED'];
const TERMINAL = STATES.slice(2);
const qualitySchema = new mongoose.Schema({
  schemaVersion: String,
  engineVersion: String,
  rulePolicyVersion: String,
  intelligenceSchemaVersion: String,
  intelligenceAnalyzerVersion: String,
  snapshotId: { type: String, required: true },
  analysisStatus: { type: String, required: true, enum: ['READY', 'PARTIAL', 'NOT_APPLICABLE', 'FAILED'] },
  findings: { type: [mongoose.Schema.Types.Mixed], default: undefined },
  dimensions: { type: [mongoose.Schema.Types.Mixed], default: undefined },
  ruleResults: { type: [mongoose.Schema.Types.Mixed], default: undefined },
  limitations: { type: [String], default: undefined },
  coverage: mongoose.Schema.Types.Mixed,
  processing: mongoose.Schema.Types.Mixed,
  failure: String
}, { _id: false, strict: 'throw' });

const schema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  title: { type: String, required: true },
  state: { type: String, enum: STATES, default: 'QUEUED', required: true },
  phase: { type: String, default: 'RECEIVED' },
  source: {
    type: { type: String, enum: ['zip', 'github'], required: true },
    fileId: String,
    url: String,
    requestHash: String
  },
  idempotencyKey: String,
  rosterRequestHash: {type:String, select:false},
  roster: { type:[new mongoose.Schema({name:String,registration:String,key:String,demo:Boolean})],default:undefined,select:false },
  automation: mongoose.Schema.Types.Mixed,
  attempt: { type: Number, default: 0 },
  nextAt: { type: Date, default: Date.now },
  lease: String,
  leaseUntil: Date,
  error: { code: String, message: String },
  result: { type: mongoose.Schema.Types.Mixed, select: false },
  quality: { type: qualitySchema, select: false },
  sourceEvidence:{type:mongoose.Schema.Types.Mixed,select:false},
  sourceEvidenceExpiresAt:{type:Date,select:false},
  vivaPlans:{type:mongoose.Schema.Types.Mixed,select:false},
  finishedAt: Date,
}, { timestamps: true });

schema.index({sourceEvidenceExpiresAt:1},{sparse:true});
schema.index({ state: 1, nextAt: 1, createdAt: 1 });
schema.index({'automation.state':1,'automation.nextAt':1},{sparse:true});
schema.index({ state: 1, leaseUntil: 1 });
schema.index({ owner: 1, createdAt: -1 });
schema.index({ owner: 1, idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } });

module.exports = mongoose.model('IntelligenceJob', schema);
module.exports.TERMINAL = TERMINAL;
