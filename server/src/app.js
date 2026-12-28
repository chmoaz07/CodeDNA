/**
 * @file src/app.js
 * @description Express application factory.
 *
 * DESIGN DECISION: We separate the app creation (app.js) from the server startup
 * (server.js). This pattern allows tests to import `app` directly and make
 * HTTP assertions without actually binding to a port. This is the standard
 * Express testing pattern used with Supertest.
 */

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const compression = require('compression');

const authRoutes   = require('./routes/auth.routes');
const auditRoutes  = require('./routes/audit.routes');
const assessmentRoutes = require('./routes/assessment.routes');
const adminRoutes  = require('./routes/admin.routes');
const intelligenceRoutes = require('./routes/intelligence.routes');
const { assessmentRoutes: v3AssessmentRoutes } = require('./routes/v3Assessment.routes');
const { vivaRoutes } = require('./routes/v3Viva.routes');
const errorHandler = require('./middleware/error.middleware');

const app = express();
app.set('trust proxy', 1);

// ── Compression & Security Middleware ──────────────────────────────────────────
// Gzip compresses large API JSON responses (e.g., 2.1MB audit reports compressed to ~140KB)
app.use(compression());
app.use(helmet());

// CORS: In development, allow all origins. In production, restrict to configured CLIENT_URL.
const allowedOrigin = process.env.CLIENT_URL || process.env.FRONTEND_URL;
app.use(
  cors({
    origin: process.env.NODE_ENV === 'production' ? (allowedOrigin || false) : '*',
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  })
);

// Morgan: HTTP request logger. 'dev' format in development, 'combined' in production.
app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'));

// JSON body parser — express built-in (replaces body-parser since Express 4.16+)
app.use(express.json({ limit: '10kb' })); // Limit JSON body size (DoS protection)
app.use(express.urlencoded({ extended: true }));

// ── Health Check Endpoint ──────────────────────────────────────────────────────
app.get('/api/ready', async (_req, res) => {
  const connection = require('mongoose').connection;
  try {
    if (connection.readyState !== 1) throw Error('Disconnected');
    await connection.db.command({ ping: 1 }, { timeoutMS: 1500 });
    const status = require('./services/providers/gemini').provider.status();
    const providerState = status.enabled
      ? (status.state === 'CONFIGURED_UNVERIFIED' ? 'CONFIGURED_NOT_TESTED' : status.state)
      : 'DISABLED_OR_UNCONFIGURED';
    res.json({ ready: true, profile: process.env.CODEDNA_PROFILE === 'defense' ? 'defense' : 'application',
      database: process.env.CODEDNA_PROFILE === 'defense' ? connection.name : 'connected',
      provider: providerState,
      providerDetails: {
        provider: status.provider,
        model: status.model,
        tier: status.tier,
        ordinaryPermitted: status.ordinaryPermitted,
        reason: status.reason,
        lastErrorCode: status.lastErrorCode,
        keyFormatWarning: status.keyFormatWarning,
        ...(status.experimentalBudget ? { experimentalBudget: status.experimentalBudget } : {})
      } });
  } catch { res.status(503).json({ ready: false, database: 'unavailable' }); }
});
app.get('/api/health', (req, res) => {
  res.status(200).json({
    success: true,
    service: 'CodeDNA Gateway API',
    version: require('../package.json').version,
    timestamp: new Date().toISOString(),
  });
});

// ── API Routes ────────────────────────────────────────────────────────────────
app.use('/api/auth',  authRoutes);
app.use('/api/audit', auditRoutes);
app.use('/api/assessment', assessmentRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/v3', require('./routes/v3Reports.routes'));
app.use('/api/v3', v3AssessmentRoutes());
const viva = vivaRoutes();
require('./services/VivaV3/evaluation').start(require('./services/providers/gemini').provider);
app.use('/api/v3', viva.evaluator);
app.use('/api/v3' + viva.sessionBase, viva.participant);
app.use('/api/v3/projects', intelligenceRoutes);

// ── 404 Handler ───────────────────────────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: `Route ${req.method} ${req.originalUrl} not found.`,
  });
});

// ── Global Error Handler (must be last middleware) ────────────────────────────
app.use(errorHandler);

module.exports = app;
