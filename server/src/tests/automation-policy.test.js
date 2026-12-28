const {intakeMode,classification,profile}=require('../services/Reasoning/automationPolicy');
const {proposedScore}=require('../services/AssessmentRubric/scoring');

const hash='a'.repeat(64);
const env={NODE_ENV:'development',CODEDNA_PROFILE:'defense',CODEDNA_FYP_EXTERNAL:'enabled',
  CODEDNA_VIVA_ALLOW_SYNTHETIC_ANSWERS:'enabled',CODEDNA_FYP_DEMO_SHA256:hash};
const source={type:'zip',requestHash:hash};
const result={sourceIdentity:{archiveHash:hash}};

test('requires explicit scoped intake authorization and does not infer it from availability or an API key',()=>{
  expect(intakeMode(undefined,{type:'github'},false,env)).toBe('UNKNOWN');
  expect(intakeMode('public',{type:'github'},true,env)).toBe('PUBLIC_AUTHORIZED');
  expect(()=>intakeMode('public',source,false,env)).toThrow('public GitHub');
  expect(()=>intakeMode('demo',source,true,env)).toThrow('fictional demo participant');
  expect(()=>intakeMode('demo',{...source,requestHash:'b'.repeat(64)},false,env)).toThrow('configured demonstration ZIP');
  expect(profile({...env,NODE_ENV:'production'})).toEqual({publicFacts:false,demo:false,demoMode:false});
  expect(profile({NODE_ENV:'development',GEMINI_API_KEY:'configured'})).toEqual({publicFacts:false,demo:false,demoMode:false});
});

test('verifies the analyzed bytes every time before dispatching synthetic project processing',()=>{
  expect(intakeMode('demo',source,false,env)).toBe('SYNTHETIC_TEST');
  const job={source,result,automation:{classification:'SYNTHETIC_TEST'}};
  expect(classification(job,env)).toBe('SYNTHETIC_TEST');
  expect(classification({...job,result:{sourceIdentity:{archiveHash:'b'.repeat(64)}}},env)).toBeNull();
  expect(classification(job,{...env,CODEDNA_FYP_EXTERNAL:'disabled'})).toBeNull();
});

test('accepts a bounded set of named synthetic archives by exact digest',()=>{
  const booking='b'.repeat(64);
  const multi={...env,CODEDNA_FYP_DEMO_SHA256:hash+', '+booking};
  const second={type:'zip',requestHash:booking};
  expect(intakeMode('demo',second,false,multi)).toBe('SYNTHETIC_TEST');
  expect(classification({source:second,automation:{classification:'SYNTHETIC_TEST'},
    result:{sourceIdentity:{archiveHash:booking}}},multi)).toBe('SYNTHETIC_TEST');
  expect(profile({...multi,CODEDNA_FYP_DEMO_SHA256:[hash,booking,'c'.repeat(64),'d'.repeat(64)].join(',')}).demo).toBe(false);
});

test('counts supported recommendations using existing weights and leaves a missing criterion pending',()=>{
  const quality=['01','02','03','04','05'].map(index=>({criterionId:'PQ-'+index,proposedLevel:index==='04'?null:3}));
  const viva=['01','02','03','04','05'].map(index=>({criterionId:'DU-'+index,proposedLevel:4}));
  expect(proposedScore(quality,viva)).toMatchObject({projectQuality:{assessedMarks:30,assessedMaximum:40,subtotal:null},
    developerUnderstanding:{subtotal:50},total:null});
  quality[3].approvedLevel=2;
  expect(proposedScore(quality,viva).total).toBe(85);
});
