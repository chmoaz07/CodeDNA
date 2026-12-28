const {assertSnapshot}=require('../AssessmentRubric/evidence');
const {ownedJob}=require('../VivaV3/lifecycle');
const {requireViva}=require('../VivaV3/policy');
async function compare(owner,left,right){
  requireViva(left!==right,400,'DISTINCT_SNAPSHOTS','Select two different project submissions.');
  const jobs=await Promise.all([ownedJob(owner,left),ownedJob(owner,right)]);
  const [a,b]=jobs.map(j=>j.result);
  try{jobs.forEach(j=>assertSnapshot(j.result,j.quality));}catch{return {status:'UNAVAILABLE',reason:'Verified historical manifests are unavailable.'};}
  if(a.schemaVersion!==b.schemaVersion||a.analyzerVersion!==b.analyzerVersion||a.policyVersion!==b.policyVersion||
    a.compatibility.stack!==b.compatibility.stack||jobs.some(j=>j.quality.analysisStatus!=='READY'))return {status:'UNAVAILABLE',reason:'Analyzer, stack or coverage differs.'};
  if(jobs.some(j=>j.result.coverage.parsed!==j.result.coverage.parseEligible || j.quality.coverage.truncated || Object.values(j.result.manifest.excluded||{}).some(n=>n>0)))return {status:'UNAVAILABLE',reason:'Excluded or incompletely parsed content prevents a full-scope comparison.'};
  const files=r=>new Map(r.manifest.files.map(f=>[f.path,f.hash]));
  const before=files(a),after=files(b),changes=[],counts={added:0,removed:0,modified:0,unchanged:0};
  for(const p of [...new Set([...before.keys(),...after.keys()])].sort()){
    const kind=!before.has(p)?'added':!after.has(p)?'removed':before.get(p)!==after.get(p)?'modified':'unchanged';
    counts[kind]++;if(kind!=='unchanged'&&changes.length<100)changes.push({path:p,kind});
  }
  return {status:'AVAILABLE',left:a.snapshotId,right:b.snapshotId,counts,changes,totalDifferences:counts.added+counts.removed+counts.modified,omittedPaths:Math.max(0,counts.added+counts.removed+counts.modified-changes.length),
    limitation:'Paths and hashes reflect the two selected manifests. File renames appear as removal and addition. Chronology, intent and authorship are unknown.'};
}
module.exports={compare};
