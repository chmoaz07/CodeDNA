/**
 * @file src/utils/seedDemoClean.js
 * @description Idempotent institutional demo reset script for CodeDNA v2.0.
 *
 * Actions:
 *  1. Ensures the 3 clean institutional accounts exist (`sys.admin@codedna.pk`,
 *     `panel.evaluator@codedna.pk`, `dr.kamran@comsats.edu.pk`) and migrates any
 *     legacy `developer` / `recruiter` roles to `evaluator`.
 *  2. Purges automated QA test users (`qa_student_*`, `p4.student*`, `p5.student*`,
 *     `test_eval_*`, `*@codedna.test`), failed/pending/out-of-scope QA audits,
 *     repeated generic fixture zips (`mern-app.zip`, `python-flask-app.zip`), and
 *     orphaned `AssessmentSession` documents.
 *  3. Tags preserved completed in-scope flagship reports with realistic institutional
 *     `candidateInfo` (`Ali Raza · SP23-BCS-031`, `Ayesha Khan · SP23-BCS-042`,
 *     `Usman Tariq · SP23-BCS-019`).
 *  4. If fewer than 2 completed in-scope reports remain, runs the real CodeDNA
 *     `runAuditPipeline` against the `clean-mern-shop` and `debt-mern-shop` fixtures
 *     so the Evaluation Queue always has rich, Ed25519-signed demo reports.
 *  5. Recomputes accurate `auditCount` on all remaining user accounts.
 */

'use strict';

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const mongoose = require('mongoose');

const { requireDemoConfiguration } = require('./demoConfiguration');
const User = require('../models/User.model');
const AuditReport = require('../models/AuditReport.model');
const AssessmentSession = require('../models/AssessmentSession.model');
const { isOutOfScopeReport } = require('./reportGuards');

const INSTITUTIONAL_ACCOUNTS = [
  {
    name: 'System Administrator',
    email: 'sys.admin@codedna.pk',
    password: process.env.DEMO_ADMIN_PASSWORD,
    role: 'admin',
    isActive: true,
    department: 'FYP Examination Office',
  },
  {
    name: 'FYP Panel Evaluator',
    email: 'panel.evaluator@codedna.pk',
    password: process.env.DEMO_EVALUATOR_PASSWORD,
    role: 'evaluator',
    isActive: true,
    department: 'Computer Science — COMSATS Vehari',
  },
  {
    name: 'Dr. Kamran Siddiqui',
    email: 'dr.kamran@comsats.edu.pk',
    password: process.env.DEMO_FACULTY_PASSWORD,
    role: 'evaluator',
    isActive: true,
    department: 'Computer Science — COMSATS Vehari',
  },
];

const PROTECTED_EMAILS = new Set(INSTITUTIONAL_ACCOUNTS.map((a) => a.email));

const SAMPLE_CANDIDATES = [
  { name: 'Ali Raza', regNo: 'SP23-BCS-031', email: '' },
  { name: 'Ayesha Khan', regNo: 'SP23-BCS-042', email: '' },
  { name: 'Usman Tariq', regNo: 'SP23-BCS-019', email: '' },
];

const QA_USER_EMAIL_REGEX =
  /^(qa_|p\d+[._-]?student|test_eval_|eval_test_|audit_test_|developer@|recruiter@|admin@codedna\.(com|edu\.pk)|evaluator@codedna\.(com|edu\.pk))|@(codedna\.test|codedna\.edu|codedna\.com|example\.com)$/i;

const QA_SUBMISSION_REGEX =
  /^(mern-app\.zip|python-flask-app\.zip|test-app\.zip|qa-sample\.zip)$/i;

function normalizeSubmissionKey(submissionName = '') {
  return String(submissionName)
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '');
}

async function ensureInstitutionalAccounts() {
  // Normalize any legacy 4-role database users ('developer' / 'recruiter') -> 'evaluator'
  await User.collection.updateMany(
    { role: { $in: ['developer', 'recruiter'] } },
    { $set: { role: 'evaluator', isActive: true } }
  );
  await User.collection.updateMany(
    { isActive: { $exists: false } },
    { $set: { isActive: true } }
  );

  const accountDocs = {};
  for (const spec of INSTITUTIONAL_ACCOUNTS) {
    let user = await User.findOne({ email: spec.email });
    if (!user) {
      user = await User.create(spec);
      console.log(`[SeedDemo] Created ${spec.role}: ${spec.email}`);
    } else {
      let dirty = false;
      if (user.role !== spec.role) {
        user.role = spec.role;
        dirty = true;
      }
      if (user.isActive !== true) {
        user.isActive = true;
        dirty = true;
      }
      if (!user.department) {
        user.department = spec.department;
        dirty = true;
      }
      if (!user.name) {
        user.name = spec.name;
        dirty = true;
      }
      if (dirty) {
        await user.save();
      }
      console.log(`[SeedDemo] Verified ${spec.role}: ${spec.email}`);
    }
    accountDocs[spec.email] = user;
  }
  return accountDocs;
}

async function purgeQAClutter(primaryEvaluator) {
  const allUsers = await User.find({}).select('_id email').lean();
  const qaUserIds = allUsers
    .filter((u) => !PROTECTED_EMAILS.has(u.email) && QA_USER_EMAIL_REGEX.test(u.email || ''))
    .map((u) => u._id);

  const validUserIdSet = new Set(
    allUsers.filter((u) => !qaUserIds.some((qid) => qid.equals(u._id))).map((u) => String(u._id))
  );

  if (qaUserIds.length > 0) {
    const userDel = await User.deleteMany({ _id: { $in: qaUserIds } });
    console.log(`[SeedDemo] Purged ${userDel.deletedCount} QA test user account(s).`);
  }

  const allReports = await AuditReport.find({})
    .select('_id user submissionName status rubricEvaluation mastermindVerdict.executiveVerdict.primaryRiskCategory candidateInfo createdAt')
    .sort({ createdAt: -1 })
    .lean();

  const seenCleanKeys = new Set();
  const reportIdsToDelete = [];
  const preservedReports = [];

  for (const rpt of allReports) {
    const ownerIdStr = rpt.user ? String(rpt.user) : '';
    const isOrphanOwner = !validUserIdSet.has(ownerIdStr);
    const isBrokenStatus = ['failed', 'pending', 'processing'].includes(rpt.status);
    const isOutOfScope = isOutOfScopeReport(rpt) || /python-flask/i.test(rpt.submissionName || '');
    const isGenericQaZip = QA_SUBMISSION_REGEX.test(String(rpt.submissionName || '').trim());

    if (isOrphanOwner || isBrokenStatus || isOutOfScope || isGenericQaZip) {
      reportIdsToDelete.push(rpt._id);
      continue;
    }

    const dedupKey = normalizeSubmissionKey(rpt.submissionName);
    if (seenCleanKeys.has(dedupKey)) {
      reportIdsToDelete.push(rpt._id);
      continue;
    }
    seenCleanKeys.add(dedupKey);
    preservedReports.push(rpt);
  }

  // Keep only the top 3 flagship completed reports to avoid demo queue bloat
  while (preservedReports.length > 3) {
    const extra = preservedReports.pop();
    reportIdsToDelete.push(extra._id);
  }

  if (reportIdsToDelete.length > 0) {
    const rptDel = await AuditReport.deleteMany({ _id: { $in: reportIdsToDelete } });
    console.log(`[SeedDemo] Purged ${rptDel.deletedCount} QA / duplicate / failed / out-of-scope audit(s).`);
  }

  // Delete sessions tied to deleted reports or deleted users, plus any orphaned sessions
  const validReportIds = preservedReports.map((r) => r._id);
  const sessDel = await AssessmentSession.deleteMany({
    $or: [
      { reportId: { $nin: validReportIds } },
      ...(qaUserIds.length > 0 ? [{ candidateId: { $in: qaUserIds } }] : []),
    ],
  });
  if (sessDel.deletedCount > 0) {
    console.log(`[SeedDemo] Purged ${sessDel.deletedCount} orphaned assessment session(s).`);
  }

  // Ensure preserved flagship reports are owned by primary evaluator and tagged cleanly
  for (let i = 0; i < preservedReports.length; i++) {
    const rpt = preservedReports[i];
    const sample = SAMPLE_CANDIDATES[i % SAMPLE_CANDIDATES.length];
    const hasCandidateName = Boolean(rpt.candidateInfo?.name && rpt.candidateInfo?.regNo);
    const nextCandidate = hasCandidateName
      ? {
          name: rpt.candidateInfo.name,
          regNo: rpt.candidateInfo.regNo,
          email: rpt.candidateInfo.email || '',
        }
      : sample;

    await AuditReport.findByIdAndUpdate(rpt._id, {
      user: primaryEvaluator._id,
      candidateInfo: nextCandidate,
    });
  }

  return preservedReports;
}

async function runFixtureAudit(fixtureDirName, submissionName, candidateInfo, ownerUser) {
  const { runAuditPipeline } = require('../services/queueService');
  const fixtureDir = path.resolve(__dirname, '../tests/fixtures/benchmarks', fixtureDirName);
  if (!fs.existsSync(fixtureDir)) {
    throw new Error(`Missing benchmark fixture directory: ${fixtureDir}`);
  }

  const tempDir = path.resolve(__dirname, '../../temp');
  await fs.promises.mkdir(tempDir, { recursive: true });
  const tempZipPath = path.join(tempDir, `demo-${fixtureDirName}-${Date.now()}.zip`);

  const zip = new AdmZip();
  zip.addLocalFolder(fixtureDir);
  zip.writeZip(tempZipPath);

  const report = await AuditReport.create({
    user: ownerUser._id,
    submissionName,
    candidateInfo,
    provenance: { sourceType: 'zip' },
    status: 'pending',
    progress: 0,
    progressPhase: 'Seed Initialization',
  });

  const noopProgress = async (pct, phase) => {
    await AuditReport.findByIdAndUpdate(report._id, {
      status: 'processing',
      progress: pct,
      progressPhase: phase,
    });
  };

  await runAuditPipeline(report._id, tempZipPath, ownerUser._id, noopProgress, 'zip');
  const finalized = await AuditReport.findById(report._id)
    .select('submissionName status rubricEvaluation.codeHealthScore rubricEvaluation.finalScore candidateInfo')
    .lean();
  const finalizedScore = finalized?.rubricEvaluation?.finalScore ?? finalized?.rubricEvaluation?.codeHealthScore ?? 'N/A';
  console.log(
    `[SeedDemo] Generated flagship audit: ${finalized.submissionName} | score=${finalizedScore} | candidate=${finalized.candidateInfo?.name} (${finalized.candidateInfo?.regNo})`
  );
  return finalized;
}

async function seedMissingFlagships(primaryEvaluator, preservedReports) {
  if (preservedReports.length >= 2) {
    console.log(`[SeedDemo] Found ${preservedReports.length} clean completed in-scope report(s); no new pipeline run needed.`);
    return;
  }

  const existingKeys = new Set(preservedReports.map((r) => normalizeSubmissionKey(r.submissionName)));
  const candidatesToSeed = [
    {
      fixture: 'clean-mern-shop',
      submissionName: 'clean-mern-shop.zip',
      candidateInfo: SAMPLE_CANDIDATES[0],
    },
    {
      fixture: 'debt-mern-shop',
      submissionName: 'debt-mern-shop.zip',
      candidateInfo: SAMPLE_CANDIDATES[1],
    },
  ];

  let count = preservedReports.length;
  for (const item of candidatesToSeed) {
    if (count >= 2) break;
    if (existingKeys.has(normalizeSubmissionKey(item.submissionName))) continue;
    await runFixtureAudit(item.fixture, item.submissionName, item.candidateInfo, primaryEvaluator);
    count += 1;
  }
}

async function syncUserAuditCounts() {
  const users = await User.find({}).select('_id email').lean();
  for (const u of users) {
    const exactCount = await AuditReport.countDocuments({ user: u._id });
    await User.findByIdAndUpdate(u._id, { auditCount: exactCount });
  }
}

async function main() {
  // Prevent queueService from spinning up idle Redis retries when loaded on-demand
  

  requireDemoConfiguration(['DEMO_ADMIN_PASSWORD', 'DEMO_EVALUATOR_PASSWORD', 'DEMO_FACULTY_PASSWORD']);
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 6000 });
  console.log('[SeedDemo] Connected to MongoDB. Resetting institutional demo state...');

  const accounts = await ensureInstitutionalAccounts();
  const primaryEvaluator = accounts['panel.evaluator@codedna.pk'];

  const preserved = await purgeQAClutter(primaryEvaluator);
  await seedMissingFlagships(primaryEvaluator, preserved);
  await syncUserAuditCounts();

  const finalUsers = await User.find({}).select('name email role isActive auditCount').sort({ role: 1, email: 1 }).lean();
  const finalAudits = await AuditReport.find({})
    .select('submissionName status rubricEvaluation.codeHealthScore rubricEvaluation.finalScore rubricEvaluation.status candidateInfo')
    .sort({ createdAt: -1 })
    .lean();

  console.log('\n[SeedDemo] Clean Institutional Accounts:', finalUsers.length);
  for (const u of finalUsers) {
    console.log(`  - ${u.email} | role=${u.role} | active=${u.isActive} | audits=${u.auditCount}`);
  }
  console.log('[SeedDemo] Clean Curated Audits:', finalAudits.length);
  for (const a of finalAudits) {
    const scoreStr = a.rubricEvaluation?.finalScore ?? a.rubricEvaluation?.codeHealthScore ?? 'N/A';
    console.log(
      `  - ${a.submissionName} | status=${a.rubricEvaluation?.status || a.status} | score=${scoreStr} | candidate=${a.candidateInfo?.name || 'N/A'} (${a.candidateInfo?.regNo || 'N/A'})`
    );
  }

  await mongoose.disconnect();
  process.exit(0);
}

main().catch((err) => {
  console.error(`[SeedDemo] Failed: ${err.message}`);
  process.exit(1);
});
