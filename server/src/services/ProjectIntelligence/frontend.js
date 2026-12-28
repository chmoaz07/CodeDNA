
const path = require('node:path').posix;
const { withClassValues, nameOf, partsOf, property, reference, resolveModule, resolveExport, textOf, localKey, isCall } = require('./context');

const HTTP = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options']);

function urlPart(input) {
  if (!input || input.length > 320) return null;
  const text = input.trim();
  if (/^[a-z][a-z\d+.-]*:/i.test(text) && !/^https?:\/\//i.test(text)) return null;
  if (text.startsWith('//')) return null;
  const absolute = /^https?:\/\//i.test(text);
  let value = text.split(/[?#]/)[0];
  let origin = 'relative';
  let port;
  if (absolute) {
    try {
      const url = new URL(value);
      if (url.username || url.password) return null;
      origin = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ? 'local' : 'external';
      if (origin === 'local') port = Number(url.port || (url.protocol === 'https:' ? 443 : 80));
      value = url.pathname;
    } catch { return null; }
  }
  if (!/^[\w\/.:%~-]*$/.test(value) || value.split('/').some((part) => part.length > 80)) return null;
  return { path: '/' + value.replace(/^\/+|\/+$/g, ''), origin, ...(port ? { port } : {}) };
}

function libraryMember(context, unit, node, library) {
  return reference(context, unit, partsOf(node))?.startsWith(library + '#');
}

function externalTarget(context, unit, node) {
  const args = partsOf(node);
  const resolved = reference(context, unit, args);
  return resolved?.includes('#') && context.units.has(resolved.split('#')[0]) ? resolved : null;
}

const serviceCache = new WeakMap();
function angularServices(context, unit, klass) {
  if (!serviceCache.has(unit)) serviceCache.set(unit, new Map());
  const cache = serviceCache.get(unit);
  if (cache.has(klass)) return cache.get(klass);
  const targets = new Map();
  const node = unit.definitions.get(klass);
  for (const statement of node?.body?.body || []) {
    if (statement.kind === 'constructor') {
      for (const param of statement.params || []) {
        const id = param.parameter || param;
        const type = id.typeAnnotation?.typeAnnotation?.typeName;
        if (id.name && type) targets.set(id.name, reference(context, unit, partsOf(type)));
      }
      for (const stmt of statement.body?.body || []) {
        if (stmt.type !== 'ExpressionStatement' || stmt.expression?.type !== 'AssignmentExpression') continue;
        const lhs = partsOf(stmt.expression.left);
        if (lhs.length !== 2 || lhs[0] !== 'this') continue;
        const rhs = stmt.expression.right;
        if (isCall(rhs) && rhs.type === 'NewExpression') {
          const target = reference(context, unit, partsOf(rhs.callee));
          if (target) targets.set(lhs[1], target);
        }
      }
    }
    const value = statement.value;
    if (isCall(value) && reference(context, unit, partsOf(value.callee)) === '@angular/core#inject') {
      targets.set(nameOf(statement.key), reference(context, unit, partsOf(value.arguments[0])));
    } else if (statement.type === 'ClassProperty' && isCall(value) && value.type === 'NewExpression') {
      const target = reference(context, unit, partsOf(value.callee));
      if (target) targets.set(nameOf(statement.key), target);
    }
  }
  cache.set(klass, targets);
  return targets;
}

const joinRoute = (chunks) => '/' + chunks.flatMap((item) => item.split('/')).filter(Boolean).join('/');

function lazyTarget(context, unit, expression) {
  const body = expression?.body;
  if (!isCall(body) || partsOf(body.callee).at(-1) === 'catch' || nameOf(body.callee.property) !== 'then') return null;
  const importer = body.callee.object;
  const source = importer?.type === 'ImportExpression' ? importer.source : importer?.callee?.type === 'Import' ? importer.arguments[0] : null;
  const callback = body.arguments[0];
  const members = partsOf(callback?.body);
  const file = source?.type === 'StringLiteral' && resolveModule(context, unit, source.value);
  return file && members[0] === callback?.params[0]?.name && resolveExport(context, file, members[1]);
}

function frontendCallTarget(context, unit, call) {
  const [head, receiver, method] = partsOf(call.node.callee);
  if (head === 'this' && call.klass && receiver) {
    if (!method) return localKey(unit, call.klass + '.' + receiver);
    const key = angularServices(context, unit, call.klass).get(receiver);
    return key && key + '.' + method;
  }
  return externalTarget(context, unit, call.node.callee);
}

const QUERY_SUFFIX = /(?:^|\.)(?:search|query|queryString|filterQuery)$/i;
const BASE_URL_NAME = /(?:^|_)(?:url|origin|host|endpoint|api|server|backend)(?:_|$)|(?:Url|URL|Origin|Host|Endpoint|Api|Server|Backend)$/;

function unwrapTs(node) {
  let current = node;
  while (['TSAsExpression', 'TSNonNullExpression', 'TSSatisfiesExpression'].includes(current?.type)) current = current.expression;
  return current;
}

function isBaseUrlExpression(unit, rawNode) {
  const node = unwrapTs(rawNode);
  if (!node) return false;
  const parts = partsOf(node);
  if (parts.slice(0, 2).join('.') === 'process.env') return true;
  if (node.object?.type === 'MemberExpression' && node.object.object?.type === 'MetaProperty' &&
      node.object.object.meta.name === 'import' && node.object.object.property.name === 'meta' &&
      nameOf(node.object.property) === 'env') return true;
  const last = parts.at(-1);
  if (last && BASE_URL_NAME.test(last)) return true;
  if (parts.length === 1) {
    const imp = unit.imports.get(parts[0]);
    if (imp && (BASE_URL_NAME.test(imp.imported) || /(?:url|env|config|api|endpoint)/i.test(imp.source))) return true;
  }
  return false;
}

function flattenConcat(node) {
  if (node?.type === 'BinaryExpression' && node.operator === '+') {
    return [...flattenConcat(node.left), ...flattenConcat(node.right)];
  }
  return [node];
}

function configuredUrlSuffix(context, unit, rawNode) {
  const node = unwrapTs(rawNode);
  if (!node) return null;
  if (node.type === 'TemplateLiteral' && node.quasis[0]?.value.cooked === '' &&
      node.expressions.length && textOf(context, unit, node.expressions[0]) === null &&
      isBaseUrlExpression(unit, node.expressions[0])) {
    let acc = '';
    for (let i = 1; i < node.quasis.length; i++) {
      acc += node.quasis[i].value.cooked || '';
      if (i < node.expressions.length) {
        const expr = node.expressions[i];
        const val = textOf(context, unit, expr);
        if (val !== null) acc += val;
        else if (acc.endsWith('/')) acc += QUERY_SUFFIX.test(partsOf(expr).join('.')) ? '' : ':dynamic';
        else if (acc.endsWith('?')) break;
        else return null;
      }
    }
    return /^\/[^\s?#]*/.test(acc) ? acc : null;
  }
  if (node.type === 'BinaryExpression' && node.operator === '+') {
    const operands = flattenConcat(node);
    if (operands.length < 2 || textOf(context, unit, operands[0]) !== null ||
        !isBaseUrlExpression(unit, operands[0])) return null;
    let acc = '';
    for (let i = 1; i < operands.length; i++) {
      const part = operands[i];
      const val = textOf(context, unit, part);
      if (val !== null) {
        acc += val;
      } else if (acc.endsWith('?') && partsOf(part).length) {
        break;
      } else if (acc.endsWith('/') && partsOf(part).length) {
        acc += QUERY_SUFFIX.test(partsOf(part).join('.')) ? '' : ':dynamic';
      } else {
        return null;
      }
    }
    return /^\/[^\s?#]*/.test(acc) && acc.length > 1 ? acc : null;
  }
  return null;
}

function httpRequest(context, unit, call) {
  const node = call.node;
  const args = node.arguments;
  const parts = partsOf(node.callee);
  const method = parts.at(-1)?.toLowerCase();
  let verb;
  let urlNode;
  let base = null;
  let configuredBase = false;
  let dynamicPrefix = null;
  if (parts.join('.') === 'fetch' || parts.join('.') === 'window.fetch') {
    const option = property(args[1], 'method');
    verb = option ? textOf(context, unit, option)?.toUpperCase() : 'GET';
    urlNode = withClassValues(context, unit, call.klass, args[0]);
  } else if (HTTP.has(method)) {
    let recognized = !call.receiverIsLocal && libraryMember(context, unit, node.callee, 'axios');
    const receiverKey = reference(context, unit, parts.slice(0, -1));
    const ownerUnit = context.units.get(receiverKey?.split('#')[0]) || unit;
    const axios = call.receiver || ownerUnit.values.get(receiverKey?.split('#')[1]);
    if (isCall(axios) && libraryMember(context, ownerUnit, axios.callee, 'axios') &&
        partsOf(axios.callee).at(-1) === 'create') {
      recognized = true;
      const baseNode = property(axios.arguments[0], 'baseURL');
      base = baseNode ? textOf(context, ownerUnit, baseNode) : null;
      if (baseNode && base === null) {
        if (isBaseUrlExpression(ownerUnit, baseNode)) {
          configuredBase = true;
        } else {
          const baseSuffix = configuredUrlSuffix(context, ownerUnit, baseNode);
          if (baseSuffix) {
            configuredBase = true;
            dynamicPrefix = baseSuffix;
          } else {
            return { verb: method.toUpperCase(), target: null };
          }
        }
      }
    }
    if (parts[0] === 'this' && call.klass && angularServices(context, unit, call.klass).get(parts[1]) === '@angular/common/http#HttpClient') {
      recognized = true;
    }
    if (!recognized) return null;
    verb = method.toUpperCase();
    urlNode = withClassValues(context, unit, call.klass, args[0]);
  } else return null;
  if (!verb || !HTTP.has(verb.toLowerCase())) return { verb: null, target: null };
  let url = textOf(context, unit, urlNode);
  let configuredOrigin = configuredBase;
  if (url === null) {
    const suffix = configuredUrlSuffix(context, unit, urlNode);
    if (suffix) {
      url = suffix;
      configuredOrigin = true;
    }
  }
  if (dynamicPrefix && url && !/^https?:\/\//i.test(url)) {
    url = dynamicPrefix.replace(/\/$/, '') + '/' + url.replace(/^\/+/, '');
  }
  if (base && url && !/^https?:\/\//i.test(url)) url = base.replace(/\/$/, '') + '/' + url.replace(/^\/+/, '');
  const target = urlPart(url);
  if (target && configuredOrigin && target.origin === 'relative') target.configuredOrigin = true;
  return { verb, target };
}

function extractFrontend(context, builder) {
  const { add, edge } = builder;
  const front = {
    frameworks: new Map(), components: new Map(), events: [], requests: [], calls: new Map(),
    templatePaths: new Set()
  };
  const hooks=require('./rtkQuery').indexRtk(context);
  const mark = (framework, unit, evidence) => {
    const key = framework + ':' + context.packageFor(unit.path);
    if (!front.frameworks.has(key)) front.frameworks.set(key, { framework, package: context.packageFor(unit.path), ids: [] });
    front.frameworks.get(key).ids.push(evidence);
  };
  for (const unit of context.units.values()) {
    if (unit.status !== 'parsed' || unit.category === 'test') continue;
    const react = [...unit.dependencies].some((item) => ['react', 'react-dom', 'react-dom/client', 'react-router-dom'].includes(item)) || (unit.jsxOwners.size>0 && Object.hasOwn(context.packages.get(context.packageFor(unit.path))?.json.dependencies||{},'react'));
    const angular = [...unit.dependencies].some((item) => item.startsWith('@angular/'));
    for (const [symbol, node] of unit.definitions) {
      const decorator = node.decorators?.find((entry) => reference(context, unit, partsOf(entry.expression.callee)) === '@angular/core#Component');
      const reactFunction = react && /^[A-Z]\w*$/.test(symbol) &&
        (unit.jsxOwners.has(symbol) || unit.jsxOwners.has(symbol + '.render'));
      if (!decorator && !reactFunction) continue;
      const framework = decorator ? 'Angular' : 'React';
      const metadata = decorator?.expression.arguments[0];
      const id = add(unit, node, 'ui_component', symbol, { framework, standalone: property(metadata, 'standalone')?.value === true });
      const key = localKey(unit, symbol);
      front.components.set(key, { unit, node, symbol, id, framework });
      mark(framework, unit, id);
      if (!decorator) continue;
      const compKey = key;
      const resourceLoaders = new Map();
      for (const stmt of node.body?.body || []) {
        if (stmt.type === 'ClassMethod' && nameOf(stmt.key) === 'ngOnInit') {
          const target = localKey(unit, symbol + '.ngOnInit');
          if (!front.calls.has(compKey)) front.calls.set(compKey, []);
          front.calls.get(compKey).push({ target, unit, node: stmt });
        }
        if (stmt.type === 'ClassProperty' && isCall(stmt.value)) {
          const propName = nameOf(stmt.key);
          const calleeName = partsOf(stmt.value.callee).at(-1);
          if (propName && ['rxResource', 'resource', 'httpResource'].includes(calleeName)) {
            const loaderExpr = property(stmt.value.arguments?.[0], 'loader') || property(stmt.value.arguments?.[0], 'request') || stmt.value.arguments?.[0];
            let loaderName = [...unit.definitions].find(([, fn]) => fn === loaderExpr)?.[0];
            if (!loaderName) {
              loaderName = [...unit.definitions].find(([, fn]) =>
                (fn.start ?? -1) >= (stmt.value.start ?? 0) && (fn.end ?? Infinity) <= (stmt.value.end ?? Infinity))?.[0];
            }
            if (loaderName) {
              const target = localKey(unit, loaderName);
              resourceLoaders.set(propName, target);
              if (!front.calls.has(compKey)) front.calls.set(compKey, []);
              front.calls.get(compKey).push({ target, unit, node: stmt.value });
            }
          }
        }
      }
      const inline = property(metadata, 'template');
      const external = textOf(context, unit, property(metadata, 'templateUrl'));
      const templateFile = external && context.units.get(path.normalize(path.join(path.dirname(unit.path), external)));
      let html = typeof inline?.value === 'string' ? inline.value : null;
      if (inline?.type === 'TemplateLiteral' && !inline.expressions.length) html = inline.quasis[0].value.cooked;
      let source = unit;
      if (templateFile?.category === 'template_candidate') {
        front.templatePaths.add(templateFile.path);
        source = templateFile;
        html = templateFile.text;
      }
      if (html !== null) {
        const template = add(source, inline && source === unit ? inline : null, 'angular_template', symbol, { external: source !== unit });
        edge(id, template, 'uses_template');
        const inert = html.replace(/<!--[\s\S]*?-->|<script\b[\s\S]*?<\/script\s*>/gi, (match) => match.replace(/[^\r\n]/g, ' '));
        const starts = [0];
        for (const match of inert.matchAll(/\r\n|\r|\n/g)) starts.push(match.index + match[0].length);
        const lineAt = (offset) => {
          let low = 0;
          let high = starts.length;
          while (low + 1 < high) {
            const middle = Math.floor((low + high) / 2);
            if (starts[middle] <= offset) low = middle; else high = middle;
          }
          return low + 1 + (source === unit ? inline.loc.start.line - 1 : 0);
        };
        for (const binding of inert.matchAll(/<[\w-]+(?=\s|>)(?:[^>"']|"[^"]*"|'[^']*')*>/g)) {
          for (const event of binding[0].matchAll(/\(([A-Za-z][\w.-]*)\)\s*=\s*["']\s*([A-Za-z_$][\w$.]*)\s*\(/g)) {
            const line = lineAt(binding.index + event.index);
            const invoked = event[2];
            const parts = invoked.split('.');
            const mappedLoader = parts.length === 2 && ['reload', 'refresh'].includes(parts[1]) ? resourceLoaders.get(parts[0]) : null;
            const eventId = add(source, { loc: { start: { line }, end: { line } } }, 'ui_event', invoked, { event: event[1] });
            edge(template, eventId, 'contains_event');
            const handler = mappedLoader || localKey(unit, symbol + '.' + parts[0]);
            front.events.push({ id: eventId, handler, component: id, template });
          }
        }
      }
    }
    for (const call of unit.calls) {
      const keyword = reference(context, unit, partsOf(call.node.callee));
      if (react && ['react#useState', 'react#default.useState', 'react#useReducer', 'react#default.useReducer'].includes(keyword)) {
        add(unit, call.node, 'ui_state', partsOf(call.node.callee).at(-1));
      }
      if ((react && ['react-dom/client#createRoot', 'react-dom#render'].includes(keyword)) ||
          (angular && ['@angular/platform-browser#bootstrapApplication', '@angular/platform-browser-dynamic#platformBrowserDynamic'].includes(keyword))) {
        const framework = react && keyword.startsWith('react') ? 'React' : 'Angular';
        mark(framework, unit, add(unit, call.node, 'frontend_entry', framework));
      }
      if (angular && keyword === '@angular/core#NgModule') add(unit, call.node, 'angular_module', call.klass || 'NgModule');
      if (angular && keyword === '@angular/core#Injectable') add(unit, call.node, 'angular_service', call.klass || 'Injectable');
      if (!react && !angular && !unit.dependencies.has('axios') && !call.owner) continue;
      const target = frontendCallTarget(context, unit, call);
      if (call.owner && target) {
        const owner = localKey(unit, call.owner);
        if (!front.calls.has(owner)) front.calls.set(owner, []);
        front.calls.get(owner).push({ target, unit, node: call.node });
      }
      const owner=call.owner&&localKey(unit,call.owner);
      if(call.effectOwner&&owner){
        const parent=localKey(unit,call.effectOwner);
        if(!front.calls.has(parent))front.calls.set(parent,[]);
        if(!front.calls.get(parent).some(step=>step.target===owner))front.calls.get(parent).push({target:owner,unit,node:call.node});
      }
      const hook=hooks.get(reference(context,unit,partsOf(call.trigger?.callee||call.node.callee)));
      if(hook&&owner&&((hook.style==='query'&&!call.locallyBoundCall)||(hook.style==='mutation'&&call.trigger))){
        const verb=HTTP.has(hook.verb?.toLowerCase())?hook.verb:null;
        const target=verb&&urlPart(hook.target);
        const definition=add(hook.unit,hook.node,'rtk_endpoint',verb||'Dynamic method',{},'observed');
        const id=add(unit,call.node,'http_request',verb||'Dynamic method',{method:verb,...target},target?'observed':'unresolved');
        edge(id,definition,'references_request_definition','inferred');
        front.requests.push({id,unit,node:call.node,owner,verb,target});
        continue;
      }
      const request = httpRequest(context, unit, call);
      if (!request) continue;
      const id = add(unit, call.node, 'http_request', request.verb || 'Dynamic method', {
        method: request.verb, ...request.target
      }, request.target ? 'observed' : 'unresolved');
      front.requests.push({ id, unit, node: call.node, owner: call.owner && localKey(unit, call.owner), ...request });
    }
    if (react) {
      for (const attribute of unit.attributes) {
        const name = nameOf(attribute.node.name);
        if (unit.imports.get(attribute.element)?.imported === 'Route' && name === 'path' &&
            unit.imports.get(attribute.element)?.source === 'react-router-dom') {
          const own = textOf(context, unit, attribute.node.value?.expression || attribute.node.value);
          const parents = attribute.parents.filter((item) => unit.imports.get(nameOf(item.name))?.imported === 'Route')
            .map((item) => textOf(context, unit, item.attributes.find((attr) => attr.name?.name === 'path')?.value));
          if (own !== null && parents.every((part) => part !== null)) {
            const route = urlPart(own.startsWith('/') ? own : joinRoute([...parents.reverse(), own]));
            if (route) {
              const element = attribute.elementNode.attributes.find((item) => item.name?.name === 'element')?.value?.expression;
              const componentName = nameOf(element?.openingElement?.name);
              const id = add(unit, attribute.node, 'ui_route', route.path, { framework: 'React' }, parents.length ? 'inferred' : 'observed');
              if (componentName) front.events.push({ route: id, target: reference(context, unit, [componentName]) });
            }
          }
        }
        if (!/^(?:on|handle)[A-Z]/.test(name) || !attribute.owner) continue;
        const expression = attribute.node.value?.expression;
        const target = externalTarget(context, unit, expression);
        const inline = expression && [...unit.definitions].find(([, node]) => node === expression)?.[0];
        if (!target && !inline) continue;
        const id = add(unit, attribute.node, 'ui_event', name, { event: name });
        const component = front.components.get(localKey(unit, attribute.componentOwner || attribute.owner))?.id || null;
        if (component) edge(component, id, 'contains_event');
        front.events.push({ id, handler: target || localKey(unit, inline), component });
      }
    }
    if (angular && unit.dependencies.has('@angular/router')) {
      for (const { node: route, parents } of unit.objects) {
        if (!['component', 'redirectTo', 'children', 'loadComponent', 'loadChildren'].some((key) => property(route, key))) continue;
        const routePath = textOf(context, unit, property(route, 'path'));
        const prefix = parents.map((item) => textOf(context, unit, property(item, 'path')));
        const value = routePath === null || prefix.some((item) => item === null) ? null : urlPart(joinRoute([...prefix.reverse(), routePath]));
        if (!value) continue;
        const lazy = property(route, 'loadChildren') || property(route, 'loadComponent');
        const target = externalTarget(context, unit, property(route, 'component')) || lazyTarget(context, unit, lazy);
        const id = add(unit, route, 'ui_route', value.path, { framework: 'Angular', lazy: Boolean(lazy) },
          lazy && !target ? 'unresolved' : parents.length ? 'inferred' : 'observed');
        if (target) front.events.push({ route: id, target });
      }
    }
  }
  for (const { route, target } of front.events) {
    const component = front.components.get(target);
    if (route && component) edge(route, component.id, 'renders_component');
  }
  for (const unit of context.units.values()) {
    if (unit.status !== 'parsed' || unit.category === 'test') continue;
    for (const [valName, valNode] of unit.values) {
      if (isCall(valNode) && reference(context, unit, partsOf(valNode.callee)) === '@reduxjs/toolkit#createAsyncThunk') {
        const cb = valNode.arguments?.[1];
        const cbName = cb && [...unit.definitions].find(([, fn]) => fn === cb)?.[0];
        if (cbName) {
          const fromKey = localKey(unit, valName);
          if (!front.calls.has(fromKey)) front.calls.set(fromKey, []);
          front.calls.get(fromKey).push({ target: localKey(unit, cbName), unit, node: valNode });
        }
      }
    }
    // Generalized classic Redux/Flux thunk linking:
    // 1) Action creator returning a thunk function: export const fn = (...) => (dispatch) => { axios.get(...) }
    for (const [fnName, fnNode] of unit.definitions) {
      let returned = null;
      if (fnNode?.body && ['ArrowFunctionExpression', 'FunctionExpression'].includes(fnNode.body.type)) {
        returned = fnNode.body;
      } else if (fnNode?.body?.type === 'BlockStatement') {
        const ret = (fnNode.body.body || []).find((s) => s.type === 'ReturnStatement' && ['ArrowFunctionExpression', 'FunctionExpression'].includes(s.argument?.type));
        if (ret) returned = ret.argument;
      }
      if (!returned) continue;
      const innerName = [...unit.definitions].find(([, node]) => node === returned)?.[0];
      if (!innerName || innerName === fnName) continue;
      const fromKey = localKey(unit, fnName);
      if (!front.calls.has(fromKey)) front.calls.set(fromKey, []);
      if (!front.calls.get(fromKey).some((step) => step.target === localKey(unit, innerName))) {
        front.calls.get(fromKey).push({ target: localKey(unit, innerName), unit, node: returned });
      }
    }
    // 2) react-redux connect(mapState, { actionA, actionB })(Component)
    if (unit.dependencies.has('react-redux')) {
      const dispatchBindings = new Map();
      for (const call of unit.calls) {
        if (!isCall(call.node?.callee)) continue;
        const innerRef = reference(context, unit, partsOf(call.node.callee.callee));
        if (innerRef !== 'react-redux#connect') continue;
        const mapDispatch = call.node.callee.arguments?.[1];
        const compParts = partsOf(call.node.arguments?.[0]);
        if (mapDispatch?.type !== 'ObjectExpression' || compParts.length !== 1) continue;
        const compKey = localKey(unit, compParts[0]);
        if (!front.components.has(compKey)) continue;
        if (!dispatchBindings.has(compKey)) dispatchBindings.set(compKey, new Map());
        const map = dispatchBindings.get(compKey);
        for (const prop of mapDispatch.properties || []) {
          if (prop.type !== 'ObjectProperty' || prop.computed) continue;
          const propName = nameOf(prop.key);
          const valParts = partsOf(prop.value);
          if (!propName || !valParts.length) continue;
          const targetKey = (valParts.length === 1 && unit.definitions.has(valParts[0]))
            ? localKey(unit, valParts[0])
            : reference(context, unit, valParts);
          if (targetKey && context.units.has(targetKey.split('#')[0])) map.set(propName, targetKey);
        }
      }
      if (dispatchBindings.size) {
        for (const call of unit.calls) {
          if (!call.owner) continue;
          const calleeParts = partsOf(call.node.callee);
          const actionName = calleeParts.length === 1 ? calleeParts[0] : (calleeParts.length === 2 && calleeParts[0] === 'props' ? calleeParts[1] : null);
          if (!actionName) continue;
          // Resolve component owner directly or through enclosing effect/handler inside the same file
          for (const [compKey, actionMap] of dispatchBindings) {
            const compName = compKey.split('#')[1];
            const compNode = unit.definitions.get(compName);
            const inComp = call.owner === compName ||
              (compNode && (call.node.start ?? -1) >= (compNode.start ?? 0) && (call.node.end ?? Infinity) <= (compNode.end ?? Infinity));
            if (!inComp) continue;
            const targetKey = actionMap.get(actionName);
            if (!targetKey) continue;
            const fromKey = localKey(unit, call.owner);
            if (!front.calls.has(fromKey)) front.calls.set(fromKey, []);
            if (!front.calls.get(fromKey).some((step) => step.target === targetKey)) {
              front.calls.get(fromKey).push({ target: targetKey, unit, node: call.node });
            }
          }
        }
      }
    }
  }
  // Generalized React Context linking: <Ctx.Provider value={{ action }}> -> useContext(Ctx) -> consumer calls.
  // Ambiguous provider mappings (same key bound to distinct targets) and shadowed local names fail safe without fabricating links.
  const contextMap = new Map();
  const ambiguousContextKeys = new Set();
  for (const unit of context.units.values()) {
    if (unit.status !== 'parsed' || unit.category === 'test' || !unit.contextProviders?.length) continue;
    for (const prov of unit.contextProviders) {
      const ctxKey = reference(context, unit, prov.ctxParts);
      if (!ctxKey) continue;
      let valNode = prov.valueNode;
      if (valNode?.type === 'Identifier') {
        valNode = unit.localInitializers.find((i) => i.name === valNode.name)?.node || unit.values.get(valNode.name) || null;
      }
      if (valNode?.type !== 'ObjectExpression') continue;
      if (!contextMap.has(ctxKey)) contextMap.set(ctxKey, new Map());
      const exportsMap = contextMap.get(ctxKey);
      for (const prop of valNode.properties || []) {
        if (prop.type !== 'ObjectProperty' || prop.computed) continue;
        const propName = nameOf(prop.key);
        if (!propName || propName === '__proto__') continue;
        const valParts = partsOf(prop.value);
        if (!valParts.length) continue;
        let targetKey = null;
        if (valParts.length === 1 && unit.definitions.has(valParts[0])) {
          targetKey = localKey(unit, valParts[0]);
        } else {
          targetKey = reference(context, unit, valParts);
        }
        if (targetKey && context.units.has(targetKey.split('#')[0])) {
          const slotKey = `${ctxKey}::${propName}`;
          if (exportsMap.has(propName) && exportsMap.get(propName) !== targetKey) {
            ambiguousContextKeys.add(slotKey);
            exportsMap.delete(propName);
          } else if (!ambiguousContextKeys.has(slotKey)) {
            exportsMap.set(propName, targetKey);
          }
        }
      }
    }
  }
  if (contextMap.size) {
    for (const unit of context.units.values()) {
      if (unit.status !== 'parsed' || unit.category === 'test' || !unit.contextConsumers?.length) continue;
      for (const call of unit.calls) {
        if (!call.owner) continue;
        const calleeParts = partsOf(call.node.callee);
        if (calleeParts.length !== 1 && calleeParts.length !== 2) continue;
        const callStart = call.node.start ?? -1;
        const callEnd = call.node.end ?? Infinity;
        const matches = unit.contextConsumers.filter((c) => {
          const inScope = c.owner === call.owner || (callStart >= c.scopeStart && callEnd <= c.scopeEnd);
          if (!inScope) return false;
          if (calleeParts.length === 1) return !c.whole && c.localName === calleeParts[0];
          return c.whole && c.localName === calleeParts[0];
        });
        if (matches.length !== 1) continue;
        const consumer = matches[0];
        // Skip if a nested local declaration/function inside call.owner shadows the destructured context binding.
        if (consumer.owner !== call.owner && (unit.definitions.has(calleeParts[0]) ||
            unit.localInitializers.some((i) => i.name === calleeParts[0] && !isCall(i.node) && (i.node.start ?? -1) >= consumer.scopeStart && (i.node.end ?? Infinity) <= consumer.scopeEnd))) {
          continue;
        }
        const ctxKey = reference(context, unit, consumer.ctxParts);
        const propName = consumer.whole ? calleeParts[1] : consumer.propName;
        if (ambiguousContextKeys.has(`${ctxKey}::${propName}`)) continue;
        const targetKey = ctxKey && propName && contextMap.get(ctxKey)?.get(propName);
        if (!targetKey) continue;
        const fromKey = localKey(unit, call.owner);
        if (!front.calls.has(fromKey)) front.calls.set(fromKey, []);
        if (!front.calls.get(fromKey).some((step) => step.target === targetKey)) {
          front.calls.get(fromKey).push({ target: targetKey, unit, node: call.node });
        }
      }
    }
  }
  return front;
}

module.exports = { extractFrontend, urlPart, HTTP };
