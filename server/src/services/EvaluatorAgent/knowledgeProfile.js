const { AGENT_ID, AGENT_NAME, AGENT_VERSION } = require('./identity');
const { hash } = require('../AssessmentRubric/evidence');
const { VERSION: RUBRIC_VERSION } = require('../AssessmentRubric/policy');
const {
  CONTEXT_VERSION: UND_CTX,
  PROMPT_VERSION: UND_PROMPT,
  CONTEXT_VERSION_ENRICHED: UND_CTX_ENRICHED,
  PROMPT_VERSION_ENRICHED: UND_PROMPT_ENRICHED
} = require('../Reasoning/projectUnderstanding');
const { redactModelInput } = require('../../utils/modelPrivacy');
const { inferVerifiedAuth, extractDomainFacts } = require('./domainFacts');

const KNOWLEDGE_SCHEMA = 'codedna.project-knowledge/1';

const clean = (value, max = 320) => redactModelInput(String(value ?? ''))
  .replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, ' ')
  .replace(/\s+/g, ' ')
  .trim()
  .slice(0, max);

function expectedUnderstandingVersions(processing = null) {
  const enriched = processing?.evidenceProfile === 'enriched';
  return {
    contextVersion: enriched ? UND_CTX_ENRICHED : UND_CTX,
    promptVersion: enriched ? UND_PROMPT_ENRICHED : UND_PROMPT
  };
}

function bindingKeyFor(job, understandingArtifact = null) {
  const proc = understandingArtifact?.processing || null;
  const { contextVersion, promptVersion } = expectedUnderstandingVersions(proc);
  const actualCtx = proc?.contextVersion || contextVersion;
  const actualPrompt = proc?.promptVersion || promptVersion;
  return hash([
    job?.result?.snapshotId || '',
    job?.result?.sourceIdentity?.archiveHash || job?.source?.requestHash || '',
    RUBRIC_VERSION,
    job?.result?.analyzerVersion || '',
    actualCtx,
    actualPrompt,
    AGENT_VERSION
  ]);
}

function buildProjectKnowledge(job, understandingArtifact = null) {
  const result = job?.result;
  if (!result?.snapshotId) return null;
  const quality = job?.quality?.snapshotId === result.snapshotId ? job.quality : null;
  const entities = (result.entities || []).filter((e) => e.snapshotId === result.snapshotId);
  const entityMap = new Map(entities.map((e) => [e.id, e]));
  const flows = (result.featureFlows || []).filter((f) => /^flow_[a-f0-9]{24}$/.test(f.id));
  const resolvedFlows = flows.filter((f) => f.status === 'RESOLVED');
  const unresolvedFlows = flows.filter((f) => f.status !== 'RESOLVED');

  const uniqueSymbols = (kind, limit = 14) => [...new Set(
    entities.filter((e) => e.kind === kind).map((e) => clean(e.symbol, 48)).filter((s) => s && s !== 'module.exports')
  )].slice(0, limit);

  const models = entities
    .filter((e) => ['mongoose_model', 'mongo_collection'].includes(e.kind))
    .slice(0, 12)
    .map((e) => ({
      id: e.id,
      name: clean(e.symbol, 48),
      kind: e.kind,
      fields: Array.isArray(e.facts?.fields)
        ? e.facts.fields.slice(0, 8).map((f) => clean(f?.name, 32)).filter(Boolean)
        : []
    }));

  const packages = [...new Set(
    (result.topology?.packages || []).flatMap((p) => [
      ...(p.frameworks || []),
      ...(p.express ? ['express'] : []),
      ...(p.dependencies || [])
    ]).map((d) => clean(d, 40)).filter((d) => d && !d.startsWith('file:'))
  )].slice(0, 24);

  const flowSummaries = resolvedFlows.slice(0, 12).map((f) => {
    const linked = (f.evidenceIds || []).map((id) => entityMap.get(id)).filter(Boolean);
    const ui = entityMap.get(f.frontend);
    const handler = linked.find((e) => e.kind === 'route_handler');
    const middlewares = [...new Set(linked.filter((e) => e.kind === 'express_middleware').map((e) => clean(e.symbol, 36)).filter(Boolean))].slice(0, 4);
    const services = [...new Set(linked.filter((e) => e.kind === 'backend_service').map((e) => clean(e.symbol, 40)).filter(Boolean))].slice(0, 4);
    const dbOps = [...new Set((f.databaseOperations || []).map((id) => clean(entityMap.get(id)?.symbol, 32)).filter(Boolean))].slice(0, 4);
    const modelNames = [...new Set(linked.filter((e) => ['mongoose_model', 'mongo_collection'].includes(e.kind)).map((e) => clean(e.symbol, 36)).filter(Boolean))].slice(0, 3);
    return {
      id: f.id,
      route: clean(f.name, 80),
      frontend: ui ? clean(ui.symbol, 40) : null,
      handler: handler ? clean(handler.symbol, 40) : null,
      middlewares,
      services,
      dbOps,
      models: modelNames
    };
  });

  const ruleResults = quality?.ruleResults || [];
  const findings = quality?.findings || [];
  const observedControls = [...new Set(findings.filter((f) => f.outcome === 'OBSERVED_CONTROL').map((f) => f.ruleId))].slice(0, 12);
  const authEvidence = inferVerifiedAuth(entities, observedControls);
  const domainFacts = extractDomainFacts(job?.sourceEvidence, result.snapshotId);
  const detectedIssues = findings
    .filter((f) => ['ISSUE_DETECTED', 'POTENTIAL_ISSUE'].includes(f.outcome))
    .slice(0, 12)
    .map((f) => ({ id: f.findingId, ruleId: f.ruleId, severity: f.severity, outcome: f.outcome, observed: clean(f.description, 160) }));
  const partialRules = ruleResults
    .filter((r) => ['PARTIAL_EVIDENCE', 'INSUFFICIENT_EVIDENCE', 'UNKNOWN'].includes(r.outcome))
    .map((r) => r.ruleId);

  const ai = understandingArtifact?.status === 'READY' &&
    understandingArtifact?.content?.schema === 'codedna.project-understanding/1' &&
    understandingArtifact?.content?.result
    ? understandingArtifact.content.result
    : null;
  const proc = understandingArtifact?.processing || null;
  const { contextVersion, promptVersion } = expectedUnderstandingVersions(proc);
  const bindingKey = bindingKeyFor(job, ai ? understandingArtifact : null);

  return {
    schema: KNOWLEDGE_SCHEMA,
    agent: { id: AGENT_ID, name: AGENT_NAME, version: AGENT_VERSION },
    bindingKey,
    snapshotId: result.snapshotId,
    sourceDigest: result.sourceIdentity?.archiveHash || job?.source?.requestHash || null,
    rubricVersion: RUBRIC_VERSION,
    analyzerVersion: result.analyzerVersion || null,
    understandingContextVersion: proc?.contextVersion || contextVersion,
    understandingPromptVersion: proc?.promptVersion || promptVersion,
    builtAt: new Date().toISOString(),
    knowledgeState: ai ? 'AI_ENRICHED' : 'STATIC_ONLY',
    observedFacts: {
      stack: result.compatibility?.stack || null,
      frontendFramework: result.compatibility?.stack === 'MEAN' ? 'Angular' : 'React',
      coverage: {
        parsed: quality?.coverage?.parsedFiles ?? result.coverage?.parsedFiles ?? 0,
        eligible: quality?.coverage?.parseEligible ?? result.coverage?.parseEligible ?? 0,
        resolvedFlows: resolvedFlows.length,
        unresolvedFlows: unresolvedFlows.length
      },
      packages,
      components: uniqueSymbols('ui_component', 12),
      middlewares: uniqueSymbols('express_middleware', 10),
      services: uniqueSymbols('backend_service', 10),
      endpointCount: entities.filter((e) => e.kind === 'express_endpoint').length,
      models,
      resolvedWorkflows: flowSummaries,
      observedControls,
      authEvidence,
      domainFacts,
      detectedIssues
    },
    verifiedInterpretations: ai ? {
      origin: understandingArtifact.content.origin || null,
      provider: proc?.actualProvider || proc?.provider || null,
      model: proc?.returnedModel || proc?.requestedModel || null,
      projectPurpose: clean(ai.projectPurpose, 750),
      detailedSummary: ai.detailedSummary ? clean(ai.detailedSummary, 700) : null,
      targetUsers: (ai.targetUsers || []).slice(0, 5).map((u) => clean(u.role, 120)).filter(Boolean),
      architectureNarrative: clean(ai.architectureNarrative, 620),
      detailedArchitecture: ai.detailedArchitecture ? clean(ai.detailedArchitecture, 1200) : null,
      technologyRoles: (ai.technologyRoles || []).slice(0, 6).map((t) => ({ name: clean(t.name, 40), role: clean(t.role, 260) })),
      featureHighlights: (ai.featureHighlights || []).slice(0, 8).map((f) => ({
        flowId: f.flowId, plainTitle: clean(f.plainTitle, 100), explanation: clean(f.explanation, 320)
      })),
      keyStrengths: (ai.keyStrengths || []).slice(0, 5).map((s) => ({ title: clean(s.title, 100), explanation: clean(s.explanation, 240) })),
      nextActions: (ai.nextActions || []).slice(0, 4).map((a) => clean(a.text, 240))
    } : null,
    uncertainInferences: {
      unverifiedClaims: ai?.unverifiedClaims?.slice(0, 4).map((u) => clean(u, 200)) || [
        'Static source analysis does not establish runtime execution, database state, or test pass status.'
      ],
      potentialIssueRules: [...new Set(findings.filter((f) => f.outcome === 'POTENTIAL_ISSUE').map((f) => f.ruleId))]
    },
    missingEvidence: {
      unresolvedWorkflows: unresolvedFlows.slice(0, 8).map((f) => ({
        id: f.id,
        route: clean(f.name, 80),
        status: f.status,
        limitations: (f.limitations || []).slice(0, 2).map((l) => clean(l, 140))
      })),
      partialOrUnknownRules: partialRules,
      excerptsAvailable: Boolean(job?.sourceEvidence?.items?.length),
      runtimeUnverified: true
    }
  };
}

function isProjectKnowledgeFresh(knowledge, job, understandingArtifact = null) {
  if (!knowledge || knowledge.schema !== KNOWLEDGE_SCHEMA) return false;
  if (knowledge.agent?.version !== AGENT_VERSION) return false;
  if (knowledge.snapshotId !== job?.result?.snapshotId) return false;
  if (knowledge.rubricVersion !== RUBRIC_VERSION) return false;
  const expectedState = understandingArtifact?.status === 'READY' &&
    understandingArtifact?.content?.schema === 'codedna.project-understanding/1'
    ? 'AI_ENRICHED'
    : 'STATIC_ONLY';
  if (knowledge.knowledgeState !== expectedState) return false;
  const expectedKey = bindingKeyFor(job, expectedState === 'AI_ENRICHED' ? understandingArtifact : null);
  return knowledge.bindingKey === expectedKey;
}

function summarizeForPrompt(knowledge, { maxChars = 2400 } = {}) {
  if (!knowledge) return null;
  const payload = {
    agent: knowledge.agent?.name || AGENT_NAME,
    state: knowledge.knowledgeState,
    stack: knowledge.observedFacts?.stack,
    frontend: knowledge.observedFacts?.frontendFramework,
    purpose: knowledge.verifiedInterpretations?.projectPurpose || null,
    targetUsers: knowledge.verifiedInterpretations?.targetUsers || [],
    architecture: knowledge.verifiedInterpretations?.architectureNarrative || null,
    models: (knowledge.observedFacts?.models || []).slice(0, 8).map((m) => ({ name: m.name, fields: m.fields.slice(0, 6) })),
    middlewares: (knowledge.observedFacts?.middlewares || []).slice(0, 6),
    services: (knowledge.observedFacts?.services || []).slice(0, 6),
    controls: knowledge.observedFacts?.observedControls || [],
    authEvidence: knowledge.observedFacts?.authEvidence || null,
    domainFacts: (knowledge.observedFacts?.domainFacts || []).slice(0, 3).map((d) => ({ kind: d.kind, field: d.field, summary: clean(d.summary, 220) })),
    issues: (knowledge.observedFacts?.detectedIssues || []).slice(0, 5).map((i) => ({ ruleId: i.ruleId, severity: i.severity, observed: clean(i.observed, 110) })),
    strengths: (knowledge.verifiedInterpretations?.keyStrengths || []).slice(0, 3).map((s) => s.title),
    unresolvedCount: knowledge.missingEvidence?.unresolvedWorkflows?.length || 0
  };
  while (JSON.stringify(payload).length > maxChars && payload.issues.length > 1) payload.issues.pop();
  while (JSON.stringify(payload).length > maxChars && payload.models.length > 2) payload.models.pop();
  if (JSON.stringify(payload).length > maxChars && payload.architecture) payload.architecture = clean(payload.architecture, 260);
  if (JSON.stringify(payload).length > maxChars && payload.purpose) payload.purpose = clean(payload.purpose, 240);
  return payload;
}

function publicKnowledgeSummary(knowledge, job = null, understandingArtifact = null) {
  if (!knowledge) return null;
  return {
    schema: knowledge.schema,
    agent: knowledge.agent,
    knowledgeState: knowledge.knowledgeState,
    fresh: job ? isProjectKnowledgeFresh(knowledge, job, understandingArtifact) : true,
    bindingKey: knowledge.bindingKey ? knowledge.bindingKey.slice(0, 16) : null,
    snapshotId: knowledge.snapshotId,
    builtAt: knowledge.builtAt,
    observedSummary: {
      stack: knowledge.observedFacts?.stack || null,
      frontendFramework: knowledge.observedFacts?.frontendFramework || null,
      models: (knowledge.observedFacts?.models || []).map((m) => m.name),
      middlewares: knowledge.observedFacts?.middlewares || [],
      resolvedWorkflows: knowledge.observedFacts?.coverage?.resolvedFlows ?? 0,
      unresolvedWorkflows: knowledge.observedFacts?.coverage?.unresolvedFlows ?? 0,
      observedControls: knowledge.observedFacts?.observedControls || [],
      issueCount: knowledge.observedFacts?.detectedIssues?.length || 0
    },
    hasAiInterpretations: Boolean(knowledge.verifiedInterpretations),
    uncertainCount: knowledge.uncertainInferences?.unverifiedClaims?.length || 0,
    missingRulesCount: knowledge.missingEvidence?.partialOrUnknownRules?.length || 0
  };
}

async function resolveProjectKnowledge(AssessmentModel, job, row = null, understandingArtifact = null) {
  const effectiveUnd = understandingArtifact || row?.artifacts?.get?.('understanding') || row?.artifacts?.understanding || null;
  const cached = row?.projectKnowledge || null;
  if (cached && isProjectKnowledgeFresh(cached, job, effectiveUnd)) return cached;
  const built = buildProjectKnowledge(job, effectiveUnd);
  if (!built) return null;
  if (row?._id && AssessmentModel?.updateOne) {
    await AssessmentModel.updateOne(
      { _id: row._id, owner: job.owner, snapshotId: job.result.snapshotId },
      { $set: { projectKnowledge: built } }
    );
  }
  return built;
}

module.exports = {
  KNOWLEDGE_SCHEMA,
  bindingKeyFor,
  buildProjectKnowledge,
  isProjectKnowledgeFresh,
  summarizeForPrompt,
  publicKnowledgeSummary,
  resolveProjectKnowledge
};
