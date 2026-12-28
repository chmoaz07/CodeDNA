const { createHash } = require('node:crypto');
const { assertEvidence, SCHEMA, ANALYZER } = require('../ProjectIntelligence/analyzer');
const { intakeLimits, VERSION: INTAKE } = require('../ProjectIntelligence/policy');
const { assertQuality, ENGINE } = require('../ProjectQuality/contract');
const { DIMENSIONS } = require('../ProjectQuality/registry');
const { rubric, mapping } = require('./policy');
const { VERSION: SCOPED_POLICY, absenceSupported } = require('./scopedQuality');

const METRICS = {
  'ARC-01': 'cycle_participants cycle_groups runtime_edges type_only',
  'ARC-02': 'linked_workflows endpoint_links handler_links external_requests',
  'ARC-03': 'multi_role_modules concentrated_modules',
  'MNT-01': 'eligible_functions complexity_mean complexity_median complexity_max complexity_1_5 complexity_6_20 above_complexity',
  'MNT-02': 'above_depth depth_max',
  'MNT-03': 'duplicate_groups duplicate_copies excluded_small_or_nested',
  'REL-01': 'express5_handlers explicit_handlers unresolved_handlers',
  'REL-02': 'locally_or_framework_handled database_operations catch_presence_only',
  'REL-03': 'empty_catches http_error_responses error_middleware',
  'REL-04': 'request_input_reads validation_calls reader_handlers validator_in_reader',
  'SEC-01': 'sensitive_occurrences',
  'SEC-02': 'authentication_controls',
  'SEC-03': 'ownership_predicates role_predicates',
  'SEC-04': 'direct_untransformed_inputs',
  'SEC-05': 'review_api_occurrences direct_input_sites',
  'VER-01': 'test_cases assertions enabled_body_assertions suites setup mocks skipped_tests todo_tests',
  'VER-02': 'test_source_links application_imports',
  'VER-03': 'documented_install documented_run',
  'VER-04': 'example_keys environment_reads startup_script_keys'
};
const fields = (object, keys) => object && Object.keys(object).every((key) => keys.includes(key));
const hash = (input) => createHash('sha256').update(JSON.stringify(input)).digest('hex');

function assertSnapshot(intelligence, quality) {
  const check = (valid) => { if (!valid) throw new Error('Invalid assessment evidence.'); };
  check(intelligence.schemaVersion === SCHEMA && [ANALYZER,'1.2.0','1.1.0'].includes(intelligence.analyzerVersion) &&
    intelligence.policyVersion === INTAKE && /^snap_[a-f0-9]{64}$/.test(intelligence.snapshotId));
  assertEvidence(intelligence, intakeLimits({}));
  assertQuality(quality, intelligence);
  check(fields(quality, ['schemaVersion', 'engineVersion', 'rulePolicyVersion', 'intelligenceSchemaVersion',
    'intelligenceAnalyzerVersion', 'snapshotId', 'analysisStatus', 'findings', 'dimensions', 'ruleResults', 'limitations', 'coverage', 'processing']));
  const manifest = intelligence.manifest.files;
  const digest = hash(manifest.map(({ path, hash: fileHash }) => [path, fileHash]));
  const expectedId = createHash('sha256').update([SCHEMA, intelligence.analyzerVersion, INTAKE, digest].join(':')).digest('hex');
  const parsed = manifest.filter((row) => row.parseStatus === 'parsed').length;
  const eligible = manifest.filter((row) => row.parseStatus !== 'not_applicable').length;
  check(intelligence.sourceIdentity.analyzedContentHash === digest && intelligence.snapshotId === 'snap_' + expectedId &&
    intelligence.entities.every((entity) => entity.snapshotId === intelligence.snapshotId && /^ev_[a-f0-9]{24}$/.test(entity.id)));
  check(quality.coverage.parsedFiles === parsed && quality.coverage.parseEligible === eligible &&
    intelligence.coverage.parsed === parsed && intelligence.coverage.parseEligible === eligible);
  if (quality.analysisStatus === 'READY') check(parsed === eligible && !quality.coverage.truncated && intelligence.compatibility.status === 'SUPPORTED');
  const validOutcomes = ['ISSUE_DETECTED', 'POTENTIAL_ISSUE', 'OBSERVED_CONTROL', 'PARTIAL_EVIDENCE'];
  for (const row of quality.ruleResults) {
    const allowed = METRICS[row.ruleId].split(' ');
    check(fields(row, ['ruleId', 'dimension', 'version', 'outcome', 'metrics', 'unknown']) &&
      (row.metrics.length === allowed.length || row.outcome === 'NOT_APPLICABLE' && row.metrics.length === 0) &&
      new Set(row.metrics.map((metric) => metric.key)).size === row.metrics.length &&
      row.metrics.every((metric) => allowed.includes(metric.key) &&
        fields(metric, ['key', 'title', 'value', 'denominator', 'unit', 'threshold']) &&
        (metric.denominator !== 0 || metric.value === null)));
  }
  const ledger = new Map(quality.ruleResults.map((row) => [row.ruleId, row]));
  for (const finding of quality.findings) {
    check(validOutcomes.includes(finding.outcome) &&
      !['NOT_APPLICABLE', 'NOT_ASSESSED', 'PASS'].includes(ledger.get(finding.ruleId).outcome) &&
      fields(finding, ['findingId', 'ruleId', 'ruleVersion', 'dimension', 'title', 'outcome', 'severity', 'evidenceStrength',
        'description', 'recommendation', 'measurement', 'sourceReferences', 'intelligenceEvidenceIds', 'secondaryDimensions', 'evidenceOmitted']) &&
      finding.sourceReferences.every((entry) => fields(entry, ['path', 'startLine', 'endLine', 'factKind'])));
  }
  let applicable = 0;
  let unknown = 0;
  for (const dimension of quality.dimensions) {
    const rows = quality.ruleResults.filter((row) => row.dimension === dimension.id);
    const findings = quality.findings.filter((row) => row.dimension === dimension.id);
    const expected = {
      label: DIMENSIONS[dimension.id], applicableRules: rows.filter((row) => row.outcome !== 'NOT_APPLICABLE').length,
      evaluatedRules: rows.filter((row) => !['NOT_APPLICABLE', 'NOT_ASSESSED'].includes(row.outcome)).length,
      unassessedRules: rows.filter((row) => row.outcome === 'NOT_ASSESSED').length,
      issueCount: findings.filter((row) => row.outcome === 'ISSUE_DETECTED').length,
      potentialCount: findings.filter((row) => row.outcome === 'POTENTIAL_ISSUE').length,
      observedControls: findings.filter((row) => row.outcome === 'OBSERVED_CONTROL').length,
      unknownConditions: rows.reduce((n, row) => n + row.unknown, 0), rubricReadiness: 'review_required'
    };
    check(fields(dimension, ['id', ...Object.keys(expected)]) &&
      Object.entries(expected).every(([key, value]) => dimension[key] === value));
    applicable += expected.applicableRules;
    unknown += expected.unknownConditions;
  }
  check(quality.coverage.applicableRules === applicable && quality.coverage.unknownConditions === unknown);
  return { intelligence, quality };
}

const ELIGIBLE = 'ELIGIBLE_FOR_PROVISIONAL_RECOMMENDATION';
const PARTIAL_POLICY='codedna.assessment-evidence/3';
const criterionRows = rubric.criteria.filter((row) => row.pillar === 'PROJECT_QUALITY');

function readiness(intelligence, quality, evidencePolicy) {
  const base = !quality ? 'INSUFFICIENT_EVIDENCE' : quality.analysisStatus === 'FAILED' ? 'FAILED' :
    quality.analysisStatus === 'NOT_APPLICABLE' ? 'NOT_APPLICABLE' :
    quality.engineVersion !== ENGINE || quality.analysisStatus !== 'READY' ? 'INSUFFICIENT_EVIDENCE' : null;
  if (!base) assertSnapshot(intelligence, quality);
  const ledger = new Map((quality?.ruleResults || []).map((row) => [row.ruleId, row]));
  const value = (rule, key) => ledger.get(rule)?.metrics.find((item) => item.key === key)?.value ?? 0;
  const sufficient = {
    'PQ-01': () => value('ARC-02', 'linked_workflows') > 0 && (evidencePolicy===PARTIAL_POLICY || value('ARC-02', 'linked_workflows') === value('ARC-02', 'endpoint_links')),
    'PQ-02': () => value('MNT-01', 'eligible_functions') >= 3 &&
      intelligence.manifest.files.filter((item) => item.category === 'application' && item.parseStatus === 'parsed').length >= 2,
    'PQ-03': () => value('REL-02', 'locally_or_framework_handled') > 0 &&
      (value('REL-01', 'express5_handlers') + value('REL-01', 'explicit_handlers') + value('REL-03', 'http_error_responses')) > 0,
    'PQ-04': () => false,
    'PQ-05': () => value('VER-01', 'enabled_body_assertions') > 0 && value('VER-02', 'test_source_links') > 0 &&
      (value('VER-03', 'documented_run') + value('VER-04', 'example_keys')) > 0
  };
  return criterionRows.map((criterion) => {
    const rules = Object.values(mapping).filter((row) => row.criterionId === criterion.id).map((row) => row.ruleId);
    const boundedMaintainability=evidencePolicy===PARTIAL_POLICY&&quality?.analysisStatus==='PARTIAL'&&
      quality.engineVersion===ENGINE&&!quality.coverage.truncated&&intelligence?.compatibility.reasonCodes.includes('INTEGRATION_UNRESOLVED')&&
      intelligence.coverage.parseEligible===intelligence.coverage.parsed&&criterion.id==='PQ-02';
    if(boundedMaintainability)assertSnapshot(intelligence,quality);
    const positive = (!base||boundedMaintainability) && sufficient[criterion.id]();
    const absence = !base && !positive && [SCOPED_POLICY,PARTIAL_POLICY].includes(evidencePolicy) && absenceSupported(intelligence, quality, criterion.id);
    const status = (!positive&&base) || (criterion.id === 'PQ-04' ? 'REVIEW_REQUIRED' :
      absence || positive ? ELIGIBLE : 'INSUFFICIENT_EVIDENCE');
    const reason = quality?.engineVersion && quality.engineVersion !== ENGINE
      ? 'This snapshot predates the current evidence policy. Submit source again for recommendations.'
      : absence ? 'The selected source provides bounded evidence of weak implementation. Review the affected scope and anchor.'
        : status === ELIGIBLE ? 'Minimum static evidence is available. Review scope and the chosen anchor before approval.'
        : criterion.minimumEvidence;
    return { criterionId: criterion.id, status, reason, evidenceOfWeakImplementation: absence,
      maximumSupportedLevel: absence ? 2 : boundedMaintainability || (evidencePolicy===PARTIAL_POLICY&&criterion.id==='PQ-01'&&value('ARC-02','linked_workflows')!==value('ARC-02','endpoint_links')) ? 3 : 4, relevantRules: rules,
      unresolvedRules: rules.filter((id) => ['PARTIAL_EVIDENCE', 'NOT_ASSESSED'].includes(ledger.get(id)?.outcome)) };
  });
}
module.exports = { PARTIAL_POLICY,assertSnapshot, readiness, METRICS, ELIGIBLE, fields, hash };

