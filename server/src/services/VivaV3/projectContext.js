const { assertSnapshot } = require('../AssessmentRubric/evidence');
const { requireViva, text, cleanLocal } = require('./policy');

// Public domain vocabulary, rather than arbitrary repository identifiers, can go to the planner.
const scopeWords = /^(account|appointment|article|attendance|author|booking|cart|category|comment|course|customer|employee|event|expense|hotel|image|invoice|item|member|membership|message|order|payment|patient|post|product|profile|project|registration|reservation|review|room|shipment|student|subscription|task|ticket|transaction|user)s?$/;
const technicalNoise = new Set(['app','api','auth','backend','card','client','component','container','controller','create','crud','dashboard','data','database','delete','detail','details','dialog','edit','error','express','fetch','form','frontend','get','handler','helper','home','http','index','info','input','json','key','layout','list','load','login','main','modal','model','mongo','mongodb','mongoose','new','output','page','panel','password','patch','post','private','public','put','react','angular','read','remove','request','response','rest','root','route','router','routes','sample','schema','screen','secret','server','service','signin','status','submit','success','table','test','token','update','util','utils','view','widget']);
const unsafeDomainWord = /^(?:eval|execute|ignore|prompt|system|instruction|secret|credential|token|password|redis|postgres|mysql|stripe|paypal|oauth|jwt|docker|kubernetes|firebase|webhook)$/;
const operations = {
  find: 'read', findOne: 'read', findById: 'read', aggregate: 'read', countDocuments: 'read',
  create: 'create', insertOne: 'create', insertMany: 'create', updateOne: 'update', updateMany: 'update',
  findOneAndUpdate: 'update', findByIdAndUpdate: 'update', replaceOne: 'update',
  deleteOne: 'remove', deleteMany: 'remove', findOneAndDelete: 'remove', findByIdAndDelete: 'remove',
};
const verbs = { read: 'look up', create: 'save', update: 'update', remove: 'remove', unspecified: 'process' };
const methodActions = {GET:'read', POST:'create', PUT:'update', PATCH:'update', DELETE:'remove'};
const plural = word => word.endsWith('y') && !/[aeiou]y$/.test(word) ? word.slice(0, -1) + 'ies' : /(s|x|z|ch|sh)$/.test(word) ? word + (word === 'quiz' ? 'zes' : 'es') : word + 's';
const singularize = word => word.endsWith('ies') && word.length > 4 ? word.slice(0, -3) + 'y' : word.endsWith('zes') && word.length > 4 ? word.slice(0, -3) : word.endsWith('s') && word.length > 3 && !/(ss|us|is)$/.test(word) ? word.slice(0, -1) : word;
const words = value => String(value || '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z]+/);
const topic = value => words(value).map(word => word.endsWith('ies') ? word.slice(0,-3) + 'y' : word)
  .filter(word => scopeWords.test(word)).map(word => word.match(scopeWords)[1]).at(-1);
const dynamicDomainTopic = value => words(value)
  .filter(w => /^[a-z]{3,22}$/.test(w) && !technicalNoise.has(w) && !unsafeDomainWord.test(w))
  .map(singularize)
  .filter(w => w.length >= 3 && !technicalNoise.has(w) && !unsafeDomainWord.test(w))
  .at(-1);

function standardReady(result, quality) {
  return result?.compatibility?.status === 'SUPPORTED' && result.coverage.parsed === result.coverage.parseEligible &&
    ['READY', 'PARTIAL'].includes(quality?.analysisStatus);
}

const ENTITY_MODEL_KINDS = new Set(['mongoose_model', 'mongo_collection']);
const OBSERVED_VIVA_KINDS = new Set(['ui_component', 'http_request', 'express_endpoint', 'route_handler', 'mongo_operation', 'mongoose_model', 'mongo_collection']);

function limitedReady(result, quality) {
  if (standardReady(result, quality)) return false;
  if (!result || result.compatibility?.status === 'UNSUPPORTED') return false;
  if (!['READY', 'PARTIAL'].includes(quality?.analysisStatus)) return false;
  return (result.entities || []).some((entity) => OBSERVED_VIVA_KINDS.has(entity.kind));
}

function modelForOperation(operation, linked, relationships = []) {
  if (operation) {
    const targetIds = new Set(relationships.filter((edge) => edge.from === operation.id && edge.type === 'targets_data').map((edge) => edge.to));
    const targeted = linked.find((entity) => ENTITY_MODEL_KINDS.has(entity.kind) && targetIds.has(entity.id));
    if (targeted) return targeted;
  }
  return linked.find((entity) => entity.kind === 'mongoose_model') || linked.find((entity) => ENTITY_MODEL_KINDS.has(entity.kind));
}

function catalogue(job, confirmation = {}) {
  const { result, quality } = job;
  try { assertSnapshot(result, quality); }
  catch { requireViva(false, 422, 'REANALYSIS_REQUIRED', 'Submit the source again to prepare a viva from current evidence.'); }
  requireViva(standardReady(result, quality), 422, 'INSUFFICIENT_EVIDENCE', 'A complete supported source snapshot is needed for a standard viva.');

  const entities = new Map(result.entities.map(entity => [entity.id, entity]));
  const flows = result.featureFlows.filter(flow => flow.status === 'RESOLVED');
  const overrides = new Map((confirmation.labels || []).map(entry => [entry.flowId, entry.label]));
  requireViva([...overrides.keys()].every(id => flows.some(flow => flow.id === id)), 400,
    'UNKNOWN_FEATURE', 'Confirm labels only for resolved source workflows.');
  const frontendKind = result.compatibility.stack === 'MEAN' ? 'Angular' : 'React';
  const features = [];
  for (const flow of flows) {
    const linked = flow.evidenceIds.map(id => entities.get(id)).filter(Boolean);
    const frontend = entities.get(flow.frontend) || linked.find(entity => entity.kind === 'ui_component');
    const request = linked.find(entity => entity.kind === 'http_request');
    const handler = linked.find(entity => entity.kind === 'route_handler');
    const candidates = (flow.databaseOperations || []).map(id => entities.get(id)).filter(Boolean);
    const expected = methodActions[request?.facts.method];
    const operation = candidates.find(entity => expected && operations[entity.symbol] === expected) ||
      candidates.find(entity => Object.hasOwn(operations,entity.symbol)) || linked.find(entity => entity.kind === 'mongo_operation');
    if (!frontend || !request || !handler || !operation) continue;
    const model = modelForOperation(operation, linked, result.relationships);
    const routePath = request?.facts?.path || flow.name || '';
    const signIn = /^(login|signin)(screen|page|component|form)?$/i.test(frontend.symbol) || /(?:^|\/)(?:login|signin)$/i.test(routePath);
    const subject = signIn ? 'sign-in'
      : topic(model?.symbol) || topic(frontend.symbol) || topic(routePath)
      || dynamicDomainTopic(model?.symbol) || dynamicDomainTopic(frontend.symbol) || dynamicDomainTopic(routePath);
    const operationName = Object.hasOwn(operations, operation.symbol) ? operation.symbol : null;
    const action = operations[operationName] || 'unspecified';
    const noun = subject && !signIn ? plural(subject) : 'the relevant information';
    const label = overrides.get(flow.id) || (signIn ? 'Sign-in' : subject ? noun : 'Source-linked workflow');
    const title = signIn ? 'signing in' : subject ? (action === 'read' ? 'looking up ' : {create:'saving ',update:'updating ',remove:'removing ',unspecified:'handling '}[action]) + noun
      : 'the source-linked workflow';
    const response = linked.find(entity => entity.kind === 'http_response');
    const jsonResponse = linked.find(entity=>entity.kind==='http_response' && entity.symbol==='json');
    const middlewareCount = linked.filter(entity => entity.kind === 'express_middleware').length;
    const serviceCount = linked.filter(entity => entity.kind === 'backend_service').length;
    const validation = quality.findings.find(finding => finding.ruleId === 'REL-04' &&
      finding.outcome === 'OBSERVED_CONTROL' && finding.intelligenceEvidenceIds.includes(handler.id));
    features.push({id: flow.id, label, title, subject, noun, action, method: request.facts.method,
      status: overrides.has(flow.id) ? 'EVALUATOR_CONFIRMED' : 'RESOLVED_STATIC_WORKFLOW', evidenceIds: flow.evidenceIds,
      facts: {frontend: frontend.id, request: request.id, backend: handler.id, operation: operation.id,
        frontendKind, operationName, middlewareCount, serviceCount, ...(response && {response:response.id}), ...(jsonResponse && {jsonResponse:jsonResponse.id}),
        ...(model && {model:model.id}),
        operationDescription: signIn && action === 'read' ? 'look up an account' : verbs[action] + ' ' + noun},
      ...(validation && {validation:[handler.id,request.id]})});
  }
  requireViva(features.length, 422, 'INSUFFICIENT_EVIDENCE', 'A connected browser, API and database workflow is needed to prepare the viva.');
  features.sort((a,b) => Number(overrides.has(b.id)) - Number(overrides.has(a.id)) ||
    Number(Boolean(b.subject)) - Number(Boolean(a.subject)) || Number(a.subject === 'sign-in') - Number(b.subject === 'sign-in') ||
    a.id.localeCompare(b.id));
  const groups = [];
  const byTopic = new Map();
  for (const feature of features) {
    const group = feature.subject || 'workflow';
    if (!byTopic.has(group)) {
      const record = {subject:group, label:feature.label, workflows:[]};
      groups.push(record);
      byTopic.set(group,record);
    }
    const workflows = byTopic.get(group).workflows;
    if (!workflows.some(prior => prior.action === feature.action) && workflows.length < 3) workflows.push(feature);
  }
  const selected = groups.slice(0,8).flatMap(group => group.workflows);
  return {
    snapshotId: result.snapshotId, stack: result.compatibility.stack, frontendKind,
    purpose: text(confirmation.purpose, 220) ? cleanLocal(confirmation.purpose) : null,
    users: text(confirmation.users, 120) ? cleanLocal(confirmation.users) : null,
    features: selected, groups: groups.slice(0,8).map(({subject,label,workflows}) => ({
      subject,label,workflowIds:workflows.map(flow => flow.id)
    })),
    documentationAvailable: result.entities.some(entity => entity.kind === 'project_documentation'),
    controls: [...new Set(quality.findings.filter(finding => finding.outcome === 'OBSERVED_CONTROL').map(finding => finding.ruleId))].slice(0,12),
    concerns: [...new Set(quality.findings.filter(finding => finding.outcome === 'POTENTIAL_ISSUE').map(finding => finding.ruleId))].slice(0,12),
    unresolved: result.featureFlows.length - flows.length,
  };
}

function limitedCatalogue(job, confirmation = {}) {
  const { result, quality } = job;
  try { assertSnapshot(result, quality); }
  catch { requireViva(false, 422, 'REANALYSIS_REQUIRED', 'Submit the source again to prepare a viva from current evidence.'); }
  requireViva(limitedReady(result, quality), 422, 'INSUFFICIENT_EVIDENCE', 'Partial static source evidence is required for an evidence-limited viva.');

  const frontendKind = result.compatibility?.stack === 'MEAN' ? 'Angular' : result.compatibility?.stack === 'MERN' ? 'React' :
    (result.topology?.packages?.some((p) => (p.frameworks || []).includes('Angular')) ? 'Angular' : 'React');
  const byKind = (kind) => (result.entities || []).filter((e) => e.kind === kind && e.status !== 'not_applicable');
  const ui = byKind('ui_component');
  const reqs = byKind('http_request').filter((e) => e.facts?.origin !== 'external');
  const eps = byKind('express_endpoint');
  const handlers = byKind('route_handler');
  const dbOps = byKind('mongo_operation');
  const models = [...byKind('mongoose_model'), ...byKind('mongo_collection')];
  const anyEvidence = [...ui, ...eps, ...reqs, ...handlers, ...dbOps, ...models];
  requireViva(anyEvidence.length > 0, 422, 'INSUFFICIENT_EVIDENCE', 'At least one observed UI, route, handler, or data component is needed.');

  const primary = anyEvidence[0];
  const ep = eps[0] || reqs[0] || handlers[0] || primary;
  const db = dbOps[0] || models[0] || primary;
  const uiNode = ui[0] || reqs[0] || primary;
  const subject = topic(models[0]?.symbol) || topic(eps[0]?.facts?.path || reqs[0]?.facts?.path) ||
    topic(uiNode?.symbol) || dynamicDomainTopic(models[0]?.symbol || uiNode?.symbol) || null;
  const noun = subject ? plural(subject) : 'the observed modules';
  const syntheticFeature = {
    id: 'obs_' + String(primary.id).slice(3),
    label: subject ? noun : 'observed modules',
    title: subject ? 'working with ' + noun : 'the observed application modules',
    subject,
    noun,
    action: 'unspecified',
    method: ep?.facts?.method || 'GET',
    status: 'EVIDENCE_LIMITED_STATIC',
    evidenceIds: [...new Set([uiNode.id, ep.id, db.id, ...(handlers[0] ? [handlers[0].id] : []), ...(models[0] ? [models[0].id] : [])])],
    facts: {
      frontend: uiNode.id,
      request: reqs[0]?.id || ep.id,
      backend: (handlers[0] || eps[0] || primary).id,
      operation: db.id,
      frontendKind: (ui[0]?.facts?.framework || frontendKind),
      operationName: dbOps[0]?.symbol || null,
      model: models[0]?.id || null,
      operationDescription: models[0] ? 'interact with ' + recordSubjectSafe(models[0].symbol) : 'handle observed server state'
    }
  };
  return {
    mode: 'EVIDENCE_LIMITED',
    snapshotId: result.snapshotId,
    stack: result.compatibility?.stack || null,
    frontendKind: syntheticFeature.facts.frontendKind,
    purpose: text(confirmation.purpose, 220) ? cleanLocal(confirmation.purpose) : null,
    users: text(confirmation.users, 120) ? cleanLocal(confirmation.users) : null,
    features: [syntheticFeature],
    groups: [{ subject: subject || 'workflow', label: syntheticFeature.label, workflowIds: [syntheticFeature.id] }],
    observedCounts: { ui: ui.length, requests: reqs.length, endpoints: eps.length, handlers: handlers.length, dbOps: dbOps.length, models: models.length },
    documentationAvailable: result.entities.some((entity) => entity.kind === 'project_documentation'),
    controls: [...new Set((quality?.findings || []).filter((f) => f.outcome === 'OBSERVED_CONTROL').map((f) => f.ruleId))].slice(0, 12),
    concerns: [...new Set((quality?.findings || []).filter((f) => f.outcome === 'POTENTIAL_ISSUE').map((f) => f.ruleId))].slice(0, 12),
    unresolved: (result.featureFlows || []).filter((f) => f.status !== 'RESOLVED').length,
    limitations: [
      'Partial static evidence only: end-to-end UI-API-database links are incomplete.',
      'Evidence-limited review is non-standardized and cannot issue a 50:50 graded assessment report.'
    ]
  };
}
function recordSubjectSafe(name) {
  const w = dynamicDomainTopic(name) || 'data';
  return plural(w) + ' records';
}

module.exports = { catalogue, standardReady, limitedReady, limitedCatalogue, modelForOperation };
