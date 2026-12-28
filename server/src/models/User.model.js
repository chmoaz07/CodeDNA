/**
 * @file src/models/User.model.js
 * @description Mongoose schema for CodeDNA platform users.
 *
 * DESIGN DECISION: We store a hashed password using bcrypt (never plaintext).
 * The `pre('save')` hook automatically hashes the password whenever it is
 * modified, ensuring the hash is always fresh even on password updates.
 * The `matchPassword` instance method encapsulates the comparison logic,
 * keeping auth business logic co-located with the model (DRY principle).
 */

const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const UserSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Name is required'],
      trim: true,
      maxlength: [100, 'Name cannot exceed 100 characters'],
    },
    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^\S+@\S+\.\S+$/, 'Please provide a valid email address'],
    },
    password: {
      type: String,
      required: [true, 'Password is required'],
      minlength: [8, 'Password must be at least 8 characters'],
      select: false, // Never return password field in queries by default
    },
    role: {
      type: String,
      enum: ['evaluator', 'admin'],
      default: 'evaluator',
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    department: {
      type: String,
      trim: true,
      maxlength: [120, 'Department cannot exceed 120 characters'],
      default: '',
    },
    auditCount: {
      type: Number,
      default: 0,
    },
  },
  {
    timestamps: true, // Adds createdAt and updatedAt automatically
  }
);

/**
 * Pre-save hook: Hash the password before persisting to DB.
 * Only runs if the password field was modified (avoids re-hashing on other updates).
 * Salt rounds = 12 is the industry sweet spot: secure enough, not prohibitively slow.
 */
UserSchema.pre('save', async function (next) {
  if (!this.isModified('password')) return next();
  const salt = await bcrypt.genSalt(12);
  this.password = await bcrypt.hash(this.password, salt);
  next();
});

/**
 * Instance method: Compare a candidate plaintext password against the stored hash.
 * @param {string} candidatePassword - The plaintext password from the login request.
 * @returns {Promise<boolean>} - True if passwords match.
 */
UserSchema.methods.matchPassword = async function (candidatePassword) {
  return await bcrypt.compare(candidatePassword, this.password);
};

module.exports = mongoose.model('User', UserSchema);
