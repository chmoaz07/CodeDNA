const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { analyze } = require('../services/ProjectIntelligence/analyzer');
const { intakeLimits } = require('../services/ProjectIntelligence/policy');
const { corpus, toZip } = require('../tests/fixtures/phase2-corpus/projects');
const annotationsPath = path.resolve(__dirname, '../tests/fixtures/phase2-corpus/annotations.json');
const annotations = require(annotationsPath);
const {
  canonicalContentSha256,
  fileSha256,
  computePrecisionRecallF1,
  macroAverageMetrics,
  evaluateCaseWorkflows,
  evaluateCaseRelationships
} = require('./benchmarkMetrics');

const repoRoot = path.resolve(__dirname, '../../..');
const defaultOut = path.join(repoRoot, 'docs/evidence/phase-03/benchmarks/phase02-closed-current.json');

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] || 0;
}

async function evaluateCorpus(analyzerFn = analyze, outFile = defaultOut, label = 'current') {
  const limits = intakeLimits({});
  const cases = [];
  const workflowTotals = { tp: 0, fp: 0, fn: 0 };
  const identityRelTotals = { tp: 0, fp: 0, fn: 0 };
  let tripleMatchedTotal = 0;
  let tripleExpectedTotal = 0;
  let compatCorrect = 0;
  let fabricationCount = 0;
  let rangeValid = 0;
  let rangeTotal = 0;
  let unannotatedTotal = 0;

  for (const [id, spec] of Object.entries(annotations)) {
    const files = corpus[id];
    if (!files) throw new Error(`Missing corpus snapshot: ${id}`);
    const contentSha256 = canonicalContentSha256(files);
    const zipBuffer = toZip(files);
    const zipSha256 = crypto.createHash('sha256').update(zipBuffer).digest('hex');

    let result = await analyzerFn(zipBuffer, { type: 'zip' }, limits, () => {}, undefined, { quality: true });
    const durations = [];
    for (let i = 0; i < 3; i++) {
      const t0 = performance.now();
      result = await analyzerFn(zipBuffer, { type: 'zip' }, limits, () => {}, undefined, { quality: true });
      durations.push(Number((performance.now() - t0).toFixed(2)));
    }

    const compatOk = result.compatibility.status === spec.status && result.compatibility.stack === spec.stack;
    if (compatOk) compatCorrect++;

    const ents = new Map(result.entities.map((e) => [e.id, e]));
    for (const ent of result.entities) {
      rangeTotal++;
      const raw = files[ent.location.path];
      if (raw !== undefined && ent.location.startLine >= 1 && ent.location.endLine <= raw.split(/\r\n|\n|\r/).length &&
          ent.location.startLine <= ent.location.endLine) {
        rangeValid++;
      }
    }

    const wfEval = evaluateCaseWorkflows(result, spec, ents);
    const relEval = evaluateCaseRelationships(result, spec, ents);

    workflowTotals.tp += wfEval.metrics.tp;
    workflowTotals.fp += wfEval.metrics.fp;
    workflowTotals.fn += wfEval.metrics.fn;
    fabricationCount += wfEval.fabricationCount;

    identityRelTotals.tp += relEval.identityMetrics.tp;
    identityRelTotals.fp += relEval.identityMetrics.fp;
    identityRelTotals.fn += relEval.identityMetrics.fn;
    tripleMatchedTotal += relEval.relationTypeCoverage.matched;
    tripleExpectedTotal += relEval.relationTypeCoverage.total;
    unannotatedTotal += relEval.accounting.unannotatedAdditionalCount;

    cases.push({
      id,
      canonicalContentSha256: contentSha256,
      zipSha256,
      specSha256: crypto.createHash('sha256').update(JSON.stringify(spec)).digest('hex'),
      expectedCompatibility: { status: spec.status, stack: spec.stack },
      observedCompatibility: { status: result.compatibility.status, stack: result.compatibility.stack },
      compatibilityMatch: compatOk,
      coverage: result.coverage,
      medianDurationMs: median(durations),
      workflows: {
        ...wfEval.metrics,
        missedWorkflows: wfEval.missedWorkflows,
        unexpectedWorkflows: wfEval.unexpectedWorkflows
      },
      relationTypeCoverage: relEval.relationTypeCoverage,
      identityRelationships: {
        ...relEval.identityMetrics,
        accounting: relEval.accounting
      },
      qualityStatus: result.quality?.analysisStatus || null
    });
  }

  const probe = await analyzerFn(toZip(corpus['c01-clean-mern-shop']), { type: 'zip' }, intakeLimits({}));
  const report = {
    benchmarkVersion: 'codedna.phase2-corpus/2',
    label,
    measuredAt: new Date().toISOString(),
    analyzerVersion: probe.analyzerVersion,
    annotationsSha256: fileSha256(annotationsPath),
    corpusCount: cases.length,
    compatibilityAccuracy: Number((compatCorrect / cases.length).toFixed(4)),
    compatCorrect,
    fabricatedLinksCount: fabricationCount,
    sourceRangeValidity: { valid: rangeValid, total: rangeTotal, rate: rangeTotal ? Number((rangeValid / rangeTotal).toFixed(4)) : null },
    workflowMetrics: {
      micro: computePrecisionRecallF1(workflowTotals),
      macro: macroAverageMetrics(cases.map((c) => c.workflows))
    },
    relationTypeCoverage: {
      matched: tripleMatchedTotal,
      total: tripleExpectedTotal,
      rate: tripleExpectedTotal > 0 ? Number((tripleMatchedTotal / tripleExpectedTotal).toFixed(4)) : null
    },
    identityRelationMetrics: {
      micro: computePrecisionRecallF1(identityRelTotals),
      macro: macroAverageMetrics(cases.map((c) => c.identityRelationships)),
      unannotatedAdditionalEdgesTotal: unannotatedTotal
    },
    medianLatencyMsAcrossCorpus: median(cases.map((c) => c.medianDurationMs)),
    cases
  };

  if (outFile) {
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, JSON.stringify(report, null, 2) + '\n');
  }
  return report;
}

if (require.main === module) {
  const outArg = process.argv[2] ? path.resolve(process.argv[2]) : defaultOut;
  evaluateCorpus(analyze, outArg, 'current').then((report) => {
    console.log(JSON.stringify({
      label: report.label,
      annotationsSha256: report.annotationsSha256,
      compatCorrect: `${report.compatCorrect}/${report.corpusCount}`,
      workflowMicro: report.workflowMetrics.micro,
      workflowMacro: report.workflowMetrics.macro,
      relationTypeCoverage: report.relationTypeCoverage,
      identityRelationMicro: report.identityRelationMetrics.micro,
      identityRelationMacro: report.identityRelationMetrics.macro,
      unannotatedAdditionalEdgesTotal: report.identityRelationMetrics.unannotatedAdditionalEdgesTotal,
      fabricatedLinksCount: report.fabricatedLinksCount
    }, null, 2));
  }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { evaluateCorpus };
