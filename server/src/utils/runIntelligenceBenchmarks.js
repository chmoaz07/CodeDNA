
const fs = require('node:fs/promises');
const fileSystem = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { fixtures, toZip } = require('../tests/fixtures/phase1/projects');
const annotations = require('../tests/fixtures/phase1/annotations.json');
const { analyze } = require('../services/ProjectIntelligence/analyzer');
const { acquire } = require('../services/ProjectIntelligence/acquisition');
const { intakeLimits } = require('../services/ProjectIntelligence/policy');

const repository = path.resolve(__dirname, '../../..');
const output = path.resolve(process.argv[2] || path.join(repository, 'docs/phases/v3.0/phase-01/phase1_data/benchmarks'));
const legacy = process.argv[3];
const exercise = ['mern', 'mean', 'workspace', 'larger'];
const larger = { ...fixtures.mern };
for (let i = 0; i < 180; i++) {
  larger['server/fixtures/scenarios/scenario' + i + '.js'] = [
    'export function scenario' + i + '(entries) {',
    '  const selected = [];',
    '  for (const entry of entries) {',
    '    if (entry.active && entry.id >= ' + i + ') selected.push(entry.label);',
    '  }',
    '  return selected;',
    '}'
  ].join('\n');
}

const sampleFiles = { ...fixtures, larger };
const round = (ms) => Number(ms.toFixed(2));

async function isolatedDb(mongoose) {
  const { MongoMemoryServer } = require('mongodb-memory-server');
  const cache = path.join(os.homedir(), '.cache', 'mongodb-binaries');
  const binary = fileSystem.existsSync(cache) && fileSystem.readdirSync(cache).find((name) => /^mongod.*\.exe$/i.test(name) || /^mongod-[^-]+-[^-]+-\d/.test(name));
  const db = await MongoMemoryServer.create(binary ? { binary: { systemBinary: path.join(cache, binary) } } : {});
  await mongoose.connect(db.getUri());
  return db;
}

async function compareLabels(results) {
  const universe = { cases: 0, correct: 0, falseFullStack: 0, eligible: 0, parsed: 0, unresolvedRelationships: 0,
    relationships: 0, references: 0, validReferences: 0, confusion: {},
    entities: { tp: 0, fp: 0, fn: 0 }, links: { tp: 0, fp: 0, fn: 0 }, flows: { test: 0, hit: 0 }
  };
  const compare = (expected, observed, counts) => {
    for (const item of expected) if (observed.has(item)) counts.tp++; else counts.fn++;
    for (const item of observed) if (!expected.has(item)) counts.fp++;
  };
  const cases = [];
  for (const [name, config] of Object.entries(annotations)) {
    const result = results.get(name);
    const sourceFiles = fixtures[name];
    const status = result.compatibility.status;
    universe.cases++;
    if (config.status === status && config.stack === result.compatibility.stack) universe.correct++;
    if (status === 'SUPPORTED' && config.status !== status) universe.falseFullStack++;
    universe.confusion[config.status] ||= {};
    universe.confusion[config.status][status] = (universe.confusion[config.status][status] || 0) + 1;
    universe.eligible += result.coverage.parseEligible;
    universe.parsed += result.coverage.parsed;
    universe.relationships += result.relationships.length;
    universe.unresolvedRelationships += result.relationships.filter((relationship) => relationship.status === 'unresolved').length;
    for (const ref of result.entities) {
      const source = sourceFiles[(config.archiveWrapper ? config.archiveWrapper + '/' : '') + ref.location.path];
      universe.references++;
      if (source !== undefined && ref.location.startLine >= 1 && ref.location.endLine <= source.split(/\r\n|\n|\r/).length &&
          ref.location.startLine <= ref.location.endLine) universe.validReferences++;
    }
    const annotation = config.entityPaths || {};
    const scope = new Set(Object.keys(annotation));
    compare(new Set(Object.entries(annotation).map(([kind, name]) => kind + ' ' + name)),
      new Set(result.entities.filter((entity) => scope.has(entity.kind)).map((entity) => entity.kind + ' ' + entity.location.path)),
      universe.entities);
    const labels = new Map(result.entities.map((item) => [item.id, item.kind]));
    const annotatedEdges = config.relations || [];
    const types = new Set(annotatedEdges.map((link) => link[1]));
    compare(new Set(annotatedEdges.map((link) => link.join(' '))),
      new Set(result.relationships.filter((link) => types.has(link.type)).map((link) => [labels.get(link.from), link.type, labels.get(link.to)].join(' '))),
      universe.links);
    if (config.flow) {
      universe.flows.test++;
      if (result.featureFlows.some((flow) => flow.name === config.flow.name && flow.status === config.flow.status)) universe.flows.hit++;
    }
    cases.push({ name, expected: config.status, observed: status, stack: result.compatibility.stack,
      resolved: result.coverage.flows.RESOLVED, unresolved: result.coverage.flows.UNRESOLVED, parsed: result.coverage.parsed,
      parseEligible: result.coverage.parseEligible, entities: result.entities.length, relationships: result.relationships.length });
  }
  const score = ({ tp, fp, fn }) => ({ tp, fp, fn, precision: tp / (tp + fp), recall: tp / (tp + fn),
    f1: 2 * tp / (2 * tp + fp + fn) });
  return {
    denominator: {
      compatibility: 'One status and stack label per annotated case.',
      entities: 'Distinct (kind, path) among kinds explicitly annotated in each supported fixture.',
      links: 'Distinct directed (source kind, relation type, target kind) for relation types annotated per fixture.',
      flows: 'One selected annotated flow status and name per applicable fixture.',
      references: 'All published entity ranges checked against independent fixture file text.',
      unresolved: 'Workflow summary status counted separately from emitted graph relationships.'
    },
    ...universe, entities: score(universe.entities), links: score(universe.links), rows: cases
  };
}

async function run() {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'codedna-p1-bench-'));
  await fs.mkdir(output, { recursive: true });
  const mongoose = require('mongoose');
  const db = await isolatedDb(mongoose);
  const results = new Map();
  const observations = [];
  const limits = intakeLimits({});
  const hardware = { node: process.version, platform: process.platform, arch: process.arch,
    cpu: os.cpus()[0]?.model, logicalCpus: os.cpus().length };
  const owner = new mongoose.Types.ObjectId();
  process.env.NODE_ENV = 'test';
  process.env.GEMINI_API_KEY = '';
  process.chdir(temp);
  let parserCalls = 0;
  try {
    let pipeline, Report, Job;
    if (legacy) {
      const currentRequire = require('node:module').createRequire(path.join(repository, 'server/package.json'));
      process.env.NODE_PATH = path.join(repository, 'server/node_modules');
      require('node:module').Module._initPaths();
      const babel = currentRequire('@babel/parser');
      const parse = babel.parse;
      babel.parse = (...args) => { parserCalls++; return parse(...args); };
      Report = require(path.join(legacy, 'server/src/models/AuditReport.model'));
      pipeline = require(path.join(legacy, 'server/src/services/queueService')).runAuditPipeline;
    } else {
      Job = require('../models/IntelligenceJob.model');
      await Job.init();
      const samples = path.join(repository, 'docs/phases/v3.0/phase-01/phase1_data/sample_outputs');
      await fs.mkdir(samples, { recursive: true });
      for (const [name, files] of Object.entries(fixtures)) {
        const result = await analyze(toZip(files), { type: 'zip' }, limits);
        results.set(name, result);
        await fs.writeFile(path.join(samples, name + '.json'), JSON.stringify(result, null, 2));
      }
      await fs.writeFile(path.join(output, 'ground-truth-results.json'), JSON.stringify(await compareLabels(results), null, 2));
    }
    for (const name of exercise) {
      const buffer = toZip(sampleFiles[name]);
      for (let index = 0; index < 6; index++) {
        const filePath = path.join(temp, name + '.zip');
        await fs.writeFile(filePath, buffer);
        const before = performance.now();
        const memory = process.memoryUsage().rss;
        if (legacy) {
          parserCalls = 0;
          const report = await Report.create({ user: owner, submissionName: name + '.zip', status: 'pending' });
          await pipeline(String(report._id), filePath, String(owner), async () => {}, 'zip');
          const row = await Report.findById(report._id).select('status projectBlueprint.stackProfile projectBlueprint.summaryCounts').lean();
          observations.push({ name, index, warmup: index === 0, totalMs: round(performance.now() - before),
            archiveBytes: buffer.length, inputFiles: Object.keys(sampleFiles[name]).length, parserCalls,
            rssStart: memory, rssEnd: process.memoryUsage().rss, state: row.status, blueprint: row.projectBlueprint });
        } else {
          const acquired = await acquire({ type: 'zip', filePath }, limits);
          const acquisitionMs = round(performance.now() - before);
          const result = await analyze(acquired.buffer, acquired.sourceIdentity, limits);
          const persist = performance.now();
          await Job.create({ owner, title: name, state: 'INTELLIGENCE_READY', source: { type: 'zip' }, result });
          observations.push({ name, index, warmup: index === 0, totalMs: round(performance.now() - before),
            acquisitionMs, persistenceMs: round(performance.now() - persist), ...result.processing,
            archiveBytes: buffer.length, selectedBytes: result.manifest.selectedBytes, selectedFiles: result.coverage.selectedFiles,
            rssStart: memory, rssEnd: process.memoryUsage().rss, state: result.compatibility.status });
        }
      }
    }
    await fs.writeFile(path.join(output, legacy ? 'legacy-runs.json' : 'intelligence-runs.json'),
      JSON.stringify({ hardware, concurrency: 1, warmupsPerFixture: 1, measuredPerFixture: 5, observations }, null, 2));
    console.log('Benchmarked ' + observations.length + ' ' + (legacy ? 'legacy' : 'intelligence') + ' observations.');
  } finally {
    process.chdir(repository);
    await mongoose.disconnect();
    await db.stop();
  }
}
run().catch((error) => { console.error(error.message); process.exitCode = 1; });
