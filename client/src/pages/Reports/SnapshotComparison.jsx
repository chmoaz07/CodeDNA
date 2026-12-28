import {useState} from 'react'
import API from '../../api/axiosInstance'

export default function SnapshotComparison({projects}){
  const [left,setLeft]=useState(''),[right,setRight]=useState(''),[result,setResult]=useState(null),[busy,setBusy]=useState(false)
  async function compare(e){e.preventDefault();setBusy(true);setResult(null)
    try{const {data}=await API.get('/v3/snapshot-comparison',{params:{left,right}});setResult(data)}
    catch(e){setResult({reason:e.response?.data?.message||'Comparison unavailable.'})}finally{setBusy(false)}
  }
  return <details className="sheet"><summary>Compare source snapshots</summary>
    <form onSubmit={compare}><div className="directory">{[['First submission',left,setLeft],['Second submission',right,setRight]].map(([label,value,set])=><label key={label}>{label}<select disabled={busy} value={value} onChange={e=>{set(e.target.value);setResult(null)}} required><option value="">Select submission</option>{projects.map(p=><option key={p.id} value={p.id}>{p.title}</option>)}</select></label>)}</div>
      <button className="inline-link" disabled={busy||!right||!left||left===right}>Compare files</button></form>
    {result&&(result.counts?<><p role="status">{Object.entries(result.counts).map(([k,v])=>v+' '+k).join(' · ')}</p><ul>{result.changes.map(c=><li key={c.path}>{c.kind} · {c.path}</li>)}</ul><p>{result.totalDifferences} differing paths · {result.omittedPaths} omitted from this list.</p><p>{result.limitation}</p></>:<p role="status">{result.reason}</p>)}</details>
}
