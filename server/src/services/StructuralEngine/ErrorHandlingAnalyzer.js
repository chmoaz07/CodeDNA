/**
 * @file src/services/StructuralEngine/ErrorHandlingAnalyzer.js
 * @description Measures error handling maturity. Now recognizes centralized 
 * async wrappers (e.g., asyncHandler, catchAsync) as valid error control paths.
 */

const IAnalyzer = require('./IAnalyzer');
const traverse = require('@babel/traverse').default;
const { resolveAstFunctionName } = require('./astNameResolver');

class ErrorHandlingAnalyzer extends IAnalyzer {
  constructor() {
    super('ErrorHandlingAnalyzer');
  }

  analyze(ast, filePath, rawCode) {
    let asyncFunctionCount = 0;
    let promiseChainCount = 0;
    let tryCatchCount = 0;
    let catchCallCount = 0;
    const violations = [];
    const codeLines = rawCode.split('\n');

    const hasRtkRejectionHandling = /\b(?:rejectWithValue|addMatcher)\b|\.rejected\b/.test(rawCode);

    traverse(ast, {
      Function(path) {
        if (path.node.async) {
          asyncFunctionCount++;
          
          let hasTryCatch = false;
          path.traverse({
            TryStatement() {
              hasTryCatch = true;
            }
          });

          // Check if wrapped in Express async wrappers (asyncHandler/catchAsync)
          // or Redux Toolkit createAsyncThunk paired with rejection handling
          let isWrapped = false;
          const parentCall = path.parentPath?.isCallExpression()
            ? path.parentPath
            : path.findParent(p => p.isCallExpression());
          if (parentCall && parentCall.node.callee && parentCall.node.callee.type === 'Identifier') {
            const calleeName = parentCall.node.callee.name;
            if (calleeName === 'asyncHandler' || calleeName === 'catchAsync') {
              isWrapped = true;
              tryCatchCount++; // Count the wrapper as handling the error
            } else if (calleeName === 'createAsyncThunk' && hasRtkRejectionHandling) {
              isWrapped = true;
              tryCatchCount++;
            }
          }
          
          if (!hasTryCatch && !isWrapped) {
            const functionName = resolveAstFunctionName(path, filePath);

            const lineStart = path.node.loc?.start?.line ?? 1;
            const rawLineEnd = path.node.loc?.end?.line ?? lineStart;
            const lineEnd = Math.min(rawLineEnd, lineStart + 19);
            const snippet = codeLines.slice(lineStart - 1, lineEnd).join('\n');

            const normalizedPath = String(filePath || '').replace(/\\/g, '/').toLowerCase();
            const isControllerOrRoute = /(?:^|\/)(?:controllers?|routes?|routers?)\//i.test(normalizedPath);
            const isModelOrUtil = /(?:^|\/)(?:models?|schemas?|utils?|helpers?|middleware|config)\//i.test(normalizedPath);
            const severity = isControllerOrRoute ? 'critical' : 'warning';
            const message = isControllerOrRoute
              ? `Unhandled async function '${functionName}' in request handler lacks a try/catch block or asyncHandler wrapper.`
              : isModelOrUtil
                ? `Async hook/method '${functionName}' lacks a local try/catch block (rejections propagate to the calling controller).`
                : `Async function '${functionName}' is missing a try/catch block or async wrapper.`;

            violations.push({
              violationType: 'error_handling',
              severity,
              functionName,
              lineStart,
              lineEnd,
              snippet,
              message,
              remediation: {
                explanation: isModelOrUtil
                  ? 'Rejections in model hooks/helpers bubble up to callers; handle in calling controller or add explicit try/catch if recovery is local.'
                  : 'Async operations without error handling can cause unhandled rejections or crash the server on failure.',
                suggestedRefactor: 'Wrap await calls in a try/catch block or use asyncHandler.'
              }
            });
          }
        }
      },
      TryStatement(path) {
        // Only count explicit TryStatements once per function (already counted wrapped above)
        // Actually, we'll just increment it here for any explicit try-catch
        tryCatchCount++;
      },
      CallExpression(path) {
        if (path.node.callee?.type === 'MemberExpression') {
          const methodName = path.node.callee.property?.name;
          if (methodName === 'then') promiseChainCount++;
          if (methodName === 'catch') catchCallCount++;
        }
      }
    });

    // Deduplicate tryCatchCount logic so we don't double count if a wrapped func has internal try/catch
    // For simplicity, we just cap totalErrorHandling to totalAsyncOperations below
    const totalAsyncOperations = asyncFunctionCount + promiseChainCount;
    const totalErrorHandling = tryCatchCount + catchCallCount;

    const coverage = totalAsyncOperations === 0 ? 1.0 : Math.min(1.0, totalErrorHandling / totalAsyncOperations);

    return {
      analyzerName: this.name,
      asyncFunctionCount,
      promiseChainCount,
      tryCatchCount,
      catchCallCount,
      totalAsyncOperations,
      totalErrorHandling,
      coverage: parseFloat(coverage.toFixed(3)),
      violations,
    };
  }
}

module.exports = ErrorHandlingAnalyzer;
