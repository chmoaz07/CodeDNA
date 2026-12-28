const {prioritize}=require('../services/Reports/selection');
const {resolve}=require('../services/Reports/versions');
const {validate}=require('../services/Reports/assessment');
const path=require('path');
const archived=require(path.resolve(__dirname,'../../../docs/phases/v3.0/phase-06/phase6_data/sample_outputs/mern-report.json'));
test('late confirmed issue appears before observed controls',()=>{
 const controls=Array.from({length:45},(_,i)=>({findingId:String(i),outcome:'OBSERVED_CONTROL',severity:'LOW'}));
 const high={findingId:'late',outcome:'ISSUE_DETECTED',severity:'HIGH'};
 expect(prioritize([...controls,high],new Set())[0]).toBe(high);
});
test('historical signed v1 content retains readable semantics',()=>expect(()=>validate(archived)).not.toThrow());
test('v2 requires retained competency evidence and consumes known scoring contract',()=>{
 expect(()=>validate({...archived,schema:'codedna.assessment-report/2'})).toThrow();
 expect(()=>resolve(archived.snapshot.policies.rubric,'future')).toThrow();
 const registration=resolve(archived.snapshot.policies.rubric);registration.score=()=>100;
 expect(resolve(archived.snapshot.policies.rubric).score).not.toBe(registration.score);
});
