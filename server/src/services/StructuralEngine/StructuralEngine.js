/**
 * @file src/services/StructuralEngine/StructuralEngine.js
 * @description Orchestrator for all structural analysis strategies.
 * Aggregates line-by-line violations and extracts imports for coupling visualization.
 */

const parser = require('@babel/parser');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const CyclomaticComplexityAnalyzer = require('./CyclomaticComplexityAnalyzer');
const NestingDepthAnalyzer = require('./NestingDepthAnalyzer');
const DRYViolationAnalyzer = require('./DRYViolationAnalyzer');
const ErrorHandlingAnalyzer = require('./ErrorHandlingAnalyzer');
const ModuleRoleAnalyzer = require('./ModuleRoleAnalyzer');
const { sanitizePath, stripSourceExtension, resolveProjectRelative } = require('../../utils/pathSanitizer');
const { resolveAstFunctionName } = require('./astNameResolver');

const parseFile = async (filePath) => {
  try {
    const code = await fs.promises.readFile(filePath, 'utf-8');
    const ast = parser.parse(code, {
      sourceType: 'unambiguous',
      plugins: [
        'jsx',
        'typescript',
        'classProperties',
        'optionalChaining',
        'nullishCoalescingOperator',
        'decorators-legacy',
      ],
      errorRecovery: true,
    });
    return { ast, code };
  } catch (error) {
    const logger = require('../../utils/logger');
    logger.error(`[StructuralEngine] AST Parse Error for ${filePath}: ${error.message}`);
    throw error;
  }
};

class StructuralEngine {
  constructor() {
    this.basePath = process.cwd(); // Can be overridden in tests
  }

  _getRelativePath(filePath) {
    const rel = path.relative(this.basePath, filePath).replace(/\\/g, '/');
    return sanitizePath(rel);
  }

  _extractImports(ast) {
    const importsSet = new Set();
    const walk = (node) => {
      if (!node || typeof node !== 'object') return;
      
      // ES6 Imports
      if (node.type === 'ImportDeclaration' && node.source?.value) {
        importsSet.add(node.source.value);
      } 
      // CommonJS Requires inside VariableDeclarators
      else if (
        node.type === 'VariableDeclarator' &&
        node.init &&
        node.init.type === 'CallExpression' &&
        node.init.callee?.name === 'require' &&
        node.init.arguments?.[0]?.type === 'StringLiteral'
      ) {
        importsSet.add(node.init.arguments[0].value);
      } 
      // General CommonJS Requires
      else if (
        node.type === 'CallExpression' &&
        node.callee?.name === 'require' &&
        node.arguments?.[0]?.type === 'StringLiteral'
      ) {
        importsSet.add(node.arguments[0].value);
      }

      for (const key of Object.keys(node)) {
        if (key === 'loc' || key === 'start' || key === 'end') continue;
        const child = node[key];
        if (Array.isArray(child)) {
          child.forEach(walk);
        } else if (child && typeof child === 'object') {
          walk(child);
        }
      }
    };
    walk(ast);
    return Array.from(importsSet);
  }

  _extractFunctions(ast, code, filePath) {
    const functions = [];
    const lines = code.split('\n');
    const seenLocations = new Set();
    const traverse = require('@babel/traverse').default;

    traverse(ast, {
      "FunctionDeclaration|FunctionExpression|ArrowFunctionExpression|ClassMethod|ObjectMethod"(pathNode) {
        const node = pathNode.node;
        const loc = node.loc;
        if (!loc) return;
        
        const locKey = `${loc.start.line}:${loc.start.column}-${loc.end.line}:${loc.end.column}`;
        if (seenLocations.has(locKey)) return;
        seenLocations.add(locKey);

        const name = resolveAstFunctionName(pathNode, filePath);

        const startLine = loc.start.line;
        const endLine = loc.end.line;
        const bodyContent = lines.slice(startLine - 1, endLine).join('\n');
        const lineCount = endLine - startLine + 1;

        if (lineCount >= 4 && bodyContent.trim().length > 0) {
          const commentChars = (node.leadingComments || []).reduce((acc, c) => acc + c.value.trim().length, 0);
          const bodyLength = bodyContent.trim().length || 1;
          const commentRatio = parseFloat((commentChars / bodyLength).toFixed(3));

          const singleQuotes = (bodyContent.match(/'/g) || []).length;
          const doubleQuotes = (bodyContent.match(/"/g) || []).length;
          const quoteStyle = singleQuotes > doubleQuotes ? 'single' : (doubleQuotes > singleQuotes ? 'double' : 'neutral');

          const hasTabIndent = bodyContent.includes('\t');
          const namingStyle = /^[a-z]+(_[a-z0-9]+)+$/i.test(name) ? 'snake' : 'camel';

          functions.push({
            name,
            body: bodyContent,
            file_path: filePath,
            start_line: startLine,
            end_line: endLine,
            commentRatio,
            quoteStyle,
            hasTabIndent,
            namingStyle
          });
        }
      }
    });

    return functions;
  }

  async runAnalysis(analyzableFiles, fileManifest = []) {
    const logger = require('../../utils/logger');
    logger.info(`[StructuralEngine] Analyzing ${analyzableFiles.length} files...`);

    const fileAnalyses = [];
    const parsedFiles = [];
    
    // Pass 1: Parse and add to DRY Registry
    const dryAnalyzer = new DRYViolationAnalyzer();
    
    for (const filePath of analyzableFiles) {
      let parsed;
      try {
        parsed = await parseFile(filePath);
      } catch (err) {
        logger.warn(`[StructuralEngine] Could not parse: ${filePath}`);
        let fallbackSnippet = '// Source parse error';
        try {
          const rawFallback = (await fs.promises.readFile(filePath, 'utf-8')).slice(0, 180).trim();
          if (rawFallback) fallbackSnippet = rawFallback;
        } catch {}
        fileAnalyses.push({
          filePath: this._getRelativePath(filePath),
          linesOfCode: 0,
          parseError: true,
          isGodModule: false,
          moduleRoles: [],
          violations: [{
            id: crypto.randomUUID(),
            filename: path.basename(filePath),
            violationType: 'Fatal Parsing Error',
            issueType: 'Syntax / Parse Error',
            severity: 'critical',
            lineStart: 1,
            lineEnd: 1,
            snippet: fallbackSnippet,
            violation: `Failed to parse file: ${err.message}`,
            message: `Failed to parse file: ${err.message}`,
            recommendation: 'Fix syntax errors to allow CodeDNA to analyze this file.',
            remediation: { explanation: 'Ensure the file is valid JavaScript/TypeScript syntax.' }
          }],
          imports: [],
          functions: [],
        });
        continue;
      }
      
      const relPath = this._getRelativePath(filePath);
      parsedFiles.push({ ast: parsed.ast, code: parsed.code, filePath, relPath });
      dryAnalyzer.addFile(parsed.ast, relPath, parsed.code);
    }
    
    // Get DRY violations from Pass 2
    const crossFileViolations = dryAnalyzer.getViolations();
    
    // Pass 3: Run local analyzers and aggregate
    for (const parsed of parsedFiles) {
      const { ast, code, filePath, relPath } = parsed;
      const lines = code.split('\n');
      const linesOfCode = lines.filter((l) => l.trim().length > 0).length;

      const ccResult = new CyclomaticComplexityAnalyzer().analyze(ast, relPath, code);
      const nestResult = new NestingDepthAnalyzer().analyze(ast, relPath, code);
      const errResult = new ErrorHandlingAnalyzer().analyze(ast, relPath, code);
      const roleResult = new ModuleRoleAnalyzer().analyze(ast, relPath, code);

      const fileImports = this._extractImports(ast);
      const fileFunctions = this._extractFunctions(ast, code, relPath);

      const localViolations = [
        ...ccResult.violations,
        ...nestResult.violations,
        ...errResult.violations,
      ].map(v => {
        let formattedViolationType = "AST Flaw";
        let formattedIssueType = null;
        let recommendationText = v.remediation?.explanation || "Refactor code node.";
        
        if (v.violationType === 'complexity') {
          const match = v.message.match(/Complexity of (\d+)/);
          const ccVal = match ? match[1] : "10+";
          formattedViolationType = `High Complexity (McCabe Complexity: ${ccVal})`;
          recommendationText = "Break this function down into smaller sub-methods or extract logic checks into modular helper variables.";
        } else if (v.violationType === 'nesting') {
          const match = v.message.match(/depth of (\d+) levels/);
          const depthVal = match ? match[1] : "4+";
          formattedViolationType = `Callback Hell (Nesting Depth: ${depthVal})`;
          recommendationText = "Deeply nested blocks make code hard to read. Refactor using early-exit return statements (guard clauses) to flatten execution.";
        } else if (v.violationType === 'error_handling') {
          formattedViolationType = 'Unhandled Promise / Missing Error Control Block';
          formattedIssueType = 'Error Handling';
          recommendationText = v.remediation?.explanation || 'Ensure async routines are wrapped in try/catch blocks or use an Express asyncHandler utility.';
        }
        
        return {
          ...v,
          id: crypto.randomUUID(),
          filename: path.basename(relPath),
          filePath: sanitizePath(relPath),
          functionName: v.functionName,
          violationType: formattedViolationType,
          recommendation: recommendationText,
          issueType: formattedIssueType || formattedViolationType,
          violation: v.message
        };
      });

      const violations = [...localViolations];
      
      // Inject the matched DRY violations for this file
      const fileDryViolations = crossFileViolations.filter(v => sanitizePath(v.filePath) === sanitizePath(relPath));
      for (const cross of fileDryViolations) {
        violations.push({
          id: crypto.randomUUID(),
          filename: path.basename(relPath),
          filePath: sanitizePath(relPath),
          issueType: cross.issueType,
          violationType: cross.violationType,
          severity: cross.severity,
          lineStart: cross.lineStart,
          lineEnd: cross.lineEnd,
          snippet: cross.snippet,
          violation: cross.message,
          message: cross.message,
          remediation: cross.remediation,
          recommendation: cross.remediation?.explanation || 'DRY violation detected.',
          functionName: cross.functionName,
          baseFunctionName: cross.baseFunctionName,
          baseFilePath: sanitizePath(cross.baseFilePath),
          baseSnippet: cross.baseSnippet,
        });
      }

      const isGodModule = linesOfCode > 300 && fileImports.length > 10;
      if (isGodModule) {
        const gmType = "Oversized Module Detected: High Coupling Bottleneck";
        const gmRec = "Split this file into separate modular controllers, routers, or helper repositories to adhere to the Single Responsibility Principle.";
        violations.push({
          id: crypto.randomUUID(),
          filename: path.basename(relPath),
          violationType: gmType,
          issueType: 'Oversized Module',
          severity: 'critical',
          lineStart: 1,
          lineEnd: Math.min(20, lines.length),
          snippet: lines.slice(0, 10).join('\n'),
          violation: `Oversized highly-coupled module detected. This module exceeds 300 LOC (${linesOfCode} lines) and imports ${fileImports.length} dependencies. This causes high coupling.`,
          message: `Oversized highly-coupled module detected. This module exceeds 300 LOC (${linesOfCode} lines) and imports ${fileImports.length} dependencies. This causes high coupling.`,
          recommendation: gmRec,
          remediation: {
            explanation: gmRec,
            suggestedRefactor: '// Modularization Refactor:\n// Extract middleware and routes into dedicated controllers/routers.',
          },
        });
      }

      // Look up layer from manifest
      const manifestItem = fileManifest.find(m => m.relativePath === relPath) || {};

      fileAnalyses.push({
        filePath: relPath,
        layer: manifestItem.layer || 'unknown',
        linesOfCode,
        isGodModule,
        moduleRoles: roleResult.roles || [],
        parseError: false,
        violations,
        imports: fileImports,
        codeContent: code,
        errorHandlingCoverage: errResult.coverage,
        _avgCC: ccResult.average,
        _maxCC: ccResult.max,
        _maxNest: nestResult.max,
        functions: fileFunctions
      });
    }

    const dependencyGraph = this.buildDependencyGraph(fileAnalyses);

    const totalLOC = fileAnalyses.reduce((sum, f) => sum + f.linesOfCode, 0);
    const avgCC = fileAnalyses.reduce((sum, f) => sum + (f._avgCC ?? 0), 0) / (fileAnalyses.length || 1);
    const maxCC = Math.max(0, ...fileAnalyses.map((f) => f._maxCC ?? 0));
    const maxNestingDepth = Math.max(0, ...fileAnalyses.map((f) => f._maxNest ?? 0));
    const avgCoverage = fileAnalyses.reduce((sum, f) => sum + (f.errorHandlingCoverage ?? 0), 0) / (fileAnalyses.length || 1);
    const godModuleFiles = fileAnalyses.filter((f) => f.isGodModule).map((f) => f.filePath);
    
    // totalDRYViolations must count only genuine DRY violations
    const totalDRYViolations = fileAnalyses.reduce((sum, f) => {
      return sum + f.violations.filter(v => v.violationType === 'dry').length;
    }, 0);

    return {
      metricsVersion: '2.0.0', // Persist metric version
      fileAnalyses,
      dependencyGraph,
      projectSummary: {
        totalFiles: analyzableFiles.length,
        totalLOC,
        avgCyclomaticComplexity: parseFloat(avgCC.toFixed(2)),
        maxCyclomaticComplexity: maxCC,
        maxNestingDepth,
        avgErrorHandlingCoverage: parseFloat(avgCoverage.toFixed(3)),
        godModuleFiles,
        totalDRYViolations,
      },
    };
  }

  buildDependencyGraph(fileAnalyses = []) {
    const nodes = [];
    const edges = [];
    const nodeMap = new Map();
    const keyMap = new Map();
    const seenEdges = new Set();

    fileAnalyses.forEach((fa) => {
      const cleanPath = sanitizePath(fa.filePath);
      const filename = path.posix.basename(cleanPath);
      const parts = cleanPath.split('/');
      const dir = parts.slice(-2, -1)[0] || '';
      const label = dir ? `${dir}/${filename}` : filename;

      const node = {
        id: cleanPath,
        filename,
        label,
        isGod: fa.isGodModule,
        loc: fa.linesOfCode,
        importsCount: fa.imports?.length || 0,
        connections: 0
      };
      nodes.push(node);
      nodeMap.set(cleanPath, node);

      const extlessLower = stripSourceExtension(cleanPath).toLowerCase();
      keyMap.set(extlessLower, node);
    });

    fileAnalyses.forEach((source) => {
      const cleanSourcePath = sanitizePath(source.filePath);
      source.imports?.forEach((imp) => {
        let targetNode = null;

        if (imp && imp.startsWith('.')) {
          const resolvedKey = resolveProjectRelative(cleanSourcePath, imp).toLowerCase();
          targetNode = keyMap.get(resolvedKey) || keyMap.get(`${resolvedKey}/index`) || null;
        } else if (imp && imp.includes('/')) {
          const cleanImp = stripSourceExtension(imp).replace(/^[@~]\//, '').toLowerCase();
          targetNode = keyMap.get(cleanImp)
            || nodes.find((node) => {
              const nodeNoExt = stripSourceExtension(node.id).toLowerCase();
              return nodeNoExt.endsWith(`/${cleanImp}`) || nodeNoExt.endsWith(`/${cleanImp}/index`);
            })
            || null;
        }

        if (targetNode && cleanSourcePath !== targetNode.id) {
          const edgeKey = `${cleanSourcePath}->${targetNode.id}`;
          if (seenEdges.has(edgeKey)) return;
          seenEdges.add(edgeKey);

          edges.push({
            source: cleanSourcePath,
            target: targetNode.id
          });

          const sNode = nodeMap.get(cleanSourcePath);
          const tNode = nodeMap.get(targetNode.id);
          if (sNode) sNode.connections++;
          if (tNode) tNode.connections++;
        }
      });
    });

    return { nodes, edges };
  }
}

module.exports = StructuralEngine;
