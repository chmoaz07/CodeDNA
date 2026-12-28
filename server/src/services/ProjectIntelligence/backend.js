
const { reference, textOf, property, partsOf, isCall, localKey, nameOf } = require('./context');
const { urlPart, HTTP } = require('./frontend');

const OPERATIONS = new Set(['find', 'findOne', 'findById', 'create', 'insertOne', 'insertMany', 'updateOne', 'updateMany',
  'deleteOne', 'deleteMany', 'findByIdAndUpdate', 'findOneAndUpdate', 'findByIdAndDelete',
  'findOneAndDelete', 'countDocuments', 'aggregate', 'replaceOne', 'bulkWrite', 'save']);

function moduleMember(context, unit, node, module) {
  return reference(context, unit, partsOf(node))?.startsWith(module + '#');
}

function wrapsExpressHandler(context,unit,call){
  const key=reference(context,unit,partsOf(call.callee));
  if(key==='express-async-handler#default')return true;
  const wrapper=sourceLocationForKey(context,key)?.node;
  const outer=wrapper?.params?.[0]?.name, inner=wrapper?.body;
  const names=inner?.params?.map(p=>p.name);
  if(!outer||names?.length!==3||new Set(names).size!==3||names.some(n=>!n))return false;
  const catcher=inner.body;
  const resolved=catcher?.callee?.object;
  const forwarded=resolved?.arguments?.[0];
  return isCall(catcher)&&nameOf(catcher.callee.property)==='catch'&&catcher.arguments[0]?.name===names[2]&&
    isCall(resolved)&&partsOf(resolved.callee).join('.')==='Promise.resolve'&&isCall(forwarded)&&
    forwarded.callee.name===outer&&forwarded.arguments.length===3&&forwarded.arguments.every((p,i)=>p.name===names[i]);
}
function unwrapHandlerNode(node) {
  let current = node;
  for (let i = 0; i < 3 && isCall(current) && current.callee?.type === 'MemberExpression' && nameOf(current.callee.property) === 'bind'; i++) {
    current = current.callee.object;
  }
  return current;
}
function resolveHandler(context, unit, node) {
  if (isCall(node) && wrapsExpressHandler(context,unit,node)) {
    return resolveHandler(context, unit, node.arguments[0]);
  }
  node = unwrapHandlerNode(node);
  if (['ArrowFunctionExpression', 'FunctionExpression'].includes(node?.type)) {
    const name = [...unit.definitions].find(([, candidate]) => candidate === node)?.[0];
    return name ? localKey(unit, name) : null;
  }
  return reference(context, unit, partsOf(node));
}

function mountedPath(prefix, child) {
  return ('/' + [prefix, child].map((item) => item.replace(/^\/+|\/+$/g, '')).filter(Boolean).join('/'));
}

function routeLiteral(context, unit, node) {
  const value = textOf(context, unit, node);
  if (!value?.startsWith('/') || /[?#()[\]{}*+]/.test(value)) return null;
  return urlPart(value)?.path || null;
}

function isSpaFallbackRoute(context, unit, method, routeNode, handlerNode) {
  if (method !== 'get') return false;
  const raw = textOf(context, unit, routeNode);
  if (!['*', '/*', '/{*splat}'].includes(raw)) return false;
  if (!['ArrowFunctionExpression', 'FunctionExpression'].includes(handlerNode?.type)) return false;
  return unit.calls.some((call) => {
    const start = call.node.start ?? -1;
    const end = call.node.end ?? -1;
    return start >= (handlerNode.start ?? 0) && end <= (handlerNode.end ?? 0) &&
      nameOf(call.node.callee?.property) === 'sendFile';
  });
}

function sourceLocationForKey(context, key) {
  if (!key?.includes('#')) return null;
  const [file, name] = key.split('#');
  const unit = context.units.get(file);
  const node = unit?.definitions.get(name);
  return node ? { unit, node, name } : null;
}

function listenPort(unit,node,depth=0){
  if(depth>6||!node)return null;
  if(node.type==='NumericLiteral'||node.type==='StringLiteral'){
    const port=Number(node.value);
    return Number.isInteger(port)&&port>0&&port<=65535?port:null;
  }
  if(isCall(node)&&['parseInt','Number.parseInt'].includes(partsOf(node.callee).join('.'))&&node.arguments[1]?.value===10)
    return listenPort(unit,node.arguments[0],depth+1);
  if(node.type==='Identifier')return listenPort(unit,unit.lexicalValues.get(node)||unit.values.get(node.name),depth+1);
  if(node.type==='LogicalExpression'&&['||','??'].includes(node.operator)&&partsOf(node.left).join('.')==='process.env.PORT')
    return listenPort(unit,node.right,depth+1);
  return null;
}
function extractExpress(context, builder) {
  const { add, edge } = builder;
  const wrapped = new Map();
  for(const unit of context.units.values())for(const [name,call] of unit.values){
    if(!isCall(call)||!wrapsExpressHandler(context,unit,call))continue;
    const handler=resolveHandler(context,unit,call.arguments[0]);
    if(handler)wrapped.set(localKey(unit,name),handler);
  }
  const instances = new Map();
  const servers = new Map();
  const serverInitializers=new WeakMap();
  const localInstances=new WeakMap();
  const settings=new Map();
  const routes = [];
  const mounts = new Map();
  const routerMiddlewares = new Map();
  const endpoints = [];
  const unresolved = [];
  const handlerIds = new Map();
  const responses = new Map();
  for (const unit of context.units.values()) {
    if (unit.status !== 'parsed' || unit.category === 'test') continue;
    for (const [symbol, node, local] of [...[...unit.values].map(x=>[...x,false]),...unit.localInitializers.map(x=>[x.name,x.node,true])]) {
      if (!isCall(node) || !moduleMember(context, unit, node.callee, 'express')) continue;
      const callee = reference(context, unit, partsOf(node.callee)).split('#')[1];
      if (!['default', 'Router', 'default.Router'].includes(callee)) continue;
      const kind = callee === 'default' ? 'express_app' : 'express_router';
      const key = localKey(unit, local ? symbol+'@'+node.start : symbol);
      const entry={unit,kind,id:add(unit,node,kind,symbol),key,ports:new Set()};
      instances.set(key,entry);
      if(local)localInstances.set(node,entry);
    }
  }
  for(const unit of context.units.values())for(const [symbol,node] of unit.values){
    if(!isCall(node)||!['http#createServer','http#default.createServer','node:http#createServer','node:http#default.createServer'].includes(reference(context,unit,partsOf(node.callee))))continue;
    const app=instances.get(reference(context,unit,partsOf(node.arguments[0])));
    if(app?.kind==='express_app'){servers.set(localKey(unit,symbol),app);serverInitializers.set(node,app);}
  }
  const registrars=new Map();
  for(const unit of context.units.values())for(const {node,locallyBoundCall} of unit.calls){
    if(locallyBoundCall||node.arguments.length!==1||unit.localReferences.has(node.arguments[0]))continue;
    const app=instances.get(reference(context,unit,partsOf(node.arguments[0])));
    const declaration=sourceLocationForKey(context,reference(context,unit,partsOf(node.callee)));
    const parameter=declaration?.node.params?.[0]?.name;
    if(app?.kind!=='express_app'||!parameter)continue;
    const key=localKey(declaration.unit,declaration.name);
    if(!registrars.has(key))registrars.set(key,{app,parameter});
    else registrars.set(key,null);
  }
  const handlerFor = (key, kind) => {
    if (!key) return null;
    if (handlerIds.has(key)) return handlerIds.get(key);
    const resolved = sourceLocationForKey(context, key);
    if (!resolved) return null;
    const id = add(resolved.unit, resolved.node, kind, resolved.name);
    handlerIds.set(key, id);
    return id;
  };
  for (const unit of context.units.values()) {
    if (unit.status !== 'parsed' || unit.category === 'test') continue;
    for (const call of unit.calls) {
      const { node } = call;
      const parts = partsOf(node.callee);
      const method = parts.at(-1);
      let receiver = reference(context, unit, parts.slice(0, -1));
      let routeBuilder = null;
      let origin = node.callee.object || call.receiver;
      if (origin?.type==='Identifier') origin=call.receiver || unit.values.get(origin.name);
      for (let depth=0; isCall(origin)&&depth<12;depth++) {
        const member=origin.callee;
        const name=nameOf(member.property);
        if(name==='route'){
          const key=reference(context,unit,partsOf(member.object));
          const local=localInstances.get(unit.lexicalValues.get(member.object));
          if(local){receiver=local.key;routeBuilder=origin;}
          else if(instances.has(key)&&!call.receiverIsLocal&&!call.chainRootIsLocal){receiver=key;routeBuilder=origin;}
          break;
        }
        if(!HTTP.has(name))break;
        origin=member.object;
        if(origin?.type==='Identifier')origin=unit.values.get(origin.name);
      }
      const listener=serverInitializers.get(call.receiver)||(!call.receiverIsLocal&&servers.get(receiver));
      if(method==='listen'&&listener&&listenPort(unit,node.arguments[0]))listener.ports.add(listenPort(unit,node.arguments[0]));
      const registration=registrars.get(localKey(unit,call.owner));
      const registeredApp=method==='use'&&parts.length===2&&call.receiverParameter&&parts[0]===registration?.parameter?registration.app:null;
      const localRouter=localInstances.get(call.receiver)||registeredApp;
      if(localRouter)receiver=localRouter.key;
      const router=localRouter||(routeBuilder?instances.get(receiver):!call.receiverIsLocal&&instances.get(receiver));
      if (!router) {
        if (call.owner && ['json', 'send', 'sendStatus', 'redirect', 'end'].includes(method) && /^res(?:ponse)?$/i.test(parts[0])) {
          const owner = localKey(unit, call.owner);
          const id = add(unit, node, 'http_response', method);
          if (!responses.has(owner)) responses.set(owner, []);
          responses.get(owner).push(id);
        }
        continue;
      }
      const args = node.arguments;
      if(method==='set'&&args[0]?.value==='port'){
        const port=listenPort(unit,args[1]);
        if(!settings.has(router.key))settings.set(router.key,[]);
        settings.get(router.key).push(port);
      }
      if(method==='listen'){
        const getter=args[0];
        const configured=settings.get(router.key);
        const readSetting=getter?.arguments?.[0]?.value==='port'&&partsOf(getter.callee).join('.')===parts.slice(0,-1).join('.')+'.get';
        const port=listenPort(unit,args[0])||(readSetting&&configured?.length===1?configured[0]:null);
        if(port)router.ports.add(port);
        continue;
      }
      if (method === 'use') {
        const hasPrefix = args[0]?.type === 'StringLiteral' || args[0]?.type === 'TemplateLiteral';
        const middleware = args.slice(hasPrefix ? 1 : 0);
        const prefix = hasPrefix ? routeLiteral(context, unit, args[0]) : '/';
        const useMiddlewares = [];
        const mountTargets = [];
        for (const [index, item] of middleware.entries()) {
          const target = localInstances.get(unit.lexicalValues.get(item))?.key || resolveHandler(context, unit, item);
          if (instances.has(target)) {
            const id = add(unit, node, 'router_mount', target.split('#')[1], { prefix: prefix || null }, prefix ? 'observed' : 'unresolved', index);
            edge(router.id, id, 'registers_mount');
            edge(id, instances.get(target).id, 'mounts_router');
            mountTargets.push({ target, prefix, id });
          } else {
            const handler = handlerFor(target, 'express_middleware');
            if (handler) {
              edge(router.id, handler, 'registers_middleware');
              useMiddlewares.push(handler);
            }
          }
        }
        if (mountTargets.length) {
          if (!mounts.has(receiver)) mounts.set(receiver, []);
          for (const entry of mountTargets) mounts.get(receiver).push({ ...entry, middlewares: [...useMiddlewares] });
        } else if (useMiddlewares.length) {
          if (!routerMiddlewares.has(receiver)) routerMiddlewares.set(receiver, []);
          routerMiddlewares.get(receiver).push(...useMiddlewares);
        }
        continue;
      }
      if (!HTTP.has(method)) continue;
      const routeArg = (routeBuilder?.arguments || args)[0];
      const handlers = routeBuilder ? args : args.slice(1);
      if (!routeBuilder && isSpaFallbackRoute(context, unit, method, routeArg, args.at(-1))) {
        const id = add(unit, node, 'express_route', method.toUpperCase(), {
          method: method.toUpperCase(), route: '*', spaFallback: true
        }, 'not_applicable');
        edge(router.id, id, 'registers_route', 'not_applicable');
        continue;
      }
      const route = routeLiteral(context, unit, routeArg);
      const declared = resolveHandler(context, unit, args.at(-1));
      const scoped=controllerMethod(context,unit,args.at(-1));
      const key=scoped?.handler||wrapped.get(declared)||declared;
      const wrapper = args.at(-1);
      const asyncWrapper = wrapped.has(declared) || isCall(wrapper) && wrapsExpressHandler(context,unit,wrapper);
      const handlerId = handlers.length ? handlerFor(key, 'route_handler') : null;
      const id = add(unit, node, 'express_route', method.toUpperCase(), {
        method: method.toUpperCase(), route, ...(asyncWrapper ? { asyncWrapper: true } : {})
      }, route ? 'observed' : 'unresolved');
      edge(router.id, id, 'registers_route');
      if (handlerId) edge(id, handlerId, 'handled_by');
      const routeMiddlewareIds = [];
      for (const item of handlers.slice(0, -1)) {
        const middleware = handlerFor(resolveHandler(context, unit, item), 'express_middleware');
        if (middleware) {
          edge(id, middleware, 'uses_middleware');
          routeMiddlewareIds.push(middleware);
        }
      }
      routes.push({ router: receiver, id, route, unit, node, method: method.toUpperCase(), handler: key, handlerId, scoped, routeMiddlewareIds });
    }
  }
  const byRouter = new Map();
  for (const route of routes) {
    if (!byRouter.has(route.router)) byRouter.set(route.router, []);
    byRouter.get(route.router).push(route);
  }
  const linked = new Set();
  const expanded = new Set();
  function expand(root, router, prefix, chain, visited, inheritedMiddlewares = []) {
    if (visited.has(router.key) || chain.length >= 12 || expanded.size >= 1000) return;
    const state = root.key + '|' + router.key + '|' + prefix;
    if (expanded.has(state)) return;
    expanded.add(state);
    const next = new Set(visited).add(router.key);
    const activeMiddlewares = [...new Set([...inheritedMiddlewares, ...(routerMiddlewares.get(router.key) || [])])];
    for (const route of byRouter.get(router.key) || []) {
      if (!route.route || prefix === null) continue;
      linked.add(route.id);
      const endpoint = mountedPath(prefix, route.route);
      const id = add(route.unit, route.node, 'express_endpoint', route.method, {
        method: route.method, path: endpoint, mountEvidence: chain
      }, 'inferred', root.key + endpoint);
      edge(route.id, id, 'composes_endpoint', 'inferred');
      for (const mwId of activeMiddlewares) edge(route.id, mwId, 'uses_middleware');
      for (const mount of chain) edge(mount, id, 'contributes_prefix', 'inferred');
      endpoints.push({ ...route, id, endpoint, app: root.key, appPackage: context.packageFor(root.unit.path),
        middlewareIds: [...new Set([...(route.routeMiddlewareIds || []), ...activeMiddlewares])] });
    }
    for (const mount of mounts.get(router.key) || []) {
      expand(root, instances.get(mount.target),
        prefix && mount.prefix ? mountedPath(prefix, mount.prefix) : null, [...chain, mount.id], next,
        [...activeMiddlewares, ...(mount.middlewares || [])]);
    }
  }
  for (const instance of instances.values()) {
    if (instance.kind === 'express_app') expand(instance, instance, '/', [], new Set());
  }
  for (const route of routes) {
    if (!linked.has(route.id)) {
      unresolved.push(route.id);
      const gap = add(route.unit, route.node, 'route_resolution', route.method, { reason: 'NO_STATIC_MOUNTED_PATH' }, 'unresolved');
      edge(route.id, gap, 'requires_route_resolution', 'unresolved');
    }
    if (route.handlerId) {
      for (const response of responses.get(route.handler) || []) edge(route.handlerId, response, 'returns_response');
      const definition = sourceLocationForKey(context, route.handler);
      for (const input of definition?.unit.requestInputs || []) {
        if (input.owner !== definition.name) continue;
        edge(route.handlerId, add(definition.unit, input.node, 'express_request_input', input.kind), 'reads_request');
      }
    }
  }
  return { instances, endpoints, unresolved, handlerIds };
}

function resolveDiInstance(context, unit, expr, depth = 0, seen = new Set()) {
  if (!expr || depth > 6) return null;
  let targetUnit = unit;
  let candidate = expr;
  if (candidate.type === 'Identifier') {
    const local = targetUnit.localReferences?.has(candidate)
      ? targetUnit.lexicalValues.get(candidate)
      : targetUnit.values.get(candidate.name);
    if (local) candidate = local;
    else {
      const extKey = reference(context, targetUnit, [candidate.name]);
      if (extKey?.includes('#')) {
        const [f, sym] = extKey.split('#');
        const extUnit = context.units.get(f);
        if (extUnit?.values.get(sym)) {
          targetUnit = extUnit;
          candidate = extUnit.values.get(sym);
        }
      }
    }
  }
  if (candidate?.type !== 'NewExpression') return null;
  const classKey = reference(context, targetUnit, partsOf(candidate.callee));
  const cls = sourceLocationForKey(context, classKey);
  if (!cls || cls.node.type !== 'ClassDeclaration') return null;
  if (seen.has(classKey)) return null;
  const nextSeen = new Set(seen).add(classKey);
  const di = cls.unit.classDi?.get(cls.name);
  const fields = new Map();
  if (di) {
    const resolveArg = (argNode) => {
      if (!argNode) return null;
      const nested = resolveDiInstance(context, targetUnit, argNode, depth + 1, nextSeen);
      if (nested) return { kind: 'instance', instance: nested };
      const argKey = reference(context, targetUnit, partsOf(argNode));
      if (argKey) return { kind: 'ref', key: argKey, unit: targetUnit, node: argNode };
      return null;
    };
    for (const [fieldName, binding] of di.fieldBindings.entries()) {
      if (binding.kind === 'param') {
        const resolved = resolveArg(candidate.arguments?.[binding.index]);
        if (resolved) fields.set(fieldName, resolved);
        else if (binding.typeParts) {
          const tKey = reference(context, cls.unit, binding.typeParts);
          if (tKey) fields.set(fieldName, { kind: 'ref', key: tKey, unit: cls.unit });
        }
      } else if (binding.kind === 'new') {
        const fakeNew = { type: 'NewExpression', callee: { type: 'Identifier', name: binding.calleeParts.at(-1) }, arguments: binding.argNodes };
        const tKey = reference(context, cls.unit, binding.calleeParts);
        const subCls = sourceLocationForKey(context, tKey);
        if (subCls) {
          const nested = resolveDiInstance(context, cls.unit, { type: 'NewExpression', callee: { type: 'Identifier', name: subCls.name }, arguments: binding.argNodes }, depth + 1, nextSeen);
          if (nested) fields.set(fieldName, { kind: 'instance', instance: nested });
          else fields.set(fieldName, { kind: 'ref', key: tKey, unit: cls.unit });
        } else if (fakeNew) {
          const resolvedKey = tKey;
          if (resolvedKey) fields.set(fieldName, { kind: 'ref', key: resolvedKey, unit: cls.unit });
        }
      } else if (binding.kind === 'ref') {
        const rKey = reference(context, cls.unit, binding.parts);
        if (rKey) fields.set(fieldName, { kind: 'ref', key: rKey, unit: cls.unit });
      } else if (binding.kind === 'type') {
        const tKey = reference(context, cls.unit, binding.typeParts);
        if (tKey) fields.set(fieldName, { kind: 'ref', key: tKey, unit: cls.unit });
      }
    }
  }
  return { classKey, unit: cls.unit, name: cls.name, node: cls.node, fields };
}

function findClassMethod(context, unit, clsName, methodName) {
  let current = sourceLocationForKey(context, localKey(unit, clsName));
  const seen = new Set();
  for (let depth = 0; current && depth < 5; depth++) {
    const key = localKey(current.unit, current.name);
    if (seen.has(key) || current.node.type !== 'ClassDeclaration') return null;
    seen.add(key);
    const member = current.node.body.body.find((p) => nameOf(p.key) === methodName);
    if (member && ((member.type === 'ClassMethod' && member.kind === 'method') ||
        (member.type === 'ClassProperty' && ['ArrowFunctionExpression', 'FunctionExpression'].includes(member.value?.type)))) {
      return { handler: key + '.' + methodName, defUnit: current.unit, ownerName: current.name + '.' + methodName };
    }
    current = sourceLocationForKey(context, reference(context, current.unit, partsOf(current.node.superClass)));
  }
  return null;
}

function controllerMethod(context,unit,rawNode){
  const node=unwrapHandlerNode(rawNode);
  const parts=partsOf(node);
  if(parts.length!==2)return null;
  const source=unit.localReferences.has(node.object)?unit.lexicalValues.get(node.object):unit.values.get(parts[0]);
  const instance=resolveDiInstance(context,unit,source);
  if(!instance){
    if(source?.type!=='NewExpression')return null;
    const controller=sourceLocationForKey(context,reference(context,unit,partsOf(source.callee)));
    if(!controller||controller.node.type!=='ClassDeclaration')return null;
    const model=controller.node.body.body.find(p=>p.type==='ClassProperty'&&nameOf(p.key)==='model');
    const modelKey=reference(context,controller.unit,partsOf(model?.value));
    if(!modelKey)return null;
    const found=findClassMethod(context,controller.unit,controller.name,parts[1]);
    return found?{handler:found.handler,modelKey}:null;
  }
  const found=findClassMethod(context,instance.unit,instance.name,parts[1]);
  if(!found)return null;
  const modelProp=instance.node.body.body.find(p=>p.type==='ClassProperty'&&nameOf(p.key)==='model');
  const legacyModelKey=reference(context,instance.unit,partsOf(modelProp?.value));
  const diModelEntry=[...instance.fields.values()].find(v=>v.kind==='ref');
  return {handler:found.handler,modelKey:legacyModelKey||diModelEntry?.key||null,instance};
}
function modelFields(context, unit, schema) {
  let definition = schema;
  if (schema?.type === 'Identifier') definition = unit.values.get(schema.name);
  if (isCall(definition)) definition = definition.arguments[0];
  return (definition?.properties || []).slice(0, 40).filter((entry) => entry.type === 'ObjectProperty' && !entry.computed)
    .map((entry) => ({
      name: String(nameOf(entry.key)).slice(0, 72),
      required: property(entry.value, 'required')?.value === true,
      reference: textOf(context, unit, property(entry.value, 'ref'))?.slice(0, 72) || null
    }));
}

function extractDatabase(context, builder, express) {
  const { add, edge } = builder;
  const models = new Map();
  const operations = new Map();
  const connections = [];
  const native = new Map();
  const scopedOperations=new Map();
  const units = [...context.units.values()].filter((unit) => unit.status === 'parsed' && unit.category !== 'test');

  function nativeOrigin(unit, candidate, depth = 0) {
    if (depth > 8 || !candidate) return false;
    if(candidate.type==='AwaitExpression')return nativeOrigin(unit,candidate.argument,depth+1);
    if (moduleMember(context, unit, candidate, 'mongodb')) return true;
    if (isCall(candidate)) {
      if (moduleMember(context, unit, candidate.callee, 'mongodb')) return true;
      if (candidate.callee.type === 'MemberExpression') return nativeOrigin(unit, candidate.callee.object, depth + 1);
    }
    if (candidate.type === 'Identifier') {
      const local=unit.lexicalValues.get(candidate);
      if(unit.localReferences.has(candidate))return nativeOrigin(unit,local,depth+1);
      const key=reference(context,unit,[candidate.name]);
      const [file,symbol]=key?.split('#')||[];
      const declaring=context.units.get(file);
      return declaring ? nativeOrigin(declaring,declaring.values.get(symbol),depth+1) : false;
    }
    return false;
  }
  const collectionFor = (unit, node) => {
    if(node?.type==='AwaitExpression')node=node.argument;
    if (!isCall(node) || partsOf(node.callee.property).at(-1) !== 'collection' || !nativeOrigin(unit, node.callee.object)) return null;
    return textOf(context, unit, node.arguments[0])?.slice(0, 72) || null;
  };
  for (const unit of units) {
    for (const call of unit.calls) {
      const { node } = call;
      const callee = partsOf(node.callee).at(-1);
      if (callee === 'connect' && (moduleMember(context, unit, node.callee, 'mongoose') ||
          moduleMember(context, unit, node.callee, 'mongodb') || nativeOrigin(unit, node.callee.object))) {
        connections.push(add(unit, node, 'mongo_connection', 'MongoDB'));
      }
    }
    const assigned=new Map();
    for(const a of unit.assignments){
      if(!assigned.has(a.path))assigned.set(a.path,[]);
      assigned.get(a.path).push(a);
    }
    for(const [symbol,entries] of assigned){
      if(entries.length!==1||entries[0].operator!=='=')continue;
      if(unit.values.get(symbol.split('.')[0])?.type!=='ObjectExpression')continue;
      const value=entries[0].value;
      const definition=unit.lexicalValues.get(value)||value;
      const name=collectionFor(unit,definition);
      if(name)models.set(localKey(unit,symbol),add(unit,definition,'mongo_collection',name));
    }
    for (const [symbol, node] of unit.values) {
      const candidate=node.type==='LogicalExpression'&&['||','??'].includes(node.operator)?node.right:node;
      if (!isCall(candidate)) continue;
      const selected=candidate;
      let id;
      if (partsOf(selected.callee).at(-1) === 'model' && moduleMember(context, unit, selected.callee, 'mongoose')) {
        const name = textOf(context, unit, selected.arguments[0]);
        if(candidate!==node){const key=reference(context,unit,partsOf(node.left));if(!key?.startsWith('mongoose#')||!key.endsWith('.models.'+name))continue;}
        if (!name) continue;
        id = add(unit, node, 'mongoose_model', name, { fields: modelFields(context, unit, selected.arguments[1]) });
      } else {
        const name = collectionFor(unit, node);
        if (!name) continue;
        id = add(unit, node, 'mongo_collection', name);
      }
      models.set(localKey(unit, symbol), id);
    }
  }
  for (const unit of units) {
    for (const call of unit.calls) {
      const { node, owner } = call;
      const parts = partsOf(node.callee);
      const method = parts.at(-1) || nameOf(node.callee.property);
      if (!owner || !OPERATIONS.has(method)) continue;
      const key = reference(context, unit, parts.slice(0, -1));
      let model = call.receiverIsLocal ? null : models.get(key);
      const candidate = call.receiver || node.callee.object;
      const name = !model && collectionFor(unit, candidate);
      if (name) {
        const identity = unit.path + ':' + candidate.start;
        if (!native.has(identity)) native.set(identity, add(unit, candidate, 'mongo_collection', name));
        model = native.get(identity);
      }
      if (!model) continue;
      const op = add(unit, node, 'mongo_operation', method, { action: method });
      const ownedBy = localKey(unit, owner);
      if (!operations.has(ownedBy)) operations.set(ownedBy, []);
      operations.get(ownedBy).push(op);
      edge(op, model, 'targets_data');
    }
  }
  const scopedCalls = new Map();
  for(const endpoint of express.endpoints){
    if(!endpoint.scoped)continue;
    if(endpoint.scoped.instance){
      const steps=[];
      const dbOps=[];
      const visited=new Set();
      const walkDi=(inst,methodKey,curFnKey,depth=0)=>{
        if(!inst||!curFnKey||depth>6)return;
        const visitToken=inst.classKey+':'+curFnKey;
        if(visited.has(visitToken))return;
        visited.add(visitToken);
        const def=sourceLocationForKey(context,curFnKey);
        if(!def)return;
        for(const call of def.unit.calls){
          if(call.owner!==def.name)continue;
          const callee=partsOf(call.node.callee);
          if(callee.length>=3&&callee[0]==='this'){
            const fieldBinding=inst.fields.get(callee[1]);
            const memberName=callee.at(-1);
            if(fieldBinding?.kind==='instance'){
              const nextFound=findClassMethod(context,fieldBinding.instance.unit,fieldBinding.instance.name,callee[2]);
              if(nextFound){
                steps.push({from:curFnKey,target:nextFound.handler,unit:def.unit,node:call.node});
                walkDi(fieldBinding.instance,callee[2],nextFound.handler,depth+1);
              }
            }else if(fieldBinding?.kind==='ref'&&OPERATIONS.has(memberName)){
              const model=models.get(fieldBinding.key);
              if(model){
                const op=add(def.unit,call.node,'mongo_operation',memberName,{action:memberName},'inferred',fieldBinding.key);
                edge(op,model,'targets_data','inferred');
                dbOps.push({op,opOwner:curFnKey});
              }
            }
          }else{
            const directRef=reference(context,def.unit,callee.slice(0,-1));
            const memberName=callee.at(-1);
            if(OPERATIONS.has(memberName)&&models.has(directRef)){
              const op=add(def.unit,call.node,'mongo_operation',memberName,{action:memberName},'inferred',directRef);
              edge(op,models.get(directRef),'targets_data','inferred');
              dbOps.push({op,opOwner:curFnKey});
            }
          }
        }
      };
      walkDi(endpoint.scoped.instance,endpoint.handler.split('.').at(-1),endpoint.handler,0);
      if(steps.length)scopedCalls.set(endpoint.id,steps);
      if(dbOps.length){
        scopedOperations.set(endpoint.id,dbOps.map(d=>d.op));
        const lastOpOwner=dbOps[0].opOwner;
        if(!operations.has(lastOpOwner))operations.set(lastOpOwner,[]);
        for(const d of dbOps)if(!operations.get(lastOpOwner).includes(d.op))operations.get(lastOpOwner).push(d.op);
        continue;
      }
    }
    const model=models.get(endpoint.scoped.modelKey);
    const definition=sourceLocationForKey(context,endpoint.handler);
    if(!definition||!model)continue;
    const matches=[];
    for(const call of definition.unit.calls){
      if(call.owner!==definition.name)continue;
      const callee=partsOf(call.node.callee);
      const built=call.node.callee.object;
      const name=callee.at(-1);
      const receiver=callee.slice(0,-1).join('.');
      if(!OPERATIONS.has(name)||!(receiver==='this.model'||
        name==='save'&&built?.type==='NewExpression'&&partsOf(built.callee).join('.')==='this.model'))continue;
      const op=add(definition.unit,call.node,'mongo_operation',name,{action:name},'inferred',endpoint.scoped.modelKey);
      edge(op,model,'targets_data','inferred');
      matches.push(op);
    }
    if(matches.length)scopedOperations.set(endpoint.id,matches);
  }
  return { models, operations, connections, scopedOperations, scopedCalls };
}

module.exports = { extractExpress, extractDatabase, sourceLocationForKey };
