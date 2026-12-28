
const fs = require('node:fs/promises');
const io = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const mongoose = require('mongoose');
const Job = require('../models/IntelligenceJob.model');
const { analyze } = require('../services/ProjectIntelligence/analyzer');
const { intakeLimits } = require('../services/ProjectIntelligence/policy');
const { RULES } = require('../services/ProjectQuality/registry');
const { samples, credential, toZip } = require('../tests/fixtures/phase2/projects');
const truth = require('../tests/fixtures/phase2/annotations.json');
const { MongoMemoryServer } = require('mongodb-memory-server');

const out = path.resolve(process.argv[2] || 'docs/phases/v3.0/phase-02/phase2_data');
const rounded = (value) => Math.round(value * 100) / 100;
const owner = new mongoose.Types.ObjectId();

function validation(results) {
  const positive = [...truth.detections, ...truth.observations];
  const sources = [];
  const perRule = {};
  const trackedRules = new Set(positive.map((row) => row.rule));
  for (const rule of Object.keys(RULES)) {
    const annotated = positive.filter((row) => row.rule === rule);
    if (!annotated.length) {
      perRule[rule] = { status: 'no_positive_annotation', tp: null, fp: null, fn: null, tn: null, unknown: null,
        precision: null, recall: null, f1: null };
      continue;
    }
    const scope = [...new Set([...annotated.map((row) => row.fixture), ...truth.negativeFixtures])];
    let tp = 0;
    let fp = 0;
    let fn = 0;
    let tn = 0;
    let unknown = 0;
    for (const fixture of scope) {
      const result = results[fixture].quality;
      const expected = annotated.filter((row) => row.fixture === fixture);
      const expectedOutcomes = new Set(annotated.map((row) => row.outcome));
      const published = result.findings.filter((row) => row.ruleId === rule && expectedOutcomes.has(row.outcome));
      const matched = new Set();
      for (const row of published) {
        const index = expected.findIndex((item, i) => !matched.has(i) && item.outcome === row.outcome &&
          row.sourceReferences.some((ref) => ref.path === item.path && ref.startLine === item.line));
        if (index >= 0) { matched.add(index); tp++; } else fp++;
      }
      fn += expected.length - matched.size;
      if (!expected.length && !published.length) tn++;
      if (['NOT_ASSESSED', 'PARTIAL_EVIDENCE'].includes(result.ruleResults.find((item) => item.ruleId === rule)?.outcome)) unknown++;
    }
    perRule[rule] = { status: trackedRules.has(rule) ? 'annotated' : 'no_positive_annotation', tp, fp, fn, tn, unknown,
      precision: tp + fp ? tp / (tp + fp) : null,
      recall: tp + fn ? tp / (tp + fn) : null,
      f1: 2 * tp + fp + fn ? 2 * tp / (2 * tp + fp + fn) : null };
  }
  for (const [fixture, result] of Object.entries(results)) {
    for (const finding of result.quality.findings) {
      for (const ref of finding.sourceReferences) {
        const file = samples[fixture][ref.path] || samples[fixture]['client/' + ref.path];
        sources.push(Boolean(file && ref.startLine >= 1 &&
          ref.startLine <= ref.endLine && ref.endLine <= file.split(/\r\n|\n|\r/).length));
      }
    }
  }
  return { method: 'Match rule, outcome and exact annotated path/start line; validate all finding ranges separately.',
    sources: { total: sources.length, valid: sources.filter(Boolean).length }, perRule,
    comparisons: Object.fromEntries(Object.entries(results).map(([name, result]) => [name, {
      compatibility: result.compatibility.status, stack: result.compatibility.stack, qualityStatus: result.quality.analysisStatus,
      issues: result.quality.findings.filter((item) => item.outcome === 'ISSUE_DETECTED').length,
      potential: result.quality.findings.filter((item) => item.outcome === 'POTENTIAL_ISSUE').length,
      controls: result.quality.findings.filter((item) => item.outcome === 'OBSERVED_CONTROL').length,
      reviewedUnknowns: result.quality.findings.filter((item) => item.outcome === 'PARTIAL_EVIDENCE').length
    }])) };
}

async function main() {
  const cache = path.join(os.homedir(), '.cache', 'mongodb-binaries');
  const binary = io.existsSync(cache) && io.readdirSync(cache).find((name) => /^mongod.*\.exe$/i.test(name) || /^mongod-[^-]+-[^-]+-\d/.test(name));
  await fs.mkdir(path.join(out, 'sample_outputs'), { recursive: true });
  await fs.mkdir(path.join(out, 'benchmarks'), { recursive: true });
  const db = await MongoMemoryServer.create(binary ? { binary: { systemBinary: path.join(cache, binary) } } : {});
  const limits = intakeLimits({});
  const results = {};
  try {
    await mongoose.connect(db.getUri());
    await Job.init();
    for (const [name, files] of Object.entries(samples)) {
      const result = await analyze(toZip(files), { type: 'zip' }, limits, () => {}, undefined, { quality: true });
      if (!result.quality.findings || JSON.stringify(result).includes(credential)) throw new Error('Invalid fixture result for ' + name);
      results[name] = result;
      await fs.writeFile(path.join(out, 'sample_outputs', name + '.json'), JSON.stringify(result, null, 2));
    }
    const { defect, clean } = samples;
    const variants = {
      complexity: { ...clean, 'server/calc.js': defect['server/calc.js'] },
      duplication: { ...clean, 'server/summary-a.js': defect['server/summary-a.js'], 'server/summary-b.js': defect['server/summary-b.js'] },
      'express4-reliability': { ...defect },
      'express5-reliability': { ...defect, 'server/package.json': defect['server/package.json'].replace(/"express"\s*:\s*"[^"]+"/, '"express":"^5.1.0"') },
      'security-positive': { ...clean, 'server/handlers/orders.js': defect['server/handlers/orders.js'] }
    };
    for (const [name, files] of Object.entries(variants)) {
      const result = await analyze(toZip(files), { type: 'zip' }, limits, () => {}, undefined, { quality: true });
      if (JSON.stringify(result).includes(credential)) throw new Error('Fixture redaction failed for ' + name);
      await fs.writeFile(path.join(out, 'sample_outputs', name + '.json'), JSON.stringify(result, null, 2));
    }
    await fs.writeFile(path.join(out, 'benchmarks', 'analytical-validation.json'), JSON.stringify(validation(results), null, 2));
    await fs.writeFile(path.join(out, 'sample_outputs', 'rule-registry.json'), JSON.stringify(RULES, null, 2));
    const measurements = [];
    const larger = { ...samples.defect };
    for (let i = 0; i < 150; i++) larger['server/quality-module-' + i + '.js'] =
      'export function group' + i + '(items) { return items.filter((entry) => entry.active && entry.count > ' + i + '); }';
    for (const [fixture, files] of Object.entries({ clean: samples.clean, defect: samples.defect, mean: samples.mean,
      workspace: samples.workspace, larger })) {
      const zip = toZip(files);
      for (let repetition = 0; repetition < 6; repetition++) {
        for (const quality of repetition % 2 ? [true, false] : [false, true]) {
          const start = performance.now();
          const rssBefore = process.memoryUsage().rss;
          const { quality: report, ...result } = await analyze(zip, { type: 'zip' }, limits, () => {}, undefined, { quality });
          const analyzeMs = rounded(performance.now() - start);
          const serialization = performance.now();
          const bytes = Buffer.byteLength(JSON.stringify({ result, report }));
          const serializeMs = rounded(performance.now() - serialization);
          const persistence = performance.now();
          await Job.create({ owner, title: fixture, source: { type: 'zip' }, state: 'INTELLIGENCE_READY', result,
            ...(report ? { quality: report } : {}) });
          measurements.push({
            fixture, quality, repetition, warmup: repetition === 0, analyzeMs, serializeMs,
            persistMs: rounded(performance.now() - persistence), totalMs: rounded(performance.now() - start),
            fileCount: result.coverage.selectedFiles, selectedBytes: result.manifest.selectedBytes,
            parseCalls: result.processing.parseCalls, intelligence: result.processing, qualityTiming: report?.processing || null,
            functions: report?.coverage?.functions ?? null, findings: report?.coverage?.findings ?? null,
            applicableRules: report?.coverage?.applicableRules ?? null, bytes,
            rssBefore, rssAfter: process.memoryUsage().rss
          });
        }
      }
    }
    await fs.writeFile(path.join(out, 'benchmarks', 'runs.json'), JSON.stringify({
      node: process.version, platform: process.platform, cpu: os.cpus()[0]?.model,
      warmups: 1, measured: 5, concurrency: 1, measurements
    }, null, 2));
    console.log('Quality benchmark completed: ' + measurements.length + ' paired-mode observations.');
  } finally {
    await mongoose.disconnect();
    await db.stop();
  }
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
