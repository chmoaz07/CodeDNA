
module.exports = function security({ facts, issue, finish, metric, select }) {
  const secretGroups = new Map();
  for (const item of select('secret')) {
    // Values and value-derived fingerprints are never serialized. Group by category and source line.
    const key = [item.location.path, item.location.startLine, item.category].join(':');
    if (!secretGroups.has(key)) secretGroups.set(key, item);
  }
  for (const item of secretGroups.values()) issue('SEC-01', [item], 'POTENTIAL_ISSUE', 'DIRECT',
    'Source contains a recognizable sensitive value pattern (' + item.category.replaceAll('_', ' ') + ').',
    'Remove embedded sensitive values and use deployment-managed secret configuration.');
  finish('SEC-01', secretGroups.size ? 'POTENTIAL_ISSUE' : facts.modules.length ? 'PARTIAL_EVIDENCE' : 'NOT_ASSESSED', [
    metric('sensitive_occurrences', 'Distinct sensitive pattern locations', secretGroups.size, null, 'locations')
  ]);
  const authentication = select('authentication');
  for (const item of authentication) issue('SEC-02', [item], 'OBSERVED_CONTROL', 'DIRECT',
    'A recognized authentication or credential-verification mechanism is present in source.',
    'Confirm the control is invoked on the routes that require authentication.');
  finish('SEC-02', authentication.length ? 'PARTIAL_EVIDENCE' : 'NOT_ASSESSED', [
    metric('authentication_controls', 'Recognized authentication control call sites', authentication.length, null, 'call_sites')
  ], Number(authentication.length > 0));
  const access = select('authorization');
  for (const item of access) issue('SEC-03', [item], 'OBSERVED_CONTROL', 'CORROBORATED',
    item.pattern === 'request_role_predicate' ? 'A linked handler compares a request role.' :
      'A linked database filter includes a request-identity ownership predicate.',
    'Verify that authenticated identity and access policy cover each restricted operation.');
  finish('SEC-03', access.length ? 'PARTIAL_EVIDENCE' : 'NOT_ASSESSED', [
    metric('ownership_predicates', 'Recognized request-identity ownership predicates', access.filter((item) => item.pattern === 'request_identity_filter').length, null, 'call_sites'),
    metric('role_predicates', 'Recognized role comparisons in linked handlers', access.filter((item) => item.pattern === 'request_role_predicate').length, null, 'locations')
  ], Number(access.length > 0));
  const propagated = select('input_operation');
  for (const item of propagated) issue('SEC-04', [item], 'POTENTIAL_ISSUE', 'CORROBORATED',
    'A complete request input object reaches a recognized database filter argument.',
    'Constrain the filter to expected validated fields and types before database access.', null, null, ['reliability']);
  finish('SEC-04', propagated.length ? 'POTENTIAL_ISSUE' : 'NOT_ASSESSED', [
    metric('direct_untransformed_inputs', 'Database calls with a supported direct request-to-filter path', propagated.length, null, 'call_sites')
  ]);
  const APIs = select('sensitive_api');
  for (const item of APIs) issue('SEC-05', [item], item.directInput ? 'POTENTIAL_ISSUE' : 'PARTIAL_EVIDENCE',
    item.directInput ? 'CORROBORATED' : 'HEURISTIC',
    item.directInput ? 'A recognized execution or rendering boundary receives direct request input.' :
      'A sensitive execution or rendering API is present. Its input provenance remains unresolved.',
    'Review input provenance and use an appropriate safe alternative or validated input boundary.');
  finish('SEC-05', APIs.some((item) => item.directInput) ? 'POTENTIAL_ISSUE' : APIs.length ? 'PARTIAL_EVIDENCE' : 'NOT_ASSESSED', [
    metric('review_api_occurrences', 'Recognized sensitive API call or render sites', APIs.length, null, 'locations'),
    metric('direct_input_sites', 'Sensitive sites with a supported direct request-input trace', APIs.filter((item) => item.directInput).length, APIs.length, 'locations')
  ], APIs.filter((item) => !item.directInput).length);
};
