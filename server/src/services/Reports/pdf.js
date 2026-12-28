const mongoose=require('mongoose');
const puppeteer=require('puppeteer');
const {digest,sign,verify}=require('./integrity');
const {requireViva}=require('../VivaV3/policy');
const schema=new mongoose.Schema({owner:mongoose.Schema.Types.ObjectId,reportId:String,revision:Number,bytes:Buffer,
  manifest:mongoose.Schema.Types.Mixed,envelope:mongoose.Schema.Types.Mixed},{strict:'throw'});
schema.index({owner:1,reportId:1,revision:1},{unique:true});
const Export=mongoose.model('V3ReportExport',schema);
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const table=(heads,rows)=>'<table><thead><tr>'+heads.map(h=>'<th>'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+
  rows.map(row=>'<tr>'+row.map(v=>'<td>'+esc(v)+'</td>').join('')+'</tr>').join('')+'</tbody></table>';
const section=(title,body)=>'<section><h2>'+esc(title)+'</h2>'+body+'</section>';
const p=v=>'<p>'+esc(v)+'</p>';
const evidenceLabels={UNKNOWN:'Local assessment',SYNTHETIC_TEST:'Authorized synthetic test',
  PUBLIC_AUTHORIZED:'Authorized public repository',AUTHORIZED_EVALUATION:'Authorized AI evaluation',
  PRIVATE_CONFIDENTIAL:'Private confidential assessment',
  PERSONAL_DATA:'Personal data restricted assessment'};
const evidenceLabel=value=>evidenceLabels[value]||String(value||'').toLowerCase().replaceAll('_',' ');
const templates={
  'codedna.assessment-report/3':'codedna.print/2',
  'codedna.assessment-report/4':'codedna.print/3',
  'codedna.assessment-report/5':'codedna.print/4',
  'codedna.assessment-report/6':'codedna.print/7'
};
function html(r,envelope,template=templates[r.schema]){
  if(['codedna.assessment-report/4','codedna.assessment-report/5','codedna.assessment-report/6'].includes(r.schema))
    return require('./print').render(r,envelope,{esc,table,section,p},template);
  const {projectIntelligence:j,quality:q,snapshot:s}=r;
  const flowLayout=r.schema==='codedna.assessment-report/3';
  return '<!doctype html><html lang="en"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src '+ "'none'; style-src 'unsafe-inline'" +'"><style>'+
    'body{font:10.5pt/1.48 Arial,sans-serif;color:#1e2a29;margin:0}h1{font:34pt Georgia;margin:10mm 0 2mm}h2{font:23pt Georgia;margin:0 0 5mm}h3{font:15pt Georgia;break-after:avoid}header{border-bottom:2px solid #29746b;padding-bottom:6mm}small{letter-spacing:1px;color:#315d53}section{break-before:page}p,td{overflow-wrap:anywhere}table{width:100%;border-collapse:collapse;margin:5mm 0}th,td{text-align:left;vertical-align:top;padding:2.5mm;border-bottom:1px solid #ced6cf}th{background:#edf3f0}tr,li{break-inside:avoid}strong{color:#184739}.score{font:44pt Georgia;color:#154b3c;margin:8mm 0}.item{break-inside:avoid;padding:2mm 0;border-bottom:1px solid #d6dfdb}.item p{margin:1.5mm 0}code{overflow-wrap:anywhere}.viva-item{font:10pt/1.32 Arial,sans-serif;padding:1mm 0}.viva-item p{margin:0.7mm 0}'+ (flowLayout?'section{break-before:auto;margin-top:6mm}th,td{padding:2mm}h2{font-size:17pt;margin:0 0 3mm;break-after:avoid}h1{font-size:28pt}.score{font-size:36pt;margin:5mm 0}p{orphans:3;widows:3}':'')+'</style>'+
    '<header><small>CODEDNA &nbsp; / &nbsp; INDIVIDUAL ASSESSMENT</small><h1>'+esc(r.project)+'</h1>'+p(r.participant+' · '+j.stack+' · Revision '+r.revision)+'</header>'+
    '<div class="score">'+esc(r.marks.total)+' / 100</div>'+table(['Assessment pillar','Approved marks'],[['Project quality',r.marks.projectQuality.subtotal+' / 50'],['Developer understanding',r.marks.developerUnderstanding.subtotal+' / 50']])+
    p(r.overview.purpose||'Observed workflows: '+r.overview.features.join(', '))+p('Representative controls: '+(r.overview.controls.map(id=>q.findings.find(f=>f.id===id)?.title||id).join(', ')||'None recorded'))+p('Representative concerns: '+(r.overview.concerns.map(id=>q.findings.find(f=>f.id===id)?.title||id).join(', ')||'None recorded'))+p('Issued '+r.issuedAt+' · '+evidenceLabel(r.evidenceClass))+p(r.reportId)+r.limitations.map(p).join('')+
    section('Score breakdown',table(['Criterion','Level / 4','Marks / 10','Decision'],s.criteria.map(c=>[c.id+' · '+c.name,c.level,c.marks,c.decision])))+
    section('Project intelligence and architecture',p(j.files+' files in the analyzed manifest. '+j.parsed+' of '+j.eligible+' eligible files parsed.')+
      table(['Workflow','Source relationship','Evidence reference'],j.flows.map(f=>[f.method+' · '+f.label,f.status,f.id]))+p(j.unresolvedFlows+' unresolved workflows.')+
      p('Source content SHA-256')+p(j.contentHash))+
    section('Project quality evidence',p('Showing '+q.findings.length+' of '+q.totalFindings+' findings.')+q.findings.map(f=>'<div class="item"><b>'+esc(f.rule+' · '+f.title)+'</b>'+p(f.outcome+' · '+f.strength)+p(f.recommendation)+p(f.locations.map(l=>l.path+' L'+l.startLine).join(', '))+'</div>').join(''))+
    section('Developer understanding',table(['Domain','Human decision','Question references'],s.criteria.filter(c=>c.id.startsWith('DU')).map(c=>[c.name,c.decision+' · '+c.level+'/4',c.evidenceIds.join(', ')]))+
      (r.viva.domains||[]).map(d=>p(d.criterionId+' · '+(d.observations.map(o=>o.topic+' — '+o.status.toLowerCase().replaceAll('_',' ')).join(', ')||'Detailed concept evidence unavailable.'))).join('')+p('Question selection origin: '+r.viva.origin)+p(r.limitations[1]))+
    section('Viva evidence appendix',r.viva.questions.map(v=>'<div class="item viva-item"><b>'+esc(v.criterionId+' · '+v.question)+'</b>'+p(v.questionId+' · '+v.featureId)+p(v.responses.map(a=>a.kind+' / '+a.disposition+' / '+a.origin).join(' · '))+'</div>').join(''))+
    section('Review decisions',table(['Date (UTC)','Criterion','Action','Level'],r.decisions.map(d=>[d.at.slice(0,10),d.criterion,d.action,d.level??'—']))+(r.amendment?p('Revision reason: '+r.amendment.reason):''))+
    section('Verification and methodology',p('Detached Ed25519 signature over the canonical report. Verify the PDF bytes separately with the signed export manifest.')+
      table(['Record','Value'],[['Report',r.reportId],['Revision',r.revision],['Canonical SHA-256',envelope.digest],['Verification key',envelope.keyId],['Individual snapshot',r.snapshotDigest],['Source snapshot',s.snapshotId],['Archive SHA-256',j.archiveHash],...Object.entries(s.policies)])+
      (flowLayout?'':r.limitations.map(p).join('')))+'</html>';
}
let active=0;
async function render(payload,envelope){
  requireViva(active<2,429,'EXPORT_BUSY','Two reports are rendering. Try again shortly.');
  active++;
  let browser;
  try{
    browser=await puppeteer.launch({headless:true,timeout:15000,protocolTimeout:20000});
    const page=await browser.newPage();
    await page.setJavaScriptEnabled(false);
    await page.setRequestInterception(true);
    page.on('request',req=>req.abort().catch(()=>{}));
    await page.setContent(html(payload,envelope),{waitUntil:'domcontentloaded',timeout:8000});
    const bytes=Buffer.from(await page.pdf({format:'A4',printBackground:true,timeout:20000,displayHeaderFooter:true,headerTemplate:'<div></div>',
      footerTemplate:'<div style="font:9px Arial;color:#455e55;width:100%;text-align:center">CodeDNA &nbsp; · &nbsp; Private assessment record &nbsp; · &nbsp; <span class="pageNumber"></span> / <span class="totalPages"></span></div>',
      margin:{top:'17mm',right:'16mm',bottom:'20mm',left:'16mm'}}));
    requireViva(bytes.length<=2*1024*1024,422,'PDF_LIMIT','The report exceeds the export limit.');
    return bytes;
  }finally{try{if(browser)await browser.close();}finally{active--;}}
}
async function artifact(owner,record){
  requireViva(record.verification==='VALID',409,'VERIFICATION_FAILED','Verify this revision before exporting.');
  const {payload,envelope:reportEnvelope}=record;
  const query={owner,reportId:payload.reportId,revision:payload.revision};
  await Export.init();
  let stored=await Export.findOne(query);
  if(!stored){
    const bytes=await render(payload,reportEnvelope);
    const template=templates[payload.schema];
    const manifest={schema:'codedna.pdf-export/1',...(template?{template}:{}),reportId:payload.reportId,revision:payload.revision,canonicalDigest:reportEnvelope.digest,
      sha256:digest(bytes),byteLength:bytes.length,mediaType:'application/pdf',generatedAt:new Date().toISOString()};
    const envelope=sign(manifest,'PDF_MANIFEST');
    try {stored=await Export.create({...query,bytes,manifest,envelope});}
    catch(error){if(error.code!==11000)throw error; stored=await Export.findOne(query);}
  }
  requireViva(stored.manifest.reportId===payload.reportId && stored.manifest.revision===payload.revision &&
    stored.manifest.canonicalDigest===reportEnvelope.digest && stored.manifest.sha256===digest(stored.bytes) &&
    stored.bytes.length===stored.manifest.byteLength && verify(stored.manifest,stored.envelope,'PDF_MANIFEST')==='VALID',
    409,'EXPORT_INVALID','The stored export failed verification.');
  return stored;
}
module.exports={html,render,artifact};
