const { AGENT_ID, AGENT_NAME, AGENT_VERSION, CAPABILITIES } = require('../services/EvaluatorAgent/identity');
const { SKILL_MODULES, buildEvaluatorSystemPrompt } = require('../services/EvaluatorAgent/skills');
const {
  KNOWLEDGE_SCHEMA,
  buildProjectKnowledge,
  isProjectKnowledgeFresh,
  summarizeForPrompt,
  publicKnowledgeSummary
} = require('../services/EvaluatorAgent/knowledgeProfile');
const {
  DYNAMIC_PLAN_VERSION,
  STANDARD_DIFFICULTIES,
  LIMITED_DIFFICULTIES,
  validateDynamicPlan,
  prepareDynamic,
  sanitizePriorTopics,
  makeTopicTag
} = require('../services/EvaluatorAgent/dynamicViva');
const {
  HOLISTIC_SCHEMA,
  validateHolisticOutput,
  deterministicHolisticFallback,
  generateHolisticReview
} = require('../services/EvaluatorAgent/holisticReview');
const { supports } = require('../services/Reports/versions');
const { freeze } = require('../services/Reports/explainable');
const { DOMAINS, hash } = require('../services/VivaV3/policy');
const { VERSION: RUBRIC_VERSION } = require('../services/AssessmentRubric/policy');

function makeFixtureJob({ stack = 'MERN', snapshotId = 'snap_' + 'a'.repeat(64), analyzerVersion = '1.4.0' } = {}) {
  const ui1 = 'ev_' + '1'.repeat(24);
  const req1 = 'ev_' + '2'.repeat(24);
  const ep1 = 'ev_' + '3'.repeat(24);
  const h1 = 'ev_' + '4'.repeat(24);
  const op1 = 'ev_' + '5'.repeat(24);
  const m1 = 'ev_' + '6'.repeat(24);
  const mw1 = 'ev_' + '7'.repeat(24);
  const f1 = 'flow_' + 'a'.repeat(24);
  const f2 = 'flow_' + 'b'.repeat(24);
  const f3 = 'flow_' + 'c'.repeat(24);
  const f4 = 'flow_' + 'd'.repeat(24);
  const qf1 = 'qf_' + 'e'.repeat(24);
  return {
    _id: '64' + '0'.repeat(22),
    owner: '64' + '1'.repeat(22),
    title: 'ClinicBookings',
    source: { requestHash: 'b'.repeat(64) },
    result: {
      snapshotId,
      analyzerVersion,
      sourceIdentity: { archiveHash: 'b'.repeat(64), type: 'ZIP', analyzedContentHash: 'c'.repeat(64) },
      compatibility: { stack, status: 'SUPPORTED', layers: { frontend: [ui1], backend: [ep1], database: [m1] } },
      coverage: { parsedFiles: 12, parseEligible: 12, flows: { RESOLVED: 4, UNRESOLVED: 1, PARTIALLY_RESOLVED: 0 } },
      topology: { packages: [{ frameworks: [stack === 'MEAN' ? 'Angular' : 'React'], express: true, dependencies: ['mongoose', 'jsonwebtoken'] }] },
      entities: [
        { id: ui1, snapshotId, kind: 'ui_component', symbol: 'BookingForm', status: 'observed', facts: { framework: stack === 'MEAN' ? 'Angular' : 'React' }, location: { path: 'client/BookingForm.jsx', startLine: 1, endLine: 40 } },
        { id: req1, snapshotId, kind: 'http_request', symbol: 'POST /api/bookings', status: 'observed', facts: { method: 'POST' }, location: { path: 'client/BookingForm.jsx', startLine: 12, endLine: 18 } },
        { id: ep1, snapshotId, kind: 'express_endpoint', symbol: 'POST /api/bookings', status: 'observed', facts: { method: 'POST' }, location: { path: 'server/routes/bookings.js', startLine: 5, endLine: 10 } },
        { id: h1, snapshotId, kind: 'route_handler', symbol: 'createBooking', status: 'observed', facts: {}, location: { path: 'server/controllers/bookings.js', startLine: 10, endLine: 45 } },
        { id: mw1, snapshotId, kind: 'express_middleware', symbol: 'requireAuth', status: 'observed', facts: {}, location: { path: 'server/middleware/auth.js', startLine: 1, endLine: 20 } },
        { id: op1, snapshotId, kind: 'mongo_operation', symbol: 'create', status: 'observed', facts: { databaseOperation: 'create' }, location: { path: 'server/controllers/bookings.js', startLine: 25, endLine: 30 } },
        { id: m1, snapshotId, kind: 'mongoose_model', symbol: 'Booking', status: 'observed', facts: { fields: [{ name: 'patientName' }, { name: 'slotTime' }] }, location: { path: 'server/models/Booking.js', startLine: 1, endLine: 22 } }
      ],
      relationships: [],
      featureFlows: [
        { id: f1, name: 'POST /api/bookings', status: 'RESOLVED', frontend: ui1, endpoint: ep1, databaseOperations: [op1], evidenceIds: [ui1, req1, ep1, h1, mw1, op1, m1], limitations: [] },
        { id: f2, name: 'GET /api/bookings', status: 'RESOLVED', frontend: ui1, endpoint: ep1, databaseOperations: [op1], evidenceIds: [ui1, req1, ep1, h1, op1, m1], limitations: [] },
        { id: f3, name: 'PATCH /api/bookings/:id', status: 'RESOLVED', frontend: ui1, endpoint: ep1, databaseOperations: [op1], evidenceIds: [ui1, req1, ep1, h1, mw1, op1, m1], limitations: [] },
        { id: f4, name: 'DELETE /api/bookings/:id', status: 'RESOLVED', frontend: ui1, endpoint: ep1, databaseOperations: [op1], evidenceIds: [ui1, req1, ep1, h1, mw1, op1, m1], limitations: [] },
        { id: 'flow_' + 'f'.repeat(24), name: 'POST /api/notify', status: 'UNRESOLVED', frontend: ui1, endpoint: null, databaseOperations: [], evidenceIds: [ui1], limitations: ['External endpoint unresolved'] }
      ],
      limitations: []
    },
    quality: {
      snapshotId,
      engineVersion: 'codedna.quality/2',
      rulePolicyVersion: 'codedna.rules/1',
      coverage: { parsedFiles: 12, parseEligible: 12, unknownConditions: 0 },
      ruleResults: [
        { ruleId: 'SEC-02', outcome: 'OBSERVED_CONTROL', unknown: false, metrics: [] },
        { ruleId: 'REL-04', outcome: 'PARTIAL_EVIDENCE', unknown: false, metrics: [] }
      ],
      findings: [
        { findingId: qf1, ruleId: 'SEC-02', outcome: 'OBSERVED_CONTROL', severity: 'INFORMATIONAL', evidenceStrength: 'DIRECT', description: 'Auth middleware attached', recommendation: 'Keep consistent', sourceReferences: [{ path: 'server/middleware/auth.js', startLine: 1, endLine: 10 }], intelligenceEvidenceIds: [mw1] }
      ],
      limitations: []
    }
  };
}

function makeCatalogue(job) {
  const fIds = job.result.featureFlows.filter((f) => f.status === 'RESOLVED').map((f) => f.id);
  const evIds = job.result.featureFlows[0].evidenceIds;
  return {
    snapshotId: job.result.snapshotId,
    stack: job.result.compatibility.stack,
    frontendKind: job.result.compatibility.stack === 'MEAN' ? 'Angular' : 'React',
    mode: 'STANDARD',
    controls: ['SEC-02'],
    concerns: [],
    features: fIds.map((fid, i) => ({
      id: fid,
      label: ['create booking', 'list bookings', 'reschedule booking', 'cancel booking'][i],
      subject: 'booking',
      method: ['POST', 'GET', 'PATCH', 'DELETE'][i],
      action: ['create', 'read', 'update', 'remove'][i],
      evidenceIds: job.result.featureFlows[i].evidenceIds,
      facts: { frontend: evIds[0], request: evIds[1], backend: evIds[3], operation: evIds[5], model: evIds[6], middlewareCount: 1, serviceCount: 0, operationName: 'create', jsonResponse: null }
    }))
  };
}

function makeValidDynamicOutput(catalogue, variant = 'A') {
  const diffs = ['FOUNDATIONAL', 'FOUNDATIONAL', 'FOUNDATIONAL', 'FOUNDATIONAL', 'APPLIED', 'APPLIED', 'APPLIED', 'APPLIED', 'APPLIED', 'ANALYTICAL'];
  const stemsA = [
    'What main problem does this clinic booking workflow solve for patients and staff?',
    'Explain who benefits from separating appointment creation from listing appointments in this app.',
    'Which React component collects patient details before sending the booking request?',
    'How does Express route incoming booking changes through requireAuth before reaching the controller?',
    'Walk me through what happens when a patient submits the booking form to create an appointment.',
    'Describe how the reschedule endpoint updates an existing booking record safely.',
    'What Mongoose fields are stored when create runs inside the Booking model?',
    'Why does the server save bookings through the controller instead of trusting raw browser writes?',
    'Suppose two patients pick the same slotTime simultaneously; what failure risk arises and how would you prevent it?',
    'If canceling a booking fails with a server error while the UI removes the row optimistically, what consistency flaw occurs?'
  ];
  const stemsB = [
    'What everyday scheduling challenge does this application help a small clinic manage?',
    'Why is keeping both creation and cancellation workflows in one portal useful for clinic users?',
    'How do the frontend screen and backend API divide responsibilities during appointment lookup?',
    'Explain the role of the jsonwebtoken middleware guard across protected booking endpoints.',
    'Trace how deleting an appointment travels from the browser click to MongoDB removal.',
    'Show how reading the appointment list retrieves current patient bookings for display.',
    'Describe how the create operation maps patientName and slotTime into the Booking schema.',
    'What validation check belongs in Express before patching a booking record?',
    'How would you diagnose a bug where GET returns bookings right after POST but refresh loses them?',
    'What security gap appears if a reschedule route forgets the requireAuth middleware check?'
  ];
  const stems = variant === 'A' ? stemsA : stemsB;
  return {
    questions: stems.map((questionText, idx) => {
      const f = catalogue.features[idx % catalogue.features.length];
      return {
        sequence: idx + 1,
        criterionId: DOMAINS[Math.floor(idx / 2)],
        difficulty: diffs[idx],
        featureId: f.id,
        questionText,
        objective: 'Assess grounded understanding of ' + f.label + ' for variant ' + variant,
        concepts: [
          {
            id: `concept_${idx + 1}`,
            description: `Explains core mechanism of ${f.label} accurately.`,
            alternatives: ['equivalent concise explanation'],
            evidenceIds: [f.evidenceIds[0], f.evidenceIds[3]]
          }
        ]
      };
    })
  };
}

describe('Phase 06 — CodeDNA Evaluator Agent & Dynamic Viva', () => {
  test('identity and skills build a unified CodeDNA Evaluator system prompt without claiming fine-tuning', () => {
    expect(AGENT_ID).toBe('codedna-evaluator');
    expect(AGENT_NAME).toBe('CodeDNA Evaluator');
    expect(CAPABILITIES.length).toBe(6);
    for (const cap of CAPABILITIES) expect(SKILL_MODULES[cap]).toBeTruthy();
    const prompt = buildEvaluatorSystemPrompt(['ACADEMIC_QUESTIONING', 'SEMANTIC_ASSESSMENT'], ['Extra rule']);
    expect(prompt).toContain('Pakistani university computer science professor');
    expect(prompt).toContain('Roman Urdu');
    expect(prompt).toContain('Extra rule');
    expect(prompt.toLowerCase()).not.toContain('fine-tuned');
  });

  test('persistent projectKnowledge binds cleanly to snapshot/rubric/versions and invalidates on change', () => {
    const job = makeFixtureJob();
    const staticKnowledge = buildProjectKnowledge(job, null);
    expect(staticKnowledge.schema).toBe(KNOWLEDGE_SCHEMA);
    expect(staticKnowledge.knowledgeState).toBe('STATIC_ONLY');
    expect(isProjectKnowledgeFresh(staticKnowledge, job, null)).toBe(true);
    expect(staticKnowledge.observedFacts.middlewares).toContain('requireAuth');
    expect(staticKnowledge.missingEvidence.partialOrUnknownRules).toContain('REL-04');

    const undArtifact = {
      status: 'READY',
      content: {
        schema: 'codedna.project-understanding/1',
        origin: 'GEMINI_VALIDATED',
        result: {
          projectPurpose: 'Manages patient clinic bookings across create, list, reschedule, and cancel flows.',
          targetUsers: [{ role: 'Patients and clinic staff' }],
          architectureNarrative: 'React UI posts to Express endpoints guarded by requireAuth, persisting Booking records via Mongoose.',
          technologyRoles: [{ name: 'Express', role: 'Routes booking endpoints through requireAuth.' }],
          featureHighlights: [],
          keyStrengths: [{ title: 'Auth middleware', explanation: 'Uses requireAuth on mutations.' }],
          nextActions: [{ text: 'Add slot conflict check.' }],
          unverifiedClaims: ['Runtime concurrency was not executed.']
        }
      },
      processing: { actualProvider: 'google-gemini', returnedModel: 'gemini-3.5-flash-lite', contextVersion: 'codedna.understanding-context/2', promptVersion: 'codedna.understanding-prompt/2' }
    };
    expect(isProjectKnowledgeFresh(staticKnowledge, job, undArtifact)).toBe(false);
    const aiKnowledge = buildProjectKnowledge(job, undArtifact);
    expect(aiKnowledge.knowledgeState).toBe('AI_ENRICHED');
    expect(isProjectKnowledgeFresh(aiKnowledge, job, undArtifact)).toBe(true);

    const movedSnapshot = makeFixtureJob({ snapshotId: 'snap_' + '9'.repeat(64) });
    expect(isProjectKnowledgeFresh(aiKnowledge, movedSnapshot, undArtifact)).toBe(false);
    const movedAnalyzer = makeFixtureJob({ analyzerVersion: '1.5.0' });
    expect(isProjectKnowledgeFresh(aiKnowledge, movedAnalyzer, undArtifact)).toBe(false);

    const promptBrief = summarizeForPrompt(aiKnowledge);
    expect(promptBrief.purpose).toContain('clinic bookings');
    expect(publicKnowledgeSummary(aiKnowledge, job, undArtifact).fresh).toBe(true);
    expect(supports('plan', DYNAMIC_PLAN_VERSION)).toBe(true);
  });

  test('dynamicViva enforces 10Q, 2/domain, 3/5/2 difficulty, natural CRUD verbs, diversity, and independent participant IDs', () => {
    const mernJob = makeFixtureJob({ stack: 'MERN' });
    const cat = makeCatalogue(mernJob);
    const knowledge = buildProjectKnowledge(mernJob, null);

    const planA = validateDynamicPlan(mernJob.result && cat, knowledge, makeValidDynamicOutput(cat, 'A'), { attemptSeed: 'student-1' });
    const planB = validateDynamicPlan(cat, knowledge, makeValidDynamicOutput(cat, 'B'), { attemptSeed: 'student-2' });
    expect(planA).toHaveLength(10);
    expect(planB).toHaveLength(10);
    expect(planA.map((q) => q.questionId)).not.toEqual(planB.map((q) => q.questionId));
    expect(planA.every((q) => /^vq_[a-f0-9]{24}$/.test(q.questionId))).toBe(true);

    const diffCount = planA.reduce((acc, q) => ({ ...acc, [q.difficulty]: (acc[q.difficulty] || 0) + 1 }), {});
    expect(diffCount).toEqual(STANDARD_DIFFICULTIES);
    // Natural CRUD wording ("create", "updates", "save") is accepted without rigid regex bans!
    expect(planA.some((q) => /\b(create|updates|save)\b/i.test(q.questionText))).toBe(true);
    expect(new Set(planA.map((q) => q.featureId)).size).toBeGreaterThanOrEqual(3);
    expect(sanitizePriorTopics(planA.map((q) => q.topicTag)).length).toBeGreaterThan(0);

    // Reject wrong framework (Angular mentioned on MERN project)
    const wrongFw = makeValidDynamicOutput(cat, 'A');
    wrongFw.questions[2].questionText = 'Which Angular component collects patient details before sending the request?';
    expect(() => validateDynamicPlan(cat, knowledge, wrongFw, { attemptSeed: 's' })).toThrow('DYNAMIC_WRONG_FRAMEWORK');

    // Reject unobserved technology (Redis absent from package list)
    const fakeTech = makeValidDynamicOutput(cat, 'A');
    fakeTech.questions[8].questionText = 'How does Redis cache booking availability for concurrent patients?';
    expect(() => validateDynamicPlan(cat, knowledge, fakeTech, { attemptSeed: 's' })).toThrow('DYNAMIC_UNSUPPORTED_TECH');

    // Allow observed technology ("jsonwebtoken" observed in package dependencies -> jwt allowed!)
    const observedTech = makeValidDynamicOutput(cat, 'A');
    observedTech.questions[3].questionText = 'How does Express verify JWT headers in requireAuth before reaching the controller?';
    expect(() => validateDynamicPlan(cat, knowledge, observedTech, { attemptSeed: 's' })).not.toThrow();

    // Reject near-duplicate questions (Jaccard >= 0.62)
    const dup = makeValidDynamicOutput(cat, 'A');
    dup.questions[1].questionText = dup.questions[0].questionText.replace('patients and staff', 'staff and patients');
    expect(() => validateDynamicPlan(cat, knowledge, dup, { attemptSeed: 's' })).toThrow('DYNAMIC_DUPLICATE');

    // Reject bad difficulty quota
    // Minor ±1 shift between FOUNDATIONAL and APPLIED (e.g. 3/6/1 vs 4/5/1) is tolerated; >=2 shift or ANALYTICAL shift is rejected
    const minorShift = makeValidDynamicOutput(cat, 'A');
    minorShift.questions[0].difficulty = 'APPLIED';
    expect(validateDynamicPlan(cat, knowledge, minorShift, { attemptSeed: 's' })).toHaveLength(10);

    const badDiff = makeValidDynamicOutput(cat, 'A');
    badDiff.questions[0].difficulty = 'APPLIED';
    badDiff.questions[1].difficulty = 'APPLIED';
    expect(() => validateDynamicPlan(cat, knowledge, badDiff, { attemptSeed: 's' })).toThrow('DYNAMIC_DIFFICULTY');

    // Reject ungrounded evidenceIds outside chosen flow
    const badEv = makeValidDynamicOutput(cat, 'A');
    badEv.questions[0].concepts[0].evidenceIds = ['ev_' + '9'.repeat(24)];
    expect(() => validateDynamicPlan(cat, knowledge, badEv, { attemptSeed: 's' })).toThrow('DYNAMIC_CONCEPT_EVIDENCE');

    // Reject answer/rubric leak
    const leak = makeValidDynamicOutput(cat, 'A');
    leak.questions[0].questionText = 'Give the expected answer from the rubric for booking workflow?';
    expect(() => validateDynamicPlan(cat, knowledge, leak, { attemptSeed: 's' })).toThrow('DYNAMIC_WORDING');
  });

  test('prepareDynamic forwards only abstract priorTopics (never answers/scores) and freezes per-attempt metadata', async () => {
    const job = makeFixtureJob({ stack: 'MEAN' });
    const cat = makeCatalogue(job);
    const pk = buildProjectKnowledge(job, null);
    let capturedInput = null;
    const mockProvider = {
      async run(req) {
        capturedInput = req.userData;
        const meanOut = makeValidDynamicOutput(cat, 'B');
        meanOut.questions[2].questionText = 'How does the Angular component gather booking data before calling Express?';
        // Echo feature-qualified aliases from req.userData (matching production alias grounding)
        const refByFeatureId = new Map((req.userData.features || []).map((f) => [f.featureId, f.evidenceRefs.map((r) => r.alias)]));
        for (const q of meanOut.questions) {
          const allowedAliases = refByFeatureId.get(q.featureId) || [];
          q.concepts = q.concepts.map((c) => ({ ...c, evidenceIds: allowedAliases.slice(0, 1) }));
        }
        return {
          value: req.validate(meanOut),
          actualProvider: 'google-gemini',
          returnedModel: 'gemini-3.5-flash-lite',
          attempts: 1,
          totalConsumedTokens: 1200,
          usage: { totalTokenCount: 1200 }
        };
      }
    };
    const plan = await prepareDynamic(cat, pk, mockProvider, {
      authorized: true,
      privacyContext: { classification: 'SYNTHETIC_TEST', consent: true },
      priorTopics: ['du-01-booking-slot', 'INVALID!! text with spaces', 'du-04-booking-validation'],
      attemptSeed: 'attempt-xyz'
    });
    expect(plan.version).toBe(DYNAMIC_PLAN_VERSION);
    expect(plan.generationMode).toBe('DYNAMIC_INDEPENDENT');
    expect(plan.origin).toBe('GEMINI_GENERATED');
    expect(capturedInput.avoidRecentTopicAngles).toContain('du-01-booking-slot');
    expect(capturedInput.avoidRecentTopicAngles).not.toContain('INVALID!! text with spaces');
    expect(plan.digest).toBe(hash(JSON.stringify(plan.questions)));
    expect(makeTopicTag(cat.features[0], 'DU-01', plan.questions[0].questionText)).toMatch(/^[a-z0-9-]+$/);
    expect(LIMITED_DIFFICULTIES.FOUNDATIONAL + LIMITED_DIFFICULTIES.APPLIED + LIMITED_DIFFICULTIES.ANALYTICAL).toBe(5);
  });

  test('holisticReview flags cross-question inconsistencies without mutating rubric marks and embeds safely in reports', async () => {
    const job = makeFixtureJob();
    const cat = makeCatalogue(job);
    const pk = buildProjectKnowledge(job, null);
    const questions = validateDynamicPlan(cat, pk, makeValidDynamicOutput(cat, 'A'), { attemptSeed: 'holistic' });
    const row = {
      phase: 'APPROVED',
      participantRegistration: 'FA22-BCS-001',
      plan: { mode: 'STANDARD', questions },
      catalogue: cat,
      privacy: { mode: 'SYNTHETIC_TEST' },
      answers: questions.map((q, idx) => ({
        questionId: q.questionId,
        coreIndex: idx,
        kind: 'CORE',
        disposition: 'COMMITTED',
        state: 'ASSESSED',
        assessment: {
          origin: 'GEMINI',
          proposedLevel: idx === 7 ? 0 : 3,
          contradictions: idx === 7 ? [q.concepts[0].id] : [],
          assessmentExplanation: 'Grounded test assessment.',
          concepts: q.concepts.map((c) => ({
            id: c.id,
            status: idx === 7 ? 'CONTRADICTED' : 'DEMONSTRATED',
            quote: 'test quote',
            evidenceIds: c.evidenceIds
          }))
        }
      }))
    };
    const domains = DOMAINS.map((criterionId) => ({ criterionId, proposedLevel: 3, approvedLevel: 3, discrepancy: criterionId === 'DU-04' }));

    const fallback = deterministicHolisticFallback(row, domains);
    expect(fallback.schema).toBe(HOLISTIC_SCHEMA);
    expect(fallback.provenance.scoreMutated).toBe(false);
    expect(fallback.flaggedInconsistencies.some((f) => f.questionNumbers.includes(8))).toBe(true);

    // Rejects hallucinated question numbers or plagiarism claims
    expect(() => validateHolisticOutput({
      summary: 'Strong developer across project understanding and implementation.',
      domainStrengths: ['DU-01 strong'],
      knowledgeGaps: ['DU-04 gap'],
      architectureVsImplementation: 'High-level flow clear but persistence check contradicted.',
      flaggedInconsistencies: [{ questionNumbers: [99], description: 'Bad reference number.' }],
      recommendations: ['Review Mongoose validation.']
    }, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10])).toThrow('HOLISTIC_INCONSISTENCY_REF');

    expect(() => validateHolisticOutput({
      summary: 'This looks like plagiarism from another repository.',
      domainStrengths: [],
      knowledgeGaps: [],
      architectureVsImplementation: 'Weak consistency overall.',
      flaggedInconsistencies: [],
      recommendations: ['Discuss code structure.']
    }, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10])).toThrow('HOLISTIC_UNSUPPORTED_CLAIM');

    const aiHolistic = await generateHolisticReview(row, domains, pk, {
      async run(req) {
        return {
          value: req.validate({
            summary: 'Solid high-level grasp of clinic booking flows, contrasted with a contradiction on server persistence in Q8.',
            domainStrengths: ['Clear React-to-Express booking flow explanation in Q3 and Q5.'],
            knowledgeGaps: ['Confused browser trust boundary with server-side persistence in Q8.'],
            architectureVsImplementation: 'Architecture comprehension outpaces concrete controller persistence rigor.',
            flaggedInconsistencies: [{ questionNumbers: [7, 8], description: 'Named Booking schema fields in Q7 but claimed client writes directly to DB in Q8.' }],
            recommendations: ['Practice tracing controller write paths and server-side validation boundaries.']
          }),
          actualProvider: 'google-gemini',
          returnedModel: 'gemini-3.5-flash-lite',
          totalConsumedTokens: 900,
          usage: { totalTokenCount: 900 }
        };
      }
    }, { allowExternal: true, privacyContext: { classification: 'SYNTHETIC_TEST', consent: true } });
    expect(aiHolistic.provenance.origin).toBe('GEMINI_VALIDATED');
    expect(aiHolistic.provenance.scoreMutated).toBe(false);

    // Freeze inside report explanation safely without mutating marks or schema version
    const frozen = freeze({ ...row, holisticReview: aiHolistic }, job, domains, null, null);
    expect(frozen.schema).toBe('codedna.report-explanation/3');
    expect(frozen.competency.narrative.holisticSummary.origin).toBe('GEMINI_VALIDATED');
    expect(frozen.competency.narrative.holisticSummary.flaggedInconsistencies[0].questionNumbers).toEqual([7, 8]);
  });
});
