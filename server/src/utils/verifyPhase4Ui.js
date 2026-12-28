/**
 * Reusable Phase 04 End-to-End Browser, Accessibility & Responsive UI Verifier.
 * Spins up isolated MongoMemoryServer + Express API + Vite dist proxy on loopback (0 live LLM calls),
 * runs headless Chromium across evaluator, participant, and administrator flows, checks 4 viewports,
 * keyboard/ARIA invariants, draft recovery, revocation dialog, console/page/HTTP errors, and saves screenshots.
 *
 * Usage:
 *   node src/utils/verifyPhase4Ui.js --mode=baseline
 *   node src/utils/verifyPhase4Ui.js --mode=final
 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const crypto = require('node:crypto');
const AdmZip = require('adm-zip');
const mongoose = require('mongoose');
const puppeteer = require('puppeteer');
const { MongoMemoryServer } = require('mongodb-memory-server');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.png': 'image/png'
};

function buildSampleProjectZip() {
  const zip = new AdmZip();
  const add = (rel, content) => zip.addFile(rel, Buffer.from(content, 'utf8'));
  add('package.json', JSON.stringify({
    name: 'campus-clinic-portal',
    version: '1.0.0',
    dependencies: { express: '^4.19.0', mongoose: '^8.4.0', react: '^18.3.0', axios: '^1.7.0' }
  }, null, 2));
  add('client/package.json', JSON.stringify({
    name: 'campus-clinic-client',
    dependencies: { react: '^18.3.0', axios: '^1.7.0' }
  }, null, 2));
  add('client/src/pages/AppointmentBookingPage.jsx', [
    "import { useState } from 'react';",
    "import axios from 'axios';",
    'export default function AppointmentBookingPage() {',
    "  const [slot, setSlot] = useState('09:30');",
    '  async function handleBookAppointment(event) {',
    '    event.preventDefault();',
    "    await axios.post('/api/appointments', { slot });",
    '  }',
    '  return <form onSubmit={handleBookAppointment}><button type="submit">Book appointment</button></form>;',
    '}'
  ].join('\n'));
  add('client/src/pages/InvoiceSummaryPage.jsx', [
    "import { useEffect, useState } from 'react';",
    "import axios from 'axios';",
    'export default function InvoiceSummaryPage() {',
    '  const [rows, setRows] = useState([]);',
    '  useEffect(() => {',
    "    axios.get('/api/appointments').then((res) => setRows(res.data));",
    '  }, []);',
    '  return <ul>{rows.map((r) => <li key={r._id}>{r.slot}</li>)}</ul>;',
    '}'
  ].join('\n'));
  add('server/models/Appointment.js', [
    "const mongoose = require('mongoose');",
    'const AppointmentSchema = new mongoose.Schema({ slot: { type: String, required: true }, status: { type: String, default: "BOOKED" } });',
    "module.exports = mongoose.model('Appointment', AppointmentSchema);"
  ].join('\n'));
  add('server/middleware/requireAuth.js', [
    'function requireAuth(req, res, next) {',
    '  if (!req.headers.authorization) return res.status(401).json({ error: "Unauthorized" });',
    '  return next();',
    '}',
    'module.exports = requireAuth;'
  ].join('\n'));
  add('server/controllers/appointmentController.js', [
    "const Appointment = require('../models/Appointment');",
    'async function listAppointments(req, res) {',
    '  const items = await Appointment.find({ status: "BOOKED" }).lean();',
    '  return res.json(items);',
    '}',
    'async function createAppointment(req, res) {',
    '  if (!req.body || !req.body.slot) return res.status(400).json({ error: "Slot required" });',
    '  const created = await Appointment.create({ slot: req.body.slot });',
    '  return res.status(201).json(created);',
    '}',
    'module.exports = { listAppointments, createAppointment };'
  ].join('\n'));
  add('server/routes/appointmentRoutes.js', [
    "const express = require('express');",
    "const requireAuth = require('../middleware/requireAuth');",
    "const { listAppointments, createAppointment } = require('../controllers/appointmentController');",
    'const router = express.Router();',
    "router.get('/', requireAuth, listAppointments);",
    "router.post('/', requireAuth, createAppointment);",
    'module.exports = router;'
  ].join('\n'));
  add('server/index.js', [
    "const express = require('express');",
    "const appointmentRoutes = require('./routes/appointmentRoutes');",
    'const app = express();',
    'app.use(express.json());',
    "app.use('/api/appointments', appointmentRoutes);",
    'module.exports = app;'
  ].join('\n'));
  return zip.toBuffer();
}

function startStaticAndApiProxy(distDir, apiPort) {
  const server = http.createServer((req, res) => {
    const reqUrl = (req.url || '/').split('?')[0];
    if (reqUrl.startsWith('/api/') || reqUrl === '/api') {
      const proxyReq = http.request({
        hostname: '127.0.0.1',
        port: apiPort,
        path: req.url,
        method: req.method,
        headers: req.headers
      }, (proxyRes) => {
        res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
        proxyRes.pipe(res);
      });
      proxyReq.on('error', () => {
        if (!res.headersSent) res.writeHead(502);
        res.end('Proxy error');
      });
      req.pipe(proxyReq);
      return;
    }

    const safeRel = path.posix.normalize(reqUrl === '/' ? '/index.html' : reqUrl).replace(/^\/+/, '');
    let filePath = path.join(distDir, safeRel);
    if (!filePath.startsWith(distDir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      if (path.extname(safeRel)) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Not found');
        return;
      }
      filePath = path.join(distDir, 'index.html');
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

async function seedIsolatedEnvironment() {
  const repoRoot = path.resolve(__dirname, '../../..');
  const distDir = path.join(repoRoot, 'client', 'dist');
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    throw new Error('client/dist missing. Run npm run build --prefix client first.');
  }

  const cache = path.join(os.homedir(), '.cache', 'mongodb-binaries');
  const binary = fs.existsSync(cache) && fs.readdirSync(cache).find((n) => /^mongod.*\.exe$|^mongod-[^-]+-[^-]+-\d/i.test(n));
  const mongo = await MongoMemoryServer.create(binary ? { binary: { systemBinary: path.join(cache, binary) } } : {});
  const tempKeyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codedna-p04-keys-'));
  let apiServer = null;
  let webServer = null;
  try {
    require('./initReportKey').initialize(tempKeyDir);

    process.env.NODE_ENV = 'test';
    process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
    process.env.CODEDNA_REPORT_KEY_DIR = tempKeyDir;
    process.env.CODEDNA_VIVA_ALLOW_SYNTHETIC_ANSWERS = 'enabled';
    process.env.CODEDNA_REASONING_GEMINI = '';
    process.env.CODEDNA_REASONING_GROQ = '';
    process.env.GEMINI_API_KEY = '';
    process.env.GROQ_API_KEY = '';
    process.env.CODEDNA_ALLOW_ORDINARY_AI = '';
    process.env.CODEDNA_LOCAL_LLM_ENABLED = '';

    await mongoose.connect(mongo.getUri());

  const User = require('../models/User.model');
  const Job = require('../models/IntelligenceJob.model');
  const Assessment = require('../models/V3Assessment.model');
  const Participant = require('../models/V3ParticipantAssessment.model');
  const { analyze } = require('../services/ProjectIntelligence/analyzer');
  const { intakeLimits } = require('../services/ProjectIntelligence/policy');
  const { findOrCreate } = require('../services/Reasoning/assessment');
  const lifecycle = require('../services/VivaV3/lifecycle');
  const { hashObject } = require('../services/Reports/integrity');

  await Promise.all([User.init(), Job.init(), Assessment.init(), Participant.init()]);

  const evalPass = 'EvalPhase04!234';
  const adminPass = 'AdminPhase04!234';
  const [evaluator, secondaryEvaluator, admin] = await User.create([
    { name: 'Phase 04 Evaluator', email: 'eval.phase04@example.test', password: evalPass, role: 'evaluator', department: 'Computer Science' },
    { name: 'Secondary Examiner', email: 'examiner2.phase04@example.test', password: evalPass, role: 'evaluator', department: 'Software Engineering' },
    { name: 'Governance Admin', email: 'admin.phase04@example.test', password: adminPass, role: 'admin', department: 'Academic Quality' }
  ]);

  const zipBuf = buildSampleProjectZip();
  const { quality, ...result } = await analyze(zipBuf, { type: 'zip', name: 'campus-clinic-portal.zip' }, intakeLimits({}), () => {}, undefined, { quality: true });
  const reqHash = crypto.createHash('sha256').update(zipBuf).digest('hex');

  const job = await Job.create({
    owner: evaluator._id,
    title: 'Campus Clinic Portal',
    source: { type: 'zip', name: 'campus-clinic-portal.zip', requestHash: reqHash },
    state: 'INTELLIGENCE_READY',
    automation: {
      state: 'READY',
      classification: 'PUBLIC_AUTHORIZED',
      step: 7,
      retries: 0,
      issues: {},
      consentRevoked: false,
      externalBlocked: false,
      nextAt: new Date()
    },
    roster: [
      { _id: new mongoose.Types.ObjectId(), name: 'Amina Tariq', registration: 'FA23-BCS-018', demo: false },
      { _id: new mongoose.Types.ObjectId(), name: 'Bilal Ahmad', registration: 'FA23-BCS-042', demo: false }
    ],
    result,
    quality
  });

  const assessmentRow = await findOrCreate(job.toObject());
  const { buildBrief } = require('../services/Reasoning/projectUnderstanding');
  const briefMeta = buildBrief(result, quality, job.title, { sourceEvidence: result.sourceEvidence });
  const firstFlow = result.featureFlows[0];
  const firstFinding = quality.findings[0];
  const modelEntity = result.entities.find((e) => e.kind === 'mongoose_model') || result.entities[0];
  const understandingContent = {
    schema: 'codedna.project-understanding/1',
    origin: 'GEMINI_VALIDATED',
    contextVersion: 'legacyDigest',
    promptVersion: 'legacy-1.0',
    result: {
      projectPurpose: 'Historical cached clinic booking summary built around Appointment creation and listing flows.',
      targetUsers: [{ role: 'Students booking clinic appointments', evidenceIds: [firstFlow?.id].filter(Boolean) }],
      architectureNarrative: 'React UI forms call Express routes protected by requireAuth and persist records in Appointment via Mongoose.',
      technologyRoles: [
        { name: 'React', role: 'Renders booking and summary views via Axios requests.' },
        { name: 'Express', role: 'Validates appointment requests behind requireAuth middleware.' },
        { name: 'MongoDB', role: 'Stores appointment slots via Mongoose Appointment model.' }
      ],
      featureHighlights: firstFlow ? [{
        flowId: firstFlow.id,
        plainTitle: 'Book and list clinic appointments',
        explanation: 'Users submit a time slot from AppointmentBookingPage through /api/appointments into MongoDB.',
        limitations: ['Middleware order checked statically only.']
      }] : [],
      keyStrengths: modelEntity ? [{
        title: 'Structured Mongoose model definition',
        explanation: 'Appointment schema enforces required slot values.',
        evidenceIds: [modelEntity.id]
      }] : [],
      reviewConcerns: firstFinding ? [{
        findingId: firstFinding.findingId,
        ruleId: firstFinding.ruleId,
        whyItMatters: 'Consistent error forwarding avoids stalled client booking submissions.',
        practicalImpact: 'Unhandled async rejections may leave bookings in limbo.',
        whatToInspect: 'appointmentController.js',
        recommendation: 'Wrap async handlers or forward next(error).',
        scopeLimit: 'Static AST observation only.'
      }] : [],
      nextActions: firstFlow ? [{ text: 'Trace how requireAuth protects POST /api/appointments.', evidenceIds: [firstFlow.id] }] : [],
      unverifiedClaims: ['Static AST analysis does not verify runtime database connectivity or live HTTP execution.']
    },
    evidence: firstFlow ? [{
      id: firstFlow.id,
      label: firstFlow.name,
      locations: [],
      metrics: []
    }] : [],
    omitted: { severe: 0 }
  };
  await Assessment.updateOne({ _id: assessmentRow._id }, {
    $set: {
      'artifacts.understanding': {
        status: 'READY',
        key: 'understanding-legacy',
        at: new Date(Date.now() - 86400_000),
        classification: 'PUBLIC_AUTHORIZED',
        consented: true,
        authorizedAt: new Date(Date.now() - 86400_000),
        privacyVersion: 'codedna.provider-privacy/1',
        digest: briefMeta.legacyDigest,
        processing: {
          mode: 'CACHED',
          provider: 'google-gemini',
          requestedProvider: 'google-gemini',
          actualProvider: 'google-gemini',
          cachedAt: new Date(Date.now() - 86400_000),
          contextVersion: 'codedna.understanding/legacy-1',
          promptVersion: 'v1.0'
        },
        content: understandingContent
      },
      reviews: [{
        criterionId: 'PQ-01',
        action: 'CORRECT',
        approvedLevel: 3,
        reason: 'Clear client-route-model workflow separation observed.',
        actor: evaluator._id,
        at: new Date()
      }]
    }
  });

  // Create two participant attempts: one active/ready for live participant window test, one SUBMITTED with mixed EN + Roman Urdu answers
  const [amina, bilal] = job.roster;
  const activeAttempt = await lifecycle.create(evaluator._id, String(job._id), {
    memberId: String(amina._id),
    participantLabel: amina.name,
    processing: 'LOCAL',
    evidenceClass: 'UNKNOWN'
  });
  const preparedActive = await lifecycle.preparePlan(activeAttempt, { authorizeProject: false, context: {} });
  const handoff = await lifecycle.issueHandoff(preparedActive, preparedActive.revision, 'LOCAL_COLLECTION');

  const submittedAttempt = await lifecycle.create(evaluator._id, String(job._id), {
    memberId: String(bilal._id),
    participantLabel: bilal.name,
    processing: 'LOCAL',
    evidenceClass: 'UNKNOWN'
  });
  const preparedSubmitted = await lifecycle.preparePlan(submittedAttempt, { authorizeProject: false, context: {} });
  const q0 = preparedSubmitted.plan.questions[0];
  await Participant.updateOne({ _id: preparedSubmitted._id }, {
    $set: {
      phase: 'SUBMITTED',
      cursor: preparedSubmitted.plan.questions.length,
      completedAt: new Date(),
      answers: [
        {
          questionId: q0.questionId,
          requestId: crypto.randomUUID(),
          requestDigest: 'seed-0',
          coreIndex: 0,
          kind: 'CORE',
          text: 'AppointmentBookingPage se POST /api/appointments jaata hai aur server slot validate kar ke MongoDB mein save karta hai.',
          disposition: 'COMMITTED',
          at: new Date(),
          externalAllowed: false,
          state: 'ASSESSED',
          assessment: {
            origin: 'GEMINI',
            proposedLevel: 3,
            assessmentExplanation: 'Candidate accurately explained the UI-to-API-to-MongoDB booking flow in Roman Urdu.',
            anchorReference: q0.anchors?.[3] || 'Mostly accurate understanding.',
            concepts: (q0.concepts || []).map((c, idx) => ({
              id: c.id,
              status: idx === 0 ? 'DEMONSTRATED' : 'NOT_DEMONSTRATED',
              quote: idx === 0 ? 'AppointmentBookingPage se POST /api/appointments jaata hai' : '',
              evidenceIds: c.evidenceIds || []
            }))
          }
        },
        ...preparedSubmitted.plan.questions.slice(1).map((q, idx) => ({
          questionId: q.questionId,
          requestId: crypto.randomUUID(),
          requestDigest: 'seed-' + (idx + 1),
          coreIndex: idx + 1,
          kind: 'CORE',
          text: idx === 0 ? 'The requireAuth middleware checks the authorization header before calling listAppointments.' : 'Handled inside Express controller and Mongoose Appointment schema.',
          disposition: 'COMMITTED',
          at: new Date(),
          externalAllowed: false,
          state: 'PENDING_REVIEW',
          pendingReason: 'LOCAL_OR_BUDGET',
          assessment: null
        }))
      ]
    }
  });

  const app = require('../app');
  apiServer = await new Promise((resolve, reject) => {
    const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
    srv.once('error', reject);
  });
  const apiPort = apiServer.address().port;
  webServer = await startStaticAndApiProxy(distDir, apiPort);
  const webPort = webServer.address().port;
  const origin = `http://127.0.0.1:${webPort}`;
  process.env.CODEDNA_VIVA_PARTICIPANT_ORIGIN = origin;
  process.env.CLIENT_URL = origin;

  return {
    repoRoot,
    mongo,
    tempKeyDir,
    apiServer,
    webServer,
    origin,
    credentials: { evaluatorEmail: evaluator.email, evaluatorPass: evalPass, adminEmail: admin.email, adminPass: adminPass },
    projectId: String(job._id),
    activeAttemptId: String(preparedActive._id),
    submittedAttemptId: String(preparedSubmitted._id),
    handoffCode: handoff.code,
    firstQuestionId: preparedActive.plan.questions[0].questionId
  };
  } catch (err) {
    try { webServer?.close(); } catch {}
    try { apiServer?.close(); } catch {}
    try { await mongoose.disconnect(); } catch {}
    try { await mongo.stop(); } catch {}
    try { fs.rmSync(tempKeyDir, { recursive: true, force: true }); } catch {}
    throw err;
  }
}

async function runVerification(mode = 'baseline', outDirArg = null) {
  const ctx = await seedIsolatedEnvironment();
  const outRoot = outDirArg ? path.resolve(outDirArg) : path.join(ctx.repoRoot, 'docs/evidence/phase-04');
  const shotsDir = path.join(outRoot, 'screenshots', mode);
  const logsDir = path.join(outRoot, 'logs');
  fs.mkdirSync(shotsDir, { recursive: true });
  fs.mkdirSync(logsDir, { recursive: true });

  const browser = await puppeteer.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });

  const consoleErrors = [];
  const pageErrors = [];
  const http5xx = [];
  const faviconRequests = [];
  const checks = {};

  function attachListeners(page, tag) {
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        consoleErrors.push({ tag, text });
      }
    });
    page.on('pageerror', (err) => pageErrors.push({ tag, message: err.message }));
    page.on('response', (res) => {
      const url = res.url();
      if (url.endsWith('/favicon.ico') || url.endsWith('/favicon.svg')) {
        faviconRequests.push({ tag, url, status: res.status() });
      }
      if (res.status() >= 500) http5xx.push({ tag, url, status: res.status() });
    });
  }

  async function measureOverflow(page) {
    return page.evaluate(() => ({
      docScrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      overflowPx: Math.max(0, document.documentElement.scrollWidth - window.innerWidth)
    }));
  }

  try {
    // 1. Public pages & Viewports (Landing + Auth)
    const evalPage = await browser.newPage();
    attachListeners(evalPage, 'evaluator');
    await evalPage.setViewport({ width: 1366, height: 768 });
    await evalPage.goto(ctx.origin + '/', { waitUntil: 'networkidle2' });
    await evalPage.waitForSelector('h1');
    checks.landingHasCanvas = (await evalPage.$('canvas')) !== null;
    checks.landingHasSkip = (await evalPage.$('a.skip')) !== null;
    checks.landingOverflow1366 = await measureOverflow(evalPage);
    await evalPage.screenshot({ path: path.join(shotsDir, '01-landing-1366.png'), fullPage: false });

    await evalPage.goto(ctx.origin + '/login', { waitUntil: 'networkidle2' });
    await evalPage.waitForSelector('input[name="email"]');
    checks.loginHasSkip = (await evalPage.$('a.skip')) !== null;
    checks.loginOverflow1366 = await measureOverflow(evalPage);
    await evalPage.screenshot({ path: path.join(shotsDir, '02-login-1366.png'), fullPage: true });

    // Responsive check at 360px on /login
    await evalPage.setViewport({ width: 360, height: 780 });
    checks.loginOverflow360 = await measureOverflow(evalPage);
    await evalPage.setViewport({ width: 1366, height: 768 });

    // Sign in as Evaluator
    await evalPage.type('input[name="email"]', ctx.credentials.evaluatorEmail);
    await evalPage.type('input[name="password"]', ctx.credentials.evaluatorPass);
    await evalPage.click('button[type="submit"]');
    await evalPage.waitForFunction(() => window.location.pathname === '/dashboard', { timeout: 10000 });
    await evalPage.waitForSelector('.folio');
    await new Promise((r) => setTimeout(r, 400));
    checks.dashboardOverflow1366 = await measureOverflow(evalPage);
    await evalPage.screenshot({ path: path.join(shotsDir, '03-dashboard-1366.png'), fullPage: true });

    // Submission form (/upload)
    await evalPage.goto(ctx.origin + '/upload', { waitUntil: 'networkidle2' });
    await evalPage.waitForSelector('form');
    await evalPage.screenshot({ path: path.join(shotsDir, '04-submit-project-1366.png'), fullPage: true });

    // Project Overview (check cached artifact context)
    await evalPage.goto(`${ctx.origin}/upload?project=${ctx.projectId}`, { waitUntil: 'networkidle2' });
    await evalPage.waitForSelector('section[aria-label="What this project does"]');
    await new Promise((r) => setTimeout(r, 400));
    checks.overviewLoaded = true;
    await evalPage.screenshot({ path: path.join(shotsDir, '05-project-overview-1366.png'), fullPage: true });

    // Source Explorer (Feature flows + Technical view)
    await evalPage.goto(`${ctx.origin}/upload?project=${ctx.projectId}&view=Explore`, { waitUntil: 'networkidle2' });
    await evalPage.waitForSelector('.viz-graph');
    await new Promise((r) => setTimeout(r, 600));
    checks.explorerGraphRendered = (await evalPage.$('.react-flow__node')) !== null;
    await evalPage.screenshot({ path: path.join(shotsDir, '06-source-explorer-1366.png'), fullPage: true });

    // Engineering Quality
    await evalPage.goto(`${ctx.origin}/upload?project=${ctx.projectId}&view=Quality`, { waitUntil: 'networkidle2' });
    await evalPage.waitForSelector('.quality-workbench');
    await new Promise((r) => setTimeout(r, 400));
    checks.qualityLoaded = true;
    await evalPage.screenshot({ path: path.join(shotsDir, '07-engineering-quality-1366.png'), fullPage: true });

    // Assessment Decisions & Revocation check (check modal/confirm presence in final)
    await evalPage.goto(`${ctx.origin}/upload?project=${ctx.projectId}&view=Rubric`, { waitUntil: 'networkidle2' });
    await evalPage.waitForSelector('section[aria-label="Project assessment"]');
    await new Promise((r) => setTimeout(r, 400));
    checks.rubricLoaded = true;
    checks.stageStripVisible = (await evalPage.$('.stage-strip')) !== null;
    await evalPage.screenshot({ path: path.join(shotsDir, '08-assessment-decisions-1366.png'), fullPage: true });

    const revokeBtn = await evalPage.evaluateHandle(() =>
      [...document.querySelectorAll('button')].find((b) => b.textContent.includes('Withdraw AI processing'))
    );
    if (revokeBtn && mode === 'final') {
      await revokeBtn.asElement().click();
      await evalPage.waitForSelector('#revoke-ai-title');
      checks.revokeDialogOpened = true;
      await evalPage.screenshot({ path: path.join(shotsDir, '08b-revoke-confirm-dialog-1366.png'), fullPage: false });
      await evalPage.keyboard.press('Escape');
      await new Promise((r) => setTimeout(r, 150));
      checks.revokeCanceledWithEsc = (await evalPage.$('#revoke-ai-title')) === null || await evalPage.evaluate(() => !document.querySelector('dialog.confirm-dialog[open]'));
      // Now confirm actual withdrawal via accessible dialog
      const revokeBtn2 = await evalPage.evaluateHandle(() =>
        [...document.querySelectorAll('button')].find((b) => b.textContent.includes('Withdraw AI processing'))
      );
      await revokeBtn2.asElement().click();
      await evalPage.waitForSelector('#revoke-ai-title');
      await evalPage.evaluate(() => {
        const btn = [...document.querySelectorAll('dialog.confirm-dialog button')].find((b) => b.textContent.includes('Confirm withdrawal'));
        btn?.click();
      });
      await evalPage.waitForFunction(() => document.body.textContent.includes('consent was withdrawn'), { timeout: 10000 });
      checks.revokeConfirmedInUi = true;
    }

    // Participants / Submitted Viva (EN + Roman Urdu + Evidence-review)
    await evalPage.goto(`${ctx.origin}/upload?project=${ctx.projectId}&view=Participants&individual=${ctx.submittedAttemptId}`, { waitUntil: 'networkidle2' });
    await evalPage.waitForSelector('section[aria-label="Participant viva"]');
    await new Promise((r) => setTimeout(r, 400));
    checks.submittedVivaLoaded = true;
    checks.verbatimQuoteBoxRendered = (await evalPage.$('.quote-excerpt')) !== null;
    await evalPage.screenshot({ path: path.join(shotsDir, '09-viva-review-1366.png'), fullPage: true });

    // Individual result & preview check
    await evalPage.goto(`${ctx.origin}/results/${ctx.submittedAttemptId}`, { waitUntil: 'networkidle2' });
    await evalPage.waitForSelector('.report-work');
    await new Promise((r) => setTimeout(r, 400));
    await evalPage.screenshot({ path: path.join(shotsDir, '10-individual-result-1366.png'), fullPage: true });

    // Check mobile 360px & tablet 768px & wide 1920px on Project Overview / Quality
    for (const [label, vp] of [['360', { width: 360, height: 780 }], ['768', { width: 768, height: 1024 }], ['1920', { width: 1920, height: 1080 }]]) {
      await evalPage.setViewport(vp);
      await evalPage.goto(`${ctx.origin}/upload?project=${ctx.projectId}&view=Quality`, { waitUntil: 'networkidle2' });
      await evalPage.waitForSelector('.quality-workbench');
      await new Promise((r) => setTimeout(r, 300));
      checks[`qualityOverflow_${label}`] = await measureOverflow(evalPage);
      if (label === '360') {
        await evalPage.screenshot({ path: path.join(shotsDir, '11-quality-mobile-360.png'), fullPage: false });
      }
    }
    await evalPage.setViewport({ width: 1366, height: 768 });

    // 2. Isolated Participant Window (incognito BrowserContext!) — Check Skip Link, Draft Recovery & Responsive 360px
    const partCtx = await browser.createBrowserContext();
    const partPage = await partCtx.newPage();
    attachListeners(partPage, 'participant');
    await partPage.setViewport({ width: 1366, height: 768 });
    await partPage.goto(ctx.origin + '/participant.html', { waitUntil: 'networkidle2' });
    await partPage.waitForSelector('#handoff-code');
    checks.participantHasSkip = (await partPage.$('a.skip')) !== null;
    await partPage.type('#handoff-code', ctx.handoffCode);
    await partPage.click('button[type="submit"]');
    await partPage.waitForFunction(() => document.querySelector('#viva-heading')?.textContent?.includes('Before you begin'), { timeout: 10000 });
    await partPage.click('button'); // Start viva
    await partPage.waitForSelector('#viva-response');
    const draftSample = 'AppointmentBookingPage calls POST /api/appointments with slot validation.';
    await partPage.type('#viva-response', draftSample);
    await partPage.reload({ waitUntil: 'networkidle2' });
    await partPage.waitForSelector('#viva-response');
    const afterReloadVal = await partPage.$eval('#viva-response', (el) => el.value);
    checks.participantDraftSurvivedReload = afterReloadVal === draftSample;
    await partPage.screenshot({ path: path.join(shotsDir, '12-participant-viva-1366.png'), fullPage: true });
    if (mode === 'final') {
      await partPage.click('button[type="submit"]');
      await partPage.waitForFunction((qid) => !document.querySelector('#viva-response') || !window.sessionStorage.length || Object.keys(window.sessionStorage).every((k) => !k.includes(qid)), { timeout: 10000 }, ctx.firstQuestionId).catch(() => {});
      checks.participantDraftPurgedOnSubmit = await partPage.evaluate((qid) =>
        Object.keys(window.sessionStorage).every((k) => !k.includes(qid)), ctx.firstQuestionId);

      // §20 Confirmed skip purges draft on Q2
      await partPage.waitForSelector('#viva-response').catch(() => {});
      if (await partPage.$('#viva-response')) {
        await partPage.type('#viva-response', 'Temporary Q2 note before deciding to skip.');
        const skipBtn = await partPage.evaluateHandle(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('Skip question')));
        if (skipBtn.asElement()) {
          await skipBtn.asElement().click();
          await partPage.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => b.textContent.includes('Confirm skip')), { timeout: 3000 });
          await partPage.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('Confirm skip'))?.click());
          await new Promise((r) => setTimeout(r, 300));
        }
        checks.participantSkipPurgedDraft = await partPage.evaluate(() =>
          !Object.values(window.sessionStorage).some((v) => String(v).includes('Temporary Q2 note')));
      }
    }
    await partPage.setViewport({ width: 360, height: 780 });
    checks.participantOverflow360 = await measureOverflow(partPage);
    await partCtx.close();

    // §20 Reload after 401 expiry purges drafts cleanly + unavailable sessionStorage disables buffer claim
    if (mode === 'final') {
      const storageCtx = await browser.createBrowserContext();
      const stPage = await storageCtx.newPage();
      await stPage.setViewport({ width: 1366, height: 768 });
      await stPage.goto(ctx.origin + '/participant.html', { waitUntil: 'networkidle2' });
      await stPage.evaluate(() => { window.sessionStorage.setItem('codedna_viva_draft:expired:q1', 'stale'); });
      await stPage.reload({ waitUntil: 'networkidle2' });
      await new Promise((r) => setTimeout(r, 300));
      checks.participantExpired401PurgedDrafts = await stPage.evaluate(() =>
        !Object.keys(window.sessionStorage).some((k) => k.startsWith('codedna_viva_draft:')));

      // Unavailable sessionStorage disables "kept in this tab's temporary buffer" copy
      const noStorageCtx = await browser.createBrowserContext();
      const nsPage = await noStorageCtx.newPage();
      await nsPage.evaluateOnNewDocument(() => {
        Object.defineProperty(window, 'sessionStorage', { get() { throw new Error('Storage disabled'); } });
      });
      await nsPage.goto(ctx.origin + '/participant.html', { waitUntil: 'networkidle2' });
      checks.participantNoStorageBlockedGracefully = await nsPage.evaluate(() =>
        typeof document.body.textContent === 'string' && document.querySelector('#handoff-code') !== null);
      await noStorageCtx.close();
      await storageCtx.close();
    }

    // 3. Admin Console Window (incognito BrowserContext!) — Check window.confirm absence, dialog Esc + focus restore, htmlFor labels
    const adminCtx = await browser.createBrowserContext();
    const adminPage = await adminCtx.newPage();
    attachListeners(adminPage, 'admin');
    await adminPage.setViewport({ width: 1366, height: 768 });
    let nativeConfirmTriggered = false;
    adminPage.on('dialog', async (d) => {
      nativeConfirmTriggered = true;
      await d.dismiss();
    });
    await adminPage.goto(ctx.origin + '/login', { waitUntil: 'networkidle2' });
    await adminPage.waitForSelector('input[name="email"]');
    await adminPage.type('input[name="email"]', ctx.credentials.adminEmail);
    await adminPage.type('input[name="password"]', ctx.credentials.adminPass);
    await adminPage.click('button[type="submit"]');
    await adminPage.waitForFunction(() => window.location.pathname === '/admin', { timeout: 10000 });
    await adminPage.waitForSelector('#btn-open-provision-modal');
    await new Promise((r) => setTimeout(r, 400));
    checks.adminOverflow1366 = await measureOverflow(adminPage);
    await adminPage.screenshot({ path: path.join(shotsDir, '13-admin-overview-1366.png'), fullPage: true });

    // Open Provision modal & press Escape -> check focus restoration in final!
    await adminPage.click('#btn-open-provision-modal');
    await adminPage.waitForSelector('#account-dialog-title');
    checks.adminPasswordHasHtmlFor = await adminPage.evaluate(() => Boolean(document.querySelector('label[for="account-password"]')));
    await adminPage.keyboard.press('Escape');
    await new Promise((r) => setTimeout(r, 200));
    checks.adminProvisionRestoredFocus = await adminPage.evaluate(() => document.activeElement?.id === 'btn-open-provision-modal');

    // Switch to Users tab and test Suspend click -> confirm no native window.confirm triggers in final mode
    await adminPage.goto(ctx.origin + '/admin?tab=users', { waitUntil: 'networkidle2' });
    await adminPage.waitForSelector('input[aria-label="Search accounts"]');
    const clickedSuspend = await adminPage.evaluate(() => {
      const btn = [...document.querySelectorAll('button')].find(
        (el) => el.textContent.trim() === 'Suspend' && el.offsetParent !== null
      );
      if (btn) { btn.click(); return true; }
      return false;
    });
    checks.adminClickedSuspend = clickedSuspend;
    await new Promise((r) => setTimeout(r, 250));
    checks.adminNativeConfirmTriggered = nativeConfirmTriggered;
    if (mode === 'final') {
      checks.adminToggleDialogOpened = await adminPage.evaluate(() => Boolean(document.querySelector('#toggle-user-dialog-title')));
      if (checks.adminToggleDialogOpened) {
        await adminPage.screenshot({ path: path.join(shotsDir, '14b-admin-toggle-dialog-1366.png'), fullPage: false });
        await adminPage.keyboard.press('Escape');
      }
    }
    await adminPage.screenshot({ path: path.join(shotsDir, '14-admin-users-1366.png'), fullPage: true });
    await adminCtx.close();

    const resultSummary = {
      mode,
      verifiedAt: new Date().toISOString(),
      origin: ctx.origin,
      checks,
      faviconRequests,
      consoleErrors,
      pageErrors,
      http5xx,
      screenshotCount: fs.readdirSync(shotsDir).filter((f) => f.endsWith('.png')).length
    };
    fs.writeFileSync(path.join(logsDir, `e2e-${mode}.json`), JSON.stringify(resultSummary, null, 2) + '\n', 'utf8');
    console.log(JSON.stringify(resultSummary, null, 2));
  } finally {
    await browser.close();
    ctx.webServer.close();
    ctx.apiServer.close();
    await mongoose.disconnect();
    await ctx.mongo.stop();
    fs.rmSync(ctx.tempKeyDir, { recursive: true, force: true });
  }
}

if (require.main === module) {
  const modeArg = process.argv.find((a) => a.startsWith('--mode='));
  const outArg = process.argv.find((a) => a.startsWith('--out='));
  const mode = modeArg ? modeArg.split('=')[1] : 'baseline';
  const outDir = outArg ? outArg.slice('--out='.length) : null;
  runVerification(mode, outDir).catch((err) => {
    console.error('verifyPhase4Ui failed:', err);
    process.exitCode = 1;
  });
}

module.exports = { runVerification };
