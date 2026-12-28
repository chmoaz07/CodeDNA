/**
 * @file src/utils/runBenchmarks.js
 * @description Reproducible Empirical Evaluation & Benchmarking Suite for CodeDNA v2.0.
 * Measures end-to-end pipeline latency, ProjectBlueprintExtractor recall, ISO/IEC 5055
 * quality discrimination (clean vs. high-debt MERN vs. MEAN), Ed25519 tamper detection,
 * and SOLO Viva anti-cheat discrimination across 3 candidate profiles.
 *
 * Runs isolated in MongoMemoryServer (zero side effects on persistent server/data/).
 * Default mode runs deterministically offline; pass `--live-gemini` to benchmark live XAI.
 */
'use strict';

require('dotenv').config();
const fs = require('fs');
const os = require('os');
const path = require('path');
const AdmZip = require('adm-zip');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const liveGemini = process.argv.includes('--live-gemini');
if (!liveGemini) {
  // Force deterministic offline mode by default for 100% reproducible thesis runs
  process.env.GEMINI_API_KEY = '';
}
process.env.NODE_ENV = 'test';

const User = require('../models/User.model');
const AuditReport = require('../models/AuditReport.model');
const AssessmentSession = require('../models/AssessmentSession.model');
const { runAuditPipeline } = require('../services/queueService');
const cryptoService = require('../services/CryptoService');
const vivaService = require('../services/vivaService');

function findCachedMongodBinary() {
  const cacheDir = path.join(os.homedir(), '.cache', 'mongodb-binaries');
  if (!fs.existsSync(cacheDir)) return null;
  const entries = fs.readdirSync(cacheDir);
  const exe = entries.find((name) => /^mongod.*\.exe$/i.test(name) || /^mongod-[^-]+-[^-]+-\d/.test(name));
  return exe ? path.join(cacheDir, exe) : null;
}

function zipFixture(srcDir, outZipPath) {
  const zip = new AdmZip();
  zip.addLocalFolder(srcDir);
  zip.writeZip(outZipPath);
  return outZipPath;
}

function assert(cond, msg) {
  if (!cond) throw new Error(`Benchmark Assertion Failed: ${msg}`);
}

function buildGenuineAnswer(q) {
  const fileBase = path.posix.basename(q.targetFile || 'index.js');
  const fnName = q.targetFunction || 'handler';
  const qText = `${q.question || ''} ${(q.expectedAnswerGuide || []).join(' ')}`;

  if (/populate/i.test(qText)) {
    return (
      `Because Order stores user and product as Mongoose ObjectId references (ref: 'User' and ref: 'Product') instead of duplicating nested product fields, ` +
      `getMyOrders in ${fileBase} chains .populate('product') on Order.find({ user: req.user.id }). That performs an automatic lookup to embed each Product document ` +
      `in the single JSON response inside try/catch, returning HTTP 200 to ShopPage.jsx or HTTP 500 if the database query throws.`
    );
  }

  if (/protect|jwt|bearer|token|unauthorized/i.test(`${qText} ${fileBase} ${fnName}`)) {
    return (
      `In ${fileBase}, the ${fnName} middleware secures protected routes before controllers run: it inspects req.headers.authorization, rejects missing headers that lack the 'Bearer ' prefix with HTTP 401, ` +
      `extracts the JWT via header.slice(7), and validates its signature using jwt.verify(token, process.env.JWT_SECRET). Attaching the decoded payload to req.user lets downstream handlers like placeOrder use req.user.id safely, while invalid or expired tokens fall into catch and fail fast with 401.`
    );
  }

  if (/what_if_debugging/i.test(String(q.category || '')) || /modify|search|req\.query|add a|extend|what happens if/i.test(q.question || '')) {
    if (/listProducts|search|filter|query/i.test(`${qText} ${fnName}`)) {
      return (
        `To extend ${fnName} in ${fileBase} with query filtering or error resilience, I would read req.query.search, normalize and sanitize it cleanly (escaping regex metacharacters or matching safely on title), ` +
        `build a conditional filter object passed into Product.find(filter).limit(50), and preserve the try/catch returning 500 on DB failure. On the client, shopSlice.js's fetchShopProducts thunk would pass the search query parameter while ShopPage.jsx and product.test.js Jest tests verify edge cases like empty queries.`
      );
    }
    return (
      `Modifying or debugging ${fnName} in ${fileBase} requires coordinated updates across schema, API validation, and frontend error state: first update the Mongoose schema constraints in server/models/, ` +
      `then adjust the controller's request destructuring and input checks inside try/catch so malformed inputs or invalid ObjectIds return 400/404 cleanly instead of crashing the server with an unhandled rejection, ` +
      `and finally update ShopPage.jsx and shopSlice.js extraReducers (.rejected) along with Jest tests in server/tests/.`
    );
  }

  if (/listProducts|limit\s*\(/i.test(`${qText} ${fnName}`)) {
    return (
      `Inside ${fileBase}, ${fnName} queries the Product collection using Product.find({}).limit(50) so that an unbounded catalog cannot exhaust server memory or serialize oversized JSON payloads to React. ` +
      `Wrapping the await call inside try/catch ensures HTTP 200 returns { products: items } when healthy, whereas any MongoDB failure returns HTTP 500 cleanly without crashing Express.`
    );
  }

  if (/createProduct/i.test(`${qText} ${fnName}`)) {
    return (
      `In ${fileBase}, ${fnName} extracts { title, sku, price, stock } from req.body and enforces validation before writing to MongoDB: if title or sku is missing or Number(price) <= 0, ` +
      `it exits early with HTTP 400. Otherwise it coerces field types explicitly into Product.create(...) inside try/catch, returning HTTP 201 with { product } or HTTP 500 on unexpected errors.`
    );
  }

  if (/placeOrder|\/api\/orders|orderController|orderRoutes/i.test(`${qText} ${fileBase} ${fnName}`)) {
    return (
      `Tracing ${fnName} in ${fileBase}: a client checkout POST to /api/orders enters server/index.js (protected by helmet, express.json, and rateLimit), passes authMiddleware.protect to verify JWT req.user.id, ` +
      `and executes placeOrder in orderController.js. PlaceOrder verifies Number.isInteger(qty) >= 1 (400 if invalid), queries Product.findById(productId) (404 if missing), calculates totalAmount = product.price * qty server-side to prevent price tampering, and creates the Order returning 201 (or 500 inside catch).`
    );
  }

  if (/User|passwordHash|email.*unique|role.*customer/i.test(`${qText} ${fileBase} ${fnName}`)) {
    return (
      `In ${fileBase} (${fnName}), the User Mongoose schema stores identity fields cleanly: email is required and indexed unique: true to prevent duplicate accounts, ` +
      `passwords are stored in passwordHash rather than plaintext, and role uses an explicit enum ['customer', 'admin'] defaulting to 'customer'. ` +
      `Combined with { timestamps: true }, authentication and authorization in authMiddleware.protect can verify JWT identities and role boundaries reliably.`
    );
  }

  if (/shopSlice|createAsyncThunk|extraReducers|rejected|fetchShopProducts|submitShopOrder/i.test(`${qText} ${fileBase} ${fnName}`)) {
    return (
      `In shopSlice.js (${fnName}), Redux Toolkit manages asynchronous state with createAsyncThunk (fetchShopProducts hitting GET /api/products and submitShopOrder hitting POST /api/orders). ` +
      `Rather than leaving async actions unhandled, extraReducers handles .pending, .fulfilled, and .rejected cases cleanly, setting status='failed' and storing state.error so ShopPage.jsx displays failures gracefully instead of swallowing errors.`
    );
  }

  if (/ShopPage|handleCheckout|checkoutError|response\.ok|useEffect|useDispatch/i.test(`${qText} ${fileBase} ${fnName}`)) {
    return (
      `In ShopPage.jsx (${fnName}), the component loads products via useDispatch(fetchShopProducts()) inside useEffect and reads state.shop.products with useSelector. ` +
      `When handleCheckout submits an order, it clears checkoutError, wraps await fetch('/api/orders') in try/catch, checks if (!response.ok) to throw on HTTP errors, and dispatches submitShopOrder while updating role="alert" UI state if anything fails.`
    );
  }

  // Fallback for general server/index.js, helmet, rateLimit, or schema design questions
  return (
    `Looking at ${fileBase} (${fnName}), the application follows layered MERN separation: server/index.js configures helmet(), express.json(), and rateLimit({ windowMs: 15*60*1000, max: 100 }) before mounting /api/products and /api/orders. ` +
    `Requests pass through protect JWT verification and schema/controller validation in try/catch (returning 400/401/404/500 cleanly) while React ShopPage.jsx and shopSlice.js handle UI updates and rejected async thunks cleanly.`
  );
}

function buildSurfaceAnswer(q) {
  const fileBase = path.posix.basename(q.targetFile || 'index.js');
  const fnName = q.targetFunction || 'the handler';
  const cat = String(q.category || '').toLowerCase();

  if (cat === 'system_overview') {
    return `${fileBase} connects with the REST API routes using Express and React hooks so pages load product and order lists cleanly.`;
  }
  if (cat === 'feature_flow') {
    return `The client calls the Express route in ${fileBase}, middleware runs first, and then ${fnName} talks to MongoDB and sends back a JSON payload.`;
  }
  if (cat === 'db_api_design') {
    return `In ${fileBase}, Mongoose models store document IDs and fields for users, products, and orders so ${fnName} queries collections directly.`;
  }
  if (cat === 'business_logic') {
    return `Inside ${fileBase}, ${fnName} validates basic values, invokes a Mongoose query on the collection, and returns status codes in a JSON response.`;
  }
  return `To add that change in ${fileBase}, we update ${fnName} to read the new input value and pass the updated field along to the database query.`;
}

function buildVibeCoderAnswer(q, idx = 0) {
  if (idx % 2 === 0) {
    // Pure buzzword stuffing without any coherent explanation or verbs
    const keywords = (q.expectedConcepts || []).slice(0, 3).join(' ');
    return `${keywords} MERN Express MongoDB React JWT Mongoose schema controller middleware`.trim();
  }
  // Prompt-echo: copies the question prompt back with minimal filler
  return String(q.question || 'Explain architecture Express Mongoose middleware route').trim();
}

async function run() {
  const cachedBinary = findCachedMongodBinary();
  const mongoServer = await MongoMemoryServer.create({
    ...(cachedBinary ? { binary: { systemBinary: cachedBinary } } : {}),
    instance: { launchTimeout: 30000 }
  });
  await mongoose.connect(mongoServer.getUri());

  const tmpZipDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codedna-bench-'));

  try {
    const dev = await User.create({
      name: 'Benchmark Examiner',
      email: 'bench@codedna.edu.pk',
      password: 'Password@123',
      role: 'evaluator'
    });

    const fixtures = [
      {
        key: 'clean-mern-shop',
        label: 'Clean MERN Shop',
        dir: path.resolve(__dirname, '../tests/fixtures/benchmarks/clean-mern-shop')
      },
      {
        key: 'debt-mern-shop',
        label: 'High-Debt Vibe MERN Shop',
        dir: path.resolve(__dirname, '../tests/fixtures/benchmarks/debt-mern-shop')
      },
      {
        key: 'mean-app',
        label: 'MEAN Reference App',
        dir: path.resolve(__dirname, '../tests/fixtures/mean-app')
      }
    ];

    const suiteAResults = [];
    const reportsByKey = {};

    for (const fx of fixtures) {
      const zipPath = zipFixture(fx.dir, path.join(tmpZipDir, `${fx.key}.zip`));
      const report = await AuditReport.create({
        user: dev._id,
        submissionName: `${fx.key}.zip`,
        status: 'pending',
        progress: 0,
        progressPhase: 'Queued'
      });

      const t0 = Date.now();
      await runAuditPipeline(report._id.toString(), zipPath, dev._id.toString(), async () => {}, 'zip');
      const latencyMs = Date.now() - t0;

      const updated = await AuditReport.findById(report._id);
      assert(updated.status === 'completed', `${fx.key} pipeline did not complete: ${updated.errorMessage}`);

      const sealCheck = cryptoService.verifyAuditReport(updated);
      assert(sealCheck.valid === true, `${fx.key} initial Ed25519 signature invalid: ${sealCheck.reason}`);

      const counts = updated.projectBlueprint?.summaryCounts || {};
      const iso = updated.iso5055Health || {};

      reportsByKey[fx.key] = updated;
      suiteAResults.push({
        key: fx.key,
        label: fx.label,
        latencyMs,
        files: updated.totalFilesScanned,
        stack: updated.projectBlueprint?.stackProfile?.frameworkType || 'Unknown',
        models: counts.modelsCount ?? updated.projectBlueprint?.models?.length ?? 0,
        routes: counts.routesCount ?? updated.projectBlueprint?.routes?.length ?? 0,
        controllers: counts.controllersCount ?? updated.projectBlueprint?.controllers?.length ?? 0,
        pages: counts.pagesCount ?? updated.projectBlueprint?.frontendPages?.length ?? 0,
        flows: counts.featureFlowsCount ?? updated.projectBlueprint?.featureFlows?.length ?? 0,
        maint: iso.maintainability?.score ?? 0,
        rel: iso.reliability?.score ?? 0,
        sec: iso.security?.score ?? 0,
        overall: iso.overallScore ?? 0,
        confidence: updated.evidenceConfidence?.score ?? 0,
        vivaBank: updated.vivaQuestionBank?.length ?? 0,
        mastermindModel: updated.mastermindVerdict?.modelUsed || 'none',
        vivaGenModel: updated.vivaGenerationModel || 'none',
        sealValid: sealCheck.valid
      });
    }

    // ── Assert Clean > Debt across ALL ISO/IEC 5055 Dimensions & Clean Rel > MEAN Rel ──
    const cleanRes = suiteAResults.find((r) => r.key === 'clean-mern-shop');
    const debtRes = suiteAResults.find((r) => r.key === 'debt-mern-shop');
    const meanRes = suiteAResults.find((r) => r.key === 'mean-app');
    assert(cleanRes.maint > debtRes.maint, `Expected clean maint (${cleanRes.maint}) > debt maint (${debtRes.maint})`);
    assert(
      cleanRes.rel > debtRes.rel && cleanRes.rel > meanRes.rel,
      `Expected clean rel (${cleanRes.rel}) > debt rel (${debtRes.rel}) AND > mean rel (${meanRes.rel})`
    );
    assert(cleanRes.sec > debtRes.sec, `Expected clean sec (${cleanRes.sec}) > debt sec (${debtRes.sec})`);
    assert(cleanRes.overall > debtRes.overall, `Expected clean overall (${cleanRes.overall}) > debt overall (${debtRes.overall})`);

    // ── Multi-Layout Detection Check (Monorepo & TypeScript Express) ──
    const layoutResults = [];
    for (const lx of [
      { key: 'monorepo', label: 'NPM Workspaces Monorepo', dir: path.resolve(__dirname, '../tests/fixtures/monorepo') },
      { key: 'ts-express', label: 'TypeScript Express Service', dir: path.resolve(__dirname, '../tests/fixtures/ts-express') }
    ]) {
      const zipPath = zipFixture(lx.dir, path.join(tmpZipDir, `${lx.key}.zip`));
      const lReport = await AuditReport.create({
        user: dev._id,
        submissionName: `${lx.key}.zip`,
        status: 'pending',
        progress: 0,
        progressPhase: 'Queued'
      });
      const prevKey = process.env.GEMINI_API_KEY;
      process.env.GEMINI_API_KEY = '';
      const t0 = Date.now();
      await runAuditPipeline(lReport._id.toString(), zipPath, dev._id.toString(), async () => {}, 'zip');
      const lMs = Date.now() - t0;
      process.env.GEMINI_API_KEY = prevKey;

      const lu = await AuditReport.findById(lReport._id);
      const lCounts = lu.projectBlueprint?.summaryCounts || {};
      layoutResults.push({
        label: lx.label,
        status: lu.status,
        stack: lu.projectBlueprint?.stackProfile?.frameworkType || lu.mastermindVerdict?.primaryRiskCategory || 'Out-Of-Scope',
        files: lu.totalFilesScanned || 0,
        routes: lCounts.routesCount ?? lu.projectBlueprint?.routes?.length ?? 0,
        pages: lCounts.pagesCount ?? lu.projectBlueprint?.frontendPages?.length ?? 0,
        isoOverall: lu.iso5055Health?.overallScore ?? lu.projectEngineeringQuality?.overallScore ?? 0,
        latencyMs: lMs
      });
    }

    // ── Cryptographic Tamper Detection Benchmark ──
    const cleanDoc = reportsByKey['clean-mern-shop'].toObject();
    const beforeTamper = cryptoService.verifyAuditReport(cleanDoc);
    const tamperedDoc = {
      ...cleanDoc,
      iso5055Health: {
        ...cleanDoc.iso5055Health,
        overallScore: (cleanDoc.iso5055Health?.overallScore ?? 80) === 99 ? 98 : 99
      }
    };
    const afterTamper = cryptoService.verifyAuditReport(tamperedDoc);
    assert(beforeTamper.valid === true && afterTamper.valid === false, 'Tamper detection test failed to flip valid -> false');

    // ── Suite B: SOLO Viva Anti-Cheat & Comprehension Discrimination ──
    const defenseQuestions = vivaService.selectDefenseQuestions(cleanDoc.vivaQuestionBank || [], 5);
    const profiles = [
      {
        name: 'Genuine Author',
        answerFn: buildGenuineAnswer,
        assertRange: (s, ev) => {
          if (liveGemini) {
            assert(ev.soloLevel >= 3 && s >= 55, `Genuine Author expected SOLO L3-L5 (>=55) in live mode, got L${ev.soloLevel} (${s})`);
          } else {
            assert(ev.soloLevel >= 4 && s >= 71, `Genuine Author expected SOLO L4-L5 (>=71), got L${ev.soloLevel} (${s})`);
          }
        }
      },
      {
        name: 'Surface Memorizer',
        answerFn: buildSurfaceAnswer,
        assertRange: (s, ev) => {
          if (liveGemini) {
            assert(ev.soloLevel >= 1 && s < 75, `Surface Memorizer expected below L4 in live mode, got L${ev.soloLevel} (${s})`);
          } else {
            assert(ev.soloLevel >= 2 && ev.soloLevel <= 3 && s >= 21 && s <= 70, `Surface Memorizer expected L2-L3 (21-70), got L${ev.soloLevel} (${s})`);
          }
        }
      },
      {
        name: 'Blind Vibe-Coder / Keyword Stuffer',
        answerFn: buildVibeCoderAnswer,
        assertRange: (s, ev) => {
          if (liveGemini) {
            assert(ev.soloLevel <= 2 && s <= 45, `Blind Vibe-Coder expected low SOLO score in live mode, got L${ev.soloLevel} (${s})`);
          } else {
            assert(ev.soloLevel === 1 && s <= 20, `Blind Vibe-Coder expected L1 (<=20), got L${ev.soloLevel} (${s})`);
            const flagged = (ev.evaluations || []).filter((x) => x.redFlagTriggered).length;
            assert(flagged >= 1, 'Expected at least 1 redFlagTriggered for Blind Vibe-Coder');
          }
        }
      }
    ];

    const suiteBResults = [];
    for (const p of profiles) {
      // Reload clean report fresh for each profile evaluation
      const repForSession = await AuditReport.findById(cleanDoc._id);
      const session = await AssessmentSession.create({
        reportId: repForSession._id,
        candidateId: dev._id,
        mode: 'student_defense',
        status: 'submitted',
        questions: defenseQuestions,
        responses: defenseQuestions.map((q, qIdx) => ({
          questionId: q.id,
          answer: p.answerFn(q, qIdx)
        }))
      });

      const t0 = Date.now();
      const ev = await vivaService.evaluateVivaSession(session, repForSession);
      const evalMs = Date.now() - t0;
      p.assertRange(ev.overallScore, ev);

      const postVivaSeal = cryptoService.verifyAuditReport(await AuditReport.findById(repForSession._id));
      assert(postVivaSeal.valid === true, `Post-viva signature invalid for profile ${p.name}`);

      suiteBResults.push({
        profile: p.name,
        vivaScore: ev.overallScore,
        soloLevel: ev.soloLevel,
        soloLabel: ev.soloLabel,
        redFlags: (ev.evaluations || []).filter((x) => x.redFlagTriggered).length,
        compositeFinal: ev.rubricEvaluation?.finalScore ?? null,
        confidence: ev.evidenceConfidence?.score ?? null,
        evalModel: ev.evaluationModel || 'deterministic-solo-fallback',
        evalMs,
        sealValid: postVivaSeal.valid
      });
    }

    assert(
      suiteBResults[0].vivaScore > suiteBResults[1].vivaScore &&
      suiteBResults[1].vivaScore > suiteBResults[2].vivaScore,
      'Expected strict monotonic SOLO ordering: Genuine > Surface Memorizer > Blind Vibe-Coder'
    );

    // ── Print Thesis-Ready Markdown Tables ──
    console.log('\n====================================================================');
    console.log(`CODEDNA v2.0 EMPIRICAL BENCHMARK SUITE (Mode: ${liveGemini ? 'LIVE GEMINI' : 'DETERMINISTIC OFFLINE'})`);
    console.log('====================================================================\n');

    console.log('### Suite A — Full-Stack Pipeline, Blueprint Extraction & ISO/IEC 5055 Discrimination\n');
    console.log('| Archetype | Stack | Latency (ms) | Files | Models/Routes/Ctrl/UI/Flows | Maint (40%) | Rel (30%) | Sec (30%) | ISO Overall | Conf (%) | Viva Bank | Ed25519 Valid |');
    console.log('| :--- | :--- | ---: | ---: | :---: | ---: | ---: | ---: | ---: | ---: | ---: | :---: |');
    for (const r of suiteAResults) {
      const countsStr = `${r.models}/${r.routes}/${r.controllers}/${r.pages}/${r.flows}`;
      console.log(
        `| ${r.label} | ${r.stack} | ${r.latencyMs} | ${r.files} | ${countsStr} | ${r.maint} | ${r.rel} | ${r.sec} | ${r.overall} | ${r.confidence}% | ${r.vivaBank} | ${r.sealValid} |`
      );
    }

    console.log('\n### Cryptographic Tamper-Detection Verification\n');
    console.log(`- Baseline Clean Report Verification: \`valid = ${beforeTamper.valid}\` (${beforeTamper.reason})`);
    console.log(`- Post-Mutation Verification (mutated ISO score without re-signing): \`valid = ${afterTamper.valid}\` (${afterTamper.reason})`);

    console.log('\n### Suite B — SOLO Viva Anti-Cheat & Comprehension Discrimination (clean-mern-shop)\n');
    console.log('| Candidate Profile | Viva Score | SOLO Level | Red Flags | Composite Final (30/70) | Post-Viva Conf (%) | Eval Latency (ms) | Ed25519 Seal Valid |');
    console.log('| :--- | ---: | :--- | ---: | ---: | ---: | ---: | :---: |');
    for (const s of suiteBResults) {
      console.log(
        `| ${s.profile} | ${s.vivaScore} | L${s.soloLevel} · ${s.soloLabel} | ${s.redFlags}/${defenseQuestions.length} | ${s.compositeFinal} | ${s.confidence}% | ${s.evalMs} | ${s.sealValid} |`
      );
    }

    console.log('\n### Multi-Layout Detection Check (Monorepo & TypeScript Express)\n');
    console.log('| Repository Layout | Status | Detected Stack | Files | Routes | UI Pages | ISO Overall | Latency (ms) |');
    console.log('| :--- | :--- | :--- | ---: | ---: | ---: | ---: | ---: |');
    for (const lr of layoutResults) {
      console.log(
        `| ${lr.label} | ${lr.status} | ${lr.stack} | ${lr.files} | ${lr.routes} | ${lr.pages} | ${lr.isoOverall} | ${lr.latencyMs} |`
      );
    }

    if (liveGemini) {
      console.log('\n### Suite C — Live Gemini XAI & SOLO Validation (`--live-gemini`)\n');
      console.log('| Stage / Profile | XAI / Eval Model Recorded | Score / Bank Size | Latency (ms) | Ed25519 Seal Valid |');
      console.log('| :--- | :--- | :--- | ---: | :---: |');
      for (const r of suiteAResults) {
        console.log(
          `| ${r.label} (Mastermind XAI + Viva Bank) | Mastermind: \`${r.mastermindModel}\` / Viva: \`${r.vivaGenModel}\` | Bank: ${r.vivaBank} Qs / ISO ${r.overall} | ${r.latencyMs} | ${r.sealValid} |`
        );
      }
      for (const s of suiteBResults) {
        console.log(
          `| SOLO Eval — ${s.profile} | \`${s.evalModel}\` | ${s.vivaScore}/100 (L${s.soloLevel}, ${s.redFlags}/${defenseQuestions.length} flags) | ${s.evalMs} | ${s.sealValid} |`
        );
      }
    }

    console.log('\nALL BENCHMARK ASSERTIONS PASSED (EXIT 0).');
  } finally {
    try { fs.rmSync(tmpZipDir, { recursive: true, force: true }); } catch {}
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
    if (mongoServer) {
      await mongoServer.stop();
    }
  }
}

run().catch((err) => {
  console.error('\n[BENCHMARK FAILED]', err);
  process.exit(1);
});
