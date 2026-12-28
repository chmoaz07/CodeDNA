/**
 * @file src/utils/seedEvaluator.js
 * @description Idempotent local dev/FYP demo seeder creating an elevated evaluator account.
 * Strictly a convenience CLI tool — never exposes credentials or bypasses authentication.
 */

'use strict';

require('dotenv').config();
const mongoose = require('mongoose');
const { requireDemoConfiguration } = require('./demoConfiguration');
const User = require('../models/User.model');

const DEMO_EMAIL = 'panel.evaluator@codedna.pk';
const DEMO_PASSWORD = process.env.DEMO_EVALUATOR_PASSWORD;

async function seedEvaluator() {
  requireDemoConfiguration(['DEMO_EVALUATOR_PASSWORD']);
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 6000 });

  const existing = await User.findOne({ email: DEMO_EMAIL }).select('name email role isActive');
  if (existing) {
    if (existing.isActive === false || existing.role !== 'evaluator') {
      existing.role = 'evaluator';
      existing.isActive = true;
      await existing.save();
      console.log(`[SeedEvaluator] Normalized existing evaluator account: ${existing.email} (role: ${existing.role}, isActive: ${existing.isActive})`);
    } else {
      console.log(`[SeedEvaluator] Account already exists: ${existing.email} (role: ${existing.role})`);
    }
  } else {
    const created = await User.create({
      name: 'FYP Panel Evaluator',
      email: DEMO_EMAIL,
      password: DEMO_PASSWORD,
      role: 'evaluator',
      isActive: true,
      department: 'Computer Science — COMSATS Vehari',
    });
    console.log(`[SeedEvaluator] Created demo evaluator account: ${created.email} (role: ${created.role})`);
  }

  await mongoose.disconnect();
  process.exit(0);
}

seedEvaluator().catch((err) => {
  console.error(`[SeedEvaluator] Failed: ${err.message}`);
  process.exit(1);
});
