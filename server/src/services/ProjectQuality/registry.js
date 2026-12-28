
const DIMENSIONS = {
  architecture: 'Architecture and integration',
  maintainability: 'Maintainability',
  reliability: 'Reliability',
  security: 'Security',
  verification: 'Verification and readiness'
};

const OUTCOMES = ['PASS', 'ISSUE_DETECTED', 'POTENTIAL_ISSUE', 'OBSERVED_CONTROL', 'NOT_APPLICABLE', 'NOT_ASSESSED', 'PARTIAL_EVIDENCE'];
const SEVERITIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFORMATIONAL'];
const STRENGTHS = ['DIRECT', 'CORROBORATED', 'HEURISTIC', 'UNRESOLVED'];
const POLICY = 'codedna-quality-policy/2';

const REFERENCES = {
  ISO: 'https://www.iso.org/standard/78176.html',
  COMPLEXITY: 'https://eslint.org/docs/latest/rules/complexity',
  MCCABE: 'https://doi.org/10.1109/TSE.1976.233837',
  DEPTH: 'https://eslint.org/docs/latest/rules/max-depth',
  EXPRESS: 'https://expressjs.com/en/guide/error-handling/',
  ASVS: 'https://owasp.org/projects/ASVS/',
  CWE: 'https://cwe.mitre.org/',
  JEST: 'https://jestjs.io/docs/expect',
  NODETEST: 'https://nodejs.org/api/test.html'
};

const rule = (dimension, name, measure, anchorKinds, severity, limitations, references, extra = {}) => ({
  dimension, name, measure, anchorKinds, severity, limitations, references,
  version: '1.0.0', frameworks: ['MERN', 'MEAN'], eligibility: 'review_required',
  scope: dimension === 'verification' ? ['test', 'application', 'configuration', 'documentation'] : ['application'],
  ...extra
});

const RULES = Object.freeze({
  'ARC-01': rule('architecture', 'Circular source dependencies', 'Runtime strongly connected groups across resolved local imports', ['import'], 'MEDIUM',
    'Type-only edges are excluded; unresolved imports and runtime loading can hide cycles. Review intentional barrel structure.', ['ISO']),
  'ARC-02': rule('architecture', 'Cross-layer integration', 'Non-external request flows with unique endpoint, handler and database evidence', ['flow'], 'LOW',
    'Static source linkage does not establish deployment behavior. External calls are tracked separately.', ['ISO']),
  'ARC-03': rule('architecture', 'Module responsibilities', 'Resolved outgoing module links and files with multiple observed roles', ['module'], 'INFORMATIONAL',
    'Multiple responsibilities or imports are review context; folder names and file size do not establish a defect.', ['ISO']),
  'MNT-01': rule('maintainability', 'Function complexity', 'Classical-style decision increments per eligible function', ['function'], 'MEDIUM',
    'A bounded JavaScript/TypeScript variant; a result above the threshold needs context before refactoring.', ['MCCABE', 'COMPLEXITY'], { threshold: 20 }),
  'MNT-02': rule('maintainability', 'Control-flow nesting', 'Maximum simultaneous nesting of selected control constructs per function', ['function'], 'MEDIUM',
    'Counts control constructs only; ordinary block, JSX and object depth is excluded.', ['DEPTH'], { threshold: 4 }),
  'MNT-03': rule('maintainability', 'Substantial duplicated functions', 'Groups of exact structural fingerprints among substantial function bodies', ['function'], 'LOW',
    'Preserves identifier/literal distinctions; near duplicates and nested functions are excluded. Similar code can be intentional.', ['ISO'], { minimumNodes: 45 }),
  'REL-01': rule('reliability', 'Asynchronous error propagation', 'Direct async Express handlers with supported propagation evidence', ['async_handler', 'middleware', 'operation'], 'MEDIUM',
    'Bound to source-linked handlers, known framework major and recognized forwarding. Unfamiliar wrappers remain unresolved.', ['EXPRESS'], { version: '1.1.0' }),
  'REL-02': rule('reliability', 'Database and network error handling', 'Linked operations with local or direct-handler propagation evidence', ['operation'], 'INFORMATIONAL',
    'No availability checks; wrappers, returned services and Observable pipelines may require manual review.', ['EXPRESS', 'ISO'], { version: '1.1.0' }),
  'REL-03': rule('reliability', 'Error response behavior', 'Observed error responses and empty catch bodies', ['empty_catch', 'error_response', 'middleware'], 'MEDIUM',
    'Empty catches suppress their caught exception. Larger handlers and runtime response behavior are out of scope.', ['EXPRESS']),
  'REL-04': rule('reliability', 'Server input validation', 'Source-linked handler input boundaries and recognized checks', ['validation'], 'INFORMATIONAL',
    'Recognized syntactic checks are not proof of sufficient or correctly ordered validation. Client validation is not counted.', ['ASVS'], { version: '1.1.0' }),
  'SEC-01': rule('security', 'Embedded sensitive values', 'Recognized non-placeholder patterns in selected source', ['secret'], 'HIGH',
    'Credential validity and reachability are unverified. Values and fingerprints are never published.', ['CWE']),
  'SEC-02': rule('security', 'Authentication mechanisms', 'Recognized bound verification, hashing or session controls', ['authentication'], 'INFORMATIONAL',
    'A control occurrence does not prove route coverage. Public routes are not assumed to need authentication.', ['ASVS'], { version: '1.1.0' }),
  'SEC-03': rule('security', 'Authorization evidence', 'Recognized ownership and role predicates in source-linked handlers', ['authorization'], 'MEDIUM',
    'Predicates are observed controls, not proof of enforcement. Access policy unknown is a review context.', ['ASVS', 'CWE'], { version: '1.1.0' }),
  'SEC-04': rule('security', 'Request input at database operations', 'Direct, untransformed request object reaching a recognized database filter argument', ['input_operation'], 'HIGH',
    'Bounded argument/binding patterns only. No attack reproduction or inference that every dynamic query is unsafe.', ['ASVS', 'CWE']),
  'SEC-05': rule('security', 'Sensitive execution and rendering APIs', 'Recognized execution/rendering boundaries and direct request-origin signal where available', ['sensitive_api'], 'HIGH',
    'API presence or a nearby source does not establish exploitability. Imported sanitizers and unrecognized transformations may require manual review.', ['ASVS', 'CWE']),
  'VER-01': rule('verification', 'Static tests and assertions', 'Recognized tests, skipped/todo cases, suites and assertions counted separately', ['test', 'assertion'], 'INFORMATIONAL',
    'Counts recognized syntax only. Tests and dependent code are not executed.', ['JEST', 'NODETEST'], { version: '1.1.0' }),
  'VER-02': rule('verification', 'Test links to project source', 'Test files importing resolved application modules', ['test_import'], 'INFORMATIONAL',
    'A resolved import does not establish feature coverage or effective verification.', ['JEST']),
  'VER-03': rule('verification', 'Setup instructions', 'Recognizable setup/start commands in project documentation', ['documentation'], 'INFORMATIONAL',
    'Documentation commands are inert, and their execution or completeness is not verified.', ['ISO']),
  'VER-04': rule('verification', 'Configuration readiness', 'Recognized environment references, examples and start/build script keys', ['configuration'], 'INFORMATIONAL',
    'No values are retained. Script existence and complete configuration are distinct from deployability.', ['ISO'], { version: '1.1.0' })
});

module.exports = { DIMENSIONS, RULES, REFERENCES, OUTCOMES, SEVERITIES, STRENGTHS, POLICY };
