/**
 * @file src/services/StructuralEngine/NestingDepthAnalyzer.js
 * @description Detects excessive code nesting based on actual control-flow nodes.
 * Returns full granular violation details including start/end lines and code snippets.
 */

const IAnalyzer = require('./IAnalyzer');
const traverse = require('@babel/traverse').default;
const { resolveAstFunctionName } = require('./astNameResolver');

const NESTING_VIOLATION_THRESHOLD = 4;

class NestingDepthAnalyzer extends IAnalyzer {
  constructor() {
    super('NestingDepthAnalyzer');
  }

  analyze(ast, filePath, rawCode) {
    const rawViolations = [];
    const codeLines = rawCode.split('\n');
    let maxDepth = 0;

    // Standard control-flow nodes that actually increase nesting depth.
    // Removed 'BlockStatement' to avoid double-counting e.g. IfStatement -> BlockStatement.
    const CONTROL_FLOW_NODES = new Set([
      'IfStatement',
      'ForStatement',
      'ForInStatement',
      'ForOfStatement',
      'WhileStatement',
      'DoWhileStatement',
      'SwitchStatement',
      'TryStatement',
      'CatchClause',
    ]);

    traverse(ast, {
      enter(path) {
        if (CONTROL_FLOW_NODES.has(path.node.type)) {
          let depth = 0;
          let current = path;
          while (current) {
            if (CONTROL_FLOW_NODES.has(current.node.type)) depth++;
            // Don't traverse past function boundaries for nesting, 
            // since nesting is relative to the function itself.
            if (current.isFunction()) break; 
            current = current.parentPath;
          }

          if (depth > maxDepth) maxDepth = depth;

          if (depth > NESTING_VIOLATION_THRESHOLD) {
            // Find parent function name
            const funcPath = path.findParent((p) => p.isFunction());
            const functionName = funcPath ? resolveAstFunctionName(funcPath, filePath) : resolveAstFunctionName(path, filePath);

            rawViolations.push({
              depth,
              lineStart: path.node.loc?.start?.line ?? 1,
              lineEnd: path.node.loc?.end?.line ?? (path.node.loc?.start?.line ?? 1),
              functionName,
            });
          }
        }
      }
    });

    const uniqueViolationsMap = new Map();
    for (const v of rawViolations) {
      if (!uniqueViolationsMap.has(v.lineStart) || uniqueViolationsMap.get(v.lineStart).depth < v.depth) {
        uniqueViolationsMap.set(v.lineStart, v);
      }
    }

    const violations = Array.from(uniqueViolationsMap.values()).map((v) => {
      const snippet = codeLines.slice(v.lineStart - 1, v.lineEnd).join('\n');
      return {
        violationType: 'nesting',
        severity: v.depth > 5 ? 'critical' : 'warning',
        functionName: v.functionName,
        lineStart: v.lineStart,
        lineEnd: v.lineEnd,
        snippet,
        message: `Excessive nesting depth of ${v.depth} levels detected. This structure exceeds the clean architecture threshold of ${NESTING_VIOLATION_THRESHOLD}.`,
        remediation: {
          explanation: 'Deeply nested logic blocks (like nested if/else or callback nesting) make code hard to read and test. Refactor using early-exit return statements (guard clauses) to flatten execution.',
          suggestedRefactor: `// Refactor nested conditional checks:\nif (!condition) return; // Guard clause\n// Flattened logic...`,
        },
      };
    });

    return {
      analyzerName: this.name,
      max: maxDepth,
      violations,
    };
  }
}

module.exports = NestingDepthAnalyzer;
