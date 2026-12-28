const {allowedObservations,schemaFor} = require('./tasks');
const {mapping} = require('../AssessmentRubric/policy');

const VERSION='codedna.compact-reasoning/1';
const invalid=()=>{throw Object.assign(Error('Unrecognized selection in the evidence brief.'),{validationReason:'COMPACT_SELECTION'});};
const exact=(value,fields)=>value && typeof value==='object' && !Array.isArray(value) &&
  Object.keys(value).length===fields.length && fields.every(key=>Object.hasOwn(value,key));
const object=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const list=(maximum,maxItems)=>({type:'array',items:{type:'integer',minimum:1,maximum},maxItems});

function compactRequest(context, ceiling) {
  const {task,criterionId,stack,entities,flows,rules,findings,omitted}=context;
  const base={task,stack,protocol:VERSION};
  const findingById=new Map(findings.map(row=>[row.id,row]));
  const entityById=new Map(entities.map(row=>[row.id,row]));
  const flowById=new Map(flows.map(row=>[row.id,row]));
  const endpointTags=new Map();
  const endpointTag=endpoint=>{
    if(!endpoint)return undefined;
    if(!endpointTags.has(endpoint))endpointTags.set(endpoint,'E'+(endpointTags.size+1));
    return endpointTags.get(endpoint);
  };
  const describe=id=>{
    const finding=findingById.get(id), entity=entityById.get(id), flow=flowById.get(id);
    if(finding)return {rule:finding.ruleId,outcome:finding.outcome,severity:finding.severity,strength:finding.strength,
      ...(finding.measurement?.value!=null?{measured:finding.measurement.value,threshold:finding.measurement.threshold}:{})};
    if(entity)return {kind:entity.kind,...entity.facts};
    if(flow)return {status:flow.status,...(flow.endpoint?{endpoint:endpointTag(flow.endpoint)}:{}),
      actions:flow.evidenceIds.map(id=>entityById.get(id)?.facts).filter(f=>f?.method||f?.databaseOperation).slice(0,4)};
    return {};
  };
  const decode=(items,entries)=>{
    if(!Array.isArray(items) || new Set(items).size!==items.length)invalid();
    return items.map(index=>{
      if(!Number.isSafeInteger(index)||index<1||index>entries.length)invalid();
      return entries[index-1];
    });
  };
  if(task!=='criterion'){
    const entries=Object.entries(allowedObservations(context)).flatMap(([type,ids])=>ids.slice(0,6).map(id=>({type,id})));
    return {
      userData:{...base,candidates:entries.map(({type,id},i)=>({n:i+1,type,...describe(id)}))},
      schema:object({picks:list(Math.max(1,entries.length),8)}),
      instruction:'Select up to eight useful distinct candidate numbers in picks. Include a CONNECTED_WORKFLOW if available. Copy numbers only. Each candidate already has its verified observation type.',
      restore:output=>{
        if(!exact(output,['picks'])||output.picks?.length>8)invalid();
        const groups=new Map();
        for(const {type,id} of decode(output.picks,entries)){
          if(!groups.has(type))groups.set(type,[]);
          groups.get(type).push(id);
        }
        return {observations:[...groups].map(([type,evidenceIds])=>({type,evidenceIds}))};
      }
    };
  }
  const entries=[...rules.map(row=>row.id),...flows.slice(0,4).map(row=>row.id),...findings.slice(0,8).map(row=>row.id)];
  const rulesById=new Map(rules.map(row=>[row.id,row]));
  const shapes=schemaFor(task).properties;
  const isDirect = (id) => {
    const rule = rulesById.get(id);
    if (rule) return mapping[id]?.usage === 'DIRECT_EVIDENCE' && ['PASS', 'OBSERVED_CONTROL', 'ISSUE_DETECTED'].includes(rule.outcome) &&
      rule.metrics.some(metric => metric.value != null);
    const finding = findingById.get(id);
    if (finding) return ['OBSERVED_CONTROL', 'ISSUE_DETECTED'].includes(finding.outcome) &&
      mapping[finding.ruleId]?.usage === 'DIRECT_EVIDENCE' && ['DIRECT', 'CORROBORATED'].includes(finding.strength);
    const flow = flowById.get(id);
    return Boolean(criterionId === 'PQ-01' && flow?.status === 'RESOLVED');
  };
  return {
    userData:{...base,criterionId,maximumSupportedLevel:ceiling,omittedSevere:omitted.severe,
      candidates:entries.map((id,i)=>{
        const rule=rulesById.get(id);
        return {n:i+1,directSupport:isDirect(id),...(rule?{rule:id,outcome:rule.outcome,usage:rule.usage,
          metrics:rule.metrics.filter(metric=>metric.value!=null).map(metric=>[metric.key,metric.value,metric.denominator])}:describe(id))};
      })},
    schema:object({proposedLevel:{anyOf:[{type:'integer',minimum:0,maximum:ceiling},{type:'null'}]},
      reason:shapes.reason,support:list(entries.length,6),limitations:list(entries.length,6)}),
    instruction:'Return an integer proposedLevel within maximumSupportedLevel or null. Whenever proposedLevel is an integer (0..maximumSupportedLevel), reason MUST be EVIDENCE_SUPPORTS_LEVEL; only use INSUFFICIENT_EVIDENCE, CONTRADICTORY_EVIDENCE, or HUMAN_REVIEW_REQUIRED when proposedLevel is null. For a numeric proposedLevel, support MUST include at least one DIRECT_EVIDENCE candidate marked directSupport:true (PARTIAL_EVIDENCE rules and UNRESOLVED findings have directSupport:false — put them in limitations, never alone in support!). Level 4 requires at least two support candidates and zero detected/high issues; choose level 3 when only one direct item or partial evidence limits full support. Keep support and limitations disjoint.',
    restore:output=>{
      if(!exact(output,['proposedLevel','reason','support','limitations'])||output.support?.length>6||output.limitations?.length>6)invalid();
      return {...output,criterionId,support:decode(output.support,entries),limitations:decode(output.limitations,entries)};
    }
  };
}
module.exports={VERSION,compactRequest};
