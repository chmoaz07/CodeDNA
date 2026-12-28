const contracts=Object.freeze({
  rubric:['codedna.assessment-rubric/3.0.0'],viva:['codedna.viva/1'],
  plan:['codedna.viva/1','codedna.viva-plan/2','codedna.viva-plan/3','codedna.viva-plan/4','codedna.viva-plan/5','codedna.viva-plan/6','codedna.viva-plan-dynamic/1'],answer:['codedna.answer-assessment/2','codedna.answer-assessment/3','codedna.answer-assessment/4','codedna.answer-assessment/5','codedna.answer-assessment/6','codedna.answer-assessment/7'],
  evidence:['codedna.assessment-evidence/1','codedna.assessment-evidence/2','codedna.assessment-evidence/3'],
  scoring:['codedna.half-unit/1'],report:['codedna.assessment-report/1','codedna.assessment-report/2','codedna.assessment-report/3','codedna.assessment-report/4','codedna.assessment-report/5','codedna.assessment-report/6']
});
function supports(kind,version){return contracts[kind]?.includes(version)===true;}
const policies=require('../AssessmentRubric/policy');
const {score}=require('../AssessmentRubric/scoring');
const historical=Object.freeze({[policies.VERSION]:Object.freeze({rubric:policies.rubric,byId:policies.byId,mapping:policies.mapping,
  scoring:Object.freeze({'codedna.half-unit/1':score})})});
function resolve(rubricVersion,scoringVersion='codedna.half-unit/1'){
  const entry=historical[rubricVersion];
  if(!entry || !Object.hasOwn(entry.scoring,scoringVersion))throw Error('Unresolved historical scoring contract');
  return {...entry,score:entry.scoring[scoringVersion]};
}
module.exports={supports,contracts,resolve};

