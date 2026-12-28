/**
 * @file src/services/StructuralEngine/CyclomaticComplexityAnalyzer.js
 * @description Computes McCabe's Cyclomatic Complexity for each function in a file.
 * Returns full granular violation details including start/end lines and code snippets.
 * 
 * AST Nodes that increase McCabe complexity (each counts as +1 decision point):
 * - IfStatement
 * - ForStatement
 * - ForInStatement
 * - ForOfStatement
 * - WhileStatement
 * - DoWhileStatement
 * - ConditionalExpression (ternary)
 * - CatchClause
 * - SwitchCase (excluding default)
 * - LogicalExpression (&&, ||, ??)
 * - OptionalMemberExpression (?.)
 * - OptionalCallExpression (?.)
 */

const IAnalyzer = require('./IAnalyzer');
const traverse = require('@babel/traverse').default;
const { resolveAstFunctionName } = require('./astNameResolver');

const CC_WARNING_THRESHOLD = 10;
const CC_VIOLATION_THRESHOLD = 15;

const DECISION_NODES = new Set([
  'IfStatement',
  'ForStatement',
  'ForInStatement',
  'ForOfStatement',
  'WhileStatement',
  'DoWhileStatement',
  'ConditionalExpression',
  'CatchClause',
]);

class CyclomaticComplexityAnalyzer extends IAnalyzer {
  constructor() {
    super('CyclomaticComplexityAnalyzer');
  }

  /**
   * Traverse the AST to compute complexity, skipping nested functions.
   */
  _countDecisionPoints(node) {
    if (!node || typeof node !== 'object') return 0;
    let count = 0;

    traverse(node, {
      noScope: true,
      enter(path) {
        // Skip decisions inside nested functions
        if (
          path.node !== node &&
          (path.isFunctionDeclaration() ||
            path.isFunctionExpression() ||
            path.isArrowFunctionExpression() ||
            path.isClassMethod() ||
            path.isObjectMethod())
        ) {
          path.skip();
          return;
        }

        if (DECISION_NODES.has(path.node.type)) {
          count += 1;
        } else if (path.isSwitchCase() && path.node.test !== null) {
          // default case (test === null) doesn't add complexity
          count += 1;
        } else if (
          path.isLogicalExpression() &&
          (path.node.operator === '&&' || path.node.operator === '||' || path.node.operator === '??')
        ) {
          count += 1;
        } else if (path.isOptionalMemberExpression() || path.isOptionalCallExpression()) {
          count += 1;
        }
      },
    });

    return count;
  }

  _extractFunctions(ast, filePath = '') {
    const functions = [];

    traverse(ast, {
      "FunctionDeclaration|FunctionExpression|ArrowFunctionExpression|ClassMethod|ObjectMethod"(path) {
        const node = path.node;
        const name = resolveAstFunctionName(path, filePath);
        functions.push({ node, name, loc: node.loc });
      }
    });
    return functions;
  }

  /**
   * @inheritdoc
   */
  analyze(ast, filePath, rawCode) {
    const functions = this._extractFunctions(ast, filePath);
    const codeLines = rawCode.split('\n');

    const results = functions.map(({ node, name, loc }) => {
      // Create a wrapper File node around the function node so traverse can work on it
      const decisionPoints = this._countDecisionPoints(node);
      const cc = decisionPoints + 1; // base complexity is 1
      const startLine = loc?.start?.line ?? 1;
      const endLine = loc?.end?.line ?? startLine;

      // Extract the exact code snippet from the source
      const snippet = codeLines.slice(startLine - 1, endLine).join('\n');

      return {
        functionName: name,
        cyclomaticComplexity: cc,
        lineStart: startLine,
        lineEnd: endLine,
        snippet,
        severity: cc >= CC_VIOLATION_THRESHOLD ? 'critical' : cc >= CC_WARNING_THRESHOLD ? 'warning' : 'ok',
      };
    });

    const complexities = results.map((r) => r.cyclomaticComplexity);
    const average = complexities.length > 0 ? parseFloat((complexities.reduce((a, b) => a + b, 0) / complexities.length).toFixed(2)) : 0;
    const max = complexities.length > 0 ? Math.max(...complexities) : 0;

    // Filter to critical/warning violations for the database
    const violations = results
      .filter((r) => r.severity !== 'ok')
      .map((r) => ({
        violationType: 'complexity',
        severity: r.severity,
        functionName: r.functionName,
        lineStart: r.lineStart,
        lineEnd: r.lineEnd,
        snippet: r.snippet,
        message: `Function '${r.functionName}' has a Cyclomatic Complexity of ${r.cyclomaticComplexity} (threshold is ${CC_WARNING_THRESHOLD}). This indicates excessive branching paths.`,
        remediation: {
          explanation: 'Break this function down into smaller sub-methods or extract logic checks into modular helper variables.',
          suggestedRefactor: `// Suggested refactoring pattern:\n// Move conditions inside '${r.functionName}' to standalone predicates.`,
        },
      }));

    return {
      analyzerName: this.name,
      average,
      max,
      violations,
      _allFunctions: results, // Expose for testing
    };
  }
}

module.exports = CyclomaticComplexityAnalyzer;
