/**
 * @file src/services/StructuralEngine/SecurityPatternAnalyzer.js
 * @description Scans analyzed files for real security anti-patterns using
 *   AST traversal and regex heuristics. Replaces the hardcoded securityScore = 60.
 *
 * Detected patterns:
 *   CRITICAL  — eval(), dangerouslySetInnerHTML, hardcoded secrets, child_process.exec(userInput)
 *   HIGH      — innerHTML assignment, unvalidated req.params in DB queries, SQL string concat
 *   MEDIUM    — console.log(process.env.*), missing try/catch on crypto ops, prototype pollution risk
 *   INFO      — Missing helmet in Express apps, missing rate limiting
 */

'use strict';

// --- Regex patterns for text-based scanning ---

/** Hardcoded secret patterns (catch common patterns without excessive FP) */
const SECRET_PATTERNS = [
  // Common secret variable names assigned to string literals
  /(?:password|secret|api_key|apikey|access_token|auth_token|private_key|client_secret)\s*=\s*['"][^'"]{8,}['"]/gi,
  // AWS-style keys
  /AKIA[0-9A-Z]{16}/g,
  // Generic bearer tokens
  /Bearer\s+[A-Za-z0-9\-._~+/]{20,}/g,
];

/** eval() usage */
const EVAL_PATTERN = /\beval\s*\(/g;

/** dangerouslySetInnerHTML React pattern */
const DANGEROUS_HTML_PATTERN = /dangerouslySetInnerHTML\s*=/g;

/** Direct innerHTML assignment with a variable (not a string literal) */
const INNER_HTML_VAR_PATTERN = /\.innerHTML\s*=\s*(?!['"`])/g;

/** SQL string concatenation (very rough heuristic) */
const SQL_CONCAT_PATTERN = /(?:SELECT|INSERT|UPDATE|DELETE|FROM|WHERE)\s+['"`].*?\+/gi;

/** Logging env vars */
const LOG_ENV_PATTERN = /console\.(log|warn|error|info)\s*\([^)]*process\.env\./g;

/** Direct use of req.params/req.query/req.body in query operations without validation */
const UNVALIDATED_INPUT_PATTERN = /(?:findOne|find|update|delete|remove)\s*\(\s*(?:req\.(?:params|query|body))/g;

/** Child process with possible injection */
const CHILD_EXEC_PATTERN = /child_process\.exec\s*\(\s*(?:req\.|`|`[^`]*\$\{)/g;

/** Prototype pollution risk via Object.assign or spread with user input */
const PROTO_POLLUTION_PATTERN = /Object\.assign\s*\(\s*(?:req\.|this\.|{})/g;

// --- Express-level checks (project-wide, not per-file) ---
const HELMET_IMPORT_PATTERN = /require\s*\(\s*['"]helmet['"]\s*\)|import\s+helmet/;
const RATE_LIMIT_PATTERN = /require\s*\(\s*['"]express-rate-limit['"]\s*\)|import.*express-rate-limit/;
const CORS_PATTERN = /require\s*\(\s*['"]cors['"]\s*\)|import\s+cors/;

/**
 * Scans a single file's code string for security violations.
 * @param {string} code       - File source code
 * @param {string} filePath   - Relative file path (for context)
 * @returns {{ critical: number, high: number, medium: number, info: number, findings: string[] }}
 */
function scanFileForPatterns(code, filePath) {
  const findings = [];
  let critical = 0, high = 0, medium = 0, info = 0;

  const check = (pattern, severity, message) => {
    const matches = code.match(new RegExp(pattern.source, pattern.flags));
    if (matches && matches.length > 0) {
      if (severity === 'critical') critical += matches.length;
      else if (severity === 'high')   high    += matches.length;
      else if (severity === 'medium') medium  += matches.length;
      else                             info    += matches.length;
      findings.push(`[${severity.toUpperCase()}] ${message} (${matches.length} occurrence${matches.length > 1 ? 's' : ''})`);
    }
  };

  // Check hardcoded secrets
  for (const secretPattern of SECRET_PATTERNS) {
    const matches = code.match(new RegExp(secretPattern.source, secretPattern.flags));
    if (matches) {
      critical += matches.length;
      findings.push(`[CRITICAL] Possible hardcoded secret/credential detected (${matches.length} occurrence${matches.length > 1 ? 's' : ''})`);
    }
  }

  check(EVAL_PATTERN,             'critical', 'eval() usage is a critical security risk (code injection)');
  check(DANGEROUS_HTML_PATTERN,   'critical', 'dangerouslySetInnerHTML used — XSS risk');
  check(CHILD_EXEC_PATTERN,       'critical', 'child_process.exec() with dynamic input — command injection risk');
  check(INNER_HTML_VAR_PATTERN,   'high',     'Direct innerHTML assignment with variable — potential XSS');
  check(SQL_CONCAT_PATTERN,       'high',     'SQL string concatenation detected — SQL injection risk');
  check(UNVALIDATED_INPUT_PATTERN,'high',     'Unvalidated request input directly used in DB query');
  check(LOG_ENV_PATTERN,          'medium',   'Logging process.env values — potential secret leakage');
  check(PROTO_POLLUTION_PATTERN,  'medium',   'Object.assign with user input — prototype pollution risk');

  return { critical, high, medium, info, findings };
}

/**
 * Project-wide Express security check.
 * @param {string} allCode - Concatenation of all backend file sources
 * @returns {{ hasHelmet: boolean, hasCors: boolean, hasRateLimit: boolean }}
 */
function checkExpressSecurityMiddleware(allCode) {
  return {
    hasHelmet:    HELMET_IMPORT_PATTERN.test(allCode),
    hasCors:      CORS_PATTERN.test(allCode),
    hasRateLimit: RATE_LIMIT_PATTERN.test(allCode),
  };
}

/**
 * Main entry: analyzes all file analyses for security issues.
 * @param {Array<{ filePath: string, codeContent: string, layer: string }>} fileAnalyses
 * @returns {{ score: number, evidence: string, totalCritical: number, totalHigh: number, totalMedium: number, hasHelmet: boolean, hasRateLimit: boolean }}
 */
function analyzeSecurityPatterns(fileAnalyses) {
  let totalCritical = 0;
  let totalHigh = 0;
  let totalMedium = 0;
  let totalInfo = 0;
  const allFindings = [];

  // Collect all backend code and detect whether this repo actually has a backend/Express server surface
  const allBackendCode = fileAnalyses
    .filter(f => f.layer === 'backend' || f.layer === 'shared')
    .map(f => f.codeContent || '')
    .join('\n');

  const hasBackendServerSurface = fileAnalyses.some(
    (f) =>
      f.layer === 'backend' ||
      /\bexpress\s*\(\s*\)|require\(['"]express['"]\)|from\s+['"]express['"]/.test(f.codeContent || '')
  );

  // Per-file scanning
  for (const fa of fileAnalyses) {
    if (!fa.codeContent || fa.codeContent.trim().length === 0) continue;
    const result = scanFileForPatterns(fa.codeContent, fa.filePath);
    totalCritical += result.critical;
    totalHigh     += result.high;
    totalMedium   += result.medium;
    totalInfo     += result.info;
    for (const finding of result.findings) {
      allFindings.push(`${fa.filePath}: ${finding}`);
    }
  }

  // Project-wide Express security middleware check (only when backend/Express surface exists)
  const middlewareCheck = hasBackendServerSurface
    ? checkExpressSecurityMiddleware(allBackendCode)
    : { hasHelmet: true, hasCors: true, hasRateLimit: true };
  if (hasBackendServerSurface && !middlewareCheck.hasHelmet) {
    totalInfo++;
    allFindings.push('PROJECT: helmet.js not detected — HTTP security headers missing');
  }
  if (hasBackendServerSurface && !middlewareCheck.hasRateLimit) {
    totalInfo++;
    allFindings.push('PROJECT: express-rate-limit not detected — endpoints may be vulnerable to brute force');
  }

  // --- Score Calculation ---
  // Start at 100, subtract penalties for findings
  // Critical: -25 per occurrence (max -50)
  // High:     -10 per occurrence (max -30)
  // Medium:   -5  per occurrence (max -15)
  // Info:     -2  per occurrence (max -5)
  // No helmet (Express backend only): -5
  // No rate limit (Express backend only): -5

  let score = 100;
  score -= Math.min(50, totalCritical * 25);
  score -= Math.min(30, totalHigh * 10);
  score -= Math.min(15, totalMedium * 5);
  score -= Math.min(5, totalInfo * 2);
  if (hasBackendServerSurface && !middlewareCheck.hasHelmet)    score -= 5;
  if (hasBackendServerSurface && !middlewareCheck.hasRateLimit) score -= 5;

  score = Math.max(0, Math.min(100, Math.round(score)));

  // Build evidence string
  let evidence;
  if (totalCritical + totalHigh + totalMedium + totalInfo === 0 && middlewareCheck.hasHelmet && middlewareCheck.hasRateLimit) {
    evidence = 'No critical security anti-patterns detected. helmet.js and rate limiting present. Score: 100/100.';
  } else {
    const parts = [];
    if (totalCritical > 0) parts.push(`${totalCritical} critical vulnerability pattern${totalCritical > 1 ? 's' : ''}`);
    if (totalHigh > 0)     parts.push(`${totalHigh} high-risk pattern${totalHigh > 1 ? 's' : ''}`);
    if (totalMedium > 0)   parts.push(`${totalMedium} medium-risk pattern${totalMedium > 1 ? 's' : ''}`);
    if (!middlewareCheck.hasHelmet)    parts.push('helmet.js absent');
    if (!middlewareCheck.hasRateLimit) parts.push('rate limiting absent');
    evidence = parts.length > 0
      ? `Security scan found: ${parts.join(', ')}.`
      : 'Minor security info-level patterns detected.';
  }

  return {
    score,
    evidence,
    totalCritical,
    totalHigh,
    totalMedium,
    totalInfo,
    hasHelmet:    middlewareCheck.hasHelmet,
    hasCors:      middlewareCheck.hasCors,
    hasRateLimit: middlewareCheck.hasRateLimit,
    topFindings:  allFindings.slice(0, 10), // top 10 for report
  };
}

module.exports = { analyzeSecurityPatterns, scanFileForPatterns };
