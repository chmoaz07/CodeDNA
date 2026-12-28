const { RULES, SEVERITIES, STRENGTHS } = require('./registry');

// A display order for evaluator review. Assessment criteria and scores are independent.
const reviewOutcomes = ['ISSUE_DETECTED', 'POTENTIAL_ISSUE'];
const practicalOrder = ['security', 'reliability', 'architecture', 'maintainability', 'verification'];
const isReviewFinding = ({ outcome }) => reviewOutcomes.includes(outcome);
const groupKey = ({ ruleId, outcome }) => ruleId + ':' + outcome;
const order = (values, value) => values.includes(value) ? values.indexOf(value) : values.length;

function compareReviewFindings(a, b) {
  return order(SEVERITIES, a.severity) - order(SEVERITIES, b.severity) ||
    order(STRENGTHS, a.evidenceStrength) - order(STRENGTHS, b.evidenceStrength) ||
    order(reviewOutcomes, a.outcome) - order(reviewOutcomes, b.outcome) ||
    order(practicalOrder, a.dimension) - order(practicalOrder, b.dimension) ||
    a.findingId.localeCompare(b.findingId);
}

const impacts = {
  'ARC-01': 'Mutually dependent modules make initialization and isolated changes harder to reason about.',
  'ARC-02': 'A connected path lets the evaluator trace a user action through the API and persistence layer.',
  'ARC-03': 'Knowing which modules carry several responsibilities helps target the review of future changes.',
  'MNT-01': 'More decision paths mean more cases to consider when changing or testing the function.',
  'MNT-02': 'Deeply nested conditions make it harder to see which inputs reach each outcome.',
  'MNT-03': 'Copied logic can drift when a fix is applied in only one place.',
  'REL-01': 'Forwarding failures lets Express produce a controlled response when asynchronous work fails.',
  'REL-02': 'Handling failed database and network calls helps the caller receive a predictable outcome.',
  'REL-03': 'A visible failure response gives callers a way to recover or report an error.',
  'REL-04': 'Server-side checks can reject unsuitable data before the handler acts on it.',
  'SEC-01': 'Sensitive values in source can travel with repository copies and build artifacts.',
  'SEC-02': 'Identity checks help establish who is making a request.',
  'SEC-03': 'Ownership and role checks help constrain which records or actions a caller can access.',
  'SEC-04': 'Reviewing how request data reaches a database filter helps confirm the allowed query shape.',
  'SEC-05': 'Reviewing sensitive API boundaries helps confirm that data stays in its intended role.',
  'VER-01': 'Assertions show which outcomes the authors intended to verify.',
  'VER-02': 'Tests that import project modules give a reviewer a starting point for checking feature coverage.',
  'VER-03': 'Reproducible setup instructions make an independent demonstration easier.',
  'VER-04': 'Declared configuration helps an evaluator prepare the required environment.'
};

function reviewBrief(findings, ruleResults) {
  const [priority] = findings.filter(isReviewFinding).sort(compareReviewFindings);
  const [control] = findings.filter(item => item.outcome === 'OBSERVED_CONTROL').sort(compareReviewFindings);
  const checked = ruleResults.find(rule => rule.outcome === 'PASS' && RULES[rule.ruleId]);
  const summarize = finding => finding ? {
    findingId: finding.findingId,
    ruleId: finding.ruleId,
    title: finding.title,
    outcome: finding.outcome,
    description: finding.description,
    impact: impacts[finding.ruleId],
    action: finding.recommendation
  } : null;
  return {
    strength: summarize(control) || (checked ? { ruleId: checked.ruleId, title: RULES[checked.ruleId].name, outcome: checked.outcome } : null),
    priority: summarize(priority)
  };
}

const guidance = Object.fromEntries(Object.entries(RULES).map(([id, rule]) =>
  [id, { title: rule.name, impact: impacts[id], limitation: rule.limitations }]));

module.exports = { compareReviewFindings, groupKey, guidance, impacts, isReviewFinding, reviewBrief };
