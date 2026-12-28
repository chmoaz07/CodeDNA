/**
 * @file src/services/StructuralEngine/DRYViolationAnalyzer.js
 * @description Detects Don't-Repeat-Yourself (DRY) violations using AST hashing.
 * Implements a deterministic two-pass process to separate exact clones from near duplicates.
 */

const IAnalyzer = require('./IAnalyzer');
const crypto = require('crypto');
const { resolveAstFunctionName } = require('./astNameResolver');
const { sanitizePath } = require('../../utils/pathSanitizer');

class DRYViolationAnalyzer extends IAnalyzer {
  constructor() {
    super('DRYViolationAnalyzer');
    this.functionRegistry = [];
  }

  // Exact hash including literals (for exact clones)
  _normalizeExact(node, varMap = new Map()) {
    if (!node || typeof node !== 'object') return node;
    const skelNode = { t: node.type };

    switch (node.type) {
      case 'Identifier':
        if (!varMap.has(node.name)) {
          varMap.set(node.name, `V${varMap.size}`);
        }
        skelNode.n = varMap.get(node.name);
        break;

      case 'StringLiteral':
      case 'NumericLiteral':
      case 'BooleanLiteral':
      case 'NullLiteral':
        skelNode.v = node.value; // Include exact literal value
        break;

      case 'BinaryExpression':
      case 'LogicalExpression':
      case 'AssignmentExpression':
        skelNode.op = node.operator;
        skelNode.l = this._normalizeExact(node.left, varMap);
        skelNode.r = this._normalizeExact(node.right, varMap);
        break;

      default:
        for (const key of Object.keys(node)) {
          if (key === 'type' || key === 'loc' || key === 'start' || key === 'end') continue;
          const child = node[key];
          if (Array.isArray(child)) {
            skelNode[key] = child.map((c) =>
              c && typeof c === 'object' && c.type ? this._normalizeExact(c, varMap) : c
            );
          } else if (child && typeof child === 'object' && child.type) {
            skelNode[key] = this._normalizeExact(child, varMap);
          }
        }
    }
    return skelNode;
  }

  // Structural hash ignoring literals (for near duplicates)
  _normalizeStructural(node, varMap = new Map()) {
    if (!node || typeof node !== 'object') return node;
    const skelNode = { t: node.type };

    switch (node.type) {
      case 'Identifier':
        if (!varMap.has(node.name)) {
          varMap.set(node.name, `V${varMap.size}`);
        }
        skelNode.n = varMap.get(node.name);
        break;

      case 'StringLiteral':
      case 'NumericLiteral':
      case 'BooleanLiteral':
      case 'NullLiteral':
        skelNode.v = 'LIT'; // Strip literal value
        break;

      case 'BinaryExpression':
      case 'LogicalExpression':
      case 'AssignmentExpression':
        skelNode.op = node.operator;
        skelNode.l = this._normalizeStructural(node.left, varMap);
        skelNode.r = this._normalizeStructural(node.right, varMap);
        break;

      default:
        for (const key of Object.keys(node)) {
          if (key === 'type' || key === 'loc' || key === 'start' || key === 'end') continue;
          const child = node[key];
          if (Array.isArray(child)) {
            skelNode[key] = child.map((c) =>
              c && typeof c === 'object' && c.type ? this._normalizeStructural(c, varMap) : c
            );
          } else if (child && typeof child === 'object' && child.type) {
            skelNode[key] = this._normalizeStructural(child, varMap);
          }
        }
    }
    return skelNode;
  }

  _hash(skeleton) {
    const json = JSON.stringify(skeleton);
    return crypto.createHash('sha256').update(json).digest('hex');
  }

  _extractFunctions(ast, filePath = '') {
    const functions = [];
    const traverse = require('@babel/traverse').default;

    traverse(ast, {
      "FunctionDeclaration|FunctionExpression|ArrowFunctionExpression|ClassMethod|ObjectMethod"(path) {
        const node = path.node;
        const name = resolveAstFunctionName(path, filePath);
        functions.push({ node, name, startLine: node.loc?.start?.line ?? 1, endLine: node.loc?.end?.line ?? 1 });
      }
    });
    return functions;
  }

  /**
   * PASS 1: Extract functions and store in global registry
   * Not executed concurrently inside map, instead called sequentially or registry handles it properly.
   */
  addFile(ast, filePath, rawCode) {
    const cleanFilePath = sanitizePath(filePath);
    const functions = this._extractFunctions(ast, cleanFilePath);
    const codeLines = rawCode.split('\n');

    for (const { node, name, startLine, endLine } of functions) {
      const bodyStatements = node.body?.body?.length ?? 0;
      if (bodyStatements < 3) continue; // Minimum size for clone detection

      const exactSkel = this._normalizeExact(node.body || node);
      const structSkel = this._normalizeStructural(node.body || node);
      
      const exactHash = this._hash(exactSkel);
      const structHash = this._hash(structSkel);
      const snippet = codeLines.slice(startLine - 1, endLine).join('\n');

      this.functionRegistry.push({
        functionName: name,
        filePath: cleanFilePath,
        startLine,
        endLine,
        snippet,
        exactHash,
        structHash
      });
    }
  }

  /**
   * PASS 2: Find all violations across the entire registry
   */
  getViolations() {
    const violations = [];
    
    // Group by exact hash
    const exactMap = new Map();
    // Group by structural hash
    const structMap = new Map();

    for (const fn of this.functionRegistry) {
      if (!exactMap.has(fn.exactHash)) exactMap.set(fn.exactHash, []);
      exactMap.get(fn.exactHash).push(fn);

      if (!structMap.has(fn.structHash)) structMap.set(fn.structHash, []);
      structMap.get(fn.structHash).push(fn);
    }

    const reportedFnKeys = new Set(); // To avoid double-reporting

    // 1. Report Exact Clones
    for (const [hash, entries] of exactMap.entries()) {
      if (entries.length > 1) {
        const base = entries[0];
        for (let i = 1; i < entries.length; i++) {
          const current = entries[i];
          const fnKey = `${current.filePath}:${current.startLine}`;
          reportedFnKeys.add(fnKey);
          
          violations.push({
            violationType: 'dry',
            issueType: 'Exact Clone',
            severity: 'critical',
            functionName: current.functionName,
            lineStart: current.startLine,
            lineEnd: current.endLine,
            snippet: current.snippet,
            filePath: current.filePath,
            baseFunctionName: base.functionName,
            baseFilePath: base.filePath,
            baseSnippet: base.snippet,
            message: `Exact structural duplicate detected. This matches function '${base.functionName}' in ${base.filePath} (line ${base.startLine}).`,
            remediation: {
              explanation: 'Duplicate functions violate the DRY principle and increase maintenance overhead.',
              suggestedRefactor: `// Extract this shared routine into a utility helper class and import it.`,
            },
          });
        }
      }
    }

    // 2. Report Near Duplicates (Structural Clones)
    for (const [hash, entries] of structMap.entries()) {
      if (entries.length > 1) {
        const base = entries[0];
        for (let i = 1; i < entries.length; i++) {
          const current = entries[i];
          const fnKey = `${current.filePath}:${current.startLine}`;
          
          // Skip if already reported as an exact clone
          if (reportedFnKeys.has(fnKey)) continue;

          violations.push({
            violationType: 'dry',
            issueType: 'Structural Clone',
            severity: 'warning',
            functionName: current.functionName,
            lineStart: current.startLine,
            lineEnd: current.endLine,
            snippet: current.snippet,
            filePath: current.filePath,
            baseFunctionName: base.functionName,
            baseFilePath: base.filePath,
            baseSnippet: base.snippet,
            message: `Near-duplicate structural clone detected. Structure matches '${base.functionName}' in ${base.filePath} (line ${base.startLine}), but literals/variables differ.`,
            remediation: {
              explanation: 'Similar functions can often be merged by parameterizing the differences (literals and variables).',
              suggestedRefactor: `// Parameterize the differences to share this code block.`,
            },
          });
        }
      }
    }

    return violations;
  }

  // Not strictly used if two-pass is handled by engine, but keeping interface for tests
  analyze(ast, filePath, rawCode) {
    return { analyzerName: this.name, violations: [] }; 
  }

  reset() {
    this.functionRegistry = [];
  }
}

module.exports = DRYViolationAnalyzer;
