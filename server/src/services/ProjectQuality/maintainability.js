
const crypto = require('node:crypto');
const { VISITOR_KEYS } = require('@babel/types');
const { RULES } = require('./registry');

function fingerprint(node, minimum) {
  if (!node?.body || node.body.type !== 'BlockStatement' || node.body.body.length < 4) return null;
  const hash = crypto.createHash('sha256');
  const tasks = [node.body];
  let count = 0;
  while (tasks.length) {
    const current = tasks.pop();
    if (typeof current === 'string') { hash.update(current); continue; }
    if (++count > 800 || /Function|Method|Class/.test(current.type)) return null;
    hash.update(JSON.stringify([current.type, current.name, current.value, current.operator, current.computed, current.optional]));
    for (const edge of [...(VISITOR_KEYS[current.type] || [])].reverse()) {
      const children = [current[edge]].flat().filter(Boolean);
      tasks.push(']' + edge);
      tasks.push(...children.reverse());
      tasks.push('[' + edge);
    }
  }
  return count >= minimum ? hash.digest('hex') : null;
}

const round = (value) => Math.round(value * 100) / 100;

module.exports = function maintainability({ facts, issue, finish, metric }) {
  const functions = facts.functions;
  const n = functions.length;
  const threshold = RULES['MNT-01'].threshold;
  const depth = RULES['MNT-02'].threshold;
  const values = functions.map((fn) => fn.complexity).sort((a, b) => a - b);
  const high = functions.filter((fn) => fn.complexity > threshold);
  const nested = functions.filter((fn) => fn.nesting > depth);
  const status = (issues) => issues.length ? 'ISSUE_DETECTED' : n ? 'PASS' : 'NOT_ASSESSED';
  for (const fn of high) issue('MNT-01', [fn], 'ISSUE_DETECTED', 'DIRECT',
    fn.label + ' exceeds the configured function-complexity threshold.', 'Review the function for cohesive decisions that can be separated.', fn.key,
    { value: fn.complexity, threshold, unit: 'decision_paths' });
  for (const fn of nested) issue('MNT-02', [fn, { ...fn, location: {
    path: fn.location.path, startLine: fn.peak.loc.start.line, endLine: fn.peak.loc.end.line
  } }], 'ISSUE_DETECTED', 'DIRECT', fn.label + ' contains deeply nested control flow.',
  'Consider named predicates, guard clauses or smaller cohesive functions.', fn.key, { value: fn.nesting, threshold: depth, unit: 'levels' });
  const median = n ? (values[(n - 1) >> 1] + values[n >> 1]) / 2 : null;
  finish('MNT-01', status(high), [
    metric('eligible_functions', 'Functions measured from successfully indexed application source', n, n, 'functions'),
    metric('complexity_mean', 'Mean complexity', n ? round(values.reduce((a, b) => a + b, 0) / n) : null, null, 'decision_paths'),
    metric('complexity_median', 'Median complexity', median, null, 'decision_paths'),
    metric('complexity_max', 'Maximum complexity', values.at(-1) ?? null, null, 'decision_paths'),
    metric('complexity_1_5', 'Complexity from 1 to 5', values.filter((value) => value <= 5).length, n, 'functions'),
    metric('complexity_6_20', 'Complexity from 6 to the threshold', n - high.length - values.filter((value) => value <= 5).length, n, 'functions'),
    metric('above_complexity', 'Functions above complexity threshold', high.length, n, 'functions', threshold)
  ]);
  finish('MNT-02', status(nested), [
    metric('above_depth', 'Functions above control nesting threshold', nested.length, n, 'functions', depth),
    metric('depth_max', 'Maximum control nesting', n ? functions.reduce((max, fn) => Math.max(max, fn.nesting), 0) : null, null, 'levels')
  ]);
  const indexed = new Map();
  let eligible = 0;
  for (const fn of functions) {
    if (fn.parent) continue;
    const hash = fingerprint(fn.node, RULES['MNT-03'].minimumNodes);
    if (!hash) continue;
    eligible++;
    if (!indexed.has(hash)) indexed.set(hash, []);
    indexed.get(hash).push(fn);
  }
  const duplicates = [...indexed.values()].filter((group) => group.length > 1);
  const extra = duplicates.reduce((sum, group) => sum + group.length - 1, 0);
  for (const group of duplicates) {
    issue('MNT-03', group, 'ISSUE_DETECTED', 'DIRECT', 'Substantial function bodies share the same source structure.',
      'Review the group for shared logic that can be consolidated safely.', group.map((fn) => fn.key).join('|'),
      { value: group.length, threshold: 2, unit: 'functions' });
  }
  finish('MNT-03', duplicates.length ? 'ISSUE_DETECTED' : eligible ? 'PASS' : 'NOT_APPLICABLE', [
    metric('duplicate_groups', 'Distinct fingerprint groups with duplicate functions', duplicates.length, null, 'groups'),
    metric('duplicate_copies', 'Nonoverlapping copies beyond one representative', extra, eligible, 'functions'),
    metric('excluded_small_or_nested', 'Functions excluded from structural fingerprint comparison', n - eligible, n, 'functions')
  ]);
};
