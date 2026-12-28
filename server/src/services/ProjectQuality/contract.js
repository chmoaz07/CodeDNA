
const { BSON } = require('mongoose').mongo;
const { RULES, DIMENSIONS, OUTCOMES, SEVERITIES, STRENGTHS, POLICY } = require('./registry');
const SCHEMA = 'codedna.quality/1';
const ENGINE = '2.1.0';
const LIMIT = 512 * 1024;
const MAX_FINDINGS = 220;
const MAX_REFERENCES = 8;
const STORAGE_STATUSES = ['READY', 'PARTIAL', 'NOT_APPLICABLE', 'FAILED'];

function assertQuality(record, intelligence) {
  const need = (condition) => { if (!condition) throw new Error('Quality result validation failed.'); };
  const text = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max;
  const count = (value) => Number.isInteger(value) && value >= 0 && value <= 2_000_000;
  const amount = (value) => value === null || (Number.isFinite(value) && value >= 0 && value <= 2_000_000);
  const source = new Map(intelligence.manifest.files.map((file) => [file.path, file.lines]));
  const ids = new Set(intelligence.entities.map((entity) => entity.id));
  need(record.schemaVersion === SCHEMA && record.engineVersion === ENGINE && record.rulePolicyVersion === POLICY &&
    record.intelligenceSchemaVersion === intelligence.schemaVersion && record.intelligenceAnalyzerVersion === intelligence.analyzerVersion &&
    record.snapshotId === intelligence.snapshotId && STORAGE_STATUSES.includes(record.analysisStatus));
  need(Array.isArray(record.findings) && record.findings.length <= MAX_FINDINGS);
  const seen = new Set();
  for (const finding of record.findings) {
    const rule = RULES[finding.ruleId];
    need(rule && rule.version === finding.ruleVersion && rule.dimension === finding.dimension);
    need(/^qf_[a-f0-9]{24}$/.test(finding.findingId) && !seen.has(finding.findingId));
    seen.add(finding.findingId);
    need(OUTCOMES.includes(finding.outcome) && SEVERITIES.includes(finding.severity) && STRENGTHS.includes(finding.evidenceStrength));
    need(text(finding.title, 128) && text(finding.description, 384) && text(finding.recommendation, 384));
    need(Array.isArray(finding.sourceReferences) && finding.sourceReferences.length >= 1 && finding.sourceReferences.length <= MAX_REFERENCES);
    for (const ref of finding.sourceReferences) {
      need(source.has(ref.path) && count(ref.startLine) && count(ref.endLine) && ref.startLine >= 1 &&
        ref.startLine <= ref.endLine && ref.endLine <= source.get(ref.path) && rule.anchorKinds.includes(ref.factKind));
    }
    need(Array.isArray(finding.intelligenceEvidenceIds) && finding.intelligenceEvidenceIds.length <= MAX_REFERENCES &&
      finding.intelligenceEvidenceIds.every((id) => ids.has(id)));
    need(Array.isArray(finding.secondaryDimensions) && finding.secondaryDimensions.every((name) => Object.hasOwn(DIMENSIONS, name)));
    if (finding.measurement) need(count(finding.measurement.value) && count(finding.measurement.threshold) && text(finding.measurement.unit, 48));
  }
  need(Array.isArray(record.ruleResults) && record.ruleResults.length === Object.keys(RULES).length);
  const ruleIds = new Set();
  for (const row of record.ruleResults) {
    const rule = RULES[row.ruleId];
    need(rule && !ruleIds.has(row.ruleId) && row.dimension === rule.dimension && row.version === rule.version &&
      OUTCOMES.includes(row.outcome) && count(row.unknown));
    ruleIds.add(row.ruleId);
    need(Array.isArray(row.metrics) && row.metrics.length <= 12);
    for (const metric of row.metrics) {
      need(text(metric.key, 64) && text(metric.title, 120) && text(metric.unit, 48) &&
        amount(metric.value) && amount(metric.denominator) && amount(metric.threshold) &&
        (metric.value === null || metric.denominator === null || metric.value <= metric.denominator));
    }
  }
  need(Array.isArray(record.dimensions) && record.dimensions.length === Object.keys(DIMENSIONS).length &&
    new Set(record.dimensions.map((item) => item.id)).size === Object.keys(DIMENSIONS).length &&
    record.dimensions.every((item) => Object.hasOwn(DIMENSIONS, item.id) && count(item.evaluatedRules) &&
      count(item.issueCount) && count(item.unknownConditions)));
  need(Array.isArray(record.limitations) && record.limitations.length <= 16 && record.limitations.every((detail) => text(detail, 384)));
  need(record.coverage && ['functions', 'factsVisited', 'findings', 'parsedFiles', 'parseEligible', 'unknownConditions', 'applicableRules']
    .every((key) => count(record.coverage[key])));
  need(record.coverage.findings === record.findings.length && typeof record.coverage.truncated === 'boolean');
  need(BSON.calculateObjectSize(record) <= LIMIT);
  return record;
}

module.exports = { SCHEMA, ENGINE, LIMIT, MAX_FINDINGS, MAX_REFERENCES, STORAGE_STATUSES, assertQuality };
