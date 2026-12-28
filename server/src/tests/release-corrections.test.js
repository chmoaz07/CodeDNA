jest.mock('puppeteer', () => ({ launch: jest.fn() }));
const path = require('node:path');
const fs = require('node:fs');
const print = require('../services/Reports/print');
const pdf = require('../services/Reports/pdf');

const sampleV6 = {
  schema: 'codedna.assessment-report/6',
  reportId: 'rpt_' + 'a'.repeat(24),
  revision: 1,
  issuedAt: '2026-12-09T00:00:00.000Z',
  participant: 'Candidate One',
  project: 'MERN Orders',
  evidenceClass: 'UNKNOWN',
  marks: {
    total: 80,
    projectQuality: { subtotal: 35 },
    developerUnderstanding: { subtotal: 45 },
  },
  overview: { purpose: 'Process orders', features: ['Orders'], controls: [], concerns: [] },
  projectIntelligence: { stack: 'MERN', parsed: 11, eligible: 11, files: 11, unresolvedFlows: 0 },
  quality: { findings: [], totalFindings: 0 },
  viva: { origin: 'LOCAL_EVIDENCE', questions: [] },
  limitations: ['Static analysis covers submitted source.'],
  snapshot: {
    snapshotId: 'snap_1',
    approvedAt: '2026-12-09T00:00:00.000Z',
    qualityRevision: 1,
    policies: { plan: 'codedna.viva-plan/6' },
    criteria: [],
  },
  explanation: {
    identity: { registration: 'SP23-TEST-01' },
    project: { summary: 'Orders app', technology: [], workflows: [], unresolved: 0, qualitySummary: 'OK', qualityRules: [] },
    competency: { narrative: { overview: 'OK', priority: 'Next', details: [] }, questionRemarks: [] },
  },
};

const envelope = { digest: 'd'.repeat(64), keyId: 'k'.repeat(64) };

test('maps UNKNOWN evidenceClass to readable Local assessment in v6 print/PDF output without mutating payload', () => {
  const html = print.render(sampleV6, envelope, {
    esc: (v) => String(v ?? ''),
    table: () => '<table></table>',
    section: (_t, b) => '<section>' + b + '</section>',
    p: (v) => '<p>' + v + '</p>',
  }, 'codedna.print/6');

  expect(html).toContain('Local assessment');
  expect(html).not.toContain('Revision 1 / unknown');
  expect(sampleV6.evidenceClass).toBe('UNKNOWN');

  expect(print.render({ ...sampleV6, evidenceClass: 'SYNTHETIC_TEST' }, envelope, {
    esc: (v) => String(v ?? ''), table: () => '', section: (_t, b) => b, p: (v) => v,
  }, 'codedna.print/6')).toContain('Authorized synthetic test');
});

test('maps UNKNOWN evidenceClass in v3 PDF HTML helper cleanly', () => {
  const archived = require(path.resolve(__dirname, '../../../docs/phases/v3.0/phase-06/phase6_data/sample_outputs/mern-report.json'));
  const html = pdf.html({ ...archived, evidenceClass: 'UNKNOWN' }, envelope);
  expect(html).toContain('Local assessment');
  expect(html).not.toContain('· UNKNOWN</p>');
});

test('confirms zero corrupted literal ? loading or separator strings remain in active React source', () => {
  const targets = [
    'client/src/pages/Upload/ProjectIntelligencePage.jsx',
    'client/src/pages/Upload/ProjectRoster.jsx',
    'client/src/pages/Upload/ParticipantVivaPanel.jsx',
    'client/src/pages/Upload/ProjectAssessmentPanel.jsx',
    'client/src/components/Workspace.jsx',
  ];
  for (const rel of targets) {
    const content = fs.readFileSync(path.resolve(__dirname, '../../..', rel), 'utf8');
    expect(content).not.toMatch(/Loading [a-z ’']+\?|participant\?s|parsed \?|stack\+' \? '/i);
  }
});
