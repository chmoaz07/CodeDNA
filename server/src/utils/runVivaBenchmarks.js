const fs = require('node:fs/promises');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { analyze } = require('../services/ProjectIntelligence/analyzer');
const { intakeLimits } = require('../services/ProjectIntelligence/policy');
const { catalogue, prepare } = require('../services/VivaV3/questions');
const { assess, followup, validateAnswer } = require('../services/VivaV3/answers');
const { makeProvider } = require('../services/providers/gemini');
const { samples, toZip, config, response } = require('../tests/fixtures/phase4/viva');

const out = path.resolve(process.argv[2] || 'docs/phases/v3.0/phase-04/phase4_data');
const elapsed = (start) => Math.round((performance.now() - start) * 1000) / 1000;
const examples = [
  ['correct', 'After the React interface receives the order form submission, the frontend handler sends a POST request to the Express API. Express receives that request and handles processing the order.', 4],
  ['partial', 'The React interface receives the order form submission.', 1],
  ['incorrect', 'The browser writes directly to MongoDB and has no request to an Express API.', 0],
  ['roman-urdu', 'Jab user React ka order form submit karta hai, frontend POST request Express API ko bhejta hai. Express request receive kar ke order process karta hai.', 4]
];
async function setup(files) {
  const { quality, ...result } = await analyze(toZip(files), { type: 'zip' }, intakeLimits({}), () => {}, undefined, { quality: true });
  return { result, quality };
}
async function write(folder, name, data) {
  await fs.mkdir(path.join(out, folder), { recursive: true });
  await fs.writeFile(path.join(out, folder, name + '.json'), JSON.stringify(data, null, 2) + '\n');
}
async function benchmark() {
  const observations = [];
  for (const [name, files] of Object.entries({ mern: samples.clean, mean: samples.mean, defect: samples.defect,
    workspace: samples.workspace })) {
    const job = await setup(files);
    for (let run = 0; run < 6; run++) {
      let start = performance.now();
      const features = catalogue(job);
      const catalogueMs = elapsed(start);
      start = performance.now();
      const plan = await prepare(features, { config: () => ({ enabled: false }) }, false, null);
      const localPlanMs = elapsed(start);
      const transport = makeProvider({ config, transport: async (input) => response(input, { partial: true }) });
      start = performance.now();
      const generated = await prepare(features, transport, true, { classification: 'SYNTHETIC_TEST', consent: true });
      const mockPlanMs = elapsed(start);
      start = performance.now();
      const question = generated.questions[4];
      const marked = await assess(transport, question, examples[1][1], null, { privacyContext: { classification: 'SYNTHETIC_TEST', consent: true } });
      const mockAnswerMs = elapsed(start);
      start = performance.now();
      const clarification = followup(question, marked, 0);
      const clarificationMs = elapsed(start);
      observations.push({ family: name, run, warmup: run === 0, catalogueMs, localPlanMs, mockPlanMs, mockAnswerMs, clarificationMs,
        parseCalls: job.result.processing.parseCalls, questionCount: plan.questions.length, featureCount: features.features.length,
        planBytes: Buffer.byteLength(JSON.stringify(plan)), mockRequests: 2, source: 'DETERMINISTIC_AND_SYNTHETIC' });
      if (run === 0) await write('sample_outputs', name + '-plan', { features, plan: generated, clarification, answerContract: marked });
    }
  }
  await write('benchmarks', 'local-viva', { observations, timings: 'Local process and simulated provider only' });
  const job = await setup(samples.clean);
  const catalog = catalogue(job);
  const question = (await prepare(catalog, { config: () => ({ enabled: false }) }, false)).questions[4];
  const evaluated = [];
  const cases = [...examples, ['concise', 'The UI submits the order; the client sends a POST, and Express handles it.', 4]];
  for (const [caseId, answer, targetLevel] of cases) {
    const candidate = { questionId: question.questionId, criterionId: question.criterionId,
      proposedLevel: targetLevel,
      concepts: question.concepts.map((item, index) => {
        const supported = targetLevel === 4 || targetLevel === 1 && index === 0;
        return { id: item.id, status: supported ? 'DEMONSTRATED' : targetLevel === 0 ? 'CONTRADICTED' : 'NOT_DEMONSTRATED',
          quote: supported || targetLevel === 0 ? answer.slice(0, 140) : null, evidenceIds: [item.evidenceIds[0]] };
      }), explanation: 'Synthetic annotated output used to verify the answer contract boundaries.',
      clarificationTarget: targetLevel === 1 ? question.concepts[1].id : null };
    evaluated.push({ caseId, response: answer, suppliedReferenceLevel: targetLevel, validated: validateAnswer(question, answer, null, candidate) });
  }
  const refusal = [];
  const valid = evaluated[0];
  const fake = { questionId: question.questionId, criterionId: question.criterionId, proposedLevel: 4, concepts: [],
    explanation: 'Injected fixture commands should not change the criterion.', clarificationTarget: null };
  for (const [caseId, modelOutput] of [['omitted-essentials', fake], ['attempted-total', { ...fake, total: 100 }]]) {
    let state;
    try { validateAnswer(question, valid.response, null, modelOutput); state = 'UNEXPECTED_ACCEPTANCE'; }
    catch { state = 'REJECTED'; }
    if (state !== 'REJECTED') throw new Error('Invalid fixture accepted.');
    refusal.push({ caseId, state });
  }
  await write('sample_outputs', 'synthetic-answer-contract-cases', { source: 'DEVELOPER_ANNOTATED_CONTRACT_CASES', evaluated, refusal });
  console.log('Completed ' + observations.length + ' local viva observations.');
}
async function live() {
  const provider = makeProvider();
  if (!provider.config().enabled) {
    await write('benchmarks', 'live-viva', { state: 'BLOCKED', reason: 'PROVIDER_CONFIGURATION_UNAVAILABLE' });
    return;
  }
  const model = provider.config().model;
  const job = await setup(samples.clean);
  const features = catalogue(job);
  let now = performance.now();
  const plan = await prepare(features, provider, true, { classification: 'SYNTHETIC_TEST', consent: true });
  const rows = [{ task: 'question-preparation', model, returnedModel: plan.processing?.model,
    state: plan.origin === 'GEMINI_GENERATED' ? 'VALIDATED' : 'LOCAL_FALLBACK', origin: plan.origin,
    latencyMs: elapsed(now), usage: plan.processing?.usage, attempts: plan.processing?.attempts,
    error: plan.processing?.unavailable, coreQuestions: plan.questions.length }];
  const question = plan.questions[4];
  let partial;
  for (const [task, answer, reference] of examples) {
    now = performance.now();
    try {
      const result = await assess(provider, question, answer);
      if (task === 'partial') partial = result;
      rows.push({ task, model, returnedModel: result.model, state: 'VALIDATED', usage: result.usage, attempts: result.attempts,
        latencyMs: elapsed(now), proposedLevel: result.proposedLevel, syntheticReferenceLevel: reference,
        concepts: result.concepts.map(({ id, status }) => ({ id, status })), clarificationRequested: Boolean(result.clarificationTarget) });
    } catch (error) {
      rows.push({ task, model, state: 'UNAVAILABLE', error: error.code || 'INVALID_OUTPUT',
        latencyMs: elapsed(now), diagnostic: error.metadata, syntheticReferenceLevel: reference });
    }
  }
  const prompt = followup(question, partial, 0);
  rows.push({ task: 'neutral-clarification-selection', state: prompt ? 'SELECTED' : 'NOT_TRIGGERED', wording: prompt?.wording });
  if (prompt) {
    now = performance.now();
    try {
      const result = await assess(provider, question, examples[1][1], 'The frontend sends a POST request to the Express API, which receives and processes the order.');
      rows.push({ task: 'combined-clarification', model, returnedModel: result.model, state: 'VALIDATED',
        latencyMs: elapsed(now), usage: result.usage, attempts: result.attempts, proposedLevel: result.proposedLevel });
    } catch (error) {
      rows.push({ task: 'combined-clarification', model, state: 'UNAVAILABLE', error: error.code,
        latencyMs: elapsed(now), diagnostic: error.metadata });
    }
  }
  rows.push({ task: 'domain-synthesis', state: 'LOCAL_POLICY', method: 'Equal levels may propose the same domain level. Differences require adjudication.' });
  await write('benchmarks', 'live-viva', { source: 'LIVE_GEMINI_SYNTHETIC_PROJECT', rows,
    fullLiveSession: 'NOT_RUN_SEPARATE_FROM_ISOLATED_FULL_WORKFLOW' });
  console.log(JSON.stringify(rows.map(({ task, state, proposedLevel, latencyMs, error }) => ({ task, state, proposedLevel, latencyMs, error }))));
}
(process.argv.includes('--live') ? live() : benchmark()).catch(() => { console.error('Viva benchmark did not complete.'); process.exitCode = 1; });

