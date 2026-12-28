const { analyze } = require('../services/ProjectIntelligence/analyzer');
const { intakeLimits } = require('../services/ProjectIntelligence/policy');
const { explain } = require('../services/Reasoning/explanation');
const { buildBrief, validateOutput } = require('../services/Reasoning/projectUnderstanding');
const { catalogue, limitedReady, limitedCatalogue, prepare } = require('../services/VivaV3/questions');
const { blueprint } = require('../services/VivaV3/blueprint');
const { validateAnswer } = require('../services/VivaV3/answers');
const { toZip } = require('./fixtures/phase1/projects');

const run = async (files) => {
  const { quality, ...result } = await analyze(toZip(files), { type: 'zip' }, intakeLimits({}), () => {}, undefined, { quality: true });
  return { result, quality };
};

describe('Explainable AI grounding, workflow naming, strict quote checks & evidence-limited pathway', () => {
  const shopPulseFiles = {
    'package.json': JSON.stringify({ name: 'shop-pulse', private: true }),
    'client/package.json': JSON.stringify({ name: 'shop-ui', dependencies: { react: '^18', 'react-dom': '^18', axios: '^1' } }),
    'client/vite.config.js': "import { defineConfig } from 'vite'; export default defineConfig({ server: { proxy: { '/api': 'http://localhost:4101' } } });",
    'client/src/App.jsx': `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import axios from 'axios';
      const api = axios.create({ baseURL: '/api' });
      export function StorefrontApp() {
        const loadCatalog = () => api.get('/products');
        const loadMyOrders = () => api.get('/orders');
        const submitOrder = async () => { await api.post('/orders', { productId: '1', quantity: 1 }); return loadMyOrders(); };
        return <div><button onClick={loadCatalog}>Browse</button><form onSubmit={submitOrder}><button>Order</button></form></div>;
      }
      createRoot(document.getElementById('root')).render(<StorefrontApp />);
    `,
    'server/package.json': JSON.stringify({ name: 'shop-api', dependencies: { express: '^4.18.2', mongoose: '^8.0.0' } }),
    'server/models/Product.js': "const mongoose = require('mongoose'); module.exports = mongoose.model('Product', new mongoose.Schema({ name: String, stock: Number }));",
    'server/models/Order.js': "const mongoose = require('mongoose'); module.exports = mongoose.model('Order', new mongoose.Schema({ productId: String, quantity: Number }));",
    'server/controllers/productController.js': `
      const Product = require('../models/Product');
      exports.listProducts = async (_req, res) => res.json(await Product.find({}));
      exports.searchProductsByCategory = async (req, res) => res.json(await Product.find(req.query));
    `,
    'server/controllers/orderController.js': `
      const Product = require('../models/Product');
      const Order = require('../models/Order');
      exports.listMyOrders = async (_req, res) => res.json(await Order.find({}));
      exports.createOrder = async (req, res) => {
        const item = await Product.findById(req.body.productId);
        if (!item) return res.status(404).json({ error: 'Not found' });
        const order = await Order.create(req.body);
        return res.status(201).json(order);
      };
    `,
    'server/index.js': `
      const express = require('express');
      const mongoose = require('mongoose');
      const { listProducts, searchProductsByCategory } = require('./controllers/productController');
      const { listMyOrders, createOrder } = require('./controllers/orderController');
      const app = express();
      app.get('/api/products', listProducts);
      app.get('/api/products/search', searchProductsByCategory);
      app.get('/api/orders', listMyOrders);
      app.post('/api/orders', createOrder);
      mongoose.connect(process.env.MONGO_URI);
      app.listen(4101);
    `
  };

  test('names POST /api/orders after Order mutation rather than Product lookup, and covers all workflows in viva', async () => {
    const job = await run(shopPulseFiles);
    const explained = explain(job);
    const postOrder = explained.project.features.find((f) => f.title === 'POST /api/orders');
    expect(postOrder.activity).toBe('save order records');

    const cat = catalogue(job);
    const postFeature = cat.features.find((f) => f.method === 'POST');
    expect(postFeature.title).toBe('saving orders');
    expect(postFeature.subject).toBe('order');

    const slots = blueprint(cat);
    const flowIds = new Set(slots.map((s) => s.feature.id));
    expect(flowIds.size).toBe(3);

    // Build brief and reject hallucinated Admin role when no admin evidence exists
    const meta = buildBrief(job.result, job.quality, 'ShopPulse Campus Store');
    expect(meta.hasAdminEvidence).toBe(false);
    const withSec03 = buildBrief(job.result, {
      ...job.quality,
      findings: [
        ...(job.quality.findings || []),
        { findingId: 'qf_sec03_demo', ruleId: 'SEC-03', title: 'Authorization evidence', outcome: 'OBSERVED_CONTROL', severity: 'INFORMATIONAL', evidenceStrength: 'DIRECT', description: 'An ownership or role predicate check appears before the operation.' }
      ]
    }, 'ShopPulse Campus Store');
    expect(withSec03.hasAdminEvidence).toBe(false);
    const sec04 = meta.brief.findings.find((f) => f.ruleId === 'SEC-04');
    expect(sec04.handler).toBe('searchProductsByCategory');
    expect(sec04.relatedFlowIds).not.toContain(postOrder.id);

    const wf0 = meta.brief.workflows[0];
    const basePayload = {
      projectPurpose: 'ShopPulse Campus Store enables shoppers to browse products and place orders.',
      targetUsers: [{ role: 'Store Administrator', evidenceIds: [wf0.id] }],
      architectureNarrative: 'React communicates with Express API endpoints backed by Mongoose models for Product and Order.',
      technologyRoles: [{ name: 'MongoDB / Mongoose', role: 'Stores Product and Order collections.', evidenceIds: [wf0.id] }],
      featureHighlights: [{ flowId: wf0.id, plainTitle: 'Place Order', explanation: 'Submits order and persists Order document.', limitations: [] }],
      keyStrengths: [{ title: 'Layered API', explanation: 'Clear separation between React UI, Express controllers, and Mongoose.', evidenceIds: [wf0.id] }],
      reviewConcerns: [],
      nextActions: [{ text: 'Add input validation on product search query filters.', evidenceIds: [wf0.id] }],
      unverifiedClaims: ['Static AST analysis does not run runtime tests.']
    };
    expect(() => validateOutput(basePayload, meta)).toThrow(/ungroundedAdmin/);

    basePayload.targetUsers = [{ role: 'Campus Shopper', evidenceIds: [wf0.id] }];
    const validated = validateOutput(basePayload, meta);
    const withAi = explain(job, null, {
      understanding: { origin: 'GROQ_VALIDATED', schema: 'codedna.project-understanding/1', result: validated }
    });
    const mongoTech = withAi.project.technology.find((t) => t.name === 'MongoDB');
    expect(mongoTech.aiTailored).toBe(true);
    expect(mongoTech.role).toBe('Stores Product and Order collections.');
    expect(mongoTech.basis).toBe('GROQ_VALIDATED');
  });

  test('never surfaces private free-tier error reason on PUBLIC_AUTHORIZED projects', async () => {
    const job = await run(shopPulseFiles);
    const out = explain(job, null, {
      providerStatus: { state: 'CONFIGURED_UNVERIFIED', provider: 'google-gemini', model: 'gemini-3.5-flash-lite', tier: 'free', ordinaryPermitted: false, reason: 'FREE_TIER_SYNTHETIC_OR_PUBLIC_ONLY' },
      automation: { classification: 'PUBLIC_AUTHORIZED', state: 'LIMITED', reason: 'SOURCE_EVIDENCE' }
    });
    expect(out.providerInfo.reason).toBe('SOURCE_EVIDENCE');
    expect(out.providerInfo.classification).toBe('PUBLIC_AUTHORIZED');
  });

  test('rejects distorted non-contiguous ellipsis quotes crossing negations or sentence boundaries', () => {
    const q = {
      questionId: 'vq_' + 'a'.repeat(24),
      criterionId: 'DU-03',
      concepts: [{ id: 'request', essential: true, description: 'Sends POST API request', evidenceIds: ['ev_' + 'b'.repeat(24)] }],
      anchors: ['n/a', 'n/a', 'n/a', 'n/a', 'complete']
    };
    const makeOut = (quote) => ({
      questionId: q.questionId,
      criterionId: q.criterionId,
      proposedLevel: 4,
      concepts: [{ id: 'request', status: 'DEMONSTRATED', quote, evidenceIds: ['ev_' + 'b'.repeat(24)] }],
      explanation: 'Checks exact quotation boundaries.',
      clarificationTarget: null
    });

    const expectInvalidQuote = (text, quote) => {
      let caught = null;
      try { validateAnswer(q, text, null, makeOut(quote)); } catch (err) { caught = err; }
      expect(caught).toBeTruthy();
      expect(caught.validationReason).toBe('INVALID_QUOTE');
    };

    const crossedSentence = 'The frontend does not send an HTTP request here. In fact Express saves everything differently.';
    expectInvalidQuote(crossedSentence, 'The frontend ... Express saves');

    const skippedNegation = 'The client submits form state and never triggers an Express API endpoint.';
    expectInvalidQuote(skippedNegation, 'submits form state ... triggers an Express API');

    const tripleStitch = 'Part one is valid here then middle part also sits in the text and end part matches.';
    expectInvalidQuote(tripleStitch, 'Part one ... middle part ... end part');
  });

  test('supports evidence-limited 5-question viva preparation on partial repos without granting standardized readiness', async () => {
    const partial = await run({
      'client/package.json': JSON.stringify({ dependencies: { react: '^18', axios: '^1' } }),
      'client/src/App.jsx': `
        import React from 'react';
        import axios from 'axios';
        export function NotesApp() {
          const load = () => axios.get('/api/notes');
          return <button onClick={load}>Load Notes</button>;
        }
      `,
      'server/package.json': JSON.stringify({ dependencies: { express: '^4.18.2' } }),
      'server/index.js': `
        const express = require('express');
        const app = express();
        app.get('/api/notes', (_req, res) => res.json([]));
        app.listen(5000);
      `
    });
    expect(limitedReady(partial.result, partial.quality)).toBe(true);
    const limCat = limitedCatalogue(partial);
    expect(limCat.mode).toBe('EVIDENCE_LIMITED');
    const limPlan = await prepare(limCat, { run: async () => { throw new Error('local'); } }, false);
    expect(limPlan.mode).toBe('EVIDENCE_LIMITED');
    expect(limPlan.questions).toHaveLength(5);
    expect(limPlan.limitations.some((l) => /non-standardized/i.test(l))).toBe(true);
  });
});
