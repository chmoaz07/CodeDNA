const mongoose = require('mongoose');
const { Schema } = mongoose;

const vivaQuestionSchema = new Schema({
  id: { type: String, required: true },
  part: { type: Number, default: 1 },
  category: { type: String, default: 'system_overview' },
  categoryLabel: { type: String, default: 'System Overview & Architecture' },
  academicBasis: { type: String, default: '' },
  difficulty: { type: String, enum: ['basic', 'intermediate', 'applied'], default: 'intermediate' },
  plainEnglishContext: { type: String, default: '' },
  targetFunction: { type: String },
  targetFile: { type: String },
  functionName: { type: String },
  fileName: { type: String },
  metricType: { type: String },
  metricValue: { type: String },
  question: { type: String, required: true },
  expectedAnswerGuide: [{ type: String }],
  redFlagIndicator: { type: String, default: '' },
  expectedConcepts: [{ type: String }],
  codeSnippet: { type: String }
});

const vivaResponseSchema = new Schema({
  questionId: { type: String, required: true },
  answer: { type: String, default: '' },
  soloLevel: { type: Number, min: 1, max: 5, default: null },
  soloLabel: { type: String, default: '' },
  redFlagTriggered: { type: Boolean, default: false },
  gradedBy: { type: String, enum: ['ai_solo_evaluator', 'professor_live', null], default: null },
  evaluatorScore: { type: Number, min: 0, max: 100, default: null },
  evaluatorFeedback: { type: String, default: '' },
  understandingLevel: { type: String, default: '' },
  conceptsIdentified: [{ type: String }]
});

const assessmentSessionSchema = new Schema({
  reportId: {
    type: Schema.Types.ObjectId,
    ref: 'AuditReport',
    required: true
  },
  candidateId: {
    type: Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  evaluatorId: {
    type: Schema.Types.ObjectId,
    ref: 'User',
    default: null
  },
  mode: {
    type: String,
    enum: ['student_defense', 'professor_live'],
    default: 'student_defense'
  },
  status: {
    type: String,
    enum: ['in-progress', 'submitted', 'scored'],
    default: 'in-progress'
  },
  timing: {
    startedAt: { type: Date, default: Date.now },
    submittedAt: { type: Date },
    scoredAt: { type: Date }
  },
  questions: [vivaQuestionSchema],
  responses: [vivaResponseSchema],
  finalRubric: {
    overallScore: { type: Number, min: 0, max: 100, default: null },
    soloLevel: { type: Number, min: 1, max: 5, default: null },
    soloLabel: { type: String, default: '' },
    categoryBreakdown: { type: Schema.Types.Mixed, default: {} },
    evaluatorNotes: { type: String, default: '' },
    isApproved: { type: Boolean, default: null },
    gradedBy: { type: String, enum: ['ai_solo_evaluator', 'professor_live', null], default: null }
  }
}, { timestamps: true });

assessmentSessionSchema.index({ reportId: 1, mode: 1 });

module.exports = mongoose.model('AssessmentSession', assessmentSessionSchema);
