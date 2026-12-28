const { analyze } = require('../services/ProjectIntelligence/analyzer');
const { intakeLimits } = require('../services/ProjectIntelligence/policy');
const { visual } = require('../services/Reasoning/visual');
const { retrieve } = require('../services/Reasoning/evidenceRetrieval');
const { assertQuality } = require('../services/ProjectQuality/contract');
const { corpus, toZip } = require('./fixtures/phase2-corpus/projects');
const annotations = require('./fixtures/phase2-corpus/annotations.json');

const run = (files) => analyze(toZip(files), { type: 'zip' }, intakeLimits({}), () => {}, undefined, { quality: true });

describe('Phase 02 Static Intelligence: Axios Env, Nested Express Middleware, Multi-Hop DI, TS Aliases & MEAN', () => {
  test.each(Object.entries(annotations))('corpus snapshot %s matches expected compatibility, workflows, and zero fabricated links', async (id, spec) => {
    const result = await run(corpus[id]);
    expect(result.compatibility.status).toBe(spec.status);
    expect(result.compatibility.stack).toBe(spec.stack);
    expect(() => assertQuality(result.quality, result)).not.toThrow();

    const ents = new Map(result.entities.map((e) => [e.id, e]));
    const norm = (s) => String(s || '').replace(/:[A-Za-z0-9_]+/g, ':dynamic').replace(/\/+$/, '');
    const flowNorm = (n) => {
      const [m, p] = String(n || '').split(/\s+/);
      return p ? `${m.toUpperCase()} ${norm(p)}` : String(n || '');
    };

    for (const wf of spec.workflows || []) {
      const targetKey = `${wf.method} ${norm(wf.path)}`;
      const matched = result.featureFlows.filter((f) => flowNorm(f.name) === targetKey && f.status === wf.status);
      expect(matched.length).toBeGreaterThanOrEqual(1);
      const hasKinds = matched.some((f) => {
        const kinds = new Set(f.evidenceIds.map((eid) => ents.get(eid)?.kind));
        return (wf.requiredKinds || []).every((k) => kinds.has(k));
      });
      expect(hasKinds).toBe(true);
    }

    if (spec.forbidAnyResolvedWorkflow) {
      expect(result.featureFlows.filter((f) => f.status === 'RESOLVED')).toHaveLength(0);
    }
    if (spec.forbidEndpointMatches) {
      expect(result.relationships.filter((r) => r.type === 'matches_endpoint')).toHaveLength(0);
    }

    const observedTriples = new Set(result.relationships.map((r) => `${ents.get(r.from)?.kind}|${r.type}|${ents.get(r.to)?.kind}`));
    for (const [f, t, to] of spec.relations || []) {
      expect(observedTriples.has(`${f}|${t}|${to}`)).toBe(true);
    }
  });

  test('does not invent targets for unknown dynamic Axios baseURL variables and keeps Visual/Retrieval consumers compatible', async () => {
    const dynamicBaseFiles = {
      'client/package.json': JSON.stringify({ name: 'dyn-ui', dependencies: { react: '18', axios: '1' } }),
      'client/src/App.jsx': `
        import React from 'react';
        import axios from 'axios';
        const client = axios.create({ baseURL: computeMysteryOrigin() });
        export function App() {
          const send = () => client.post('/api/orders', {});
          return <button onClick={send}>Send</button>;
        }
      `,
      'server/package.json': JSON.stringify({ name: 'dyn-api', dependencies: { express: '4', mongoose: '8' } }),
      'server/index.js': `
        const express = require('express');
        const mongoose = require('mongoose');
        const Order = mongoose.model('Order', new mongoose.Schema({ ok: Boolean }));
        const app = express();
        app.post('/api/orders', async (req, res) => res.json(await Order.create(req.body)));
      `
    };
    const res = await run(dynamicBaseFiles);
    expect(res.featureFlows.some((f) => f.status === 'RESOLVED')).toBe(false);
    expect(res.relationships.filter((r) => r.type === 'matches_endpoint')).toHaveLength(0);

    // Consumer compatibility across layered c04, c06, and c08
    for (const id of ['c04-layered-di-service-repo', 'c06-env-axios-nested-middleware', 'c08-mean-modern-signals-rx']) {
      const r = await run(corpus[id]);
      const arch = visual(r, { mode: 'architecture', page: 0 });
      const list = visual(r, { mode: 'features', page: 0 });
      const feat = visual(r, { mode: 'feature', feature: list.items[0].id, page: 0 });
      expect(arch.nodes.length).toBeGreaterThan(0);
      expect(feat.nodes.length).toBeGreaterThan(0);
      expect(feat.edges.length).toBeGreaterThan(0);
      expect(() => retrieve(r, r.quality, 'project', null, 'PUBLIC_AUTHORIZED')).not.toThrow();
    }
  });

  test('isolates parameterized DI repositories per route and terminates safely on cyclic imports, cyclic DI, TS alias escapes, and hostile configs', async () => {
    const isolatedAndHostile = {
      'tsconfig.json': JSON.stringify({
        compilerOptions: {
          baseUrl: '.',
          paths: { '@escape/*': ['../../../etc/*'], '@safe/*': ['server/safe/*'] }
        }
      }),
      'client/vite.config.js': `
        // Never executed! Would throw if run.
        (function(){ process.exit(1); })();
        export default {
          resolve: { alias: { '@outside': '../../../secret' } },
          server: { proxy: { '/api': 'http://127.0.0.1:4999' } }
        };
      `,
      'client/package.json': JSON.stringify({ name: 'ui', dependencies: { react: '18', axios: '1' } }),
      'client/App.jsx': `
        import React from 'react';
        import axios from 'axios';
        import '@escape/passwd';
        import '@outside/shadow';
        export function App() {
          const buy = () => axios.post('/api/orders', {});
          const reg = () => axios.post('/api/users', {});
          return <div><button onClick={buy}>Buy</button><button onClick={reg}>User</button></div>;
        }
      `,
      'server/package.json': JSON.stringify({ name: 'api', dependencies: { express: '4', mongoose: '8' } }),
      'server/a.js': "const b = require('./b'); exports.ping = () => b.pong();",
      'server/b.js': "const a = require('./a'); exports.pong = () => a.ping();",
      'server/cyclicDi.js': `
        class NodeA { constructor(b) { this.b = b; } run() { return this.b?.run?.(); } }
        class NodeB { constructor(a) { this.a = a; } run() { return this.a?.run?.(); } }
        const a = new NodeA(null);
        const b = new NodeB(a);
        module.exports = { a, b };
      `,
      'server/models.js': `
        const mongoose = require('mongoose');
        const Order = mongoose.model('Order', new mongoose.Schema({ n: Number }));
        const User = mongoose.model('User', new mongoose.Schema({ email: String }));
        module.exports = { Order, User };
      `,
      'server/repo.js': `
        class GenericRepo {
          constructor(model) { this.entity = model; }
          async saveDoc(payload) { return this.entity.create(payload); }
        }
        class CrudController {
          constructor(repo) { this.repo = repo; }
          async create(req, res) { res.json(await this.repo.saveDoc(req.body)); }
        }
        module.exports = { GenericRepo, CrudController };
      `,
      'server/index.js': `
        const express = require('express');
        const mongoose = require('mongoose');
        const { ping } = require('./a');
        const { Order, User } = require('./models');
        const { GenericRepo, CrudController } = require('./repo');
        const orderCtrl = new CrudController(new GenericRepo(Order));
        const userCtrl = new CrudController(new GenericRepo(User));
        const app = express();
        app.post('/api/orders', orderCtrl.create.bind(orderCtrl));
        app.post('/api/users', userCtrl.create.bind(userCtrl));
        app.listen(4999);
      `
    };

    const result = await run(isolatedAndHostile);
    expect(result.compatibility.status).toBe('SUPPORTED');
    const ents = new Map(result.entities.map((e) => [e.id, e]));
    const orderFlow = result.featureFlows.find((f) => f.name === 'POST /api/orders');
    const userFlow = result.featureFlows.find((f) => f.name === 'POST /api/users');
    expect(orderFlow.status).toBe('RESOLVED');
    expect(userFlow.status).toBe('RESOLVED');

    const orderModels = orderFlow.evidenceIds.map((id) => ents.get(id)).filter((e) => e?.kind === 'mongoose_model').map((e) => e.symbol);
    const userModels = userFlow.evidenceIds.map((id) => ents.get(id)).filter((e) => e?.kind === 'mongoose_model').map((e) => e.symbol);
    expect(orderModels).toEqual(['Order']);
    expect(userModels).toEqual(['User']);

    // Cyclic imports caught accurately by ARC-01 without infinite loop
    const arc01 = result.quality.ruleResults.find((r) => r.ruleId === 'ARC-01');
    expect(arc01.outcome).toBe('ISSUE_DETECTED');
  });
});
