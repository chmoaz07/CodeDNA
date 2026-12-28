/**
 * Bounded live Gemini / Local LLM smoke test utility.
 * Never runs automatically during Jest or startup.
 * Requires explicit --confirm-live-budget flag to send at most 3 bounded requests.
 */
const path = require('node:path');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });

const { configuration, provider } = require('../services/providers/gemini');
const { SCHEMA_DEF, instructions: uInstr, validateOutput } = require('../services/Reasoning/projectUnderstanding');
const { evaluate: _unused, assess } = require('../services/VivaV3/answers');

const MAX_REQUESTS = 3;

async function runLiveSmoke(argv = process.argv.slice(2)) {
  const cfg = configuration(process.env);
  if (!argv.includes('--confirm-live-budget')) {
    console.log(JSON.stringify({
      executed: false,
      reason: 'Pass --confirm-live-budget explicitly to authorize up to ' + MAX_REQUESTS + ' bounded API requests.',
      providerStatus: provider.status(),
      keyPresent: cfg.keyPresent,
      keyFormatWarning: cfg.keyFormatWarning
    }, null, 2));
    return { executed: false };
  }
  if (!cfg.enabled) {
    console.log(JSON.stringify({
      executed: false,
      reason: cfg.reason || 'Provider is disabled or missing credentials.',
      providerStatus: provider.status()
    }, null, 2));
    return { executed: false };
  }

  const flowId = 'flow_' + 'a'.repeat(24);
  const evUi = 'ev_' + '1'.repeat(24);
  const evApi = 'ev_' + '2'.repeat(24);
  const evDb = 'ev_' + '3'.repeat(24);
  const findingId = 'qf_' + '4'.repeat(24);

  const briefMeta = {
    allowedFlowIds: new Set([flowId]),
    allowedFindingIds: new Set([findingId]),
    allowedRuleIds: new Set(['REL-04']),
    allowedEvidenceIds: new Set([flowId, evUi, evApi, evDb, findingId]),
    brief: {
      schema: 'codedna.project-understanding/1',
      snapshotId: 'snap_' + '0'.repeat(64),
      projectName: 'Synthetic Clinic Appointment Demo',
      stack: 'MERN',
      packages: ['react', 'express', 'mongodb/mongoose'],
      coverage: { parsed: 6, eligible: 6, resolvedFlows: 1, unresolvedFlows: 0 },
      models: [{ id: evDb, name: 'Appointment', kind: 'mongoose_model' }],
      components: [{ id: evUi, name: 'AppointmentBookingForm', framework: 'React' }],
      workflows: [{
        id: flowId, status: 'RESOLVED', route: 'POST /api/appointments',
        frontend: 'AppointmentBookingForm', endpoint: 'createAppointment',
        dbOperations: ['create'], models: ['Appointment'],
        evidenceIds: [evUi, evApi, evDb], limitations: []
      }],
      findings: [{
        id: findingId, ruleId: 'REL-04', title: 'Server input validation',
        outcome: 'OBSERVED_CONTROL', severity: 'INFORMATIONAL', strength: 'DIRECT',
        observed: 'Validation check observed on createAppointment handler.',
        measurement: null, recommendation: 'Confirm schema edge cases.', count: 1
      }],
      ruleSummary: [{ ruleId: 'REL-04', outcome: 'OBSERVED_CONTROL' }],
      constraints: ['Static AST analysis only. No runtime test execution performed.']
    }
  };

  let requestsSent = 0;
  const results = {};

  requestsSent++;
  const understanding = await provider.run({
    task: 'PROJECT_UNDERSTANDING',
    userData: briefMeta.brief,
    systemInstruction: uInstr(),
    schema: SCHEMA_DEF,
    privacyContext: { classification: 'SYNTHETIC_TEST', consent: true },
    validate: (out) => validateOutput(out, briefMeta)
  });
  results.understanding = {
    mode: understanding.mode,
    returnedModel: understanding.returnedModel,
    usage: understanding.usage,
    projectPurpose: understanding.value.projectPurpose
  };

  requestsSent++;
  const q = {
    questionId: 'vq_' + 'a'.repeat(24),
    criterionId: 'DU-04',
    questionText: 'What happens in the database during the booking of appointments?',
    evidenceIds: [evDb],
    concepts: [{
      id: 'data',
      description: 'The linked database operation saves a new appointment record in MongoDB.',
      evidenceIds: [evDb],
      alternatives: ['creates and stores an appointment document'],
      essential: true
    }],
    anchors: [
      'No understanding.', 'Isolated detail.', 'Partial.', 'Mostly clear.',
      'Explains how the booking saves an appointment record in MongoDB.'
    ]
  };
  const evalStrong = await assess(provider, q, 'When submitted, the Express handler stores the new appointment record in MongoDB using Mongoose create.', null, { postSubmission: true, privacyContext: { classification: 'SYNTHETIC_TEST', consent: true } });
  results.strongAnswer = {
    origin: evalStrong.origin,
    proposedLevel: evalStrong.proposedLevel,
    explanation: evalStrong.assessmentExplanation
  };

  console.log(JSON.stringify({ executed: true, requestsSent, maxBudget: MAX_REQUESTS, results }, null, 2));
  return { executed: true, requestsSent, results };
}

if (require.main === module) {
  runLiveSmoke().catch((error) => {
    console.error('Smoke test failed:', error.code || error.message);
    process.exitCode = 1;
  });
}

module.exports = { runLiveSmoke };
