const crypto = require('node:crypto');
const fs = require('node:fs');

function normalizePath(p) {
  return String(p || '').trim().replace(/:[A-Za-z0-9_]+/g, ':dynamic').replace(/\/+$/, '') || '/';
}

function normalizeRelPath(p) {
  return String(p || '').replace(/\\/g, '/').replace(/^\/+/, '');
}

function normalizeFlowName(name) {
  const parts = String(name || '').trim().split(/\s+/);
  if (parts.length < 2) return String(name || '').trim();
  return parts[0].toUpperCase() + ' ' + normalizePath(parts.slice(1).join(' '));
}

/**
 * Deterministic source-content hash independent of ZIP headers, entry order, or filesystem timestamps.
 */
function canonicalContentSha256(files) {
  const h = crypto.createHash('sha256');
  const entries = Object.entries(files || {})
    .map(([rawPath, content]) => [normalizeRelPath(rawPath), Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8')])
    .sort(([a], [b]) => a.localeCompare(b, 'en'));
  h.update(`codedna.canonical-content/1\nfiles:${entries.length}\n`);
  for (const [relPath, buf] of entries) {
    h.update(`path:${Buffer.byteLength(relPath, 'utf8')}:${relPath}\nbytes:${buf.length}:`);
    h.update(buf);
    h.update('\n');
  }
  return h.digest('hex');
}

function fileSha256(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function computePrecisionRecallF1({ tp = 0, fp = 0, fn = 0 } = {}) {
  const precision = tp + fp > 0 ? Number((tp / (tp + fp)).toFixed(4)) : null;
  const recall = tp + fn > 0 ? Number((tp / (tp + fn)).toFixed(4)) : null;
  let f1 = null;
  if (precision !== null && recall !== null) {
    f1 = precision + recall > 0 ? Number(((2 * precision * recall) / (precision + recall)).toFixed(4)) : 0;
  }
  return {
    tp,
    fp,
    fn,
    precision,
    recall,
    f1,
    f1Convention: 'null when precision or recall is undefined (zero denominator); 0 when both precision and recall are 0'
  };
}

function macroAverageMetrics(caseRows) {
  const avg = (key) => {
    const vals = caseRows.map((row) => row?.[key]).filter((v) => typeof v === 'number' && Number.isFinite(v));
    return {
      mean: vals.length ? Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(4)) : null,
      definedCases: vals.length,
      totalCases: caseRows.length
    };
  };
  return { precision: avg('precision'), recall: avg('recall'), f1: avg('f1') };
}

function entityMatchesMatcher(ent, matcher, ents) {
  if (!matcher) return true;
  if (!ent) return false;
  if (matcher.kind && ent.kind !== matcher.kind) return false;
  if (matcher.path && normalizeRelPath(ent.location?.path) !== normalizeRelPath(matcher.path)) return false;
  if (matcher.pathIncludes && !normalizeRelPath(ent.location?.path).includes(normalizeRelPath(matcher.pathIncludes))) return false;
  if (matcher.symbol && ent.symbol !== matcher.symbol) return false;
  if (matcher.method && String(ent.facts?.method || '').toUpperCase() !== String(matcher.method).toUpperCase()) return false;
  if (matcher.endpointPath) {
    const actualPath = normalizePath(ent.facts?.path || ent.facts?.suffix || '');
    if (actualPath !== normalizePath(matcher.endpointPath)) return false;
  }
  if (matcher.host && !JSON.stringify(ent.facts || {}).includes(matcher.host) && !String(ent.symbol || '').includes(matcher.host)) {
    return false;
  }
  if (matcher.connectedToSymbol && ents) {
    const raw = `${ent.symbol || ''} ${ent.facts?.model || ''} ${ent.facts?.collection || ''}`;
    if (!raw.includes(matcher.connectedToSymbol)) return false;
  }
  return true;
}

function matchIdentityRelation(edge, spec, ents) {
  const fromEnt = ents.get(edge.from);
  const toEnt = ents.get(edge.to);
  if (!fromEnt || !toEnt) return false;
  if (spec.relationType && edge.type !== spec.relationType) return false;
  if (spec.from && !entityMatchesMatcher(fromEnt, spec.from, ents)) return false;
  if (spec.to && !entityMatchesMatcher(toEnt, spec.to, ents)) return false;
  return true;
}

function isWrongTargetForExpectedFrom(edge, expectedSpec, ents) {
  if (edge.type !== 'matches_endpoint') return false;
  const fromEnt = ents.get(edge.from);
  const toEnt = ents.get(edge.to);
  if (!fromEnt || !toEnt || edge.type !== expectedSpec.relationType) return false;
  if (!entityMatchesMatcher(fromEnt, expectedSpec.from, ents)) return false;
  return !entityMatchesMatcher(toEnt, expectedSpec.to, ents);
}

function evaluateCaseWorkflows(result, spec, ents) {
  const observedFlows = (result.featureFlows || []).map((f) => {
    const linkedEntities = (f.evidenceIds || []).map((eid) => ents.get(eid)).filter(Boolean);
    const kinds = new Set(linkedEntities.map((e) => e.kind));
    const normName = normalizeFlowName(f.name);
    return { raw: f, normName, kinds, linkedEntities };
  });

  let tp = 0;
  let fp = 0;
  let fn = 0;
  let fabricationCount = 0;
  const missedWorkflows = [];
  const unexpectedWorkflows = [];

  for (const expectedWf of spec.workflows || []) {
    const expectedKey = `${expectedWf.method} ${normalizePath(expectedWf.path)}`;
    const matching = observedFlows.filter((o) => o.normName === expectedKey && o.raw.status === expectedWf.status);
    const fullMatch = matching.find((o) => {
      const kindsOk = (expectedWf.requiredKinds || []).every((k) => o.kinds.has(k));
      if (!kindsOk) return false;
      const critical = expectedWf.criticalEntities || [];
      return critical.every((crit) => o.linkedEntities.some((ent) => entityMatchesMatcher(ent, crit, ents)));
    });
    if (fullMatch) {
      tp++;
    } else {
      fn++;
      const partialKinds = matching[0]
        ? (expectedWf.requiredKinds || []).filter((k) => !matching[0].kinds.has(k))
        : (expectedWf.requiredKinds || []);
      const missingCritical = matching[0]
        ? (expectedWf.criticalEntities || []).filter((crit) => !matching[0].linkedEntities.some((ent) => entityMatchesMatcher(ent, crit, ents)))
        : (expectedWf.criticalEntities || []);
      missedWorkflows.push({
        expected: `${expectedKey} [${expectedWf.status}]`,
        observedStatuses: observedFlows.filter((o) => o.normName === expectedKey).map((o) => o.raw.status),
        missingKinds: partialKinds,
        missingCritical
      });
    }
  }

  const expectedKeys = new Set((spec.workflows || []).map((w) => `${w.method} ${normalizePath(w.path)}`));
  if (spec.forbidAnyResolvedWorkflow) {
    for (const o of observedFlows) {
      if (o.raw.status === 'RESOLVED') {
        fp++;
        fabricationCount++;
        unexpectedWorkflows.push(o.normName);
      }
    }
  }
  if (spec.forbidEndpointMatches) {
    const badMatches = (result.relationships || []).filter((r) => r.type === 'matches_endpoint');
    if (badMatches.length) {
      fp += badMatches.length;
      fabricationCount += badMatches.length;
      unexpectedWorkflows.push(`forbidden_matches_endpoint:${badMatches.length}`);
    }
  }
  for (const host of spec.forbiddenInternalMatches || []) {
    const leaked = (result.relationships || []).filter((r) => {
      if (r.type !== 'matches_endpoint') return false;
      const fromEnt = ents.get(r.from);
      return JSON.stringify(fromEnt?.facts || {}).includes(host) || (fromEnt?.symbol || '').includes(host);
    });
    if (leaked.length) {
      fp += leaked.length;
      fabricationCount += leaked.length;
      unexpectedWorkflows.push(`external_host_matched:${host}`);
    }
  }
  for (const o of observedFlows) {
    if (o.raw.status === 'RESOLVED' && !spec.forbidAnyResolvedWorkflow && !expectedKeys.has(o.normName)) {
      fp++;
      unexpectedWorkflows.push(`unexpected_resolved:${o.normName}`);
    }
  }

  return {
    metrics: computePrecisionRecallF1({ tp, fp, fn }),
    fabricationCount,
    missedWorkflows,
    unexpectedWorkflows
  };
}

function evaluateCaseRelationships(result, spec, ents) {
  const rels = result.relationships || [];
  // 1. Relation-type triple coverage (kept explicitly labeled as coverage, never accuracy/precision)
  const observedTripleSet = new Set(
    rels.map((r) => `${ents.get(r.from)?.kind || '?'}|${r.type}|${ents.get(r.to)?.kind || '?'}`)
  );
  const expectedTriples = spec.relations || [];
  let tripleMatched = 0;
  const missedTriples = [];
  for (const [fromK, relType, toK] of expectedTriples) {
    const triple = `${fromK}|${relType}|${toK}`;
    if (observedTripleSet.has(triple)) tripleMatched++;
    else missedTriples.push(triple);
  }
  const relationTypeCoverage = {
    matched: tripleMatched,
    total: expectedTriples.length,
    rate: expectedTriples.length > 0 ? Number((tripleMatched / expectedTriples.length).toFixed(4)) : null,
    missedTriples
  };

  // 2. Identity-aware entity-level relationship accounting
  const expectedIdentity = spec.identityRelations || [];
  const matchedEdgeKeys = new Set();
  const matchedExpected = [];
  const missingExpected = [];
  for (const expectedSpec of expectedIdentity) {
    const hitIndex = rels.findIndex((edge) => matchIdentityRelation(edge, expectedSpec, ents));
    if (hitIndex >= 0) {
      matchedEdgeKeys.add(hitIndex);
      matchedExpected.push({ expected: expectedSpec, from: rels[hitIndex].from, to: rels[hitIndex].to });
    } else {
      missingExpected.push(expectedSpec);
    }
  }

  const incorrectOrMislinked = [];
  const unannotatedAdditional = [];
  const forbiddenHosts = spec.forbiddenInternalMatches || [];
  const expectedMatchSpecs = expectedIdentity.filter((item) => item.relationType === 'matches_endpoint');

  const forbiddenRelations = spec.forbiddenIdentityRelations || [];

  rels.forEach((edge, idx) => {
    if (matchedEdgeKeys.has(idx)) return;
    const fromEnt = ents.get(edge.from);
    const toEnt = ents.get(edge.to);
    const summary = {
      type: edge.type,
      from: fromEnt ? { kind: fromEnt.kind, symbol: fromEnt.symbol, path: fromEnt.location?.path, line: fromEnt.location?.startLine } : edge.from,
      to: toEnt ? { kind: toEnt.kind, symbol: toEnt.symbol, path: toEnt.location?.path, line: toEnt.location?.startLine, facts: toEnt.facts } : edge.to
    };

    const forbiddenMatch = spec.forbidEndpointMatches && edge.type === 'matches_endpoint';
    const explicitForbiddenRel = forbiddenRelations.some((fSpec) => matchIdentityRelation(edge, fSpec, ents));
    const externalLeak = edge.type === 'matches_endpoint' && forbiddenHosts.some((h) =>
      JSON.stringify(fromEnt?.facts || {}).includes(h) || String(fromEnt?.symbol || '').includes(h));
    const mislinkedToWrongTarget = expectedIdentity.some((expectedSpec) =>
      isWrongTargetForExpectedFrom(edge, expectedSpec, ents)
    );
    const unresolvedPartialEndpoint = spec.forbidAnyResolvedWorkflow && edge.type === 'matches_endpoint' && expectedMatchSpecs.length === 0;

    if (forbiddenMatch || explicitForbiddenRel || externalLeak || mislinkedToWrongTarget || unresolvedPartialEndpoint) {
      incorrectOrMislinked.push({ ...summary, reason: forbiddenMatch ? 'FORBIDDEN_ENDPOINT_MATCH' : externalLeak ? 'EXTERNAL_HOST_LEAK' : 'WRONG_TARGET_LINK' });
    } else {
      unannotatedAdditional.push(summary);
    }
  });

  const unannotatedByType = {};
  for (const edge of unannotatedAdditional) {
    unannotatedByType[edge.type] = (unannotatedByType[edge.type] || 0) + 1;
  }

  const tp = matchedExpected.length;
  const fp = incorrectOrMislinked.length;
  const fn = missingExpected.length;

  return {
    relationTypeCoverage,
    identityMetrics: computePrecisionRecallF1({ tp, fp, fn }),
    accounting: {
      totalObservedEdges: rels.length,
      matchedExpectedCount: tp,
      incorrectOrMislinkedCount: fp,
      missingExpectedCount: fn,
      unannotatedAdditionalCount: unannotatedAdditional.length,
      unannotatedByType,
      incorrectOrMislinked: incorrectOrMislinked.slice(0, 12),
      missingExpected,
      unannotatedSample: unannotatedAdditional.slice(0, 12)
    }
  };
}

module.exports = {
  normalizePath,
  normalizeRelPath,
  normalizeFlowName,
  canonicalContentSha256,
  fileSha256,
  computePrecisionRecallF1,
  macroAverageMetrics,
  evaluateCaseWorkflows,
  evaluateCaseRelationships,
  entityMatchesMatcher,
  matchIdentityRelation
};
