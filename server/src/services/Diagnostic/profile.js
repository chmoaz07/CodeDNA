const { RULES } = require('../ProjectQuality/registry');

const PROJECT_DNA_SCHEMA = 'codedna.project-dna/1';
const DEVELOPER_DNA_SCHEMA = 'codedna.developer-dna/1';

const AREA_META = Object.freeze([
  {
    id: 'architecture',
    label: 'Architecture and integration',
    examined: 'Imports, layer boundaries, and static links connecting frontend requests, API handlers, and database operations.'
  },
  {
    id: 'maintainability',
    label: 'Code maintainability',
    examined: 'Function control-flow complexity, nesting depth, and exact structural duplication across eligible application functions.'
  },
  {
    id: 'reliability',
    label: 'Reliability',
    examined: 'Async error forwarding, database/network error handling, empty catch blocks, and recognized server-side input checks.'
  },
  {
    id: 'security',
    label: 'Security',
    examined: 'Embedded secret patterns, authentication/authorization controls, direct request-to-database inputs, and sensitive APIs.'
  },
  {
    id: 'verification',
    label: 'Testing and readiness',
    examined: 'Static test files, assertions, imports from project source, documented setup commands, and configuration scripts.'
  }
]);

const DOMAIN_META = Object.freeze([
  { id: 'DU-01', label: 'Project understanding' },
  { id: 'DU-02', label: 'Architecture and technologies' },
  { id: 'DU-03', label: 'Functional workflow understanding' },
  { id: 'DU-04', label: 'Implementation understanding' },
  { id: 'DU-05', label: 'Problem-solving and modification' }
]);

const DIFFICULTY_LABELS = Object.freeze({
  FOUNDATIONAL: 'Foundational',
  APPLIED: 'Applied',
  ANALYTICAL: 'Analytical'
});

const DISPOSITION_LABELS = Object.freeze({
  COMMITTED: 'Submitted',
  SKIPPED: 'Skipped',
  UNANSWERED: 'Unanswered',
  PENDING: 'Pending'
});

const EVIDENCE_STATE_LABELS = Object.freeze({
  SUPPORTED_OBSERVATION: 'Supported observation',
  POTENTIAL_CONCERN: 'Potential concern',
  INSUFFICIENT_EVIDENCE: 'Insufficient evidence',
  NOT_APPLICABLE: 'Not applicable',
  NOT_ASSESSED: 'Not assessed'
});

const OUTCOME_LABELS = Object.freeze({
  UNDERSTANDING_DEMONSTRATED: 'Understanding demonstrated',
  PARTIAL_UNDERSTANDING: 'Partial understanding demonstrated',
  MISCONCEPTION_IDENTIFIED: 'Specific misconception identified',
  MIXED_WITH_MISCONCEPTION: 'Mixed understanding — misconception noted',
  NOT_ESTABLISHED: 'Understanding not established',
  NOT_AUTOMATICALLY_ASSESSED: 'Not automatically assessed'
});

const mapRuleState = (outcome) => {
  if (outcome === 'PASS' || outcome === 'OBSERVED_CONTROL') return 'SUPPORTED_OBSERVATION';
  if (outcome === 'ISSUE_DETECTED' || outcome === 'POTENTIAL_ISSUE') return 'POTENTIAL_CONCERN';
  if (outcome === 'PARTIAL_EVIDENCE') return 'INSUFFICIENT_EVIDENCE';
  if (outcome === 'NOT_APPLICABLE') return 'NOT_APPLICABLE';
  return 'NOT_ASSESSED';
};

const safeText = (value, max = 320) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

function describeArea(area, ruleResults, findings, intelligence, aiConcerns) {
  const rules = ruleResults.filter((r) => r.dimension === area.id);
  const areaFindings = findings.filter((f) => f.dimension === area.id);
  const states = rules.map((r) => mapRuleState(r.outcome));

  let evidenceState = 'NOT_ASSESSED';
  if (states.includes('POTENTIAL_CONCERN')) evidenceState = 'POTENTIAL_CONCERN';
  else if (states.includes('SUPPORTED_OBSERVATION') && !states.includes('INSUFFICIENT_EVIDENCE')) evidenceState = 'SUPPORTED_OBSERVATION';
  else if (states.includes('INSUFFICIENT_EVIDENCE') || states.includes('SUPPORTED_OBSERVATION')) evidenceState = 'INSUFFICIENT_EVIDENCE';
  else if (states.length > 0 && states.every((s) => s === 'NOT_APPLICABLE')) evidenceState = 'NOT_APPLICABLE';

  const strengths = [];
  const concerns = [];
  const improvements = [];
  const limitations = new Set();
  const references = [];
  const seenRefs = new Set();

  for (const f of areaFindings) {
    const loc = f.sourceReferences?.[0];
    const refLabel = loc?.path ? `${loc.path}:${loc.startLine}` : null;
    if (refLabel && !seenRefs.has(refLabel) && references.length < 8) {
      seenRefs.add(refLabel);
      references.push({ findingId: f.findingId, ruleId: f.ruleId, title: f.title, location: refLabel });
    }
    const aiNote = aiConcerns?.get(f.findingId);
    if (f.outcome === 'OBSERVED_CONTROL') {
      strengths.push(safeText(f.description, 220));
    } else if (f.outcome === 'ISSUE_DETECTED' || f.outcome === 'POTENTIAL_ISSUE') {
      concerns.push(safeText(aiNote?.whyItMatters || f.description, 240));
      if (aiNote?.recommendation || f.recommendation) {
        const rec = safeText(aiNote?.recommendation || f.recommendation, 220);
        if (!improvements.includes(rec)) improvements.push(rec);
      }
    }
  }

  for (const r of rules) {
    const def = RULES[r.ruleId];
    if (def?.limitations) limitations.add(def.limitations);
  }

  const coverage = intelligence?.coverage || {};
  const flows = coverage.flows || {};
  const resolvedFlows = flows.RESOLVED || 0;
  const partialFlows = (flows.PARTIALLY_RESOLVED || 0) + (flows.UNRESOLVED || 0);

  let observed = '';
  if (area.id === 'architecture') {
    if (resolvedFlows > 0 && partialFlows === 0) {
      observed = `${resolvedFlows} static workflow${resolvedFlows === 1 ? '' : 's'} connected UI, API, and database layers in source.`;
    } else if (resolvedFlows > 0) {
      observed = `${resolvedFlows} workflow${resolvedFlows === 1 ? '' : 's'} linked end-to-end; ${partialFlows} remained partially linked or unresolved (this can reflect static analyzer limits rather than a project defect).`;
    } else {
      observed = `No end-to-end workflows were fully linked automatically (${partialFlows} partial or unresolved). Incomplete static linking does not establish poor architecture.`;
      limitations.add('State management patterns such as Redux/Flux action creators, dynamic URL builders, or external API wrappers can leave static links incomplete.');
    }
  } else if (area.id === 'maintainability') {
    const mnt1 = rules.find((r) => r.ruleId === 'MNT-01');
    const mnt3 = rules.find((r) => r.ruleId === 'MNT-03');
    const fnCount = mnt1?.metrics?.find((m) => m.key === 'eligible_functions')?.value ?? 0;
    const dupExcluded = mnt3?.metrics?.find((m) => m.key === 'excluded_small_or_nested')?.value ?? 0;
    const dupChecked = Math.max(0, fnCount - dupExcluded);
    const highCount = mnt1?.metrics?.find((m) => m.key === 'above_complexity')?.value ?? 0;
    if (!fnCount) {
      observed = 'No eligible application functions were measured in this snapshot.';
    } else {
      observed = `Measured ${fnCount} application function${fnCount === 1 ? '' : 's'}${highCount ? ` (${highCount} above complexity threshold)` : ' (none above the configured complexity threshold)'}.`;
      if (dupChecked > 0 && dupChecked < 5) {
        observed += ` Structural duplication checked only ${dupChecked} eligible function${dupChecked === 1 ? '' : 's'}; do not generalize this result to the whole repository.`;
      } else if (dupChecked === 0) {
        observed += ' No functions met the minimum body size for structural duplication comparison.';
      }
    }
  } else if (area.id === 'reliability') {
    if (concerns.length) {
      observed = `Static inspection surfaced ${concerns.length} potential error-handling or validation concern${concerns.length === 1 ? '' : 's'} alongside ${strengths.length} observed handling control${strengths.length === 1 ? '' : 's'}.`;
    } else if (strengths.length) {
      observed = `Observed ${strengths.length} error-handling or validation control${strengths.length === 1 ? '' : 's'}. Unseen paths and runtime failures remain unverified.`;
    } else {
      observed = 'Insufficient static evidence to characterize runtime error handling across the project.';
    }
  } else if (area.id === 'security') {
    const hasAuth = strengths.some((s) => /authentication|credential/i.test(s));
    if (concerns.length) {
      observed = `Flagged ${concerns.length} security-related pattern${concerns.length === 1 ? '' : 's'} for review. Public routes without authentication are not automatically insecure.`;
    } else if (hasAuth) {
      observed = 'Recognized authentication/authorization controls in source, without verifying full route coverage or runtime enforcement.';
    } else {
      observed = 'Access policy and authentication requirements were not established from static source alone. Absence of detected patterns does not certify security.';
    }
    const securityNotice = 'Static inspection cannot certify security, secret reachability, or whether a route is intentionally public.';
    limitations.clear();
    limitations.add(securityNotice);
    for (const r of rules) if (RULES[r.ruleId]?.limitations) limitations.add(RULES[r.ruleId].limitations);
  } else if (area.id === 'verification') {
    const ver1 = rules.find((r) => r.ruleId === 'VER-01');
    const testsMetric = ver1?.metrics?.find((m) => m.key === 'test_cases')?.value ?? null;
    if (testsMetric > 0) {
      observed = `Detected ${testsMetric} static test case${testsMetric === 1 ? '' : 's'} in source. Tests were not executed, so passing status is unverified.`;
    } else if (strengths.length) {
      observed = 'Observed setup documentation or configuration evidence in source; automated test execution was not verified.';
    } else {
      observed = 'Limited static verification evidence (no executable test suite status established).';
    }
    limitations.add('Counts recognized test syntax only; repository tests are never executed.');
  }

  // Deduplicate semantically redundant test-execution notices
  const dedupedLimits = [];
  for (const text of limitations) {
    if (/never executes repository tests|tests and dependent code are not executed/i.test(text) &&
        dedupedLimits.some((prev) => /never executes repository tests|tests and dependent code are not executed/i.test(prev))) {
      continue;
    }
    dedupedLimits.push(text);
  }

  // Missing evidence never turns into a negative concern.
  const technicalRules = rules.map((r) => ({
    ruleId: r.ruleId,
    title: RULES[r.ruleId]?.name || r.ruleId,
    outcome: r.outcome,
    evidenceState: mapRuleState(r.outcome),
    evidenceStateLabel: EVIDENCE_STATE_LABELS[mapRuleState(r.outcome)],
    metrics: (r.metrics || []).filter((m) => m.value !== null).map((m) => ({
      title: m.title,
      value: m.value,
      denominator: m.denominator ?? null,
      unit: m.unit || ''
    })),
    limitation: RULES[r.ruleId]?.limitations || null
  }));

  return {
    id: area.id,
    label: area.label,
    evidenceState,
    evidenceStateLabel: EVIDENCE_STATE_LABELS[evidenceState],
    examined: area.examined,
    observed,
    strengths: [...new Set(strengths)].slice(0, 4),
    concerns: [...new Set(concerns)].slice(0, 4),
    improvements: [...new Set(improvements)].slice(0, 4),
    references,
    limitations: dedupedLimits.slice(0, 5),
    technicalRules
  };
}

function buildProjectDna(job, understandingArtifact = null) {
  const result = job?.result || {};
  const quality = job?.quality?.snapshotId === result.snapshotId ? job.quality : null;
  const ruleResults = quality?.ruleResults || [];
  const findings = quality?.findings || [];
  const aiConcerns = new Map(
    (understandingArtifact?.result?.reviewConcerns || []).map((c) => [c.findingId, c])
  );
  const cov = result.coverage || {};
  const flows = cov.flows || {};
  const areas = AREA_META.map((area) => describeArea(area, ruleResults, findings, result, aiConcerns));

  return {
    schema: PROJECT_DNA_SCHEMA,
    snapshotId: result.snapshotId || null,
    stack: result.compatibility?.stack || null,
    compatibilityStatus: result.compatibility?.status || 'UNKNOWN',
    qualityAnalysisStatus: quality?.analysisStatus || 'UNAVAILABLE',
    coverage: {
      parsedFiles: cov.parsed ?? 0,
      eligibleFiles: cov.parseEligible ?? 0,
      resolvedWorkflows: flows.RESOLVED ?? 0,
      partialWorkflows: flows.PARTIALLY_RESOLVED ?? 0,
      unresolvedWorkflows: flows.UNRESOLVED ?? 0,
      functionsMeasured: quality?.coverage?.functions ?? 0
    },
    areas,
    disclaimer: 'These descriptive findings come from inert static source inspection. They do not assign academic marks, certify security, prove authorship, or establish runtime correctness.'
  };
}

function classifyQuestionOutcome(coreAnswer, effectiveAnswer) {
  if (!coreAnswer) return 'NOT_ESTABLISHED';
  if (coreAnswer.disposition === 'SKIPPED') return 'NOT_ESTABLISHED';
  const assessment = effectiveAnswer?.assessment;
  if (!assessment || assessment.status === 'UNASSESSED') return 'NOT_AUTOMATICALLY_ASSESSED';
  const concepts = Array.isArray(assessment.concepts) ? assessment.concepts : [];
  if (!concepts.length) return 'NOT_ESTABLISHED';
  const statuses = new Set(concepts.map((c) => c.status));
  const hasContra = statuses.has('CONTRADICTED');
  const hasDemo = statuses.has('DEMONSTRATED');
  const hasPartial = statuses.has('PARTIALLY_DEMONSTRATED');
  const allDemo = concepts.every((c) => c.status === 'DEMONSTRATED');
  if (hasContra && (hasDemo || hasPartial)) return 'MIXED_WITH_MISCONCEPTION';
  if (hasContra) return 'MISCONCEPTION_IDENTIFIED';
  if (allDemo) return 'UNDERSTANDING_DEMONSTRATED';
  if (hasDemo || hasPartial) return 'PARTIAL_UNDERSTANDING';
  return 'NOT_ESTABLISHED';
}

function buildDeveloperDna(row) {
  const questions = Array.isArray(row?.plan?.questions) ? row.plan.questions : [];
  const answers = Array.isArray(row?.answers) ? row.answers : [];
  const qCount = questions.length;
  const evidenceLimited = Boolean(row?.privacy?.evidenceLimited || row?.plan?.mode === 'EVIDENCE_LIMITED');
  const shortScope = !evidenceLimited && qCount > 0 && qCount < 10;

  const difficultyCounts = { FOUNDATIONAL: 0, APPLIED: 0, ANALYTICAL: 0 };
  for (const q of questions) {
    if (Object.hasOwn(difficultyCounts, q.difficulty)) difficultyCounts[q.difficulty]++;
  }

  const questionOutcomes = questions.map((q, idx) => {
    const core = answers.find((a) => a.coreIndex === idx && a.kind === 'CORE');
    const follow = answers.find((a) => a.coreIndex === idx && a.kind === 'FOLLOWUP');
    const effective = follow?.disposition === 'COMMITTED' && follow?.assessment ? follow : core;
    const outcome = classifyQuestionOutcome(core, effective);
    const concepts = Array.isArray(effective?.assessment?.concepts) ? effective.assessment.concepts : [];
    return {
      questionId: q.questionId,
      sequence: q.sequence,
      criterionId: q.criterionId,
      difficulty: q.difficulty,
      difficultyLabel: DIFFICULTY_LABELS[q.difficulty] || safeText(q.difficulty, 24),
      questionText: q.questionText,
      teacherAuthored: Boolean(q.teacherAuthored),
      manualGradingOnly: Boolean(q.manualGradingOnly),
      localExtension: Boolean(q.localExtension),
      evidenceIds: q.evidenceIds || [],
      disposition: core?.disposition || 'UNANSWERED',
      dispositionLabel: DISPOSITION_LABELS[core?.disposition || 'UNANSWERED'] || 'Unanswered',
      responseText: core?.text || '',
      clarification: follow ? { disposition: follow.disposition, dispositionLabel: DISPOSITION_LABELS[follow.disposition] || 'Submitted', text: follow.text || '' } : null,
      origin: effective?.assessment?.origin || null,
      assessmentExplanation: core?.disposition === 'SKIPPED' ? 'Not attempted — the participant skipped this question.' : (effective?.assessment?.assessmentExplanation || null),
      outcome,
      outcomeLabel: core?.disposition === 'SKIPPED' ? 'Skipped (not attempted)' : OUTCOME_LABELS[outcome],
      pendingReason: core?.pendingReason || null,
      concepts: core?.disposition === 'SKIPPED' ? [] : concepts.map((c) => ({
        id: c.id,
        status: c.status,
        quote: c.quote || null,
        evidenceIds: c.evidenceIds || []
      }))
    };
  });

  // Strictly qualitative aggregation — never average labels into a hidden number and never let majority vote erase contradictions!
  const domains = DOMAIN_META.map((meta) => {
    const dQs = questionOutcomes.filter((q) => q.criterionId === meta.id);
    const demonstrated = [];
    const evidence = [];
    const partialKnowledge = [];
    const misconceptions = [];
    const uncertainties = [];
    const recommendations = [];

    for (const q of dQs) {
      if (q.disposition === 'SKIPPED') {
        uncertainties.push(`Q${q.sequence} was skipped (not attempted).`);
        continue;
      }
      if (q.disposition === 'UNANSWERED') {
        uncertainties.push(`Q${q.sequence} has not been answered yet.`);
        continue;
      }
      if (q.outcome === 'NOT_AUTOMATICALLY_ASSESSED') {
        uncertainties.push(`Q${q.sequence} was not automatically assessed (${safeText(q.pendingReason || 'manual or offline review', 80).toLowerCase().replaceAll('_', ' ')}).`);
      } else if (q.outcome === 'NOT_ESTABLISHED') {
        uncertainties.push(`Q${q.sequence} did not establish understanding clearly enough for an automated conclusion.`);
      }
      if (q.outcome === 'UNDERSTANDING_DEMONSTRATED') {
        demonstrated.push(`Q${q.sequence}: ${safeText(q.assessmentExplanation || 'Concept understanding demonstrated.', 200)}`);
      } else if (q.outcome === 'PARTIAL_UNDERSTANDING') {
        partialKnowledge.push(`Q${q.sequence}: ${safeText(q.assessmentExplanation || 'Partial explanation recorded.', 200)}`);
      } else if (q.outcome === 'MISCONCEPTION_IDENTIFIED' || q.outcome === 'MIXED_WITH_MISCONCEPTION') {
        misconceptions.push(`Q${q.sequence}: ${safeText(q.assessmentExplanation || 'Specific misconception noted.', 200)}`);
      }
      for (const c of q.concepts) {
        if (c.quote) evidence.push({ question: q.sequence, status: c.status, quote: safeText(c.quote, 180) });
        if (c.status === 'CONTRADICTED') {
          recommendations.push(`Revisit the concept behind Q${q.sequence} (${c.id.replaceAll('_', ' ')}) and verify how the implementation actually works.`);
        } else if (c.status === 'NOT_DEMONSTRATED' || c.status === 'PARTIALLY_DEMONSTRATED') {
          recommendations.push(`Practice explaining the remaining detail in Q${q.sequence} (${c.id.replaceAll('_', ' ')}).`);
        }
      }
    }

    const outcomesSet = new Set(dQs.map((q) => q.outcome));
    let domainOutcome = 'NOT_ESTABLISHED';
    if (!dQs.length) domainOutcome = 'NOT_ESTABLISHED';
    else if (outcomesSet.has('MIXED_WITH_MISCONCEPTION') || (outcomesSet.has('MISCONCEPTION_IDENTIFIED') && (demonstrated.length || partialKnowledge.length))) {
      domainOutcome = 'MIXED_WITH_MISCONCEPTION';
    } else if (outcomesSet.has('MISCONCEPTION_IDENTIFIED')) {
      domainOutcome = 'MISCONCEPTION_IDENTIFIED';
    } else if (dQs.every((q) => q.outcome === 'UNDERSTANDING_DEMONSTRATED')) {
      domainOutcome = 'UNDERSTANDING_DEMONSTRATED';
    } else if (dQs.every((q) => q.outcome === 'NOT_AUTOMATICALLY_ASSESSED')) {
      domainOutcome = 'NOT_AUTOMATICALLY_ASSESSED';
    } else if (outcomesSet.has('UNDERSTANDING_DEMONSTRATED') || outcomesSet.has('PARTIAL_UNDERSTANDING')) {
      domainOutcome = 'PARTIAL_UNDERSTANDING';
    }

    const supplementary = (row?.supplementaryQuestions || []).filter((sq) => sq.criterionId === meta.id);
    return {
      id: meta.id,
      label: meta.label,
      questionCount: dQs.length,
      outcome: domainOutcome,
      outcomeLabel: OUTCOME_LABELS[domainOutcome],
      demonstrated,
      evidence: evidence.slice(0, 4),
      partialKnowledge,
      misconceptions,
      uncertainties,
      recommendations: [...new Set(recommendations)].slice(0, 3),
      supplementaryCount: supplementary.length,
      supplementaryQuestions: supplementary.map((sq) => ({
        id: sq.id,
        questionText: sq.questionText,
        responseText: sq.responseText || '',
        note: sq.note || ''
      }))
    };
  });

  // Mutually exclusive question accounting — ALWAYS sums to qCount!
  const accounting = {
    total: qCount,
    demonstrated: 0,
    partial: 0,
    misconception: 0,
    mixed: 0,
    notEstablished: 0,
    pendingReview: 0,
    skipped: 0,
    unanswered: 0
  };
  for (const q of questionOutcomes) {
    if (q.disposition === 'UNANSWERED') accounting.unanswered++;
    else if (q.disposition === 'SKIPPED') accounting.skipped++;
    else if (q.outcome === 'NOT_AUTOMATICALLY_ASSESSED') accounting.pendingReview++;
    else if (q.outcome === 'UNDERSTANDING_DEMONSTRATED') accounting.demonstrated++;
    else if (q.outcome === 'PARTIAL_UNDERSTANDING') accounting.partial++;
    else if (q.outcome === 'MISCONCEPTION_IDENTIFIED') accounting.misconception++;
    else if (q.outcome === 'MIXED_WITH_MISCONCEPTION') accounting.mixed++;
    else accounting.notEstablished++;
  }
  const assessedCount = accounting.demonstrated + accounting.partial + accounting.misconception + accounting.mixed;
  const pendingCount = accounting.pendingReview;
  const partialReport = qCount === 0 || row?.evaluation?.status === 'QUEUED' || accounting.unanswered > 0 || pendingCount > 0 || accounting.skipped === qCount || !['SUBMITTED', 'APPROVED'].includes(row?.phase);
  const derivedEvalStatus = qCount === 0
    ? 'NO_QUESTIONS'
    : row?.evaluation?.status === 'QUEUED'
      ? 'QUEUED'
      : accounting.unanswered > 0
        ? 'INCOMPLETE'
        : accounting.skipped === qCount
          ? 'SKIPPED_ONLY'
          : pendingCount > 0
            ? (assessedCount > 0 ? 'PARTIAL_MANUAL_REVIEW' : 'MANUAL_OR_UNAVAILABLE')
            : (accounting.notEstablished > 0 && assessedCount === 0 ? 'INSUFFICIENT_RESPONSE' : 'COMPLETE');

  const scopeLabel = qCount === 0
    ? 'No examination questions configured yet'
    : evidenceLimited
      ? `Evidence-limited formative review (${qCount} question${qCount === 1 ? '' : 's'}; non-standardized)`
      : shortScope
        ? `Short-scope examination (${qCount} questions — narrower coverage than the recommended 10-question viva)`
        : qCount > 10
          ? `Extended examination (${qCount} questions across 5 competency areas)`
          : 'Standard undergraduate examination (10 questions across 5 competency areas)';

  const coverageParts = [];
  if (assessedCount) coverageParts.push(`${assessedCount} assessed`);
  if (accounting.notEstablished) coverageParts.push(`${accounting.notEstablished} not established`);
  if (accounting.skipped) coverageParts.push(`${accounting.skipped} skipped`);
  if (accounting.pendingReview) coverageParts.push(`${accounting.pendingReview} awaiting review`);
  if (accounting.unanswered) coverageParts.push(`${accounting.unanswered} unanswered`);
  const coverageNote = qCount === 0
    ? '0 questions configured in this examination record.'
    : `${qCount} of ${qCount} questions accounted for: ${coverageParts.join(', ')}.`;

  const holistic = row?.holisticReview?.summary ? {
    status: row.holisticReview.status || 'DETERMINISTIC_FALLBACK',
    summary: safeText(row.holisticReview.summary, 520),
    domainStrengths: (row.holisticReview.domainStrengths || []).slice(0, 5),
    knowledgeGaps: (row.holisticReview.knowledgeGaps || []).slice(0, 5),
    architectureVsImplementation: safeText(row.holisticReview.architectureVsImplementation, 360),
    flaggedInconsistencies: (row.holisticReview.flaggedInconsistencies || []).slice(0, 5),
    recommendations: (row.holisticReview.recommendations || []).slice(0, 5),
    origin: row.holisticReview.provenance?.origin || 'DETERMINISTIC_SOURCE'
  } : null;

  return {
    schema: DEVELOPER_DNA_SCHEMA,
    assessmentId: String(row._id),
    participantLabel: row.participantLabel,
    participantRegistration: row.participantRegistration || null,
    phase: row.phase,
    partial: partialReport,
    evaluationStatus: derivedEvalStatus,
    accounting,
    examinationConfig: {
      questionCount: qCount,
      difficultyProfile: row?.config?.difficultyProfile || 'balanced',
      actualDifficultyCounts: difficultyCounts,
      shortScope,
      evidenceLimited,
      scopeLabel,
      planOrigin: row?.plan?.origin || null,
      planOriginMode: row?.plan?.planOriginMode || row?.preparation?.planOriginMode || null
    },
    coverageNote,
    domains,
    questions: questionOutcomes,
    holisticSummary: holistic,
    nonAuthorshipNotice: 'Demonstrated understanding reflects viva explanations only and does not prove who wrote the submitted source code.'
  };
}

module.exports = {
  PROJECT_DNA_SCHEMA,
  DEVELOPER_DNA_SCHEMA,
  EVIDENCE_STATE_LABELS,
  OUTCOME_LABELS,
  mapRuleState,
  buildProjectDna,
  buildDeveloperDna
};
