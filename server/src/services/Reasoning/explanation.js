const { impacts } = require('../ProjectQuality/review');
const { RULES } = require('../ProjectQuality/registry');
const { redactModelInput } = require('../../utils/modelPrivacy');

const SCHEMA = 'codedna.explanation/1';
const LIMIT = 8;
const clean = (value, max = 140) => redactModelInput(String(value ?? '')).replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, ' ').slice(0, max);
const flowOrder = ['RESOLVED', 'PARTIALLY_RESOLVED', 'UNRESOLVED'];
const priority = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFORMATIONAL'];
const kinds = {
  ui_component: 'Interface component', frontend_handler: 'Interface logic', http_request: 'Client request',
  express_endpoint: 'API endpoint', route_handler: 'Request handler', mongo_operation: 'Database operation', mongoose_model: 'Data model', mongo_collection: 'Collection'
};
const actions = {
  GET: 'request', POST: 'submit data to', PUT: 'replace data at', PATCH: 'update data at', DELETE: 'send a deletion request to'
};
const HTTP_METHODS_RE = /^(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/i;
const generic = /^(api|app|v\d+|new|create|edit|update|delete|all|list|search|me|by|index)$/i;
const identifier = (value) => /^[a-z][a-z0-9 _-]{1,43}$/i.test(value || '');
const humanize = (value) => value.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' ').toLowerCase();
const dataActions = [
  [/^(create|insert|save)/, 'save'],
  [/^(update|replace|find\w*Update|find\w*Replace)/, 'update'],
  [/^(delete|remove|find\w*Delete|find\w*Remove)/, 'remove'],
  [/^(find|count|distinct|aggregate|estimatedDocumentCount)/, 'retrieve']
];
function recordSubject(resource) {
  const words = humanize(resource).trim().split(/ +/);
  const last = words.at(-1);
  if (/^records?$/.test(last)) {
    words[words.length - 1] = 'records';
    return words.join(' ');
  }
  // Preserve recognizable source names and normalize only common plural endings.
  if (!/^(news|series|species)$/.test(last)) {
    words[words.length - 1] = last.replace(/([^aeiou])ies$|(ss|sh|ch|x|zz|status)es$|([^sui])s$/, (_word, ies, es, regular) =>
      ies ? ies + 'y' : es || regular);
  }
  return words.join(' ') + ' records';
}
const METHOD_ACTION_PREFIX = { GET: /^(?:find|count|distinct|aggregate|estimatedDocumentCount)/, POST: /^(?:create|insert|save)/, PUT: /^(?:update|replace|find\w*Update|find\w*Replace)/, PATCH: /^(?:update|replace|find\w*Update|find\w*Replace)/, DELETE: /^(?:delete|remove|find\w*Delete|find\w*Remove)/ };
const ROUTE_ACTION_SUFFIXES = new Set(['deliver', 'pay', 'paid', 'approve', 'cancel', 'verify', 'auth', 'login', 'logout', 'register', 'reviews', 'review', 'status', 'complete', 'archive', 'publish', 'reset', 'password', 'upload', 'profile']);
const METHOD_FALLBACK_VERBS = { GET: 'view', POST: 'create', PUT: 'update', PATCH: 'update', DELETE: 'remove' };
function routeActionDescriptor(route, method) {
  const segments = (route || '').split('/').filter((part) => part && !part.startsWith(':'));
  const last = segments.at(-1)?.toLowerCase() || '';
  if (last && ROUTE_ACTION_SUFFIXES.has(last)) {
    if (last === 'deliver') return 'mark as delivered';
    if (last === 'pay' || last === 'paid') return 'record payment for';
    if (last === 'auth' || last === 'login') return 'sign in';
    if (last === 'logout') return 'sign out';
    if (last === 'register') return 'register an account';
    if (last === 'user' && method === 'GET') return 'view current user profile';
    if (last === 'reviews' || last === 'review') return method === 'POST' ? 'submit a review for' : 'view reviews for';
    if (last === 'status') return 'update status for';
    return (METHOD_FALLBACK_VERBS[method] || 'work with') + ' ' + last;
  }
  return null;
}
function friendlyRecordLabel(raw) {
  if (!raw) return raw;
  const s = String(raw).trim();
  const mapped = s
    .replace(/^Create register user records$/i, 'Register an account')
    .replace(/^Retrieve user records$/i, 'View current user profile')
    .replace(/^Retrieve (order) records$/i, 'View $1 history')
    .replace(/^Retrieve (.+?) records$/i, (_m, r) => 'View ' + r + (/(?:s|sh|ch|x|z)$/i.test(r) ? 'es' : 's'))
    .replace(/^Save (.+?) records$/i, 'Add $1')
    .replace(/^Remove (.+?) records$/i, 'Delete $1')
    .replace(/^Update (.+?) records$/i, 'Update $1');
  return mapped === s ? s : mapped;
}
function workflowActivity(operations, links, entities, route, method) {
  const candidates = (route || '').split('/').filter((part) => identifier(part) && !generic.test(part));
  const preferredPattern = METHOD_ACTION_PREFIX[method];
  const sortedOps = [...operations].sort((aId, bId) => {
    const aSym = entities.get(aId)?.symbol || '';
    const bSym = entities.get(bId)?.symbol || '';
    const aMatch = preferredPattern?.test(aSym) ? 0 : 1;
    const bMatch = preferredPattern?.test(bSym) ? 0 : 1;
    return aMatch - bMatch;
  });
  const suffixDesc = routeActionDescriptor(route, method);
  const resourceFromOps = (() => {
    for (const id of sortedOps) {
      const model = (links.get(id) || []).find((edge) => edge.type === 'targets_data');
      const resource = entities.get(model?.to)?.symbol;
      if (identifier(resource)) return recordSubject(resource);
    }
    return null;
  })();
  if (suffixDesc) {
    if (['sign in', 'sign out', 'register an account', 'view current user profile'].includes(suffixDesc)) return suffixDesc;
    return resourceFromOps ? `${suffixDesc} ${resourceFromOps}` : suffixDesc;
  }
  const routeResource = candidates.length ? singularizeRouteNoun(candidates.at(-1)) : null;
  for (const id of sortedOps) {
    const operation = entities.get(id);
    const model = (links.get(id) || []).find((edge) => edge.type === 'targets_data');
    const resource = entities.get(model?.to)?.symbol;
    const rawAction = dataActions.find(([match]) => match.test(operation?.symbol))?.[1];
    // For POST/PUT/PATCH/DELETE where the only matched DB op is a "find/retrieve" targeting
    // a DIFFERENT model than a real model matching the route's primary resource (e.g.,
    // POST /api/orders reading Product prices in a repo that has an Order model), name the
    // workflow after the route's primary resource rather than the intermediate lookup.
    if (routeResource && resource && rawAction === 'retrieve' && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
      const modelNorm = humanize(resource).replace(/\s+/g, '');
      const routeNorm = routeResource.replace(/\s+/g, '');
      const routeModelExists = [...entities.values()].some((e) =>
        ['mongoose_model', 'mongo_collection'].includes(e.kind) &&
        humanize(e.symbol || '').replace(/\s+/g, '').includes(routeNorm)
      );
      if (routeModelExists && !modelNorm.includes(routeNorm) && !routeNorm.includes(modelNorm)) {
        const verb = { POST: 'save', PUT: 'update', PATCH: 'update', DELETE: 'remove' }[method];
        return `${verb} ${routeResource} records`;
      }
    }
    // Never mislabel DELETE/PUT/PATCH routes as "retrieve" simply because the handler calls findById first;
    // keep POST find operations intact when targeting the route's own resource (e.g., search/query endpoints).
    const action = (method === 'DELETE' && rawAction === 'retrieve') ? 'remove'
      : ((method === 'PUT' || method === 'PATCH') && rawAction === 'retrieve') ? 'update'
        : rawAction;
    if (identifier(resource) && action) return action + ' ' + recordSubject(resource);
  }
  return candidates.length ? (METHOD_FALLBACK_VERBS[method] || 'work with') + ' ' + humanize(candidates.at(-1)) : null;
}
function singularizeRouteNoun(raw) {
  const words = humanize(raw).trim().split(/ +/).filter(Boolean);
  if (!words.length) return null;
  const last = words.at(-1);
  if (!/^(news|series|species)$/.test(last)) {
    words[words.length - 1] = last.replace(/([^aeiou])ies$|(ss|sh|ch|x|zz|status)es$|([^sui])s$/, (_w, ies, es, reg) => ies ? ies + 'y' : es || reg);
  }
  return words.join(' ');
}

function disambiguateFeatureLabels(features) {
  const baseLabelOf = (f) => {
    if (f.plainTitle) return String(f.plainTitle).trim();
    const raw = f.activity ? f.activity.charAt(0).toUpperCase() + f.activity.slice(1) : f.title;
    if (/^(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/i.test(String(raw || '').trim())) {
      return 'Unresolved client request';
    }
    return friendlyRecordLabel(String(raw || '').trim());
  };
  const counts = new Map();
  for (const f of features) {
    const key = baseLabelOf(f).toLowerCase();
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const used = new Map();
  return features.map((f) => {
    const base = baseLabelOf(f);
    if ((counts.get(base.toLowerCase()) || 0) <= 1) {
      return { ...f, displayTitle: base };
    }
    const [method, route = ''] = String(f.title || '').split(' ');
    const suffix = routeActionDescriptor(route, method);
    const hasParam = /:dynamic|:[a-z]/i.test(route);
    const qualifier = suffix && !base.toLowerCase().includes(suffix)
      ? suffix
      : hasParam
        ? (method === 'GET' ? 'single item' : method === 'DELETE' ? 'delete by ID' : method === 'PUT' || method === 'PATCH' ? 'update by ID' : `${method.toLowerCase()} by ID`)
        : method && ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)
          ? ({ GET: 'list/view', POST: 'create/submit', PUT: 'update', PATCH: 'update', DELETE: 'delete' })[method]
          : null;
    let candidate = qualifier ? `${base} (${qualifier})` : base;
    const seen = used.get(candidate.toLowerCase()) || 0;
    used.set(candidate.toLowerCase(), seen + 1);
    if (seen > 0) {
      const uiStep = (f.steps || []).find((s) => s.label === 'Interface component')?.name;
      candidate = uiStep ? `${base} (${qualifier ? qualifier + ', ' : ''}${uiStep})` : `${candidate} #${seen + 1}`;
    }
    return { ...f, displayTitle: candidate };
  });
}
function originFromProcessing(processing) {
  const actual = processing?.actualProvider || processing?.provider || null;
  if (actual === 'google-gemini') return 'GEMINI_VALIDATED';
  if (actual === 'groq') return 'GROQ_VALIDATED';
  if (actual === 'local-llm') return 'LOCAL_MODEL_VALIDATED';
  // Read-only historical provenance labels for existing stored records (CLI execution remains retired).
  if (actual === 'helium' || actual === 'helium-evaluator') return 'ANTIGRAVITY_HELIUM_VALIDATED';
  if (actual === 'antigravity-cli') return 'ANTIGRAVITY_CLI_VALIDATED';
  return null;
}

function explain(job, projectArtifact, options = {}) {
  const { understanding = null, understandingProcessing = null, understandingProvenance = null, projectProcessing = null, projectProvenance = null, providerStatus = null, automation = null } = options || {};
  const ai = understanding?.schema === 'codedna.project-understanding/1' && understanding?.result ? understanding.result : null;
  const aiOrigin = ai ? (understanding.origin || originFromProcessing(understandingProcessing) || 'AI_VALIDATED_UNSPECIFIED') : null;
  const { result, quality } = job;
  const { snapshotId, topology, compatibility, coverage } = result;
  const qualityBound = quality?.snapshotId === snapshotId ? quality : null;
  const entities = new Map(result.entities.filter((item) => item.snapshotId === snapshotId).map((item) => [item.id, item]));
  const refs = (ids) => [...new Set(ids)].filter((id) => entities.has(id));
  const selected = new Set(projectArtifact?.result?.observations.flatMap((row) => row.evidenceIds) ?? []);
  const links = new Map();
  for (const edge of result.relationships) {
    if (!entities.has(edge.from) || !entities.has(edge.to)) continue;
    if (!links.has(edge.from)) links.set(edge.from, []);
    links.get(edge.from).push(edge);
  }
  const layers = compatibility.layers || {};
  const frameworks = new Set(topology.packages.flatMap((pack) => pack.frameworks));
  const aiTechMap = new Map();
  for (const t of ai?.technologyRoles || []) {
    const rawKey = String(t.name || '').trim().toLowerCase();
    if (!rawKey) continue;
    aiTechMap.set(rawKey, t);
    if (/\bmongo(?:db)?\b|\bmongoose\b/.test(rawKey)) aiTechMap.set('mongodb', t);
    if (/\bsocket\.?io\b/.test(rawKey)) aiTechMap.set('socket.io', t);
    if (/\bexpress\b/.test(rawKey)) aiTechMap.set('express', t);
    if (/\breact\b/.test(rawKey)) aiTechMap.set('react', t);
    if (/\bangular\b/.test(rawKey)) aiTechMap.set('angular', t);
  }
  const modelNames = [...entities.values()]
    .filter((item) => ['mongoose_model', 'mongo_collection'].includes(item.kind))
    .map((item) => clean(item.symbol, 36)).filter(Boolean);
  const uniqueModels = [...new Set(modelNames)].slice(0, 5);
  const middlewareNames = [...new Set(
    [...entities.values()].filter((item) => item.kind === 'express_middleware')
      .map((item) => clean(item.symbol, 32)).filter((s) => s && s !== 'module.exports')
  )].slice(0, 4);
  const uiNames = [...new Set(
    [...entities.values()].filter((item) => item.kind === 'ui_component')
      .map((item) => clean(item.symbol, 36)).filter(Boolean)
  )].slice(0, 4);
  const endpointCount = [...entities.values()].filter((item) => item.kind === 'express_endpoint').length;

  const defaultReactRole = uiNames.length
    ? `Renders browser UI components (${uiNames.join(', ')}) and dispatches client HTTP requests.`
    : 'Renders the browser interface and handles user interactions.';
  const defaultAngularRole = uiNames.length
    ? `Connects Angular templates and components (${uiNames.join(', ')}) to backend HTTP services.`
    : 'Connects templates and components to browser services.';
  const defaultExpressRole = endpointCount
    ? `Routes ${endpointCount} discovered HTTP API endpoint${endpointCount === 1 ? '' : 's'}${middlewareNames.length ? ` through middleware (${middlewareNames.join(', ')})` : ''} to server handlers.`
    : 'Receives API requests and dispatches them to server handlers.';
  const defaultMongoRole = uniqueModels.length
    ? `Persists and queries application state across ${uniqueModels.join(', ')} records.`
    : 'Stores or retrieves the records used by the server.';

  const hasSocketIo = (topology.inventory || []).some((item) => item.name === 'socket.io' || item.name === 'socket.io-client');
  const technology = [
    ['React', defaultReactRole, 'frontend', ['React', 'Next']],
    ['Angular', defaultAngularRole, 'frontend', ['Angular']],
    ['Express', defaultExpressRole, 'backend'],
    ['MongoDB', defaultMongoRole, 'database'],
    ...(hasSocketIo ? [['Socket.IO', 'Enables bi-directional real-time WebSocket event streaming between browser clients and the Express server.', 'backend']] : [])
  ].filter(([name, , layer, names]) => (name === 'Socket.IO' ? (hasSocketIo && refs([...(layers.backend || []), ...(layers.frontend || [])]).length > 0) : refs(layers[layer] || []).length && (!names || names.some((n) => frameworks.has(n)))))
    .map(([name, defaultRole, layer]) => {
      const matched = aiTechMap.get(name.toLowerCase());
      const ids = name === 'Socket.IO'
        ? refs([...(layers.backend || []), ...(layers.frontend || [])]).slice(0, 4)
        : refs(layers[layer]).filter((id) => layer !== 'frontend' || entities.get(id).facts?.framework === name).slice(0, 4);
      return {
        name,
        role: matched ? clean(matched.role, 260) : defaultRole,
        layer,
        basis: matched ? aiOrigin : 'SOURCE_OBSERVED',
        aiTailored: Boolean(matched),
        evidenceIds: ids
      };
    }).filter((item) => item.evidenceIds.length);
  const aiFlowsMap = new Map((ai?.featureHighlights || []).map((f) => [f.flowId, f]));
  const isAuthRoute = (flow) => /\/(?:auth|login|logout|register|signin|signup)\b/i.test(String(flow?.name || ''));
  const flows = [...result.featureFlows].sort((a, b) =>
    flowOrder.indexOf(a.status) - flowOrder.indexOf(b.status) ||
    Number(isAuthRoute(a)) - Number(isAuthRoute(b)) ||
    Number(selected.has(b.id)) - Number(selected.has(a.id)));
  const features = disambiguateFeatureLabels(flows.slice(0, LIMIT).map((flow) => {
    const [method, route] = clean(flow.name).split(' ');
    const display = actions[method] && route?.startsWith('/') ? method + ' ' + route : (HTTP_METHODS_RE.test(clean(flow.name)) ? 'Unresolved client request' : clean(flow.name));
    const action = actions[method] && route?.startsWith('/') ? actions[method] + ' ' + route : null;
    const evidenceIds = refs(flow.evidenceIds);
    const steps = evidenceIds.map((id) => entities.get(id)).filter((item) => Object.hasOwn(kinds, item.kind))
      .map((item) => ({ id: item.id, label: kinds[item.kind], name: clean(item.symbol), basis: item.status, location: item.location }));
    const operationIds = refs(flow.databaseOperations || []);
    const operations = operationIds.map((id) => clean(entities.get(id).symbol));
    const activity = workflowActivity(operationIds, links, entities, route, method);
    const entry = entities.get(flow.frontend);
    const requestNode = evidenceIds.map((id) => entities.get(id)).find((item) => item?.kind === 'http_request');
    const isExternal = requestNode?.facts?.origin === 'external';
    const lead = entry ? 'The ' + clean(entry.symbol) + ' interface contains a path to' : 'Client source contains a path to';
    const aiHighlight = aiFlowsMap.get(flow.id);
    const defaultExplanation = isExternal
      ? (entry ? 'The ' + clean(entry.symbol) + ' interface initiates a request to an external host (' + clean(display, 80) + '). External host behavior is outside static backend scope.'
        : 'Client source invokes an external API host (' + clean(display, 80) + '). External host behavior is outside static backend scope.')
      : (action ? lead + ' ' + action + '.' : 'A client request appears in source, with part of its target unresolved.') +
      (entities.has(flow.endpoint) ? ' A matching Express endpoint was linked.' : '') +
      (operations.length ? ' Linked database calls include ' + [...new Set(operations)].join(', ') + '.' : '');
    return {
      id: flow.id,
      title: display,
      plainTitle: aiHighlight ? clean(aiHighlight.plainTitle, 100) : null,
      status: flow.status,
      basis: aiHighlight ? aiOrigin : isExternal ? 'EXTERNAL_SERVICE' : (flow.status === 'RESOLVED' ? 'SOURCE_INFERRED' : 'UNRESOLVED'),
      activity,
      linked: { interface: entities.has(flow.frontend), endpoint: entities.has(flow.endpoint), data: operationIds.length > 0 },
      explanation: aiHighlight ? clean(aiHighlight.explanation, 320) : defaultExplanation,
      evidenceIds,
      steps,
      relationships: evidenceIds.flatMap((id) => (links.get(id) || []).filter((edge) => evidenceIds.includes(edge.to))).slice(0, 32),
      limitations: aiHighlight?.limitations?.length ? aiHighlight.limitations : flow.limitations
    };
  }));
  const documented = [...entities.values()].filter(({ kind }) => kind === 'project_documentation').slice(0, 3)
    .map(({ id, location }) => ({ id, location, basis: 'DOCUMENTATION_PRESENT', explanation: 'A project document is present. Its statements may help the evaluator confirm the intended purpose.' }));
  const examples = features.filter((item) => item.status === 'RESOLVED').slice(0, 3);
  const observed = examples.length ? examples : features.slice(0, 2);
  const activities = [...new Set(observed.map((item) => item.activity).filter(Boolean))];
  const examplesText = new Intl.ListFormat('en').format(activities);
  const routes = observed.map((item) => item.title).join(', ');
  const fallbackSummary = examples.length
    ? (activities.length ? 'The linked source suggests that users can ' + examplesText + '. ' : '') +
      'The interface, server and database are connected in the source for ' + routes + '.'
    : observed.length
      ? (activities.length ? 'The client appears to let users ' + examplesText + '. ' : 'Client requests are visible in the source. ') +
        'CodeDNA traced only part of the workflow for ' + routes + '.'
      : 'The selected source does not establish a user workflow. Confirm the intended user task with a demonstration.';
  const summary = ai ? clean(ai.projectPurpose, 750).replace(/\blog in securely(?:\s+with\s+authentication\s+tokens)?\b/gi, 'log in with authentication tokens').replace(/\bsecurely log in\b/gi, 'log in') : fallbackSummary;
  const ruleRecords = (qualityBound?.ruleResults ?? []).filter((row) => Object.hasOwn(RULES, row.ruleId));
  const findingGroups = new Map();
  for (const finding of qualityBound?.findings ?? []) {
    const key = finding.ruleId + ':' + finding.outcome;
    if (!findingGroups.has(key)) findingGroups.set(key, []);
    findingGroups.get(key).push(finding);
  }
  const aiConcernByFinding = new Map((ai?.reviewConcerns || []).map((c) => [c.findingId, c]));
  const observations = [...findingGroups.values()].map((group) => {
    const [first] = group.sort((a, b) => priority.indexOf(a.severity) - priority.indexOf(b.severity));
    const rule = RULES[first.ruleId];
    const rawConcern = group.map((item) => aiConcernByFinding.get(item.findingId)).find(Boolean) || null;
    const aiConcern = rawConcern && rawConcern.ruleId === first.ruleId ? rawConcern : null;
    return {
      id: first.findingId, ruleId: first.ruleId, title: rule.name, outcome: first.outcome,
      evidenceStrength: first.evidenceStrength, severity: first.severity, count: group.length,
      matchedFindingId: aiConcern ? aiConcern.findingId : null,
      observed: first.description,
      impact: aiConcern ? clean(aiConcern.practicalImpact, 240) : impacts[first.ruleId],
      whyItMatters: aiConcern ? clean(aiConcern.whyItMatters, 240) : impacts[first.ruleId],
      whatToInspect: aiConcern ? clean(aiConcern.whatToInspect, 220) : (first.sourceReferences[0]?.path || 'Inspect linked source location'),
      action: aiConcern ? clean(aiConcern.recommendation, 240) : first.recommendation,
      limitation: aiConcern ? clean(aiConcern.scopeLimit, 180) : rule.limitations,
      aiOrigin: aiConcern ? aiOrigin : null,
      measurement: first.measurement ?? null,
      evidence: group.slice(0, 4).map((item) => ({ id: item.findingId, location: item.sourceReferences[0], measurement: item.measurement ?? null }))
    };
  });
  const strengths = observations.filter((item) => item.outcome === 'OBSERVED_CONTROL');
  const improvements = observations.filter((item) => ['ISSUE_DETECTED', 'POTENTIAL_ISSUE'].includes(item.outcome))
    .sort((a, b) => priority.indexOf(a.severity) - priority.indexOf(b.severity));
  const shown = [...improvements.slice(0, 5), ...strengths.slice(0, 5),
    ...observations.filter((item) => !improvements.includes(item) && !strengths.includes(item)).slice(0, 4)];
  const gap = observed[0];
  const unresolvedAction = gap?.linked.endpoint && !gap.linked.data
    ? 'Ask the developer to trace ' + gap.title + ' from the linked Express handler through its middleware or service to the database call.'
    : gap?.linked.endpoint && gap.linked.data
      ? 'Ask the developer to show which screen or user action starts ' + gap.title + '. The API and data call already have source links.'
      : gap
        ? 'Ask the developer to show how the client builds ' + gap.title + ' and which mounted server route receives it.'
        : 'Ask the developer to demonstrate one user task and point out its interface, API and data sources.';
  const nextActions = ai?.nextActions?.length
    ? ai.nextActions
    : [
      ...(examples.length ? [{ text: 'Ask the developer to demonstrate ' + examples[0].title + ' and explain what changes when the request fails.', evidenceIds: examples[0].evidenceIds }]
        : [{ text: unresolvedAction, evidenceIds: gap?.evidenceIds ?? [] }]),
      ...improvements.slice(0, 2).map((item) => ({ text: item.action, evidenceIds: [item.id] }))
    ];
  return {
    schema: SCHEMA, snapshotId, analyzerVersion: result.analyzerVersion, runtimeVerified: false,
    origin: ai ? aiOrigin : 'DETERMINISTIC_SOURCE',
    prioritization: projectArtifact ? projectArtifact.origin : (ai ? aiOrigin : null),
    providerInfo: (providerStatus || understandingProcessing || projectProcessing) ? (() => {
      const classification = automation?.classification || 'UNKNOWN';
      const issueReason = automation?.issues?.understanding || automation?.issues?.project || null;
      const freePublicAllowed = ['PUBLIC_AUTHORIZED', 'SYNTHETIC_TEST'].includes(classification) &&
        providerStatus?.reason === 'FREE_TIER_SYNTHETIC_OR_PUBLIC_ONLY';
      const effectiveReason = issueReason || (freePublicAllowed
        ? (automation?.reason || (!providerStatus?.enabled ? providerStatus?.reason : null))
        : (providerStatus?.reason || automation?.reason || null));
      const proc = understandingProcessing || projectProcessing || null;
      const activeProvenance = understandingProvenance || projectProvenance || null;
      return {
        state: providerStatus?.state || 'UNKNOWN',
        provider: providerStatus?.provider || null,
        activeProvider: providerStatus?.provider || null,
        model: providerStatus?.model || null,
        tier: providerStatus?.tier || null,
        classification,
        automationState: automation?.state || null,
        automationReason: automation?.reason || null,
        consentRevoked: Boolean(automation?.consentRevoked),
        ordinaryPermitted: Boolean(providerStatus?.ordinaryPermitted),
        requestedProvider: proc?.requestedProvider || null,
        actualProvider: proc?.actualProvider || proc?.provider || null,
        fallbackFrom: proc?.fallbackFrom || null,
        cachedArtifactOrigin: ai ? aiOrigin : (projectArtifact?.origin || null),
        cached: Boolean(ai || projectArtifact),
        provenanceState: activeProvenance?.provenanceState || (ai ? 'FRESH_MODEL_OUTPUT' : 'DETERMINISTIC_FALLBACK'),
        historicalCached: Boolean(activeProvenance?.historicalCached),
        cacheReason: activeProvenance?.cacheReason || null,
        contextVersion: activeProvenance?.contextVersion || proc?.contextVersion || null,
        promptVersion: activeProvenance?.promptVersion || proc?.promptVersion || null,
        evidenceProfile: proc?.evidenceProfile || null,
        effort: proc?.effort || null,
        returnedModel: proc?.returnedModel || null,
        reason: effectiveReason,
        lastErrorCode: providerStatus?.lastErrorCode || null
      };
    })() : null,
    project: {
      summary,
      basis: ai ? aiOrigin : (examples.length ? 'SOURCE_INFERRED' : 'UNRESOLVED'),
      understandingOrigin: ai ? aiOrigin : 'DETERMINISTIC_SOURCE',
      targetUsers: ai?.targetUsers || [],
      architectureNarrative: ai?.architectureNarrative ? clean(ai.architectureNarrative, 620) : null,
      detailedSummary: ai?.detailedSummary ? clean(ai.detailedSummary, 700) : null,
      detailedArchitecture: ai?.detailedArchitecture ? clean(ai.detailedArchitecture, 1200) : null,
      keyStrengths: ai?.keyStrengths || [],
      unverifiedClaims: ai?.unverifiedClaims || ['Static source analysis does not establish runtime execution, external deployment configuration, or test pass status.'],
      evidenceIds: refs(observed.flatMap((item) => item.evidenceIds)),
      technology,
      inventory: topology.inventory ?? null,
      documented,
      architecture: ai?.architectureNarrative || [technology.map((item) => item.name).join(', ') || 'No supported layer identified',
        examples.length ? 'The steps below show which links are supported by source.' : 'The layers are described independently where a cross-layer link is missing.'].join('. '),
      epistemicBoundaries: {
        observedInSource: {
          components: uiNames,
          endpointCount,
          middlewares: middlewareNames,
          models: uniqueModels
        },
        staticallyResolvedWorkflows: features.filter((item) => item.status === 'RESOLVED').length,
        unresolvedOrPartialWorkflows: features.filter((item) => item.status !== 'RESOLVED').length,
        supportedInterpretation: ai ? { available: true, origin: aiOrigin } : { available: false, origin: 'DETERMINISTIC_SOURCE' },
        unverifiedRuntimeScope: ai?.unverifiedClaims || ['Static AST analysis does not verify runtime execution, external deployment configuration, database state, or test pass status.']
      },
      features,
      totalFeatures: flows.length,
      coverage,
      limits: result.limitations,
      nextActions
    },
    quality: (() => {
      const incompleteRules = ruleRecords.filter((r) => ['PARTIAL_EVIDENCE', 'INSUFFICIENT_EVIDENCE', 'UNKNOWN'].includes(r.outcome)).length;
      const unknownConditions = qualityBound?.coverage?.unknownConditions || 0;
      const summaryText = (incompleteRules > 0 || unknownConditions > 0)
        ? `Static analysis grouped ${strengths.length} observed controls and ${improvements.length} issues or review concerns (${incompleteRules} rules had partial or incomplete coverage).`
        : `Static analysis grouped ${strengths.length} observed controls and ${improvements.length} issues or review concerns.`;
      return {
        state: qualityBound?.analysisStatus ?? 'UNAVAILABLE',
        engineVersion: qualityBound?.engineVersion ?? null,
        origin: ai ? aiOrigin : 'DETERMINISTIC_SOURCE',
        summary: summaryText,
        incompleteRulesCount: incompleteRules,
        aiHighlights: ai ? {
          origin: aiOrigin,
          fallbackFrom: understandingProcessing?.fallbackFrom || null,
          keyStrengths: ai.keyStrengths,
          reviewConcerns: ai.reviewConcerns
        } : null,
        coverage: qualityBound?.coverage ?? null,
        limitations: qualityBound?.limitations ?? [],
        observations: shown,
        totalObservationGroups: observations.length,
        rules: ruleRecords.map(({ ruleId, outcome, unknown, metrics }) => ({ ruleId, title: RULES[ruleId].name, outcome, unknown, metrics }))
      };
    })()
  };
}

module.exports = { explain, SCHEMA };
