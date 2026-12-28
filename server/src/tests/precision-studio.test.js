'use strict';

jest.mock('puppeteer', () => ({ launch: jest.fn() }));

const fs = require('node:fs');
const path = require('node:path');
const { buildDeveloperDna, buildProjectDna } = require('../services/Diagnostic/profile');
const { buildIndividualDiagnosticReport, renderDiagnosticHtml } = require('../services/Reports/diagnostic');
const { explain } = require('../services/Reasoning/explanation');
const { validateOutput: validateUnderstanding } = require('../services/Reasoning/projectUnderstanding');
const { intakeLimits } = require('../services/ProjectIntelligence/policy');
const { toZip } = require('./fixtures/phase1/projects');

const { analyze } = require('../services/ProjectIntelligence/analyzer');
describe('Precision Studio correctness & semantic closure', () => {
  test('UX-01: diagnostic route selects +sourceEvidence for exact understanding artifact digest', () => {
    const src = fs.readFileSync(path.join(__dirname, '../routes/v3Reports.routes.js'), 'utf8');
    expect(src).toMatch(/\.select\(['"]\+result \+quality \+sourceEvidence['"]\)/);
  });

  test('UX-03: participant app uses dynamic session.total and drops 50:50 mark wording', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../../client/src/participant/main.jsx'), 'utf8');
    expect(src).not.toMatch(/ten core/i);
    expect(src).not.toMatch(/50:50 mark/i);
    expect(src).toContain('session.total');
  });

  test('UX-05: buildDeveloperDna accounting strictly partitions all questions (Saad 10Q regression)', () => {
    const questions = Array.from({ length: 10 }, (_, idx) => ({
      questionId: `vq_${String(idx + 1).padStart(24, '0')}`,
      sequence: idx + 1,
      criterionId: `DU-0${Math.floor(idx / 2) + 1}`,
      difficulty: idx < 3 ? 'FOUNDATIONAL' : idx < 8 ? 'APPLIED' : 'ANALYTICAL',
      questionText: `Question ${idx + 1} about project flow?`,
      evidenceIds: ['ev_aaaaaaaaaaaaaaaaaaaaaaaa']
    }));
    const answers = questions.map((q, idx) => ({
      coreIndex: idx,
      kind: 'CORE',
      disposition: 'COMMITTED',
      text: `Answer ${idx + 1}`,
      assessment: idx === 7
        ? { origin: 'GEMINI', assessmentExplanation: 'Contradiction found.', concepts: [{ id: 'validation', status: 'CONTRADICTED', quote: 'client only', evidenceIds: ['ev_aaaaaaaaaaaaaaaaaaaaaaaa'] }] }
        : idx === 8
          ? { origin: 'GEMINI', assessmentExplanation: 'Unclear response.', concepts: [{ id: 'diagnostic', status: 'NOT_DEMONSTRATED', quote: null, evidenceIds: ['ev_aaaaaaaaaaaaaaaaaaaaaaaa'] }] }
          : { origin: 'GEMINI', assessmentExplanation: 'Clear explanation.', concepts: [{ id: 'core', status: 'DEMONSTRATED', quote: 'explained cleanly', evidenceIds: ['ev_aaaaaaaaaaaaaaaaaaaaaaaa'] }] }
    }));
    const dna = buildDeveloperDna({
      _id: '507f1f77bcf86cd799439011',
      participantLabel: 'Synthetic Saad Check',
      phase: 'APPROVED',
      config: { difficultyProfile: 'balanced' },
      plan: { questions, origin: 'GEMINI_GENERATED' },
      answers,
      supplementaryQuestions: [
        { id: 'sq1', criterionId: 'DU-01', questionText: 'Why choose Mongoose?', responseText: 'Schema validation.', note: 'Clear follow-up.' }
      ]
    });
    const a = dna.accounting;
    expect(a.total).toBe(10);
    expect(a.demonstrated).toBe(8);
    expect(a.misconception).toBe(1);
    expect(a.notEstablished).toBe(1);
    expect(a.pendingReview).toBe(0);
    expect(a.skipped).toBe(0);
    expect(a.unanswered).toBe(0);
    expect(a.demonstrated + a.partial + a.misconception + a.mixed + a.notEstablished + a.pendingReview + a.skipped + a.unanswered).toBe(10);
    expect(dna.coverageNote).toContain('10 of 10 questions accounted for');
    expect(dna.domains.find((d) => d.id === 'DU-02').label).toBe('Architecture and technologies');
  });

  test('UX-08 & UX-09 & UX-16: skipped Q emits zero concept recommendations and HTML humanizes enums + supplementary Qs', () => {
    const row = {
      _id: '507f1f77bcf86cd799439012',
      participantLabel: 'Skip Check',
      phase: 'SUBMITTED',
      plan: {
        origin: 'GEMINI_GENERATED',
        questions: [{
          questionId: 'vq_000000000000000000000001',
          sequence: 1,
          criterionId: 'DU-05',
          difficulty: 'ANALYTICAL',
          questionText: 'How would you handle a failed save?'
        }]
      },
      answers: [{
        coreIndex: 0,
        kind: 'CORE',
        disposition: 'SKIPPED',
        text: '',
        assessment: { origin: 'EXPLICIT_SKIP', concepts: [{ id: 'diagnostic', status: 'NOT_DEMONSTRATED' }] }
      }],
      supplementaryQuestions: [
        { id: 'sq_1', criterionId: 'DU-05', questionText: 'Live oral check?', responseText: 'Explained try/catch.', note: 'Good recovery.' }
      ]
    };
    const job = {
      _id: '507f1f77bcf86cd799439013',
      title: 'Sample App',
      result: {
        snapshotId: 'snap_test',
        entities: [],
        relationships: [],
        featureFlows: [],
        topology: { packages: [] },
        compatibility: { status: 'SUPPORTED', stack: 'MERN', layers: {} },
        coverage: { parsed: 5, parseEligible: 5, flows: { RESOLVED: 1, PARTIALLY_RESOLVED: 0, UNRESOLVED: 0 } }
      },
      quality: { snapshotId: 'snap_test', analysisStatus: 'READY', ruleResults: [], findings: [], coverage: { functions: 4 } }
    };
    const report = buildIndividualDiagnosticReport(row, job);
    expect(report.developerDna.domains.find((d) => d.id === 'DU-05').recommendations).toHaveLength(0);
    expect(report.developerDna.evaluationStatus).toBe('SKIPPED_ONLY');
    const html = renderDiagnosticHtml(report);
    expect(html).not.toContain('EXPLICIT_SKIP');
    expect(html).not.toContain('DETERMINISTIC_SOURCE');
    expect(html).not.toContain('Practice explaining the remaining detail');
    expect(html).toContain('Live oral check?');
    expect(html).toContain('Explained try/catch.');
    expect(html).toContain('col-tech');
  });

  test('zero-question examination reports NO_QUESTIONS cleanly', () => {
    const dna = buildDeveloperDna({ _id: '507f1f77bcf86cd799439014', participantLabel: 'Zero', phase: 'PREPARING', plan: { questions: [] }, answers: [] });
    expect(dna.evaluationStatus).toBe('NO_QUESTIONS');
    expect(dna.partial).toBe(true);
    expect(dna.examinationConfig.scopeLabel).toMatch(/No examination questions configured/i);
  });

  test('UX-14: explanation humanizes awkward labels and understanding validator rejects unverified security adjectives', () => {
    const job = {
      _id: '507f1f77bcf86cd799439015',
      title: 'Test Shop',
      result: {
        snapshotId: 'snap_1',
        analyzerVersion: '1.3.1',
        entities: [],
        relationships: [],
        topology: { packages: [], inventory: [] },
        compatibility: { status: 'INSUFFICIENT_EVIDENCE', stack: null, layers: {} },
        coverage: { parsed: 2, parseEligible: 2, flows: { RESOLVED: 0, PARTIALLY_RESOLVED: 1, UNRESOLVED: 1 } },
        featureFlows: [
          { id: 'flow_1', status: 'PARTIALLY_RESOLVED', name: 'POST /api/auth/register', evidenceIds: [], databaseOperations: [], limitations: [] },
          { id: 'flow_2', status: 'UNRESOLVED', name: 'GET', evidenceIds: [], databaseOperations: [], limitations: [] }
        ],
        limitations: []
      },
      quality: null
    };
    const exp = explain(job, null, {});
    const titles = exp.project.features.map((f) => f.displayTitle);
    expect(titles).toContain('Register an account');
    expect(titles).toContain('Unresolved client request');
    expect(titles).not.toContain('GET');

    expect(() => validateUnderstanding({
      projectPurpose: 'Users can log in securely with authentication tokens to manage shopping lists.',
      targetUsers: [{ role: 'User', evidenceIds: ['ev_aaaaaaaaaaaaaaaaaaaaaaaa'] }],
      architectureNarrative: 'React talks to Express and MongoDB via REST API requests.',
      technologyRoles: [{ name: 'React', role: 'Builds the user interface.', evidenceIds: ['ev_aaaaaaaaaaaaaaaaaaaaaaaa'] }],
      featureHighlights: [],
      keyStrengths: [],
      reviewConcerns: [],
      nextActions: [{ text: 'Review routes.', evidenceIds: ['ev_aaaaaaaaaaaaaaaaaaaaaaaa'] }],
      unverifiedClaims: ['Runtime not executed.']
    }, {
      allowedEvidenceIds: new Set(['ev_aaaaaaaaaaaaaaaaaaaaaaaa']),
      allowedFlowIds: new Set(),
      allowedFindingIds: new Set(),
      allowedRuleIds: new Set()
    })).toThrow(/PROJECT_UNDERSTANDING_UNVERIFIED_CLAIM/);
  });

  test('UX-19: classic React-Redux connect + thunk creator resolves end-to-end static workflow', async () => {
    const files = {
      'package.json': JSON.stringify({
        name: 'redux-thunk-demo',
        dependencies: { express: '^4.18.2', mongoose: '^7.0.0' }
      }),
      'client/package.json': JSON.stringify({
        name: 'client',
        proxy: 'http://localhost:5000',
        dependencies: { react: '^18.2.0', 'react-redux': '^8.1.0', axios: '^1.4.0' }
      }),
      'client/src/flux/actions/itemActions.js': `
        import axios from 'axios';
        export const getItems = () => (dispatch) => {
          axios.get('/api/items').then(res => dispatch({ type: 'GET_ITEMS', payload: res.data }));
        };
      `,
      'client/src/components/ItemList.jsx': `
        import React, { useEffect } from 'react';
        import { connect } from 'react-redux';
        import { getItems } from '../flux/actions/itemActions';
        const ItemList = ({ getItems }) => {
          useEffect(() => { getItems(); }, [getItems]);
          return <ul><li>Items</li></ul>;
        };
        export default connect(null, { getItems })(ItemList);
      `,
      'models/Item.js': `
        const mongoose = require('mongoose');
        module.exports = mongoose.model('Item', new mongoose.Schema({ name: String }));
      `,
      'routes/api/items.js': `
        const express = require('express');
        const router = express.Router();
        const Item = require('../../models/Item');
        router.get('/', async (req, res) => {
          const items = await Item.find();
          res.json(items);
        });
        module.exports = router;
      `,
      'server.js': `
        const express = require('express');
        const mongoose = require('mongoose');
        const items = require('./routes/api/items');
        const app = express();
        mongoose.connect('mongodb://127.0.0.1:27017/demo');
        app.use('/api/items', items);
        app.listen(5000);
      `
    };
    const r = await analyze(toZip(files), { type: 'zip' }, intakeLimits({}), () => {}, undefined, { quality: true });
    const getItemsFlow = r.featureFlows.find((f) => f.name === 'GET /api/items');
    expect(getItemsFlow).toBeDefined();
    expect(getItemsFlow.status).toBe('RESOLVED');
  });

  test('Final closure (§5A): diagnostic report routes enforce snapshotId binding and artifact-parity provenance', () => {
    const src = fs.readFileSync(path.join(__dirname, '../routes/v3Reports.routes.js'), 'utf8');
    expect(src.match(/row\.snapshotId===job\.result\.snapshotId/g)?.length).toBeGreaterThanOrEqual(2);
    expect(src).toMatch(/SNAPSHOT_MISMATCH/);
    expect(src).toMatch(/currentUnderstandingArtifact\(a,j,cfg\)/);
  });
});
