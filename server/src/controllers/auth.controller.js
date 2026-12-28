/**
 * @file src/controllers/auth.controller.js
 * @description Authentication controller: Register, Login, Get current user.
 *
 * DESIGN DECISION: We use a helper function `sendTokenResponse` to consolidate
 * the token creation and response formatting in one place. Any future changes
 * to the auth response structure (e.g., adding refresh tokens) only need to
 * happen in this one function. This is the DRY principle applied to controllers.
 */

const jwt = require('jsonwebtoken');
const User = require('../models/User.model');

// ── Helper: Create JWT, build response, and send ──────────────────────────────
const sendTokenResponse = (user, statusCode, res) => {
  const token = jwt.sign(
    { id: user._id, role: user.role },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
  );

  // Strip sensitive fields and return explicit institutional profile attributes
  const userResponse = {
    _id: user._id,
    name: user.name,
    email: user.email,
    role: user.role,
    isActive: user.isActive !== false,
    department: user.department || '',
    auditCount: user.auditCount,
    createdAt: user.createdAt,
  };

  res.status(statusCode).json({
    success: true,
    token,
    user: userResponse,
  });
};

// ── POST /api/auth/register ────────────────────────────────────────────────────
/**
 * @desc  Register a new evaluator user
 * @access Public
 */
const register = async (req, res, next) => {
  try {
    if (process.env.NODE_ENV === 'production') {
      return res.status(403).json({ success: false, message: 'Evaluator accounts are provisioned by an administrator.' });
    }
    const { name, email, password, department = '' } = req.body || {};

    if (!name || !email || typeof password !== 'string') {
      return res.status(400).json({ success: false, message: 'Name, email, and string password are required.' });
    }

    // SECURITY FIX: Ignore any user-supplied role and strictly enforce 'evaluator'
    const cleanDepartment = typeof department === 'string' ? department.trim().slice(0, 120) : '';
    const user = await User.create({
      name,
      email,
      password,
      role: 'evaluator',
      isActive: true,
      department: cleanDepartment,
    });

    sendTokenResponse(user, 201, res);
  } catch (error) {
    next(error); // Forward to global error handler
  }
};

// ── POST /api/auth/login ───────────────────────────────────────────────────────
/**
 * @desc  Authenticate user and return JWT
 * @access Public
 */
const login = async (req, res, next) => {
  try {
    const { email, password } = req.body || {};

    // Validate input
    if (!email || typeof password !== 'string' || !password) {
      return res.status(400).json({ success: false, message: 'Email and password are required.' });
    }

    const normalizedEmail = String(email).trim().toLowerCase();

    // Explicitly select password (it's excluded by default via `select: false` in the schema)
    const user = await User.findOne({ email: normalizedEmail }).select('+password');

    if (!user || !(await user.matchPassword(password))) {
      // Use the same generic message for both "user not found" and "wrong password"
      // to prevent user enumeration attacks.
      return res.status(401).json({ success: false, message: 'Invalid email or password.' });
    }

    if (user.isActive === false) {
      return res.status(403).json({
        success: false,
        message: 'Account suspended by platform administrator.',
      });
    }

    sendTokenResponse(user, 200, res);
  } catch (error) {
    next(error);
  }
};

// ── GET /api/auth/me ───────────────────────────────────────────────────────────
/**
 * @desc  Get the currently authenticated user's profile
 * @access Private (requires JWT)
 */
const getMe = async (req, res, next) => {
  try {
    res.status(200).json({
      success: true,
      user: {
        _id: req.user._id,
        name: req.user.name,
        email: req.user.email,
        role: req.user.role,
        isActive: req.user.isActive !== false,
        department: req.user.department || '',
        auditCount: req.user.auditCount,
        createdAt: req.user.createdAt,
      },
    });
  } catch (error) {
    next(error);
  }
};

module.exports = { register, login, getMe };
