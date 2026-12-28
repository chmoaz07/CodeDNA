
const { analyze } = require('../services/ProjectIntelligence/analyzer');
const { intakeLimits } = require('../services/ProjectIntelligence/policy');
const { assertQuality } = require('../services/ProjectQuality/contract');
const { samples, credential, toZip } = require('./fixtures/phase2/projects');
const truth = require('./fixtures/phase2/annotations.json');

const limits = intakeLimits({});
const run = (name, qualityLimits) => analyze(toZip(samples[name]), { type: 'zip' }, limits, () => {}, undefined,
  { quality: true, qualityLimits });
let results;
beforeAll(async () => {
  results = Object.fromEntries(await Promise.all(Object.keys(samples).map(async (name) => [name, await run(name)])));
});

test.each(truth.checks)('$fixture resolves exact request, route handler and data operation', (expected) => {
  const result = results[expected.fixture];
  const entity = new Map(result.entities.map((entry) => [entry.id, entry]));
  const flow = result.featureFlows.find((item) => item.name === expected.verb + ' ' + expected.path);
  expect(flow.status).toBe('RESOLVED');
  const chain = flow.evidenceIds.map((id) => entity.get(id));
  const endpoint = entity.get(flow.endpoint);
  const handler = chain.find((item) => item.kind === 'route_handler');
  const model = chain.find((item) => ['mongoose_model', 'mongo_collection'].includes(item.kind));
  const operation = entity.get(flow.databaseOperations[0]);
  expect(endpoint.facts).toMatchObject({ method: expected.verb, path: expected.path });
  expect(handler).toMatchObject({ symbol: expected.handler, location: { path: expected.handlerFile, startLine: expected.handlerLine } });
  expect(model.symbol).toBe(expected.model);
  expect(operation.symbol).toBe(expected.operation);
  expect(result.relationships).toEqual(expect.arrayContaining([
    expect.objectContaining({ type: 'targets_data', from: operation.id, to: model.id })
  ]));
});

test.each([...truth.detections, ...truth.observations])('$fixture $rule cites the annotated source and outcome', (expected) => {
  const q = results[expected.fixture].quality;
  const found = q.findings.filter((item) => item.ruleId === expected.rule && item.outcome === expected.outcome &&
    item.sourceReferences.some((ref) => ref.path === expected.path && ref.startLine === expected.line));
  expect(found).toHaveLength(1);
});

test('unknowns are scoped and unrelated matching Express endpoints do not confer support', () => {
  const { ambiguous, unknown, partial, unsupported } = results;
  expect(ambiguous.compatibility.status).toBe('INSUFFICIENT_EVIDENCE');
  expect(ambiguous.featureFlows.some((flow) => flow.status === 'RESOLVED')).toBe(false);
  expect([ambiguous, unknown, partial].map((result) => result.quality.analysisStatus)).toEqual(['PARTIAL', 'PARTIAL', 'PARTIAL']);
  expect(unsupported.quality.analysisStatus).toBe('NOT_APPLICABLE');
});

test('clean and type-only controls produce no high-impact defect claims, redact values and count static assertions precisely', () => {
  for (const name of truth.negativeFixtures) {
    expect(results[name].quality.findings.some((row) => ['ISSUE_DETECTED', 'POTENTIAL_ISSUE'].includes(row.outcome))).toBe(false);
  }
  const metrics = results.clean.quality.ruleResults.find((rule) => rule.ruleId === 'VER-01').metrics;
  const value = (key) => metrics.find((item) => item.key === key).value;
  expect([value('test_cases'), value('assertions'), value('suites'), value('skipped_tests'), value('todo_tests')])
    .toEqual([1, 1, 1, 1, 1]);
  expect(JSON.stringify(results.defect)).not.toContain(credential);
  expect(results.clean.quality.ruleResults.find((rule) => rule.ruleId === 'SEC-01').metrics[0].value).toBe(0);
});

test('measurement matches exact decision and nesting counts and maintains distinct lexical functions', () => {
  const { readArchive } = require('../services/ProjectIntelligence/acquisition');
  const { createContext } = require('../services/ProjectIntelligence/context');
  const { indexFacts } = require('../services/ProjectQuality/facts');
  return Promise.all([['defect', 'review', 13, 6], ['defect', 'calculate', 22, 1], ['reused', 'cases', 4, 1]]
    .map(async ([fixture, label, complexity, nesting]) => {
      const archive = await readArchive(toZip(samples[fixture]), limits);
      const context = createContext(archive.files, limits);
      const facts = indexFacts(context, results[fixture], { nodes: 400000, functions: 4500, events: 7000 });
      expect(facts.functions.find((fn) => fn.label === label)).toMatchObject({ complexity, nesting });
      if (fixture === 'reused') {
        const matches = facts.functions.filter((fn) => fn.label === 'same');
        expect(new Set(matches.map((fn) => fn.key)).size).toBe(2);
        expect(new Set(matches.map((fn) => fn.parent)).size).toBe(2);
      }
    }));
});

test('bounds partial execution and validates published ranges, sizes and rule-specific anchors', async () => {
  const reduced = await run('defect', { findings: 1 });
  expect(reduced.quality).toMatchObject({ analysisStatus: 'PARTIAL', coverage: { truncated: true, findings: 1 } });
  const q = structuredClone(results.defect.quality);
  const intelligence = results.defect;
  expect(assertQuality(q, intelligence)).toBe(q);
  q.findings[0].sourceReferences[0].factKind = 'secret';
  expect(() => assertQuality(q, intelligence)).toThrow('validation');
});

test('quality and intelligence reuse parser calls and yield stable analytical data', async () => {
  const zip = toZip(samples.defect);
  const intelligence = await analyze(zip, { type: 'zip' }, limits);
  const quality = await analyze(zip, { type: 'zip' }, limits, () => {}, undefined, { quality: true });
  expect(quality.processing.parseCalls).toBe(intelligence.processing.parseCalls);
  const { processing: _, ...actual } = quality.quality;
  const { processing: __, ...expected } = results.defect.quality;
  expect(actual).toEqual(expected);
});

test('engine failure leaves good intelligence and result serialization has an independent byte limit', async () => {
  const engine = require('../services/ProjectQuality/engine');
  const mock = jest.spyOn(engine, 'resultFor').mockImplementationOnce(() => { throw new Error('fixture failure'); });
  try {
    const result = await run('clean');
    expect(result.compatibility.status).toBe('SUPPORTED');
    expect(result.featureFlows[0].status).toBe('RESOLVED');
    expect(result.quality).toMatchObject({ analysisStatus: 'FAILED', snapshotId: result.snapshotId });
  } finally { mock.mockRestore(); }
  const oversized = { ...results.clean.quality, processing: { fixture: 'x'.repeat(513 * 1024) } };
  expect(() => assertQuality(oversized, results.clean)).toThrow('validation');
});

test('Express version distinguishes returned promise propagation from unresolved Express 4 handling', async () => {
  const version5 = { ...samples.defect, 'server/package.json': samples.defect['server/package.json'].replace('"^4"', '"^5"') };
  const reports = await Promise.all([samples.defect, version5].map((files) =>
    analyze(toZip(files), { type: 'zip' }, limits, () => {}, undefined, { quality: true })));
  const values = (report) => report.quality.ruleResults.find((rule) => rule.ruleId === 'REL-01').metrics
    .map((metric) => [metric.value, metric.denominator]);
  expect(reports.map(values)).toEqual([[[0, 1], [0, 1], [1, 1]], [[1, 1], [0, 1], [0, 1]]]);
});

test('links an actual handler role predicate and counts mocks separately from test declarations', async () => {
  const files = { ...samples.clean };
  files['server/handlers/orders.js'] = files['server/handlers/orders.js'].replace('  jwt.verify',
    "  if (req.user.role !== 'reviewer') return res.sendStatus(403);\n  { const req = { user: { role: 'fixture' } }; if (req.user.role === 'fixture') {} }\n  jwt.verify");
  files['server/orders.test.js'] += "jest.mock('./services.js');\n";
  const { quality } = await analyze(toZip(files), { type: 'zip' }, limits, () => {}, undefined, { quality: true });
  const metric = (ruleId, key) => quality.ruleResults.find((rule) => rule.ruleId === ruleId).metrics.find((item) => item.key === key).value;
  expect(metric('SEC-03', 'role_predicates')).toBe(1);
  expect(metric('VER-01', 'mocks')).toBe(1);
  expect(metric('VER-01', 'test_cases')).toBe(1);
});
