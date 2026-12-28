
const traverse = require('@babel/traverse').default;
const { partsOf, nameOf, resolveModule, reference } = require('../ProjectIntelligence/context');
const { tokenKind, assignedSecret, protectLabel } = require('./privacy');

const INCREMENTS = new Set(['IfStatement', 'ConditionalExpression', 'ForStatement', 'ForInStatement',
  'ForOfStatement', 'WhileStatement', 'DoWhileStatement', 'CatchClause', 'LogicalExpression', 'AssignmentPattern']);
const CONTROL = new Set(['IfStatement', 'ForStatement', 'ForInStatement', 'ForOfStatement', 'WhileStatement', 'DoWhileStatement',
  'SwitchStatement', 'TryStatement', 'CatchClause']);
const ASSERTION = /^(?:toBe|toEqual|toStrictEqual|toMatch|toContain|toHave|toThrow|toBeDefined|toBeTruthy|toBeFalsy|resolves|rejects)/;
const RUNNERS = new Set(['jest', '@jest/globals', 'vitest', 'mocha', 'node:test', '@angular/core/testing']);
const DATABASE_METHODS = new Set(['find', 'findOne', 'findById', 'updateOne', 'updateMany', 'findOneAndUpdate', 'deleteOne', 'deleteMany']);
const FOUND_KINDS = Object.freeze(['import', 'flow', 'module', 'function', 'async_handler', 'middleware', 'operation',
  'empty_catch', 'error_response', 'validation', 'secret', 'authentication', 'authorization', 'input_operation',
  'sensitive_api', 'test', 'assertion', 'test_import', 'documentation', 'configuration']);

function loc(unit, node) {
  return { path: unit.path, startLine: node?.loc?.start.line || 1, endLine: node?.loc?.end.line || node?.loc?.start.line || 1 };
}

function makeFact(unit, node, kind, data = {}) {
  return { kind, location: loc(unit, node), ...data };
}

function functionLabel(scope) {
  const { node, parentPath } = scope;
  return protectLabel(nameOf(node.id) || nameOf(node.key) || nameOf(parentPath.node.id) ||
    nameOf(parentPath.node.key) || ('Anonymous at line ' + node.loc.start.line));
}

function expressionRoot(node) {
  let current = node;
  while (['CallExpression', 'OptionalCallExpression', 'MemberExpression', 'OptionalMemberExpression'].includes(current?.type)) {
    current = current.object || current.callee;
  }
  return current;
}

function recognized(context, unit, node, scope) {
  const parts = partsOf(node);
  const head = parts[0];
  const binding = head && scope.getBinding(head);
  return binding && !binding.scope.path.isProgram() ? '' : reference(context, unit, parts) || '';
}

function directInput(scope, node, route, depth = 0) {
  if (!node || !route || depth > 6) return false;
  if (node.type === 'Identifier') {
    const binding = scope.getBinding(node.name);
    return Boolean(binding?.constant && binding.path.isVariableDeclarator() &&
      directInput(binding.path.scope, binding.path.node.init, route, depth + 1));
  }
  const names = partsOf(node);
  if (names.length !== 2 || names[0] !== route.node.params[0]?.name || !['body', 'query', 'params'].includes(names[1])) return false;
  return scope.getBinding(names[0])?.identifier === route.node.params[0];
}

function explicitRecovery(body, caught, fn, scope) {
  if (!fn?.routeId || !body) return false;
  const next = fn.node.params[2];
  const response = fn.node.params[1];
  const asyncForwarded = fn.forwarding?.has('recognized_async_wrapper') || fn.major === 5;
  return body.some((statement) => {
    if (asyncForwarded && statement.type === 'ThrowStatement') return true;
    const call = statement.type === 'ReturnStatement' ? statement.argument : statement.expression;
    if (call?.type !== 'CallExpression') return false;
    const [head, method] = partsOf(call.callee);
    const binding = head && scope.getBinding(head)?.identifier;
    const argument = call.arguments[0];
    const statusCall = call.callee.object;
    const [statusOwner, statusMethod] = partsOf(statusCall?.callee);
    const sent = (binding === response && method === 'sendStatus' && argument?.value) ||
      (['json', 'send', 'end'].includes(nameOf(call.callee.property)) && statusMethod === 'status' &&
        scope.getBinding(statusOwner)?.identifier === response && statusCall?.arguments[0]?.value);
    return (next && binding === next && !method && caught?.type === 'Identifier' &&
        argument?.type === 'Identifier' && argument.name === caught.name && scope.getBinding(caught.name)?.identifier === caught) ||
      (statement.type === 'ReturnStatement' && response && Number.isInteger(sent) && sent >= 400 && sent <= 599);
  });
}

function localPropagation(site, fn) {
  let signal = null;
  for (let parent = site.parentPath; parent && parent.node !== fn?.node; parent = parent.parentPath) {
    if (parent.isTryStatement()) {
      const current = site.find((entry) => entry.parentPath === parent);
      const catcher = parent.get('handler');
      if (current?.key === 'block' && catcher.node?.body.body.length) {
        if (consumesPromise(site, fn) && explicitRecovery(catcher.node.body.body, catcher.node.param, fn, catcher.scope)) {
          return 'scoped_error_response_or_forwarding';
        }
        signal = 'local_catch_present';
      }
    }
    if (parent.isCallExpression() && parent.node.callee.object === site.node &&
        nameOf(parent.node.callee.property) === 'catch' && parent.node.arguments.length) {
      signal ||= 'promise_catch_present';
    }
  }
  return signal;
}

function consumesPromise(site, fn) {
  let current = site;
  for (let depth = 0; depth < 12; depth++) {
    const parent = current.parentPath;
    if (!parent) return false;
    if (parent.isAwaitExpression() || parent.isReturnStatement() || fn?.node.body === current.node) return true;
    if (parent.isMemberExpression() && parent.node.object === current.node && parent.parentPath?.isCallExpression() &&
        parent.parentPath.node.callee === parent.node) {
      if (nameOf(parent.node.property) === 'then') return false;
      current = parent.parentPath;
      continue;
    }
    return false;
  }
  return false;
}

function flattenIntelligence(result) {
  const entities = new Map(result.entities.map((entity) => [entity.id, entity]));
  const endpoints = new Map();
  for (const link of result.relationships) {
    if (link.type !== 'handled_by') continue;
    const handler = entities.get(link.to);
    if (handler) {
      const key = handler.location.path + ':' + handler.location.startLine + ':' + handler.location.endLine;
      const wrapped = entities.get(link.from)?.facts.asyncWrapper === true;
      endpoints.set(key, { id: handler.id, wrapped: wrapped && (endpoints.get(key)?.wrapped ?? true) });
    }
  }
  const byLocation = new Map();
  for (const entity of result.entities) {
    if (!['http_request', 'mongo_operation', 'http_response', 'express_request_input', 'express_middleware'].includes(entity.kind)) continue;
    const key = entity.location.path + ':' + entity.location.startLine + ':' + entity.kind;
    if (!byLocation.has(key)) byLocation.set(key, []);
    byLocation.get(key).push(entity);
  }
  return { endpoints, byLocation };
}

function isRunner(unit, key, scope, node) {
  const root = expressionRoot(node);
  if (!root || root.type !== 'Identifier') return false;
  if ([...RUNNERS].some((name) => key.startsWith(name + '#'))) return true;
  return unit.testFramework && !scope.getBinding(root.name);
}

function indexFacts(context, intelligence, budgets) {
  const collected = { functions: [], events: [], modules: [], visits: 0, truncated: false };
  const indexed = flattenIntelligence(intelligence);
  const add = (fact) => {
    if (collected.events.length < budgets.events) collected.events.push(fact);
    else collected.truncated = true;
  };
  for (const unit of context.units.values()) {
    if (unit.category === 'documentation') {
      const lines = unit.text.split(/\r\n|\n|\r/);
      for (const [i, text] of lines.slice(0, 500).entries()) {
        const found = /\b(?:npm|pnpm|yarn|bun)\s+(?:(?:run)\s+)?(ci|install|dev|start|build|test)\b/i.exec(text);
        if (found) add(makeFact(unit, { loc: { start: { line: i + 1 }, end: { line: i + 1 } } }, 'documentation', { action: found[1] }));
      }
    }
    if (unit.category === 'configuration_example') {
      add(makeFact(unit, null, 'configuration', { type: 'example', count: unit.text.split(/\r?\n/).filter(Boolean).length }));
    }
    if (unit.status !== 'parsed') continue;
    if (collected.visits >= budgets.nodes) { collected.truncated = true; break; }
    const owner = context.packages.get(context.packageFor(unit.path))?.json || {};
    if (unit.category === 'test') {
      unit.testFramework = [...unit.dependencies].some((name) => RUNNERS.has(name)) ||
        ['jest', 'vitest', 'mocha', 'jasmine-core', '@angular/core'].some((name) =>
          Object.hasOwn(owner.devDependencies || {}, name) || Object.hasOwn(owner.dependencies || {}, name));
    }
    const version = String(owner.dependencies?.express || owner.devDependencies?.express || '').match(/^\s*[~^=]?\s*([45])(?:[.\s]|$)/)?.[1];
    const functions = new Map();
    const runtimeImports = [];
    let unresolvedImports = 0;
    let typeImports = 0;
    let unitCalls = 0;
    const sourceFact = (site, specificKind) => {
      const list = indexed.byLocation.get(unit.path + ':' + site.node.loc?.start.line + ':' + specificKind);
      return list?.length === 1 ? list[0] : null;
    };
    function recordImport(node, source, typeOnly) {
      if (typeOnly) { typeImports++; return; }
      const target = resolveModule(context, unit, source);
      if (target) {
        const kind = unit.category === 'test' ? 'test_import' : 'import';
        const fact = makeFact(unit, node, kind, { target: target.path });
        if (kind === 'test_import') {
          if (target.category === 'application') add(fact);
        } else if (target.category === 'application') runtimeImports.push(fact);
      } else if (source.startsWith('.')) unresolvedImports++;
    }
    const enabledCallbacks = new WeakSet();
    const disabledCallbacks = new WeakSet();
    traverse(unit.ast, {
      noScope: false,
      enter(site) {
        if (collected.visits++ >= budgets.nodes) {
          collected.truncated = true;
          site.stop();
          return;
        }
        const { node } = site;
        const type = node.type;
        const functionPath = site.getFunctionParent();
        const fn = functionPath && functions.get(functionPath.node);
        if (site.isFunction() && unit.category === 'application') {
          if (collected.functions.length >= budgets.functions) { collected.truncated = true; return; }
          const registered = indexed.endpoints.get(unit.path + ':' + node.loc.start.line + ':' + node.loc.end.line);
          const routeId = registered?.id;
          const name = functionLabel(site);
          const fact = makeFact(unit, node, 'function', {
            node, key: unit.path + ':' + node.loc.start.line + ':' + node.loc.start.column,
            label: name, parent: fn?.key || null, complexity: 1, nesting: 0, peak: null, routeId,
            major: version ? Number(version) : null, asyncOperations: 0,
            forwarding: new Set(registered?.wrapped ? ['recognized_async_wrapper'] : []),
            errorInput: node.params.length === 4 && node.params[0]?.type === 'Identifier'
          });
          functions.set(node, fact);
          collected.functions.push(fact);
        }
        if (fn && fn.node === functionPath.node) {
          if (INCREMENTS.has(type) || (type === 'SwitchCase' && node.test) ||
            (type === 'AssignmentExpression' && ['||=', '&&=', '??='].includes(node.operator)) ||
            (['OptionalMemberExpression', 'OptionalCallExpression'].includes(type) && node.optional)) fn.complexity++;
          if (CONTROL.has(type)) {
            let depth = 1;
            for (let at = site.parentPath; at && at.node !== fn.node; at = at.parentPath) {
              if (CONTROL.has(at.node.type) && !(at.isTryStatement() && site.isCatchClause() && site.parentPath === at)) depth++;
            }
            if (depth > fn.nesting) { fn.nesting = depth; fn.peak = node; }
          }
          if (site.isAwaitExpression()) fn.asyncOperations++;
        }
        if ((site.isImportDeclaration() || site.isExportNamedDeclaration() || site.isExportAllDeclaration()) && node.source) {
          const pure = node.importKind === 'type' || node.exportKind === 'type' ||
            (node.specifiers?.length && node.specifiers.every((spec) => spec.importKind === 'type' || spec.exportKind === 'type'));
          recordImport(node, node.source.value, pure);
        }
        if (unit.category === 'application' && site.isStringLiteral()) {
          const parent = site.parentPath.node;
          const key = parent.value === node ? nameOf(parent.key) : parent.init === node ? nameOf(parent.id) : null;
          const category = tokenKind(node.value) || assignedSecret(key, node.value);
          if (category) add(makeFact(unit, node, 'secret', { category }));
        }
        if (site.isCatchClause() && fn && node.body.body.length === 0) add(makeFact(unit, node, 'empty_catch'));
        if (site.isMemberExpression() && partsOf(node)[0] === 'process' && partsOf(node)[1] === 'env' && partsOf(node).length === 3) {
          add(makeFact(unit, node, 'configuration', { type: 'reference' }));
        }
        if (fn?.routeId && site.isBinaryExpression() && ['===', '!=='].includes(node.operator) &&
            [node.left, node.right].some((value) => {
              const [request, user, role] = partsOf(value);
              return request === fn.node.params[0]?.name && user === 'user' && role === 'role' &&
                site.scope.getBinding(request)?.identifier === fn.node.params[0];
            })) {
          add(makeFact(unit, node, 'authorization', { pattern: 'request_role_predicate', intelligenceId: fn.routeId }));
        }
        if (!site.isCallExpression() && !site.isOptionalCallExpression()) return;
        unitCalls++;
        const names = partsOf(node.callee);
        const member = names.at(-1) || nameOf(node.callee.property);
        const qualified = recognized(context, unit, node.callee, site.scope);
        if (names.join('.') === 'require' && !site.scope.getBinding('require') && node.arguments[0]?.type === 'StringLiteral') {
          recordImport(node, node.arguments[0].value, false);
        }
        if (fn?.routeId && (member === 'status' || member === 'sendStatus') && /^res(?:ponse)?$/.test(names[0]) &&
            Number.isInteger(node.arguments[0]?.value) && node.arguments[0].value >= 400 && node.arguments[0].value <= 599) {
          add(makeFact(unit, node, 'error_response', { status: node.arguments[0].value, intelligenceId: fn.routeId }));
        }
        if (fn?.routeId && /^(?:zod|joi|express-validator)#/.test(qualified)) {
          add(makeFact(unit, node, 'validation', { pattern: 'recognized_validator_call', intelligenceId: fn.routeId }));
        }
        if (fn?.routeId && ['parse', 'safeParse', 'validate'].includes(member)) {
          const object = site.scope.getBinding(names[0])?.path.node.init;
          if (object?.type === 'CallExpression' && /^(?:zod|joi)#/.test(recognized(context, unit, object.callee, site.scope))) {
            add(makeFact(unit, node, 'validation', { pattern: 'recognized_schema_check', intelligenceId: fn.routeId }));
          }
        }
        if (/^(?:jsonwebtoken)#.*\bverify$|^(?:bcryptjs?|argon2)#.*\b(?:compare|hash|verify)$|^express-session#/.test(qualified)) {
          add(makeFact(unit, node, 'authentication', { pattern: qualified.includes('jsonwebtoken') ? 'jwt_signature_verification' : 'password_or_session_control' }));
        }
        const database = DATABASE_METHODS.has(member) || ['create', 'insertOne', 'insertMany', 'replaceOne', 'countDocuments', 'save', 'findByIdAndUpdate', 'findByIdAndDelete', 'findOneAndDelete', 'aggregate', 'bulkWrite'].includes(member)
          ? sourceFact(site, 'mongo_operation') : null;
        const network = !database && ((['fetch', 'window.fetch'].includes(names.join('.')) || ['get', 'post', 'put', 'patch', 'delete'].includes(member))
          ? sourceFact(site, 'http_request') : null);
        if (database || network) {
          const operation = database || network;
          const handling = fn && localPropagation(site, fn);
          const adopted = fn && consumesPromise(site, fn) && (fn.node.async || site.parentPath.isReturnStatement() || fn.node.body === node);
          if (fn && adopted) fn.asyncOperations++;
          add(makeFact(unit, node, 'operation', {
            category: database ? 'database' : 'network', handling: handling ||
              (fn?.routeId && adopted && fn.forwarding.has('recognized_async_wrapper') ? 'recognized_async_wrapper' :
                fn?.routeId && fn.major === 5 && adopted ? 'express_5_propagation' : null),
            intelligenceId: operation.id, routeId: fn?.routeId || null
          }));
          const filter = node.arguments[0];
          if (database && fn?.routeId && filter?.type === 'ObjectExpression' &&
            filter.properties.some((property) => /^(?:owner|ownerId|user|userId|createdBy)$/.test(String(nameOf(property.key))) &&
              /^req(?:uest)?\.user\./.test(partsOf(property.value).join('.')))) {
            add(makeFact(unit, filter, 'authorization', { pattern: 'request_identity_filter', intelligenceId: database.id }));
          }
          if (database && DATABASE_METHODS.has(member) && directInput(site.scope, filter, fn?.routeId ? fn : null)) {
            add(makeFact(unit, node, 'input_operation', { intelligenceId: database.id }));
          }
        }
        const potentialApi = (names.join('.') === 'eval' && !site.scope.getBinding('eval')) || /^(?:node:)?child_process#.*\bexec(?:Sync)?$/.test(qualified) ||
          /^bypassSecurityTrust(?:Html|Script|Url|ResourceUrl)$/.test(member);
        if (potentialApi && unit.category === 'application') {
          add(makeFact(unit, node, 'sensitive_api', { directInput: directInput(site.scope, node.arguments[0], fn?.routeId ? fn : null) }));
        }
        if (unit.category !== 'test') return;
        const prefix = expressionRoot(node.callee)?.name;
        const mode = names.at(-1);
        const mocking = /^(?:@jest\/globals)#jest\.|^vitest#vi\./.test(qualified) ||
          (['jest', 'vi'].includes(prefix) && !site.scope.getBinding(prefix) && unit.testFramework);
        if (mocking && ['mock', 'doMock', 'spyOn'].includes(member)) add(makeFact(unit, node, 'test', { type: 'mock' }));
        if (isRunner(unit, qualified, site.scope, node.callee) &&
            (['test', 'it', 'describe', 'beforeEach', 'afterEach', 'beforeAll', 'afterAll'].includes(prefix) ||
             /^(?:node:test|@jest\/globals|vitest|mocha)#(?:default|test|it|describe)/.test(qualified))) {
          const inheritedSkip = Boolean(site.findParent((parent) => disabledCallbacks.has(parent.node)));
          const suite = prefix === 'describe' || qualified.endsWith('#describe');
          const callback = node.arguments.find((argument) => ['FunctionExpression', 'ArrowFunctionExpression'].includes(argument?.type));
          const kind = suite ? 'suite' : /^(before|after)/.test(prefix || '') ? 'setup' :
            mode === 'todo' ? 'todo' : mode === 'skip' || inheritedSkip ? 'skip' : 'case';
          if (callback && (mode === 'skip' || inheritedSkip)) disabledCallbacks.add(callback);
          if (callback && kind === 'case') enabledCallbacks.add(callback);
          add(makeFact(unit, node, 'test', { type: kind }));
        }
        const assertion = (prefix === 'expect' && !site.scope.getBinding(prefix) && unit.testFramework) ||
          /^(?:@jest\/globals|vitest)#expect/.test(recognized(context, unit, expressionRoot(node.callee), site.scope));
        const importedAssert = /^(?:node:)?assert(?:\/strict)?#/.test(qualified);
        if ((assertion && ASSERTION.test(member || '') && !['resolves', 'rejects'].includes(member)) || importedAssert) {
          add(makeFact(unit, node, 'assertion', { inEnabledBody: Boolean(functionPath && enabledCallbacks.has(functionPath.node)) }));
        }
      },
      JSXAttribute(site) {
        if (unit.category === 'application' && nameOf(site.node.name) === 'dangerouslySetInnerHTML') {
          add(makeFact(unit, site.node, 'sensitive_api', { directInput: false }));
        }
      }
    });
    if (unit.category === 'application') {
      for (const comment of unit.ast.comments || []) {
        const category = tokenKind(comment.value);
        if (category) add(makeFact(unit, comment, 'secret', { category }));
      }
      const packageRoot = context.packageFor(unit.path);
      const roles = new Set(intelligence.entities.filter((item) => item.location.path === unit.path).map((item) => item.kind.split('_')[0])
        .filter((role) => ['ui', 'express', 'mongo', 'mongoose'].includes(role)));
      collected.modules.push({ path: unit.path, packageRoot, roles: [...roles], imports: runtimeImports, typeImports, unresolvedImports, unitCalls, unit });
      const packageEntry = context.packages.get(packageRoot);
      if (packageEntry && !collected.events.some((event) => event.kind === 'configuration' && event.location.path === packageEntry.unit.path)) {
        const scripts = ['start', 'dev', 'build'].filter((name) => typeof packageEntry.json.scripts?.[name] === 'string');
        if (scripts.length) add(makeFact(packageEntry.unit, null, 'configuration', { type: 'scripts', count: scripts.length }));
      }
    }
  }
  for (const fn of collected.functions) {
    if (fn.routeId && fn.asyncOperations) add({ ...fn, kind: 'async_handler', intelligenceId: fn.routeId });
    if (fn.errorInput && (indexed.byLocation.get(fn.location.path + ':' + fn.location.startLine + ':express_middleware') || []).length) {
      add({ ...fn, kind: 'middleware' });
    }
  }
  return collected;
}

module.exports = { indexFacts, makeFact, FOUND_KINDS, INCREMENTS, CONTROL };
