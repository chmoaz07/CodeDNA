
const { performance } = require('node:perf_hooks');
const { createContext, resolveModule, localKey } = require('./context');
const { extractFrontend } = require('./frontend');
const { extractExpress, extractDatabase, sourceLocationForKey } = require('./backend');
const { sha256, readArchive } = require('./acquisition');
const { IntakeError, VERSION } = require('./policy');
const { candidatesFor } = require('./linkage');
const { redactModelInput } = require('../../utils/modelPrivacy');

const SCHEMA = 'codedna.intelligence/1';
const ANALYZER = '1.3.1';
const STATUS = new Set(['observed', 'inferred', 'unresolved', 'not_applicable']);
const safe = (value) => redactModelInput(String(value)).replace(/[\x00-\x1f\u007f]/g, ' ').slice(0, 320);
const unique = (values) => [...new Set(values.filter(Boolean))];

function sanitize(value) {
  if (typeof value === 'string') return safe(value);
  if (Array.isArray(value)) return value.slice(0, 3000).map(sanitize);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, sanitize(item)]));
  }
  return value;
}

function evidenceBuilder(limits) {
  const entities = new Map();
  const relationships = new Map();
  function add(unit, node, kind, symbol, facts = {}, status = 'observed', salt = '') {
    const startLine = node?.loc?.start.line || 1;
    const endLine = node?.loc?.end.line || startLine;
    const column = node?.loc?.start.column || 0;
    const key = [unit.path, startLine, endLine, column, kind, symbol, salt].join('\0');
    const id = 'ev_' + sha256(key).slice(0, 24);
    if (entities.size >= limits.evidence && !entities.has(id)) {
      throw new IntakeError('EVIDENCE_LIMIT', 'The project exceeds the current evidence limit. Submit a smaller application scope.');
    }
    entities.set(id, { id, kind, status, symbol: safe(symbol), location: { path: unit.path, startLine, endLine },
      facts: sanitize(facts), limitations: status === 'unresolved' ? ['The source expression was not resolved statically.'] : [] });
    return id;
  }
  function edge(from, to, type, status = 'observed') {
    if (!from || !to) return;
    const key = [from, to, type].join(':');
    if (relationships.size >= limits.evidence * 2 && !relationships.has(key)) {
      throw new IntakeError('EVIDENCE_LIMIT', 'The project exceeds the current relationship limit.');
    }
    relationships.set(key, { from, to, type, status, evidenceIds: [from, to] });
  }
  return { add, edge, entities, relationships };
}

function reachable(start, graph, predicate, options = {}) {
  if (!start) return null;
  const queue = [{ key: start, chain: [] }];
  const seen = new Set([start]);
  for (let i = 0; i < queue.length && i < 100; i++) {
    const current = queue[i];
    if (predicate(current.key)) return current.chain;
    if (current.chain.length >= (options.depth || 8)) continue;
    for (const step of graph.get(current.key) || []) {
      if (seen.has(step.target) || queue.length >= 100) continue;
      seen.add(step.target);
      queue.push({ key: step.target, chain: [...current.chain, { ...step, from: current.key }] });
    }
  }
  return null;
}

function resolveFlows(context, frontend, express, database, builder) {
  const entities = builder.entities;
  const { add, edge } = builder;
  const flows = [];
  const packages = new Set([...frontend.frameworks.values()].map((item) => item.package));
  const backendIds = new Map(express.handlerIds);
  const findCandidates = candidatesFor(context, express, frontend);
  function functionEntity(key, kind) {
    if (backendIds.has(key)) return backendIds.get(key);
    const source = sourceLocationForKey(context, key);
    if (!source) return null;
    const id = add(source.unit, source.node, kind, source.name);
    backendIds.set(key, id);
    return id;
  }
  function attachCalls(steps, kind) {
    const anchors = [];
    for (const step of steps) {
      const from = functionEntity(step.from, kind);
      const target = functionEntity(step.target, kind);
      const call = add(step.unit, step.node, 'service_call', step.target.split('#')[1]);
      edge(from, call, 'contains_call');
      edge(call, target, 'calls_symbol', 'inferred');
      anchors.push(...[from, call, target].filter(Boolean));
    }
    return anchors;
  }
  const starts = frontend.events.filter((event) => event.handler);
  const components = [...frontend.components.entries()].map(([key, component]) => ({
    handler: component.unit.definitions.has(component.symbol + '.render') ? key + '.render' : key,
    component: component.id
  }));
  for (const request of frontend.requests) {
    let selected;
    for (const candidate of [...starts, ...components]) {
      const chain = reachable(candidate.handler, frontend.calls, (key) => key === request.owner);
      if (chain) { selected = { ...candidate, chain }; break; }
    }
    const frontendPackage = context.packageFor(request.unit.path);
    if (!selected && !packages.has(frontendPackage)) continue;
    const matches = findCandidates(request, frontendPackage);
    const candidate = matches.length === 1 ? matches[0] : null;
    const owner = candidate?.handler;
    const scopedSteps = candidate && database.scopedCalls?.get(candidate.id);
    const serviceChain = scopedSteps?.length ? scopedSteps : reachable(owner, frontend.calls, (key) => database.operations.has(key));
    const opOwner = serviceChain?.at(-1)?.target || (serviceChain ? owner : null);
    const operations = database.scopedOperations.get(candidate?.id) || (opOwner ? database.operations.get(opOwner) || [] : []);
    const handler = selected ? functionEntity(selected.handler, 'frontend_handler') : null;
    const frontendSteps = selected ? attachCalls(selected.chain, 'frontend_handler') : [];
    const backendSteps = serviceChain ? attachCalls(serviceChain, 'backend_service') : [];
    if (selected?.id) edge(selected.id, handler, 'triggers_handler');
    if (selected && !selected.id) edge(selected.component, handler, 'uses_handler');
    if (selected) edge(functionEntity(request.owner, 'frontend_handler'), request.id, 'makes_request');
    if (candidate) edge(request.id, candidate.id, 'matches_endpoint', 'inferred');
    for (const operation of operations) edge(functionEntity(opOwner||owner, 'backend_service'), operation, 'performs_operation');
    const modelIds = [...builder.relationships.values()].filter((link) => link.type === 'targets_data' &&
      operations.includes(link.from)).map((link) => link.to);
    const responseIds = [...builder.relationships.values()].filter((link) => link.type === 'returns_response' &&
      link.from === candidate?.handlerId).map((link) => link.to);
    const evidenceIds = unique([selected?.component, selected?.template, selected?.id, handler, ...frontendSteps, request.id, candidate?.id,
      ...(candidate ? entities.get(candidate.id).facts.mountEvidence : []), ...(candidate?.middlewareIds || []),
      candidate?.handlerId, ...backendSteps, ...operations, ...modelIds, ...responseIds]);
    const resolved = Boolean(selected && candidate?.handlerId && operations.length);
    const limitations = [];
    const isExternal = request.target?.origin === 'external';
    if (!selected) limitations.push('No source-linked UI event or component was connected to this request.');
    if (!request.target) limitations.push('The request method or URL is dynamic.');
    if (isExternal) limitations.push('An external API host is present. Ownership and server behavior of that host are outside static scope.');
    if (!candidate && !isExternal) {
      const reason = matches.length > 1 ? 'AMBIGUOUS_ENDPOINT' : 'NO_UNIQUE_ENDPOINT';
      limitations.push(matches.length > 1 ? 'Multiple mounted endpoints match this request.' : 'No unique mounted Express endpoint was established.');
      const gap = add(request.unit, request.node, 'http_resolution', reason, { reason }, 'unresolved');
      edge(request.id, gap, 'requires_endpoint_resolution', 'unresolved');
      evidenceIds.push(gap);
    }
    if (candidate && !operations.length) {
      const reason = 'NO_LINKED_DATABASE_OPERATION';
      limitations.push('A database operation was not connected to the route handler.');
      const gap = add(candidate.unit, candidate.node, 'database_resolution', reason, { reason }, 'unresolved', candidate.id);
      edge(candidate.id, gap, 'requires_database_resolution', 'unresolved');
      evidenceIds.push(gap);
    }
    flows.push({
      id: 'flow_' + request.id.slice(3),
      status: resolved ? 'RESOLVED' : candidate ? 'PARTIALLY_RESOLVED' : 'UNRESOLVED',
      name: [request.verb, request.target?.path].filter(Boolean).join(' ') || 'Dynamic request',
      inference: 'Static source links, with HTTP method and path matching. Runtime behavior is unverified.',
      evidenceIds, limitations, frontend: selected?.component, endpoint: candidate?.id,
      databaseOperations: operations
    });
  }
  return flows;
}

function classify(context, frontend, express, database, flows, builder, manifest) {
  const candidates = [...frontend.frameworks.values()];
  const observed = {
    frontend: candidates.flatMap(({ ids }) => ids),
    backend: [...express.instances.values()].filter(({ kind }) => kind === 'express_app').map(({ id }) => id),
    database: [...database.models.values(), ...database.connections, ...[...database.operations.values()].flat(),...[...database.scopedOperations.values()].flat()]
  };
  const detected = unique(candidates.map(({ framework }) => framework));
  const resolved = flows.filter(({ status }) => status === 'RESOLVED');
  const connected = unique(resolved.map(({ frontend: component }) => builder.entities.get(component)?.facts.framework));
  const foreign = Boolean(manifest.excluded.foreign_source);
  const nextApplication = [...context.units.values()].some((unit) => unit.status === 'parsed' &&
    [...unit.dependencies].some((dependency) => dependency === 'next' || dependency.startsWith('next/')));
  const allLayers = Object.values(observed).every((ids) => ids.length);
  const coherent = connected.length === 1 && detected.length === 1;
  let status;
  let code;
  let reason;
  if (coherent) {
    status = 'SUPPORTED';
    code = 'INTEGRATED_FULL_STACK';
    reason = 'Source evidence connects a frontend feature to an Express endpoint and a MongoDB operation.';
  } else if (nextApplication && !observed.backend.length) {
    status = 'UNSUPPORTED';
    code = 'NEXT_ONLY_OUTSIDE_SCOPE';
    reason = 'Next.js source was found without a supported standalone Express integration.';
  } else if (foreign && !allLayers && !observed.backend.length && !observed.database.length) {
    status = 'UNSUPPORTED';
    code = 'FOREIGN_STACK';
    reason = 'The submission includes backend source outside the supported JavaScript full-stack scope.';
  } else if (allLayers || detected.length > 1) {
    status = 'INSUFFICIENT_EVIDENCE';
    code = 'INTEGRATION_UNRESOLVED';
    reason = 'The technologies were observed, but CodeDNA could not verify that the frontend, backend and database work together.';
  } else if (Object.values(observed).some((ids) => ids.length)) {
    status = 'PARTIALLY_SUPPORTED';
    code = 'MISSING_STACK_LAYER';
    reason = 'Some supported technologies were found. Source evidence does not establish all required layers.';
  } else if ([...context.units.values()].some((unit) => unit.status === 'parsed' && unit.category === 'application') || foreign) {
    status = 'UNSUPPORTED';
    code = 'OUTSIDE_SUPPORTED_STACK';
    reason = 'The source does not show an application within the supported MERN or MEAN scope.';
  } else {
    status = 'INSUFFICIENT_EVIDENCE';
    code = 'NO_ANALYZABLE_APPLICATION';
    reason = 'The project does not contain enough analyzable application source to identify the stack.';
  }
  return {
    status, stack: status === 'SUPPORTED' ? (connected[0] === 'React' ? 'MERN' : 'MEAN') : null,
    reason, reasonCodes: [code], layers: observed,
    missingLayers: Object.entries(observed).filter(([, ids]) => !ids.length).map(([name]) => name),
    integration: resolved.length > 0 && coherent ? 'resolved' : 'unresolved',
    supportedCapabilities: ['static_intelligence'], limitations: ['Runtime behavior and competency are outside this analysis.']
  };
}

function assertEvidence(result, limits) {
  const files = new Map(result.manifest.files.map((file) => [file.path, file.lines]));
  const ids = new Set();
  for (const entity of result.entities) {
    const { path, startLine, endLine } = entity.location;
    if (!STATUS.has(entity.status) || !files.has(path) || !Number.isInteger(startLine) ||
        !Number.isInteger(endLine) || startLine < 1 || startLine > endLine || endLine > files.get(path) || ids.has(entity.id)) {
      throw new IntakeError('EVIDENCE_INVALID', 'A source reference could not be verified.');
    }
    ids.add(entity.id);
  }
  for (const link of result.relationships) {
    if (!STATUS.has(link.status) || !ids.has(link.from) || !ids.has(link.to) || !link.evidenceIds.every((id) => ids.has(id))) {
      throw new IntakeError('EVIDENCE_INVALID', 'A project relationship could not be verified.');
    }
  }
  for (const flow of result.featureFlows) {
    if (!['RESOLVED', 'PARTIALLY_RESOLVED', 'UNRESOLVED'].includes(flow.status) ||
        !flow.evidenceIds.length || !flow.evidenceIds.every((id) => ids.has(id))) {
      throw new IntakeError('EVIDENCE_INVALID', 'A project workflow reference could not be verified.');
    }
  }
  if (Buffer.byteLength(JSON.stringify(result)) > limits.recordBytes) {
    throw new IntakeError('EVIDENCE_LIMIT', 'The retained intelligence record exceeds its size limit.');
  }
}

async function analyze(buffer, sourceIdentity, limits, onStage = () => {}, signal, options = {}) {
  const timings = {};
  const time = async (name, callback) => {
    const start = performance.now();
    const output = await callback();
    timings[name] = Number((performance.now() - start).toFixed(2));
    signal?.throwIfAborted();
    return output;
  };
  onStage('VALIDATING');
  const intake = await time('manifestMs', () => readArchive(buffer, limits, signal));
  onStage('INDEXING');
  const context = await time('parseAndIndexMs', () => createContext(intake.files, limits));
  onStage('EXTRACTING');
  const builder = evidenceBuilder(limits);
  const { frontend, express, database } = await time('extractMs', () => {
    const frontend=extractFrontend(context,builder),express=extractExpress(context,builder);
    return {frontend,express,database:extractDatabase(context,builder,express)};
  });
  onStage('RESOLVING');
  const flows = await time('resolveMs', () => resolveFlows(context, frontend, express, database, builder));
  onStage('CLASSIFYING');
  const compatibility = await time('classifyMs', () => classify(context, frontend, express, database, flows, builder, intake));
  const excluded = { ...intake.excluded };
  const files = [];
  for (const unit of context.units.values()) {
    if (unit.category === 'template_candidate' && !frontend.templatePaths.has(unit.path)) {
      excluded.unassociated_html = (excluded.unassociated_html || 0) + 1;
      continue;
    }
    const imports = unique([...unit.dependencies].map((source) => resolveModule(context, unit, source)?.path));
    files.push({
      path: unit.path, category: unit.category === 'template_candidate' ? 'angular_template' : unit.category,
      extension: unit.path.includes('.') ? unit.path.split('.').at(-1).toLowerCase() : '',
      package: context.packageFor(unit.path), selectionStatus: 'selected', retention: 'manifest_and_evidence_only',
      bytes: unit.bytes, hash: unit.hash, lines: unit.lines, parseStatus: unit.status,
      diagnostics: unit.diagnostics || [], imports,
      facts: { symbols: unit.definitions.size, branches: unit.branches.length, calls: unit.calls.length },
    });
    if (unit.category === 'documentation') builder.add(unit, null, 'project_documentation', 'Project documentation', { purpose: 'Declared documentation is available in the submission.' });
    if (unit.category === 'configuration_example') {
      builder.add(unit, null, 'configuration_example', 'Configuration keys', {
        keys: unit.text.split('\n').filter(Boolean).slice(0, 100).map((line) => {
          const [name, sample] = line.split('=');
          return { name, sample };
        })
      });
    }
  }
  files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const digest = sha256(JSON.stringify(files.map(({ path, hash }) => [path, hash])));
  const count = (status) => files.filter((file) => file.parseStatus === status).length;
  const entities = [...builder.entities.values()];
  const relationships = [...builder.relationships.values()];
  const snapshotId = 'snap_' + sha256([SCHEMA, ANALYZER, VERSION, digest].join(':'));
  const technologies = ['react','react-dom','react-router-dom','@angular/core','@angular/common','express','express-async-handler','mongoose','mongodb','axios','socket.io','socket.io-client','redux','@reduxjs/toolkit','rxjs','jsonwebtoken','zod','bcrypt','bcryptjs','cors','vite','jest'];
  const inventory = technologies.map(name => ({
    name,
    declared: [...context.packages.entries()].filter(([,p]) => Object.hasOwn(p.json.dependencies || {},name) ||
      Object.hasOwn(p.json.devDependencies || {},name)).map(([folder]) => folder).slice(0,6),
    imported: [...context.units.values()].filter(unit => unit.status === 'parsed' &&
      [...unit.dependencies].some(spec => spec === name || spec.startsWith(name+'/'))).slice(0,4).map(unit => unit.path)
  })).filter(item => item.declared.length || item.imported.length);
  const result = {
    schemaVersion: SCHEMA, analyzerVersion: ANALYZER, policyVersion: VERSION, snapshotId,
    sourceIdentity: { ...sourceIdentity, archiveHash: intake.archiveHash, analyzedContentHash: digest },
    topology: {
      inventory,
      root: '.', packages: [...context.packages.entries()].map(([folder, { json }]) => ({
        root: folder, name: typeof json.name === 'string' ? safe(json.name) : null,
        workspaceRoot: Boolean(json.workspaces), workspaceMember: context.workspaceMembers.has(folder),
        frameworks: [...frontend.frameworks.values()].filter((item) => item.package === folder).map((item) => item.framework),
        express: [...express.instances.values()].some((item) => context.packageFor(item.unit.path) === folder),
        database: entities.some((item) => ['mongoose_model', 'mongo_collection', 'mongo_connection'].includes(item.kind) &&
          context.packageFor(item.location.path) === folder)
      })),
      unresolvedRoutes: express.unresolved
    },
    compatibility,
    manifest: { acquiredEntries: intake.entries, selectedBytes: files.reduce((sum, file) => sum + file.bytes, 0), excluded, files },
    coverage: {
      selectedFiles: files.length, parseEligible: files.length - count('not_applicable'), parsed: count('parsed'),
      recovered: count('recovered'), failed: count('failed'), skipped: count('skipped'),
      entities: entities.length, relationships: relationships.length, unresolvedRoutes: express.unresolved.length,
      relationshipsByStatus: Object.fromEntries([...STATUS].map((status) => [
        status, relationships.filter((item) => item.status === status).length
      ])),
      flows: Object.fromEntries(['RESOLVED', 'PARTIALLY_RESOLVED', 'UNRESOLVED'].map((status) => [status, flows.filter((flow) => flow.status === status).length]))
    },
    entities: entities.map((entity) => ({ ...entity, snapshotId })), relationships, featureFlows: flows,
    provenance: { runtimeVerified: false, historyAvailable: false },
    limitations: [
      'Static analysis does not run the application or establish real database contents.',
      'Computed paths, nonlocal API hosts and dynamic dependency graphs can remain unresolved.',
      'The raw archive is released after analysis. Redacted excerpts and selected files may be retained for private evaluator review.'
    ],
    processing: {
      parseCalls: context.parseCalls, parserMs: Number(context.parserMs.toFixed(2)),
      symbolIndexMs: Number(context.symbolIndexMs.toFixed(2)), ...timings, rssBytes: process.memoryUsage().rss
    }
  };
  assertEvidence(result, limits);
  if (options.quality) {
    onStage('QUALITY_ANALYZING');
    try {
      const { resultFor } = require('../ProjectQuality/engine');
      result.quality = resultFor(context, result, options.qualityLimits);
    } catch {
      result.quality = {
        analysisStatus: 'FAILED', snapshotId: result.snapshotId,
        failure: 'Quality evidence did not complete. Intelligence remains available.'
      };
    }
  }
  if(options.excerpts && compatibility.status!=='UNSUPPORTED')result.sourceEvidence=require('./excerpts').buildExcerpts(context,result);
  return result;
}

module.exports = { analyze, assertEvidence, SCHEMA, ANALYZER };
