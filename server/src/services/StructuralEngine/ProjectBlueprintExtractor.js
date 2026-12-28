/**
 * @file src/services/StructuralEngine/ProjectBlueprintExtractor.js
 * @description Deterministic Babel AST extractor that builds the full domain architecture
 * blueprint of a MERN/MEAN/Next/Express/React codebase (stackProfile, models, routes,
 * controllers, frontendPages, and stitched end-to-end featureFlows).
 */

'use strict';

const fs = require('fs');
const path = require('path');
const parser = require('@babel/parser');
const traverse = require('@babel/traverse').default;
const { resolveAstFunctionName } = require('./astNameResolver');
const { isTestFilePath } = require('../IntakeEngine/Tier1.LexicalClassifier');
const { sanitizePath, stripSourceExtension, resolveProjectRelative } = require('../../utils/pathSanitizer');

const PARSER_PLUGINS = [
  'jsx',
  'typescript',
  'classProperties',
  'optionalChaining',
  'nullishCoalescingOperator',
  'decorators-legacy',
];

const HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'all']);
const HTTP_CLIENT_OBJECTS = new Set(['axios', 'api', 'http', 'https', 'request', 'client', 'superagent', 'got']);
const IGNORE_API_URL_PREFIXES = /^https?:\/\/(schemas|www\.w3\.org|json-schema|fonts\.|cdnjs\.|cdn\.|github\.com)/i;

const CAPS = {
  models: 40,
  routes: 80,
  controllers: 80,
  frontendPages: 60,
  featureFlows: 8,
};

const parseSourceSafely = (code) => {
  if (!code || typeof code !== 'string') return null;
  try {
    return parser.parse(code, {
      sourceType: 'unambiguous',
      plugins: PARSER_PLUGINS,
      errorRecovery: true,
    });
  } catch {
    return null;
  }
};

const extractPackageName = (specifier) => {
  if (!specifier || typeof specifier !== 'string') return '';
  if (specifier.startsWith('@')) {
    return specifier.split('/').slice(0, 2).join('/');
  }
  return specifier.split('/')[0];
};

const joinUrlPaths = (prefix = '', subPath = '') => {
  const cleanPrefix = (prefix || '').replace(/\/+$/, '');
  const cleanSub = (subPath || '').startsWith('/') ? subPath : `/${subPath || ''}`;
  if (!cleanPrefix) return cleanSub === '/' ? '/' : cleanSub.replace(/\/+$/, '') || '/';
  if (!subPath || subPath === '/') return cleanPrefix || '/';
  return `${cleanPrefix}${cleanSub}`.replace(/\/{2,}/g, '/');
};

const templateLiteralToString = (node, resolveIdentifier = null, depth = 0) => {
  if (!node || depth > 4) return null;
  if (node.type === 'StringLiteral') return node.value;
  if (node.type === 'Identifier' && typeof resolveIdentifier === 'function') {
    return resolveIdentifier(node.name);
  }
  if (node.type === 'BinaryExpression' && node.operator === '+') {
    const left = templateLiteralToString(node.left, resolveIdentifier, depth + 1);
    const right = templateLiteralToString(node.right, resolveIdentifier, depth + 1);
    if (left !== null && right !== null) return `${left}${right}`;
    if (left !== null && left.startsWith('/')) return `${left}/:param`;
    return null;
  }
  if (node.type === 'TemplateLiteral') {
    let out = '';
    node.quasis.forEach((q, idx) => {
      out += q.value?.raw ?? '';
      if (idx < node.expressions.length) {
        const expr = node.expressions[idx];
        const resolved = typeof resolveIdentifier === 'function'
          ? (expr?.type === 'Identifier'
              ? resolveIdentifier(expr.name)
              : templateLiteralToString(expr, resolveIdentifier, depth + 1))
          : null;
        if (resolved !== null && resolved !== undefined) {
          out += resolved;
        } else {
          const paramName = expr?.type === 'Identifier' ? expr.name : 'param';
          out += `:${paramName}`;
        }
      }
    });
    return out;
  }
  return null;
};

const NON_DOMAIN_STEMS = new Set([
  'server', 'app', 'index', 'main', 'base', 'splat', 'root', 'api',
  'common', 'shared', 'utils', 'util', 'error', 'async', 'config',
  'constants', 'constant', 'store', 'core', 'handler', 'defaultexport',
  'inline', 'inlinehandler', 'route', 'helper', 'helpers', 'middleware'
]);

const normalizeDomainStem = (raw = '') => {
  let stem = path.posix.basename(String(raw || '').trim());
  if (!stem) return '';

  // Handle ClassName.methodName (without touching dotted file names like user.service.ts)
  if (/^[A-Za-z0-9_]+\.[A-Za-z0-9_]+$/.test(stem) && !/\.(?:js|jsx|ts|tsx|mjs|cjs)$/i.test(stem)) {
    stem = stem.split('.')[0];
  }

  // 1. Strip file extensions BEFORE role suffixes
  stem = stem.replace(/\.(?:js|jsx|ts|tsx|mjs|cjs)$/i, '');

  // 2. Strip dot-separated architectural/test suffixes cleanly
  const DOT_SUFFIX_RE = /\.(?:controller|ctrl|routes?|router|models?|schema|services?|slices?|apislice|screens?|pages?|views?|components?|middleware|utils?|helpers?|config|module|test|spec|e2e)$/gi;
  stem = stem.replace(DOT_SUFFIX_RE, '').replace(DOT_SUFFIX_RE, '');

  let cleaned = stem.toLowerCase();

  // 3. Iteratively strip trailing role suffixes
  const ROLE_SUFFIX_RE = /(?:apislice|controllers?|ctrls?|routes?|routers?|models?|schemas?|services?|slices?|screens?|pages?|views?|components?|middleware|handlers?|utils?|helpers?|config)$/i;
  for (let i = 0; i < 3; i++) {
    const next = cleaned.replace(ROLE_SUFFIX_RE, '');
    if (next === cleaned) break;
    cleaned = next;
  }

  // 4. Strip CRUD verb prefixes when a meaningful domain stem follows
  const verbStripped = cleaned.replace(/^(?:get|post|create|add|update|edit|delete|remove|fetch|list|all|find|by|api|v\d+)/i, '');
  if (verbStripped.length >= 3 && !/^(?:posts?|updates?)$/i.test(cleaned)) {
    cleaned = verbStripped;
  }

  cleaned = cleaned.replace(/[^a-z0-9]/g, '');
  if (!cleaned || NON_DOMAIN_STEMS.has(cleaned)) return '';

  if (['login', 'register', 'signup', 'users', 'user', 'account', 'profile', 'auth'].includes(cleaned)) {
    return 'auth';
  }

  // 5. Singularize genuine plurals without truncating non-plural words
  if (cleaned.endsWith('ies') && cleaned.length > 4) {
    cleaned = `${cleaned.slice(0, -3)}y`;
  } else if (/(?:ses|xes|zes|ches|shes)$/i.test(cleaned) && cleaned.length > 4) {
    cleaned = cleaned.slice(0, -2);
  } else if (
    cleaned.endsWith('s') &&
    cleaned.length > 3 &&
    !cleaned.endsWith('ss') &&
    !cleaned.endsWith('us') &&
    !cleaned.endsWith('is')
  ) {
    cleaned = cleaned.slice(0, -1);
  }

  if (!cleaned || NON_DOMAIN_STEMS.has(cleaned)) return '';
  return cleaned;
};

const titleCase = (str = '') => {
  if (!str) return 'Core';
  if (str === 'auth') return 'Authentication & Users';
  return str.charAt(0).toUpperCase() + str.slice(1) + ' Management';
};

const resolveSchemaNameFromFile = (filePath) => {
  const base = path.posix.basename(stripSourceExtension(filePath));
  const stem = base
    .replace(/[._-]?(model|schema)$/i, '')
    .replace(/model$/i, '');
  return stem ? stem.charAt(0).toUpperCase() + stem.slice(1) : 'Model';
};

const extractCallIdentifier = (node) => {
  if (!node) return null;
  if (node.type === 'Identifier') return node.name;
  if (node.type === 'MemberExpression') {
    const obj = node.object?.type === 'Identifier' ? node.object.name : null;
    const prop = node.property?.type === 'Identifier' ? node.property.name : null;
    return obj && prop ? `${obj}.${prop}` : (prop || obj);
  }
  if (node.type === 'CallExpression') {
    return extractCallIdentifier(node.callee);
  }
  return null;
};

class ProjectBlueprintExtractor {
  /**
   * Loads normalized file records from structuralReport and/or analyzable file paths.
   */
  async _loadRecords(analyzableFiles = [], fileManifest = [], structuralReport = null, options = {}) {
    const basePath = options.extractionDir || null;
    const byRelPath = new Map();

    const addRecord = (raw) => {
      const cleanPath = sanitizePath(raw.filePath || raw.relativePath || '');
      if (!cleanPath || byRelPath.has(cleanPath)) return;
      const manifestEntry = fileManifest.find((m) => sanitizePath(m.relativePath) === cleanPath) || {};
      const codeContent = raw.codeContent ?? '';
      const ast = raw.ast || parseSourceSafely(codeContent);
      byRelPath.set(cleanPath, {
        filePath: cleanPath,
        extlessLower: stripSourceExtension(cleanPath).toLowerCase(),
        layer: raw.layer && raw.layer !== 'unknown' ? raw.layer : (manifestEntry.layer || 'shared'),
        framework: manifestEntry.framework || 'none',
        moduleRoles: raw.moduleRoles || [],
        imports: raw.imports || [],
        codeContent,
        ast,
      });
    };

    if (Array.isArray(structuralReport?.fileAnalyses)) {
      structuralReport.fileAnalyses.forEach(addRecord);
    }

    for (const entry of analyzableFiles) {
      if (!entry) continue;
      if (typeof entry === 'object' && entry.filePath) {
        addRecord(entry);
        continue;
      }
      if (typeof entry === 'string') {
        const cleanRel = sanitizePath(basePath ? path.relative(basePath, entry) : entry);
        if (byRelPath.has(cleanRel)) continue;
        try {
          const codeContent = await fs.promises.readFile(entry, 'utf-8');
          addRecord({ filePath: cleanRel, codeContent });
        } catch {
          // Ignore unreadable paths safely
        }
      }
    }

    return Array.from(byRelPath.values());
  }

  /**
   * Maps imported/required local identifiers in each file to target extensionless project paths,
   * plus package imports for stack profiling.
   */
  _collectImportBindings(records) {
    const knownFiles = new Map();
    records.forEach((r) => knownFiles.set(r.extlessLower, r.filePath));

    const fileBindings = new Map();
    const externalPackages = new Set();
    const constStringsByFile = new Map();

    const resolveLocalTarget = (fromFile, specifier) => {
      if (!specifier || !specifier.startsWith('.')) return null;
      const resolved = resolveProjectRelative(fromFile, specifier).toLowerCase();
      if (knownFiles.has(resolved)) return resolved;
      if (knownFiles.has(`${resolved}/index`)) return `${resolved}/index`;
      return resolved;
    };

    const resolveConstInit = (init, localConsts, depth = 0) => {
      if (!init || depth > 4) return null;
      if (init.type === 'StringLiteral') return init.value;
      if (init.type === 'Identifier' && localConsts.has(init.name)) return localConsts.get(init.name);
      if (init.type === 'ConditionalExpression') {
        const a = resolveConstInit(init.alternate, localConsts, depth + 1);
        const c = resolveConstInit(init.consequent, localConsts, depth + 1);
        if (a === '') return '';
        if (c === '') return '';
        return c ?? a;
      }
      return templateLiteralToString(init, (id) => localConsts.get(id) ?? null, depth + 1);
    };

    for (const rec of records) {
      const localMap = new Map();
      const localConsts = new Map();
      const instanceAliases = [];

      if (!rec.ast) {
        (rec.imports || []).forEach((imp) => {
          if (imp && !imp.startsWith('.')) externalPackages.add(extractPackageName(imp));
        });
        fileBindings.set(rec.filePath, localMap);
        constStringsByFile.set(rec.filePath, localConsts);
        continue;
      }

      try {
        traverse(rec.ast, {
          ImportDeclaration(pathNode) {
            const spec = pathNode.node.source?.value;
            if (!spec) return;
            if (!spec.startsWith('.')) {
              externalPackages.add(extractPackageName(spec));
            }
            const target = resolveLocalTarget(rec.filePath, spec);
            if (!target) return;

            for (const s of pathNode.node.specifiers || []) {
              localMap.set(s.local.name, { targetExtless: target, importedName: s.imported?.name || 'default', rawSpecifier: spec });
            }
          },
          VariableDeclarator(pathNode) {
            const init = pathNode.node.init;
            const id = pathNode.node.id;

            if (id?.type === 'Identifier' && init) {
              const constVal = resolveConstInit(init, localConsts);
              if (constVal !== null && constVal !== undefined) {
                localConsts.set(id.name, constVal);
              }
              if (init.type === 'NewExpression' && init.callee?.type === 'Identifier') {
                instanceAliases.push({ varName: id.name, className: init.callee.name });
              }
            }

            if (
              init?.type === 'CallExpression' &&
              init.callee?.name === 'require' &&
              init.arguments?.[0]?.type === 'StringLiteral'
            ) {
              const spec = init.arguments[0].value;
              if (!spec.startsWith('.')) {
                externalPackages.add(extractPackageName(spec));
              }
              const target = resolveLocalTarget(rec.filePath, spec);
              if (!target) return;

              if (id.type === 'Identifier') {
                localMap.set(id.name, { targetExtless: target, importedName: 'default', rawSpecifier: spec });
              } else if (id.type === 'ObjectPattern') {
                for (const prop of id.properties || []) {
                  if (prop.type === 'ObjectProperty' && prop.value?.type === 'Identifier') {
                    const orig = prop.key?.name || prop.value.name;
                    localMap.set(prop.value.name, { targetExtless: target, importedName: orig, rawSpecifier: spec });
                  }
                }
              }
            }
          },
          CallExpression(pathNode) {
            if (
              pathNode.node.callee?.name === 'require' &&
              pathNode.node.arguments?.[0]?.type === 'StringLiteral'
            ) {
              const spec = pathNode.node.arguments[0].value;
              if (!spec.startsWith('.')) externalPackages.add(extractPackageName(spec));
            }
          }
        });
      } catch {
        // Resilient AST walk
      }

      for (const alias of instanceAliases) {
        if (!localMap.has(alias.varName) && localMap.has(alias.className)) {
          localMap.set(alias.varName, {
            ...localMap.get(alias.className),
            className: alias.className
          });
        }
      }

      fileBindings.set(rec.filePath, localMap);
      constStringsByFile.set(rec.filePath, localConsts);
    }

    return { knownFiles, fileBindings, externalPackages, constStringsByFile };
  }

  _extractStackProfile(records, externalPackages, declaredDependencies = []) {
    const pkgs = new Set([
      ...externalPackages,
      ...(declaredDependencies || []).map((d) => String(d).trim()).filter(Boolean),
    ]);

    let hasJSX = false;
    let hasAngularDeco = false;
    let hasExpressRouting = false;
    let hasMongooseSchema = false;
    let hasContextApi = false;
    let hasJwtUsage = false;
    let hasBcryptUsage = false;
    let hasCookieUsage = false;
    let hasRealtime = pkgs.has('socket.io') || pkgs.has('socket.io-client') || pkgs.has('ws');

    const authSet = new Set();
    const stateSet = new Set();

    if (pkgs.has('jsonwebtoken') || pkgs.has('express-jwt')) authSet.add('JWT');
    if (pkgs.has('bcryptjs') || pkgs.has('bcrypt')) authSet.add('bcrypt');
    if (pkgs.has('cookie-parser')) authSet.add('Cookies');
    if (pkgs.has('passport')) authSet.add('Passport');
    if (pkgs.has('google-auth-library') || pkgs.has('passport-google-oauth20')) authSet.add('OAuth');

    if (pkgs.has('@reduxjs/toolkit')) stateSet.add('Redux Toolkit');
    else if (pkgs.has('redux') || pkgs.has('react-redux')) stateSet.add('Redux');
    if (pkgs.has('zustand')) stateSet.add('Zustand');
    if (pkgs.has('recoil')) stateSet.add('Recoil');
    if (pkgs.has('@ngrx/store')) stateSet.add('NgRx');

    for (const rec of records) {
      if (!rec.ast) continue;
      try {
        traverse(rec.ast, {
          JSXElement() { hasJSX = true; },
          JSXFragment() { hasJSX = true; },
          Decorator(p) {
            const name = p.node.expression?.callee?.name;
            if (['Component', 'NgModule', 'Injectable'].includes(name)) hasAngularDeco = true;
          },
          CallExpression(p) {
            const calleeName = p.node.callee?.name;
            const propName = p.node.callee?.property?.name;
            const objName = p.node.callee?.object?.name;

            if (calleeName === 'createSlice' || calleeName === 'configureStore') stateSet.add('Redux Toolkit');
            if (calleeName === 'createContext' || calleeName === 'useContext') hasContextApi = true;
            if (calleeName === 'Schema' || (objName === 'mongoose' && (propName === 'Schema' || propName === 'model'))) {
              hasMongooseSchema = true;
            }
            if (propName && HTTP_METHODS.has(propName) && ['app', 'router'].includes((objName || '').toLowerCase())) {
              hasExpressRouting = true;
            }
            if (objName === 'jwt' && ['sign', 'verify', 'decode'].includes(propName)) hasJwtUsage = true;
            if ((objName === 'bcrypt' || objName === 'bcryptjs') && ['hash', 'compare', 'genSalt'].includes(propName)) hasBcryptUsage = true;
            if (objName === 'res' && (propName === 'cookie' || propName === 'clearCookie')) hasCookieUsage = true;
          },
          MemberExpression(p) {
            if (p.node.object?.name === 'req' && p.node.property?.name === 'cookies') hasCookieUsage = true;
          }
        });
      } catch {
        // Ignore AST edge case
      }
    }

    if (hasContextApi) stateSet.add('Context API');
    if (hasJwtUsage) authSet.add('JWT');
    if (hasBcryptUsage) authSet.add('bcrypt');
    if (hasCookieUsage) authSet.add('Cookies');

    let frontendFramework = 'None';
    if (pkgs.has('next')) frontendFramework = 'Next.js';
    else if (pkgs.has('@angular/core') || hasAngularDeco) frontendFramework = 'Angular';
    else if (pkgs.has('react') || pkgs.has('react-dom') || hasJSX) frontendFramework = 'React';

    const backendFramework = (pkgs.has('express') || hasExpressRouting) ? 'Express' : 'None';

    let database = 'None';
    if (pkgs.has('mongoose') || hasMongooseSchema) database = 'MongoDB/Mongoose';
    else if (pkgs.has('mongodb')) database = 'Native MongoDB';

    let frameworkType = 'Full-Stack-JS';
    if (frontendFramework === 'Next.js') frameworkType = 'Next.js';
    else if (frontendFramework === 'Angular' && backendFramework === 'Express') frameworkType = 'MEAN';
    else if (frontendFramework === 'React' && backendFramework === 'Express') frameworkType = 'MERN';
    else if (backendFramework === 'Express' && frontendFramework === 'None') frameworkType = 'Express-API';
    else if (frontendFramework === 'React' && backendFramework === 'None') frameworkType = 'React-SPA';

    return {
      frameworkType,
      frontendFramework,
      backendFramework,
      database,
      stateManagement: Array.from(stateSet),
      authMechanisms: Array.from(authSet),
      realtime: Boolean(hasRealtime),
    };
  }

  _extractSchemaDetails(objExpr, varSchemas = null, visited = new Set()) {
    const fields = [];
    const references = new Set();

    const walkPropsForRefs = (node) => {
      if (!node || typeof node !== 'object') return;
      if (node.type === 'Identifier' && varSchemas && varSchemas.has(node.name) && !visited.has(node.name)) {
        visited.add(node.name);
        const nested = varSchemas.get(node.name);
        if (nested?.schemaNode) {
          const nestedDetails = this._extractSchemaDetails(nested.schemaNode, varSchemas, visited);
          nestedDetails.references.forEach((r) => references.add(r));
        }
        return;
      }
      if (node.type === 'ObjectProperty') {
        const keyName = node.key?.name || node.key?.value;
        if (keyName === 'ref' && (node.value?.type === 'StringLiteral' || node.value?.type === 'Literal')) {
          if (node.value.value) references.add(String(node.value.value));
        } else {
          walkPropsForRefs(node.value);
        }
        return;
      }
      if (node.type === 'ObjectExpression') {
        (node.properties || []).forEach(walkPropsForRefs);
      } else if (node.type === 'ArrayExpression') {
        (node.elements || []).forEach(walkPropsForRefs);
      }
    };

    if (objExpr && objExpr.type === 'ObjectExpression') {
      for (const prop of objExpr.properties || []) {
        if (prop.type === 'ObjectProperty') {
          const fieldName = prop.key?.name || prop.key?.value;
          if (fieldName && !fields.includes(fieldName)) fields.push(String(fieldName));
          walkPropsForRefs(prop.value);
        }
      }
    }

    return { fields: fields.slice(0, 25), references: Array.from(references) };
  }

  _hasTimestampsOption(optExpr) {
    if (!optExpr || optExpr.type !== 'ObjectExpression') return false;
    return (optExpr.properties || []).some(
      (p) =>
        p.type === 'ObjectProperty' &&
        (p.key?.name || p.key?.value) === 'timestamps' &&
        (p.value?.type === 'BooleanLiteral' || p.value?.type === 'Literal') &&
        p.value.value === true
    );
  }

  _extractModels(records) {
    const models = [];
    const seenKeys = new Set();

    const extractSchemaExpr = (expr) => {
      if (!expr) return null;
      if (expr.type === 'NewExpression' || expr.type === 'CallExpression') {
        const calleeName = expr.callee?.name || expr.callee?.property?.name;
        if (calleeName === 'Schema' && expr.arguments?.[0]?.type === 'ObjectExpression') {
          return {
            schemaNode: expr.arguments[0],
            optionsNode: expr.arguments[1],
          };
        }
      }
      if (expr.type === 'ObjectExpression') {
        return { schemaNode: expr, optionsNode: null };
      }
      return null;
    };

    for (const rec of records) {
      if (!rec.ast || rec.layer === 'test') continue;
      const varSchemas = new Map();
      const modelCalls = [];

      try {
        traverse(rec.ast, {
          VariableDeclarator(p) {
            const init = p.node.init;
            if (p.node.id?.type !== 'Identifier' || !init) return;
            const parsed = extractSchemaExpr(init);
            if (parsed && (init.type === 'NewExpression' || init.type === 'CallExpression')) {
              varSchemas.set(p.node.id.name, parsed);
            }
          },
          CallExpression(p) {
            const callee = p.node.callee;
            const isMongooseModel =
              (callee?.type === 'MemberExpression' && callee.object?.name === 'mongoose' && callee.property?.name === 'model') ||
              (callee?.type === 'Identifier' && callee.name === 'model');
            if (isMongooseModel && (p.node.arguments?.[0]?.type === 'StringLiteral' || p.node.arguments?.[0]?.type === 'Literal')) {
              modelCalls.push({
                name: String(p.node.arguments[0].value),
                schemaArg: p.node.arguments[1],
              });
            }
          }
        });
      } catch {
        // Resilient AST parse
      }

      if (modelCalls.length > 0) {
        for (const call of modelCalls) {
          let schemaEntry = null;
          if (call.schemaArg?.type === 'Identifier') {
            schemaEntry = varSchemas.get(call.schemaArg.name) || null;
          } else {
            schemaEntry = extractSchemaExpr(call.schemaArg);
          }

          const parsedSchema = schemaEntry
            ? this._extractSchemaDetails(schemaEntry.schemaNode, varSchemas)
            : { fields: [], references: [] };
          const hasTimestamps = schemaEntry ? this._hasTimestampsOption(schemaEntry.optionsNode) : false;
          const uniqueKey = `${call.name.toLowerCase()}::${rec.filePath}`;
          if (!seenKeys.has(uniqueKey)) {
            seenKeys.add(uniqueKey);
            models.push({
              name: call.name,
              file: rec.filePath,
              fields: parsedSchema.fields,
              references: parsedSchema.references,
              hasTimestamps,
            });
          }
        }
      } else if (varSchemas.size > 0 && /models?\//i.test(rec.filePath)) {
        for (const [, schemaEntry] of varSchemas) {
          const parsedSchema = this._extractSchemaDetails(schemaEntry.schemaNode, varSchemas);
          const hasTimestamps = this._hasTimestampsOption(schemaEntry.optionsNode);
          const inferredName = resolveSchemaNameFromFile(rec.filePath);
          const uniqueKey = `${inferredName.toLowerCase()}::${rec.filePath}`;
          if (!seenKeys.has(uniqueKey)) {
            seenKeys.add(uniqueKey);
            models.push({
              name: inferredName,
              file: rec.filePath,
              fields: parsedSchema.fields,
              references: parsedSchema.references,
              hasTimestamps,
            });
          }
        }
      }
    }

    return models.slice(0, CAPS.models);
  }

  _resolveExpressMountPrefixes(records, knownFiles, fileBindings) {
    const mountEdges = [];
    const localMountsByFile = new Map();

    for (const rec of records) {
      if (!rec.ast || rec.layer === 'test' || isTestFilePath(rec.filePath)) continue;
      const bindings = fileBindings.get(rec.filePath) || new Map();

      try {
        traverse(rec.ast, {
          CallExpression(p) {
            const callee = p.node.callee;
            if (callee?.type !== 'MemberExpression' || callee.property?.name !== 'use') return;
            const args = p.node.arguments || [];
            if (args.length < 2 || (args[0]?.type !== 'StringLiteral' && args[0]?.type !== 'Literal')) return;

            const mountPath = String(args[0].value || '');
            if (!mountPath.startsWith('/')) return;

            const middlewares = [];
            let mountedTargetExtless = null;
            let localRouterName = null;

            for (let i = 1; i < args.length; i++) {
              const arg = args[i];
              if (arg.type === 'Identifier') {
                const binding = bindings.get(arg.name);
                if (binding && knownFiles.has(binding.targetExtless)) {
                  const targetPath = knownFiles.get(binding.targetExtless);
                  // Distinguish router module vs middleware helper
                  const looksLikeRouter =
                    /route|router/i.test(targetPath) ||
                    /route|router/i.test(arg.name) ||
                    i === args.length - 1;
                  if (looksLikeRouter && !/middleware/i.test(targetPath)) {
                    mountedTargetExtless = binding.targetExtless;
                    continue;
                  }
                } else if (!binding && i === args.length - 1 && /router|route/i.test(arg.name)) {
                  localRouterName = arg.name;
                  continue;
                }
                middlewares.push(arg.name);
              } else {
                const label = extractCallIdentifier(arg);
                if (label) middlewares.push(label);
              }
            }

            if (mountedTargetExtless) {
              mountEdges.push({
                fromExtless: rec.extlessLower,
                toExtless: mountedTargetExtless,
                mountPath,
                middlewares,
              });
            } else if (localRouterName) {
              const fileLocalMap = localMountsByFile.get(rec.filePath) || new Map();
              fileLocalMap.set(localRouterName, { prefix: mountPath, middlewares });
              localMountsByFile.set(rec.filePath, fileLocalMap);
            }
          }
        });
      } catch {
        // Ignore AST edge case
      }
    }

    // Compose multi-hop mounts (e.g. server.js -> app.js -> router)
    const mountsByTarget = new Map();
    const findPrefixChain = (extless, visited = new Set()) => {
      if (visited.has(extless)) return { prefix: '', middlewares: [] };
      visited.add(extless);
      const incoming = mountEdges.find((e) => e.toExtless === extless);
      if (!incoming) return { prefix: '', middlewares: [] };
      const parent = findPrefixChain(incoming.fromExtless, visited);
      return {
        prefix: joinUrlPaths(parent.prefix, incoming.mountPath),
        middlewares: [...parent.middlewares, ...incoming.middlewares],
      };
    };

    for (const edge of mountEdges) {
      mountsByTarget.set(edge.toExtless, findPrefixChain(edge.toExtless));
    }

    mountsByTarget.localMountsByFile = localMountsByFile;
    return mountsByTarget;
  }

  _extractRoutes(records, knownFiles, fileBindings, mountsByTarget, constStringsByFile = new Map()) {
    const routes = [];
    const matchedHandlerMap = new Map();
    const localMountsByFile = mountsByTarget.localMountsByFile || new Map();

    const findChainedRouteChain = (expr, resolveExpr) => {
      let curr = expr;
      let hops = 0;
      while (curr && curr.type === 'CallExpression' && hops < 12) {
        const callee = curr.callee;
        if (callee?.type === 'MemberExpression') {
          const prop = (callee.property?.name || '').toLowerCase();
          if (prop === 'route' && curr.arguments?.[0]) {
            const routePath = resolveExpr(curr.arguments[0]);
            const rootObjName = callee.object?.type === 'Identifier' ? callee.object.name : null;
            return routePath ? { routePath, rootObjName } : null;
          }
          if (HTTP_METHODS.has(prop)) {
            curr = callee.object;
            hops += 1;
            continue;
          }
        }
        break;
      }
      return null;
    };

    const recordRouteHandlerMapping = (handlerNode, fileBindingsMap, knownFilesMap) => {
      if (!handlerNode) return 'inlineHandler';
      if (handlerNode.type === 'Identifier') {
        const name = handlerNode.name;
        const binding = fileBindingsMap.get(name);
        const controllerFile = binding && knownFilesMap.has(binding.targetExtless)
          ? knownFilesMap.get(binding.targetExtless)
          : null;
        if (controllerFile) {
          const set = matchedHandlerMap.get(controllerFile) || new Set();
          set.add(binding.importedName === 'default' ? name : binding.importedName);
          set.add(name);
          matchedHandlerMap.set(controllerFile, set);
        }
        return name;
      }
      if (handlerNode.type === 'MemberExpression') {
        const propName = handlerNode.property?.name || 'handler';
        const objName = handlerNode.object?.name;
        if (objName) {
          const binding = fileBindingsMap.get(objName);
          const controllerFile = binding && knownFilesMap.has(binding.targetExtless)
            ? knownFilesMap.get(binding.targetExtless)
            : null;
          if (controllerFile) {
            const set = matchedHandlerMap.get(controllerFile) || new Set();
            set.add(propName);
            if (binding.className) set.add(`${binding.className}.${propName}`);
            matchedHandlerMap.set(controllerFile, set);
          }
        }
        return propName;
      }
      return 'inlineHandler';
    };

    const parseRouteCallArgs = (args, fileBindingsMap) => {
      const middlewares = [];
      const handlerArg = args[args.length - 1];
      for (let i = 1; i < args.length - 1; i++) {
        const arg = args[i];
        if (arg.type === 'Identifier') middlewares.push(arg.name);
        else {
          const label = extractCallIdentifier(arg);
          if (label) middlewares.push(label);
        }
      }
      const handlerName = recordRouteHandlerMapping(handlerArg, fileBindingsMap, knownFiles);
      return { middlewares, handlerName };
    };

    for (const rec of records) {
      if (!rec.ast || rec.layer === 'frontend' || rec.layer === 'test' || isTestFilePath(rec.filePath)) continue;
      const bindings = fileBindings.get(rec.filePath) || new Map();
      const localConsts = constStringsByFile.get(rec.filePath) || new Map();
      const resolveUrl = (node) => templateLiteralToString(node, (name) => {
        if (localConsts.has(name)) return localConsts.get(name);
        const b = bindings.get(name);
        if (b && knownFiles.has(b.targetExtless)) {
          const tc = constStringsByFile.get(knownFiles.get(b.targetExtless));
          if (tc) return tc.get(b.importedName) ?? tc.get(name) ?? null;
        }
        return null;
      });
      const mountInfo = mountsByTarget.get(rec.extlessLower) || { prefix: '', middlewares: [] };
      const fileLocalMounts = localMountsByFile.get(rec.filePath) || new Map();

      try {
        traverse(rec.ast, {
          CallExpression(p) {
            const callee = p.node.callee;
            if (callee?.type !== 'MemberExpression') return;
            const methodName = (callee.property?.name || '').toLowerCase();
            if (!HTTP_METHODS.has(methodName)) return;

            const args = p.node.arguments || [];
            if (args.length < 1) return;

            // Case 1: chained router.route(path).get(...).put(...).delete(...)
            const chained = findChainedRouteChain(callee.object, resolveUrl);
            if (chained) {
              const localMount = chained.rootObjName ? fileLocalMounts.get(chained.rootObjName) : null;
              const prefix = joinUrlPaths(mountInfo.prefix, localMount?.prefix || '');
              const fullPath = joinUrlPaths(prefix, chained.routePath);
              const { middlewares, handlerName } = parseRouteCallArgs(['dummy', ...args], bindings);
              routes.push({
                method: methodName.toUpperCase(),
                path: fullPath,
                file: rec.filePath,
                middlewares: Array.from(new Set([...mountInfo.middlewares, ...(localMount?.middlewares || []), ...middlewares])),
                handlerName,
              });
              return;
            }

            // Case 2: router.post('/orders', ...mws, handler) or app.get('/health', handler)
            const objName = (callee.object?.name || '').toLowerCase();
            if (HTTP_CLIENT_OBJECTS.has(objName)) return;
            if (args.length < 2) return;
            const literalPath = resolveUrl(args[0]);
            if (!literalPath || !literalPath.startsWith('/')) return;

            const localMount = callee.object?.name ? fileLocalMounts.get(callee.object.name) : null;
            const prefix = joinUrlPaths(mountInfo.prefix, localMount?.prefix || '');
            const fullPath = joinUrlPaths(prefix, literalPath);
            const { middlewares, handlerName } = parseRouteCallArgs(args, bindings);
            routes.push({
              method: methodName.toUpperCase(),
              path: fullPath,
              file: rec.filePath,
              middlewares: Array.from(new Set([...mountInfo.middlewares, ...(localMount?.middlewares || []), ...middlewares])),
              handlerName,
            });
          }
        });
      } catch {
        // Ignore AST edge case
      }
    }

    return { routes: routes.slice(0, CAPS.routes), matchedHandlerMap };
  }

  _extractControllers(records, models, matchedHandlerMap) {
    const controllers = [];
    const seen = new Set();
    const knownModelNames = new Map(models.map((m) => [m.name.toLowerCase(), m.name]));

    for (const rec of records) {
      if (!rec.ast || rec.layer === 'frontend' || rec.layer === 'test' || isTestFilePath(rec.filePath)) continue;

      const isControllerFile = /controllers?\//i.test(rec.filePath) || rec.moduleRoles?.includes('controller');
      const matchedHandlers = matchedHandlerMap.get(rec.filePath) || new Set();
      if (!isControllerFile && matchedHandlers.size === 0) continue;

      const lines = (rec.codeContent || '').split('\n');

      try {
        traverse(rec.ast, {
          'FunctionDeclaration|FunctionExpression|ArrowFunctionExpression|ClassMethod|ObjectMethod'(p) {
            const node = p.node;
            if (!node.loc) return;

            // Ignore inner array/promise callbacks such as .map() or .filter()
            const parentFn = p.findParent((anc) => anc.isFunction());
            if (parentFn) return;

            const fnName = resolveAstFunctionName(p, rec.filePath);
            const cleanName = fnName.replace(/^(exports|module\.exports)\./, '');
            const params = (node.params || []).map((pr) => pr.name).filter(Boolean);
            const looksLikeExpressHandler =
              matchedHandlers.has(cleanName) ||
              matchedHandlers.has(fnName) ||
              (params.length >= 2 && /req/i.test(params[0]) && /res/i.test(params[1]));

            if (!isControllerFile && !looksLikeExpressHandler) return;
            if (cleanName === 'anonymous' && !matchedHandlers.has(fnName)) return;

            let hasTryCatch = false;
            const statusCodes = new Set();
            const modelRefs = new Set();

            // Detect asyncHandler/catchAsync wrapper
            const parentCall = p.findParent((anc) => anc.isCallExpression());
            if (parentCall?.node?.callee?.type === 'Identifier' && ['asyncHandler', 'catchAsync'].includes(parentCall.node.callee.name)) {
              hasTryCatch = true;
            }

            p.traverse({
              TryStatement() { hasTryCatch = true; },
              CallExpression(inner) {
                const callee = inner.node.callee;
                if (callee?.type === 'MemberExpression') {
                  const propName = callee.property?.name;
                  if ((propName === 'status' || propName === 'sendStatus') && inner.node.arguments?.[0]?.type === 'NumericLiteral') {
                    statusCodes.add(inner.node.arguments[0].value);
                  }
                  if (callee.object?.type === 'Identifier') {
                    const objId = callee.object.name;
                    const normalizedModel = knownModelNames.get(objId.replace(/Model$/i, '').toLowerCase());
                    if (normalizedModel) modelRefs.add(normalizedModel);
                    else if (
                      ['find', 'findOne', 'findById', 'findByIdAndUpdate', 'findByIdAndDelete', 'create', 'updateOne', 'deleteOne', 'aggregate', 'save'].includes(propName) &&
                      /^[A-Z]/.test(objId)
                    ) {
                      modelRefs.add(objId);
                    }
                  }
                }
              },
              NewExpression(inner) {
                if (inner.node.callee?.type === 'Identifier') {
                  const ctor = inner.node.callee.name;
                  const normalizedModel = knownModelNames.get(ctor.replace(/Model$/i, '').toLowerCase());
                  if (normalizedModel) {
                    modelRefs.add(normalizedModel);
                  }
                }
              }
            });

            const key = `${rec.filePath}::${cleanName}::${node.loc.start.line}`;
            if (seen.has(key)) return;
            seen.add(key);

            const startLine = node.loc.start.line;
            const endLine = node.loc.end.line;
            const snippet = lines.slice(startLine - 1, endLine).join('\n').trim().slice(0, 600);

            controllers.push({
              name: cleanName,
              file: rec.filePath,
              isAsync: Boolean(node.async),
              hasTryCatch,
              modelsReferenced: Array.from(modelRefs),
              httpStatusCodes: Array.from(statusCodes),
              lineStart: startLine,
              lineEnd: endLine,
              snippet,
            });
          }
        });
      } catch {
        // Ignore AST edge case
      }
    }

    return controllers.slice(0, CAPS.controllers);
  }

  _extractFrontendPages(records, fileBindings, knownFiles = new Map(), constStringsByFile = new Map()) {
    const pages = [];

    for (const rec of records) {
      if (!rec.ast || rec.layer === 'test' || isTestFilePath(rec.filePath)) continue;
      const bindings = fileBindings.get(rec.filePath) || new Map();
      const localConsts = constStringsByFile.get(rec.filePath) || new Map();
      const resolveIdent = (name) => {
        if (!name) return null;
        if (localConsts.has(name)) return localConsts.get(name);
        const binding = bindings.get(name);
        if (binding && knownFiles.has(binding.targetExtless)) {
          const targetConsts = constStringsByFile.get(knownFiles.get(binding.targetExtless));
          if (targetConsts) {
            if (targetConsts.has(binding.importedName)) return targetConsts.get(binding.importedName);
            if (targetConsts.has(name)) return targetConsts.get(name);
          }
        }
        return null;
      };
      const resolveUrlExpr = (node) => templateLiteralToString(node, resolveIdent);

      let hasJSX = false;
      let hasAngularComponent = false;
      let isSliceOrStore = /redux|slice|store|context/i.test(rec.filePath);
      const hooksOrDecorators = new Set();
      const apiCalls = new Set();
      const stateSlicesUsed = new Set();
      let componentName = null;

      try {
        traverse(rec.ast, {
          JSXElement() { hasJSX = true; },
          JSXFragment() { hasJSX = true; },
          Decorator(p) {
            const dName = p.node.expression?.callee?.name;
            if (dName) hooksOrDecorators.add(`@${dName}`);
            if (['Component', 'Injectable', 'NgModule'].includes(dName)) hasAngularComponent = true;
          },
          ClassDeclaration(p) {
            if (!componentName && p.node.id?.name) componentName = p.node.id.name;
          },
          ExportDefaultDeclaration(p) {
            const decl = p.node.declaration;
            if (decl?.type === 'Identifier') componentName = decl.name;
            else if (decl?.id?.name) componentName = decl.id.name;
          },
          FunctionDeclaration(p) {
            if (!componentName && p.node.id?.name && /^[A-Z]/.test(p.node.id.name)) {
              componentName = p.node.id.name;
            }
          },
          CallExpression(p) {
            const callee = p.node.callee;
            const propCallName = callee?.type === 'MemberExpression' ? callee.property?.name : null;
            const idCallName = callee?.type === 'Identifier' ? callee.name : null;

            // RTK Query: apiSlice.injectEndpoints({ endpoints: (builder) => ({ ... }) }) or createApi(...)
            if (propCallName === 'injectEndpoints' || idCallName === 'createApi') {
              isSliceOrStore = true;
              p.traverse({
                ObjectProperty(innerProp) {
                  const kName = innerProp.node.key?.name || innerProp.node.key?.value;
                  if (kName === 'url' || kName === 'baseUrl') {
                    const url = resolveUrlExpr(innerProp.node.value);
                    if (url && !IGNORE_API_URL_PREFIXES.test(url) && url.trim()) apiCalls.add(url);
                  } else if (kName === 'query') {
                    const qVal = innerProp.node.value;
                    if (qVal && (qVal.type === 'ArrowFunctionExpression' || qVal.type === 'FunctionExpression')) {
                      if (qVal.body && qVal.body.type !== 'BlockStatement') {
                        const direct = resolveUrlExpr(qVal.body);
                        if (direct && direct.startsWith('/') && !IGNORE_API_URL_PREFIXES.test(direct)) apiCalls.add(direct);
                      }
                    } else {
                      const direct = resolveUrlExpr(qVal);
                      if (direct && direct.startsWith('/') && !IGNORE_API_URL_PREFIXES.test(direct)) apiCalls.add(direct);
                    }
                  }
                },
                ReturnStatement(retPath) {
                  if (retPath.node.argument && retPath.node.argument.type !== 'ObjectExpression') {
                    const direct = resolveUrlExpr(retPath.node.argument);
                    if (direct && direct.startsWith('/') && !IGNORE_API_URL_PREFIXES.test(direct)) apiCalls.add(direct);
                  }
                }
              });
            }

            if (callee?.type === 'Identifier') {
              const name = callee.name;
              if (/^use[A-Z]/.test(name)) hooksOrDecorators.add(name);
              if (['createSlice', 'configureStore', 'createContext'].includes(name)) isSliceOrStore = true;

              // fetch('/api/...') or api('/api/...')
              if (name === 'fetch' && p.node.arguments?.[0]) {
                const url = resolveUrlExpr(p.node.arguments[0]);
                if (url && !IGNORE_API_URL_PREFIXES.test(url)) apiCalls.add(url);
              }
              if ((name === 'axios' || name === 'API' || name === 'api') && p.node.arguments?.[0]?.type === 'ObjectExpression') {
                const urlProp = (p.node.arguments[0].properties || []).find(
                  (pr) => pr.type === 'ObjectProperty' && (pr.key?.name || pr.key?.value) === 'url'
                );
                const url = urlProp ? resolveUrlExpr(urlProp.value) : null;
                if (url && !IGNORE_API_URL_PREFIXES.test(url)) apiCalls.add(url);
              }
            } else if (callee?.type === 'MemberExpression') {
              const objName = callee.object?.name || '';
              const propName = (callee.property?.name || '').toLowerCase();
              const isHttpCall =
                (HTTP_CLIENT_OBJECTS.has(objName.toLowerCase()) || objName.endsWith('Api') || objName.endsWith('API')) &&
                ['get', 'post', 'put', 'patch', 'delete', 'request'].includes(propName);
              // Angular HttpClient: this.http.get('/api/...')
              const isThisHttpCall =
                callee.object?.type === 'MemberExpression' &&
                ['http', 'api'].includes((callee.object.property?.name || '').toLowerCase()) &&
                ['get', 'post', 'put', 'patch', 'delete'].includes(propName);

              if ((isHttpCall || isThisHttpCall) && p.node.arguments?.[0]) {
                const url = resolveUrlExpr(p.node.arguments[0]);
                if (url && !IGNORE_API_URL_PREFIXES.test(url)) apiCalls.add(url);
              }
            }
          }
        });
      } catch {
        // Resilient AST parse
      }

      const isFrontend = rec.layer === 'frontend' || hasJSX || hasAngularComponent || (isSliceOrStore && rec.layer !== 'backend');
      if (!isFrontend) continue;

      for (const [, binding] of bindings) {
        if (/slice|store|context|redux/i.test(binding.targetExtless) || /slice|store|context|redux/i.test(binding.rawSpecifier || '')) {
          const canonicalTarget = knownFiles.get(binding.targetExtless) || binding.rawSpecifier || binding.targetExtless;
          stateSlicesUsed.add(stripSourceExtension(canonicalTarget).split('/').pop());
        }
      }

      let kind = 'component';
      if (isSliceOrStore) kind = 'state-slice';
      else if (/services?\//i.test(rec.filePath) || (!hasJSX && apiCalls.size > 0 && !hasAngularComponent)) kind = 'service';
      else if (/(?:^|\/)(?:screens?|pages?|views?)\//i.test(rec.filePath) || /^app\.(jsx|tsx|js|ts|component\.ts)$/i.test(path.posix.basename(rec.filePath))) kind = 'page';

      const fallbackName = stripSourceExtension(path.posix.basename(rec.filePath)).replace(/\.component$/i, '');
      pages.push({
        name: componentName || fallbackName,
        file: rec.filePath,
        kind,
        hooksOrDecorators: Array.from(hooksOrDecorators),
        apiCalls: Array.from(apiCalls),
        stateSlicesUsed: Array.from(stateSlicesUsed),
      });
    }

    return pages.slice(0, CAPS.frontendPages);
  }

  _stitchFeatureFlows({ models, routes, controllers, frontendPages }) {
    const flows = new Map();
    const knownModelNames = new Map(models.map((m) => [m.name.toLowerCase(), m.name]));

    const ensureBucket = (rawStem) => {
      const key = normalizeDomainStem(rawStem);
      if (!key) return null;
      if (!flows.has(key)) {
        flows.set(key, {
          featureKey: key,
          featureName: titleCase(key),
          frontendFiles: new Set(),
          endpoints: new Set(),
          middlewares: new Set(),
          controllers: new Set(),
          modelsByLower: new Map(),
        });
      }
      return flows.get(key);
    };

    const addModelToBucket = (bucket, modelName) => {
      if (!bucket || !modelName) return;
      const key = String(modelName).toLowerCase();
      const canonical = knownModelNames.get(key) || modelName;
      if (!bucket.modelsByLower.has(key) || canonical !== modelName) {
        bucket.modelsByLower.set(key, canonical);
      }
    };

    const routeStemFromUrl = (urlPath = '') => {
      const segments = urlPath
        .replace(/^https?:\/\/[^/]+/i, '')
        .split('?')[0]
        .split('/')
        .filter((s) => s && !/^v\d+$/i.test(s) && s.toLowerCase() !== 'api' && !s.startsWith(':'));
      return normalizeDomainStem(segments[0] || '');
    };

    for (const model of models) {
      const bucket = ensureBucket(model.name);
      addModelToBucket(bucket, model.name);
    }

    const controllerByName = new Map();
    for (const ctrl of controllers) {
      controllerByName.set(ctrl.name, ctrl);
      const shortName = ctrl.name.includes('.') ? ctrl.name.split('.').pop() : ctrl.name;
      if (!controllerByName.has(shortName)) controllerByName.set(shortName, ctrl);

      const ctrlStem =
        normalizeDomainStem(path.posix.basename(ctrl.file)) ||
        normalizeDomainStem(ctrl.name) ||
        normalizeDomainStem(ctrl.modelsReferenced?.[0] || '');
      const bucket = ctrlStem ? ensureBucket(ctrlStem) : null;
      if (bucket) {
        bucket.controllers.add(ctrl.name);
        (ctrl.modelsReferenced || []).forEach((m) => addModelToBucket(bucket, m));
      }
    }

    for (const route of routes) {
      const stem =
        routeStemFromUrl(route.path) ||
        normalizeDomainStem(path.posix.basename(route.file)) ||
        normalizeDomainStem(route.handlerName);
      if (!stem) continue;
      const bucket = ensureBucket(stem);
      if (!bucket) continue;
      bucket.endpoints.add(`${route.method} ${route.path}`);
      route.middlewares.forEach((mw) => bucket.middlewares.add(mw));
      if (route.handlerName && route.handlerName !== 'inlineHandler') {
        const matchedCtrl = controllerByName.get(route.handlerName);
        bucket.controllers.add(matchedCtrl ? matchedCtrl.name : route.handlerName);
        if (matchedCtrl) {
          (matchedCtrl.modelsReferenced || []).forEach((m) => addModelToBucket(bucket, m));
        }
      }
    }

    // Build slice/service API URL index to propagate stateSlicesUsed -> apiCalls
    const sliceApiCalls = new Map();
    for (const page of frontendPages) {
      if (!Array.isArray(page.apiCalls) || page.apiCalls.length === 0) continue;
      const baseKey = stripSourceExtension(path.posix.basename(page.file)).toLowerCase();
      sliceApiCalls.set(baseKey, page.apiCalls);
      if (page.name) sliceApiCalls.set(String(page.name).toLowerCase(), page.apiCalls);
    }

    for (const page of frontendPages) {
      const effectiveApiCalls = new Set(page.apiCalls || []);
      for (const sliceRef of page.stateSlicesUsed || []) {
        const inherited = sliceApiCalls.get(String(sliceRef).toLowerCase()) || [];
        inherited.forEach((u) => effectiveApiCalls.add(u));
      }

      let matchedAny = false;
      for (const apiUrl of effectiveApiCalls) {
        const stem = routeStemFromUrl(apiUrl);
        if (stem) {
          const bucket = ensureBucket(stem);
          if (bucket) {
            bucket.frontendFiles.add(page.file);
            matchedAny = true;
          }
        }
      }
      if (!matchedAny) {
        const pageStem = normalizeDomainStem(page.name) || normalizeDomainStem(path.posix.basename(page.file));
        if (pageStem && flows.has(pageStem)) {
          flows.get(pageStem).frontendFiles.add(page.file);
        } else if (!matchedAny && (page.stateSlicesUsed || []).length > 0) {
          for (const sliceRef of page.stateSlicesUsed) {
            const sliceStem = normalizeDomainStem(sliceRef);
            if (sliceStem && flows.has(sliceStem)) {
              flows.get(sliceStem).frontendFiles.add(page.file);
            }
          }
        }
      }
    }

    const assembled = Array.from(flows.values())
      .map((b) => {
        const frontendFiles = Array.from(b.frontendFiles);
        const endpoints = Array.from(b.endpoints);
        const middlewares = Array.from(b.middlewares);
        const controllerList = Array.from(b.controllers);
        const modelList = Array.from(b.modelsByLower.values());

        const completeness =
          (frontendFiles.length > 0 ? 1 : 0) +
          (endpoints.length > 0 ? 1 : 0) +
          (controllerList.length > 0 ? 1 : 0) +
          (modelList.length > 0 ? 1 : 0);

        const parts = [];
        if (frontendFiles.length > 0) parts.push(`UI (${frontendFiles.slice(0, 2).map((f) => path.posix.basename(f)).join(', ')})`);
        if (endpoints.length > 0) {
          const mwText = middlewares.length > 0 ? ` via [${middlewares.slice(0, 2).join(', ')}]` : '';
          parts.push(`endpoints (${endpoints.slice(0, 2).join(', ')}${mwText})`);
        }
        if (controllerList.length > 0) parts.push(`controllers (${controllerList.slice(0, 2).join(', ')})`);
        if (modelList.length > 0) parts.push(`models (${modelList.slice(0, 2).join(', ')})`);

        return {
          _completeness: completeness,
          _signalCount: frontendFiles.length + endpoints.length + controllerList.length + modelList.length,
          featureName: b.featureName,
          frontendFiles,
          endpoints,
          middlewares,
          controllers: controllerList,
          models: modelList,
          summary: `${b.featureName} traces across ${parts.join(' -> ') || 'application modules'}.`,
        };
      })
      .filter((f) => f._signalCount > 0)
      .sort((a, b) => b._completeness - a._completeness || b._signalCount - a._signalCount)
      .slice(0, CAPS.featureFlows)
      .map(({ _completeness, _signalCount, ...clean }) => clean);

    return assembled;
  }

  async extractBlueprint(analyzableFiles = [], fileManifest = [], structuralReport = null, options = {}) {
    const records = await this._loadRecords(analyzableFiles, fileManifest, structuralReport, options);
    const { knownFiles, fileBindings, externalPackages, constStringsByFile } = this._collectImportBindings(records);

    const stackProfile = this._extractStackProfile(records, externalPackages, options.declaredDependencies);
    const models = this._extractModels(records);
    const mountsByTarget = this._resolveExpressMountPrefixes(records, knownFiles, fileBindings);
    const { routes, matchedHandlerMap } = this._extractRoutes(records, knownFiles, fileBindings, mountsByTarget, constStringsByFile);
    const controllers = this._extractControllers(records, models, matchedHandlerMap);
    const frontendPages = this._extractFrontendPages(records, fileBindings, knownFiles, constStringsByFile);
    const featureFlows = this._stitchFeatureFlows({ models, routes, controllers, frontendPages });

    const manifestSource = Array.isArray(fileManifest) && fileManifest.length > 0 ? fileManifest : records;
    const detectedManifestTestCount = manifestSource.filter(
      (m) => m.layer === 'test' || isTestFilePath(m.relativePath || m.filePath || '')
    ).length;
    const testFiles = typeof options.testFileCount === 'number'
      ? Math.max(options.testFileCount, detectedManifestTestCount)
      : detectedManifestTestCount;

    const summaryCounts = {
      totalFiles: manifestSource.length,
      frontendFiles: manifestSource.filter((m) => m.layer === 'frontend' && !isTestFilePath(m.relativePath || m.filePath || '')).length,
      backendFiles: manifestSource.filter((m) => m.layer === 'backend' && !isTestFilePath(m.relativePath || m.filePath || '')).length,
      sharedFiles: manifestSource.filter((m) => (m.layer === 'shared' || m.layer === 'ambiguous') && !isTestFilePath(m.relativePath || m.filePath || '')).length,
      testFiles,
      modelsCount: models.length,
      routesCount: routes.length,
      controllersCount: controllers.length,
      pagesCount: frontendPages.length,
      featureFlowsCount: featureFlows.length,
    };

    return {
      stackProfile,
      models,
      routes,
      controllers,
      frontendPages,
      featureFlows,
      summaryCounts,
    };
  }
}

module.exports = new ProjectBlueprintExtractor();
module.exports.ProjectBlueprintExtractor = ProjectBlueprintExtractor;
