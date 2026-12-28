/**
 * @file server/src/services/vivaService.js
 * @description CodeDNA v2.0 Blueprint-Grounded Viva Engine & SOLO Taxonomy Evaluator.
 * Generates 10-15 categorized viva questions anchored directly in projectBlueprint & AST snippets,
 * backed by Schulte's Block Model (2008), QLCs (Lehtinen et al., 2021-2024), and SOLO Taxonomy (Biggs & Collis, 1982).
 */

'use strict';

const path = require('path');
const { generateStructuredJson } = require('../config/gemini.config');
const scoringConfig = require('../config/scoring.config');
const ScoringEngine = require('./ScoringEngine/ScoringEngine');
const cryptoService = require('./CryptoService');
const { sanitizePath } = require('../utils/pathSanitizer');
const logger = require('../utils/logger');

const SOLO_LEVELS = scoringConfig.SOLO_LEVELS;

const VIVA_CATEGORIES = {
  system_overview: {
    key: 'system_overview',
    label: 'System Overview & Architecture',
    academicBasis: 'Schulte Block Model (2008): Macro Structure & Purpose',
    focus: 'High-level folder layout, stack communication, and separation between frontend, backend, and database.'
  },
  feature_flow: {
    key: 'feature_flow',
    label: 'End-to-End Request & Data Flow',
    academicBasis: 'Schulte Block Model (2008): Relations & Execution Flow',
    focus: 'Tracing a real feature from React/Angular page through API route, middleware, controller, and database model.'
  },
  db_api_design: {
    key: 'db_api_design',
    label: 'Database & API Design Choices',
    academicBasis: 'Schulte Block Model (2008): Blocks & Purpose',
    focus: 'Why schemas have specific fields/references, how API routes are protected, and how state is managed.'
  },
  business_logic: {
    key: 'business_logic',
    label: 'Core Business Logic Check',
    academicBasis: "Questions About Learners' Code / QLCs (Lehtinen et al., 2021-2024)",
    focus: 'Explaining a real controller or service function implementation (validation, computation, state updates).'
  },
  what_if_debugging: {
    key: 'what_if_debugging',
    label: 'What-If Modification & Debugging',
    academicBasis: 'PRIMM Modify & SOLO Extended Abstract (Biggs & Collis, 1982)',
    focus: 'Practical impact of adding a field/feature or handling runtime failures and invalid inputs.'
  }
};

const CATEGORY_ORDER = [
  'system_overview',
  'feature_flow',
  'db_api_design',
  'business_logic',
  'what_if_debugging'
];

const QUESTION_BANK_SCHEMA = {
  type: 'OBJECT',
  properties: {
    questions: {
      type: 'ARRAY',
      description: '10 to 15 project-specific viva questions covering all 5 categories (2-3 per category).',
      items: {
        type: 'OBJECT',
        properties: {
          category: { type: 'STRING', enum: CATEGORY_ORDER },
          difficulty: { type: 'STRING', enum: ['basic', 'intermediate', 'applied'] },
          question: { type: 'STRING' },
          targetFile: { type: 'STRING' },
          targetFunction: { type: 'STRING' },
          plainEnglishContext: { type: 'STRING', description: '1-2 clear sentences telling a non-MERN professor what this file or flow does.' },
          expectedAnswerGuide: {
            type: 'ARRAY',
            items: { type: 'STRING' },
            description: 'Exactly 3 concise plain-English bullet points a genuine author should mention.'
          },
          redFlagIndicator: { type: 'STRING', description: '1 clear sentence describing how a blind vibe-coder typically fails or bluffs here.' },
          expectedConcepts: {
            type: 'ARRAY',
            items: { type: 'STRING' },
            description: '3 to 5 concise technical keywords for automated SOLO matching.'
          }
        },
        required: [
          'category',
          'difficulty',
          'question',
          'targetFile',
          'targetFunction',
          'plainEnglishContext',
          'expectedAnswerGuide',
          'redFlagIndicator',
          'expectedConcepts'
        ]
      }
    }
  },
  required: ['questions']
};

const SOLO_EVALUATION_SCHEMA = {
  type: 'OBJECT',
  properties: {
    evaluations: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          questionId: { type: 'STRING' },
          soloLevel: { type: 'INTEGER' },
          soloLabel: { type: 'STRING', enum: ['Pre-structural', 'Uni-structural', 'Multi-structural', 'Relational', 'Extended Abstract'] },
          score: { type: 'NUMBER' },
          feedback: { type: 'STRING' },
          conceptsIdentified: { type: 'ARRAY', items: { type: 'STRING' } },
          redFlagTriggered: { type: 'BOOLEAN' }
        },
        required: ['questionId', 'soloLevel', 'soloLabel', 'score', 'feedback', 'conceptsIdentified', 'redFlagTriggered']
      }
    },
    overallScore: { type: 'NUMBER' },
    evaluatorNotes: { type: 'STRING' }
  },
  required: ['evaluations', 'overallScore', 'evaluatorNotes']
};

function scoreToSolo(rawScore) {
  const score = Math.max(0, Math.min(100, Math.round(Number(rawScore) || 0)));
  for (const level of [1, 2, 3, 4, 5]) {
    const band = SOLO_LEVELS[level];
    if (score >= band.minScore && score <= band.maxScore) {
      return { ...band, score };
    }
  }
  return { ...SOLO_LEVELS[1], score };
}

function getScoreForSoloLevel(level) {
  const num = Number(level);
  if (!Number.isInteger(num) || !SOLO_LEVELS[num]) {
    const err = new Error(`Invalid SOLO level: ${level}. Expected an integer between 1 and 5.`);
    err.status = 400;
    throw err;
  }
  return SOLO_LEVELS[num].liveClickScore;
}

function trimSnippet(raw = '', maxLines = 35, maxChars = 1400) {
  if (!raw || typeof raw !== 'string') return '';
  const lines = raw.split('\n').slice(0, maxLines).join('\n').trim();
  return lines.length > maxChars ? `${lines.slice(0, maxChars - 3)}...` : lines;
}

function pluralize(count, singular, plural = `${singular}s`) {
  const n = Number(count) || 0;
  return `${n} ${n === 1 ? singular : plural}`;
}

function sliceCodeLines(codeContent = '', startLine = 1, endLine = null, maxLines = 35, maxChars = 1400) {
  if (!codeContent || typeof codeContent !== 'string') return '';
  const lines = codeContent.split('\n');
  const startIdx = Math.max(0, (Number(startLine) || 1) - 1);
  const cappedEnd = endLine
    ? Math.min(lines.length, Math.max(startIdx + 1, Number(endLine)), startIdx + maxLines)
    : Math.min(lines.length, startIdx + maxLines);
  const sliced = lines.slice(startIdx, cappedEnd).join('\n').trim();
  return sliced.length > maxChars ? `${sliced.slice(0, maxChars - 3)}...` : sliced;
}

const NON_SYMBOL_FUNCTIONS = new Set([
  'anonymous', '<anonymous>', '<anon>', 'default', 'inlinehandler',
  'modulehandler', 'architectureoverview', 'systemintegration',
  'dataschemadesign', 'apidesign', 'routemiddleware', 'requesthandler'
]);

function findDeclarationStartLine(codeContent = '', targetFunction = '') {
  if (!codeContent || !targetFunction) return null;
  const cleanFn = String(targetFunction).trim();
  if (!cleanFn || cleanFn.startsWith('[')) return null;
  const shortName = cleanFn.includes('.') ? cleanFn.split('.').pop() : cleanFn;
  if (!shortName || NON_SYMBOL_FUNCTIONS.has(shortName.toLowerCase())) return null;

  const esc = shortName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const lines = codeContent.split('\n');
  const patterns = [
    new RegExp(`^\\s*(?:export\\s+(?:default\\s+)?)?(?:async\\s+)?function\\s+${esc}\\b`),
    new RegExp(`^\\s*(?:export\\s+)?(?:const|let|var)\\s+${esc}\\s*=\\s*(?:async\\s*)?(?:\\(|[A-Za-z_$][\\w$]*\\s*=>|function\\b|asyncHandler\\b|catchAsync\\b|createAsyncThunk\\b)`),
    new RegExp(`^\\s*(?:public|private|protected|static|readonly|override|async|\\s)*${esc}\\s*=\\s*(?:async\\s*)?(?:\\(|[A-Za-z_$][\\w$]*\\s*=>|function\\b|asyncHandler\\b)`),
    new RegExp(`^\\s*(?:public|private|protected|static|async|\\s)*${esc}\\s*\\([^)]*\\)\\s*(?::[^{=]+)?\\{`),
    new RegExp(`(?:^|\\.)\\s*${esc}\\s*=\\s*(?:async\\s*)?(?:function\\b|\\()`),
    new RegExp(`^\\s*(?:export\\s+default\\s+)?class\\s+${esc}\\b`)
  ];

  for (let i = 0; i < lines.length; i++) {
    if (patterns.some((re) => re.test(lines[i]))) {
      return i + 1;
    }
  }
  return null;
}

function findSymbolReferenceLine(codeContent = '', targetFunction = '') {
  if (!codeContent || !targetFunction) return null;
  const cleanFn = String(targetFunction).trim();
  if (!cleanFn || cleanFn.startsWith('[')) return null;
  const shortName = cleanFn.includes('.') ? cleanFn.split('.').pop() : cleanFn;
  if (!shortName || NON_SYMBOL_FUNCTIONS.has(shortName.toLowerCase())) return null;

  const esc = shortName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`\\b${esc}\\b`);
  const lines = codeContent.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (re.test(lines[i])) return i + 1;
  }
  return null;
}

function isTrivialBoilerplate(snippet = '') {
  const lines = snippet.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return true;
  const meaningful = lines.filter((l) => !/^(const|import)\s+.*require\(|from\s+['"]|^\/\/|^\/\*|\*\/$/.test(l));
  return meaningful.length < 2;
}

class VivaService {
  constructor() {
    this.VIVA_CATEGORIES = VIVA_CATEGORIES;
    this.CATEGORY_ORDER = CATEGORY_ORDER;
    this.SOLO_LEVELS = SOLO_LEVELS;
    this.scoreToSolo = scoreToSolo;
    this.getScoreForSoloLevel = getScoreForSoloLevel;
  }

  _resolveCleanFunctionName(targetFile, targetFunction, projectBlueprint) {
    const rawFn = String(targetFunction || '').trim();
    const isGeneric =
      !rawFn ||
      ['inlinehandler', 'anonymous', '<anonymous>', '<anon>', 'modulehandler'].includes(rawFn.toLowerCase()) ||
      rawFn.startsWith('[Handler]');

    if (!isGeneric) return rawFn;

    const cleanTarget = sanitizePath(targetFile || '');
    const pages = projectBlueprint?.frontendPages || [];
    const matchedPage = cleanTarget
      ? pages.find((p) => {
          const pf = sanitizePath(p.file || '');
          return pf === cleanTarget || pf.endsWith(`/${cleanTarget}`) || cleanTarget.endsWith(`/${pf}`);
        })
      : null;

    if (matchedPage?.name) return matchedPage.name;
    if (cleanTarget) {
      return path.posix.basename(cleanTarget).replace(/\.component\.(?:js|ts|jsx|tsx)$/i, '').replace(/\.[^.]+$/, '');
    }
    return rawFn || 'ModuleHandler';
  }

  /**
   * Hydrates a real code snippet and returns both the code snippet and resolved source file
   * so targetFile always agrees with the displayed Monaco source code.
   */
  _hydrateSnippetWithMeta(targetFile, targetFunction, projectBlueprint, fileAnalyses = [], questionText = '') {
    const cleanTarget = sanitizePath(targetFile || '');
    const controllers = projectBlueprint?.controllers || [];
    const shortFn = targetFunction && targetFunction.includes('.') ? targetFunction.split('.').pop() : targetFunction;

    const findFileEntry = (target) => {
      if (!target) return null;
      const tLower = target.toLowerCase();
      return (
        fileAnalyses.find((fa) => sanitizePath(fa.filePath || '').toLowerCase() === tLower) ||
        fileAnalyses.find((fa) => {
          const faClean = sanitizePath(fa.filePath || '').toLowerCase();
          return faClean.endsWith(`/${tLower}`) || faClean.endsWith(tLower) || tLower.endsWith(faClean);
        }) ||
        null
      );
    };

    const matchesCtrlName = (ctrlName) => {
      if (!targetFunction || !ctrlName) return false;
      if (ctrlName === targetFunction) return true;
      if (shortFn && (ctrlName === shortFn || ctrlName.endsWith(`.${shortFn}`))) return true;
      return false;
    };

    const pathMatches = (fileA, fileB) => {
      const a = sanitizePath(fileA || '').toLowerCase();
      const b = sanitizePath(fileB || '').toLowerCase();
      if (!a || !b) return false;
      return a === b || a.endsWith(`/${b}`) || b.endsWith(`/${a}`);
    };

    const extractFromFileEntry = (fa, fnName, allowReferenceAnchor = false) => {
      if (!fa) return '';
      if (fnName && Array.isArray(fa.functions)) {
        const short = fnName.includes('.') ? fnName.split('.').pop() : fnName;
        const fn = fa.functions.find((f) => {
          const n = f.name || f.functionName || '';
          return n === fnName || n === short || n.endsWith(`.${short}`);
        });
        if (fn && fa.codeContent && fn.lineStart > 0) {
          const sliced = sliceCodeLines(fa.codeContent, fn.lineStart, fn.lineEnd || null, 35, 1400);
          if (sliced) return sliced;
        }
        const fnSnippet = fn?.snippet || fn?.body || fn?.code;
        if (fnSnippet && !isTrivialBoilerplate(fnSnippet)) {
          return trimSnippet(fnSnippet);
        }
      }
      if (fa.codeContent && fa.codeContent.trim().length > 0) {
        const declLine = findDeclarationStartLine(fa.codeContent, fnName);
        if (declLine) {
          return sliceCodeLines(fa.codeContent, declLine, null, 35, 1400);
        }
        if (allowReferenceAnchor) {
          const refLine = findSymbolReferenceLine(fa.codeContent, fnName);
          if (refLine) {
            return sliceCodeLines(fa.codeContent, Math.max(1, refLine - 3), null, 35, 1400);
          }
        }
        return trimSnippet(fa.codeContent);
      }
      return '';
    };

    const targetFileEntry = findFileEntry(cleanTarget);
    const sameFileCtrl = controllers.find((c) => matchesCtrlName(c.name) && cleanTarget && pathMatches(c.file, cleanTarget));
    const crossFileCtrl = controllers.find((c) => matchesCtrlName(c.name));

    // 1. Same-file controller or declaration exists inside cleanTarget
    if (sameFileCtrl) {
      const resolvedFile = sanitizePath(sameFileCtrl.file) || cleanTarget;
      const fa = targetFileEntry || findFileEntry(resolvedFile);
      if (fa?.codeContent) {
        const startLine = sameFileCtrl.lineStart || findDeclarationStartLine(fa.codeContent, targetFunction) || 1;
        const sliced = sliceCodeLines(fa.codeContent, startLine, null, 35, 1400);
        if (sliced) return { codeSnippet: sliced, resolvedFile };
      }
      if (sameFileCtrl.snippet) {
        return { codeSnippet: trimSnippet(sameFileCtrl.snippet), resolvedFile };
      }
    }

    if (targetFileEntry) {
      const declInTarget = findDeclarationStartLine(targetFileEntry.codeContent, targetFunction);
      const fnInTarget = Array.isArray(targetFileEntry.functions) && targetFunction
        ? targetFileEntry.functions.find((f) => {
            const n = f.name || f.functionName || '';
            return n === targetFunction || (shortFn && (n === shortFn || n.endsWith(`.${shortFn}`)));
          })
        : null;
      if (declInTarget || fnInTarget) {
        const codeSnippet = extractFromFileEntry(targetFileEntry, targetFunction, false);
        if (codeSnippet) {
          return { codeSnippet, resolvedFile: sanitizePath(targetFileEntry.filePath) || cleanTarget };
        }
      }
    }

    // 2. targetFunction lives in another controller vs explicit question anchor on cleanTarget (e.g. route/UI file)
    const targetBase = cleanTarget ? path.posix.basename(cleanTarget).toLowerCase() : '';
    const qLower = String(questionText || '').toLowerCase();
    const isRouteFile = /(?:^|\/)routes?\//i.test(cleanTarget) || /routes?\.(?:js|ts)$/i.test(cleanTarget);
    const isExplicitTargetAnchor = Boolean(
      targetFileEntry?.codeContent &&
      (
        (targetBase && qLower.includes(targetBase)) ||
        (isRouteFile && /\b(?:inspect route|route file|middleware|router\.)\b/i.test(qLower))
      )
    );

    if (isExplicitTargetAnchor) {
      const codeSnippet = extractFromFileEntry(targetFileEntry, targetFunction, true);
      if (codeSnippet) {
        return { codeSnippet, resolvedFile: sanitizePath(targetFileEntry.filePath) || cleanTarget };
      }
    }

    if (crossFileCtrl) {
      const resolvedFile = sanitizePath(crossFileCtrl.file) || cleanTarget;
      const ctrlFa = findFileEntry(resolvedFile);
      if (ctrlFa?.codeContent) {
        const startLine = crossFileCtrl.lineStart || findDeclarationStartLine(ctrlFa.codeContent, crossFileCtrl.name || targetFunction) || 1;
        const sliced = sliceCodeLines(ctrlFa.codeContent, startLine, null, 35, 1400);
        if (sliced) return { codeSnippet: sliced, resolvedFile };
      }
      if (crossFileCtrl.snippet) {
        return { codeSnippet: trimSnippet(crossFileCtrl.snippet), resolvedFile };
      }
    }

    if (targetFileEntry) {
      const codeSnippet = extractFromFileEntry(targetFileEntry, targetFunction, true);
      if (codeSnippet) {
        return { codeSnippet, resolvedFile: sanitizePath(targetFileEntry.filePath) || cleanTarget };
      }
    }

    // 3. Fallback to first controller / source file, updating resolvedFile to match snippet origin
    if (controllers[0]?.snippet) {
      return {
        codeSnippet: trimSnippet(controllers[0].snippet),
        resolvedFile: sanitizePath(controllers[0].file) || cleanTarget || 'app.js'
      };
    }
    const anySource = fileAnalyses.find((f) => f.codeContent && f.codeContent.trim().length > 0);
    if (anySource) {
      return {
        codeSnippet: trimSnippet(anySource.codeContent),
        resolvedFile: sanitizePath(anySource.filePath) || cleanTarget || 'app.js'
      };
    }

    // 4. Structured blueprint summary if repository files carried no raw source
    const bpStack = projectBlueprint?.stackProfile?.frameworkType || 'Full-Stack JavaScript';
    return {
      codeSnippet: [
        `// Architecture Anchor: ${targetFunction || 'Application Module'}`,
        `// Target File: ${cleanTarget || 'project-root'}`,
        `// Stack: ${bpStack}`,
        `// Focus: Explain responsibility, request/data flow, and error handling.`
      ].join('\n'),
      resolvedFile: cleanTarget || 'project-root'
    };
  }

  /**
   * Hydrates a real code snippet from projectBlueprint controllers or fileAnalyses.
   */
  _hydrateSnippet(targetFile, targetFunction, projectBlueprint, fileAnalyses = []) {
    return this._hydrateSnippetWithMeta(targetFile, targetFunction, projectBlueprint, fileAnalyses).codeSnippet;
  }

  _normalizeQuestion(raw, categoryKey, indexWithinCategory, projectBlueprint, fileAnalyses) {
    const catMeta = VIVA_CATEGORIES[categoryKey] || VIVA_CATEGORIES.system_overview;
    const requestedTargetFile = sanitizePath(raw.targetFile || raw.fileName || '') || 'app.js';
    const targetFunction = this._resolveCleanFunctionName(requestedTargetFile, raw.targetFunction || raw.functionName, projectBlueprint);

    let snippet = '';
    let cleanTargetFile = requestedTargetFile;
    if (raw.codeSnippet && !isTrivialBoilerplate(raw.codeSnippet) && raw.codeSnippet.length > 30) {
      snippet = trimSnippet(raw.codeSnippet);
    } else {
      const hydrated = this._hydrateSnippetWithMeta(requestedTargetFile, targetFunction, projectBlueprint, fileAnalyses, raw.question);
      snippet = hydrated.codeSnippet;
      if (hydrated.resolvedFile) {
        cleanTargetFile = hydrated.resolvedFile;
      }
    }

    const guide = Array.isArray(raw.expectedAnswerGuide)
      ? raw.expectedAnswerGuide.map((s) => String(s).trim()).filter(Boolean)
      : [];
    while (guide.length < 3) {
      guide.push(
        guide.length === 0
          ? `Identifies the role of ${path.posix.basename(cleanTargetFile)} inside the project.`
          : guide.length === 1
          ? `Explains how data or control moves through ${targetFunction} step by step.`
          : 'Describes validation, response status codes, or failure handling.'
      );
    }

    const concepts = Array.isArray(raw.expectedConcepts) && raw.expectedConcepts.length > 0
      ? raw.expectedConcepts.map((c) => String(c).trim()).filter(Boolean).slice(0, 5)
      : [path.posix.basename(cleanTargetFile), targetFunction, catMeta.label];

    return {
      id: raw.id || `viva-${catMeta.key}-${indexWithinCategory}`,
      category: catMeta.key,
      categoryLabel: catMeta.label,
      academicBasis: catMeta.academicBasis,
      difficulty: ['basic', 'intermediate', 'applied'].includes(raw.difficulty) ? raw.difficulty : 'intermediate',
      question: String(raw.question || '').trim(),
      targetFile: cleanTargetFile,
      fileName: cleanTargetFile,
      targetFunction,
      plainEnglishContext: String(raw.plainEnglishContext || `Focuses on ${path.posix.basename(cleanTargetFile)} (${catMeta.label}).`).trim(),
      codeSnippet: snippet,
      expectedAnswerGuide: guide.slice(0, 3),
      redFlagIndicator: String(raw.redFlagIndicator || 'Candidate repeats textbook definitions or vague buzzwords without referencing how this specific file behaves.').trim(),
      expectedConcepts: concepts
    };
  }

  /**
   * Builds a lightweight inferred blueprint when callers only supply fileAnalyses.
   */
  _inferLightweightBlueprint(fileAnalyses = []) {
    const paths = fileAnalyses.map((f) => sanitizePath(f.filePath || '')).filter(Boolean);
    const hasReact = fileAnalyses.some((f) => /react|useState|useEffect|\.jsx$/i.test((f.codeContent || '') + (f.filePath || '')));
    const hasAngular = fileAnalyses.some((f) => /@angular\/core|@Component/.test(f.codeContent || ''));
    const hasExpress = fileAnalyses.some((f) => /express|router\.(get|post|put|delete)|app\.use/.test(f.codeContent || ''));
    const hasMongoose = fileAnalyses.some((f) => /mongoose|Schema\(/.test(f.codeContent || ''));

    const controllers = [];
    for (const fa of fileAnalyses) {
      const cleanPath = sanitizePath(fa.filePath || '');
      for (const fn of fa.functions || []) {
        const fnName = fn.name || fn.functionName;
        if (fnName && !['anonymous', '<anonymous>', '<anon>', 'default'].includes(fnName)) {
          controllers.push({
            name: fnName,
            file: cleanPath,
            isAsync: /async\s+/.test(fn.snippet || fa.codeContent || ''),
            hasTryCatch: /try\s*\{/.test(fn.snippet || fa.codeContent || ''),
            modelsReferenced: [],
            httpStatusCodes: [],
            snippet: fn.snippet || fa.codeContent || ''
          });
        }
      }
    }

    return {
      stackProfile: {
        frameworkType: hasAngular && hasExpress ? 'MEAN' : hasReact && hasExpress ? 'MERN' : hasExpress ? 'Express-API' : 'Full-Stack-JS',
        frontendFramework: hasAngular ? 'Angular' : hasReact ? 'React' : 'None',
        backendFramework: hasExpress ? 'Express' : 'None',
        database: hasMongoose ? 'MongoDB/Mongoose' : 'None',
        stateManagement: [],
        authMechanisms: [],
        realtime: false
      },
      models: [],
      routes: [],
      controllers: controllers.slice(0, 12),
      frontendPages: paths
        .filter((p) => /\.(jsx|tsx)$|pages\/|components\/|component\.ts$/i.test(p))
        .slice(0, 8)
        .map((p) => ({
          name: path.posix.basename(p).replace(/\.[^.]+$/, ''),
          file: p,
          kind: 'page',
          hooksOrDecorators: [],
          apiCalls: [],
          stateSlicesUsed: []
        })),
      featureFlows: [],
      summaryCounts: {
        totalFiles: fileAnalyses.length,
        frontendFiles: fileAnalyses.filter((f) => f.layer === 'frontend').length,
        backendFiles: fileAnalyses.filter((f) => f.layer === 'backend').length,
        sharedFiles: fileAnalyses.filter((f) => f.layer === 'shared').length,
        testFiles: 0,
        modelsCount: 0,
        routesCount: 0,
        controllersCount: controllers.length,
        pagesCount: 0,
        featureFlowsCount: 0
      }
    };
  }

  /**
   * Deterministic offline generator producing 10-14 personalized questions across all 5 categories.
   */
  _buildDeterministicQuestionBank({ projectBlueprint, fileAnalyses = [], iso5055Health = null, provenance = null }) {
    const bp = projectBlueprint || this._inferLightweightBlueprint(fileAnalyses);
    const stack = bp.stackProfile || {};
    const models = bp.models || [];
    const routes = bp.routes || [];
    const controllers = bp.controllers || [];
    const pages = bp.frontendPages || [];
    const flows = bp.featureFlows || [];

    const firstFile = sanitizePath(fileAnalyses[0]?.filePath || pages[0]?.file || routes[0]?.file || models[0]?.file || 'app.js');
    const backendEntry = routes[0]?.file || controllers[0]?.file || firstFile;
    const primaryPage = pages[0] || { name: 'Frontend View', file: firstFile, hooksOrDecorators: [], apiCalls: [] };
    const primaryModel = models[0] || null;
    const secondModel = models[1] || primaryModel;
    const primaryRoute = routes[0] || null;
    const secondRoute = routes[1] || primaryRoute;
    const primaryCtrl = controllers[0] || null;
    const secondCtrl = controllers[1] || controllers[0] || null;
    const primaryFlow = flows[0] || null;
    const secondFlow = flows[1] || null;

    const byCategory = {
      system_overview: [],
      feature_flow: [],
      db_api_design: [],
      business_logic: [],
      what_if_debugging: []
    };

    // 1. system_overview (2 questions)
    byCategory.system_overview.push({
      difficulty: 'basic',
      targetFile: primaryPage.file || firstFile,
      targetFunction: primaryPage.name || 'ArchitectureOverview',
      question: `Walk us through the overall architecture of this ${stack.frameworkType || 'full-stack'} project. How are the client UI (${pluralize(pages.length, 'module')}), backend API (${pluralize(routes.length, 'endpoint')}), and ${stack.database || 'database'} organized and connected?`,
      plainEnglishContext: `Asks the student to explain the big-picture separation of frontend, server API, and database layers across the ${stack.frameworkType || 'project'} repository.`,
      expectedAnswerGuide: [
        `Identifies the client tier (${stack.frontendFramework || 'UI'} components/pages such as ${path.posix.basename(primaryPage.file)}) and how it calls the server over HTTP/JSON.`,
        `Explains how backend Express routing (${path.posix.basename(backendEntry)}) delegates requests into controllers and ${stack.database || 'database'} models.`,
        'Describes why UI state, API validation, and persistence are separated across directories rather than mixed in one file.'
      ],
      redFlagIndicator: 'Recites a generic textbook definition of MERN/MEAN without naming any actual folder, route, or screen from their repository.',
      expectedConcepts: ['Client-Server Separation', stack.frontendFramework || 'UI Layer', stack.backendFramework || 'Express API', stack.database || 'Database']
    });

    const stateInfo = stack.stateManagement?.length ? stack.stateManagement.join(', ') : 'React hooks / local component state';
    const authInfo = stack.authMechanisms?.length ? stack.authMechanisms.join(', ') : 'server request validation & middleware';
    byCategory.system_overview.push({
      difficulty: 'intermediate',
      targetFile: routes[0]?.file || primaryPage.file || firstFile,
      targetFunction: 'SystemIntegration',
      question: `How do authentication/access control (${authInfo}) and client-side state (${stateInfo}) coordinate across the app? What starts up first when someone opens the app and submits data?`,
      plainEnglishContext: 'Checks whether the developer understands how authentication credentials and frontend state stay synchronized across requests.',
      expectedAnswerGuide: [
        `Explains how credentials/tokens (${authInfo}) are attached or checked before protected backend routes execute.`,
        `Describes how frontend state (${stateInfo}) stores session or application data and refreshes after API responses.`,
        'Explains CORS, environment configuration (.env), or JSON payload parsing between frontend and backend ports.'
      ],
      redFlagIndicator: 'Claims tokens or state "just work automatically" without knowing where credentials are stored or how middleware inspects them.',
      expectedConcepts: [authInfo, stateInfo, 'Environment Config', 'Middleware']
    });

    // 2. feature_flow (2-3 questions)
    if (primaryFlow) {
      const uiFile = primaryFlow.frontendFiles?.[0] || primaryPage.file;
      const endpointText = primaryFlow.endpoints?.[0] || (primaryRoute ? `${primaryRoute.method} ${primaryRoute.path}` : 'the API endpoint');
      const ctrlText = primaryFlow.controllers?.[0] || primaryCtrl?.name || 'the route handler';
      const modelText = primaryFlow.models?.[0] || primaryModel?.name || 'database model';
      byCategory.feature_flow.push({
        difficulty: 'basic',
        targetFile: uiFile || backendEntry,
        targetFunction: ctrlText,
        question: `Trace "${primaryFlow.featureName}" end-to-end: when a user triggers this flow in "${path.posix.basename(uiFile || primaryPage.file)}", how does the request travel through ${endpointText}, middleware${primaryFlow.middlewares?.length ? ` (${primaryFlow.middlewares.join(', ')})` : ''}, controller "${ctrlText}", and the "${modelText}" schema?`,
        plainEnglishContext: `Guides evaluators step-by-step through ${primaryFlow.featureName} from UI action down to database save/query and back.`,
        expectedAnswerGuide: [
          `Starts from the UI trigger in ${path.posix.basename(uiFile || primaryPage.file)} showing the payload and HTTP call to ${endpointText}.`,
          `Traces router dispatch, any middleware (${primaryFlow.middlewares?.join(', ') || 'request parsing'}), and controller ${ctrlText}.`,
          `Explains the ${modelText} database operation and exact HTTP status + JSON returned to update the screen.`
        ],
        redFlagIndicator: 'Skips the API contract completely or cannot say which route, controller, or database collection handles the button click.',
        expectedConcepts: [endpointText, ctrlText, modelText, 'HTTP Response']
      });
    } else {
      byCategory.feature_flow.push({
        difficulty: 'basic',
        targetFile: primaryRoute?.file || backendEntry,
        targetFunction: primaryRoute?.handlerName || primaryCtrl?.name || 'requestHandler',
        question: `Trace an end-to-end request starting from "${path.posix.basename(primaryPage.file)}" to backend "${primaryRoute ? `${primaryRoute.method} ${primaryRoute.path}` : path.posix.basename(backendEntry)}" and back to the UI. What data is sent and returned at each step?`,
        plainEnglishContext: 'Verifies the student can follow one real user action from frontend click through backend processing to database and UI update.',
        expectedAnswerGuide: [
          `Names the frontend trigger/hook inside ${path.posix.basename(primaryPage.file)} dispatching the HTTP request.`,
          `Explains how ${path.posix.basename(primaryRoute?.file || backendEntry)} routes the request to ${primaryRoute?.handlerName || primaryCtrl?.name || 'its handler'}.`,
          'Explains the response JSON structure and how frontend state re-renders the updated result.'
        ],
        redFlagIndicator: 'Gives a vague "frontend calls backend" summary without naming HTTP methods, request body fields, or response shapes.',
        expectedConcepts: ['HTTP Request', path.posix.basename(primaryPage.file), primaryRoute?.handlerName || 'Handler', 'State Update']
      });
    }

    byCategory.feature_flow.push({
      difficulty: 'intermediate',
      targetFile: secondFlow?.frontendFiles?.[0] || secondRoute?.file || primaryPage.file,
      targetFunction: secondFlow?.controllers?.[0] || secondRoute?.handlerName || primaryPage.name,
      question: secondFlow
        ? `Walk through "${secondFlow.featureName}" (${secondFlow.endpoints?.[0] || 'secondary endpoint'}). How do frontend components and backend handlers synchronize state when this operation succeeds or returns a 4xx/5xx status?`
        : `In "${path.posix.basename(primaryPage.file)}" (${primaryPage.hooksOrDecorators?.join(', ') || 'component lifecycle'}), when do API calls execute and how does the UI reflect loading, success, and error responses?`,
      plainEnglishContext: 'Tests whether the student understands asynchronous lifecycle updates and HTTP status propagation between UI and Express.',
      expectedAnswerGuide: [
        'Explains when the HTTP request fires (form submit handler or lifecycle hook/effect) and what parameters/headers it includes.',
        'Shows how the backend middleware/route validates input or auth before returning 2xx success vs 4xx/5xx error JSON.',
        'Explains how the frontend updates local/store state or renders error feedback based on the returned status.'
      ],
      redFlagIndicator: 'Assumes API requests always succeed synchronously and cannot explain how non-200 error payloads reach the UI.',
      expectedConcepts: ['Async Lifecycle', 'Status Codes', 'State Synchronization']
    });

    if (routes.length >= 2 || flows.length >= 2) {
      const targetR = secondRoute || primaryRoute;
      const routeHandlerLabel = targetR.handlerName && targetR.handlerName !== 'inlineHandler'
        ? targetR.handlerName
        : path.posix.basename(targetR.file).replace(/\.[^.]+$/, '');
      byCategory.feature_flow.push({
        difficulty: 'applied',
        targetFile: targetR.file,
        targetFunction: routeHandlerLabel,
        question: `Inspect route "${targetR.method} ${targetR.path}" in "${path.posix.basename(targetR.file)}". What happens before "${routeHandlerLabel}" runs${targetR.middlewares?.length ? ` (especially in [${targetR.middlewares.join(', ')}])` : ''}, and what can short-circuit the request early?`,
        plainEnglishContext: 'Checks comprehension of Express middleware ordering and early-rejection control flow.',
        expectedAnswerGuide: [
          `Explains Express execution order from router mount prefix to ${targetR.method} ${targetR.path}.`,
          `Describes middleware guards (${targetR.middlewares?.join(', ') || 'body/param checks'}) calling next() vs returning 401/403/400.`,
          `Explains what validated data (${targetR.middlewares?.length ? 'e.g., req.user / req.body' : 'req.params / req.body'}) reaches ${routeHandlerLabel}.`
        ],
        redFlagIndicator: 'Confuses middleware execution with React rendering or does not know what calls next() vs ending the response.',
        expectedConcepts: ['Middleware Chain', 'next()', targetR.path, 'Early Response']
      });
    }

    // 3. db_api_design (2 questions)
    if (primaryModel) {
      const hasRealFields = Array.isArray(primaryModel.fields) && primaryModel.fields.length > 0;
      const fieldsPreview = hasRealFields ? primaryModel.fields.slice(0, 6).join(', ') : '';
      const hasRefs = Array.isArray(primaryModel.references) && primaryModel.references.length > 0;
      const refsText = hasRefs ? primaryModel.references.join(', ') : 'other collections';
      const schemaDetailsParts = [];
      if (hasRealFields) schemaDetailsParts.push(`fields: ${fieldsPreview}`);
      if (hasRefs) schemaDetailsParts.push(`references: ${refsText}`);
      const schemaDetailsClause = schemaDetailsParts.length > 0 ? ` (${schemaDetailsParts.join('; ')})` : '';
      const modelFile = primaryModel.file || firstFile;
      byCategory.db_api_design.push({
        difficulty: 'intermediate',
        targetFile: modelFile,
        targetFunction: primaryModel.name,
        question: `Look at the "${primaryModel.name}" schema in "${path.posix.basename(modelFile)}"${schemaDetailsClause}. Why were these fields and ${hasRefs ? 'ObjectId references' : 'schema constraints'} designed this way instead of embedding everything into one flat document?`,
        plainEnglishContext: hasRealFields
          ? `Evaluates data modeling decisions in MongoDB/Mongoose for ${primaryModel.name} (${fieldsPreview}).`
          : `Evaluates data modeling decisions and schema validation for ${primaryModel.name}.`,
        expectedAnswerGuide: [
          hasRealFields
            ? `Explains why ${primaryModel.name} stores ${fieldsPreview} cleanly with required types/defaults.`
            : `Explains how ${primaryModel.name} structures fields, required rules, and defaults cleanly.`,
          hasRefs
            ? `Justifies referencing ${refsText} via ObjectId (avoiding data duplication and supporting .populate() queries).`
            : 'Explains validation rules, unique constraints, or timestamps on the schema.',
          'Discusses query patterns (how controllers lookup or update this model cleanly).'
        ],
        redFlagIndicator: 'Cannot name more than 1-2 fields in their own schema or has no idea what ObjectId references/schema types enforce.',
        expectedConcepts: [primaryModel.name, ...(hasRealFields ? primaryModel.fields.slice(0, 2) : ['Schema Validation']), ...(hasRefs ? primaryModel.references.slice(0, 2) : ['Mongoose ODM'])]
      });
    } else {
      byCategory.db_api_design.push({
        difficulty: 'intermediate',
        targetFile: backendEntry,
        targetFunction: 'DataSchemaDesign',
        question: `How is application data structured, validated, and persisted on the server side around "${path.posix.basename(backendEntry)}"? Why did you choose this document/object layout?`,
        plainEnglishContext: 'Probes server-side data structure, persistence choices, and input validation design.',
        expectedAnswerGuide: [
          'Identifies the primary data entities and required fields persisted by the backend.',
          'Explains server-side validation rules before saving or querying records.',
          'Justifies the chosen data relationships and consistency guarantees.'
        ],
        redFlagIndicator: 'Cannot describe what fields the backend stores or confuses UI form fields with backend validation.',
        expectedConcepts: ['Data Schema', 'Validation', 'Persistence']
      });
    }

    const apiTarget = primaryRoute || secondRoute;
    const secMetrics = iso5055Health?.security?.metrics;
    byCategory.db_api_design.push({
      difficulty: 'applied',
      targetFile: apiTarget?.file || secondModel?.file || backendEntry,
      targetFunction: apiTarget?.handlerName || secondModel?.name || 'ApiDesign',
      question: apiTarget
        ? `Why is "${apiTarget.method} ${apiTarget.path}" structured with this HTTP verb and ${apiTarget.middlewares?.length ? `middleware [${apiTarget.middlewares.join(', ')}]` : 'access policy'}?${secMetrics && !secMetrics.hasRateLimit ? ' Also notice rate limiting / security headers are absent in backend checks — which routes need strict protection first?' : ''}`
        : `How are REST endpoints organized and secured against unauthenticated requests or malformed payloads across your backend API?`,
      plainEnglishContext: 'Checks REST design sense (HTTP methods, route protection, and API security hygiene).',
      expectedAnswerGuide: [
        `Justifies HTTP verb semantics (${apiTarget?.method || 'GET/POST/PUT/DELETE'}) and URL naming for ${apiTarget?.path || 'resource endpoints'}.`,
        `Explains authorization & input checks (${apiTarget?.middlewares?.join(', ') || 'role/token/payload guards'}) protecting write operations.`,
        'Identifies concrete API hardening measures (security headers, rate limiting, or sanitized request fields).'
      ],
      redFlagIndicator: 'Uses POST or GET interchangeably without understanding idempotency or cannot distinguish authentication (who you are) from authorization (what you can modify).',
      expectedConcepts: [apiTarget?.method || 'REST Semantics', 'Authorization', 'Input Validation', 'Security Hygiene']
    });

    // 4. business_logic (2-3 questions grounded in real non-trivial functions)
    const logicCandidates = [];
    for (const c of controllers) {
      if (c.snippet && !isTrivialBoilerplate(c.snippet)) logicCandidates.push({ name: c.name, file: c.file, snippet: c.snippet, meta: c });
    }
    if (logicCandidates.length < 3) {
      for (const fa of fileAnalyses) {
        const cPath = sanitizePath(fa.filePath || '');
        for (const fn of fa.functions || []) {
          const fnName = fn.name || fn.functionName;
          const sn = fn.snippet || fn.body || '';
          if (
            fnName &&
            !['anonymous', '<anonymous>', '<anon>', 'default', 'inlinehandler'].includes(fnName.toLowerCase()) &&
            !fnName.startsWith('[Handler]') &&
            !isTrivialBoilerplate(sn) &&
            !logicCandidates.some((x) => x.name === fnName && x.file === cPath)
          ) {
            logicCandidates.push({ name: fnName, file: cPath, snippet: sn, meta: null });
          }
        }
      }
    }

    const primaryLogic = logicCandidates[0] || { name: path.posix.basename(firstFile).replace(/\.[^.]+$/, ''), file: firstFile, snippet: fileAnalyses[0]?.codeContent || '', meta: null };
    byCategory.business_logic.push({
      difficulty: 'intermediate',
      targetFile: primaryLogic.file,
      targetFunction: primaryLogic.name,
      question: `Looking directly at "${primaryLogic.name}" in "${path.posix.basename(primaryLogic.file)}", walk through its internal logic line by line. What inputs does it expect, what computation or database calls does it execute, and why does it return those status codes/outputs?`,
      plainEnglishContext: `Targets real code in ${path.posix.basename(primaryLogic.file)} to verify the author personally understands how ${primaryLogic.name} works.`,
      expectedAnswerGuide: [
        `Identifies exact input parameters/variables read inside ${primaryLogic.name}.`,
        `Explains the core conditional rules, async operations${primaryLogic.meta?.modelsReferenced?.length ? ` on ${primaryLogic.meta.modelsReferenced.join(', ')}` : ''}, or state updates.`,
        `Explains return values${primaryLogic.meta?.httpStatusCodes?.length ? ` (status ${primaryLogic.meta.httpStatusCodes.join('/')})` : ''} and error branches.`
      ],
      redFlagIndicator: 'Reads variable names aloud without explaining what condition is checked or why the operation must run in that sequence.',
      expectedConcepts: [primaryLogic.name, path.posix.basename(primaryLogic.file), ...(primaryLogic.meta?.modelsReferenced?.slice(0, 2) || ['Async Execution', 'Business Rules'])]
    });

    const secondaryLogic = logicCandidates[1] || {
      name: primaryPage.name || 'ClientHandler',
      file: primaryPage.file || firstFile,
      snippet: this._hydrateSnippet(primaryPage.file, primaryPage.name, bp, fileAnalyses),
      meta: null
    };
    byCategory.business_logic.push({
      difficulty: 'intermediate',
      targetFile: secondaryLogic.file,
      targetFunction: secondaryLogic.name,
      question: `In "${secondaryLogic.name}" inside "${path.posix.basename(secondaryLogic.file)}", explain the key implementation decisions. Why is this logic structured this way rather than inside another module?`,
      plainEnglishContext: `Inspects a second distinct module (${path.posix.basename(secondaryLogic.file)}) so candidates cannot prepare only one entry file.`,
      expectedAnswerGuide: [
        `Describes the exact responsibility of ${secondaryLogic.name} inside ${path.posix.basename(secondaryLogic.file)}.`,
        'Explains key state transitions, async calls, or helper logic inside the snippet.',
        'Justifies separating this logic into its own handler/component instead of coupling it elsewhere.'
      ],
      redFlagIndicator: 'Gives boilerplate answers ("it just handles the logic") without pointing to actual branches, queries, or hooks in the snippet.',
      expectedConcepts: [secondaryLogic.name, path.posix.basename(secondaryLogic.file), 'Separation of Concerns']
    });

    if (logicCandidates[2]) {
      const third = logicCandidates[2];
      byCategory.business_logic.push({
        difficulty: 'applied',
        targetFile: third.file,
        targetFunction: third.name,
        question: `Examine "${third.name}" in "${path.posix.basename(third.file)}". Explain any edge-case checks, error handling, or data transformations performed before completing the operation.`,
        plainEnglishContext: `Deep-dive business-logic check anchored on ${third.name} in ${path.posix.basename(third.file)}.`,
        expectedAnswerGuide: [
          `Explains incoming payload or state transformed inside ${third.name}.`,
          'Identifies boundary guards, validation checks, or try/catch protection in the function.',
          'Explains downstream consumers or callers that depend on its return format.'
        ],
        redFlagIndicator: 'Cannot identify what triggers the fallback/catch branch or what type the function returns.',
        expectedConcepts: [third.name, 'Validation', 'Error Control']
      });
    }

    // 5. what_if_debugging (2-3 practical modification & resilience questions)
    const modTargetModel = primaryModel?.name || 'main database model';
    const modModelFile = primaryModel?.file || firstFile;
    byCategory.what_if_debugging.push({
      difficulty: 'applied',
      targetFile: modModelFile,
      targetFunction: modTargetModel,
      question: `What-If Modification: Suppose the panel asks you right now to add a new required field (for example, "priorityNote" or "verifiedBy") to "${modTargetModel}" (${path.posix.basename(modModelFile)}) and show it in "${path.posix.basename(primaryPage.file)}". Which exact files across schema, API controller, and UI must change and in what order?`,
      plainEnglishContext: 'Practical cross-layer impact test — genuine authors know every touchpoint when a feature changes.',
      expectedAnswerGuide: [
        `Updates the schema definition inside ${path.posix.basename(modModelFile)} (type, required/default constraints).`,
        `Updates backend controller/validation (${path.posix.basename(primaryCtrl?.file || backendEntry)}) so the new field is accepted and persisted cleanly.`,
        `Updates the UI form/state/display inside ${path.posix.basename(primaryPage.file)} (and state slice if used) while handling existing records safely.`
      ],
      redFlagIndicator: 'Claims you only need to add an HTML input on the frontend, forgetting Mongoose schema fields, controller destructuring, and migration defaults.',
      expectedConcepts: [modTargetModel, path.posix.basename(primaryPage.file), 'Cross-Layer Impact', 'Controller Validation']
    });

    const errTargetCtrl = primaryCtrl || secondCtrl || { name: primaryRoute?.handlerName || primaryLogic.name, file: primaryRoute?.file || primaryLogic.file, hasTryCatch: false };
    byCategory.what_if_debugging.push({
      difficulty: 'applied',
      targetFile: errTargetCtrl.file,
      targetFunction: errTargetCtrl.name,
      question: errTargetCtrl.hasTryCatch === false
        ? `Debugging Scenario: Notice "${errTargetCtrl.name}" in "${path.posix.basename(errTargetCtrl.file)}" currently has no explicit try/catch block around async database/network calls. What happens to the client request and Node.js server if MongoDB throws a validation or connection error, and how would you fix it?`
        : `Debugging Scenario: In "${errTargetCtrl.name}" (${path.posix.basename(errTargetCtrl.file)}), what happens if a client sends a malformed ObjectId, missing required field, or MongoDB disconnects mid-request? Walk through the exact error path and status codes.`,
      plainEnglishContext: 'Tests debugging maturity around unhandled promise rejections, invalid IDs (CastError), and HTTP error propagation.',
      expectedAnswerGuide: [
        'Explains that unhandled promise rejections cause hanging requests or crash/error-middleware bypass unless wrapped properly.',
        'Distinguishes client input/Cast errors (400/404) from unexpected server/DB failures (500).',
        'Shows how try/catch (or async wrapper -> next(err)) returns clean JSON error responses without hanging the browser.'
      ],
      redFlagIndicator: 'Answers "try-catch catches everything" without knowing why missing catch blocks hang requests or which HTTP code differentiates client bad input from server failure.',
      expectedConcepts: ['Error Propagation', 'try/catch', 'HTTP Status 400 vs 500', errTargetCtrl.name]
    });

    const result = [];
    for (const catKey of CATEGORY_ORDER) {
      const list = byCategory[catKey];
      list.forEach((rawQ, i) => {
        result.push(this._normalizeQuestion(rawQ, catKey, i + 1, bp, fileAnalyses));
      });
    }

    return result.slice(0, 15);
  }

  /**
   * Generates the full 10-15 categorized Blueprint-Grounded Viva Question Bank.
   * Uses centralized Gemini XAI primarily and deterministically guarantees >= 2 questions per category.
   */
  async generateVivaQuestionBank({ projectBlueprint = null, fileAnalyses = [], iso5055Health = null, provenance = null } = {}) {
    const bp = projectBlueprint || this._inferLightweightBlueprint(fileAnalyses);
    const deterministicBank = this._buildDeterministicQuestionBank({
      projectBlueprint: bp,
      fileAnalyses,
      iso5055Health,
      provenance
    });

    const compactBlueprint = {
      stackProfile: bp.stackProfile,
      models: (bp.models || []).slice(0, 12),
      routes: (bp.routes || []).slice(0, 20),
      controllers: (bp.controllers || []).slice(0, 12).map(({ name, file, modelsReferenced, hasTryCatch }) => ({
        name, file, modelsReferenced, hasTryCatch
      })),
      frontendPages: (bp.frontendPages || []).slice(0, 12),
      featureFlows: (bp.featureFlows || []).slice(0, 8),
      iso5055Summary: iso5055Health ? {
        overallScore: iso5055Health.overallScore,
        maintainability: iso5055Health.maintainability?.plainEnglishSummary,
        reliability: iso5055Health.reliability?.plainEnglishSummary,
        security: iso5055Health.security?.plainEnglishSummary
      } : null,
      provenanceSummary: provenance ? { sourceType: provenance.sourceType, commitCount: provenance.commitCount || 0 } : null
    };

    const systemInstruction = `You are designing a fair, practical oral viva examination bank for a Pakistani Computer Science university FYP evaluation panel.

Generate 10 to 15 personalized questions (at least 2 for EACH of these exact 5 categories):
1. system_overview — Schulte Block Model (2008): Macro Structure & Purpose
2. feature_flow — Schulte Block Model (2008): Relations & Execution Flow
3. db_api_design — Schulte Block Model (2008): Blocks & Purpose
4. business_logic — Questions About Learners' Code / QLCs (Lehtinen et al., 2021-2024)
5. what_if_debugging — PRIMM Modify & SOLO Extended Abstract (Biggs & Collis, 1982)

TONE & QUALITY RULES:
- Anchor EVERY question directly in real filenames, models, routes, controllers, hooks, and featureFlows from the provided projectBlueprint.
- Keep questions conversational, practical, and clear so professors ask things real software developers should know — avoid obscure compiler trivia.
- Give non-MERN professors a crystal-clear plainEnglishContext (1-2 sentences) and EXACTLY 3 concise plain-English expectedAnswerGuide points.
- Provide a sharp redFlagIndicator spotting someone who vibe-coded/copied code without comprehension.
- Reference strictly verifiable project blueprint artifacts and AST facts; avoid opaque neural buzzwords or compiler trivia.
- Output strictly valid JSON conforming to the schema.`;

    const aiResult = await generateStructuredJson({
      systemInstruction,
      userPrompt: `Generate a 10-15 question personalized Viva Question Bank for this codebase blueprint:\n\n${JSON.stringify(compactBlueprint, null, 2)}`,
      responseSchema: QUESTION_BANK_SCHEMA,
      temperature: 0.25,
      topP: 0.85,
      maxOutputTokens: 6144,
      tag: 'VivaBank'
    });

    if (aiResult?.parsed?.questions && Array.isArray(aiResult.parsed.questions) && aiResult.parsed.questions.length >= 5) {
      const grouped = Object.fromEntries(CATEGORY_ORDER.map((c) => [c, []]));

      for (const q of aiResult.parsed.questions) {
        const cat = CATEGORY_ORDER.includes(q.category) ? q.category : 'business_logic';
        if (grouped[cat].length < 3) {
          grouped[cat].push(this._normalizeQuestion(q, cat, grouped[cat].length + 1, bp, fileAnalyses));
        }
      }

      // Guarantee minimum 2 questions per category deterministically
      for (const cat of CATEGORY_ORDER) {
        const fallbackForCat = deterministicBank.filter((d) => d.category === cat);
        let fallbackIdx = 0;
        while (grouped[cat].length < 2 && fallbackIdx < fallbackForCat.length) {
          grouped[cat].push({
            ...fallbackForCat[fallbackIdx],
            id: `viva-${cat}-${grouped[cat].length + 1}`
          });
          fallbackIdx++;
        }
      }

      const finalBank = CATEGORY_ORDER.flatMap((c) => grouped[c]).slice(0, 15);
      logger.info(`[VivaBank] Generated ${finalBank.length} blueprint-grounded viva questions via ${aiResult.modelUsed}.`);
      return { questions: finalBank, modelUsed: aiResult.modelUsed };
    }

    logger.info(`[VivaBank] Generated ${deterministicBank.length} blueprint-grounded viva questions via deterministic-blueprint.`);
    return { questions: deterministicBank, modelUsed: 'deterministic-blueprint' };
  }

  /**
   * Selects a balanced subset across all 5 categories for Student Self-Defense mode.
   */
  selectDefenseQuestions(questionBank = [], count = 5) {
    if (!Array.isArray(questionBank) || questionBank.length === 0) return [];
    const targetCount = Math.max(1, Math.min(Number(count) || 5, questionBank.length));
    const grouped = new Map(CATEGORY_ORDER.map((c) => [c, []]));
    const extras = [];

    for (const q of questionBank) {
      if (grouped.has(q.category)) grouped.get(q.category).push(q);
      else extras.push(q);
    }

    const picked = [];
    const pickedIds = new Set();

    // Round 1: pick 1 per category cleanly
    for (const cat of CATEGORY_ORDER) {
      if (picked.length >= targetCount) break;
      const list = grouped.get(cat);
      if (list && list.length > 0) {
        picked.push(list[0]);
        pickedIds.add(list[0].id);
      }
    }

    // Round 2+: round-robin across remaining category difficulties until targetCount reached
    let pass = 1;
    while (picked.length < targetCount && pass <= 4) {
      let addedThisPass = false;
      for (const cat of CATEGORY_ORDER) {
        if (picked.length >= targetCount) break;
        const list = grouped.get(cat) || [];
        if (list[pass] && !pickedIds.has(list[pass].id)) {
          picked.push(list[pass]);
          pickedIds.add(list[pass].id);
          addedThisPass = true;
        }
      }
      if (!addedThisPass) break;
      pass++;
    }

    for (const q of extras) {
      if (picked.length >= targetCount) break;
      if (!pickedIds.has(q.id)) {
        picked.push(q);
        pickedIds.add(q.id);
      }
    }

    return picked.map((rawQ, idx) => {
      const q = typeof rawQ?.toObject === 'function' ? rawQ.toObject() : { ...(rawQ || {}) };
      return {
        ...q,
        part: idx + 1,
        fileName: q.targetFile || q.fileName,
        functionName: q.targetFunction || q.functionName
      };
    });
  }

  /**
   * Deterministic SOLO Taxonomy response grader (tamper-resistant against keyword stuffing & echoes).
   */
  _evaluateResponseDeterministically(item) {
    const rawAns = (item.studentAnswer || '').trim();
    const ans = rawAns.toLowerCase();
    const words = rawAns.split(/\s+/).filter(Boolean);
    const wordCount = words.length;

    // 1. Missing or severely brief response -> Level 1 Pre-structural
    if (wordCount < 8) {
      const score = Math.min(15, wordCount * 2);
      const solo = scoreToSolo(score);
      return {
        questionId: item.questionId,
        soloLevel: solo.level,
        soloLabel: solo.label,
        score,
        understandingLevel: solo.label,
        feedback: 'Insufficient response (< 8 words). Oral/written defense requires clear explanation in full sentences.',
        conceptsIdentified: [],
        redFlagTriggered: false
      };
    }

    // 2. Anti-echo / keyword dump / prompt copying check
    const expectedConcepts = Array.isArray(item.expectedConcepts) ? item.expectedConcepts : [];
    const guidePoints = Array.isArray(item.expectedAnswerGuide) ? item.expectedAnswerGuide : [];
    const rubricText = [...expectedConcepts, ...guidePoints].join(' ').toLowerCase();
    const rubricWords = new Set(rubricText.split(/\s+/).map((w) => w.replace(/[^a-z0-9]/g, '')).filter((w) => w.length > 3));
    const questionWords = new Set((item.question || '').toLowerCase().split(/\s+/).map((w) => w.replace(/[^a-z0-9]/g, '')).filter((w) => w.length > 3));

    const contentWords = words
      .map((w) => w.toLowerCase().replace(/[^a-z0-9]/g, ''))
      .filter((w) => w.length > 3);
    let rubricWordMatches = 0;
    let questionEchoMatches = 0;
    for (const cleanW of contentWords) {
      if (rubricWords.has(cleanW)) rubricWordMatches++;
      if (questionWords.has(cleanW)) questionEchoMatches++;
    }
    const denom = Math.max(1, contentWords.length);
    const rubricEchoRatio = contentWords.length > 0 ? rubricWordMatches / denom : 0;
    const questionEchoRatio = contentWords.length > 0 ? questionEchoMatches / denom : 0;

    let exactPhrasesPasted = 0;
    for (const concept of expectedConcepts) {
      const cLower = String(concept).toLowerCase().trim();
      if (cLower.length > 10 && ans.includes(cLower)) exactPhrasesPasted++;
    }

    const EXPLANATORY_VERBS = [
      'separates?', 'isolates?', 'handles?', 'implements?', 'processes?', 'quer(?:y|ies|ied)',
      'dispatch(?:es|ed)?', 'routes?', 'authenticates?', 'validates?', 'prevents?', 'stores?',
      'returns?', 'executes?', 'coordinates?', 'maintains?', 'ensures?', 'defines?',
      'manages?', 'uses?', 'utilizes?', 'invokes?', 'pass(?:es|ed)?', 'receives?', 'verif(?:y|ies|ied)',
      'triggers?', 'renders?', 'calls?', 'updates?', 'sends?', 'checks?', 'rejects?', 'saves?',
      'populates?', 'catch(?:es)?', 'wraps?', 'protects?', 'extracts?', 'persists?'
    ];
    const CAUSAL_CONNECTORS = [
      'because', 'since', 'so that', 'in order to', 'therefore', 'which leads to',
      'as a result', 'meaning that', 'instead of', 'by ensuring', 'when ', 'if ',
      'before ', 'after ', 'otherwise', 'so it', 'allows the'
    ];
    const TRADE_OFF_MARKERS = [
      'edge case', 'fails', 'failure', 'timeout', 'invalid', 'rollback', '400', '401', '403', '404', '500',
      'next(err)', 'try/catch', 'try-catch', 'trade-off', 'tradeoff', 'also update', 'schema', 'migration'
    ];

    const verbCount = EXPLANATORY_VERBS.filter((v) => new RegExp(`\\b${v}\\b`, 'i').test(ans)).length;
    const causalCount = CAUSAL_CONNECTORS.filter((c) => ans.includes(c)).length;
    const edgeCaseCount = TRADE_OFF_MARKERS.filter((t) => ans.includes(t)).length;

    const isVerbatimPromptCopy = contentWords.length >= 4 && questionEchoRatio >= 0.82;
    const isVerbatimDump =
      isVerbatimPromptCopy ||
      (exactPhrasesPasted >= 2 && verbCount < 2) ||
      (rubricEchoRatio > 0.65 && verbCount < 2 && causalCount === 0) ||
      (questionEchoRatio > 0.75 && verbCount < 2);
    const isShallowKeywordDump = verbCount === 0 && wordCount < 35;

    if (isVerbatimDump || isShallowKeywordDump) {
      return {
        questionId: item.questionId,
        soloLevel: 1,
        soloLabel: SOLO_LEVELS[1].label,
        score: 18,
        understandingLevel: SOLO_LEVELS[1].label,
        feedback: 'Red Flag: Verbatim keyword echoing or surface buzzwords detected without coherent causal explanation.',
        conceptsIdentified: [],
        redFlagTriggered: true
      };
    }

    // 3. Genuine technical comprehension + project entity grounding -> SOLO Levels 2-5
    const matchedConcepts = [];
    for (const concept of [...expectedConcepts, ...guidePoints]) {
      const keyWords = String(concept).toLowerCase().split(/\s+/).map((w) => w.replace(/[^a-z0-9]/g, '')).filter((w) => w.length > 3);
      if (keyWords.length === 0) continue;
      const hits = keyWords.filter((w) => new RegExp(`\\b${w}\\b`, 'i').test(ans));
      if (hits.length >= Math.min(2, keyWords.length)) {
        matchedConcepts.push(concept);
      }
    }

    const fileBase = path.posix.basename(item.targetFile || '').replace(/\.[^.]+$/, '').toLowerCase();
    const fnToken = (item.targetFunction || '').toLowerCase();
    const mentionsProjectEntities =
      (fileBase.length > 2 && ans.includes(fileBase)) ||
      (fnToken.length > 2 && ans.includes(fnToken));

    let score = 22; // Valid multi-word sentence baseline (SOLO Level 2 entry)
    score += Math.min(24, verbCount * 5);
    score += Math.min(22, causalCount * 7);
    score += Math.min(18, matchedConcepts.length * 6);
    score += Math.min(10, edgeCaseCount * 5);
    score += Math.min(10, (wordCount / 55) * 10);
    if (mentionsProjectEntities) score += 8;

    // Gate Level 4 (Relational, 71+) on having causal/flow reasoning + concepts/entities
    if (causalCount === 0 && verbCount < 2) {
      score = Math.min(score, 45); // Capped at Uni-structural
    } else if (causalCount === 0 || matchedConcepts.length === 0) {
      score = Math.min(score, 68); // Capped at Multi-structural
    } else if (edgeCaseCount === 0 && causalCount < 2) {
      score = Math.min(score, 86); // Level 4 Relational ceiling without trade-off/edge analysis
    }

    score = Math.max(15, Math.min(100, Math.round(score)));
    const solo = scoreToSolo(score);

    const feedback = solo.level >= 5
      ? `SOLO Level 5 (Extended Abstract): Thorough ownership of ${item.targetFunction || 'the implementation'}, including flow, edge cases, and modification impact.`
      : solo.level === 4
      ? `SOLO Level 4 (Relational): Clearly connects how components interact end-to-end across ${item.targetFile || 'the project'}.`
      : solo.level === 3
      ? 'SOLO Level 3 (Multi-structural): Names multiple relevant files/steps cleanly, but needs stronger cause-and-effect explanation.'
      : 'SOLO Level 2 (Uni-structural): Touches on an isolated detail without explaining how the system parts connect.';

    return {
      questionId: item.questionId,
      soloLevel: solo.level,
      soloLabel: solo.label,
      score,
      understandingLevel: solo.label,
      feedback,
      conceptsIdentified: Array.from(new Set(matchedConcepts)).slice(0, 5),
      redFlagTriggered: false
    };
  }

  /**
   * Evaluates a Student Self-Defense session using Gemini SOLO grading primarily and
   * tamper-resistant deterministic SOLO scoring offline, then synchronizes AuditReport.
   */
  async evaluateVivaSession(session, report = null) {
    if (!session || !Array.isArray(session.questions) || session.questions.length === 0) {
      throw new Error('Session has no questions to evaluate');
    }

    const items = session.questions.map((q) => {
      const resp = session.responses?.find((r) => r.questionId === q.id);
      return {
        questionId: q.id,
        category: q.category || 'system_overview',
        categoryLabel: q.categoryLabel || q.category,
        question: q.question,
        targetFunction: q.targetFunction || q.functionName || 'Module',
        targetFile: q.targetFile || q.fileName || 'app.js',
        codeSnippet: q.codeSnippet || '',
        expectedAnswerGuide: q.expectedAnswerGuide || [],
        redFlagIndicator: q.redFlagIndicator || '',
        expectedConcepts: q.expectedConcepts || [],
        studentAnswer: resp ? (resp.answer || '').trim() : ''
      };
    });

    const evalPrompt = `You are grading an undergraduate CS student's written viva defense using the SOLO Taxonomy (Biggs & Collis, 1982):
- Level 1 Pre-structural (0-20): Missing, blank, guesses blindly, or copies buzzwords without explaining.
- Level 2 Uni-structural (21-45): Mentions one isolated file or term without explaining how it connects.
- Level 3 Multi-structural (46-70): Lists multiple steps or files correctly, lacking clear cause-and-effect flow.
- Level 4 Relational (71-88): Clearly explains end-to-end flow, cause-and-effect, and frontend/API/DB coordination.
- Level 5 Extended Abstract (89-100): Demonstrates deep ownership — trade-offs, edge/failure cases, and accurate what-if predictions.

ANTI-CHEAT / VIBE-CODING CHECK:
If the student merely pastes rubric/question buzzwords without coherent technical sentences or hits the redFlagIndicator, set redFlagTriggered=true and score <= 20 (Level 1 Pre-structural).

Questions & Student Responses:
${JSON.stringify(items, null, 2)}`;

    let evaluations = [];
    let overallScore = 0;
    let evaluatorNotes = '';
    let evaluationModel = 'deterministic-solo-fallback';

    const aiEval = await generateStructuredJson({
      userPrompt: evalPrompt,
      responseSchema: SOLO_EVALUATION_SCHEMA,
      temperature: 0.2,
      topP: 0.8,
      maxOutputTokens: 4096,
      tag: 'VivaSOLOEval'
    });

    if (aiEval?.parsed?.evaluations && Array.isArray(aiEval.parsed.evaluations) && aiEval.parsed.evaluations.length > 0) {
      evaluationModel = aiEval.modelUsed || 'gemini-live';
      const byId = new Map(aiEval.parsed.evaluations.map((e) => [e.questionId, e]));
      evaluations = items.map((item) => {
        const aiItem = byId.get(item.questionId);
        if (!aiItem) return this._evaluateResponseDeterministically(item);
        const clampedScore = Math.max(0, Math.min(100, Math.round(Number(aiItem.score) || 0)));
        const solo = scoreToSolo(clampedScore);
        return {
          questionId: item.questionId,
          soloLevel: solo.level,
          soloLabel: solo.label,
          score: clampedScore,
          understandingLevel: solo.label,
          feedback: String(aiItem.feedback || solo.description).trim(),
          conceptsIdentified: Array.isArray(aiItem.conceptsIdentified) ? aiItem.conceptsIdentified : [],
          redFlagTriggered: Boolean(aiItem.redFlagTriggered)
        };
      });
      overallScore = Math.round(evaluations.reduce((s, e) => s + e.score, 0) / evaluations.length);
      evaluatorNotes = aiEval.parsed.evaluatorNotes || `SOLO evaluation completed via ${aiEval.modelUsed}.`;
    } else {
      evaluations = items.map((item) => this._evaluateResponseDeterministically(item));
      overallScore = Math.round(evaluations.reduce((s, e) => s + e.score, 0) / evaluations.length);
      const overallSolo = scoreToSolo(overallScore);
      evaluatorNotes = overallScore >= 71
        ? `Candidate achieved SOLO Level ${overallSolo.level} (${overallSolo.label}), demonstrating clear relational understanding across project flows and implementation details.`
        : overallScore >= 46
        ? `Candidate achieved SOLO Level ${overallSolo.level} (${overallSolo.label}), identifying key components with gaps in causal flow or failure-case reasoning.`
        : `Candidate scored at SOLO Level ${overallSolo.level} (${overallSolo.label}); deeper code walkthrough or live professor verification is recommended.`;
    }

    // Build category breakdown map
    const categoryBuckets = new Map();
    session.responses = session.responses || [];
    evaluations.forEach((ev, idx) => {
      const cat = items[idx]?.category || 'system_overview';
      const arr = categoryBuckets.get(cat) || [];
      arr.push(ev.score);
      categoryBuckets.set(cat, arr);

      let resp = session.responses.find((r) => r.questionId === ev.questionId);
      if (!resp) {
        session.responses.push({ questionId: ev.questionId, answer: items[idx]?.studentAnswer || '' });
        resp = session.responses[session.responses.length - 1];
      }
      resp.soloLevel = ev.soloLevel;
      resp.soloLabel = ev.soloLabel;
      resp.evaluatorScore = ev.score;
      resp.evaluatorFeedback = ev.feedback;
      resp.understandingLevel = ev.soloLabel;
      resp.redFlagTriggered = Boolean(ev.redFlagTriggered);
      resp.gradedBy = 'ai_solo_evaluator';
      resp.conceptsIdentified = ev.conceptsIdentified || [];
    });
    if (typeof session.markModified === 'function') {
      session.markModified('responses');
    }

    const categoryBreakdown = {};
    for (const [cat, scores] of categoryBuckets.entries()) {
      categoryBreakdown[cat] = Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);
    }

    const overallSolo = scoreToSolo(overallScore);
    session.finalRubric = {
      overallScore,
      soloLevel: overallSolo.level,
      soloLabel: overallSolo.label,
      categoryBreakdown,
      evaluatorNotes,
      isApproved: overallScore >= 50,
      gradedBy: 'ai_solo_evaluator'
    };
    session.status = 'scored';
    session.timing = session.timing || {};
    session.timing.scoredAt = new Date();
    await session.save();

    let syncResult = null;
    if (report) {
      syncResult = await this.syncReportAfterViva(report, session, {
        overallScore,
        soloLevel: overallSolo.level,
        soloLabel: overallSolo.label,
        categoryBreakdown,
        evaluatorNotes
      });
    }

    return {
      success: true,
      overallScore,
      soloLevel: overallSolo.level,
      soloLabel: overallSolo.label,
      categoryBreakdown,
      evaluatorNotes,
      evaluationModel,
      evaluations,
      isApproved: overallScore >= 50,
      ...(syncResult || {})
    };
  }

  /**
   * Shared post-Viva synchronization helper used by BOTH Student Self-Defense submit
   * and Professor Live SOLO grading. Zero hardcoded confidence overrides.
   */
  async syncReportAfterViva(report, session, evaluationSummary) {
    if (!report) return null;

    const overallScore = Math.max(0, Math.min(100, Math.round(Number(evaluationSummary?.overallScore) || 0)));
    const overallSolo = evaluationSummary?.soloLevel
      ? { level: evaluationSummary.soloLevel, label: evaluationSummary.soloLabel || scoreToSolo(overallScore).label }
      : scoreToSolo(overallScore);

    // Derive comprehension (overview + flow + db/api) vs diagnosis (business_logic + what_if) averages
    const qMap = new Map((session?.questions || []).map((q) => [q.id, q.category]));
    const comprehensionScores = [];
    const diagnosisScores = [];

    for (const r of session?.responses || []) {
      if (typeof r.evaluatorScore !== 'number') continue;
      const cat = qMap.get(r.questionId) || '';
      if (['business_logic', 'what_if_debugging', 'Core Implementation Logic', 'Error Resilience & Boundaries'].includes(cat)) {
        diagnosisScores.push(r.evaluatorScore);
      } else {
        comprehensionScores.push(r.evaluatorScore);
      }
    }

    const comprehensionScore = comprehensionScores.length > 0
      ? Math.round(comprehensionScores.reduce((a, b) => a + b, 0) / comprehensionScores.length)
      : overallScore;
    const diagnosisScore = diagnosisScores.length > 0
      ? Math.round(diagnosisScores.reduce((a, b) => a + b, 0) / diagnosisScores.length)
      : overallScore;

    const metricVersion = scoringConfig.version;
    report.verifiedDeveloperCompetency = report.verifiedDeveloperCompetency || {};
    report.verifiedDeveloperCompetency.comprehension = {
      score: comprehensionScore,
      evidence: `SOLO Level ${overallSolo.level} (${overallSolo.label}) verified across Viva defense: ${evaluationSummary?.evaluatorNotes || ''}`.trim(),
      metricVersion
    };
    report.verifiedDeveloperCompetency.diagnosis = {
      score: diagnosisScore,
      evidence: 'Verified via business logic inspection & what-if modification probing.',
      metricVersion
    };
    report.verifiedDeveloperCompetency.designReasoning = {
      score: overallScore,
      evidence: `SOLO Level ${overallSolo.level} (${overallSolo.label}) oral architecture reasoning.`,
      metricVersion
    };
    report.verifiedDeveloperCompetency.overallScore = overallScore;
    report.verifiedDeveloperCompetency.soloSummary = {
      level: overallSolo.level,
      label: overallSolo.label,
      gradedMode: session?.mode || 'student_defense'
    };

    // Recalculate Rubric Final Grade strictly through ScoringEngine
    const codeHealthScore =
      report.iso5055Health?.overallScore ??
      report.projectEngineeringQuality?.overallScore ??
      0;
    const currentPreset = report.rubricEvaluation?.preset || 'genai_viva';
    const currentCustomWeights = currentPreset === 'custom'
      ? {
          codeHealthWeight: report.rubricEvaluation?.codeHealthWeight,
          vivaWeight: report.rubricEvaluation?.vivaWeight
        }
      : null;

    report.rubricEvaluation = ScoringEngine.computeFinalGrade(
      codeHealthScore,
      overallScore,
      currentPreset,
      currentCustomWeights
    );

    // Recalculate Evidence Confidence transparently via ScoringEngine (NO hardcoded 75)
    const existingTestFactor = Boolean(
      report.evidenceConfidence?.factors?.testEvidencePresent ||
      (report.iso5055Health?.reliability?.metrics?.testFileCount > 0)
    );
    report.evidenceConfidence = ScoringEngine.computeEvidenceConfidence({
      provenance: report.provenance,
      testEvidencePresent: existingTestFactor,
      vivaCompleted: true,
      evaluatorVerified: session?.mode === 'professor_live'
    });

    // Update UI roleFit dimensions requiring Viva comprehension/diagnosis
    const archScore = report.projectEngineeringQuality?.architecture?.score ?? codeHealthScore;
    const maintScore = report.iso5055Health?.maintainability?.score ?? report.projectEngineeringQuality?.maintainability?.score ?? codeHealthScore;
    const rFit = scoringConfig.roleFit;
    report.roleFit = {
      frontend: Math.round(archScore * rFit.frontend.architecture + comprehensionScore * rFit.frontend.comprehension + overallScore * rFit.frontend.implementation),
      backend: report.roleFit?.backend ?? null,
      fullStack: Math.round(archScore * rFit.fullStack.architecture + maintScore * rFit.fullStack.maintainability + overallScore * rFit.fullStack.implementation + diagnosisScore * rFit.fullStack.diagnosis),
      testing: report.roleFit?.testing ?? null,
      security: report.roleFit?.security ?? null
    };

    // Canonical Ed25519 re-signing after post-Viva report synchronization
    try {
      report.auditSignature = cryptoService.signAuditReport(report);
    } catch (sigErr) {
      logger.warn(`[VivaService] Signature re-signing warning during post-viva sync: ${sigErr.message}`);
    }

    await report.save();
    logger.info(`[VivaService] Synchronized AuditReport ${report._id}: Viva=${overallScore} (SOLO L${overallSolo.level}), Final=${report.rubricEvaluation.finalScore}, Confidence=${report.evidenceConfidence.score}`);

    return {
      rubricEvaluation: report.rubricEvaluation,
      evidenceConfidence: report.evidenceConfidence,
      verifiedDeveloperCompetency: report.verifiedDeveloperCompetency,
      auditSignature: report.auditSignature
    };
  }
}

const instance = new VivaService();
module.exports = instance;
module.exports.SOLO_LEVELS = SOLO_LEVELS;
module.exports.scoreToSolo = scoreToSolo;
module.exports.getScoreForSoloLevel = getScoreForSoloLevel;
