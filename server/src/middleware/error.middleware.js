/**
 * @file src/middleware/error.middleware.js
 * @description Centralized, global error handling middleware for Express.
 *
 * DESIGN DECISION: Express identifies error-handling middleware by its 4-argument
 * signature (err, req, res, next). By centralizing all error responses here, we
 * achieve a single point of control over error formatting, logging, and status codes.
 * This prevents scattered `res.status(500).json(...)` calls throughout controllers.
 *
 * We distinguish between:
 *  - Operational errors (expected: validation, not found) → informative messages
 *  - Programming errors (unexpected: crashes, type errors) → generic 500 in production
 */

const { redactModelInput, sanitizeErrorForLog } = require('../utils/modelPrivacy');

const errorHandler = (err, req, res, next) => {
  let statusCode = err.status || err.statusCode || 500;
  let message = err.message || 'Internal Server Error';

  // --- Mongoose: CastError (invalid ObjectId format) ---
  if (err.name === 'CastError') {
    statusCode = 400;
    message = `Resource not found. Invalid ID format: ${err.value}`;
  }

  // --- Mongoose: Duplicate key (unique constraint violation, e.g., email already registered) ---
  if (err.code === 11000) {
    statusCode = 409;
    const field = Object.keys(err.keyValue || {})[0] || 'field';
    if (field === 'email') {
      message = 'An account with this email already exists.';
    } else {
      message = `A record with this ${field} already exists.`;
    }
  }

  // --- Mongoose: Validation error ---
  if (err.name === 'ValidationError') {
    statusCode = 400;
    message = Object.values(err.errors)
      .map((e) => e.message)
      .join('. ');
  }

  // --- Multer: File size exceeded ---
  if (err.code === 'LIMIT_FILE_SIZE') {
    statusCode = 413;
    const maxMb = Math.max(1, Math.round((parseInt(process.env.MAX_UPLOAD_SIZE, 10) || 52428800) / (1024 * 1024)));
    message = `File too large. Maximum upload size is ${maxMb}MB.`;
  }

  // --- JWT Errors (also handled in auth middleware, but catch here as fallback) ---
  if (err.name === 'JsonWebTokenError') {
    statusCode = 401;
    message = 'Invalid token.';
  }

  const safeMessage = redactModelInput(message);
  // Log only redacted error objects/messages in all modes
  const isProd = process.env.NODE_ENV === 'production';
  if (process.env.NODE_ENV === 'development') {
    console.error('[ERROR]', sanitizeErrorForLog(err));
  } else {
    console.error(`[ERROR] ${statusCode}: ${safeMessage}`);
  }

  const clientMessage = statusCode >= 500 && isProd ? 'Internal Server Error' : safeMessage;

  res.status(statusCode).json({
    success: false,
    message: clientMessage,
    // Only expose redacted stack trace in development
    ...(process.env.NODE_ENV === 'development' && { stack: redactModelInput(err.stack || '') }),
  });
};

module.exports = errorHandler;
module.exports.errorHandler = errorHandler;
