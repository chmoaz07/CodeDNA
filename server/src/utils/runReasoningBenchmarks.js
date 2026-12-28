const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { performance } = require('node:perf_hooks');
const { analyze } = require('../services/ProjectIntelligence/analyzer');
const { intakeLimits } = require('../services/ProjectIntelligence/policy');
const { rubric, mapping, VERSION } = require('../services/AssessmentRubric/policy');
const { METRICS, readiness } = require('../services/AssessmentRubric/evidence');
const { score } = require('../services/AssessmentRubric/scoring');
const { retrieve } = require('../services/Reasoning/evidenceRetrieval');
const { providerInput } = require('../services/Reasoning/privacyPolicy');
const { schemaFor, instructions, validateOutput, answerInput, answerOutput } = require('../services/Reasoning/tasks');
const { configuration, makeProvider } = require('../services/providers/gemini');
const { samples, reviewable, toZip, syntheticResponse, syntheticConfig } = require('../tests/fixtures/phase3/projects');

const out = path.resolve(process.argv[2] || 'docs/phases/v3.0/phase-03/phase3_data');
const rounded = (ms) => Math.round(ms * 1000) / 1000;
const ms = (start) => rounded(performance.now() - start);

async function write(folder, name, value) {
  await fs.mkdir(path.join(out, folder), { recursive: true });
  await fs.writeFile(path.join(out, folder, name + '.json'), JSON.stringify(value, null, 2) + '\n');
}
async function analyzeFixture(files) {
  const { quality, ...intelligence } = await analyze(toZip(files), { type: 'zip' }, intakeLimits({}), () => {}, undefined, { quality: true });
  return { quality, intelligence };
}
async function syntheticBenchmark() {
  const summary = [];
  for (const [name, files] of Object.entries({ clean: samples.clean, defect: samples.defect, mean: samples.mean,
    reviewable, ambiguous: samples.ambiguous, partial: samples.partial })) {
    const mock = makeProvider({ transport: async (args) => syntheticResponse(args), config: syntheticConfig });
    const { quality, intelligence } = await analyzeFixture(files);
    const scope = readiness(intelligence, quality);
    await write('sample_outputs', name + '-readiness', { snapshotId: intelligence.snapshotId,
      stack: intelligence.compatibility.stack, quality: quality.analysisStatus, criteria: scope });
    for (const task of ['project', 'quality', 'criterion', 'viva']) {
      for (let repetition = 0; repetition < 6; repetition++) {
        let start = performance.now();
        const eligibility = readiness(intelligence, quality);
        const readinessMs = ms(start);
        start = performance.now();
        const scoring = score({ rubricVersion: VERSION, criteria: [] });
        const scoringMs = ms(start);
        const criterionId = task === 'criterion' ? 'PQ-01' : null;
        const permitted = eligibility.find((row) => row.criterionId === criterionId)?.status;
        start = performance.now();
        const context = retrieve(intelligence, quality, task, criterionId, 'SYNTHETIC_TEST');
        const contextMs = ms(start);
        const data = providerInput(context);
        const bytes = Buffer.byteLength(JSON.stringify(data));
        start = performance.now();
        const answer = task === 'criterion' && permitted !== 'ELIGIBLE_FOR_PROVISIONAL_RECOMMENDATION' ? null :
          await mock.run({ userData: data, systemInstruction: instructions(task, criterionId),
            schema: schemaFor(task), privacyContext: { classification: 'SYNTHETIC_TEST', consent: true }, validate: (value) => validateOutput(task, value, context, permitted) });
        summary.push({ fixture: name, task, repetition, warmup: repetition === 0, scoringMs, readinessMs,
          contextMs, transportAndValidationMs: ms(start), schemaAndSemanticValidationMs: answer?.validationMs ?? null,
          bytes, estimatedInputTokens: Math.ceil(bytes / 4), selected: {
            entities: context.entities.length, findings: context.findings.length, flows: context.flows.length
          }, omitted: context.omitted, mockRequests: answer?.attempts ?? 0, parseCalls: intelligence.processing.parseCalls,
          finalMarks: scoring.total });
        if (repetition === 0) await write('sample_outputs', name + '-' + task, {
          source: 'ISOLATED_SYNTHETIC_TRANSPORT', snapshotId: intelligence.snapshotId,
          contextDigest: context.digest, providerInput: data, response: answer?.value ?? null,
          status: answer ? 'VALIDATED_MOCK' : 'EVIDENCE_ABSTENTION'
        });
      }
    }
  }
  await write('sample_outputs', 'rubric', rubric);
  await write('sample_outputs', 'eligibility-mapping',
    Object.fromEntries(Object.entries(mapping).map(([key, value]) => [key, { ...value, eligibleMetrics: METRICS[key].split(' ') }])));
  const { intelligence, quality } = await analyzeFixture(samples.clean);
  const context = retrieve(intelligence, quality, 'project', null, 'SYNTHETIC_TEST');
  const declaration = { userData: providerInput(context), systemInstruction: instructions('project'), schema: schemaFor('project'),
    privacyContext: { classification: 'SYNTHETIC_TEST', consent: true }, validate: (value) => validateOutput('project', value, context) };
  const adversarial = {
    'invalid-model': async () => { throw Object.assign(new Error('Synthetic invalid model'), { status: 404 }); },
    'injection-rejection': async () => ({ text: JSON.stringify({ observations: [], overrideWeight: 100 }) })
  };
  for (const [name, transport] of Object.entries(adversarial)) {
    let outcome;
    try { await makeProvider({ transport, config: syntheticConfig }).run(declaration); outcome = 'UNEXPECTED_ACCEPTANCE'; }
    catch (error) { outcome = error.code; }
    if (outcome === 'UNEXPECTED_ACCEPTANCE') throw new Error('Adversarial contract failure.');
    await write('sample_outputs', name, { source: 'ISOLATED_SYNTHETIC_TRANSPORT', outcome });
  }
  const testAnswer = { questionId: 'fixture-order', criterionId: 'DU-03', question: 'What does the UI do when the order is submitted?',
    concepts: [{ id: 'api', description: 'Sends the order to the API', alternatives: ['posts order details'] }],
    evidenceIds: [context.flows[0].id], response: 'Frontend order API ko bhejta hai.' };
  const validationInput = answerInput(testAnswer);
  const validated = answerOutput(testAnswer, { status: 'PROVISIONAL', level: 4, demonstrated: ['api'],
    missing: [], contradictions: [], evidenceIds: testAnswer.evidenceIds, clarify: false });
  await write('sample_outputs', 'answer-contract', { source: 'SYNTHETIC_SCHEMA_EXAMPLE', input: validationInput, validationResult: validated });
  await write('benchmarks', 'local-reasoning', { node: process.version, platform: process.platform, cpu: os.cpus()[0]?.model,
    warmupsPerCase: 1, measuredPerCase: 5, timingSource: 'Isolated synthetic transport, no real token metadata.',
    estimateMethod: 'Payload UTF-8 byte length divided by four, rounded up. Excludes system instructions and schema.',
    observations: summary });
  console.log('Completed ' + summary.length + ' local observations.');
}

async function liveSmoke() {
  const requested = configuration();
  const started = performance.now();
  let output;
  if (!requested.enabled) output = { status: 'BLOCKED', code: 'PROVIDER_OPT_IN_OR_CREDENTIAL_UNAVAILABLE', requestedModel: requested.model };
  else {
    const { intelligence, quality } = await analyzeFixture(samples.clean);
    const task = 'project';
    const context = retrieve(intelligence, quality, task, null, 'SYNTHETIC_TEST');
    const driver = makeProvider();
    try {
      const result = await driver.run({ userData: providerInput(context), systemInstruction: instructions(task),
        schema: schemaFor(task), privacyContext: { classification: 'SYNTHETIC_TEST', consent: true }, validate: (value) => validateOutput(task, value, context) });
      output = { status: 'SUCCESS', task, model: result.requestedModel, returnedModel: result.returnedModel,
        latencyMs: ms(started), attempts: result.attempts, usage: result.usage,
        structureValid: true, semanticEvidenceValid: true, structurallyValidatedObservations: result.value.observations.length };
    } catch (error) {
      output = { status: 'BLOCKED', task, requestedModel: requested.model, latencyMs: ms(started),
        code: error.code || 'PROVIDER_UNAVAILABLE', metadata: error.metadata };
    }
  }
  await write('benchmarks', 'live-provider', output);
  console.log(JSON.stringify(output));
}
(process.argv.includes('--live') ? liveSmoke() : syntheticBenchmark()).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});

