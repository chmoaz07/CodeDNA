const VERSION = 'codedna.assessment-evidence/2';
const SECURITY_SCOPES = ['PUBLIC_ENDPOINT', 'RESTRICTED_ENDPOINT', 'CONFIRMED_CONTROL_GAP'];

function absenceSupported(intelligence, quality, criterionId) {
  if (quality.analysisStatus !== 'READY' || intelligence.compatibility.status !== 'SUPPORTED' ||
      quality.coverage.truncated || quality.coverage.parsedFiles !== quality.coverage.parseEligible) return false;
  if (criterionId === 'PQ-03') {
    return quality.findings.some((row) => row.ruleId === 'REL-03' && row.outcome === 'ISSUE_DETECTED' &&
      row.evidenceStrength === 'DIRECT' && row.sourceReferences.some((ref) => ref.factKind === 'empty_catch'));
  }
  if (criterionId !== 'PQ-05' || Object.values(intelligence.manifest.excluded || {}).some((value) => value > 0)) return false;
  const names = intelligence.manifest.files;
  const recognized = quality.ruleResults.find((row) => row.ruleId === 'VER-01')?.metrics.find((row) => row.key === 'test_cases');
  return names.some((file) => file.category === 'documentation') &&
    names.filter((file) => file.category === 'application').length >= 3 && recognized?.value === 0 &&
    !names.some((file) => file.category === 'test');
}

function linkedAccess(job,endpointId) {
  const { entities, relationships } = job.result;
  const endpoint = entities.find((row) => row.id === endpointId && row.kind === 'express_endpoint');
  if (!endpoint) return null;
  const declaration = relationships.find((edge) => edge.to === endpoint.id && edge.type === 'composes_endpoint')?.from;
  const linked = new Set(relationships.filter((edge) => edge.from === declaration &&
    ['handled_by', 'uses_middleware'].includes(edge.type)).map((edge) => edge.to));
  const boundaries = entities.filter((row) => linked.has(row.id) && ['route_handler', 'express_middleware'].includes(row.kind));
  if (!boundaries.length) return null;
  const linkedFindings = job.quality.findings.filter((row) => row.dimension === 'security' &&
    row.sourceReferences.some((ref) => boundaries.some(({ location }) =>
      ref.path === location.path && ref.startLine >= location.startLine && ref.endLine <= location.endLine)));
  return {endpoint,linked,boundaries,linkedFindings};
}

function validateAccessScope(job, scope, evidenceIds, level) {
  if (job.quality?.analysisStatus !== 'READY' || job.quality.coverage.truncated || !SECURITY_SCOPES.includes(scope?.policy)) return false;
  const context=linkedAccess(job,scope.endpointId);
  if (!context || !evidenceIds.includes(scope.endpointId)) return false;
  const {endpoint,linked,boundaries,linkedFindings}=context;
  const findings = linkedFindings.filter((row) => evidenceIds.includes(row.findingId));
  if (evidenceIds.some((value) => value !== endpoint.id && !linked.has(value) && !findings.some((row) => row.findingId === value))) return false;
  const citedBoundary = boundaries.some((row) => evidenceIds.includes(row.id));
  if (scope.policy === 'PUBLIC_ENDPOINT') return citedBoundary && level <= 3 && !linkedFindings.some((row) =>
    ['SEC-02', 'SEC-03'].includes(row.ruleId) && row.outcome === 'OBSERVED_CONTROL');
  if (scope.policy === 'CONFIRMED_CONTROL_GAP') return citedBoundary && findings.some((row) =>
    row.outcome === 'ISSUE_DETECTED' || row.outcome === 'POTENTIAL_ISSUE') && level <= 2;
  return ['SEC-02', 'SEC-03'].every((rule) => findings.some((row) => row.ruleId === rule && row.outcome === 'OBSERVED_CONTROL'));
}
function accessCandidates(job) {
  if (job.quality?.analysisStatus!=='READY' || job.quality.coverage.truncated) return [];
  const options=[];
  for (const endpoint of job.result.entities.filter(row=>row.kind==='express_endpoint').slice(0,40)) {
    const linked=linkedAccess(job,endpoint.id);
    if (!linked) continue;
    const controls=['SEC-02','SEC-03'].map(id=>linked.linkedFindings.find(row=>row.ruleId===id && row.outcome==='OBSERVED_CONTROL'));
    const concern=linked.linkedFindings.find(row=>['ISSUE_DETECTED','POTENTIAL_ISSUE'].includes(row.outcome));
    const boundary=[endpoint.id,linked.boundaries[0].id];
    const cases=[['PUBLIC_ENDPOINT',3,boundary],
      ...(controls.every(Boolean)?[['RESTRICTED_ENDPOINT',4,[...boundary,...controls.map(row=>row.findingId)]]]:[]),
      ...(concern?[['CONFIRMED_CONTROL_GAP',2,[...boundary,concern.findingId]]]:[])];
    for (const [policy,maximum,evidenceIds] of cases) {
      const accessScope={policy,endpointId:endpoint.id};
      if (validateAccessScope(job,accessScope,evidenceIds,maximum)) options.push({accessScope,maximum,evidenceIds,
        label:endpoint.facts.method+' '+endpoint.facts.path});
    }
    if (options.length>=24) break;
  }
  return options;
}
module.exports = { VERSION, absenceSupported, validateAccessScope, accessCandidates, SECURITY_SCOPES };

