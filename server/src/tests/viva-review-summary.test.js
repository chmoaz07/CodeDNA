const {summary}=require('../services/VivaV3/synthesis');
const {DOMAINS}=require('../services/VivaV3/policy');

test('a missing Q9 recommendation is separate from an approved evaluator decision',()=>{
  const questions=Array.from({length:10},(_,index)=>({
    questionId:'question_'+(index+1),criterionId:DOMAINS[Math.floor(index/2)],sequence:index+1,concepts:[]
  }));
  const answers=questions.map(({questionId},index)=>({
    kind:'CORE',coreIndex:index,questionId,disposition:'COMMITTED',
    assessment:index===8?{origin:'GEMINI',proposedLevel:null,status:'REVIEW_REQUIRED'}:
      {origin:'GEMINI',proposedLevel:3,status:'PROVISIONAL'}
  }));
  const provider={config:()=>({enabled:false})};
  const row={phase:'SUBMITTED',plan:{questions},answers};
  const domains=DOMAINS.map((criterionId,index)=>({
    criterionId,approvedLevel:index===4?null:3,latestReview:{action:'CONFIRM'}
  }));
  const submitted=summary(row,domains,provider,{}).competency.narrative;
  expect(submitted.overview).toBe('One viva domain needs an evaluator decision.');
  expect(submitted.details).toContain('No semantic recommendation for Q9. The corresponding domains still need evaluator decisions.');
  domains[4]={criterionId:DOMAINS[4],approvedLevel:2,latestReview:{action:'CORRECT'}};
  const approved=summary({...row,phase:'APPROVED'},domains,provider,{}).competency.narrative;
  expect(approved.overview).toBe('The evaluator approved all five viva domains.');
  expect(approved.details).toContain('No semantic recommendation for Q9. The evaluator approved the corresponding domain decisions.');
  expect(approved.details).toContain('Evaluator-set levels cover 1 domain.');
  expect(approved.details).toContain('Gemini returned numeric recommendations for 9 of 10 core questions.');
});
