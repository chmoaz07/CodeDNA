const vivaService = require('../services/vivaService');
const cryptoService = require('../services/CryptoService');

describe('Phase 3 Blueprint-Grounded Viva Engine & SOLO Taxonomy', () => {
  const originalGeminiKey = process.env.GEMINI_API_KEY;

  const richBlueprint = {
    stackProfile: {
      frameworkType: 'MERN',
      frontendFramework: 'React',
      backendFramework: 'Express',
      database: 'MongoDB/Mongoose',
      stateManagement: ['Redux Toolkit'],
      authMechanisms: ['JWT', 'bcrypt'],
      realtime: false
    },
    models: [
      {
        name: 'Order',
        file: 'backend/models/Order.js',
        fields: ['user', 'products', 'totalAmount', 'status'],
        references: ['User', 'Product'],
        hasTimestamps: true
      }
    ],
    routes: [
      {
        method: 'POST',
        path: '/api/orders/createorder',
        file: 'backend/routes/orderRoutes.js',
        middlewares: ['protect'],
        handlerName: 'createOrder'
      },
      {
        method: 'GET',
        path: '/api/orders',
        file: 'backend/routes/orderRoutes.js',
        middlewares: ['protect'],
        handlerName: 'getOrders'
      }
    ],
    controllers: [
      {
        name: 'createOrder',
        file: 'backend/controllers/orderController.js',
        isAsync: true,
        hasTryCatch: true,
        modelsReferenced: ['Order', 'Product'],
        httpStatusCodes: [201, 400, 500],
        lineStart: 5,
        lineEnd: 16,
        snippet: `exports.createOrder = async (req, res) => {\n  try {\n    const order = await Order.create({ ...req.body, user: req.user._id });\n    return res.status(201).json({ success: true, order });\n  } catch (err) {\n    return res.status(500).json({ message: err.message });\n  }\n};`
      },
      {
        name: 'getOrders',
        file: 'backend/controllers/orderController.js',
        isAsync: true,
        hasTryCatch: false,
        modelsReferenced: ['Order'],
        httpStatusCodes: [200],
        lineStart: 18,
        lineEnd: 22,
        snippet: `exports.getOrders = async (req, res) => {\n  const orders = await Order.find({ user: req.user._id }).populate('products');\n  return res.status(200).json(orders);\n};`
      }
    ],
    frontendPages: [
      {
        name: 'OrderPage',
        file: 'client/src/pages/OrderPage.jsx',
        kind: 'page',
        hooksOrDecorators: ['useState', 'useEffect', 'useDispatch'],
        apiCalls: ['/api/orders', '/api/orders/createorder'],
        stateSlicesUsed: ['orderSlice']
      }
    ],
    featureFlows: [
      {
        featureName: 'Order Management',
        frontendFiles: ['client/src/pages/OrderPage.jsx'],
        endpoints: ['POST /api/orders/createorder', 'GET /api/orders'],
        middlewares: ['protect'],
        controllers: ['createOrder', 'getOrders'],
        models: ['Order', 'Product'],
        summary: 'Order Management traces across OrderPage.jsx -> POST /api/orders/createorder -> protect -> createOrder -> Order.'
      }
    ]
  };

  const mockAnalyses = [
    {
      filePath: 'backend/controllers/orderController.js',
      codeContent: richBlueprint.controllers.map((c) => c.snippet).join('\n'),
      functions: richBlueprint.controllers.map((c) => ({ name: c.name, snippet: c.snippet })),
      violations: []
    },
    {
      filePath: 'client/src/pages/OrderPage.jsx',
      codeContent: 'import React, { useState, useEffect } from "react";\nexport default function OrderPage() { return <div>Orders</div>; }',
      functions: [{ name: 'OrderPage', snippet: 'export default function OrderPage() { return <div>Orders</div>; }' }],
      violations: []
    }
  ];

  beforeEach(() => {
    process.env.GEMINI_API_KEY = '';
  });

  afterAll(() => {
    process.env.GEMINI_API_KEY = originalGeminiKey;
  });

  it('generates 10-15 categorized personalized questions with >=2 per Schulte/QLC/SOLO category', async () => {
    const result = await vivaService.generateVivaQuestionBank({
      projectBlueprint: richBlueprint,
      fileAnalyses: mockAnalyses,
      iso5055Health: { overallScore: 84, security: { metrics: { hasRateLimit: false } } },
      provenance: { sourceType: 'git', commitCount: 18 }
    });

    expect(result.modelUsed).toBe('deterministic-blueprint');
    expect(result.questions.length).toBeGreaterThanOrEqual(10);
    expect(result.questions.length).toBeLessThanOrEqual(15);

    const expectedCategories = Object.keys(vivaService.VIVA_CATEGORIES);
    for (const cat of expectedCategories) {
      const catQuestions = result.questions.filter((q) => q.category === cat);
      expect(catQuestions.length).toBeGreaterThanOrEqual(2);
    }

    const joinedQuestions = result.questions.map((q) => `${q.question} ${q.targetFile} ${q.targetFunction}`).join(' ');
    expect(joinedQuestions).toContain('Order');
    expect(joinedQuestions).toContain('OrderPage');
    expect(joinedQuestions).toContain('createOrder');

    for (const q of result.questions) {
      expect(q.id).toBeTruthy();
      expect(q.academicBasis).toBeTruthy();
      expect(q.plainEnglishContext).toBeTruthy();
      expect(Array.isArray(q.expectedAnswerGuide)).toBe(true);
      expect(q.expectedAnswerGuide).toHaveLength(3);
      expect(q.redFlagIndicator.length).toBeGreaterThan(10);
      expect(q.codeSnippet).toBeTruthy();
      expect(q.codeSnippet).not.toContain('Snippet not available');
    }
  });

  it('selectDefenseQuestions returns exactly 5 balanced questions covering all 5 categories', async () => {
    const bank = await vivaService.generateVivaQuestionBank({
      projectBlueprint: richBlueprint,
      fileAnalyses: mockAnalyses
    });
    const subset = vivaService.selectDefenseQuestions(bank.questions, 5);

    expect(subset).toHaveLength(5);
    expect(subset.map((q) => q.part)).toEqual([1, 2, 3, 4, 5]);
    expect(new Set(subset.map((q) => q.category)).size).toBe(5);
  });

  it('evaluates responses via SOLO taxonomy (Level 1 blank/echo vs Level 4/5 causal defense)', async () => {
    const bank = await vivaService.generateVivaQuestionBank({
      projectBlueprint: richBlueprint,
      fileAnalyses: mockAnalyses
    });
    const questions = vivaService.selectDefenseQuestions(bank.questions, 5);

    // 1. Blank / ultra-short -> Level 1 Pre-structural (<= 20)
    // 2. Keyword echo -> Level 1 Pre-structural (redFlagTriggered = true)
    // 3. Causal deep answer -> Level 4 or 5 (>= 71)
    const mockSession = {
      mode: 'student_defense',
      questions,
      responses: [
        { questionId: questions[0].id, answer: 'idk' },
        {
          questionId: questions[1].id,
          answer: `${questions[1].expectedConcepts.join(' ')} Status Codes State Synchronization Async Lifecycle HTTP Request`
        },
        {
          questionId: questions[2].id,
          answer: 'The Order schema in Order.js stores user and products using MongoDB ObjectId references instead of embedding full duplicate objects because reference normalization keeps product updates consistent and supports populate queries. On POST /api/orders/createorder, protect middleware checks authentication and validation rules enforce schema integrity before Mongoose stores the record.'
        },
        {
          questionId: questions[3].id,
          answer: 'In createOrder inside orderController.js, the controller receives validated body fields and req.user._id, creates the Order document via Order.create, and returns status 201 JSON. It uses try/catch because any database failure or invalid payload triggers the catch block to return status 500 cleanly without crashing Node.'
        },
        {
          questionId: questions[4].id,
          answer: 'If we add a priorityNote field to Order in Order.js, we must update the Mongoose schema constraints first, update createOrder in orderController.js so incoming payload validates and saves priorityNote, and update OrderPage.jsx form state to submit and render the new field. If an edge case like invalid input or database timeout occurs, try/catch returns HTTP 400 or 500 gracefully.'
        }
      ],
      timing: {},
      save: async () => mockSession
    };

    const evalResult = await vivaService.evaluateVivaSession(mockSession, null);

    expect(evalResult.evaluations[0].soloLevel).toBe(1);
    expect(evalResult.evaluations[0].score).toBeLessThanOrEqual(20);

    expect(evalResult.evaluations[1].soloLevel).toBe(1);
    expect(evalResult.evaluations[1].redFlagTriggered).toBe(true);
    expect(evalResult.evaluations[1].score).toBeLessThanOrEqual(20);

    expect(evalResult.evaluations[2].soloLevel).toBeGreaterThanOrEqual(4);
    expect(evalResult.evaluations[2].score).toBeGreaterThanOrEqual(71);

    expect(evalResult.evaluations[3].soloLevel).toBeGreaterThanOrEqual(4);
    expect(evalResult.evaluations[4].soloLevel).toBeGreaterThanOrEqual(4);
  });

  it('syncReportAfterViva removes missingViva penalty (no hardcoded 75), recalculates rubric presets, and signs report', async () => {
    const createMockReport = (preset, customWeights = null) => ({
      _id: '507f1f77bcf86cd799439011',
      submissionArchiveHash: 'abc123hash',
      provenance: { sourceType: 'git', commitCount: 15, evidenceConfidence: { status: 'Provider Identity Matched' } },
      iso5055Health: {
        overallScore: 80,
        maintainability: { score: 85 },
        reliability: { score: 75 },
        security: { score: 80 }
      },
      projectEngineeringQuality: { overallScore: 80, architecture: { score: 82 }, maintainability: { score: 85 } },
      rubricEvaluation: {
        preset,
        ...(customWeights || {}),
        codeHealthScore: 80,
        provisionalCodeHealthScore: 80,
        vivaScore: null,
        finalScore: null,
        status: 'awaiting_viva'
      },
      evidenceConfidence: {
        score: 45,
        factors: { repositoryCompleteness: true, gitHistoryPresent: true, vivaCompleted: false, testEvidencePresent: false, evaluatorVerified: false }
      },
      verifiedDeveloperCompetency: {},
      roleFit: { backend: 80, testing: 20, security: 82 },
      save: async function () { return this; }
    });

    const mockSession = {
      mode: 'professor_live',
      questions: [
        { id: 'q1', category: 'system_overview' },
        { id: 'q2', category: 'business_logic' }
      ],
      responses: [
        { questionId: 'q1', evaluatorScore: 90 },
        { questionId: 'q2', evaluatorScore: 90 }
      ]
    };

    // 1. genai_viva (30/70): 80*0.3 + 90*0.7 = 24 + 63 = 87
    const rGenAI = createMockReport('genai_viva');
    const syncGenAI = await vivaService.syncReportAfterViva(rGenAI, mockSession, {
      overallScore: 90,
      soloLevel: 5,
      soloLabel: 'Extended Abstract',
      evaluatorNotes: 'Strong defense'
    });

    expect(syncGenAI.rubricEvaluation.status).toBe('finalized');
    expect(syncGenAI.rubricEvaluation.finalScore).toBe(87);
    // Git present (0 penalty) + Tests absent (-10) + Viva completed (0) = 90 (proves no hardcoded 75)
    expect(syncGenAI.evidenceConfidence.score).toBe(90);
    expect(syncGenAI.evidenceConfidence.factors.vivaCompleted).toBe(true);
    expect(syncGenAI.evidenceConfidence.factors.evaluatorVerified).toBe(true);
    expect(syncGenAI.auditSignature).toBeTruthy();

    // Verify valid Ed25519 canonical signature cleanly
    expect(cryptoService.verifyAuditReport(rGenAI).valid).toBe(true);

    // 2. balanced_capstone (50/50): 80*0.5 + 90*0.5 = 85
    const rBalanced = createMockReport('balanced_capstone');
    const syncBalanced = await vivaService.syncReportAfterViva(rBalanced, mockSession, {
      overallScore: 90,
      soloLevel: 5,
      soloLabel: 'Extended Abstract',
      evaluatorNotes: 'Strong defense'
    });
    expect(syncBalanced.rubricEvaluation.finalScore).toBe(85);
  });

  it('slices deep function lines accurately, aligns targetFile/fileName with snippet origin, avoids inlineHandler, and formats plurals cleanly', () => {
    const baseTsLines = [
      "import { Model } from 'mongoose';",
      ...Array.from({ length: 67 }, (_, i) => `// helper line ${i + 2}`),
      '  deleteAll = async (req: any, res: any) => {',
      '    return await this.model.deleteMany({});',
      '  };',
      '}'
    ].join('\n');

    const bpWithDeepAndRouteMismatch = {
      stackProfile: { frameworkType: 'MERN', frontendFramework: 'React', backendFramework: 'Express', database: 'MongoDB/Mongoose' },
      models: [{ name: 'EmptyModel', file: 'backend/models/EmptyModel.js', fields: [], references: [] }],
      routes: [{ method: 'POST', path: '/api/orders', file: 'backend/routes/orderRoutes.js', middlewares: ['protect'], handlerName: 'addOrderItems' }],
      controllers: [
        {
          name: 'addOrderItems',
          file: 'backend/controllers/orderController.js',
          lineStart: 4,
          lineEnd: 8,
          snippet: 'export const addOrderItems = async (req, res) => {\n  const order = new Order(req.body);\n  return res.status(201).json(order);\n};'
        }
      ],
      frontendPages: [{ name: 'Header', file: 'frontend/src/components/Header.jsx', kind: 'component', hooksOrDecorators: [], apiCalls: [], stateSlicesUsed: [] }],
      featureFlows: []
    };

    const fileAnalysesSample = [
      {
        filePath: 'backend/controllers/base.ts',
        codeContent: baseTsLines,
        functions: [{ name: 'BaseCtrl.deleteAll', lineStart: 69, lineEnd: 71 }]
      },
      {
        filePath: 'backend/routes/orderRoutes.js',
        codeContent: "import { addOrderItems } from '../controllers/orderController.js';\nrouter.route('/').post(protect, addOrderItems);"
      },
      {
        filePath: 'backend/controllers/orderController.js',
        codeContent: '// header\n// c2\n// c3\nexport const addOrderItems = async (req, res) => {\n  const order = new Order(req.body);\n  return res.status(201).json(order);\n};'
      },
      {
        filePath: 'frontend/src/components/Header.jsx',
        codeContent: 'export default function Header() { return <header>Shop</header>; }'
      }
    ];

    // 1. Deep line slicing at line 69
    const normalizedDeep = vivaService._normalizeQuestion({
      question: 'Explain deleteAll error handling.',
      targetFile: 'backend/controllers/base.ts',
      targetFunction: 'BaseCtrl.deleteAll'
    }, 'business_logic', 1, bpWithDeepAndRouteMismatch, fileAnalysesSample);
    expect(normalizedDeep.codeSnippet).toContain('deleteMany');
    expect(normalizedDeep.codeSnippet).not.toContain("import { Model } from 'mongoose'");

    // 2. targetFile & fileName sync to orderController.js when hydrating addOrderItems controller code
    const normalizedAligned = vivaService._normalizeQuestion({
      question: 'Explain how addOrderItems validates items.',
      targetFile: 'backend/routes/orderRoutes.js',
      targetFunction: 'addOrderItems'
    }, 'business_logic', 2, bpWithDeepAndRouteMismatch, fileAnalysesSample);
    expect(normalizedAligned.targetFile).toBe('backend/controllers/orderController.js');
    expect(normalizedAligned.fileName).toBe('backend/controllers/orderController.js');
    expect(normalizedAligned.codeSnippet).toContain('addOrderItems');

    // 3. Explicit route inspection keeps orderRoutes.js source code
    const normalizedExplicitRoute = vivaService._normalizeQuestion({
      question: 'Inspect route "POST /api/orders" in "orderRoutes.js". What middleware runs before addOrderItems?',
      targetFile: 'backend/routes/orderRoutes.js',
      targetFunction: 'addOrderItems'
    }, 'feature_flow', 1, bpWithDeepAndRouteMismatch, fileAnalysesSample);
    expect(normalizedExplicitRoute.targetFile).toBe('backend/routes/orderRoutes.js');
    expect(normalizedExplicitRoute.codeSnippet).toContain("router.route('/')");

    // 4. inlineHandler replaced by Header on UI file
    const normalizedUi = vivaService._normalizeQuestion({
      question: 'Explain Header rendering.',
      targetFile: 'frontend/src/components/Header.jsx',
      targetFunction: 'inlineHandler'
    }, 'business_logic', 3, bpWithDeepAndRouteMismatch, fileAnalysesSample);
    expect(normalizedUi.targetFunction).toBe('Header');

    // 5. Proper English plurals and zero literal '(fields: schema fields)'
    const detQuestions = vivaService._buildDeterministicQuestionBank({
      projectBlueprint: bpWithDeepAndRouteMismatch,
      fileAnalyses: fileAnalysesSample
    });
    const combinedText = detQuestions.map((q) => q.question).join('\n');
    expect(combinedText).toContain('1 module');
    expect(combinedText).toContain('1 endpoint');
    expect(combinedText).not.toContain('module(s)');
    expect(combinedText).not.toContain('endpoint(s)');
    expect(combinedText).not.toContain('schema fields');
  });
});
