const {
  PROMPT_VERSION,
  PROMPT_VERSION_ENRICHED,
  CONTEXT_VERSION_ENRICHED,
  SCHEMA_DEF,
  instructions,
  enrichedInstructions,
  buildBrief,
  validateOutput
} = require('../services/Reasoning/projectUnderstanding');
const {
  buildDynamicInput,
  dynamicSystemInstruction,
  validateDynamicPlan,
  buildEvidenceAliasMap,
  evaluatePlanQualityWarnings,
  preferredFamiliesForContext,
  classifyTopicFamily,
  DYNAMIC_CONTEXT_VERSION,
  DYNAMIC_PROMPT_VERSION
} = require('../services/EvaluatorAgent/dynamicViva');
const { inferVerifiedAuth, extractDomainFacts } = require('../services/EvaluatorAgent/domainFacts');
const { buildProjectKnowledge, isProjectKnowledgeFresh } = require('../services/EvaluatorAgent/knowledgeProfile');
const { buildEvaluatorSystemPrompt } = require('../services/EvaluatorAgent/skills');
const { explain } = require('../services/Reasoning/explanation');
const { PROMPT_VERSION: ANSWER_PROMPT_VERSION, validateAnswer } = require('../services/VivaV3/answers');

function makeFixtureContext() {
  const snap = 'snap_' + 'f'.repeat(64);
  const ev1a = 'ev_' + '1'.repeat(24);
  const ev1b = 'ev_' + 'a'.repeat(24);
  const ev2a = 'ev_' + '2'.repeat(24);
  const ev3a = 'ev_' + '3'.repeat(24);
  const f1 = { id: 'flow_' + '1'.repeat(24), label: 'transactions', subject: 'transaction', method: 'POST', action: 'create', evidenceIds: [ev1a, ev1b], facts: { frontend: ev1a, backend: ev1b } };
  const f2 = { id: 'flow_' + '2'.repeat(24), label: 'transactions', subject: 'transaction', method: 'DELETE', action: 'remove', evidenceIds: [ev2a], facts: { backend: ev2a } };
  const f3 = { id: 'flow_' + '3'.repeat(24), label: 'transactions', subject: 'transaction', method: 'GET', action: 'read', evidenceIds: [ev3a], facts: { backend: ev3a } };
  return {
    ctx: { snapshotId: snap, stack: 'MERN', frontendKind: 'React', features: [f1, f2, f3], controls: [], concerns: [] },
    pk: { observedFacts: { packages: ['react', 'express', 'mongoose'], models: [{ name: 'Transaction', fields: ['text', 'amount'] }], components: ['Balance', 'AddTransaction'], middlewares: [], services: [], domainFacts: [] } },
    f1, f2, f3, ev1a, ev1b, ev2a, ev3a
  };
}

function make10Q(texts, features, evSelector) {
  const domains = ['DU-01', 'DU-01', 'DU-02', 'DU-02', 'DU-03', 'DU-03', 'DU-04', 'DU-04', 'DU-05', 'DU-05'];
  const diffs = ['FOUNDATIONAL', 'FOUNDATIONAL', 'FOUNDATIONAL', 'FOUNDATIONAL', 'APPLIED', 'APPLIED', 'APPLIED', 'APPLIED', 'APPLIED', 'ANALYTICAL'];
  return {
    questions: texts.map((q, i) => {
      const f = features[i % features.length];
      return {
        sequence: i + 1,
        criterionId: domains[i],
        difficulty: diffs[i],
        featureId: f.id,
        questionText: q,
        objective: 'Check clear undergraduate understanding.',
        concepts: [{ id: `c_${i + 1}`, description: 'Concise accurate explanation of the asked point.', alternatives: [], evidenceIds: evSelector(f, i) }]
      };
    })
  };
}

const TEN_VARIED = [
  'Who is this personal ledger mainly meant to help every day?',
  'Which details does a user see first when opening the main screen?',
  'How does React keep the visible balance updated after deleting an entry?',
  'Why did you separate the backend route logic from the database model?',
  'What happens right after a user enters an amount and clicks save?',
  'Where do saved entries come from when someone reloads the browser?',
  'Which checks stop an empty description or non-numeric amount from saving?',
  'Why do you store both the label text and numeric amount for each entry?',
  'Suppose a user enters text instead of a number; what should your app do?',
  'If you added monthly totals next, how would you group saved entries?'
];

describe('Human-Friendly Intelligence — Focused Correctness Closure', () => {
  test('1. Prompt & cache versions bumped cleanly across understanding (/5), dynamic viva (/3), and answers (/5), invalidating stale cached knowledge', () => {
    expect(SCHEMA_DEF.properties.projectPurpose.maxLength).toBe(750);
    expect(CONTEXT_VERSION_ENRICHED).toBe('codedna.understanding-context/3');
    expect(PROMPT_VERSION).toBe('codedna.understanding-prompt/5');
    expect(PROMPT_VERSION_ENRICHED).toBe('codedna.understanding-prompt/5-enriched');
    expect(DYNAMIC_CONTEXT_VERSION).toBe('codedna.viva-dynamic-context/4');
    expect(DYNAMIC_PROMPT_VERSION).toBe('codedna.viva-dynamic-prompt/4');
    expect(ANSWER_PROMPT_VERSION).toBe('codedna.answer-prompt/5');

    const sys = instructions();
    expect(sys).toMatch(/university teacher/i);
    expect(sys).toMatch(/secure checkout/i);
    expect(sys).toMatch(/real-time/i);
    expect(enrichedInstructions()).toMatch(/<=720 chars/);

    const snap = 'snap_' + 'a'.repeat(64);
    const flowId = 'flow_' + 'b'.repeat(24);
    const evId = 'ev_' + 'c'.repeat(24);
    const intel = {
      snapshotId: snap,
      analyzerVersion: 'test/1',
      compatibility: { stack: 'MERN', layers: { frontend: [evId], backend: [evId], database: [evId] } },
      topology: { packages: [{ frameworks: ['React'], express: true, dependencies: ['express', 'mongoose'] }] },
      coverage: { parsedFiles: 5, parseEligible: 5, flows: { RESOLVED: 1, PARTIALLY_RESOLVED: 0, UNRESOLVED: 0 } },
      entities: [{ id: evId, snapshotId: snap, kind: 'ui_component', symbol: 'LedgerApp', status: 'OBSERVED', location: { path: 'src/App.js', startLine: 1, endLine: 10 }, facts: { framework: 'React' } }],
      relationships: [],
      featureFlows: [{ id: flowId, status: 'RESOLVED', name: 'POST /api/entries', frontend: evId, endpoint: evId, databaseOperations: [], evidenceIds: [evId], limitations: [] }],
      limitations: []
    };
    const quality = { snapshotId: snap, analysisStatus: 'READY', engineVersion: 'test/1', findings: [], ruleResults: [{ ruleId: 'ARC-01', outcome: 'OBSERVED_CONTROL' }], coverage: { parsedFiles: 5, parseEligible: 5 } };
    const job = { result: intel, quality };
    const oldArt = { status: 'READY', content: { schema: 'codedna.project-understanding/1', result: { projectPurpose: 'Old cached explanation text.' } }, processing: { contextVersion: 'codedna.understanding-context/3', promptVersion: 'codedna.understanding-prompt/4-enriched', evidenceProfile: 'enriched' } };
    const newArt = { ...oldArt, processing: { contextVersion: 'codedna.understanding-context/3', promptVersion: 'codedna.understanding-prompt/5-enriched', evidenceProfile: 'enriched' } };
    const oldKnowledge = buildProjectKnowledge(job, oldArt);
    expect(isProjectKnowledgeFresh(oldKnowledge, job, newArt)).toBe(false);
    expect(isProjectKnowledgeFresh(buildProjectKnowledge(job, newArt), job, newArt)).toBe(true);

    const meta = buildBrief(intel, quality, 'Personal Ledger');
    const longPlainPurpose = 'This application helps individuals keep track of their everyday income and spending in one simple place instead of relying on handwritten notes or messy spreadsheets. Users can open the dashboard to check their current balance, add a new income or expense entry with a short label and amount, and remove mistakes whenever needed. Every saved transaction stays available when the user returns later, giving them a clear running picture of where their money goes.';
    const validated = validateOutput({
      projectPurpose: longPlainPurpose,
      targetUsers: [{ role: 'Individual tracking personal income and expenses', evidenceIds: [evId] }],
      architectureNarrative: 'React UI calls Express routes backed by MongoDB.',
      technologyRoles: [{ name: 'React', role: 'Shows balance and entry forms.', evidenceIds: [evId] }],
      featureHighlights: [{ flowId, plainTitle: 'Add an entry', explanation: 'Users save an income or expense item and see their balance update.', limitations: [] }],
      keyStrengths: [], reviewConcerns: [],
      nextActions: [{ text: 'Try adding an expense and checking whether the total updates.', evidenceIds: [flowId] }],
      unverifiedClaims: ['Runtime behavior was not executed.']
    }, meta);
    expect(explain({ result: intel, quality }, null, { understanding: { schema: 'codedna.project-understanding/1', result: validated } }).project.summary).toBe(longPlainPurpose);
  });

  test('2. Feature-qualified alias resolution resolves exact IDs and rejects wrong-feature, stale, and unknown references', () => {
    const { ctx, pk, f1, f2, f3, ev1a, ev2a, ev3a } = makeFixtureContext();
    const aliasMap = buildEvidenceAliasMap(ctx, { attemptSeed: 'seed-A' });
    expect(aliasMap.featureIdToAlias[f1.id]).toBe('F1');
    expect(aliasMap.aliasToCanonical['F1.E1'].canonicalId).toBe(ev1a);

    const inp = buildDynamicInput(ctx, pk, { participantSeed: 'seed-A', aliasMap });
    expect(inp.evidenceReferenceMode).toBe('FEATURE_QUALIFIED_ALIASES');
    expect(inp.features[0].evidenceRefs[0]).toEqual({ alias: 'F1.E1', role: 'ui' });
    expect(inp.features[0].evidenceIds).toBeUndefined();

    // Valid exact aliases resolve strictly to canonical ev_... IDs
    const validOut = make10Q(TEN_VARIED, [f1, f2, f3], (f) => [`${aliasMap.featureIdToAlias[f.id]}.E1`]);
    const built = validateDynamicPlan(ctx, pk, validOut, { attemptSeed: 'seed-A', aliasMap });
    expect(built[0].evidenceIds).toEqual([ev1a]);
    expect(built[1].evidenceIds).toEqual([ev2a]);
    expect(built[2].evidenceIds).toEqual([ev3a]);

    // Wrong-feature alias (F2.E1 used on F1) MUST be rejected
    const wrongFeature = make10Q(TEN_VARIED, [f1, f2, f3], (f, i) => [i === 0 ? 'F2.E1' : `${aliasMap.featureIdToAlias[f.id]}.E1`]);
    expect(() => validateDynamicPlan(ctx, pk, wrongFeature, { attemptSeed: 'seed-A', aliasMap })).toThrow('DYNAMIC_CONCEPT_EVIDENCE');
    try {
      validateDynamicPlan(ctx, pk, wrongFeature, { attemptSeed: 'seed-A', aliasMap });
    } catch (e) {
      expect(e.validationDetail).toMatch(/WRONG_FEATURE_ALIAS/);
    }

    // Stale alias map (different attemptSeed or snapshotId) MUST be rejected
    try {
      validateDynamicPlan(ctx, pk, validOut, { attemptSeed: 'seed-OTHER', aliasMap });
      throw new Error('Expected throw');
    } catch (e) {
      expect(e.validationDetail).toMatch(/STALE_ALIAS_MAP/);
    }
    const wrongSnapMap = { ...aliasMap, snapshotId: 'snap_' + '0'.repeat(64) };
    try {
      validateDynamicPlan(ctx, pk, validOut, { attemptSeed: 'seed-A', aliasMap: wrongSnapMap });
      throw new Error('Expected throw');
    } catch (e) {
      expect(e.validationDetail).toMatch(/STALE_ALIAS_MAP/);
    }

    // Unknown alias & raw ev_... ID inside alias mode MUST be rejected
    const unknownAlias = make10Q(TEN_VARIED, [f1, f2, f3], (f, i) => [i === 0 ? 'F1.E99' : `${aliasMap.featureIdToAlias[f.id]}.E1`]);
    try {
      validateDynamicPlan(ctx, pk, unknownAlias, { attemptSeed: 'seed-A', aliasMap });
      throw new Error('Expected throw');
    } catch (e) {
      expect(e.validationDetail).toMatch(/UNKNOWN_ALIAS/);
    }
    const rawInAliasMode = make10Q(TEN_VARIED, [f1, f2, f3], (f, i) => [i === 0 ? ev1a : `${aliasMap.featureIdToAlias[f.id]}.E1`]);
    try {
      validateDynamicPlan(ctx, pk, rawInAliasMode, { attemptSeed: 'seed-A', aliasMap });
      throw new Error('Expected throw');
    } catch (e) {
      expect(e.validationDetail).toMatch(/UNKNOWN_ALIAS/);
    }
  });

  test('3. Generalized domainFacts detects signed numeric expense conventions from source without hardcoding repo names', () => {
    const snap = 'snap_' + '5'.repeat(64);
    const evId = 'ev_' + '6'.repeat(24);
    const se = {
      items: [
        {
          snapshotId: snap,
          referenceId: evId,
          path: 'client/src/components/EntryForm.js',
          startLine: 20,
          text: '<label>Amount (negative - expense, positive - income)</label><input type="number" />'
        }
      ]
    };
    const facts = extractDomainFacts(se, snap);
    expect(facts).toHaveLength(1);
    expect(facts[0].kind).toBe('SIGNED_NUMERIC_CONVENTION');
    expect(facts[0].zeroExplicitlyRejected).toBe(false);
    expect(facts[0].summary).toMatch(/Do NOT ask students to prohibit valid negative entries/i);
    expect(facts[0].summary).toMatch(/do NOT assume zero must be rejected/i);
    expect(facts[0].evidenceIds).toEqual([evId]);

    const { ctx } = makeFixtureContext();
    const sys = dynamicSystemInstruction(false, ctx);
    expect(sys).toMatch(/NEVER ask the student to forbid negative amounts/i);
  });

  test('4. Generic middleware never infers login/admin; verified auth/admin evidence sets flags accurately', () => {
    const generic = inferVerifiedAuth(
      [
        { kind: 'express_middleware', symbol: 'express.json', location: { path: 'server.js' } },
        { kind: 'express_middleware', symbol: 'cors', location: { path: 'server.js' } },
        { kind: 'express_middleware', symbol: 'morgan', location: { path: 'server.js' } },
        { kind: 'express_middleware', symbol: 'notFound', location: { path: 'middleware/errorMiddleware.js' } },
        { kind: 'express_middleware', symbol: 'errorHandler', location: { path: 'middleware/errorMiddleware.js' } },
        { kind: 'express_middleware', symbol: 'checkObjectId', location: { path: 'middleware/checkObjectId.js' } }
      ],
      ['VER-03', 'REL-01']
    );
    expect(generic.hasAuth).toBe(false);
    expect(generic.hasAdmin).toBe(false);
    expect(generic.genericMiddlewareExcluded).toEqual(expect.arrayContaining(['cors', 'morgan', 'notFound', 'errorHandler', 'checkObjectId']));

    const verified = inferVerifiedAuth(
      [{ kind: 'express_middleware', symbol: 'admin', location: { path: 'backend/middleware/authMiddleware.js' } }],
      ['SEC-02', 'SEC-03']
    );
    expect(verified.hasAuth).toBe(true);
    expect(verified.hasAdmin).toBe(true);

    const { ctx, pk } = makeFixtureContext();
    const pkGeneric = { ...pk, observedFacts: { ...pk.observedFacts, middlewares: ['cors', 'morgan', 'errorHandler', 'notFound'] } };
    const inp = buildDynamicInput(ctx, pkGeneric, { participantSeed: 's1' });
    expect(inp.projectFeatureThemes.hasAuth).toBe(false);
    expect(inp.preferUnusedAngles).not.toContain('auth_middleware');
    expect(inp.preferUnusedAngles).not.toContain('rbac_authorization');
  });

  test('5. Feature-driven topic prioritization runs before truncation and uses neutral topic families', () => {
    const noAuthCtx = {
      features: [{ label: 'transactions', subject: 'transaction', action: 'create' }, { label: 'transactions', subject: 'transaction', action: 'remove' }],
      controls: [], concerns: []
    };
    const authStoreCtx = {
      features: [{ label: 'orders', subject: 'order', action: 'create' }, { label: 'products', subject: 'product', action: 'read' }],
      controls: ['SEC-02', 'SEC-03'], concerns: []
    };
    const noAuthPk = { observedFacts: { models: [{ name: 'Transaction' }], middlewares: [], domainFacts: [{ kind: 'SIGNED_NUMERIC_CONVENTION' }] } };
    const authPk = { observedFacts: { models: [{ name: 'Order' }, { name: 'Product' }], middlewares: ['admin'], authEvidence: { hasAuth: true, hasAdmin: true } } };

    const ledgerAngles = preferredFamiliesForContext(noAuthCtx, [], noAuthPk);
    const storeAngles = preferredFamiliesForContext(authStoreCtx, [], authPk);
    expect(ledgerAngles).toContain('input_validation');
    expect(ledgerAngles).toContain('delete_lifecycle');
    expect(ledgerAngles).not.toContain('auth_middleware');
    expect(storeAngles).toContain('auth_middleware');
    expect(storeAngles).toContain('rbac_authorization');
    expect(storeAngles).toContain('order_lifecycle');

    // Neutral topic labels (no mislabeling expense creation as order_lifecycle or deletion as stock_validation)
    expect(classifyTopicFamily('What happens when a user submits a new transaction form?', 'DU-03', { action: 'create', label: 'transactions' })).toBe('record_creation');
    expect(classifyTopicFamily('How does an administrator remove a product from the inventory?', 'DU-03', { action: 'remove', label: 'products' })).toBe('delete_lifecycle');
    expect(classifyTopicFamily('What steps prevent registering with an email address that already exists?', 'DU-05', { action: 'create', label: 'users' })).toBe('duplicate_check');
  });

  test('6. Repeated natural openers emit non-blocking warnings instead of rejecting; substantive duplicates remain rejected', () => {
    const { ctx, pk, f1, f2, f3 } = makeFixtureContext();
    const fourHowDoes = [
      'What main task does this application help a normal user perform?',
      'Which details appear first inside each saved transaction record?',
      'How does React keep the visible balance updated after deleting an entry?',
      'How does the backend separate route definitions from database queries?',
      'What happens right after a user enters an amount and clicks save?',
      'How does the browser load existing entries when the page opens?',
      'How does the server check that required text fields are present before saving?',
      'Why do you store both the description text and signed amount for each entry?',
      'Suppose a database save fails; what should the user see on screen?',
      'If you added monthly totals next, how would you group saved entries?'
    ];
    const validRepeated = make10Q(fourHowDoes, [f1, f2, f3], (f) => [f.evidenceIds[0]]);
    const built = validateDynamicPlan(ctx, pk, validRepeated, { attemptSeed: 'ok-repeat' });
    expect(built).toHaveLength(10);
    const warnings = evaluatePlanQualityWarnings(built);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ code: 'REPETITIVE_OPENING_STEM', blocking: false, stem: 'how does', count: 4 });

    // Substantively duplicated questions MUST still fail closed
    const dupTexts = [...TEN_VARIED];
    dupTexts[1] = dupTexts[0].replace('every day', 'each day');
    const dupOut = make10Q(dupTexts, [f1, f2, f3], (f) => [f.evidenceIds[0]]);
    expect(() => validateDynamicPlan(ctx, pk, dupOut, { attemptSeed: 'dup-check' })).toThrow('DYNAMIC_DUPLICATE');
  });

  test('7. Duplicate fallback feature labels are disambiguated without deleting distinct workflows, and grading stays aligned', () => {
    const snap = 'snap_' + 'd'.repeat(64);
    const e = (ch) => 'ev_' + ch.repeat(24);
    const ui = e('1'), reqGet = e('2'), epGet = e('3'), hGet = e('4'), opFind = e('5'), mOrder = e('6');
    const reqPut = e('7'), epPut = e('8'), hPut = e('9'), opFind2 = e('a');
    const fGet = 'flow_' + 'b'.repeat(24);
    const fDeliv = 'flow_' + 'c'.repeat(24);
    const intel = {
      snapshotId: snap,
      analyzerVersion: 'test/1',
      compatibility: { stack: 'MERN', layers: { frontend: [ui], backend: [epGet, epPut], database: [mOrder] } },
      topology: { packages: [{ frameworks: ['React'], express: true, dependencies: ['express', 'mongoose'] }] },
      coverage: { parsedFiles: 4, parseEligible: 4, flows: { RESOLVED: 2, PARTIALLY_RESOLVED: 0, UNRESOLVED: 0 } },
      entities: [
        { id: ui, snapshotId: snap, kind: 'ui_component', symbol: 'OrderScreen', status: 'OBSERVED', location: { path: 'OrderScreen.jsx', startLine: 1, endLine: 20 }, facts: { framework: 'React' } },
        { id: reqGet, snapshotId: snap, kind: 'http_request', symbol: 'get', status: 'OBSERVED', location: { path: 'OrderScreen.jsx', startLine: 5, endLine: 6 }, facts: { method: 'GET', path: '/api/orders/:id' } },
        { id: epGet, snapshotId: snap, kind: 'express_endpoint', symbol: 'GET /api/orders/:dynamic', status: 'OBSERVED', location: { path: 'orders.js', startLine: 1, endLine: 3 }, facts: {} },
        { id: hGet, snapshotId: snap, kind: 'route_handler', symbol: 'getOrder', status: 'OBSERVED', location: { path: 'orders.js', startLine: 4, endLine: 10 }, facts: {} },
        { id: opFind, snapshotId: snap, kind: 'mongo_operation', symbol: 'findById', status: 'OBSERVED', location: { path: 'orders.js', startLine: 5, endLine: 6 }, facts: {} },
        { id: mOrder, snapshotId: snap, kind: 'mongoose_model', symbol: 'Order', status: 'OBSERVED', location: { path: 'Order.js', startLine: 1, endLine: 10 }, facts: {} },
        { id: reqPut, snapshotId: snap, kind: 'http_request', symbol: 'put', status: 'OBSERVED', location: { path: 'OrderScreen.jsx', startLine: 12, endLine: 13 }, facts: { method: 'PUT', path: '/api/orders/:id/deliver' } },
        { id: epPut, snapshotId: snap, kind: 'express_endpoint', symbol: 'PUT /api/orders/:dynamic/deliver', status: 'OBSERVED', location: { path: 'orders.js', startLine: 12, endLine: 14 }, facts: {} },
        { id: hPut, snapshotId: snap, kind: 'route_handler', symbol: 'deliverOrder', status: 'OBSERVED', location: { path: 'orders.js', startLine: 15, endLine: 25 }, facts: {} },
        { id: opFind2, snapshotId: snap, kind: 'mongo_operation', symbol: 'findById', status: 'OBSERVED', location: { path: 'orders.js', startLine: 16, endLine: 17 }, facts: {} }
      ],
      relationships: [
        { type: 'targets_data', from: opFind, to: mOrder },
        { type: 'targets_data', from: opFind2, to: mOrder }
      ],
      featureFlows: [
        { id: fGet, status: 'RESOLVED', name: 'GET /api/orders/:dynamic', frontend: ui, endpoint: epGet, databaseOperations: [opFind], evidenceIds: [ui, reqGet, epGet, hGet, opFind, mOrder], limitations: [] },
        { id: fDeliv, status: 'RESOLVED', name: 'PUT /api/orders/:dynamic/deliver', frontend: ui, endpoint: epPut, databaseOperations: [opFind2], evidenceIds: [ui, reqPut, epPut, hPut, opFind2, mOrder], limitations: [] }
      ],
      limitations: []
    };
    const quality = { snapshotId: snap, analysisStatus: 'READY', engineVersion: 'test/1', findings: [], ruleResults: [], coverage: { parsedFiles: 4, parseEligible: 4 } };
    const exp = explain({ result: intel, quality }, null, {});
    expect(exp.project.features).toHaveLength(2);
    expect(exp.project.features[0].displayTitle).toBe('View order history');
    expect(exp.project.features[1].displayTitle).toBe('Mark as delivered order records');

    // Concise aligned answer passes validation at Level 4 without requiring filenames or unasked internals
    const q = {
      questionId: 'vq_' + 'e'.repeat(24),
      criterionId: 'DU-01',
      questionText: 'What does a negative amount mean in this app?',
      concepts: [{ id: 'signed_amount', description: 'Negative numbers represent expenses and positive numbers represent income.', evidenceIds: [e('1')], essential: true }],
      anchors: ['none', 'isolated', 'partial', 'almost', 'Negative numbers represent expenses and positive numbers represent income.']
    };
    const graded = validateAnswer(q, 'Negative values are expenses and positive values are income.', null, {
      questionId: q.questionId,
      criterionId: q.criterionId,
      proposedLevel: 4,
      concepts: [{ id: 'signed_amount', status: 'DEMONSTRATED', quote: 'Negative values are expenses and positive values are income.', evidenceIds: [e('1')] }],
      explanation: 'Correctly explained the signed numeric convention concisely.',
      clarificationTarget: null
    });
    expect(graded.proposedLevel).toBe(4);
  });
});
