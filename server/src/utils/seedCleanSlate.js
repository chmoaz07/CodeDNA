/**
 * @file src/utils/seedCleanSlate.js
 * @description Clean-slate institutional database reset for CodeDNA v2.0.
 *
 * Wipes records only in the explicitly configured local demo database,
 * then provisions ONLY two brand-new institutional accounts (`evaluator` + `admin`)
 * with zero pre-existing audits so an examiner starts from an unambiguous slate.
 */

'use strict';

require('dotenv').config();


const mongoose = require('mongoose');

const { requireDemoConfiguration } = require('./demoConfiguration');
const User = require('../models/User.model');
const AuditReport = require('../models/AuditReport.model');
const AssessmentSession = require('../models/AssessmentSession.model');

const CLEAN_ACCOUNTS = [
  {
    name: 'FYP Panel Evaluator',
    email: 'panel.evaluator@codedna.pk',
    password: process.env.DEMO_EVALUATOR_PASSWORD,
    role: 'evaluator',
    department: 'Computer Science — COMSATS Vehari',
    isActive: true,
    auditCount: 0,
  },
  {
    name: 'System Administrator',
    email: 'sys.admin@codedna.pk',
    password: process.env.DEMO_ADMIN_PASSWORD,
    role: 'admin',
    department: 'FYP Examination Office',
    isActive: true,
    auditCount: 0,
  },
];

async function seedCleanSlate() {
  requireDemoConfiguration(['DEMO_ADMIN_PASSWORD', 'DEMO_EVALUATOR_PASSWORD']);
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 6000 });
  console.log('[SeedCleanSlate] Connected to MongoDB. Wiping all historical records...');

  const [sessionDel, reportDel, userDel] = await Promise.all([
    AssessmentSession.deleteMany({}),
    AuditReport.deleteMany({}),
    User.deleteMany({}),
  ]);

  console.log(
    `[SeedCleanSlate] Deleted: Users=${userDel.deletedCount}, AuditReports=${reportDel.deletedCount}, AssessmentSessions=${sessionDel.deletedCount}`
  );

  for (const account of CLEAN_ACCOUNTS) {
    await User.create(account);
    console.log(`[SeedCleanSlate] Created clean account: ${account.email} (role=${account.role})`);
  }

  const [usersCount, auditsCount, sessionsCount] = await Promise.all([
    User.countDocuments({}),
    AuditReport.countDocuments({}),
    AssessmentSession.countDocuments({}),
  ]);

  console.log('\n[SeedCleanSlate] Final Clean-Slate State:');
  console.log(`  - Users: ${usersCount} (panel.evaluator@codedna.pk, sys.admin@codedna.pk)`);
  console.log(`  - AuditReports: ${auditsCount}`);
  console.log(`  - AssessmentSessions: ${sessionsCount}`);

  await mongoose.disconnect();
  process.exit(0);
}

seedCleanSlate().catch((err) => {
  console.error(`[SeedCleanSlate] Failed: ${err.message}`);
  process.exit(1);
});
