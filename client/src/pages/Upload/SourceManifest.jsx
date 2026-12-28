import {useEffect,useState} from 'react'
import API from '../../api/axiosInstance'

export default function SourceManifest({id,snapshotId}) {
  const [open,setOpen]=useState(false)
  const [page,setPage]=useState(0)
  const [data,setData]=useState(null)
  const [retry,setRetry]=useState(0)
  useEffect(()=>{
    if (!open) return
    const controller=new AbortController()
    API.get('/v3/projects/'+id+'/evidence',{signal:controller.signal,params:{collection:'files',offset:page*40}})
      .then(({data})=>{if (!controller.signal.aborted && data.snapshotId===snapshotId) setData({...data,page})})
      .catch(()=>{if (!controller.signal.aborted) setData({page,error:true})})
    return ()=>controller.abort()
  },[id,snapshotId,open,page,retry])
  return <details className="visual-sheet" onToggle={e=>setOpen(e.currentTarget.open)}><summary>Analyzed files</summary>
    {open && (data?.page!==page ? <p role="status">Loading files…</p> : data.error ? <button onClick={()=>setRetry(x=>x+1)}>Retry file list</button> :
      <><ul className="inventory">{data.items.map(file=><li key={file.path}><code>{file.path}</code><span>{file.parseStatus.replaceAll('_',' ')}</span></li>)}</ul>
      <div className="pager"><button disabled={!page} onClick={()=>setPage(page-1)}>Previous</button><span>Page {page+1}</span>
      <button disabled={data.nextOffset==null} onClick={()=>setPage(page+1)}>Next</button></div></>)}
  </details>
}
