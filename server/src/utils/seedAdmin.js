/**
 * @file src/utils/seedAdmin.js
 * @description Idempotent local dev/FYP demo seeder creating the platform administrator account
 * and normalizing legacy developer/recruiter roles in the database to evaluator.
 */

'use strict';

require('dotenv').config();
const mongoose = require('mongoose');
const { requireDemoConfiguration } = require('./demoConfiguration');
const User = require('../models/User.model');

const DEMO_ADMIN_EMAIL = 'sys.admin@codedna.pk';
const DEMO_ADMIN_PASSWORD = process.env.DEMO_ADMIN_PASSWORD;

async function seedAdmin() {
  requireDemoConfiguration(['DEMO_ADMIN_PASSWORD']);
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 6000 });

  const existing = await User.findOne({ email: DEMO_ADMIN_EMAIL }).select('name email role isActive');
  if (existing) {
    if (existing.role !== 'admin' || existing.isActive === false) {
      existing.role = 'admin';
      existing.isActive = true;
      await existing.save();
    }
    console.log(`[SeedAdmin] Account already exists: ${existing.email} (role: ${existing.role})`);
  } else {
    const created = await User.create({
      name: 'System Administrator',
      email: DEMO_ADMIN_EMAIL,
      password: DEMO_ADMIN_PASSWORD,
      role: 'admin',
      isActive: true,
      department: 'FYP Examination Office',
    });
    console.log(`[SeedAdmin] Created demo admin account: ${created.email} (role: ${created.role})`);
  }

  await mongoose.disconnect();
  process.exit(0);
}

seedAdmin().catch((err) => {
  console.error(`[SeedAdmin] Failed: ${err.message}`);
  process.exit(1);
});
