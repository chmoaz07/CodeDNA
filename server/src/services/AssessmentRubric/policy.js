const { RULES, DIMENSIONS } = require('../ProjectQuality/registry');

const VERSION = 'codedna.assessment-rubric/3.0.0';
const SCALE = Object.freeze([0, 1, 2, 3, 4]);
const REFERENCES = {
  quality: 'https://www.iso.org/standard/78176.html',
  interview: 'https://www.opm.gov/policy-data-oversight/assessment-and-selection/structured-interviews/',
  comprehension: 'https://doi.org/10.1145/1404520.1404535',
  understanding: 'https://doi.org/10.1016/C2013-0-10375-3'
};
const quality = [
  ['architecture', 'Architecture and integration', 'Coherent responsibilities and representative cross-layer interactions.', [
    'Source shows an essential workflow cannot connect its required layers within the assessed scope.',
    'Some responsibilities are visible, but supported issues materially obstruct the examined workflow.',
    'A representative workflow connects its major layers, with meaningful structure or linkage gaps.',
    'Representative workflows and module relationships support coherent application boundaries with limited concerns.',
    'Multiple representative interactions and module relationships consistently support clear responsibilities and integration.'
  ], 'A resolved internal workflow plus its linked endpoint and handler; review completeness across workflows.'],
  ['maintainability', 'Maintainability', 'Understandable and changeable implementation across sampled application functions.', [
    'Corroborated source evidence shows that pervasive structure materially obstructs essential changes.',
    'Several representative functions show substantial, recurring control-flow or duplication concerns.',
    'The sampled implementation is understandable in parts and contains meaningful concentration or repetition.',
    'The sampled functions are generally tractable, with isolated and explainable trade-offs.',
    'Representative source across modules corroborates readily understandable control flow and limited substantial duplication.'
  ], 'A measured sample of application functions spanning multiple source locations.'],
  ['reliability', 'Reliability', 'Applicable source-supported failure handling and defensive implementation.', [
    'Source establishes that essential sampled failure paths discard errors without meaningful handling.',
    'Multiple applicable operations have significant unresolved or unsupported handling and corroborated local issues.',
    'Some applicable failure paths have supported handling; important cases still require attention.',
    'Most representative paths show corroborated propagation or responses, with bounded unresolved cases.',
    'Representative operation, error-response and input-handling evidence corroborates the applicable failure paths.'
  ], 'Linked operations, a corroborating propagation or response signal, and explicit unresolved boundaries.'],
  ['security', 'Security', 'Static security controls and risk within the supported, applicable source scope.', [
    'Separately corroborated evidence shows an essential applicable static control is absent or bypassed.',
    'Several material supported concerns weaken applicable boundaries.',
    'Some applicable controls are supported; material scope or confirmed concerns remain.',
    'Representative applicable boundaries have supported controls, with limited unresolved evidence.',
    'Corroborated static evidence covers representative applicable boundaries, and access scope is explicitly established.'
  ], 'Access policy and representative applicable boundaries require human confirmation; a single control or risk signal is insufficient.'],
  ['verification', 'Verification and readiness', 'Static test relevance and reproducibility guidance for the submitted scope.', [
    'Sufficiently complete source and documentation show essential verification and setup evidence is missing.',
    'Only fragments of setup or verification are visible, with few useful witnessed assertions.',
    'An enabled test with an assertion or linked setup evidence provides partial reproducibility support.',
    'Linked enabled tests, substantive assertions and usable setup guidance cover representative targets.',
    'Multiple meaningful source-linked checks and complete instructions corroborate repeatable setup within the reviewed scope.'
  ], 'Enabled test-body assertions and linked application targets, plus setup or configuration evidence.']
];
const understanding = [
  ['Project understanding', 'Explains project purpose, intended users and ordinary use.', [
    'Provides an explanation contradicted by the confirmed project purpose.',
    'Gives a fragment of the purpose without explaining a recognizable use.',
    'Identifies the purpose and partially explains a representative user action.',
    'Explains the purpose and normal use with a minor gap.',
    'Clearly and accurately explains the purpose and a representative use in their own words.'
  ]],
  ['Architecture and technologies', 'Explains the roles of the actual frontend, backend and data technologies.', [
    'Assigns essential technology responsibilities incorrectly.',
    'Names some technologies without connecting them to actual responsibilities.',
    'Connects some technologies to their responsibilities with an important gap.',
    'Connects the main layers and responsibilities with a minor omission.',
    'Accurately explains how the applicable layers cooperate and what each technology does.'
  ]],
  ['Functional workflow', 'Traces a representative project feature from a user action through applicable layers.', [
    'Describes a path contradicted by the confirmed workflow.',
    'Names a feature but supplies little correct sequence.',
    'Traces some interactions and misses an important step.',
    'Traces the main path accurately with a minor omission.',
    'Explains the relevant action, processing and outcome accurately end to end.'
  ]],
  ['Implementation understanding', 'Explains an actual implementation decision and its practical rationale.', [
    'Contradicts the essential behavior of the implementation.',
    'Identifies a component or behavior without explaining its role.',
    'Explains the main behavior but leaves a meaningful gap in the rationale.',
    'Explains the actual approach and its practical reason with a minor omission.',
    'Accurately explains the chosen approach and why it serves the relevant feature.'
  ]],
  ['Problem-solving and modification', 'Reasonably explains how to diagnose a practical failure or make a small change.', [
    'Suggests an action incompatible with the project or failure.',
    'Suggests a generic action with little connection to the relevant component.',
    'Identifies a plausible starting point with an incomplete diagnosis or change.',
    'Proposes a sound project-specific approach with a minor omitted check.',
    'Proposes an accurate, feasible project-specific approach and explains how to check the outcome.'
  ]]
];
const criteria = [
  ...quality.map(([dimension, name, construct, anchors, minimumEvidence], i) => ({
    id: 'PQ-0' + (i + 1), pillar: 'PROJECT_QUALITY', dimension, name, construct, anchors, minimumEvidence,
    evidenceTypes: ['validated_snapshot', 'mapped_metrics', 'eligible_findings', 'authorized_human_review'],
    excludedEvidence: ['project_size', 'legacy_marks', 'model_confidence', 'runtime_claims'],
    applicability: 'Assess only the applicable source boundary; unresolved opportunity coverage requires review.',
    sufficiency: 'Require scoped evidence independently of quality processing completion.',
    limitation: 'Static evidence covers supported source patterns. Runtime behavior was not tested.',
    reviewRequired: true, maxMarks: 10, references: [REFERENCES.quality]
  })),
  ...understanding.map(([name, construct, anchors], i) => ({
    id: 'DU-0' + (i + 1), pillar: 'DEVELOPER_UNDERSTANDING', name, construct, anchors, maxMarks: 10,
    minimumEvidence: 'An attributable completed participant response and validated project-specific concept anchors.',
    evidenceTypes: ['project_grounded_question', 'participant_response', 'authorized_human_review'],
    excludedEvidence: ['answer_length', 'accent', 'grammar', 'keyword_counts', 'ai_assistance'],
    applicability: 'Use comparable, project-specific opportunities to demonstrate understanding.',
    sufficiency: 'A complete accurate basic explanation may achieve Level 4; Phase 3 leaves these criteria pending.',
    limitation: 'Assesses demonstrated understanding for sampled tasks.',
    reviewRequired: true, references: [REFERENCES.interview, REFERENCES.comprehension, REFERENCES.understanding]
  }))
];
function validatePolicy(policy) {
  const { version, criteria: rows } = policy;
  const unique = new Set(rows.map((item) => item.id));
  if (version !== VERSION || rows.length !== 10 || unique.size !== 10 ||
      ['PQ', 'DU'].some((prefix) => SCALE.some((level) => !unique.has(prefix + '-0' + (level + 1)))) ||
      new Set(rows.filter((item) => item.pillar === 'PROJECT_QUALITY').map((item) => item.dimension)).size !== Object.keys(DIMENSIONS).length ||
      rows.some((item) => item.maxMarks !== 10 || item.anchors.length !== 5 ||
        item.anchors.some((anchor) => typeof anchor !== 'string' || anchor.length < 12) ||
        item.pillar !== (item.id.startsWith('PQ') ? 'PROJECT_QUALITY' : 'DEVELOPER_UNDERSTANDING') ||
        (item.id.startsWith('PQ') && !Object.hasOwn(DIMENSIONS, item.dimension)))) throw new Error('Invalid assessment rubric.');
  return policy;
}
function deepFreeze(value) {
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) deepFreeze(item);
    Object.freeze(value);
  }
  return value;
}
const rubric = deepFreeze(validatePolicy({ version: VERSION, maxMarks: 100, criteria }));
const byId = deepFreeze(Object.fromEntries(criteria.map((item) => [item.id, item])));
const ADVISORY = new Set(['ARC-03', 'SEC-05']);
const CORROBORATING = new Set(['REL-01', 'REL-02', 'REL-04', 'SEC-01', 'SEC-02', 'SEC-03', 'SEC-04', 'VER-01', 'VER-03', 'VER-04']);
const mapping = deepFreeze(Object.fromEntries(Object.entries(RULES).map(([ruleId, rule]) => [ruleId, {
  criterionId: criteria.find((item) => item.dimension === rule.dimension).id,
  ruleId, version: rule.version,
  usage: ADVISORY.has(ruleId) ? 'ADVISORY_ONLY' : CORROBORATING.has(ruleId) ? 'CORROBORATING_EVIDENCE' : 'DIRECT_EVIDENCE',
  outcomes: ['ISSUE_DETECTED', 'OBSERVED_CONTROL', 'POTENTIAL_ISSUE', 'PARTIAL_EVIDENCE'],
  requiredAnchors: rule.anchorKinds, scope: rule.frameworks, limitations: rule.limitations,
  abstain: 'Abstain when required applicable source is unavailable or a material contradiction cannot be resolved.',
  review: 'Review observed controls, heuristic outcomes and completeness before approving any level.'
}])));
module.exports = { rubric, byId, mapping, VERSION, SCALE, validatePolicy };

