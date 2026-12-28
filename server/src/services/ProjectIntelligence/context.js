
const path = require('node:path').posix;
const { parse } = require('@babel/parser');
const traverse = require('@babel/traverse').default;
const { performance } = require('node:perf_hooks');
const { JS } = require('./policy');

const unwrap = (node) => ['TSAsExpression', 'TSNonNullExpression', 'TSSatisfiesExpression'].includes(node?.type) ? unwrap(node.expression) : node;
const nameOf = (node) => node?.name ?? node?.value;
function partsOf(input) {
  const node = unwrap(input);
  if (node?.type === 'Identifier') return [node.name];
  if (node?.type === 'ThisExpression') return ['this'];
  if (['MemberExpression', 'OptionalMemberExpression'].includes(node?.type)) {
    const prop = node.computed && node.property.type !== 'StringLiteral' ? null : nameOf(node.property);
    return prop ? [...partsOf(node.object), prop] : [];
  }
  return [];
}

function property(object, name) {
  return object?.properties?.find((entry) => entry.type === 'ObjectProperty' && !entry.computed && nameOf(entry.key) === name)?.value;
}

const isCall = (node) => ['CallExpression', 'OptionalCallExpression', 'NewExpression'].includes(node?.type);
const requireOf = (node) => isCall(node) && node.callee.name === 'require' && node.arguments[0]?.type === 'StringLiteral'
  ? node.arguments[0].value : null;
const localKey = (unit, symbol) => unit.path + '#' + symbol;

function className(scope) {
  const klass = scope.findParent((entry) => entry.isClassDeclaration() || entry.isClassExpression());
  return klass?.node.id?.name;
}

function functionName(scope) {
  const node = scope.node;
  if (node.type === 'FunctionDeclaration' && node.id) return node.id.name;
  if (scope.parentPath?.isClassProperty()) return [className(scope),nameOf(scope.parentPath.node.key)].filter(Boolean).join('.');
  if (node.type === 'ClassMethod') return [className(scope), nameOf(node.key)].filter(Boolean).join('.');
  if (scope.parentPath?.isVariableDeclarator()) return scope.parentPath.node.id.name;
  if (scope.parentPath?.isAssignmentExpression()) {
    const lhs = partsOf(scope.parentPath.node.left);
    return lhs[0] === 'exports' ? lhs[1] : lhs.join('.');
  }
  if (scope.parentPath?.isObjectProperty()) {
    const object = scope.parentPath.parentPath?.parentPath;
    const prefix = object?.isVariableDeclarator() ? object.node.id.name : '';
    return [prefix, nameOf(scope.parentPath.node.key)].filter(Boolean).join('.');
  }
  return 'handler@' + (node.loc?.start.line || 1) + ':' + (node.loc?.start.column || 0);
}

function recordProgram(unit, ast) {
  for (const node of ast.program.body) {
    if (node.type === 'ImportDeclaration') {
      unit.dependencies.add(node.source.value);
      for (const spec of node.specifiers) {
        unit.imports.set(spec.local.name, {
          source: node.source.value,
          imported: spec.type === 'ImportSpecifier' ? nameOf(spec.imported) :
            spec.type === 'ImportNamespaceSpecifier' ? '*' : 'default'
        });
      }
    }
    if (node.type === 'ExportAllDeclaration') unit.reexports.push(node.source.value);
    if (node.type === 'ExportDefaultDeclaration') {
      if (isCall(node.declaration)) unit.values.set('default',node.declaration);
      unit.exports.set('default', { local: nameOf(node.declaration.id) || nameOf(node.declaration) || 'default' });
      if (node.declaration.type === 'ObjectExpression') {
        const properties = node.declaration.properties;
        const keys = properties.map(entry => !entry.computed && nameOf(entry.key));
        if (keys.every(key => typeof key === 'string') && new Set(keys).size === keys.length) {
          for (const entry of properties) {
            if (entry.type === 'ObjectProperty' && entry.value.type === 'Identifier' && nameOf(entry.key) !== '__proto__')
              unit.exports.set('default.' + nameOf(entry.key), { local: entry.value.name });
          }
        }
      }
    }
    if (node.type === 'ExportNamedDeclaration') {
      for (const spec of node.specifiers) {
        if (!spec.local) continue;
        unit.exports.set(nameOf(spec.exported), node.source
          ? { source: node.source.value, imported: nameOf(spec.local) }
          : { local: nameOf(spec.local) });
      }
      if (node.declaration?.id) unit.exports.set(node.declaration.id.name, { local: node.declaration.id.name });
      for (const declarator of node.declaration?.declarations || []) {
        if (declarator.id.type === 'Identifier') unit.exports.set(declarator.id.name, { local: declarator.id.name });
        if (declarator.id.type === 'ObjectPattern' && declarator.init?.type === 'Identifier') {
          for (const prop of declarator.id.properties) if (!prop.computed && prop.type === 'ObjectProperty' && prop.value.type === 'Identifier')
            unit.exports.set(prop.value.name, { local: declarator.init.name + '.' + nameOf(prop.key) });
        }
      }
    }
  }
}

function recordCommonJs(unit, node) {
  const parts = partsOf(node.left);
  const direct = parts[0] === 'module' && parts[1] === 'exports';
  if (!direct && parts[0] !== 'exports') return;
  const exportName = direct ? parts[2] || 'default' : parts[1];
  if (!exportName) return;
  const source = requireOf(node.right);
  const exported = partsOf(node.right).join('.');
  if (source) unit.exports.set(exportName, { source, imported: 'default' });
  else if (exported) unit.exports.set(exportName, { local: exported });
  else if (isCall(node.right) || node.right.type === 'NewExpression') unit.values.set(exportName, node.right);
  if (!source && (isCall(node.right) || /Function|Class/.test(node.right.type))) {
    unit.exports.set(exportName, { local: exportName === 'default' && parts.length === 2 && /Function|Class/.test(node.right.type) ? 'module.exports' : exportName });
  }
  if (exportName === 'default') {
    for (const entry of node.right.properties || []) {
      if (entry.type === 'ObjectProperty' && entry.value.type === 'Identifier') {
        unit.exports.set(nameOf(entry.key), { local: entry.value.name });
      } else if (entry.type === 'SpreadElement') {
        const spreadSource = requireOf(entry.argument) || unit.imports.get(entry.argument?.name)?.source;
        if (spreadSource) {
          unit.reexports.push(spreadSource);
          unit.dependencies.add(spreadSource);
        }
      }
    }
  }
}

function recordClassBindings(unit, classScope) {
  const clsName = classScope.node.id?.name;
  if (!clsName) return;
  const info = { params: [], fieldBindings: new Map(), properties: new Map() };
  const body = classScope.node.body?.body || [];
  for (const item of body) {
    if (item.type === 'ClassProperty') {
      const propName = nameOf(item.key);
      if (!propName) continue;
      const typeNode = item.typeAnnotation?.typeAnnotation?.typeName;
      info.properties.set(propName, {
        value: item.value || null,
        typeParts: typeNode ? partsOf(typeNode) : null
      });
      if (isCall(item.value) && item.value.type === 'NewExpression') {
        info.fieldBindings.set(propName, { kind: 'new', calleeParts: partsOf(item.value.callee), argNodes: item.value.arguments || [], unit });
      } else if (item.value) {
        const refParts = partsOf(item.value);
        if (refParts.length) info.fieldBindings.set(propName, { kind: 'ref', parts: refParts, typeParts: typeNode ? partsOf(typeNode) : null });
      } else if (typeNode) {
        info.fieldBindings.set(propName, { kind: 'type', typeParts: partsOf(typeNode) });
      }
    }
    if (item.type === 'ClassMethod' && item.kind === 'constructor') {
      (item.params || []).forEach((rawParam, index) => {
        const id = rawParam.parameter || rawParam;
        if (!id?.name) return;
        const typeNode = id.typeAnnotation?.typeAnnotation?.typeName;
        const typeParts = typeNode ? partsOf(typeNode) : null;
        info.params.push({ name: id.name, index, typeParts });
        if (rawParam.type === 'TSParameterProperty') {
          info.fieldBindings.set(id.name, { kind: 'param', index, typeParts });
        }
      });
      for (const stmt of item.body?.body || []) {
        if (stmt.type !== 'ExpressionStatement' || stmt.expression?.type !== 'AssignmentExpression' || stmt.expression.operator !== '=') continue;
        const lhs = partsOf(stmt.expression.left);
        if (lhs.length !== 2 || lhs[0] !== 'this') continue;
        const field = lhs[1];
        const rhs = stmt.expression.right;
        if (rhs?.type === 'Identifier') {
          const matchedParam = info.params.find((p) => p.name === rhs.name);
          if (matchedParam) {
            info.fieldBindings.set(field, { kind: 'param', index: matchedParam.index, typeParts: matchedParam.typeParts });
            continue;
          }
        }
        if (rhs?.type === 'NewExpression') {
          info.fieldBindings.set(field, { kind: 'new', calleeParts: partsOf(rhs.callee), argNodes: rhs.arguments || [], unit });
          continue;
        }
        const rhsParts = partsOf(rhs);
        if (rhsParts.length) info.fieldBindings.set(field, { kind: 'ref', parts: rhsParts });
      }
    }
  }
  unit.classDi.set(clsName, info);
}

function compactUnit(file, context, limits) {
  const unit = {
    ...file, lines: file.text.split(/\r\n|\n|\r/).length, status: 'not_applicable',
    imports: new Map(), exports: new Map(), values: new Map(), definitions: new Map(),
    dependencies: new Set(), reexports: [], calls: [], attributes: [], objects: [], branches: [],
    jsxOwners: new Set(), assignments: [], localInitializers: [], lexicalValues: new WeakMap(), localReferences:new WeakSet(), requestInputs: [], classDi: new Map(),
    contextProviders: [], contextConsumers: [], ast: null,
  };
  if (!JS.test(file.path)) return unit;
  if (file.bytes > limits.parserBytes) {
    unit.status = 'skipped';
    return unit;
  }
  context.parseCalls++;
  const plugins = [];
  if (/\.[cm]?tsx?$/i.test(file.path)) plugins.push('typescript');
  if (/\.(?:js|jsx|tsx|mjs|cjs)$/i.test(file.path)) plugins.push('jsx');
  plugins.push('decorators-legacy');
  let parseStart = performance.now();
  let indexStart = null;
  try {
    unit.ast = parse(unit.text, { sourceType: 'unambiguous', plugins, errorRecovery: true, attachComment: false });
    context.parserMs += performance.now() - parseStart;
    parseStart = null;
    unit.status = unit.ast.errors.length ? 'recovered' : 'parsed';
    unit.diagnostics = unit.ast.errors.slice(0, 12).map((error) => ({
      code: error.reasonCode || 'SYNTAX_ERROR', line: error.loc?.line || 1
    }));
    if (unit.status !== 'parsed') return unit;
    indexStart = performance.now();
    recordProgram(unit, unit.ast);
    traverse(unit.ast, {
      VariableDeclarator(scope) {
        const { id, init } = scope.node;
        const source = requireOf(init);
        if(init&&id.type==='Identifier'&&scope.getFunctionParent())unit.localInitializers.push({name:id.name,node:init});
        if (source) unit.dependencies.add(source);
        if (isCall(init)) {
          const calleeParts = partsOf(init.callee);
          const imported = calleeParts.length === 1
            ? unit.imports.get(calleeParts[0])
            : (calleeParts.length === 2 && unit.imports.get(calleeParts[0])?.source === 'react'
                ? { source: 'react', imported: calleeParts[1] } : null);
          if (imported?.source === 'react' && imported.imported === 'useContext' && init.arguments?.length >= 1) {
            const ctxParts = partsOf(init.arguments[0]);
            const fnParent = scope.getFunctionParent();
            if (ctxParts.length && fnParent) {
              const scopeStart = fnParent.node.start ?? 0;
              const scopeEnd = fnParent.node.end ?? Infinity;
              const ownerName = functionName(fnParent);
              if (id.type === 'ObjectPattern') {
                for (const prop of id.properties) {
                  if (prop.type === 'ObjectProperty' && !prop.computed && prop.value?.type === 'Identifier' && nameOf(prop.key)) {
                    unit.contextConsumers.push({ localName: prop.value.name, propName: nameOf(prop.key), ctxParts, owner: ownerName, scopeStart, scopeEnd, whole: false });
                  }
                }
              } else if (id.type === 'Identifier') {
                unit.contextConsumers.push({ localName: id.name, propName: null, ctxParts, owner: ownerName, scopeStart, scopeEnd, whole: true });
              }
            }
          }
        }
        if (!scope.getFunctionParent() && id.type === 'Identifier') {
          if (init) unit.values.set(id.name, init);
          if (source) unit.imports.set(id.name, { source, imported: 'default' });
        }
        if (source && id.type === 'ObjectPattern' && !scope.getFunctionParent()) {
          for (const entry of id.properties) {
            if (entry.type === 'ObjectProperty' && entry.value.type === 'Identifier') {
              unit.imports.set(entry.value.name, { source, imported: nameOf(entry.key) });
            }
          }
        }
      },
      AssignmentExpression(scope) {
        if (!scope.getFunctionParent()) recordCommonJs(unit, scope.node);
        const parts=partsOf(scope.node.left);
        if(parts.length===2&&scope.scope.getBinding(parts[0])?.scope.path.isProgram()&&unit.assignments.length<1000)
          unit.assignments.push({path:parts.join('.'),value:scope.node.right,operator:scope.node.operator});
      },
      Identifier(scope) {
        if(!scope.isReferencedIdentifier())return;
        const binding=scope.scope.getBinding(scope.node.name);
        if(binding&&!binding.scope.path.isProgram())unit.localReferences.add(scope.node);
        if(binding?.constant&&binding.path.isVariableDeclarator()&&!binding.scope.path.isProgram())
          unit.lexicalValues.set(scope.node,binding.path.node.init);
      },
      Function(scope) { unit.definitions.set(functionName(scope), scope.node); },
      ClassDeclaration(scope) {
        if (scope.node.id) unit.definitions.set(scope.node.id.name, scope.node);
        recordClassBindings(unit, scope);
      },
      'CallExpression|OptionalCallExpression|NewExpression'(scope) {
        const owner = scope.getFunctionParent();
        const node = scope.node;
        const binding = node.callee.type === 'MemberExpression' && node.callee.object.type === 'Identifier'
          ? scope.scope.getBinding(node.callee.object.name) : null;
        const receiver = binding?.path.isVariableDeclarator() ? binding.path.node.init : null;
        const receiverIsLocal = Boolean(binding && !binding.scope.path.isProgram());
        let rootReceiver=node.callee.object;
        for(let depth=0;isCall(rootReceiver)&&depth<12;depth++) rootReceiver=rootReceiver.callee.object;
        const chainBinding=rootReceiver?.type==='Identifier'?scope.scope.getBinding(rootReceiver.name):null;
        const directBinding = node.callee.type === 'Identifier' ? scope.scope.getBinding(node.callee.name) : null;
        const declarator = directBinding?.path.isVariableDeclarator() ? directBinding.path.node : null;
        const trigger = declarator?.id.type === 'ArrayPattern' && declarator.id.elements[0]?.name === node.callee.name ? declarator.init : null;
        const previous = owner?.getFunctionParent();
        const hookScope = owner?.parentPath?.isCallExpression() ? owner.parentPath.node : null;
        const effectOwner = previous && hookScope && partsOf(hookScope.callee).length===1 &&
          unit.imports.get(hookScope.callee.name)?.source==='react' &&
          ['useEffect','useLayoutEffect'].includes(unit.imports.get(hookScope.callee.name).imported) ? functionName(previous) : null;
        unit.calls.push({ node, owner: owner ? functionName(owner) : null, klass: className(scope), receiver, receiverIsLocal,
          effectOwner, trigger, receiverParameter:binding?.kind==='param', chainRootIsLocal:Boolean(chainBinding&&!chainBinding.scope.path.isProgram()), locallyBoundCall:Boolean(directBinding && !directBinding.scope.path.isProgram()) });
      },
      JSXOpeningElement(scope) {
        const node = scope.node;
        if (node.name?.type === 'JSXMemberExpression' && nameOf(node.name.property) === 'Provider') {
          const objParts = [];
          let cur = node.name.object;
          while (cur?.type === 'JSXMemberExpression') {
            const nm = nameOf(cur.property);
            if (!nm) break;
            objParts.unshift(nm);
            cur = cur.object;
          }
          if (cur?.type === 'JSXIdentifier') objParts.unshift(cur.name);
          const valAttr = node.attributes?.find((a) => a.type === 'JSXAttribute' && nameOf(a.name) === 'value');
          const valueNode = valAttr?.value?.type === 'JSXExpressionContainer' ? valAttr.value.expression : null;
          if (objParts.length && valueNode) {
            const fnParent = scope.getFunctionParent();
            unit.contextProviders.push({ ctxParts: objParts, valueNode, owner: fnParent ? functionName(fnParent) : null });
          }
        }
      },
      JSXAttribute(scope) {
        const owner = scope.getFunctionParent();
        let compOwner = owner;
        while (compOwner && !/^[A-Z]\w*$/.test(functionName(compOwner) || '')) {
          compOwner = compOwner.getFunctionParent();
        }
        const parents = [];
        let ancestor = scope.parentPath?.parentPath?.parentPath;
        while (ancestor && parents.length < 8) {
          if (ancestor.isJSXElement()) parents.push(ancestor.node.openingElement);
          ancestor = ancestor.parentPath;
        }
        unit.attributes.push({
          node: scope.node,
          owner: owner && functionName(owner),
          componentOwner: compOwner ? functionName(compOwner) : (owner && functionName(owner)),
          element: nameOf(scope.parentPath.node.name),
          elementNode: scope.parentPath.node,
          parents
        });
      },
      'JSXElement|JSXFragment'(scope) {
        let owner = scope.getFunctionParent();
        if (owner) unit.jsxOwners.add(functionName(owner));
        while (owner) {
          const nm = functionName(owner);
          if (/^[A-Z]\w*$/.test(nm || '')) { unit.jsxOwners.add(nm); break; }
          owner = owner.getFunctionParent();
        }
      },
      ObjectExpression(scope) {
        if (!property(scope.node, 'path')) return;
        const parents = [];
        let ancestor = scope.parentPath;
        while (ancestor && parents.length < 8) {
          if (ancestor.isObjectExpression() && property(ancestor.node, 'path')) parents.push(ancestor.node);
          ancestor = ancestor.parentPath;
        }
        unit.objects.push({ node: scope.node, parents });
      },
      'IfStatement|SwitchCase|ConditionalExpression|CatchClause'(scope) {
        if (unit.branches.length < 2000) unit.branches.push(scope.node.loc.start.line);
      },
      MemberExpression(scope) {
        if (unit.requestInputs.length >= 500) return;
        const owner = scope.getFunctionParent();
        const parts = partsOf(scope.node);
        if (owner && parts.length === 2 && /^(req|request)$/.test(parts[0]) &&
            owner.node.params.some((param) => param.name === parts[0]) &&
            ['body', 'params', 'query', 'headers'].includes(parts[1])) {
          unit.requestInputs.push({ owner: functionName(owner), node: scope.node, kind: parts[1] });
        }
      }
    });
  } catch (error) {
    if (parseStart !== null) context.parserMs += performance.now() - parseStart;
    unit.status = 'failed';
    unit.diagnostics = [{ code: error.reasonCode || 'PARSER_FAILURE', line: error.loc?.line || 1 }];
  } finally {
    if (indexStart !== null) context.symbolIndexMs += performance.now() - indexStart;
  }
  return unit;
}

function stripJsonc(raw) {
  let out = '';
  let inString = false;
  let escape = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    const next = raw[i + 1];
    if (inString) {
      out += ch;
      if (escape) escape = false;
      else if (ch === '\\') escape = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < raw.length && raw[i] !== '\n') i++;
      out += '\n';
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < raw.length && !(raw[i] === '*' && raw[i + 1] === '/')) i++;
      i++;
      out += ' ';
      continue;
    }
    if (ch === ',') {
      let k = i + 1;
      while (k < raw.length && /[\s\r\n]/.test(raw[k])) {
        if (raw[k] === '/' && raw[k + 1] === '/') { while (k < raw.length && raw[k] !== '\n') k++; }
        else if (raw[k] === '/' && raw[k + 1] === '*') { k += 2; while (k < raw.length && !(raw[k] === '*' && raw[k + 1] === '/')) k++; k += 2; }
        else k++;
      }
      if (raw[k] === '}' || raw[k] === ']') continue;
    }
    out += ch;
  }
  return out;
}

function viteConfigObject(unit) {
  if (!unit?.ast) return null;
  for (const node of unit.ast.program?.body || []) {
    if (node.type === 'ExportDefaultDeclaration') {
      let decl = node.declaration;
      if (isCall(decl)) {
        decl = decl.arguments?.[0];
      }
      if (decl?.type === 'ArrowFunctionExpression' || decl?.type === 'FunctionExpression') {
        if (decl.body?.type === 'ObjectExpression') return decl.body;
        const ret = (decl.body?.body || []).find((s) => s.type === 'ReturnStatement');
        if (ret?.argument?.type === 'ObjectExpression') return ret.argument;
      }
      if (decl?.type === 'ObjectExpression') return decl;
      if (decl?.type === 'Identifier') {
        const val = unit.values.get(decl.name);
        if (val?.type === 'ObjectExpression') return val;
      }
    }
  }
  return null;
}

function resolveViteAliasTarget(unit, node) {
  const folder = path.dirname(unit.path);
  const safeWithin = (rel) => {
    const joined = path.normalize(path.join(folder, rel));
    return joined.startsWith('../') || path.isAbsolute(joined) ? null : joined;
  };
  if (node?.type === 'StringLiteral') {
    const raw = node.value;
    if (raw.startsWith('/')) return safeWithin('.' + raw);
    return safeWithin(raw);
  }
  if (isCall(node) && ['path.resolve', 'resolve'].includes(partsOf(node.callee).join('.'))) {
    const parts = node.arguments.map((arg, idx) => {
      if (idx === 0 && arg.type === 'Identifier' && arg.name === '__dirname') return '.';
      return arg.type === 'StringLiteral' ? arg.value : null;
    });
    if (parts.some((p) => p === null)) return null;
    return safeWithin(path.join(...parts));
  }
  return null;
}

function extractViteAliases(unit) {
  const obj = viteConfigObject(unit);
  const aliasProp = obj ? property(property(obj, 'resolve'), 'alias') : null;
  if (!aliasProp) return [];
  const entries = [];
  if (aliasProp.type === 'ObjectExpression') {
    for (const p of aliasProp.properties || []) {
      if (p.type !== 'ObjectProperty' || p.computed) continue;
      const find = nameOf(p.key);
      const target = resolveViteAliasTarget(unit, p.value);
      if (find && target) entries.push({ find: String(find), target });
    }
  } else if (aliasProp.type === 'ArrayExpression') {
    for (const el of aliasProp.elements || []) {
      const find = property(el, 'find')?.value;
      const replacement = resolveViteAliasTarget(unit, property(el, 'replacement'));
      if (typeof find === 'string' && replacement) entries.push({ find, target: replacement });
    }
  }
  return entries;
}

function createContext(files, limits) {
  const context = { units: new Map(), packages: new Map(), parseCalls: 0, parserMs: 0, symbolIndexMs: 0, aliases: new Map() };
  const rawTsconfigs = new Map();
  const viteEntries = [];
  for (const file of [...files].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)) {
    const unit = compactUnit(file, context, limits);
    context.units.set(unit.path, unit);
    if (unit.status === 'parsed' && /^vite\.config\.[cm]?[jt]s$/i.test(path.basename(unit.path))) {
      viteEntries.push(unit);
    }
    if (/(?:^|\/)(?:package|tsconfig[^/]*)\.json$/i.test(unit.path)) {
      let json;
      try { json = JSON.parse(stripJsonc(unit.text)); } catch { continue; }
      if (!json || typeof json !== 'object' || Array.isArray(json)) continue;
      if (path.basename(unit.path) === 'package.json') context.packages.set(path.dirname(unit.path), { unit, json });
      else rawTsconfigs.set(unit.path, json);
    }
  }
  const mergeTsconfig = (configPath, seen = new Set()) => {
    if (seen.has(configPath) || seen.size > 5) return {};
    const cfg = rawTsconfigs.get(configPath);
    if (!cfg) return {};
    const next = new Set(seen).add(configPath);
    let inherited = {};
    if (typeof cfg.extends === 'string' && cfg.extends.startsWith('.')) {
      const dir = path.dirname(configPath);
      const rawTarget = path.normalize(path.join(dir, cfg.extends));
      if (!rawTarget.startsWith('../') && !path.isAbsolute(rawTarget)) {
        const candidate = rawTsconfigs.has(rawTarget) ? rawTarget : rawTsconfigs.has(rawTarget + '.json') ? rawTarget + '.json' : null;
        if (candidate) inherited = mergeTsconfig(candidate, next);
      }
    }
    const opts = cfg.compilerOptions && typeof cfg.compilerOptions === 'object' ? cfg.compilerOptions : {};
    return {
      ...inherited,
      ...opts,
      ...(inherited.paths || opts.paths ? { paths: { ...(inherited.paths || {}), ...(opts.paths || {}) } } : {})
    };
  };
  for (const configPath of rawTsconfigs.keys()) {
    const merged = mergeTsconfig(configPath);
    if (merged.baseUrl || merged.paths) {
      context.aliases.set(path.dirname(configPath), merged);
    }
  }
  for (const unit of viteEntries) {
    const found = extractViteAliases(unit);
    if (found.length) {
      const dir = path.dirname(unit.path);
      const cur = context.aliases.get(dir) || {};
      context.aliases.set(dir, { ...cur, viteAliases: [...(cur.viteAliases || []), ...found] });
    }
  }
  context.packageFor = (filename) => {
    let current = path.dirname(filename);
    for (;;) {
      if (context.packages.has(current) || current === '.') return current;
      current = path.dirname(current);
    }
  };
  context.packageNames = new Map();
  const workspaces = context.packages.get('.')?.json.workspaces;
  const patterns = Array.isArray(workspaces) ? workspaces : workspaces?.packages;
  context.workspaceMembers = new Set();
  for (const [folder, { json }] of context.packages) {
    if (typeof json.name !== 'string') continue;
    const members = folder.split('/');
    const workspace = Array.isArray(patterns) && patterns.slice(0, 100).some((entry) => {
      if (typeof entry !== 'string') return false;
      const parts = entry.replace(/^\.\//, '').replace(/\/$/, '').split('/');
      return parts.length === members.length && parts.every((part, index) => part === '*' || part === members[index]);
    });
    if (workspace) context.workspaceMembers.add(folder);
    context.packageNames.set(json.name, context.packageNames.has(json.name) ? null : folder);
  }
  return context;
}

function fileAt(context, relative) {
  const normalized = path.normalize(relative);
  if (normalized.startsWith('../') || path.isAbsolute(normalized)) return null;
  const bare = normalized.replace(/\.[cm]?js$/, '');
  const ext = ['', '.ts', '.tsx', '.js', '.jsx', '.mts', '.cts', '.mjs', '.cjs'];
  const options = [normalized, ...ext.map((extension) => bare + extension),
    ...ext.slice(1).map((extension) => path.join(normalized, 'index' + extension))];
  return options.map((candidate) => context.units.get(candidate)).find((unit) => unit?.status === 'parsed') || null;
}

function resolveModule(context, unit, source) {
  if (typeof source !== 'string') return null;
  if (source.startsWith('.')) return fileAt(context, path.join(path.dirname(unit.path), source));
  let folder = path.dirname(unit.path);
  for (;;) {
    const options = context.aliases.get(folder);
    if (options) {
      const base = typeof options.baseUrl === 'string' ? path.join(folder, options.baseUrl) : folder;
      for (const [alias, targets] of Object.entries(options.paths || {})) {
        const prefix = alias.endsWith('*') ? alias.slice(0, -1) : alias;
        if (alias.endsWith('*') ? !source.startsWith(prefix) : alias !== source) continue;
        if (!Array.isArray(targets)) continue;
        for (const target of targets.slice(0, 5)) {
          if (typeof target !== 'string') continue;
          const found = fileAt(context, path.join(base, target.replace('*', source.slice(prefix.length))));
          if (found) return found;
        }
      }
      if (Array.isArray(options.viteAliases)) {
        for (const entry of options.viteAliases) {
          if (source === entry.find || source.startsWith(entry.find + '/')) {
            const rest = source.slice(entry.find.length).replace(/^\/+/, '');
            const found = fileAt(context, rest ? path.join(entry.target, rest) : entry.target);
            if (found) return found;
          }
        }
      }
      if (options.baseUrl) {
        const found = fileAt(context, path.join(base, source));
        if (found) return found;
      }
    }
    if (folder === '.') break;
    folder = path.dirname(folder);
  }
  const found = context.packageNames.get(source);
  if (found == null) return null;
  const requester = context.packages.get(context.packageFor(unit.path))?.json;
  const declared = ['dependencies', 'devDependencies', 'peerDependencies'].some((field) => Object.hasOwn(requester?.[field] || {}, source));
  if (!context.workspaceMembers.has(found) && !declared && found !== context.packageFor(unit.path)) return null;
  const json = context.packages.get(found).json;
  const explicit = [json.module, json.main, json.exports].find((entry) => typeof entry === 'string');
  return fileAt(context, path.join(found, explicit || 'index'));
}

function resolveExport(context, unit, symbol, seen = new Set()) {
  const visit = localKey(unit, symbol);
  if (seen.has(visit) || seen.size > 12) return null;
  const next = new Set(seen).add(visit);
  const entry = unit.exports.get(symbol);
  if (entry?.local) return reference(context, unit, entry.local.split('.'), next);
  if (entry?.source) {
    const target = resolveModule(context, unit, entry.source);
    return target ? resolveExport(context, target, entry.imported, next) : entry.source + '#' + entry.imported;
  }
  const matches = new Set();
  for (const source of unit.reexports) {
    const target = resolveModule(context, unit, source);
    const result = target && resolveExport(context, target, symbol, next);
    if (result) matches.add(result);
  }
  return matches.size === 1 ? matches.values().next().value : null;
}

function reference(context, unit, parts, seen = new Set()) {
  if (!parts.length) return null;
  const [head, ...tail] = parts;
  const entry = unit.imports.get(head);
  if (!entry) return localKey(unit, parts.join('.'));
  const target = resolveModule(context, unit, entry.source);
  const namespace = entry.imported === '*';
  if (!target) return entry.source + '#' + (namespace ? tail : [entry.imported, ...tail]).join('.');
  if (entry.imported === 'default' && tail.length && target.exports.has('default.' + tail[0])) {
    const member = resolveExport(context, target, 'default.' + tail[0], seen);
    if (member) return [member, ...tail.slice(1)].join('.');
  }
  const base = resolveExport(context, target, namespace ? tail[0] : entry.imported, seen);
  if (base) return [base, ...(namespace ? tail.slice(1) : tail)].join('.');
  if ((namespace || entry.imported === 'default') && tail.length) {
    const direct = resolveExport(context, target, tail[0], seen);
    if (direct) return [direct, ...tail.slice(1)].join('.');
  }
  return null;
}

function textOf(context, unit, inNode, depth = 0) {
  const node = unwrap(inNode);
  if (!node || depth > 8) return null;
  if (node.type==='LogicalExpression' && ['||','??'].includes(node.operator) &&
      (partsOf(node.left).slice(0,2).join('.')==='process.env' ||
        node.left.object?.type==='MemberExpression' && node.left.object.object?.type==='MetaProperty' &&
        node.left.object.object.meta.name==='import' && node.left.object.object.property.name==='meta' && nameOf(node.left.object.property)==='env'))
    return textOf(context,unit,node.right,depth+1);
  if (isCall(node)&&nameOf(node.callee.property)==='replace'&&node.arguments[0]?.type==='RegExpLiteral'&&
      node.arguments[0].pattern===String.fromCharCode(92)+'/+$'&&node.arguments[1]?.type==='StringLiteral'&&node.arguments[1].value===''){
    const value=textOf(context,unit,node.callee.object,depth+1);
    return value===null?null:value.replace(/\/+$/,'');
  }
  if (node.type === 'StringLiteral') return node.value;
  if (node.type === 'TemplateLiteral') {
    const segments = node.quasis.map((segment) => segment.value.cooked || '');
    const values = node.expressions.map((entry) => textOf(context, unit, entry, depth + 1));
    if (!segments[0] && values[0] === null) return null;
    return segments.reduce((text, item, index) => text + (index ? values[index - 1] ?? ':dynamic' : '') + item, '');
  }
  if (node.type === 'BinaryExpression' && node.operator === '+') {
    const left = textOf(context, unit, node.left, depth + 1);
    const right = textOf(context, unit, node.right, depth + 1);
    if(left!==null&&right!==null)return left+right;
    if(left?.endsWith('?')&&partsOf(node.right).length)return left;
    if(left?.endsWith('/')&&partsOf(node.right).length)return left+':dynamic';
    return null;
  }
  if (node.type === 'Identifier') {
    if(unit.localReferences.has(node))return textOf(context,unit,unit.lexicalValues.get(node),depth+1);
    const imported = unit.imports.get(node.name);
    if (imported) {
      const target = resolveModule(context, unit, imported.source);
      return target && textOf(context, target, target.values.get(target.exports.get(imported.imported)?.local), depth + 1);
    }
    return textOf(context, unit, unit.values.get(node.name), depth + 1);
  }
  if(isCall(node)){
    if(unit.localReferences.has(rootIdentifier(node.callee)))return null;
    const target=objectMemberFor(context,unit,partsOf(node.callee));
    const body=target?.value?.type==='ArrowFunctionExpression'&&target.value.body.type==='TemplateLiteral'?target.value.body:null;
    if(body&&target.value.params.every(p=>p.type==='Identifier'))return textOf(context,target.unit,body,depth+1);
  }
  const members = partsOf(node);
  if (members.length > 1) {
    if(unit.localReferences.has(rootIdentifier(node)))return null;
    const found=objectMemberFor(context,unit,members);
    return found?textOf(context,found.unit,found.value,depth+1):null;
  }
  return null;
}

function rootIdentifier(node){
  while(node?.type==='MemberExpression'||node?.type==='OptionalMemberExpression')node=node.object;
  return node;
}
function objectMemberFor(context,unit,members){
  if(members.length<2||members.length>8)return null;
  const resolved=reference(context,unit,[members[0]]);
  const [file,symbol]=resolved?.split('#')||[];
  const declared=context.units.get(file);
  if(!declared)return null;
  let value=declared.values.get(symbol);
  for(const key of members.slice(1))value=property(value,key);
  return value?{unit:declared,value}:null;
}
function withClassValues(context,unit,klass,node) {
  if (!klass || !node) return node;
  if (node.type==='TemplateLiteral') return {...node,expressions:node.expressions.map(x=>withClassValues(context,unit,klass,x))};
  if (node.type==='BinaryExpression') return {...node,left:withClassValues(context,unit,klass,node.left),right:withClassValues(context,unit,klass,node.right)};
  const [head,member,...rest]=partsOf(node);
  if(head!=='this'||!member||rest.length)return node;
  const value=unit.definitions.get(klass)?.body?.body.find(x=>x.type==='ClassProperty'&&nameOf(x.key)===member)?.value;
  const initializer=value?.object;
  if(isCall(initializer)&&reference(context,unit,partsOf(initializer.callee))==='@angular/core#inject'){
    const key=reference(context,unit,partsOf(initializer.arguments[0]));
    const [file,symbol]=key?.split('#')||[];
    const declared=context.units.get(file);
    const field=declared?.definitions.get(symbol)?.body?.body.find(x=>x.type==='ClassProperty'&&nameOf(x.key)===nameOf(value.property));
    const resolved=field&&textOf(context,declared,field.value);
    return typeof resolved==='string'?{type:'StringLiteral',value:resolved}:node;
  }
  return value||node;
}
module.exports = { withClassValues, createContext, resolveModule, resolveExport, reference, textOf, property, partsOf, isCall, nameOf, localKey, viteConfigObject };
