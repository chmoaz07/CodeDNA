/**
 * @file src/middleware/auth.middleware.js
 * @description JWT authentication middleware for protected Express routes.
 *
 * DESIGN DECISION: We extract the JWT from the Authorization header using the
 * "Bearer <token>" convention (RFC 6750). Cookies are an alternative but
 * introduce CSRF complexity. For a developer-facing API consumed by a React SPA,
 * the Bearer token pattern is standard, simpler, and works across all clients.
 *
 * The middleware attaches the decoded `user` payload to `req.user` so downstream
 * controllers can access userId, role, etc. without re-decoding the token.
 */

const jwt = require('jsonwebtoken');
const User = require('../models/User.model');

/**
 * Middleware: Verify JWT and attach user payload to request.
 * Returns 401 if no token is provided, 401 if token is invalid or expired.
 */
const protect = async (req, res, next) => {
  let token;

  // Check for Bearer token in Authorization header (exact trailing space prevents scheme spoofing)
  if (req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) {
    token = req.headers.authorization.split(' ')[1];
  }

  if (!token) {
    return res.status(401).json({
      success: false,
      message: 'Not authorized. No token provided.',
    });
  }

  try {
    // Verify and decode the token using the secret
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    // Attach the live user document to the request (excludes password due to `select: false`)
    req.user = await User.findById(decoded.id);

    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: 'Not authorized. User belonging to this token no longer exists.',
      });
    }

    if (req.user.isActive === false) {
      return res.status(403).json({
        success: false,
        message: 'Account suspended by platform administrator.',
      });
    }

    next();
  } catch (error) {
    // Distinguish between expired and invalid tokens for better client-side handling
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({ success: false, message: 'Token expired. Please log in again.' });
    }
    return res.status(401).json({ success: false, message: 'Not authorized. Invalid token.' });
  }
};

/**
 * Middleware: Restrict access to specific user roles.
 * Must be called AFTER the `protect` middleware (requires req.user to be set).
 * @param {...string} roles - Allowed roles (e.g., 'evaluator', 'admin')
 */
const restrictTo = (...roles) => {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: `Role '${req.user.role}' is not authorized to perform this action.`,
      });
    }
    next();
  };
};

module.exports = { protect, restrictTo };
