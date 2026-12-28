/**
 * @file src/services/StructuralEngine/TestCoverageAnalyzer.js
 * @description Analyzes a project's test coverage using real signals:
 *   - Test file detection (jest/vitest/mocha patterns)
 *   - Assertion count via AST
 *   - Test framework config detection
 *   - Test-to-source file ratio
 * Replaces the hardcoded testingScore = 50 placeholder.
 */

'use strict';

const fs = require('fs');
const path = require('path');

// Patterns that identify a file as a test file (root-anchored or nested)
const TEST_FILE_PATTERNS = [
  /\.test\.(js|ts|jsx|tsx)$/i,
  /\.spec\.(js|ts|jsx|tsx)$/i,
  /(?:^|\/)__tests__\//i,
  /(?:^|\/)tests?\//i,
];

// Config files that indicate a test framework is set up
const TEST_CONFIG_FILES = [
  'jest.config.js',
  'jest.config.ts',
  'jest.config.mjs',
  'jest.config.cjs',
  'vitest.config.js',
  'vitest.config.ts',
  'vitest.config.mjs',
  '.mocharc.js',
  '.mocharc.yml',
  '.mocharc.json',
  'cypress.config.js',
  'cypress.config.ts',
];

// Regex to count assertion-like calls in test files
const ASSERTION_PATTERNS = [
  /\bexpect\s*\(/g,
  /\bassert\s*\./g,
  /\bshould\./g,
  /\bit\s*\(/g,
  /\btest\s*\(/g,
  /\bdescribe\s*\(/g,
];

/**
 * Checks if a file path matches test file patterns.
 * @param {string} filePath
 * @returns {boolean}
 */
function isTestFile(filePath) {
  const normalizedPath = filePath.replace(/\\/g, '/');
  return TEST_FILE_PATTERNS.some(pattern => pattern.test(normalizedPath));
}

/**
 * Counts assertion-like patterns in a string of code.
 * @param {string} code
 * @returns {number}
 */
function countAssertions(code) {
  let total = 0;
  for (const pattern of ASSERTION_PATTERNS) {
    const matches = code.match(new RegExp(pattern.source, 'g'));
    if (matches) total += matches.length;
  }
  return total;
}

/**
 * Checks if package.json has test-related dev dependencies.
 * @param {object} packageJson
 * @returns {{ hasJest: boolean, hasVitest: boolean, hasMocha: boolean, hasCypress: boolean }}
 */
function detectTestDependencies(packageJson) {
  const allDeps = {
    ...((packageJson || {}).dependencies || {}),
    ...((packageJson || {}).devDependencies || {}),
  };
  return {
    hasJest:    'jest'    in allDeps || '@jest/core' in allDeps,
    hasVitest:  'vitest'  in allDeps,
    hasMocha:   'mocha'   in allDeps,
    hasCypress: 'cypress' in allDeps || '@cypress/react' in allDeps,
  };
}

/**
 * Main analyzer: walks all collected files and computes a testing score.
 *
 * @param {string[]} allFilePaths    - All file paths collected from the project
 * @param {string}   extractionDir  - Root extraction directory
 * @returns {Promise<{ score: number, evidence: string, testFileCount: number, assertionCount: number, hasConfig: boolean, framework: string }>}
 */
async function analyzeTestCoverage(allFilePaths, extractionDir) {
  let testFileCount = 0;
  let sourceFileCount = 0;
  let totalAssertions = 0;
  let hasTestConfig = false;
  let hasTestScript = false;
  let framework = 'none';

  // Walk every file path
  for (const filePath of allFilePaths) {
    const basename = path.basename(filePath);
    const rawRel = extractionDir
      ? path.relative(extractionDir, filePath).replace(/\\/g, '/')
      : filePath.replace(/\\/g, '/');
    const relPath = rawRel.startsWith('..') ? filePath.replace(/\\/g, '/') : rawRel;

    if (/(?:^|\/)(node_modules|\.git|dist|build|coverage)\//.test(relPath)) {
      continue;
    }

    // Check for test config files
    if (TEST_CONFIG_FILES.includes(basename)) {
      hasTestConfig = true;
      if (basename.startsWith('vitest')) framework = 'Vitest';
      else if (basename.startsWith('jest')) framework = 'Jest';
      else if (basename.startsWith('.mocha')) framework = 'Mocha';
      else if (basename.startsWith('cypress')) framework = 'Cypress';
    }

    // Inspect all package.json manifests (monorepo / client + server support)
    if (basename === 'package.json') {
      try {
        const raw = await fs.promises.readFile(filePath, 'utf-8');
        const pkgJson = JSON.parse(raw);
        const deps = detectTestDependencies(pkgJson);
        if (deps.hasJest)    { hasTestConfig = true; framework = framework === 'none' ? 'Jest' : framework; }
        if (deps.hasVitest)  { hasTestConfig = true; framework = framework === 'none' ? 'Vitest' : framework; }
        if (deps.hasMocha)   { hasTestConfig = true; framework = framework === 'none' ? 'Mocha' : framework; }
        if (deps.hasCypress) { hasTestConfig = true; framework = framework === 'none' ? 'Cypress' : framework; }

        if (pkgJson?.scripts?.test && !pkgJson.scripts.test.includes('no test specified')) {
          hasTestScript = true;
        }
      } catch (_) { /* ignore malformed package.json */ }
    }

    // Classify as test or source
    if (isTestFile(relPath)) {
      testFileCount++;
      // Count assertions in test files
      try {
        const code = await fs.promises.readFile(filePath, 'utf-8');
        totalAssertions += countAssertions(code);
      } catch (_) { /* ignore unreadable files */ }
    } else if (/\.(js|ts|jsx|tsx)$/i.test(basename)) {
      sourceFileCount++;
    }
  }

  // --- Score Calculation ---
  // Breakdown:
  //  - 35pts: test files exist (partial credit based on ratio)
  //  - 30pts: assertion density
  //  - 20pts: test config / framework present
  //  - 15pts: test npm script exists

  const testRatio = sourceFileCount > 0 ? testFileCount / sourceFileCount : 0;
  const testRatioScore = Math.min(35, Math.round(testRatio * 80)); // 80 is a "full coverage" proxy

  const assertionDensity = testFileCount > 0 ? totalAssertions / testFileCount : 0;
  const assertionScore = Math.min(30, Math.round(assertionDensity * 3)); // 10 assertions/file = 30pts

  const configScore = hasTestConfig ? 20 : 0;
  const scriptScore = hasTestScript ? 15 : 0;

  // Enforce Zero-Test Floor: never award non-zero testing points when 0 test files exist
  const score = testFileCount === 0
    ? 0
    : Math.min(100, testRatioScore + assertionScore + configScore + scriptScore);

  // Build human-readable evidence
  let evidence;
  if (testFileCount === 0) {
    evidence = hasTestScript
      ? 'No test files detected (0/100; package.json test script present but no test suites found).'
      : (hasTestConfig
        ? 'No test files detected (0/100; testing configuration present but no test suites found).'
        : 'No test files detected. No testing framework configuration found. Testing score: 0/100.');
  } else {
    evidence = [
      `${testFileCount} test file(s) found across ${sourceFileCount} source files (ratio: ${(testRatio * 100).toFixed(0)}%).`,
      `${totalAssertions} assertions detected.`,
      hasTestConfig ? `Framework: ${framework}.` : 'No test framework config file found.',
      hasTestScript ? 'npm test script configured.' : 'No npm test script configured.',
    ].join(' ');
  }

  return {
    score,
    evidence,
    testFileCount,
    sourceFileCount,
    assertionCount: totalAssertions,
    hasConfig: hasTestConfig,
    hasTestScript,
    framework,
    testRatio: parseFloat(testRatio.toFixed(3)),
  };
}

module.exports = { analyzeTestCoverage, isTestFile };
