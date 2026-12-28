const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const { MongoMemoryServer } = require('mongodb-memory-server');
const User = require('../models/User.model');
const Job = require('../models/IntelligenceJob.model');
const Assessment = require('../models/V3Assessment.model');
const Participant = require('../models/V3ParticipantAssessment.model');
const { analyze } = require('../services/ProjectIntelligence/analyzer');
const { intakeLimits } = require('../services/ProjectIntelligence/policy');
const { configuration, makeProvider } = require('../services/providers/gemini');
const { intakeMode, classification, capabilities, ordinaryEnabled } = require('../services/Reasoning/automationPolicy');
const { permission } = require('../services/Reasoning/privacyPolicy');
const { buildBrief, instructions: understandingInstructions, validateOutput: validateUnderstanding } = require('../services/Reasoning/projectUnderstanding');
const { makeReasoningService } = require('../services/Reasoning/assessment');
const { explain } = require('../services/Reasoning/explanation');
const { tick: automationTick } = require('../services/Reasoning/automation');
const { catalogue, prepare } = require('../services/VivaV3/questions');
const { projectPlan, canRecoverPlan } = require('../services/VivaV3/planCache');
const { assess, validateAnswer } = require('../services/VivaV3/answers');
const { answerPermission, answerUnavailabilityReason } = require('../services/VivaV3/policy');
const { vivaRoutes } = require('../routes/v3Viva.routes');
const { assessmentRoutes } = require('../routes/v3Assessment.routes');
const { summary: consolidatedSummary, approve: consolidatedApprove } = require('../services/Reports/consolidated');
const { toZip, response: mockVivaPlanResponse } = require('./fixtures/phase4/viva');

function findMongodBinary() {
  const candidates = [
    path.resolve(__dirname, '../../node_modules/.cache/mongodb-memory-server'),
    path.join(os.homedir(), '.cache', 'mongodb-binaries')
  ];
  for (const dir of candidates) {
    if (!fs.existsSync(dir)) continue;
    const match = fs.readdirSync(dir).find((name) => /^mongod.*\.exe$|^mongod-[^-]+-[^-]+-\d/i.test(name));
    if (match) return path.join(dir, match);
  }
  return undefined;
}

const ecommerceFiles = {
  'package.json': JSON.stringify({ name: 'shop-pulse', private: true }),
  'client/vite.config.js': "import { defineConfig } from 'vite';\nexport default defineConfig({ server: { proxy: { '/api': 'http://localhost:4101' } } });\n",
  'client/package.json': JSON.stringify({ name: 'shop-ui', dependencies: { react: '^18.3.1', 'react-dom': '^18.3.1', axios: '^1' } }),
  'client/App.jsx': `
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import axios from 'axios';
    const api = axios.create({ baseURL: '/api' });
    export function CheckoutPage() {
      function placeOrder() { return api.post('/orders', { sku: 'A1' }); }
      return <form onSubmit={placeOrder}><button>Checkout</button></form>;
    }
    createRoot(document.getElementById('root')).render(<CheckoutPage />);
  `,
  'server/package.json': JSON.stringify({ name: 'shop-api', dependencies: { express: '^4.18.2', mongoose: '^8.0.0' } }),
  'server/index.js': `
    const express = require('express');
    const mongoose = require('mongoose');
    const app = express();
    const Order = mongoose.model('Order', new mongoose.Schema({ sku: String, total: Number }));
    app.post('/api/orders', async (req, res) => {
      if (!req.body || !req.body.sku) return res.status(400).json({ error: 'Missing sku' });
      const created = await Order.create(req.body);
      return res.status(201).json(created);
    });
    mongoose.connect(process.env.MONGO_URI);
    app.listen(4101);
  `
};

const clinicBookingMeanFiles = {
  'portal/package.json': JSON.stringify({ name: 'clinic-ui', dependencies: { '@angular/core': '^19', '@angular/common': '^19', '@angular/router': '^19' } }),
  'portal/angular.json': JSON.stringify({ projects: { 'clinic-ui': { root: '', architect: { serve: { options: { proxyConfig: 'proxy.conf.json' } } } } } }),
  'portal/proxy.conf.json': JSON.stringify({ '/api': { target: 'http://localhost:4102' } }),
  'portal/appointment.ts': `
    import { Component, inject } from '@angular/core';
    import { AppointmentService } from './service';
    @Component({ selector: 'appointment-page', standalone: true, templateUrl: './appointment.html' })
    export class AppointmentComponent {
      readonly service = inject(AppointmentService);
      reserve() { return this.service.createAppointment(); }
    }
  `,
  'portal/appointment.html': '<section><form (ngSubmit)="reserve()"><button>Book appointment</button></form></section>\n',
  'portal/service.ts': `
    import { Injectable, inject } from '@angular/core';
    import { HttpClient } from '@angular/common/http';
    @Injectable({ providedIn: 'root' })
    export class AppointmentService {
      readonly http = inject(HttpClient);
      createAppointment() { return this.http.post('/api/appointments', { slot: '10:00' }); }
    }
  `,
  'portal/main.ts': "import { bootstrapApplication } from '@angular/platform-browser';\nimport { AppointmentComponent } from './appointment';\nbootstrapApplication(AppointmentComponent);\n",
  'clinic-api/package.json': JSON.stringify({ name: 'clinic-api', dependencies: { express: '^4.18.2', mongoose: '^8.0.0' } }),
  'clinic-api/index.js': `
    const express = require('express');
    const mongoose = require('mongoose');
    const app = express();
    const Appointment = mongoose.model('Appointment', new mongoose.Schema({ slot: String }));
    app.post('/api/appointments', async (req, res) => {
      const saved = await Appointment.create(req.body);
      return res.status(201).json(saved);
    });
    mongoose.connect(process.env.MONGO_URI);
    app.listen(4102);
  `
};

// Domain outside old 40 hardcoded scopeWords ("workout")
const sprintWorkoutFiles = {
  'client/vite.config.js': "import { defineConfig } from 'vite';\nexport default defineConfig({ server: { proxy: { '/api': 'http://localhost:4103' } } });\n",
  'client/package.json': JSON.stringify({ name: 'fit-ui', dependencies: { react: '^18.3.1', 'react-dom': '^18.3.1', axios: '^1' } }),
  'client/WorkoutTracker.jsx': `
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import axios from 'axios';
    const api = axios.create({ baseURL: '/api' });
    export function WorkoutTracker() {
      function saveWorkout() { return api.post('/workouts', { reps: 10 }); }
      return <form onSubmit={saveWorkout}><button>Log</button></form>;
    }
    createRoot(document.getElementById('root')).render(<WorkoutTracker />);
  `,
  'server/package.json': JSON.stringify({
    name: 'fit-api',
    dependencies: { express: '^4.18.2', mongoose: '^8.0.0', jsonwebtoken: '^9.0.0' },
    devDependencies: { jest: '^29.0.0' },
    scripts: { dev: 'node index.js', test: 'jest' }
  }),
  'server/.env.example': 'MONGO_URI=\nJWT_SECRET=change-me\n',
  'README.md': '# FitSprint Tracker\nUse npm ci, then npm run dev.\n',
  'server/workout.test.js': "const mod = require('./index.js');\ndescribe('workouts', () => { test('exports router setup', () => { expect(mod).toBeDefined(); }); });\n",
  'server/index.js': `
    const express = require('express');
    const mongoose = require('mongoose');
    const jwt = require('jsonwebtoken');
    const app = express();
    const Workout = mongoose.model('Workout', new mongoose.Schema({ reps: Number }));
    app.post('/api/workouts', async (req, res) => {
      try {
        jwt.verify(req.headers.authorization, process.env.JWT_SECRET);
        if (req.user.role !== 'member') return res.status(403).json({ error: 'Forbidden' });
        if (!req.body || typeof req.body.reps !== 'number') return res.status(400).json({ error: 'Invalid input' });
        const entry = await Workout.create(req.body);
        return res.status(201).json(entry);
      } catch (err) {
        return res.status(500).json({ error: 'Server error' });
      }
    });
    mongoose.connect(process.env.MONGO_URI);
    app.listen(4103);
  `
};

let db, owner, app;
let ecomAnalyzed, clinicAnalyzed, workoutAnalyzed;
const paidEnv = {
  NODE_ENV: 'test',
  GEMINI_API_KEY: 'AIzaSyTestFakeKey12345678901234567890',
  CODEDNA_REASONING_GEMINI: 'enabled',
  CODEDNA_GEMINI_TIER: 'paid',
  CODEDNA_ALLOW_ORDINARY_AI: 'enabled',
  CODEDNA_REASONING_GEMINI_MODEL: 'gemini-2.5-flash-lite',
  CODEDNA_VIVA_PARTICIPANT_ORIGIN: 'http://127.0.0.1:5173',
  CODEDNA_VIVA_ALLOW_SYNTHETIC_ANSWERS: 'disabled'
};
const localEnv = {
  NODE_ENV: 'test',
  CODEDNA_LOCAL_LLM: 'enabled',
  CODEDNA_LOCAL_LLM_URL: 'http://127.0.0.1:11434/v1/chat/completions',
  CODEDNA_LOCAL_LLM_MODEL: 'qwen2.5-coder:7b',
  CODEDNA_REASONING_GEMINI: 'disabled',
  CODEDNA_VIVA_PARTICIPANT_ORIGIN: 'http://127.0.0.1:5173',
  CODEDNA_VIVA_ALLOW_SYNTHETIC_ANSWERS: 'disabled'
};

function makeSmartTransport() {
  return async (input) => {
    const body = JSON.parse(input.contents[0].parts[0].text);
    if (body.schema === 'codedna.project-understanding/1') {
      const wf = body.workflows[0];
      const f = body.findings[0];
      const ev = wf.evidenceIds[0] || wf.id;
      return {
        text: JSON.stringify({
          projectPurpose: `${body.projectName} is a ${body.stack} application enabling users to work with ${(body.models || []).map((m) => m.name).join(', ') || 'application records'} through ${(body.workflows || []).map((w) => w.route).join(', ')}.`,
          targetUsers: [{ role: 'Application end user interacting with core workflows', evidenceIds: [ev] }],
          architectureNarrative: `The frontend interfaces trigger Express routes (${wf.route}) which persist data through Mongoose (${wf.models.join(', ') || 'records'}).`,
          technologyRoles: [
            { name: body.stack === 'MEAN' ? 'Angular' : 'React', role: 'Builds the interactive user components and dispatches API requests.', evidenceIds: [ev] },
            { name: 'Express', role: `Handles REST endpoints including ${wf.route} with request handlers.`, evidenceIds: [ev] },
            { name: 'MongoDB', role: 'Stores domain records via Mongoose schema models.', evidenceIds: [ev] }
          ],
          featureHighlights: body.workflows.slice(0, 4).map((w) => ({
            flowId: w.id,
            plainTitle: `${w.route} workflow`,
            explanation: `Connects ${w.frontend || 'UI component'} to ${w.route} and performs ${(w.dbOperations || ['database operations']).join(', ')}.`,
            limitations: ['Runtime request validation not verified statically.']
          })),
          keyStrengths: [{
            title: 'End-to-end layered separation',
            explanation: 'Frontend UI components connect to dedicated Express routes and Mongoose persistence.',
            evidenceIds: [wf.id]
          }],
          reviewConcerns: f ? [{
            findingId: f.id,
            ruleId: f.ruleId,
            whyItMatters: `Static check flagged ${f.title} (${f.ruleId}) affecting maintainability or runtime safety.`,
            practicalImpact: 'Unhandled edge cases or broad rules can cause failures during live traffic.',
            whatToInspect: 'Inspect the referenced handler and input/error handling boundaries.',
            recommendation: f.recommendation || 'Verify error handling and input validation in handler.',
            scopeLimit: 'Static AST observation only; execution paths were not invoked.'
          }] : [],
          nextActions: [{ text: `Ask the developer to walk through ${wf.route} end-to-end.`, evidenceIds: [wf.id] }],
          unverifiedClaims: ['Static source inspection does not execute tests or verify production deployment secrets.']
        }),
        modelVersion: input.model,
        candidates: [{ finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 300, candidatesTokenCount: 220, totalTokenCount: 520 }
      };
    }
    if (body.protocol === 'codedna.compact-reasoning/1') {
      if (body.task === 'criterion') {
        const direct = (body.candidates || []).find((c) =>
          c.status === 'RESOLVED' ||
          (c.usage === 'DIRECT_EVIDENCE' && ['PASS', 'OBSERVED_CONTROL', 'ISSUE_DETECTED'].includes(c.outcome) && c.metrics?.some((m) => m[1] != null)));
        const payload = direct && body.maximumSupportedLevel >= 1 && !body.omittedSevere
          ? { proposedLevel: Math.min(2, body.maximumSupportedLevel), reason: 'EVIDENCE_SUPPORTS_LEVEL', support: [direct.n], limitations: [] }
          : { proposedLevel: null, reason: 'INSUFFICIENT_EVIDENCE', support: [], limitations: body.candidates?.length ? [body.candidates[0].n] : [] };
        return {
          text: JSON.stringify(payload),
          modelVersion: input.model,
          candidates: [{ finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 30, totalTokenCount: 130 }
        };
      }
      const workflowPick = body.candidates?.find((c) => c.type === 'CONNECTED_WORKFLOW');
      const picks = workflowPick ? [workflowPick.n] : body.candidates?.length ? [body.candidates[0].n] : [];
      return {
        text: JSON.stringify({ picks }),
        modelVersion: input.model,
        candidates: [{ finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 30, totalTokenCount: 130 }
      };
    }
    if (body.task === 'VIVA_PLAN') return mockVivaPlanResponse(input);
    if (body.task === 'VIVA_ANSWER') {
      const passage = body.answer || '';
      const strong = /express|mongoose|create|mongodb|save|store|error|retry|user|validat/i.test(passage) && passage.length >= 25;
      return {
        text: JSON.stringify({
          questionId: body.questionId,
          criterionId: body.criterionId,
          proposedLevel: strong ? 4 : 1,
          concepts: body.concepts.map((c, idx) => ({
            id: c.id,
            status: strong ? 'DEMONSTRATED' : (idx === 0 ? 'PARTIALLY_DEMONSTRATED' : 'NOT_DEMONSTRATED'),
            quote: (strong || idx === 0) ? passage.slice(0, Math.min(48, passage.length)) : null,
            evidenceIds: [c.evidenceIds[0]]
          })),
          explanation: strong
            ? 'Clear explanation directly covering the source-linked UI, Express API, and MongoDB behavior.'
            : 'Mentions only a partial detail without explaining the server or persistence flow clearly.',
          clarificationTarget: null
        }),
        modelVersion: input.model,
        candidates: [{ finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 150, candidatesTokenCount: 90, totalTokenCount: 240 }
      };
    }
    throw new Error('Unexpected task');
  };
}

beforeAll(async () => {
  const systemBinary = findMongodBinary();
  db = await MongoMemoryServer.create(systemBinary ? { binary: { systemBinary } } : {});
  await mongoose.connect(db.getUri());
  await Promise.all([Participant.init(), Assessment.init()]);
  process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
  process.env.CODEDNA_REPORT_KEY_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'codedna-keys-'));
  require('../utils/initReportKey').initialize();

  owner = await User.create({ name: 'Evaluator', email: 'intel-eval@example.test', password: crypto.randomBytes(16).toString('hex'), role: 'evaluator' });

  const runAnalyze = async (files) => {
    const { quality, ...result } = await analyze(toZip(files), { type: 'zip' }, intakeLimits({}), () => {}, undefined, { quality: true });
    return { result, quality };
  };
  [ecomAnalyzed, clinicAnalyzed, workoutAnalyzed] = await Promise.all([
    runAnalyze(ecommerceFiles), runAnalyze(clinicBookingMeanFiles), runAnalyze(sprintWorkoutFiles)
  ]);

  const paidProvider = makeProvider({ config: () => configuration(paidEnv), transport: makeSmartTransport() });
  app = express();
  app.use(express.json());
  app.use('/api/v3', assessmentRoutes(paidProvider));
  const viva = vivaRoutes(paidProvider, paidEnv);
  app.use('/api/v3', viva.evaluator);
  app.use('/api/v3' + viva.sessionBase, viva.participant);
});

afterAll(async () => {
  await mongoose.disconnect();
  if (db) await db.stop();
});

test('adapts thinkingConfig per Gemini model series, supports loopback local LLM, and classifies auth failures accurately', async () => {
  const captured = [];
  const p25 = makeProvider({
    config: () => configuration(paidEnv),
    transport: async (input) => {
      captured.push({ model: input.model, thinkingConfig: input.config.thinkingConfig });
      throw { status: 401 };
    }
  });
  await expect(p25.run({ task: 'AUTO_REASONING', userData: {}, systemInstruction: 'test', schema: {}, validate: (x) => x, privacyContext: { classification: 'AUTHORIZED_EVALUATION', consent: true } })).rejects.toMatchObject({ code: 'AUTHENTICATION' });
  expect(captured[0]).toEqual({ model: 'gemini-2.5-flash-lite', thinkingConfig: { thinkingBudget: 0 } });
  expect(p25.status()).toMatchObject({ state: 'AUTHENTICATION_FAILED', lastErrorCode: 'AUTHENTICATION' });

  const g3Env = { ...paidEnv, CODEDNA_REASONING_GEMINI_MODEL: 'gemini-3.5-flash-lite' };
  const p3 = makeProvider({
    config: () => configuration(g3Env),
    transport: async (input) => {
      captured.push({ model: input.model, thinkingConfig: input.config.thinkingConfig });
      return { text: '{"ok":true}', modelVersion: input.model, candidates: [{ finishReason: 'STOP' }] };
    }
  });
  await p3.run({ task: 'AUTO_REASONING', userData: {}, systemInstruction: 'test', schema: {}, validate: (x) => x, privacyContext: { classification: 'AUTHORIZED_EVALUATION', consent: true } });
  expect(captured[1]).toEqual({ model: 'gemini-3.5-flash-lite', thinkingConfig: { thinkingLevel: 'MINIMAL' } });

  expect(configuration(localEnv)).toMatchObject({ provider: 'local-llm', enabled: true, tier: 'local', ordinaryPermitted: true });
  expect(configuration({ ...localEnv, CODEDNA_LOCAL_LLM_URL: 'http://192.168.1.50:11434' })).toMatchObject({ enabled: false, ordinaryPermitted: false });
});

test('enforces free-tier restrictions while enabling ordinary authorized intake on paid tier or local loopback LLM', () => {
  const freeEnv = { ...paidEnv, CODEDNA_GEMINI_TIER: 'free' };
  expect(ordinaryEnabled(freeEnv)).toBe(false);
  expect(capabilities(freeEnv).ordinary).toBe(false);
  expect(() => intakeMode('authorized', { type: 'zip' }, true, freeEnv)).toThrow();
  expect(permission('AUTHORIZED_EVALUATION', true, true, configuration(freeEnv))).toEqual({ allowed: false, reason: 'FREE_TIER_RESTRICTED' });

  expect(ordinaryEnabled(paidEnv)).toBe(true);
  expect(capabilities(paidEnv).ordinary).toBe(true);
  expect(intakeMode('authorized', { type: 'zip' }, true, paidEnv)).toBe('AUTHORIZED_EVALUATION');
  expect(intakeMode('authorized', { type: 'zip' }, false, localEnv)).toBe('AUTHORIZED_EVALUATION');
  expect(permission('AUTHORIZED_EVALUATION', true, true, configuration(paidEnv))).toEqual({ allowed: true });

  const localConsentOff = { privacy: { mode: 'AUTHORIZED_EVALUATION', evidenceClass: 'AUTHORIZED_EVALUATION', participantAllowed: false, participantAt: new Date() } };
  expect(answerPermission(localConsentOff, paidEnv)).toBe(false);
  expect(answerUnavailabilityReason(localConsentOff, paidEnv)).toBe('PARTICIPANT_DECLINED_AI');
});

test('discovers dynamic domains beyond fixed word lists and upgrades only unassigned fallback plans', async () => {
  const cEcom = catalogue(ecomAnalyzed);
  const cClinic = catalogue(clinicAnalyzed);
  const cWorkout = catalogue(workoutAnalyzed);

  expect(cEcom.features.map((f) => f.subject)).toContain('order');
  expect(cClinic.features.map((f) => f.subject)).toContain('appointment');
  expect(cWorkout.features.map((f) => f.subject)).toContain('workout');

  const online = makeProvider({ config: () => configuration(paidEnv), transport: makeSmartTransport() });
  const localProvider = makeProvider({ config: () => configuration(localEnv), transport: makeSmartTransport() });

  const workoutPlan = await prepare(cWorkout, online, true, { classification: 'AUTHORIZED_EVALUATION', consent: true });
  expect(workoutPlan.origin).toBe('GEMINI_GENERATED');
  expect(workoutPlan.questions.some((q) => /workout/i.test(q.questionText))).toBe(true);

  const localLlmPlan = await prepare(cClinic, localProvider, true, { classification: 'AUTHORIZED_EVALUATION', consent: true });
  expect(localLlmPlan.origin).toBe('LOCAL_MODEL_GENERATED');

  // Unassigned LOCAL_EVIDENCE recovers safely once AI enabled
  const freshJob = await Job.findById((await Job.create({
    owner: owner._id, title: 'Workout app', source: { type: 'zip', requestHash: 'b'.repeat(64) },
    state: 'INTELLIGENCE_READY', result: workoutAnalyzed.result, quality: workoutAnalyzed.quality,
    automation: { classification: 'AUTHORIZED_EVALUATION', state: 'LIMITED', issues: { plan: 'PROVIDER_DISABLED' } }
  }))._id).select('+result +quality').lean();
  const offline = makeProvider({ config: () => ({ ...configuration(paidEnv), enabled: false }), transport: async () => { throw { status: 503 }; } });
  const localPlan = await projectPlan({ owner: owner._id, snapshotId: freshJob.result.snapshotId }, freshJob, { authorized: true, cohort: 'authorized', privacyContext: { classification: 'AUTHORIZED_EVALUATION', consent: true }, provider: offline });
  expect(localPlan.plan.origin).toBe('LOCAL_EVIDENCE');
  expect(await canRecoverPlan(freshJob, true)).toBe(true);
  const upgraded = await projectPlan({ owner: owner._id, snapshotId: freshJob.result.snapshotId }, freshJob, { authorized: true, cohort: 'authorized', privacyContext: { classification: 'AUTHORIZED_EVALUATION', consent: true }, provider: online, recover: true });
  expect(upgraded.plan.origin).toBe('GEMINI_GENERATED');
});

test('generates evidence-grounded project & quality explanations and executes end-to-end authorized ordinary evaluation', async () => {
  const paidProvider = makeProvider({ config: () => configuration(paidEnv), transport: makeSmartTransport() });
  const workoutJob = await Job.create({
    owner: owner._id, title: 'FitSprint Tracker', source: { type: 'zip', requestHash: 'c'.repeat(64) },
    state: 'INTELLIGENCE_READY',
    roster: [{ _id: new mongoose.Types.ObjectId(), name: 'Amina Tariq', registration: 'REG-2026-01', key: 'amina-01' }],
    result: workoutAnalyzed.result, quality: workoutAnalyzed.quality,
    automation: { classification: 'AUTHORIZED_EVALUATION', state: 'PENDING', step: 0, nextAt: new Date() }
  });

  // Step through automation ticks cleanly (plan -> understanding -> project -> quality -> PQ checks)
  for (let i = 0; i < 8; i++) {
    await automationTick(paidProvider, paidEnv);
  }
  const doneJob = await Job.findById(workoutJob._id).select('+result +quality +roster').lean();
  expect(doneJob.automation.issues || {}).toEqual({});
  expect(doneJob.automation.state).toBe('READY');

  const assessDoc = await Assessment.findOne({ project: workoutJob._id }).lean();
  expect(assessDoc.artifacts.get?.('understanding')?.status || assessDoc.artifacts.understanding?.status).toBe('READY');

  const authHeader = 'Bearer ' + jwt.sign({ id: owner._id }, process.env.JWT_SECRET);
  const expRes = await request(app).get(`/api/v3/projects/${workoutJob._id}/explanation`).set('Authorization', authHeader);
  expect(expRes.status).toBe(200);
  expect(expRes.body.explanation.origin).toBe('GEMINI_VALIDATED');
  expect(expRes.body.explanation.project.summary).toContain('FitSprint Tracker');
  expect(expRes.body.explanation.project.targetUsers.length).toBeGreaterThanOrEqual(1);
  expect(expRes.body.explanation.quality.aiHighlights).toBeTruthy();

  // Also test case-insensitive quote matching on clarify followups
  const q4 = doneJob.vivaPlans?.authorized?.plan?.questions?.[3] || (await prepare(catalogue(workoutAnalyzed), paidProvider, true, { classification: 'AUTHORIZED_EVALUATION', consent: true })).questions[3];
  const clarifyResult = await assess(
    makeProvider({
      config: () => configuration(paidEnv),
      transport: async () => ({
        text: JSON.stringify({
          questionId: q4.questionId,
          criterionId: q4.criterionId,
          proposedLevel: 4,
          concepts: q4.concepts.map((c) => ({
            id: c.id, status: 'DEMONSTRATED', quote: 'SAVED APPOINTMENT JSON', source: 'CLARIFICATION', evidenceIds: [c.evidenceIds[0]]
          })),
          explanation: 'Clarification explained exact handler response.',
          clarificationTarget: null
        }),
        modelVersion: 'gemini-2.5-flash-lite', candidates: [{ finishReason: 'STOP' }]
      })
    }),
    q4,
    'Initial brief note.',
    'The handler returns Saved appointment json to the client.',
    { privacyContext: { classification: 'AUTHORIZED_EVALUATION', consent: true } }
  );
  expect(clarifyResult.proposedLevel).toBe(4);

  // Full ordinary viva: create attempt -> handoff -> activate -> start(consent=true) -> 10 answers -> complete -> evaluate -> consolidate approve
  const memberId = String(doneJob.roster[0]._id);
  const created = await request(app).post(`/api/v3/projects/${workoutJob._id}/participants`).set('Authorization', authHeader).send({ memberId });
  expect(created.status).toBe(201);
  const attempt = created.body.assessment;
  expect(attempt.privacy.mode).toBe('AUTHORIZED_EVALUATION');
  expect(attempt.preflight.mode).toBe('AUTHORIZED_PROVIDER_AVAILABLE');

  const handoff = await request(app).post(`/api/v3/participant-assessments/${attempt.id}/handoff`).set('Authorization', authHeader).send({ revision: attempt.revision, approveAndFreeze: true });
  expect(handoff.status).toBe(200);

  const act = await request(app).post('/api/v3/viva/session/activate').set('Origin', paidEnv.CODEDNA_VIVA_PARTICIPANT_ORIGIN).set('X-CodeDNA-Viva', '1').send({ code: handoff.body.code });
  expect(act.status).toBe(200);
  const cookie = act.headers['set-cookie'][0].split(';')[0];

  const started = await request(app).post('/api/v3/viva/session/start').set('Origin', paidEnv.CODEDNA_VIVA_PARTICIPANT_ORIGIN).set('X-CodeDNA-Viva', '1').set('Cookie', cookie).send({ consent: true });
  expect(started.status).toBe(200);
  expect(started.body.session.providerConsentOffered).toBe(true);
  expect(started.body.session.providerConsentMode).toBe('PAID_GEMINI');

  for (let i = 0; i < 10; i++) {
    const qRes = await request(app).get('/api/v3/viva/session').set('Origin', paidEnv.CODEDNA_VIVA_PARTICIPANT_ORIGIN).set('Cookie', cookie);
    const qid = qRes.body.session.question.id;
    const ansText = i < 8
      ? 'Users submit workout entries through React UI, Express handles the validation and Mongoose creates the document in MongoDB.'
      : 'Short check only.';
    const ans = await request(app).post('/api/v3/viva/session/answer')
      .set('Origin', paidEnv.CODEDNA_VIVA_PARTICIPANT_ORIGIN).set('X-CodeDNA-Viva', '1').set('Cookie', cookie)
      .send({ questionId: qid, requestId: crypto.randomUUID(), response: ansText });
    expect(ans.status).toBe(200);
  }
  const completed = await request(app).post('/api/v3/viva/session/complete').set('Origin', paidEnv.CODEDNA_VIVA_PARTICIPANT_ORIGIN).set('X-CodeDNA-Viva', '1').set('Cookie', cookie).send({});
  expect(completed.status).toBe(200);

  const batch = require('../services/VivaV3/evaluation');
  for (let i = 0; i < 12; i++) {
    await batch.tick(paidProvider, paidEnv);
  }
  const reviewed = await request(app).get(`/api/v3/participant-assessments/${attempt.id}`).set('Authorization', authHeader);
  expect(reviewed.body.assessment.evaluation.status).toBe('COMPLETE');
  expect(reviewed.body.assessment.competency.proposedSubtotal).not.toBeNull();
  expect(reviewed.body.assessment.competency.remarks[0].origin).toBe('GEMINI');

  // Verify strong (DU-01..DU-04) vs weak (DU-05) automatic scoring
  expect(reviewed.body.assessment.domains.slice(0, 4).every((d) => d.proposedLevel === 4)).toBe(true);
  expect(reviewed.body.assessment.domains[4].proposedLevel).toBe(1);

  // Confirm all PQ criteria and approve consolidated assessment -> report issued
  const v3Record = await Assessment.findOne({ project: workoutJob._id }).lean();
  const { publicRecord, applyReview } = require('../services/Reasoning/assessment');
  let currAssessment = publicRecord(v3Record, doneJob);
  for (const cid of ['PQ-01', 'PQ-02', 'PQ-03', 'PQ-04', 'PQ-05']) {
    const item = currAssessment.criteria.find((c) => c.criterionId === cid);
    if (item.approvedLevel === null) {
      if (item.proposedLevel !== null) {
        currAssessment = await applyReview(doneJob, await Assessment.findOne({ _id: currAssessment.id }).lean(), cid, {
          action: 'CONFIRM', revision: currAssessment.revision
        });
      } else {
        const secControls = doneJob.quality.findings.filter((f) => ['SEC-02', 'SEC-03'].includes(f.ruleId));
        if (cid === 'PQ-04') {
          currAssessment = await applyReview(doneJob, await Assessment.findOne({ _id: currAssessment.id }).lean(), cid, {
            action: 'ADD_OBSERVATION', level: 3, evidenceIds: secControls.map((f) => f.findingId).slice(0, 2),
            reason: 'Verified authentication and role authorization controls observed on workout endpoint.', revision: currAssessment.revision
          });
        } else {
          currAssessment = await applyReview(doneJob, await Assessment.findOne({ _id: currAssessment.id }).lean(), cid, {
            action: 'CORRECT', level: 2, reason: 'Verified source evidence manually within supported anchor bounds.', revision: currAssessment.revision
          });
        }
      }
    }
  }

  const partRow = await Participant.findById(attempt.id).lean();
  const cons = await consolidatedSummary(partRow, doneJob);
  expect(cons.ready).toBe(true);
  const prevEnv = { GEMINI_API_KEY: process.env.GEMINI_API_KEY, CODEDNA_REASONING_GEMINI: process.env.CODEDNA_REASONING_GEMINI,
    CODEDNA_GEMINI_TIER: process.env.CODEDNA_GEMINI_TIER, CODEDNA_ALLOW_ORDINARY_AI: process.env.CODEDNA_ALLOW_ORDINARY_AI,
    CODEDNA_REASONING_GEMINI_MODEL: process.env.CODEDNA_REASONING_GEMINI_MODEL };
  Object.assign(process.env, {
    GEMINI_API_KEY: paidEnv.GEMINI_API_KEY,
    CODEDNA_REASONING_GEMINI: paidEnv.CODEDNA_REASONING_GEMINI,
    CODEDNA_GEMINI_TIER: paidEnv.CODEDNA_GEMINI_TIER,
    CODEDNA_ALLOW_ORDINARY_AI: paidEnv.CODEDNA_ALLOW_ORDINARY_AI,
    CODEDNA_REASONING_GEMINI_MODEL: paidEnv.CODEDNA_REASONING_GEMINI_MODEL
  });
  let reportView;
  try {
    reportView = await consolidatedApprove(owner._id, attempt.id, {
      revision: partRow.revision,
      qualityRevision: cons.qualityRevision,
      requestId: crypto.randomUUID()
    });
  } finally {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
  expect(reportView.verification).toBe('VALID');
  expect(reportView.payload.evidenceClass).toBe('AUTHORIZED_EVALUATION');
  expect(reportView.payload.explanation.project.summary).toContain('FitSprint Tracker');
});

test('retains resolved workflows inside PQ-01 context even with many findings and blocks high scores for off-topic answers', async () => {
  const { retrieve } = require('../services/Reasoning/evidenceRetrieval');
  const { compactRequest } = require('../services/Reasoning/compact');
  const { validateOutput } = require('../services/Reasoning/tasks');

  // Analyze a realistic multi-file MERN codebase (>50 entities and >15 ARC-02 findings) that would crowd out resolved flows without flowPriority
  const largeFiles = { ...sprintWorkoutFiles };
  for (let i = 0; i < 20; i++) {
    largeFiles[`client/Extra${i}.jsx`] = `import axios from 'axios';\nexport function Extra${i}() { return axios.get('/api/extra-${i}'); }\n`;
    largeFiles[`server/extra${i}.js`] = `const express = require('express');\nconst r = express.Router();\nr.get('/extra-${i}', (_req, res) => res.json({ ok: true }));\nmodule.exports = r;\n`;
  }
  const largeAnalyzed = await analyze(toZip(largeFiles), { type: 'zip' }, intakeLimits({}), () => {}, undefined, { quality: true });
  const { quality: baseQuality, ...baseResult } = largeAnalyzed;
  expect(baseResult.entities.length).toBeGreaterThan(48);
  const pq1Ctx = retrieve(baseResult, baseQuality, 'criterion', 'PQ-01', 'SYNTHETIC_TEST');
  expect(pq1Ctx.flows.some((f) => f.status === 'RESOLVED')).toBe(true);
  const compactPq1 = compactRequest(pq1Ctx, 3);
  const flowCandidate = compactPq1.userData.candidates.find((c) => c.status === 'RESOLVED');
  expect(flowCandidate).toBeDefined();
  expect(compactPq1.instruction).toContain('INSUFFICIENT_EVIDENCE');
  const restoredPq1 = compactPq1.restore({ proposedLevel: 3, reason: 'EVIDENCE_SUPPORTS_LEVEL', support: [flowCandidate.n], limitations: [] });
  expect(validateOutput('criterion', restoredPq1, pq1Ctx, 'ELIGIBLE_FOR_PROVISIONAL_RECOMMENDATION').proposedLevel).toBe(3);

  // Off-topic technically true response: must score NOT_DEMONSTRATED + null level (never 3 or 4), and instruction explicitly blocks off-topic credit
  const q1 = (await prepare(catalogue(workoutAnalyzed), makeProvider({ config: () => configuration(paidEnv), transport: makeSmartTransport() }), true, { classification: 'AUTHORIZED_EVALUATION', consent: true })).questions[0];
  let capturedInstruction = '';
  let capturedAnchor0 = '';
  const offTopicProvider = makeProvider({
    config: () => configuration(paidEnv),
    transport: async (input) => {
      capturedInstruction = input.config.systemInstruction;
      capturedAnchor0 = JSON.parse(input.contents[0].parts[0].text).anchors?.[0] || '';
      return {
        text: JSON.stringify({
          questionId: q1.questionId,
          criterionId: q1.criterionId,
          proposedLevel: null,
          concepts: q1.concepts.map((c) => ({ id: c.id, status: 'NOT_DEMONSTRATED', quote: null, evidenceIds: [c.evidenceIds[0]] })),
          explanation: 'The answer explains PostgreSQL connection pooling, which is technically accurate in general but does not answer what this workflow does.',
          clarificationTarget: null
        }),
        modelVersion: input.model, candidates: [{ finishReason: 'STOP' }]
      };
    }
  });
  const offTopicResult = await assess(offTopicProvider, q1, 'PostgreSQL connection pooling reuses TCP sockets using pgBouncer in transaction mode.', null, { postSubmission: true, privacyContext: { classification: 'AUTHORIZED_EVALUATION', consent: true } });
  expect(capturedInstruction).toContain('Do not credit unrelated features or buzzwords');
  expect(capturedInstruction).toContain('10 to 160 characters long');
  expect(capturedAnchor0).toContain('set proposedLevel to null instead of 0');
  expect(offTopicResult.proposedLevel).toBeNull();
  expect(offTopicResult.status).toBe('REVIEW_REQUIRED');
  expect(offTopicResult.concepts.every((c) => c.status === 'NOT_DEMONSTRATED')).toBe(true);

  // Verify wrapped/ellipsis quote normalization accepts genuine fragments while strictly rejecting fabricated paraphrases
  const q2 = (await prepare(catalogue(workoutAnalyzed), makeProvider({ config: () => configuration(paidEnv), transport: makeSmartTransport() }), true, { classification: 'AUTHORIZED_EVALUATION', consent: true })).questions[1];
  const ansText = 'The React StorefrontApp loads items using axios GET /api/products and renders the catalog list in the browser.';
  const ellipsisValid = validateAnswer(q2, ansText, null, {
    questionId: q2.questionId,
    criterionId: q2.criterionId,
    proposedLevel: 4,
    concepts: q2.concepts.map((c) => ({ id: c.id, status: 'DEMONSTRATED', quote: '"StorefrontApp loads items ... renders the catalog list"', evidenceIds: [c.evidenceIds[0]] })),
    explanation: 'Genuine fragmented quote verified across ordered spans.',
    clarificationTarget: null
  });
  expect(ellipsisValid.proposedLevel).toBe(4);
  expect(() => validateAnswer(q2, ansText, null, {
    questionId: q2.questionId,
    criterionId: q2.criterionId,
    proposedLevel: 4,
    concepts: q2.concepts.map((c) => ({ id: c.id, status: 'DEMONSTRATED', quote: 'completely invented phrase never written anywhere', evidenceIds: [c.evidenceIds[0]] })),
    explanation: 'Invalid quote check.',
    clarificationTarget: null
  })).toThrow();
});

test('isolates local, synthetic, and authorized plan cohorts without mutating assigned historical plans', async () => {
  const online = makeProvider({ config: () => configuration(paidEnv), transport: makeSmartTransport() });
  const sharedJob = await Job.findById((await Job.create({
    owner: owner._id, title: 'Isolated Cohorts App', source: { type: 'zip', requestHash: 'd'.repeat(64) },
    state: 'INTELLIGENCE_READY', result: workoutAnalyzed.result, quality: workoutAnalyzed.quality,
    automation: { classification: 'SYNTHETIC_TEST', state: 'READY', step: 8, nextAt: new Date() }
  }))._id).select('+result +quality').lean();

  const offline = makeProvider({ config: () => ({ ...configuration(paidEnv), enabled: false }), transport: async () => { throw { status: 503 }; } });
  const localCohort = await projectPlan({ owner: owner._id, snapshotId: sharedJob.result.snapshotId }, sharedJob, { authorized: false, cohort: 'local', provider: offline, assign: true });
  expect(localCohort.plan.origin).toBe('LOCAL_EVIDENCE');

  // Assigning/upgrading synthetic cohort never overwrites frozen local cohort
  const synCohort = await projectPlan({ owner: owner._id, snapshotId: sharedJob.result.snapshotId }, sharedJob, { authorized: true, cohort: 'synthetic', privacyContext: { classification: 'SYNTHETIC_TEST', consent: true }, provider: online, assign: true });
  expect(synCohort.plan.origin).toBe('GEMINI_GENERATED');
  const stored = await Job.findById(sharedJob._id).select('+vivaPlans').lean();
  expect(stored.vivaPlans.local.plan.origin).toBe('LOCAL_EVIDENCE');
  expect(stored.vivaPlans.synthetic.plan.origin).toBe('GEMINI_GENERATED');
  expect(stored.vivaPlans.synthetic.pinnedAt).toBeTruthy();

  // Frozen/assigned synthetic plan stays immutable even when recover:true is passed
  const recovered = await projectPlan({ owner: owner._id, snapshotId: sharedJob.result.snapshotId }, sharedJob, { authorized: true, cohort: 'synthetic', privacyContext: { classification: 'SYNTHETIC_TEST', consent: true }, provider: online, recover: true });
  expect(recovered.reused).toBe(true);
  expect(recovered.plan.digest).toBe(stored.vivaPlans.synthetic.plan.digest);
});

test('preserves all submitted answers and partial evaluations on 429 rate-limit and completes cleanly on retry', async () => {
  const smart = makeSmartTransport();
  let calls = 0;
  let forceRateLimitOnce = true;
  const flakyProvider = makeProvider({
    config: () => configuration(paidEnv),
    transport: async (input) => {
      const body = JSON.parse(input.contents[0].parts[0].text);
      if (body.task === 'VIVA_ANSWER') {
        calls++;
        if (forceRateLimitOnce && calls === 3) {
          forceRateLimitOnce = false;
          throw { status: 429 };
        }
      }
      return smart(input);
    }
  });

  const job = await Job.create({
    owner: owner._id, title: 'Outage Recovery App', source: { type: 'zip', requestHash: 'e'.repeat(64) },
    state: 'INTELLIGENCE_READY',
    roster: [{ _id: new mongoose.Types.ObjectId(), name: 'Test Learner', registration: 'REG-2026-09', key: 'learner-09' }],
    result: workoutAnalyzed.result, quality: workoutAnalyzed.quality,
    automation: { classification: 'AUTHORIZED_EVALUATION', state: 'PENDING', step: 0, nextAt: new Date() }
  });
  for (let i = 0; i < 8; i++) await automationTick(flakyProvider, paidEnv);

  const authHeader = 'Bearer ' + jwt.sign({ id: owner._id }, process.env.JWT_SECRET);
  const doneJob = await Job.findById(job._id).select('+roster').lean();
  const created = await request(app).post(`/api/v3/projects/${job._id}/participants`).set('Authorization', authHeader).send({ memberId: String(doneJob.roster[0]._id) });
  const attemptId = created.body.assessment.id;
  const handoff = await request(app).post(`/api/v3/participant-assessments/${attemptId}/handoff`).set('Authorization', authHeader).send({ revision: created.body.assessment.revision, approveAndFreeze: true });
  const act = await request(app).post('/api/v3/viva/session/activate').set('Origin', paidEnv.CODEDNA_VIVA_PARTICIPANT_ORIGIN).set('X-CodeDNA-Viva', '1').send({ code: handoff.body.code });
  const cookie = act.headers['set-cookie'][0].split(';')[0];
  await request(app).post('/api/v3/viva/session/start').set('Origin', paidEnv.CODEDNA_VIVA_PARTICIPANT_ORIGIN).set('X-CodeDNA-Viva', '1').set('Cookie', cookie).send({ consent: true });

  for (let i = 0; i < 10; i++) {
    const qRes = await request(app).get('/api/v3/viva/session').set('Origin', paidEnv.CODEDNA_VIVA_PARTICIPANT_ORIGIN).set('Cookie', cookie);
    await request(app).post('/api/v3/viva/session/answer')
      .set('Origin', paidEnv.CODEDNA_VIVA_PARTICIPANT_ORIGIN).set('X-CodeDNA-Viva', '1').set('Cookie', cookie)
      .send({ questionId: qRes.body.session.question.id, requestId: crypto.randomUUID(), response: 'React submits to Express, which validates input and persists via Mongoose.' });
  }
  await request(app).post('/api/v3/viva/session/complete').set('Origin', paidEnv.CODEDNA_VIVA_PARTICIPANT_ORIGIN).set('X-CodeDNA-Viva', '1').set('Cookie', cookie).send({});

  const batch = require('../services/VivaV3/evaluation');
  for (let i = 0; i < 5; i++) await batch.tick(flakyProvider, paidEnv);

  const partial = await request(app).get(`/api/v3/participant-assessments/${attemptId}`).set('Authorization', authHeader);
  expect(partial.body.assessment.evaluation).toMatchObject({ status: 'PARTIAL', code: 'RATE_LIMITED' });
  expect(partial.body.assessment.answers).toHaveLength(10);
  expect(partial.body.assessment.answers.filter((a) => a.state === 'ASSESSED')).toHaveLength(2);
  expect(partial.body.assessment.answers.filter((a) => a.state === 'PENDING_REVIEW')).toHaveLength(8);

  // Clear cooldown simulation via fresh non-cooldown provider representing cooled-down quota window and retry
  const healthyProvider = makeProvider({ config: () => configuration(paidEnv), transport: smart });
  await batch.queue(await Participant.findById(attemptId).lean(), partial.body.assessment.revision, healthyProvider, paidEnv);
  for (let i = 0; i < 10; i++) await batch.tick(healthyProvider, paidEnv);

  const finished = await request(app).get(`/api/v3/participant-assessments/${attemptId}`).set('Authorization', authHeader);
  expect(finished.body.assessment.evaluation.status).toBe('COMPLETE');
  expect(finished.body.assessment.answers.every((a) => a.state === 'ASSESSED')).toBe(true);
});
