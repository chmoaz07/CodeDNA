const puppeteer = require('puppeteer');
const { buildProjectDna, buildDeveloperDna } = require('../Diagnostic/profile');
const { explain } = require('../Reasoning/explanation');
const { requireViva } = require('../VivaV3/policy');

const DIAGNOSTIC_REPORT_SCHEMA = 'codedna.diagnostic-report/1';
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const p = (v) => '<p>' + esc(v) + '</p>';

const ORIGIN_LABELS = Object.freeze({
  GEMINI_VALIDATED: 'AI-assisted (Gemini validated)',
  GROQ_VALIDATED: 'AI-assisted (Groq validated)',
  LOCAL_MODEL_VALIDATED: 'AI-assisted (Local model)',
  ANTIGRAVITY_HELIUM_VALIDATED: 'Historical AI-assisted (Helium)',
  ANTIGRAVITY_CLI_VALIDATED: 'Historical AI-assisted (CLI)',
  AI_VALIDATED_UNSPECIFIED: 'AI-assisted (validated)',
  DETERMINISTIC_SOURCE: 'Static source summary',
  GEMINI: 'AI-assisted (Gemini)',
  GROQ: 'AI-assisted (Groq)',
  LOCAL_MODEL: 'Local model',
  GEMINI_GENERATED: 'AI-generated (Gemini)',
  GROQ_GENERATED: 'AI-generated (Groq)',
  LOCAL_MODEL_GENERATED: 'Local model generated',
  LOCAL_EVIDENCE: 'Deterministic source-linked plan',
  SYNTHETIC_FIXTURE: 'Synthetic fixture',
  SYNTHETIC_GENERATED: 'Synthetic demonstration',
  SYNTHETIC_TRANSPORT: 'Synthetic evaluation'
});
const humanOrigin = (code) => ORIGIN_LABELS[code] || String(code || 'Static source').toLowerCase().replaceAll('_', ' ');
const humanDiff = (d) => ({ FOUNDATIONAL: 'Foundational', APPLIED: 'Applied', ANALYTICAL: 'Analytical' }[d] || String(d || '').toLowerCase());
const humanDisp = (d) => ({ COMMITTED: 'Submitted', SKIPPED: 'Skipped', UNANSWERED: 'Unanswered' }[d] || String(d || '').toLowerCase());

const NON_CERT_LIMITATIONS = Object.freeze([
  'This diagnostic report assists evaluator review. It does not assign official university marks or grades.',
  'Static inspection covers supported patterns in the submitted source and does not establish runtime correctness or test execution status.',
  'CodeDNA does not prove source-code authorship, detect AI-generated code, detect plagiarism, or certify complete software security.',
  'Missing or unresolved static evidence is reported as insufficient evidence rather than a negative quality defect.'
]);

function buildProjectDiagnosticReport(job, { understanding = null, understandingProcessing = null, understandingProvenance = null, projectArtifact = null, projectProcessing = null, projectProvenance = null, automation = null } = {}) {
  const dna = buildProjectDna(job, understanding);
  const exp = explain(job, projectArtifact, {
    understanding, understandingProcessing, understandingProvenance,
    projectProcessing, projectProvenance, automation: automation || job.automation || null
  });
  const features = (exp.project?.features || []).slice(0, 8).map((f) => ({
    id: f.id,
    title: f.displayTitle || f.title,
    explanation: f.explanation || '',
    status: f.status
  }));
  const partialReasons = [];
  if (dna.qualityAnalysisStatus !== 'READY') partialReasons.push('Quality analysis coverage is partial.');
  if (!understanding) partialReasons.push('Project narrative uses deterministic static source evidence (no validated AI explanation attached for this snapshot).');
  if (dna.coverage.partialWorkflows > 0 || dna.coverage.unresolvedWorkflows > 0) {
    partialReasons.push(`${dna.coverage.partialWorkflows + dna.coverage.unresolvedWorkflows} workflow(s) were partially linked or unresolved statically.`);
  }
  return {
    schema: DIAGNOSTIC_REPORT_SCHEMA,
    reportKind: 'PROJECT_ONLY',
    generatedAt: new Date().toISOString(),
    partial: partialReasons.length > 0,
    partialReasons,
    project: {
      id: String(job._id),
      title: job.title || 'Submitted project',
      stack: dna.stack,
      snapshotId: dna.snapshotId,
      intakeType: job.result?.sourceIdentity?.type || null,
      summary: exp.project?.summary || '',
      detailedSummary: exp.project?.detailedSummary || null,
      architectureNarrative: exp.project?.architecture || '',
      technology: (exp.project?.technology || []).map((t) => ({ name: t.name, role: t.role })),
      features,
      explanationOrigin: exp.origin || 'DETERMINISTIC_SOURCE',
      explanationOriginLabel: humanOrigin(exp.origin || 'DETERMINISTIC_SOURCE')
    },
    projectDna: dna,
    developerDna: null,
    limitations: [...NON_CERT_LIMITATIONS]
  };
}

function buildIndividualDiagnosticReport(row, job, understandingOpts = {}) {
  const base = buildProjectDiagnosticReport(job, understandingOpts);
  const devDna = buildDeveloperDna(row);
  const partialReasons = [...base.partialReasons];
  if (devDna.accounting.unanswered > 0) partialReasons.push(`${devDna.accounting.unanswered} question(s) remain unanswered.`);
  if (devDna.accounting.pendingReview > 0) partialReasons.push(`${devDna.accounting.pendingReview} response(s) await manual or offline review.`);
  if (devDna.accounting.skipped === devDna.accounting.total && devDna.accounting.total > 0) partialReasons.push('All examination questions were skipped.');
  return {
    ...base,
    reportKind: 'INDIVIDUAL',
    partial: Boolean(base.partial || devDna.partial),
    partialReasons,
    developerDna: devDna,
    limitations: [
      ...NON_CERT_LIMITATIONS,
      devDna.examinationConfig.scopeLabel + '. Different examination lengths do not carry identical evidence coverage.',
      devDna.nonAuthorshipNotice
    ]
  };
}

const css = `
body{font:9.4pt/1.4 "Segoe UI",Arial,sans-serif;color:#182238;margin:0;background:#fff}
header{background:#10152a;color:#f3f5ff;padding:5.5mm 6mm;border-radius:5px;margin-bottom:4mm}
small.kicker{letter-spacing:1.1px;color:#b8c8ff;font-weight:700;font-size:7.2pt;text-transform:uppercase;display:block}
h1{font:20pt/1.15 Georgia,serif;color:#ffffff;margin:1.5mm 0 1.2mm}
.cover-meta{color:#d3dcf6;font-size:8.6pt;margin:0}
h2{font:13.5pt Georgia,serif;color:#10152a;border-bottom:1.5px solid #3f46b8;padding-bottom:1.2mm;margin:5mm 0 2.5mm;break-after:avoid}
h3{font:10pt "Segoe UI",Arial,sans-serif;font-weight:700;color:#182238;margin:2.6mm 0 1mm;break-after:avoid}
p{margin:1.2mm 0;orphans:2;widows:2;overflow-wrap:anywhere}
.meta{color:#4b556b;font-size:8.3pt}
.notice{background:#f5f7fb;border-left:3.5px solid #3f46b8;padding:2.2mm 3.2mm;margin:2.5mm 0;font-size:8.5pt;color:#27324b;break-inside:avoid}
.kpi-strip{display:table;width:100%;border-collapse:separate;border-spacing:2.5mm 0;margin:2.5mm -2.5mm}
.kpi{display:table-cell;width:25%;border:1px solid #d5dce8;border-radius:4px;padding:2.2mm 2.8mm;background:#f8faff;vertical-align:top}
.kpi span{display:block;font-size:7.2pt;font-weight:700;text-transform:uppercase;color:#4e5c78;letter-spacing:.4px}
.kpi strong{display:block;font-size:12pt;color:#182238;margin-top:.5mm}
.bar-wrap{margin:1.8mm 0 2.5mm}
.bar-label{display:flex;justify-content:space-between;font-size:7.9pt;color:#46536e;margin-bottom:.7mm}
.card{border:1px solid #d8dfec;border-radius:4px;padding:2.4mm 3mm;margin:2mm 0;break-inside:avoid;background:#fff}
.card-head{display:flex;justify-content:space-between;align-items:baseline;gap:2mm}
.pill{display:inline-block;padding:0.35mm 2mm;border-radius:99px;font-size:7.2pt;font-weight:700;white-space:nowrap}
.pill-good{background:#e6f4ed;color:#16794e}
.pill-warn{background:#fdf3df;color:#946200}
.pill-bad{background:#fdecef;color:#b42335}
.pill-neutral{background:#edf0f6;color:#3d4963}
table{width:100%;border-collapse:collapse;margin:1.8mm 0;font-size:8.5pt;table-layout:fixed}
th,td{padding:1.4mm 2mm;text-align:left;vertical-align:top;border-bottom:1px solid #dde3ef;overflow-wrap:anywhere}
th{background:#f2f5fb;color:#182238;font-weight:700;white-space:nowrap}
th.col-tech,td.col-tech{width:23%;white-space:nowrap}
th.col-key,td.col-key{width:30%;white-space:nowrap}
tr{break-inside:avoid}
ul{margin:1mm 0 1.2mm;padding-left:4.5mm}
li{margin:0.5mm 0}
.quote{border-left:2.5px solid #8b9dff;padding:1mm 2.8mm;margin:1mm 0;color:#27324b;font-style:italic;background:#f7f9fe;font-size:8.5pt}
.ref{color:#52607d;font-size:7.6pt;font-family:Consolas,monospace}
.q-item{border:1px solid #dde3ef;border-radius:4px;padding:2mm 2.6mm;margin:1.6mm 0;break-inside:avoid}
.supp{background:#f8faff;border-left:2.5px solid #3f46b8;padding:1.2mm 2.4mm;margin-top:1.2mm;font-size:8.2pt}
`;

const pillClass = (state) => {
  if (['SUPPORTED_OBSERVATION', 'UNDERSTANDING_DEMONSTRATED'].includes(state)) return 'pill pill-good';
  if (['MISCONCEPTION_IDENTIFIED', 'MIXED_WITH_MISCONCEPTION'].includes(state)) return 'pill pill-bad';
  if (['POTENTIAL_CONCERN', 'PARTIAL_UNDERSTANDING', 'INSUFFICIENT_EVIDENCE'].includes(state)) return 'pill pill-warn';
  return 'pill pill-neutral';
};

function renderCoverageBars(cov) {
  const fileTotal = Math.max(1, cov.eligibleFiles || 0);
  const parsedW = Math.round(((cov.parsedFiles || 0) / fileTotal) * 100);
  const wfTotal = Math.max(1, (cov.resolvedWorkflows || 0) + (cov.partialWorkflows || 0) + (cov.unresolvedWorkflows || 0));
  const resW = Math.round(((cov.resolvedWorkflows || 0) / wfTotal) * 100);
  const partW = Math.round(((cov.partialWorkflows || 0) / wfTotal) * 100);
  const unrW = Math.max(0, 100 - resW - partW);
  return `
    <div class="bar-wrap">
      <div class="bar-label"><span><strong>Source files parsed</strong></span><span>${cov.parsedFiles} / ${cov.eligibleFiles} eligible</span></div>
      <svg width="100%" height="8" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true">
        <rect x="0" y="0" width="100" height="4" rx="1.5" fill="#e5eaf3"/>
        <rect x="0" y="0" width="${parsedW}" height="4" rx="1.5" fill="#3f46b8"/>
      </svg>
    </div>
    <div class="bar-wrap">
      <div class="bar-label"><span><strong>Static workflow linking</strong></span><span>${cov.resolvedWorkflows} linked · ${cov.partialWorkflows} partial · ${cov.unresolvedWorkflows} unresolved</span></div>
      <svg width="100%" height="8" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true">
        <rect x="0" y="0" width="100" height="4" rx="1.5" fill="#e5eaf3"/>
        ${cov.resolvedWorkflows ? `<rect x="0" y="0" width="${resW}" height="4" fill="#16794e"/>` : ''}
        ${cov.partialWorkflows ? `<rect x="${resW}" y="0" width="${partW}" height="4" fill="#c48a1a"/>` : ''}
        ${cov.unresolvedWorkflows ? `<rect x="${resW + partW}" y="0" width="${unrW}" height="4" fill="#9aa5ba"/>` : ''}
      </svg>
    </div>`;
}

function renderDevAccountingBar(acc) {
  if (!acc || !acc.total) return '';
  const segs = [
    ['Demonstrated', acc.demonstrated, '#16794e'],
    ['Partial', acc.partial, '#c48a1a'],
    ['Mixed / misconception', (acc.misconception || 0) + (acc.mixed || 0), '#b42335'],
    ['Not established', acc.notEstablished, '#7b879e'],
    ['Awaiting review', acc.pendingReview, '#3f46b8'],
    ['Skipped / unanswered', (acc.skipped || 0) + (acc.unanswered || 0), '#cbd5e1']
  ].filter(([, n]) => n > 0);
  let x = 0;
  const rects = segs.map(([, n, color]) => {
    const w = (n / acc.total) * 100;
    const r = `<rect x="${x.toFixed(2)}" y="0" width="${w.toFixed(2)}" height="4" fill="${color}"/>`;
    x += w;
    return r;
  }).join('');
  return `<div class="bar-wrap">
    <div class="bar-label"><span><strong>Question outcome distribution (${acc.total} total)</strong></span><span>${segs.map(([lbl, n]) => `${lbl}: ${n}`).join(' · ')}</span></div>
    <svg width="100%" height="9" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true">${rects}</svg>
  </div>`;
}

function renderDiagnosticHtml(report) {
  const proj = report.project;
  const dna = report.projectDna;
  const dev = report.developerDna;
  const cov = dna.coverage;
  const statusTag = report.partial ? ' · Partial evidence noted' : '';

  const techTable = proj.technology.length
    ? '<table><thead><tr><th class="col-tech">Technology</th><th>Observed role</th></tr></thead><tbody>' +
      proj.technology.map((t) => '<tr><td class="col-tech"><strong>' + esc(t.name) + '</strong></td><td>' + esc(t.role) + '</td></tr>').join('') +
      '</tbody></table>'
    : p('No technology role descriptions were recorded.');

  const featureHtml = proj.features.length
    ? '<ul>' + proj.features.map((f) => '<li><strong>' + esc(f.title) + ':</strong> ' + esc(f.explanation || f.status) + '</li>').join('') + '</ul>'
    : p('No main feature summaries available.');

  const areasHtml = dna.areas.map((a) => `
    <div class="card">
      <div class="card-head"><h3>${esc(a.label)}</h3><span class="${pillClass(a.evidenceState)}">${esc(a.evidenceStateLabel)}</span></div>
      ${p(a.observed)}
      ${a.strengths.length ? '<p><strong>Supported strengths:</strong> ' + esc(a.strengths.join(' · ')) + '</p>' : ''}
      ${a.concerns.length ? '<p><strong>Potential concerns:</strong> ' + esc(a.concerns.join(' · ')) + '</p>' : ''}
      ${a.improvements.length ? '<p><strong>Recommendations:</strong> ' + esc(a.improvements.join(' · ')) + '</p>' : ''}
      ${a.references.length ? '<p class="ref">Sources: ' + esc(a.references.slice(0, 4).map((r) => `${r.ruleId} @ ${r.location}`).join(' · ')) + '</p>' : ''}
      ${a.limitations.length ? '<p class="meta"><em>Limits:</em> ' + esc(a.limitations.slice(0, 3).join(' ')) + '</p>' : ''}
    </div>`).join('');

  const devSection = dev ? `
    <h2>Part B — Developer DNA (${esc(dev.participantLabel)})</h2>
    <div class="notice"><strong>Examination scope:</strong> ${esc(dev.examinationConfig.scopeLabel)} ·
      Foundational: ${dev.examinationConfig.actualDifficultyCounts.FOUNDATIONAL}, Applied: ${dev.examinationConfig.actualDifficultyCounts.APPLIED}, Analytical: ${dev.examinationConfig.actualDifficultyCounts.ANALYTICAL}.<br>
      ${esc(dev.coverageNote)}</div>
    ${renderDevAccountingBar(dev.accounting)}
    ${dev.holisticSummary ? `<div class="card"><div class="card-head"><h3>Holistic feedback</h3><span class="pill pill-neutral">${esc(humanOrigin(dev.holisticSummary.origin))}</span></div>${p(dev.holisticSummary.summary)}${dev.holisticSummary.architectureVsImplementation ? '<p><strong>Architecture vs implementation:</strong> ' + esc(dev.holisticSummary.architectureVsImplementation) + '</p>' : ''}${dev.holisticSummary.recommendations?.length ? '<p><strong>Learning focus:</strong> ' + esc(dev.holisticSummary.recommendations.join(' · ')) + '</p>' : ''}</div>` : ''}
    ${dev.domains.map((d) => `
      <div class="card">
        <div class="card-head"><h3>${esc(d.label)} (${d.questionCount} Q)</h3><span class="${pillClass(d.outcome)}">${esc(d.outcomeLabel)}</span></div>
        ${d.demonstrated.length ? '<p><strong>Demonstrated:</strong> ' + esc(d.demonstrated.join(' ')) + '</p>' : ''}
        ${d.partialKnowledge.length ? '<p><strong>Partial knowledge:</strong> ' + esc(d.partialKnowledge.join(' ')) + '</p>' : ''}
        ${d.misconceptions.length ? '<p><strong>Specific misconceptions:</strong> ' + esc(d.misconceptions.join(' ')) + '</p>' : ''}
        ${d.uncertainties.length ? '<p class="meta"><strong>Not established / pending:</strong> ' + esc(d.uncertainties.join(' ')) + '</p>' : ''}
        ${d.recommendations.length ? '<p><strong>Recommendations:</strong> ' + esc(d.recommendations.join(' · ')) + '</p>' : ''}
        ${d.supplementaryQuestions.length ? `<div class="supp"><strong>Teacher supplementary evidence (${d.supplementaryQuestions.length}):</strong><ul>${d.supplementaryQuestions.map((sq) => `<li><strong>${esc(sq.questionText)}</strong>${sq.responseText ? ` — ${esc(sq.responseText)}` : ''}${sq.note ? ` <em>(Note: ${esc(sq.note)})</em>` : ''}</li>`).join('')}</ul></div>` : ''}
      </div>`).join('')}
    <h3>Question-by-question evidence</h3>
    ${dev.questions.map((q) => `
      <div class="q-item">
        <div class="card-head"><p><strong>Q${q.sequence}. ${esc(q.questionText)}</strong></p><span class="${pillClass(q.outcome)}">${esc(q.outcomeLabel)}</span></div>
        <p class="meta">${esc(q.criterionId)} · ${esc(q.difficultyLabel || humanDiff(q.difficulty))} · ${esc(q.dispositionLabel || humanDisp(q.disposition))}${q.teacherAuthored ? ' · Teacher-authored' : ''}${q.localExtension ? ' · Local extension' : ''}${q.origin && q.disposition !== 'SKIPPED' ? ' · ' + esc(humanOrigin(q.origin)) : ''}</p>
        ${q.responseText ? '<div class="quote">' + esc(q.responseText) + '</div>' : `<p class="meta">${q.disposition === 'SKIPPED' ? 'Question was skipped by the participant.' : 'No written response recorded.'}</p>`}
        ${q.clarification?.text ? '<p class="meta"><strong>Clarification:</strong> ' + esc(q.clarification.text) + '</p>' : ''}
        ${q.assessmentExplanation ? p(q.assessmentExplanation) : ''}
      </div>`).join('')}
  ` : '';

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>${css}</style></head><body>
    <header>
      <small class="kicker">CodeDNA · Diagnostic ${dev ? 'Project + Developer DNA' : 'Project DNA'} Report${esc(statusTag)}</small>
      <h1>${esc(proj.title)}</h1>
      <p class="cover-meta">${esc([proj.stack || 'Stack pending full link', dev ? `Participant: ${dev.participantLabel}` : 'Project-only diagnostic report', `Narrative: ${proj.explanationOriginLabel || humanOrigin(proj.explanationOrigin)}`, `Generated ${report.generatedAt.slice(0, 10)}`].join(' · '))}</p>
    </header>
    <div class="notice"><strong>Evaluator-assisted diagnostic report — no automatic university marks.</strong>
      Understand projects. Assess competencies. Empower evaluators. Final academic judgment remains with the authorized university evaluator.</div>
    <div class="kpi-strip">
      <div class="kpi"><span>Files parsed</span><strong>${cov.parsedFiles} / ${cov.eligibleFiles}</strong></div>
      <div class="kpi"><span>Workflows linked</span><strong>${cov.resolvedWorkflows} / ${cov.resolvedWorkflows + cov.partialWorkflows + cov.unresolvedWorkflows}</strong></div>
      <div class="kpi"><span>Functions measured</span><strong>${cov.functionsMeasured}</strong></div>
      <div class="kpi"><span>${dev ? 'Viva questions' : 'Quality areas'}</span><strong>${dev ? dev.examinationConfig.questionCount : dna.areas.length}</strong></div>
    </div>
    <h2>Part A — Project DNA</h2>
    <h3>What this project does</h3>
    ${p(proj.summary || 'No plain-English summary available.')}
    <h3>Main features</h3>
    ${featureHtml}
    <h3>Technology stack &amp; coverage</h3>
    ${techTable}
    ${renderCoverageBars(cov)}
    ${proj.architectureNarrative ? p(proj.architectureNarrative) : ''}
    <h3>Engineering-quality findings (5 areas)</h3>
    ${areasHtml}
    ${devSection}
    <h2>Part C — Evidence, Provenance &amp; Limitations</h2>
    ${report.partialReasons?.length ? '<div class="notice"><strong>Partial evidence notes:</strong> ' + esc(report.partialReasons.join(' ')) + '</div>' : ''}
    <ul>${report.limitations.map((l) => '<li>' + esc(l) + '</li>').join('')}</ul>
    <table><thead><tr><th class="col-key">Record field</th><th>Value</th></tr></thead><tbody>
      <tr><td class="col-key">Report schema</td><td>${esc(report.schema)}</td></tr>
      <tr><td class="col-key">Report type</td><td>${dev ? 'Individual (Project + Developer DNA)' : 'Project-only (Project DNA)'}</td></tr>
      <tr><td class="col-key">Source snapshot</td><td class="ref">${esc(proj.snapshotId || 'unavailable')}</td></tr>
      <tr><td class="col-key">Explanation provenance</td><td>${esc(proj.explanationOriginLabel || humanOrigin(proj.explanationOrigin))}</td></tr>
      ${dev ? `<tr><td class="col-key">Viva plan origin</td><td>${esc(humanOrigin(dev.examinationConfig.planOrigin || 'unavailable'))}</td></tr>` : ''}
    </tbody></table>
  </body></html>`;
}

let activePdf = 0;
async function renderDiagnosticPdf(report) {
  requireViva(activePdf < 2, 429, 'EXPORT_BUSY', 'Two reports are rendering. Try again shortly.');
  activePdf++;
  let browser;
  try {
    browser = await puppeteer.launch({ headless: true, timeout: 15000, protocolTimeout: 20000 });
    const page = await browser.newPage();
    await page.setJavaScriptEnabled(false);
    await page.setRequestInterception(true);
    page.on('request', (req) => req.abort().catch(() => {}));
    await page.setContent(renderDiagnosticHtml(report), { waitUntil: 'domcontentloaded', timeout: 8000 });
    const bytes = Buffer.from(await page.pdf({
      format: 'A4', printBackground: true, timeout: 20000, displayHeaderFooter: true,
      headerTemplate: '<div></div>',
      footerTemplate: '<div style="font:8px Arial;color:#4a5572;width:100%;text-align:center">CodeDNA Diagnostic Report · Evaluator-Assisted · Page <span class="pageNumber"></span> of <span class="totalPages"></span></div>',
      margin: { top: '13mm', right: '13mm', bottom: '15mm', left: '13mm' }
    }));
    requireViva(bytes.length <= 3 * 1024 * 1024, 422, 'PDF_LIMIT', 'The diagnostic PDF exceeds the export limit.');
    return bytes;
  } finally {
    try { if (browser) await browser.close(); } finally { activePdf--; }
  }
}

module.exports = {
  DIAGNOSTIC_REPORT_SCHEMA,
  buildProjectDiagnosticReport,
  buildIndividualDiagnosticReport,
  renderDiagnosticHtml,
  renderDiagnosticPdf
};
