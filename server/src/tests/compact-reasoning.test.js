const {retrieve}=require('../services/Reasoning/evidenceRetrieval');
const {providerInput}=require('../services/Reasoning/privacyPolicy');
const {validateOutput}=require('../services/Reasoning/tasks');
const {compactRequest}=require('../services/Reasoning/compact');
const {readiness,PARTIAL_POLICY}=require('../services/AssessmentRubric/evidence');
const {analyze}=require('../services/ProjectIntelligence/analyzer');
const {intakeLimits}=require('../services/ProjectIntelligence/policy');
const {reviewable,toZip}=require('./fixtures/phase4/viva');
let result, quality;
beforeAll(async()=>{
  ({quality,...result}=await analyze(toZip(reviewable),{type:'zip'},intakeLimits({}),()=>{},undefined,{quality:true}));
});
test('quality picks recover only the server-assigned evidence type and reject duplicates',()=>{
  const context=retrieve(result,quality,'quality',null,'SYNTHETIC_TEST');
  const request=compactRequest(context);
  const candidate=request.userData.candidates.find(item=>item.type==='OBSERVED_CONTROL');
  expect(candidate).toBeDefined();
  expect(validateOutput('quality',request.restore({picks:[candidate.n]}),context).observations[0].type).toBe('OBSERVED_CONTROL');
  expect(()=>request.restore({picks:[candidate.n,candidate.n]})).toThrow();
  expect(()=>request.restore({picks:[9999]})).toThrow();
  expect(Buffer.byteLength(JSON.stringify(request.userData))).toBeLessThan(Buffer.byteLength(JSON.stringify(providerInput(context))));
});
test('compact architecture answers retain direct evidence and the original high-anchor rules',()=>{
  const context=retrieve(result,quality,'criterion','PQ-01','SYNTHETIC_TEST');
  const rule=readiness(result,quality,PARTIAL_POLICY).find(item=>item.criterionId==='PQ-01');
  const request=compactRequest(context,rule.maximumSupportedLevel);
  const flow=request.userData.candidates.find(item=>item.status==='RESOLVED');
  const output={proposedLevel:3,reason:'EVIDENCE_SUPPORTS_LEVEL',support:[flow.n],limitations:[]};
  expect(validateOutput('criterion',request.restore(output),context,rule.status).proposedLevel).toBe(3);
  expect(()=>validateOutput('criterion',request.restore({...output,proposedLevel:4}),context,rule.status)).toThrow();
  expect(()=>validateOutput('criterion',request.restore({...output,limitations:[flow.n]}),context,rule.status)).toThrow();
});
