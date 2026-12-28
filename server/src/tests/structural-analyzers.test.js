const fs = require('fs');
const path = require('path');
const parser = require('@babel/parser');
const CyclomaticComplexityAnalyzer = require('../services/StructuralEngine/CyclomaticComplexityAnalyzer');
const NestingDepthAnalyzer = require('../services/StructuralEngine/NestingDepthAnalyzer');
const DRYViolationAnalyzer = require('../services/StructuralEngine/DRYViolationAnalyzer');
const ErrorHandlingAnalyzer = require('../services/StructuralEngine/ErrorHandlingAnalyzer');
const ArtifactForensics = require('../services/StructuralEngine/ArtifactForensics');
const StructuralEngine = require('../services/StructuralEngine/StructuralEngine');
const { classifyFile } = require('../services/IntakeEngine/Tier1.LexicalClassifier');

const parseCode = (code) => {
  return parser.parse(code, {
    sourceType: 'unambiguous',
    plugins: ['jsx', 'typescript', 'classProperties', 'optionalChaining', 'nullishCoalescingOperator', 'decorators-legacy'],
  });
};

const getFixture = (filename) => {
  const filePath = path.join(__dirname, 'fixtures', filename);
  const code = fs.readFileSync(filePath, 'utf-8');
  return { code, ast: parseCode(code), filePath };
};

describe('Structural Metric Engine & Phase 2 AST Repairs', () => {
  describe('CyclomaticComplexityAnalyzer', () => {
    let analyzer;
    beforeEach(() => { analyzer = new CyclomaticComplexityAnalyzer(); });

    it('should not include decisions from nested functions in the outer function CC', () => {
      const { code, ast, filePath } = getFixture('nested-functions.js');
      const result = analyzer.analyze(ast, filePath, code);

      const ccOuter = result.violations.find(v => v.functionName === 'outerFunction')?.cyclomaticComplexity ||
        result._allFunctions?.find(f => f.functionName === 'outerFunction')?.cyclomaticComplexity;

      const ccInner = result.violations.find(v => v.functionName === 'innerFunction')?.cyclomaticComplexity ||
        result._allFunctions?.find(f => f.functionName === 'innerFunction')?.cyclomaticComplexity;

      expect(ccOuter).toBe(2);
      expect(ccInner).toBe(3);
    });

    it('should properly count simple if, switch, and optional chaining', () => {
      const f1 = getFixture('simple-if.js');
      const f2 = getFixture('switch-statement.js');
      const f3 = getFixture('optional-chaining.js');

      const r1 = analyzer.analyze(f1.ast, f1.filePath, f1.code);
      const r2 = analyzer.analyze(f2.ast, f2.filePath, f2.code);
      const r3 = analyzer.analyze(f3.ast, f3.filePath, f3.code);

      expect(r1._allFunctions.find(f => f.functionName === 'test')?.cyclomaticComplexity).toBe(3);
      expect(r2._allFunctions.find(f => f.functionName === 'handleEvent')?.cyclomaticComplexity).toBe(3);
      expect(r3._allFunctions.find(f => f.functionName === 'getUserName')?.cyclomaticComplexity).toBe(4);
    });
  });

  describe('NestingDepthAnalyzer', () => {
    let analyzer;
    beforeEach(() => { analyzer = new NestingDepthAnalyzer(); });

    it('should not double-count BlockStatement as a separate level', () => {
      const { code, ast, filePath } = getFixture('nested-functions.js');
      const result = analyzer.analyze(ast, filePath, code);
      expect(result.max).toBe(2);
    });
  });

  describe('DRYViolationAnalyzer', () => {
    let analyzer;
    beforeEach(() => { analyzer = new DRYViolationAnalyzer(); });

    it('should implement two-pass and separate exact clones from near duplicates', () => {
      const exact = getFixture('exact-clones.js');
      const near = getFixture('near-duplicates.js');

      analyzer.addFile(exact.ast, exact.filePath, exact.code);
      analyzer.addFile(near.ast, near.filePath, near.code);

      const violations = analyzer.getViolations();
      const exactClones = violations.filter(v => v.issueType === 'Exact Clone');
      const nearDuplicates = violations.filter(v => v.issueType === 'Structural Clone');

      expect(exactClones.length).toBeGreaterThan(0);
      expect(nearDuplicates.length).toBeGreaterThan(0);
    });
  });

  describe('ErrorHandlingAnalyzer', () => {
    let analyzer;
    beforeEach(() => { analyzer = new ErrorHandlingAnalyzer(); });

    it('should recognize express async wrappers', () => {
      const { code, ast, filePath } = getFixture('express-async-wrapper.js');
      const result = analyzer.analyze(ast, filePath, code);

      expect(result.coverage).toBe(1.0);
      expect(result.violations.length).toBe(0);
    });

    it('recognizes Redux createAsyncThunk paired with .rejected handler and still flags bare thunks', () => {
      const handledCode = [
        "import { createSlice, createAsyncThunk } from '@reduxjs/toolkit';",
        "export const fetchItems = createAsyncThunk('items/fetch', async () => {",
        "  const res = await fetch('/api/items');",
        "  return res.json();",
        "});",
        "const slice = createSlice({",
        "  name: 'items',",
        "  initialState: { error: null },",
        "  extraReducers: (builder) => {",
        "    builder.addCase(fetchItems.rejected, (state, action) => { state.error = action.error.message; });",
        "  }",
        "});"
      ].join('\n');

      const handledResult = analyzer.analyze(parseCode(handledCode), 'shopSlice.js', handledCode);
      expect(handledResult.coverage).toBe(1.0);
      expect(handledResult.violations).toHaveLength(0);

      const unhandledCode = [
        "import { createAsyncThunk } from '@reduxjs/toolkit';",
        "export const fetchItems = createAsyncThunk('items/fetch', async () => {",
        "  const res = await fetch('/api/items');",
        "  return res.json();",
        "});"
      ].join('\n');

      const unhandledResult = analyzer.analyze(parseCode(unhandledCode), 'bareSlice.js', unhandledCode);
      expect(unhandledResult.coverage).toBe(0);
      expect(unhandledResult.violations.length).toBe(1);
    });
  });

  describe('TestCoverageAnalyzer', () => {
    const { analyzeTestCoverage } = require('../services/StructuralEngine/TestCoverageAnalyzer');

    it('uses paths relative to extractionDir and aggregates package.json across client/ and server/', async () => {
      const cleanRoot = path.join(__dirname, 'fixtures', 'benchmarks', 'clean-mern-shop');
      const walkDir = (dir) => {
        let out = [];
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) out = out.concat(walkDir(full));
          else out.push(full);
        }
        return out;
      };
      const allFiles = walkDir(cleanRoot);
      const res = await analyzeTestCoverage(allFiles, cleanRoot);

      expect(res.testFileCount).toBe(2);
      expect(res.sourceFileCount).toBe(11);
      expect(res.hasConfig).toBe(true);
      expect(res.hasTestScript).toBe(true);
      expect(res.framework).toBe('Jest');
      expect(res.score).toBeGreaterThanOrEqual(70);
    });
  });

  describe('StructuralEngine & Intake Fixes', () => {
    it('should count each import once, use relative paths, and have exact DRY counts', async () => {
      const engine = new StructuralEngine();
      const duplicateReq = getFixture('duplicate-requires.js');
      engine.basePath = __dirname;

      const result = await engine.runAnalysis([duplicateReq.filePath]);
      const fileAnalysis = result.fileAnalyses[0];

      expect(fileAnalysis.imports.sort()).toEqual(['fs', 'path']);
      expect(fileAnalysis.filePath).not.toContain(__dirname);
      expect(fileAnalysis.filePath).toBe('fixtures/duplicate-requires.js');
      expect(result.projectSummary.totalDRYViolations).toBe(0);
    });

    it('should parse Angular @Component TypeScript decorators without syntax errors', async () => {
      const engine = new StructuralEngine();
      const meanRoot = path.join(__dirname, 'fixtures', 'mean-app');
      const tsComponent = path.join(meanRoot, 'src', 'app', 'app.component.ts');
      engine.basePath = meanRoot;

      const result = await engine.runAnalysis([tsComponent]);
      expect(result.fileAnalyses).toHaveLength(1);
      expect(result.fileAnalyses[0].parseError).toBe(false);
    });

    it('should detect double quote style properly in _extractFunctions', () => {
      const engine = new StructuralEngine();
      const doubleQuoteCode = [
        'function greetUser(name) {',
        '  const prefix = "Hello";',
        '  const suffix = "!";',
        '  return prefix + " " + name + suffix;',
        '}'
      ].join('\n');
      const ast = parseCode(doubleQuoteCode);
      const funcs = engine._extractFunctions(ast, doubleQuoteCode, 'sample.js');

      expect(funcs).toHaveLength(1);
      expect(funcs[0].quoteStyle).toBe('double');
    });

    it('should resolve nested POSIX dependency edges without prepending process.cwd()', () => {
      const engine = new StructuralEngine();
      const graph = engine.buildDependencyGraph([
        { filePath: 'backend/server.js', linesOfCode: 20, isGodModule: false, imports: ['express', './routes/orderRoutes', './models'] },
        { filePath: 'backend/routes/orderRoutes.js', linesOfCode: 15, isGodModule: false, imports: ['../controllers/orderController'] },
        { filePath: 'backend/controllers/orderController.js', linesOfCode: 30, isGodModule: false, imports: ['../models/Order'] },
        { filePath: 'backend/models/index.js', linesOfCode: 10, isGodModule: false, imports: ['./Order'] },
        { filePath: 'backend/models/Order.js', linesOfCode: 18, isGodModule: false, imports: [] },
      ]);

      expect(graph.nodes.every((n) => !n.id.includes(process.cwd().replace(/\\/g, '/')))).toBe(true);
      expect(graph.edges).toEqual(expect.arrayContaining([
        { source: 'backend/server.js', target: 'backend/routes/orderRoutes.js' },
        { source: 'backend/server.js', target: 'backend/models/index.js' },
        { source: 'backend/routes/orderRoutes.js', target: 'backend/controllers/orderController.js' },
        { source: 'backend/controllers/orderController.js', target: 'backend/models/Order.js' },
      ]));
    });

    it('should not falsely flag imported modules or standard entry points as orphans', () => {
      const forensics = new ArtifactForensics();
      const orphans = forensics._auditOrphanFiles([
        { filePath: 'backend/server.js', imports: ['./routes/auth'] },
        { filePath: 'backend/routes/auth.js', imports: ['../models'] },
        { filePath: 'backend/models/index.js', imports: [] },
        { filePath: 'client/src/main.jsx', imports: [] },
        { filePath: 'client/vite.config.js', imports: [] },
        { filePath: 'backend/unusedHelper.js', imports: [] },
      ]);

      expect(orphans).toEqual(['unusedHelper.js']);
    });

    it('should classify @angular/core files accurately as frontend in Tier1.LexicalClassifier', async () => {
      const meanRoot = path.join(__dirname, 'fixtures', 'mean-app');
      const tsComponent = path.join(meanRoot, 'src', 'app', 'app.component.ts');
      const classified = await classifyFile(tsComponent, meanRoot);

      expect(classified.parseStatus).toBe('success');
      expect(classified.framework).toBe('angular');
      expect(classified.layer).toBe('frontend');
    });

    it('enforces Zero-Test Floor when testFileCount is 0 even with CRA react-scripts test in package.json', async () => {
      const { analyzeTestCoverage } = require('../services/StructuralEngine/TestCoverageAnalyzer');
      const tmpDir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'codedna-zero-test-'));
      try {
        const pkgPath = path.join(tmpDir, 'package.json');
        const appPath = path.join(tmpDir, 'App.jsx');
        fs.writeFileSync(pkgPath, JSON.stringify({ name: 'shop', scripts: { test: 'react-scripts test' } }), 'utf-8');
        fs.writeFileSync(appPath, 'export default function App() { return <main />; }', 'utf-8');
        const res = await analyzeTestCoverage([pkgPath, appPath], tmpDir);
        expect(res.testFileCount).toBe(0);
        expect(res.hasTestScript).toBe(true);
        expect(res.score).toBe(0);
        expect(res.evidence).toContain('0/100');
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });

    it('emits exact async line anchors with calibrated severity and no duplicate file-level error violations', async () => {
      const tmpDir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'codedna-err-lines-'));
      try {
        const modelLines = [
          "import mongoose from 'mongoose';",
          ...Array.from({ length: 24 }, (_, idx) => `// spacer line ${idx + 2}`),
          'const matchPassword = async function (enteredPassword) {',
          '  return await Promise.resolve(Boolean(enteredPassword));',
          '};',
          'export default matchPassword;'
        ].join('\n');
        const ctrlLines = [
          'export const createItem = async (req, res) => {',
          '  const item = await Promise.resolve(req.body);',
          '  return res.json(item);',
          '};'
        ].join('\n');

        const modelPath = path.join(tmpDir, 'backend', 'models', 'userModel.js');
        const ctrlPath = path.join(tmpDir, 'backend', 'controllers', 'itemController.js');
        fs.mkdirSync(path.dirname(modelPath), { recursive: true });
        fs.mkdirSync(path.dirname(ctrlPath), { recursive: true });
        fs.writeFileSync(modelPath, modelLines, 'utf-8');
        fs.writeFileSync(ctrlPath, ctrlLines, 'utf-8');

        const engine = new StructuralEngine(tmpDir);
        const result = await engine.runAnalysis([modelPath, ctrlPath], []);

        const modelFa = result.fileAnalyses.find((f) => f.filePath.includes('userModel.js'));
        const ctrlFa = result.fileAnalyses.find((f) => f.filePath.includes('itemController.js'));

        expect(modelFa.violations).toHaveLength(1);
        expect(modelFa.violations[0].lineStart).toBe(26);
        expect(modelFa.violations[0].severity).toBe('warning');
        expect(modelFa.violations[0].snippet).toContain('matchPassword');
        expect(modelFa.violations[0].snippet).not.toContain('import mongoose');

        expect(ctrlFa.violations).toHaveLength(1);
        expect(ctrlFa.violations[0].lineStart).toBe(1);
        expect(ctrlFa.violations[0].severity).toBe('critical');
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });

    it('excludes test files and tooling/entry files in ArtifactForensics._auditOrphanFiles', () => {
      const forensics = new ArtifactForensics();
      const orphans = forensics._auditOrphanFiles([
        { filePath: 'frontend/src/app/cats/cats.component.spec.ts', imports: [] },
        { filePath: 'backend/seeder.js', imports: [] },
        { filePath: 'eslint.config.mjs', imports: [] },
        { filePath: 'frontend/src/main.ts', imports: [] },
        { filePath: 'backend/config/env.js', imports: [] },
      ]);
      expect(orphans).toEqual([]);
    });
  });
});
