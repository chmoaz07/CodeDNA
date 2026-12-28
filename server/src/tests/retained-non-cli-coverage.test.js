const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { analyze } = require('../services/ProjectIntelligence/analyzer');
const { intakeLimits } = require('../services/ProjectIntelligence/policy');
const { classifyTopicFamily } = require('../services/EvaluatorAgent/dynamicViva');
const { summary: synthSummary } = require('../services/VivaV3/synthesis');
const { explain } = require('../services/Reasoning/explanation');
const { render: printRender } = require('../services/Reports/print');
const { validatePrivacyContext } = require('../services/Reasoning/privacyPolicy');
const { buildBrief, buildEnrichedBrief, CONTEXT_VERSION_ENRICHED } = require('../services/Reasoning/projectUnderstanding');
const { retrieveEnriched } = require('../services/Reasoning/evidenceRetrieval');

function buildZip(files) {
  const entries = Object.entries(files).map(([name, content]) => ({
    name: Buffer.from(name, 'utf8'),
    data: Buffer.from(content, 'utf8')
  }));
  function crc32(buf) {
    let crc = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      crc ^= buf[i];
      for (let j = 0; j < 8; j++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
    return (crc ^ 0xffffffff) >>> 0;
  }
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const comp = zlib.deflateRawSync(data);
    const crc = crc32(data);
    const local = Buffer.alloc(30 + name.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    name.copy(local, 30);
    locals.push(local, comp);
    const cen = Buffer.alloc(46 + name.length);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(8, 10);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(comp.length, 20);
    cen.writeUInt32LE(data.length, 24);
    cen.writeUInt16LE(name.length, 28);
    cen.writeUInt32LE(offset, 42);
    name.copy(cen, 46);
    centrals.push(cen);
    offset += local.length + comp.length;
  }
  const cenBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cenBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cenBuf, eocd]);
}

describe('Retained Non-CLI Regression Coverage (relocated from retired Helium/5B-X suites)', () => {
  test('1. Generalized React Context + useContext linking resolves Expense Tracker-style MERN flows end-to-end', async () => {
    const zip = buildZip({
      'package.json': JSON.stringify({ name: 'ctx-mern', dependencies: { express: '^4.18.0', mongoose: '^8.0.0' } }),
      'server.js': `
        const express = require('express');
        const mongoose = require('mongoose');
        const txRoutes = require('./routes/items');
        const app = express();
        app.use(express.json());
        mongoose.connect(process.env.MONGO_URI);
        app.use('/api/v1/items', txRoutes);
        app.listen(5000);
      `,
      'models/Item.js': `
        const mongoose = require('mongoose');
        const ItemSchema = new mongoose.Schema({ label: String, value: Number });
        module.exports = mongoose.model('Item', ItemSchema);
      `,
      'controllers/items.js': `
        const Item = require('../models/Item');
        exports.listItems = async (req, res) => { const data = await Item.find(); return res.json({ data }); };
        exports.createItem = async (req, res) => { const data = await Item.create(req.body); return res.status(201).json({ data }); };
        exports.removeItem = async (req, res) => { await Item.findByIdAndDelete(req.params.id); return res.json({ ok: true }); };
      `,
      'routes/items.js': `
        const express = require('express');
        const router = express.Router();
        const { listItems, createItem, removeItem } = require('../controllers/items');
        router.route('/').get(listItems).post(createItem);
        router.route('/:id').delete(removeItem);
        module.exports = router;
      `,
      'client/package.json': JSON.stringify({ name: 'ctx-client', proxy: 'http://localhost:5000', dependencies: { react: '^18.0.0', axios: '^1.6.0' } }),
      'client/src/context/StoreState.js': `
        import React, { createContext, useReducer } from 'react';
        import axios from 'axios';
        const initialState = { items: [] };
        export const StoreContext = createContext(initialState);
        export const StoreProvider = ({ children }) => {
          const [state, dispatch] = useReducer((s) => s, initialState);
          async function fetchItems() { await axios.get('/api/v1/items'); dispatch({ type: 'SET' }); }
          async function addItem(payload) { await axios.post('/api/v1/items', payload); dispatch({ type: 'ADD' }); }
          async function deleteItem(id) { await axios.delete(\`/api/v1/items/\${id}\`); dispatch({ type: 'DEL' }); }
          return <StoreContext.Provider value={{ items: state.items, fetchItems, addItem, deleteItem }}>{children}</StoreContext.Provider>;
        };
      `,
      'client/src/components/ItemList.js': `
        import React, { useContext, useEffect } from 'react';
        import { StoreContext } from '../context/StoreState';
        export const ItemList = () => {
          const { items, fetchItems } = useContext(StoreContext);
          useEffect(() => { fetchItems(); }, []);
          return <ul>{items.map((x) => <li key={x._id}>{x.label}</li>)}</ul>;
        };
      `,
      'client/src/components/AddItem.js': `
        import React, { useContext, useState } from 'react';
        import { StoreContext } from '../context/StoreState';
        export const AddItem = () => {
          const { addItem } = useContext(StoreContext);
          const [label, setLabel] = useState('');
          const onSubmit = (e) => { e.preventDefault(); addItem({ label }); };
          return <form onSubmit={onSubmit}><input value={label} onChange={(e) => setLabel(e.target.value)} /></form>;
        };
      `,
      'client/src/components/ItemRow.js': `
        import React, { useContext } from 'react';
        import { StoreContext } from '../context/StoreState';
        export const ItemRow = ({ item }) => {
          const store = useContext(StoreContext);
          return <button onClick={() => store.deleteItem(item._id)}>Delete</button>;
        };
      `
    });
    const result = await analyze(zip, { type: 'zip' }, intakeLimits({}), () => {}, undefined, { quality: true, excerpts: false });
    expect(result.compatibility.status).toBe('SUPPORTED');
    expect(result.coverage.flows.RESOLVED).toBe(3);
    expect(result.featureFlows.every((f) => f.status === 'RESOLVED' && Boolean(f.frontend))).toBe(true);
  });

  test('2. React Context linker rejects ambiguous provider keys, lexical shadowing, and unrelated sibling functions', async () => {
    const zip = buildZip({
      'package.json': JSON.stringify({ name: 'ctx-neg', dependencies: { express: '^4.18.0', mongoose: '^8.0.0' } }),
      'server.js': `
        const express = require('express');
        const mongoose = require('mongoose');
        const Item = require('./models/Item');
        const app = express();
        mongoose.connect(process.env.MONGO_URI);
        app.post('/api/items', async (req, res) => { await Item.create(req.body); res.json({ ok: true }); });
        app.listen(5000);
      `,
      'models/Item.js': `
        const mongoose = require('mongoose');
        module.exports = mongoose.model('Item', new mongoose.Schema({ name: String }));
      `,
      'client/package.json': JSON.stringify({ name: 'ctx-neg-client', proxy: 'http://localhost:5000', dependencies: { react: '^18.0.0', axios: '^1.6.0' } }),
      'client/src/context/AmbigCtx.js': `
        import React, { createContext } from 'react';
        import axios from 'axios';
        export const AmbigContext = createContext({});
        export const ProviderA = ({ children }) => {
          async function saveOne() { await axios.post('/api/items', { a: 1 }); }
          return <AmbigContext.Provider value={{ save: saveOne }}>{children}</AmbigContext.Provider>;
        };
        export const ProviderB = ({ children }) => {
          async function saveTwo() { await axios.post('/api/items', { b: 2 }); }
          return <AmbigContext.Provider value={{ save: saveTwo }}>{children}</AmbigContext.Provider>;
        };
      `,
      'client/src/components/UnrelatedSibling.js': `
        import React, { useContext } from 'react';
        import { AmbigContext } from '../context/AmbigCtx';
        export const Consumer = () => {
          const { save } = useContext(AmbigContext);
          return <button onClick={() => save()}>Save</button>;
        };
        export const Sibling = () => {
          const save = () => 1;
          return <button onClick={() => save()}>Local</button>;
        };
      `
    });
    const result = await analyze(zip, { type: 'zip' }, intakeLimits({}), () => {}, undefined, { quality: true, excerpts: false });
    expect(result.coverage.flows.RESOLVED).toBe(0);
    expect(result.featureFlows.every((f) => !f.frontend)).toBe(true);
  });

  test('3. Topic-family classifier precedence, historical provenance display, synthesis wording, and print/7 labels', () => {
    expect(classifyTopicFamily('Why can an unauthenticated visitor browse products while order history requires signing in?', 'DU-01', { label: 'products' })).toBe('auth_middleware');
    expect(classifyTopicFamily('What prevents a signed-in account without the customer role from reading orders?', 'DU-03', { label: 'orders' })).toBe('rbac_authorization');
    expect(classifyTopicFamily('In Express 4, what happens if an async product query throws an error and never forwards it to the global error handler?', 'DU-05', { label: 'products' })).toBe('async_error_handling');
    expect(classifyTopicFamily('Why does the Order schema store productTitle and total?', 'DU-02', { label: 'orders' })).toBe('schema_design');
    expect(classifyTopicFamily('If customers accumulate thousands of orders, what risks arise without pagination?', 'DU-05', { label: 'orders' })).toBe('pagination_scale');
    expect(classifyTopicFamily('Which malformed request fields should be rejected with bad request status?', 'DU-04', { label: 'orders' })).toBe('input_validation');

    const synth = synthSummary({
      phase: 'APPROVED',
      privacy: { mode: 'SYNTHETIC_TEST', participantAllowed: true },
      plan: { questions: [{ questionId: 'vq_1', criterionId: 'DU-01', sequence: 1, featureId: 'f1', concepts: [{ id: 'custom_concept', description: 'Explains userId order isolation.' }] }] },
      catalogue: { features: [] },
      answers: [{ kind: 'CORE', coreIndex: 0, questionId: 'vq_1', disposition: 'COMMITTED', assessment: { origin: 'ANTIGRAVITY_HELIUM', status: 'PROVISIONAL', proposedLevel: 4, assessmentExplanation: 'Clear.', concepts: [{ id: 'custom_concept', status: 'DEMONSTRATED' }] } }]
    }, [{ criterionId: 'DU-01', proposedLevel: 4, approvedLevel: 4, latestReview: { action: 'CONFIRM' } }], { config: () => ({ enabled: true }) }, {});
    const joinedDetails = synth.competency.narrative.details.join(' ');
    expect(joinedDetails).toContain('Helium returned numeric recommendations for 1 of 1 core questions.');
    expect(joinedDetails).not.toContain('experimental');
    expect(joinedDetails).not.toContain('the linked workflow');
    expect(joinedDetails).toContain('explains userId order isolation');

    const snap = 'snap_' + 'a'.repeat(64);
    const explained = explain(
      {
        result: { snapshotId: snap, analyzerVersion: 'test/1', entities: [], relationships: [], featureFlows: [], topology: { packages: [] }, compatibility: { layers: {} }, coverage: { flows: { RESOLVED: 0, PARTIALLY_RESOLVED: 0, UNRESOLVED: 0 } }, limitations: [] },
        quality: { snapshotId: snap, analysisStatus: 'COMPLETE', engineVersion: 'test/1', ruleResults: [], findings: [], limitations: [] }
      },
      null,
      {
        understanding: { schema: 'codedna.project-understanding/1', result: { projectPurpose: 'Demo.', technologyRoles: [], featureHighlights: [], reviewConcerns: [], keyStrengths: [], unverifiedClaims: [], nextActions: [], targetUsers: [] } },
        understandingProcessing: { actualProvider: 'helium', model: 'gemini-helium-xhigh' }
      }
    );
    expect(explained.origin).toBe('ANTIGRAVITY_HELIUM_VALIDATED');

    const html = printRender({
      schema: 'codedna.assessment-report/6', issuedAt: '2026-12-26T00:00:00Z', reportId: 'rpt_h', revision: 1,
      policyVersion: 'codedna.report/6', rubricVersion: 'codedna.assessment-rubric/3.0.0', project: 'ShopPulse', participant: 'Student A',
      evidenceClass: 'SYNTHETIC_TEST', projectIntelligence: { stack: 'MERN' }, overview: { purpose: 'Demo.' },
      marks: { projectQuality: { subtotal: 40 }, developerUnderstanding: { subtotal: 45 }, total: 85 },
      snapshot: { approvedAt: '2026-12-26T00:00:00Z', snapshotId: snap, qualityRevision: 1, policies: { plan: 'codedna.viva-plan-dynamic/1' }, criteria: [{ id: 'DU-01', name: 'Project understanding', level: 4, marks: 10, decision: 'APPROVED' }] },
      quality: { findings: [], totalFindings: 0 }, limitations: ['Static analysis only.'],
      viva: { questions: [{ questionId: 'vq_1', question: 'Explain auth middleware.', evidenceIds: ['ev_1'] }] },
      explanation: {
        identity: { registration: 'SYN-01' },
        project: { summary: 'Demo.', origin: 'ANTIGRAVITY_HELIUM_VALIDATED', technology: [{ name: 'React', role: 'UI layer' }], workflows: [], qualityRules: [], qualitySummary: 'Strong.', unresolved: 0 },
        competency: {
          narrative: { overview: 'Good.', priority: 'Review.', details: [], holisticSummary: { status: 'VALIDATED_AI', origin: 'ANTIGRAVITY_HELIUM_VALIDATED', summary: 'Consistent.', domainStrengths: [], knowledgeGaps: [], architectureVsImplementation: 'Aligned.', flaggedInconsistencies: [], recommendations: ['Practice.'] } },
          questionRemarks: [{ questionId: 'vq_1', sequence: 1, origin: 'ANTIGRAVITY_HELIUM', state: 'PROVISIONAL', level: 4, clarification: null, observations: [], rationale: 'Clear.' }],
          demonstrated: [], gaps: []
        }
      }
    }, { keyId: 'kid_1', algorithm: 'Ed25519', signature: 'sig', digest: 'dig' }, { esc: (s) => String(s ?? ''), table: () => '', section: (t, b) => `<section><h2>${t}</h2>${b}</section>`, p: (t) => `<p>${t}</p>` }, 'codedna.print/7');
    expect(html).toContain('AI recommendation (Helium validated)');
    expect(html).toContain('Helium suggested level 4 of 4 (recommendation)');
    expect(html).toContain('Short-scope examination (1 questions');
  });

  test('4. Participant-bearing VIVA_SYNTHESIS is blocked on PUBLIC_AUTHORIZED free-tier policy', () => {
    const cfg = { provider: 'google-gemini', model: 'gemini-3.5-flash-lite', enabled: true, tier: 'free', zdr: false, ordinaryPermitted: false };
    expect(validatePrivacyContext({ classification: 'PUBLIC_AUTHORIZED', consent: true }, cfg, 'VIVA_SYNTHESIS').allowed).toBe(false);
    expect(validatePrivacyContext({ classification: 'AUTHORIZED_EVALUATION', consent: true }, cfg, 'VIVA_SYNTHESIS').allowed).toBe(false);
    expect(validatePrivacyContext({ classification: 'SYNTHETIC_TEST', consent: true }, cfg, 'VIVA_SYNTHESIS').allowed).toBe(true);
  });

  test('5. Enriched evidence profile retains 14 redacted excerpts and rich PQ context while compact stays intact', async () => {
    const demoZip = path.resolve(__dirname, '../../../docs/evidence/demo-backup/codedna-synthetic-mern-demo.zip');
    const parsedDemo = await analyze(fs.readFileSync(demoZip), { type: 'zip' }, intakeLimits({}), () => {}, undefined, { quality: true, excerpts: true });
    const compact = buildBrief(parsedDemo, parsedDemo.quality, 'ShopPulse', { sourceEvidence: parsedDemo.sourceEvidence });
    const enriched = buildEnrichedBrief(parsedDemo, parsedDemo.quality, 'ShopPulse', { sourceEvidence: parsedDemo.sourceEvidence });
    expect(compact.brief.redactedExcerpts.length).toBeLessThanOrEqual(4);
    expect(enriched.brief.redactedExcerpts.length).toBe(14);
    expect(enriched.brief.allFindings.length).toBe(parsedDemo.quality.findings.length);
    expect(enriched.brief.entityLocations.length).toBe(parsedDemo.entities.length);
    expect(enriched.brief.architectureRelationships.length).toBe(parsedDemo.relationships.length);
    expect(enriched.contextVersion).toBe(CONTEXT_VERSION_ENRICHED);

    const pq01 = retrieveEnriched(parsedDemo, parsedDemo.quality, 'criterion', 'PQ-01', 'SYNTHETIC_TEST', parsedDemo.sourceEvidence);
    expect(pq01.evidenceProfile).toBe('enriched');
    expect(pq01.redactedExcerpts.length).toBeGreaterThan(0);
    const pq03 = retrieveEnriched(parsedDemo, parsedDemo.quality, 'criterion', 'PQ-03', 'SYNTHETIC_TEST', parsedDemo.sourceEvidence);
    expect(pq03.evidenceProfile).toBe('enriched');
    expect(pq03.findingDetails.length).toBeGreaterThan(0);
    expect(pq03.redactedExcerpts.length).toBeGreaterThan(0);
  });
});
