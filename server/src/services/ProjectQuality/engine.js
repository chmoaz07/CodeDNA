
const { performance } = require('node:perf_hooks');
const { createHash } = require('node:crypto');
const { DIMENSIONS, RULES, OUTCOMES, POLICY } = require('./registry');
const { indexFacts } = require('./facts');
const { SCHEMA, ENGINE, MAX_FINDINGS, MAX_REFERENCES, assertQuality } = require('./contract');

const analyzers = {
  architecture: require('./architecture'), maintainability: require('./maintainability'),
  reliability: require('./reliability'), security: require('./security'), verification: require('./verification')
};
const LIMITS = Object.freeze({ nodes: 400_000, functions: 4500, events: 7000, findings: MAX_FINDINGS });
const elapsed = (start) => Math.round((performance.now() - start) * 100) / 100;
const severity = (rule, outcome) => ['OBSERVED_CONTROL', 'PARTIAL_EVIDENCE'].includes(outcome) ? 'INFORMATIONAL' : rule.severity;
const evidenceRef = ({ location, kind }) => ({ ...location, factKind: kind });

function resultFor(context, intelligence, options = {}) {
  const limits = { ...LIMITS };
  for (const [key, ceiling] of Object.entries(LIMITS)) {
    const configured = options[key];
    if (Number.isInteger(configured) && configured > 0) limits[key] = Math.min(ceiling, configured);
  }
  const relevant = intelligence.compatibility.status !== 'UNSUPPORTED';
  const begin = performance.now();
  const facts = relevant ? indexFacts(context, intelligence, limits) : { events: [], functions: [], visits: 0, truncated: false };
  const factIndexMs = elapsed(begin);
  const classified = new Map();
  const findings = [];
  const known = new Set();
  let truncated = facts.truncated;
  const metric = (key, title, value, denominator, unit, threshold = null) => ({
    key, title, value: denominator === 0 ? null : value, denominator, unit, threshold
  });
  const finish = (ruleId, outcome, metrics = [], unknown = 0) => {
    if (!RULES[ruleId] || !OUTCOMES.includes(outcome) || classified.has(ruleId)) throw new Error('Invalid quality rule outcome.');
    classified.set(ruleId, { outcome, metrics, unknown });
  };
  const issue = (ruleId, anchors, outcome, strength, description, recommendation, salt = '', measurement = null, secondary = []) => {
    const rule = RULES[ruleId];
    if (!anchors.length || anchors.some((anchor) => !rule?.anchorKinds.includes(anchor.kind))) throw new Error('Quality evidence is not applicable to its rule.');
    const primary = anchors[0];
    const findingId = 'qf_' + createHash('sha256').update(JSON.stringify([
      intelligence.snapshotId, ruleId, rule.version, primary.location, salt
    ])).digest('hex').slice(0, 24);
    if (known.has(findingId)) return;
    if (findings.length >= limits.findings) { truncated = true; return; }
    known.add(findingId);
    const refs = new Map(anchors.map((anchor) => [JSON.stringify(evidenceRef(anchor)), evidenceRef(anchor)]));
    findings.push({
      findingId, ruleId, ruleVersion: rule.version, dimension: rule.dimension, title: rule.name, outcome,
      severity: severity(rule, outcome), evidenceStrength: strength, description, recommendation, measurement,
      sourceReferences: [...refs.values()].slice(0, MAX_REFERENCES),
      intelligenceEvidenceIds: [...new Set(anchors.map((anchor) => anchor.intelligenceId).filter(Boolean))].slice(0, MAX_REFERENCES),
      secondaryDimensions: [...new Set(secondary.filter((dimension) => dimension !== rule.dimension))],
      evidenceOmitted: Math.max(0, refs.size - MAX_REFERENCES)
    });
  };
  const dimensionMs = {};
  const eventIndex = new Map();
  for (const fact of facts.events) {
    if (!eventIndex.has(fact.kind)) eventIndex.set(fact.kind, []);
    eventIndex.get(fact.kind).push(fact);
  }
  if (relevant) {
    for (const [name, analyzer] of Object.entries(analyzers)) {
      const start = performance.now();
      analyzer({ facts, intelligence, metric, finish, issue, select: (kind) => eventIndex.get(kind) || [] });
      dimensionMs[name] = elapsed(start);
    }
  }
  const unparsed = intelligence.coverage.parseEligible - intelligence.coverage.parsed;
  const incomplete = unparsed > 0 || truncated || intelligence.compatibility.status !== 'SUPPORTED';
  const ruleResults = Object.entries(RULES).map(([ruleId, rule]) => {
    const result = classified.get(ruleId) || { outcome: 'NOT_APPLICABLE', metrics: [], unknown: 0 };
    return { ruleId, dimension: rule.dimension, version: rule.version, ...result,
      outcome: incomplete && result.outcome === 'PASS' &&
        !(['1.3.0','1.3.1'].includes(intelligence.analyzerVersion)&&!unparsed&&!truncated&&['maintainability','verification'].includes(rule.dimension))
        ? 'PARTIAL_EVIDENCE' : result.outcome };
  });
  const dimensions = Object.entries(DIMENSIONS).map(([id, label]) => {
    const rules = ruleResults.filter((item) => item.dimension === id);
    const rows = findings.filter((item) => item.dimension === id);
    return {
      id, label, applicableRules: rules.filter((item) => item.outcome !== 'NOT_APPLICABLE').length,
      evaluatedRules: rules.filter((item) => !['NOT_ASSESSED', 'NOT_APPLICABLE'].includes(item.outcome)).length,
      issueCount: rows.filter((item) => item.outcome === 'ISSUE_DETECTED').length,
      potentialCount: rows.filter((item) => item.outcome === 'POTENTIAL_ISSUE').length,
      observedControls: rows.filter((item) => item.outcome === 'OBSERVED_CONTROL').length,
      unknownConditions: rules.reduce((sum, item) => sum + item.unknown, 0),
      unassessedRules: rules.filter((item) => item.outcome === 'NOT_ASSESSED').length,
      rubricReadiness: 'review_required'
    };
  });
  const limitations = [
    'Source observations do not verify runtime behavior, test success, coverage, security or an academic grade.',
    'Unsupported constructs and dynamic behavior can leave applicable properties unresolved.'
  ];
  if (unparsed) limitations.push('Some eligible source files were skipped, recovered or could not be parsed.');
  if (truncated) limitations.push('A bounded processing or finding limit was reached. Published observations are incomplete.');
  if (relevant && intelligence.compatibility.status !== 'SUPPORTED') limitations.push('Quality observations apply only to available source. Full-stack compatibility is unresolved or partial.');
  const result = {
    schemaVersion: SCHEMA, engineVersion: ENGINE, rulePolicyVersion: POLICY, snapshotId: intelligence.snapshotId,
    intelligenceSchemaVersion: intelligence.schemaVersion, intelligenceAnalyzerVersion: intelligence.analyzerVersion,
    analysisStatus: !relevant ? 'NOT_APPLICABLE' : incomplete ? 'PARTIAL' : 'READY',
    dimensions, ruleResults, findings, limitations,
    coverage: { functions: facts.functions.length, factsVisited: facts.visits, parsedFiles: intelligence.coverage.parsed,
      parseEligible: intelligence.coverage.parseEligible, findings: findings.length, truncated,
      applicableRules: ruleResults.filter((item) => item.outcome !== 'NOT_APPLICABLE').length,
      unknownConditions: dimensions.reduce((sum, item) => sum + item.unknownConditions, 0)
    }
  };
  const validation = performance.now();
  assertQuality(result, intelligence);
  result.processing = { factIndexMs, dimensionMs, qualityMs: elapsed(begin), validationMs: elapsed(validation) };
  return result;
}

module.exports = { resultFor, LIMITS };
