const groups = [
  ['Interface', /^(ui_|frontend_|angular_template)/],
  ['Client services', /^(http_request|angular_service)/],
  ['API and middleware', /^(express_|middleware|http_response)/],
  ['Application logic', /handler|service|controller/],
  ['Persistence', /mongo|data_model/],
  ['Unresolved', /resolution/]
];
const layer = (node) => node.status === 'unresolved' ? 'Unresolved' :
  groups.find(([, pattern]) => pattern.test(node.kind))?.[0] || 'Supporting source';

function featureName(flow) {
  const [method, route] = flow.name.split(' ');
  const target = route?.split('/').filter((part) => /^[a-z][a-z-]*$/i.test(part) && part !== 'api').join(' / ');
  const verb = { GET: 'Read', POST: 'Submit', PUT: 'Replace', PATCH: 'Update', DELETE: 'Remove' }[method];
  return target && verb ? verb + ' · ' + target.replaceAll('-', ' ') : flow.name;
}

function visual(result, { mode, feature, page, filter }) {
  const entities = new Map(result.entities.filter(e => e.snapshotId === result.snapshotId).map(e => [e.id, e]));
  const isAuthFlow = (f) => /\/(?:auth|login|logout|register|signin|signup)\b/i.test(String(f?.name || ''));
  const flows = [...result.featureFlows].sort((a,b) =>
    Number(b.status === 'RESOLVED') - Number(a.status === 'RESOLVED') ||
    Number(a.status === 'UNRESOLVED') - Number(b.status === 'UNRESOLVED') ||
    Number(isAuthFlow(a)) - Number(isAuthFlow(b)));
  const base = { schema:'codedna.visual/1', snapshotId:result.snapshotId, mode };
  if (mode === 'features') {
    return { ...base, total:flows.length, items:flows.slice(page*20,page*20+20).map(f =>
      ({ id:f.id, title:featureName(f), route:f.name, status:f.status })) };
  }
  const all = result.relationships.filter(e => entities.has(e.from) && entities.has(e.to));
  if (mode === 'architecture') {
    const nodes = new Map(), edges = new Map();
    for (const node of entities.values()) {
      const id = layer(node);
      if (!nodes.has(id)) nodes.set(id,{id,label:id,count:0,examples:[]});
      const group = nodes.get(id);
      group.count++;
      if (group.examples.length < 4) group.examples.push({id:node.id,kind:node.kind,label:node.symbol,status:node.status,location:node.location});
    }
    for (const edge of all) {
      const from = layer(entities.get(edge.from)), to = layer(entities.get(edge.to));
      if (from === to) continue;
      const key = [from,to,edge.status].join('|');
      if (!edges.has(key)) edges.set(key,{from,to,status:edge.status,count:0,type:'cross-layer links', example:edge});
      edges.get(key).count++;
    }
    return {...base,nodes:[...nodes.values()],edges:[...edges.values()]};
  }
  const flow = flows.find(f => f.id === feature);
  if (mode === 'feature' && !flow) return null;
  const ids = new Set(flow?.evidenceIds);
  if (flow?.endpoint) {
    // A mounted endpoint is derived from its route declaration, which carries handler links.
    for (const edge of all) {
      if (edge.type === 'composes_endpoint' && edge.to === flow.endpoint) ids.add(edge.from);
    }
  }
  const related = mode === 'feature' ? all.filter(e => ids.has(e.from) && ids.has(e.to)) : all;
  const types = [...new Set(related.map(e => e.type))].sort();
  const matches = filter ? related.filter(e => e.type === filter) : related;
  const edges = matches.slice(page*16,page*16+16);
  const visible = new Set(edges.flatMap(e => [e.from,e.to]));
  const steps = mode === 'feature' ? [...ids].filter(id => entities.has(id)) : [];
  steps.slice(page*16,page*16+16).forEach(id => visible.add(id));
  return {...base,types,total:matches.length,stepCount:steps.length,limitations:flow?.limitations || [],
    nodes:[...visible].map(id => { const e=entities.get(id); return {id,label:e.symbol,kind:e.kind,location:e.location,status:e.status}; }),edges};
}

module.exports = {visual,featureName};
