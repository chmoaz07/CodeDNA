
const { makeFact } = require('./facts');

function components(modules) {
  const graph = new Map(modules.map(({ path, imports }) => [path, imports.map(({ target }) => target)]));
  const reverse = new Map([...graph.keys()].map((key) => [key, []]));
  for (const [from, targets] of graph) for (const to of targets) reverse.get(to)?.push(from);
  const marked = new Set();
  const ordered = [];
  for (const start of graph.keys()) {
    if (marked.has(start)) continue;
    const stack = [{ key: start, next: 0 }];
    marked.add(start);
    while (stack.length) {
      const frame = stack.at(-1);
      const children = graph.get(frame.key) || [];
      if (frame.next === children.length) {
        ordered.push(stack.pop().key);
      } else {
        const child = children[frame.next++];
        if (!graph.has(child) || marked.has(child)) continue;
        marked.add(child);
        stack.push({ key: child, next: 0 });
      }
    }
  }
  marked.clear();
  const groups = [];
  for (const start of ordered.reverse()) {
    if (marked.has(start)) continue;
    const stack = [start];
    const group = [];
    marked.add(start);
    while (stack.length) {
      const current = stack.pop();
      group.push(current);
      for (const parent of reverse.get(current) || []) {
        if (!marked.has(parent)) { marked.add(parent); stack.push(parent); }
      }
    }
    if (group.length > 1 || graph.get(start).includes(start)) groups.push(group.sort());
  }
  return groups;
}

module.exports = function architecture(run) {
  const { facts, intelligence, issue, finish, metric } = run;
  const groups = components(facts.modules);
  const modules = new Map(facts.modules.map((entry) => [entry.path, entry]));
  const participating = new Set();
  for (const group of groups) {
    const names = new Set(group);
    const references = group.flatMap((name) => modules.get(name).imports.filter((item) => names.has(item.target)));
    references.forEach((item) => participating.add(item.location.path));
    issue('ARC-01', references, 'ISSUE_DETECTED', 'DIRECT', 'Internal source modules form a runtime import cycle.',
      'Review whether the cycle can be broken through a narrower dependency boundary.', group.join('|'));
  }
  const edgeCount = facts.modules.reduce((sum, unit) => sum + unit.imports.length, 0);
  const unresolved = facts.modules.reduce((sum, unit) => sum + unit.unresolvedImports, 0);
  const typeOnly = facts.modules.reduce((sum, unit) => sum + unit.typeImports, 0);
  finish('ARC-01', metricsStatus(edgeCount, groups.length, unresolved), [
    metric('cycle_participants', 'Modules in a resolved runtime cycle', participating.size, facts.modules.length, 'modules'),
    metric('cycle_groups', 'Strongly connected runtime groups', groups.length, null, 'groups'),
    metric('runtime_edges', 'Resolved local runtime import edges', edgeCount, edgeCount + unresolved, 'imports'),
    metric('type_only', 'Type-only declarations excluded', typeOnly, null, 'imports')
  ], unresolved);

  const entity = new Map(intelligence.entities.map((item) => [item.id, item]));
  const matched = intelligence.featureFlows.map((flow) => ({
    flow, request: flow.evidenceIds.map((id) => entity.get(id)).find((item) => item?.kind === 'http_request')
  }));
  const internal = matched.filter(({ request }) => request?.facts.origin !== 'external');
  const connected = internal.filter(({ flow }) => flow.status === 'RESOLVED');
  const internalUnknown = internal.length - connected.length;
  for (const { flow, request } of internal) {
    if (!request || flow.status === 'RESOLVED') continue;
    const anchor = { kind: 'flow', location: request.location, intelligenceId: request.id };
    issue('ARC-02', [anchor], 'PARTIAL_EVIDENCE', 'UNRESOLVED', 'CodeDNA found a request without a complete internal source link.',
      'Confirm the intended endpoint and data access path with the evaluator.', request.id);
  }
  finish('ARC-02', connected.length && !internalUnknown ? 'OBSERVED_CONTROL' : internal.length ? 'PARTIAL_EVIDENCE' : 'NOT_ASSESSED', [
    metric('linked_workflows', 'Fully linked internal candidate workflows', connected.length, internal.length, 'workflows'),
    metric('endpoint_links', 'Internal requests with an endpoint association', internal.filter(({ flow }) => flow.endpoint).length, internal.length, 'workflows'),
    metric('handler_links', 'Internal requests with a resolved handler association', internal.filter(({ flow }) => flow.evidenceIds.some((id) => entity.get(id)?.kind === 'route_handler')).length, internal.length, 'workflows'),
    metric('external_requests', 'Requests to external origins', matched.length - internal.length, matched.length, 'workflows')
  ], internalUnknown);

  const concentrated = facts.modules.filter((unit) => unit.roles.length >= 3 && new Set(unit.imports.map((item) => item.target)).size >= 5);
  for (const unit of concentrated) {
    issue('ARC-03', [makeFact(unit.unit, null, 'module')], 'POTENTIAL_ISSUE', 'HEURISTIC',
      'Several observed application roles and dependencies are concentrated in a single module.',
      'Review the responsibilities together before deciding whether to split the module.', unit.path);
  }
  finish('ARC-03', facts.modules.length ? 'PARTIAL_EVIDENCE' : 'NOT_ASSESSED', [
    metric('multi_role_modules', 'Modules with several observed application roles', facts.modules.filter((unit) => unit.roles.length >= 2).length,
      facts.modules.length, 'modules'),
    metric('concentrated_modules', 'Modules above the advisory concentration trigger', concentrated.length, facts.modules.length, 'modules')
  ], 0);
};

function metricsStatus(count, issues, unresolved) {
  if (!count && !unresolved) return 'NOT_ASSESSED';
  if (issues) return 'ISSUE_DETECTED';
  return unresolved ? 'PARTIAL_EVIDENCE' : 'PASS';
}
