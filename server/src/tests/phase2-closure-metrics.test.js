const path = require('node:path');
const crypto = require('node:crypto');
const { analyze } = require('../services/ProjectIntelligence/analyzer');
const { intakeLimits } = require('../services/ProjectIntelligence/policy');
const { toZip } = require('./fixtures/phase1/projects');
const {
  canonicalContentSha256,
  computePrecisionRecallF1,
  macroAverageMetrics,
  evaluateCaseWorkflows,
  evaluateCaseRelationships
} = require('../utils/benchmarkMetrics');

describe('Phase 02 Closure Methodology: Deterministic Digests, Null Zero-Denom Metrics & Identity Link Rejection', () => {
  test('computePrecisionRecallF1 returns null for zero denominators and never reports 100% precision on 0/0', () => {
    const preBaselineZero = computePrecisionRecallF1({ tp: 0, fp: 0, fn: 19 });
    expect(preBaselineZero.precision).toBeNull();
    expect(preBaselineZero.recall).toBe(0);
    expect(preBaselineZero.f1).toBeNull();

    const noExpectedNeg = computePrecisionRecallF1({ tp: 0, fp: 0, fn: 0 });
    expect(noExpectedNeg.precision).toBeNull();
    expect(noExpectedNeg.recall).toBeNull();
    expect(noExpectedNeg.f1).toBeNull();

    const zeroAllWithFp = computePrecisionRecallF1({ tp: 0, fp: 2, fn: 3 });
    expect(zeroAllWithFp.precision).toBe(0);
    expect(zeroAllWithFp.recall).toBe(0);
    expect(zeroAllWithFp.f1).toBe(0);

    const macro = macroAverageMetrics([
      { precision: 1, recall: 1, f1: 1 },
      { precision: null, recall: 0, f1: null },
      { precision: null, recall: null, f1: null },
      { precision: 0.5, recall: 1, f1: 0.6667 }
    ]);
    expect(macro.precision).toEqual({ mean: 0.75, definedCases: 2, totalCases: 4 });
    expect(macro.recall).toEqual({ mean: 0.6667, definedCases: 3, totalCases: 4 });
    expect(macro.f1).toEqual({ mean: 0.8334, definedCases: 2, totalCases: 4 });
  });

  test('canonicalContentSha256 and deterministic toZip produce byte-identical digests regardless of insertion order or time', async () => {
    const filesA = {
      'server/index.js': 'const a = 1;\n',
      'client/App.jsx': 'export default function App() { return null; }\n'
    };
    const filesB = {
      'client\\App.jsx': 'export default function App() { return null; }\n',
      'server\\index.js': 'const a = 1;\n'
    };
    expect(canonicalContentSha256(filesA)).toBe(canonicalContentSha256(filesB));

    const zip1 = toZip(filesA);
    await new Promise((r) => setTimeout(r, 20));
    const zip2 = toZip({
      'server/index.js': 'const a = 1;\n',
      'client/App.jsx': 'export default function App() { return null; }\n'
    });
    const h1 = crypto.createHash('sha256').update(zip1).digest('hex');
    const h2 = crypto.createHash('sha256').update(zip2).digest('hex');
    expect(h1).toBe(h2);
  });

  test('wrong-endpoint relationship match cannot pass identity-aware benchmark evaluation and counts as FP', async () => {
    const mismatchFiles = {
      'client/package.json': JSON.stringify({ dependencies: { react: '^18', axios: '^1' } }),
      'client/src/App.jsx': `
        import React from 'react';
        import axios from 'axios';
        export function App() {
          const run = () => axios.post('/api/wrong-target', { x: 1 });
          return <button onClick={run}>Go</button>;
        }
      `,
      'server/package.json': JSON.stringify({ dependencies: { express: '^4.18.2', mongoose: '^8.0.0' } }),
      'server/index.js': `
        const express = require('express');
        const mongoose = require('mongoose');
        const Item = mongoose.model('Item', new mongoose.Schema({ x: Number }));
        const app = express();
        app.post('/api/wrong-target', async (req, res) => res.json(await Item.create(req.body)));
        app.post('/api/expected-orders', async (req, res) => res.json(await Item.create(req.body)));
      `
    };
    const result = await analyze(toZip(mismatchFiles), { type: 'zip' }, intakeLimits({}));
    const ents = new Map(result.entities.map((e) => [e.id, e]));

    const specExpectingOrders = {
      workflows: [
        {
          method: 'POST',
          path: '/api/expected-orders',
          status: 'RESOLVED',
          requiredKinds: ['ui_component', 'http_request', 'express_endpoint', 'route_handler', 'mongo_operation', 'mongoose_model'],
          criticalEntities: [
            { kind: 'express_endpoint', method: 'POST', endpointPath: '/api/expected-orders', path: 'server/index.js' }
          ]
        }
      ],
      relations: [['http_request', 'matches_endpoint', 'express_endpoint']],
      identityRelations: [
        {
          from: { kind: 'http_request', method: 'POST', endpointPath: '/api/wrong-target', path: 'client/src/App.jsx' },
          relationType: 'matches_endpoint',
          to: { kind: 'express_endpoint', method: 'POST', endpointPath: '/api/expected-orders', path: 'server/index.js' }
        }
      ]
    };

    const wfEval = evaluateCaseWorkflows(result, specExpectingOrders, ents);
    expect(wfEval.metrics.tp).toBe(0);
    expect(wfEval.metrics.fn).toBe(1);
    expect(wfEval.metrics.fp).toBe(1);

    const relEval = evaluateCaseRelationships(result, specExpectingOrders, ents);
    // Triple coverage alone is fooled (kind|type|kind exists), proving why identity evaluation is required!
    expect(relEval.relationTypeCoverage.matched).toBe(1);
    // Identity check catches the wrong-target matches_endpoint edge as FP and marks expected edge missing (FN).
    expect(relEval.identityMetrics.tp).toBe(0);
    expect(relEval.identityMetrics.fp).toBe(1);
    expect(relEval.identityMetrics.fn).toBe(1);
    expect(relEval.accounting.incorrectOrMislinked[0].reason).toBe('WRONG_TARGET_LINK');
  });
});
