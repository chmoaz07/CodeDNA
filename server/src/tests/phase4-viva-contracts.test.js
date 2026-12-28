const { analyze } = require('../services/ProjectIntelligence/analyzer');
const { intakeLimits } = require('../services/ProjectIntelligence/policy');
const { catalogue, prepare, validatePlan, blueprint } = require('../services/VivaV3/questions');
const { validateAnswer, followup } = require('../services/VivaV3/answers');
const { absenceSupported, validateAccessScope } = require('../services/AssessmentRubric/scopedQuality');
const { readiness } = require('../services/AssessmentRubric/evidence');
const { answerPermission, minimizedAnswer } = require('../services/VivaV3/policy');
const { makeProvider } = require('../services/providers/gemini');
const { samples, reviewable, toZip, config, response, answers } = require('./fixtures/phase4/viva');

const run = async (files) => {
  const { quality, ...result } = await analyze(toZip(files), { type: 'zip' }, intakeLimits({}), () => {}, undefined, { quality: true });
  return { result, quality };
};
let mern, mean, defect, partial;
beforeAll(async () => { [mern, mean, defect, partial] = await Promise.all([samples.clean, samples.mean, samples.defect, samples.partial].map(run)); });
const mockProvider = (transport = async (input) => response(input)) => makeProvider({ config, transport });

test('personalizes comparable MERN and MEAN plans, and abstains on partial evidence', async () => {
  const [a, b] = await Promise.all([mern, mean].map((job) => prepare(catalogue(job), mockProvider(), true, { classification: 'SYNTHETIC_TEST', consent: true })));
  expect(a.origin).toBe('SYNTHETIC_GENERATED');
  expect(a.questions[0].questionText).toMatch(/^What would make/);
  expect(a.questions[0].questionText).toContain('orders');
  expect(b.questions[0].questionText).toContain('bookings');
  for (const plan of [a, b]) {
    expect(new Set(plan.questions.map((question) => question.intent)).size).toBe(10);
    for (let i = 1; i <= 5; i++) expect(plan.questions.filter((question) => question.criterionId === 'DU-0' + i)).toHaveLength(2);
  }
  expect(() => catalogue(partial)).toThrow('complete supported source');
  const reviewed = catalogue(mern, { purpose: 'Storefront ordering demonstration', labels: [{ flowId: mern.result.featureFlows[0].id, label: 'store orders' }] });
  expect(reviewed.features[0]).toMatchObject({ status: 'EVALUATOR_CONFIRMED', label: 'store orders' });
  const corrupt = a.questions.map(({sequence,criterionId,featureId,difficulty,questionText},i) =>
    ({sequence,criterionId,featureId:i===3 ? mean.result.featureFlows[0].id : featureId,difficulty,questionText}));
  expect(() => validatePlan(reviewed,blueprint(reviewed),{questions:corrupt})).toThrow();
});

test('rejects answer-leading questions, falls back and keeps evaluator notes local', async () => {
  const context = catalogue(mern,{purpose:'Private evaluator note for client ZANTHOPHYLL',users:'Private reviewer label'});
  const captured = [];
  const provider = mockProvider(async input=>{
    captured.push(input);
    const valid = response(input);
    const value = JSON.parse(valid.text);
    value.questions[7].questionText = 'Where does MongoDB save the order in the database?';
    return {...valid,text:JSON.stringify(value)};
  });
  const plan = await prepare(context,provider,true,{classification:'SYNTHETIC_TEST',consent:true});
  expect(plan).toMatchObject({origin:'LOCAL_EVIDENCE',processing:{attempts:2,validationReason:'PLAN_ALIGNMENT_8'}});
  expect(captured).toHaveLength(2);
  expect(JSON.stringify(captured)).not.toMatch(/ZANTHOPHYLL|Private reviewer|\.jsx|\/api\/|JWT_SECRET/);
  const privateQuestion = plan.questions[0];
  let sent;
  const {assess} = require('../services/VivaV3/answers');
  await assess({run:async ({userData,validate})=>{
    sent=userData;
    return {value:validate({questionId:privateQuestion.questionId,criterionId:privateQuestion.criterionId,proposedLevel:4,
      clarificationTarget:null,explanation:'This concise response explains the linked goal.',
      concepts:privateQuestion.concepts.map(item=>({id:item.id,quote:'Save an order.',status:'DEMONSTRATED',evidenceIds:item.evidenceIds.slice(0,1)}))})};
  }},privateQuestion,'Save an order.');
  expect(JSON.stringify(sent)).not.toContain('ZANTHOPHYLL');
});

test('requires all essential concepts and exact response support, regardless of answer length or language', async () => {
  const q = (await prepare(catalogue(mern), mockProvider(), false)).questions[4];
  expect(q.concepts).toHaveLength(3);
  const plan = (answer) => ({
    questionId: q.questionId, criterionId: q.criterionId, proposedLevel: 4,
    concepts: q.concepts.map((concept) => ({ id: concept.id, status: 'DEMONSTRATED', quote: answer,
      evidenceIds: [concept.evidenceIds[0]] })),
    explanation: 'The fixture explains all concepts in the scoped workflow.', clarificationTarget: null
  });
  for (const answer of [answers.complete, answers.concise, answers.roman]) {
    expect(validateAnswer(q, answer, null, plan(answer)).proposedLevel).toBe(4);
  }
  const missing = plan(answers.concise);
  missing.concepts = missing.concepts.slice(0, 1);
  expect(() => validateAnswer(q, answers.concise, null, missing)).toThrow();
  const wrong = plan(answers.concise);
  wrong.concepts[0].quote = 'Fabricated language absent from the response.';
  expect(() => validateAnswer(q, answers.concise, null, wrong)).toThrow();
  wrong.concepts[0].quote = answers.concise;
  wrong.concepts[0].evidenceIds = ['ev_' + 'f'.repeat(24)];
  expect(() => validateAnswer(q, answers.concise, null, wrong)).toThrow();
  const attemptedOverride = { ...plan(answers.concise), total: 100 };
  expect(() => validateAnswer(q, answers.concise, null, attemptedOverride)).toThrow();
});

test('clarification stays within the original concept and the session cap', async () => {
  const q = (await prepare(catalogue(mern), mockProvider(), false)).questions[4];
  const result = { questionId: q.questionId, criterionId: q.criterionId, proposedLevel: null, concepts: q.concepts.map((concept) =>
    ({ id: concept.id, status: 'UNRESOLVED', quote: null, evidenceIds: [concept.evidenceIds[0]] })),
  explanation: 'Relevant evidence requires a direct neutral clarification.', clarificationTarget: 'request' };
  const assessment = validateAnswer(q, answers.partial, null, result);
  expect(followup(q, assessment, 0)).toMatchObject({ targetConceptId: 'request', publicId: q.questionId + '_c' });
  expect(followup(q, assessment, 3)).toBeNull();
  expect(() => validateAnswer(q, answers.partial, 'clarification', result)).toThrow();
});

test('new evidence policy distinguishes known weakness and missing scope', async () => {
  const noTests = { ...samples.clean };
  delete noTests['server/orders.test.js'];
  const scanned = await run(noTests);
  expect(absenceSupported(scanned.result, scanned.quality, 'PQ-05')).toBe(true);
  expect(absenceSupported(partial.result, partial.quality, 'PQ-05')).toBe(false);
  expect(absenceSupported(defect.result, defect.quality, 'PQ-03')).toBe(true);
  expect(readiness(scanned.result, scanned.quality)[4].status).toBe('INSUFFICIENT_EVIDENCE');
  expect(readiness(scanned.result, scanned.quality, 'codedna.assessment-evidence/2')[4])
    .toMatchObject({ status: 'ELIGIBLE_FOR_PROVISIONAL_RECOMMENDATION', maximumSupportedLevel: 2 });
});

test('human security scope requires connected endpoint and handler evidence', async () => {
  const job = await run(reviewable);
  const endpoint = job.result.featureFlows[0].endpoint;
  const route = job.result.relationships.find((item) => item.to === endpoint && item.type === 'composes_endpoint').from;
  const handler = job.result.relationships.find((item) => item.from === route && item.type === 'handled_by').to;
  const observed = job.quality.findings.filter((item) => ['SEC-02', 'SEC-03'].includes(item.ruleId)).map((item) => item.findingId);
  const publicEndpoint = defect.result.featureFlows[0].endpoint;
  const publicRoute = defect.result.relationships.find((item) => item.to === publicEndpoint && item.type === 'composes_endpoint').from;
  const publicHandler = defect.result.relationships.find((item) => item.from === publicRoute && item.type === 'handled_by').to;
  expect(validateAccessScope(defect, { policy: 'PUBLIC_ENDPOINT', endpointId: publicEndpoint }, [publicEndpoint, publicHandler], 2)).toBe(true);
  expect(validateAccessScope(job, { policy: 'PUBLIC_ENDPOINT', endpointId: endpoint }, [endpoint, handler], 2)).toBe(false);
  expect(validateAccessScope(job, { policy: 'RESTRICTED_ENDPOINT', endpointId: endpoint }, [endpoint, ...observed], 3)).toBe(true);
  expect(validateAccessScope(job, { policy: 'PUBLIC_ENDPOINT', endpointId: endpoint }, [endpoint, handler], 4)).toBe(false);
  expect(validateAccessScope(job, { policy: 'CONFIRMED_CONTROL_GAP', endpointId: endpoint }, [endpoint, handler], 2)).toBe(false);
  expect(validateAccessScope(job, { policy: 'RESTRICTED_ENDPOINT', endpointId: endpoint }, [endpoint, 'qf_' + '0'.repeat(24)], 3)).toBe(false);
});

test('separate consent and classification restrict external answer processing', () => {
  const env = { NODE_ENV: 'test', CODEDNA_VIVA_ALLOW_SYNTHETIC_ANSWERS: 'enabled' };
  const synthetic = { participantLabel: 'Synthetic participant',
    privacy: { mode: 'SYNTHETIC_TEST', evidenceClass: 'SYNTHETIC_TEST', participantAllowed: true } };
  expect(answerPermission(synthetic, env)).toBe(true);
  expect(answerPermission(synthetic, { ...env, NODE_ENV: 'production' })).toBe(false);
  expect(answerPermission({ ...synthetic, privacy: { ...synthetic.privacy, participantAllowed: false } }, env)).toBe(false);
  expect(answerPermission({ ...synthetic, participantLabel: 'Example human' }, env)).toBe(false);
  const output = minimizedAnswer('Roman Urdu theek. Use fixture@example.test or +92 300 1234567. https://example.test/private');
  expect(output).toContain('Roman Urdu');
  expect(output).not.toMatch(/fixture@|1234567|example\.test/);
});


test('aligns local fundamentals, practical reasoning and concise grading anchors', async () => {
  const plan = await prepare(catalogue(mern, {purpose:'Help customers order', users:'Shoppers'}), mockProvider(), false);
  const visible = [/problem.*application/, /show.*first/i, /browser/i, /server.*request/i, /server.*API/i,
    /see/i, /why/i, /database/i, /check first.*why/i, /fails.*change/i];
  function aligned(questions) { return questions.length === 10 && questions.every((q,i)=>visible[i].test(q.questionText)); }
  expect(aligned(plan.questions)).toBe(true);
  const hidden = plan.questions.map((q,i)=>i===9 ? {...q,questionText:'What is the project called?'} : q);
  expect(aligned(hidden)).toBe(false);
  expect(plan.questions[9].concepts.map(x=>x.id)).toEqual(['feedback']);
  expect(plan.version).toBe('codedna.viva-plan/6');
});


test('submitted semantic evaluation requires affirmative contradiction evidence for level zero',async()=>{
  const {assess}=require('../services/VivaV3/answers');
  const plan=await prepare(catalogue(mern),mockProvider(),false);
  const question=plan.questions[5], concept=question.concepts[0];
  const decision={questionId:question.questionId,criterionId:question.criterionId,clarificationTarget:null,
    explanation:'The response leaves the result uncertain.',
    concepts:[{id:concept.id,evidenceIds:[concept.evidenceIds[0]],status:'NOT_DEMONSTRATED',quote:null}],proposedLevel:0};
  const adapter={run:async ({validate})=>({value:validate(decision),mode:'fixture'})};
  await expect(assess(adapter,question,'I am unsure.',null,{postSubmission:true})).rejects.toMatchObject({validationReason:'INCONSISTENT_LEVEL'});
  decision.proposedLevel=null;
  await expect(assess(adapter,question,'I am unsure.',null,{postSubmission:true})).resolves.toMatchObject({status:'REVIEW_REQUIRED'});
  decision.concepts[0]={...decision.concepts[0],status:'CONTRADICTED',quote:'I am unsure'};
  decision.proposedLevel=0;
  await expect(assess(adapter,question,'I am unsure.',null,{postSubmission:true})).rejects.toMatchObject({validationReason:'INCONSISTENT_LEVEL'});
  decision.concepts[0]={...decision.concepts[0],quote:'nothing is sent'};
  decision.proposedLevel=0;
  await expect(assess(adapter,question,'nothing is sent',null,{postSubmission:true})).resolves.toMatchObject({proposedLevel:0});
});
