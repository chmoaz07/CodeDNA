
const path = require('node:path').posix;
const { property, textOf, nameOf, viteConfigObject } = require('./context');
const { urlPart } = require('./frontend');

function candidatesFor(context, express, front) {
  const scopes = new Map();
  for (const unit of context.units.values()) {
    const scope = context.packageFor(unit.path);
    const record = (prefix, target, rewrite) => {
      const host = urlPart(target);
      if (typeof prefix !== 'string' || !/^\/[\w/-]*$/.test(prefix) || !host || host.origin === 'relative') return;
      if (!scopes.has(scope)) scopes.set(scope, []);
      scopes.get(scope).push({ prefix, host, rewrite });
    };
    if (unit.status === 'parsed' && /^vite\.config\./.test(path.basename(unit.path))) {
      const configObj = viteConfigObject(unit);
      for (const entry of property(property(configObj, 'server'), 'proxy')?.properties || []) {
        if (entry.type !== 'ObjectProperty' || entry.computed) continue;
        const target = entry.value.type === 'StringLiteral' ? entry.value : property(entry.value, 'target');
        record(nameOf(entry.key), textOf(context, unit, target), Boolean(property(entry.value, 'rewrite')));
      }
    }
    if (/^proxy(?:\.conf)?\.json$/i.test(path.basename(unit.path))) {
      const angular = context.units.get(path.join(scope === '.' ? '' : scope, 'angular.json'));
      let configured=false;
      try{
        const config=JSON.parse(angular?.text||'{}');
        configured=Object.values(config.projects||{}).some(project=>{
          const serve=(project.architect||project.targets)?.serve;
          return [serve?.options,...Object.values(serve?.configurations||{})]
            .some(options=>options?.proxyConfig===path.relative(scope,unit.path)||options?.proxyConfig==='./'+path.relative(scope,unit.path));
        });
      }catch{}
      if(!configured)continue;
      try {
        for (const [key, value] of Object.entries(JSON.parse(unit.text))) {
          const rewrite=value?.pathRewrite;
          const simple=rewrite&&Object.keys(rewrite).length===1&&Object.hasOwn(rewrite,'^'+key)&&
            /^\/?[\w/-]*$/.test(rewrite['^'+key]);
          record(key, typeof value === 'string' ? value : value?.target, simple?rewrite['^'+key]:Boolean(rewrite));
        }
      } catch {}
    }
  }
  for (const [scope, { json }] of context.packages) {
    const host = typeof json.proxy === 'string' && urlPart(json.proxy);
    const deps = json.dependencies || {};
    const frontendPkg = ['react', 'react-dom', 'react-scripts', '@angular/core', 'vite'].some((d) => Object.hasOwn(deps, d));
    if (host?.origin === 'local' && frontendPkg && !Object.hasOwn(deps, 'express') && !scopes.has(scope)) {
      scopes.set(scope, [{ prefix: '/', host, rewrite: false }]);
    }
  }
  const fronts = new Set([...front.frameworks.values()].map((entry) => entry.package));
  const apps = [...express.instances.values()].filter(({ kind }) => kind === 'express_app');
  return (request, scope) => {
    if (!request.target || request.target.origin === 'external') return [];
    
    const proxy = (scopes.get(scope) || []).filter(({ prefix }) =>
      request.target.path === prefix || request.target.path.startsWith(prefix.replace(/\/$/, '') + '/'));
    const rewrite=proxy.length===1?proxy[0].rewrite:null;
    const effective=typeof rewrite==='string'?(rewrite+request.target.path.slice(proxy[0].prefix.length)||'/'):request.target.path;
    const segments=effective.split('/');
    return express.endpoints.filter((entry) => {
      const route = entry.endpoint.split('/');
      if (entry.method !== request.verb || route.length !== segments.length ||
        !route.every((part, index) => part.startsWith(':') ? Boolean(segments[index]) : part === segments[index])) return false;
      const app = express.instances.get(entry.app);
      const singleAppScope = apps.length === 1 && fronts.size === 1 && app.ports.size === 0;
      if (request.target.origin === 'local') return app.ports.has(request.target.port) || singleAppScope;
      if (proxy.length) {
        return proxy.length === 1 && proxy[0].rewrite !== true && proxy[0].host.origin === 'local' &&
          proxy[0].host.path === '/' && (app.ports.has(proxy[0].host.port) || singleAppScope);
      }
      if (entry.appPackage === scope && context.packages.has(scope)) return true;
      if (request.target.configuredOrigin && fronts.size === 1 && apps.length === 1) return true;
      if (singleAppScope) return true;
      return context.workspaceMembers.has(scope) && context.workspaceMembers.has(entry.appPackage) &&
        fronts.size === 1 && apps.length === 1;
    });
  };
}

module.exports = { candidatesFor };
