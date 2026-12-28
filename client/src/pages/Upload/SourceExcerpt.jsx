import { lazy, Suspense, useEffect, useId, useRef, useState } from 'react'
import API from '../../api/axiosInstance'
import './source-viewer.css'

const EvidenceEditor = lazy(() => import('./EvidenceEditor'))
const messages = {
  EXCERPT_EXPIRED: 'The source retention window ended. Analyze the original submission again.',
  EXCERPT_REANALYSIS_REQUIRED: 'This snapshot retained masked excerpts only. Analyze the original submission again to view readable source.',
  SOURCE_FILE_UNAVAILABLE: 'Only the surrounding evidence lines were retained for this file.',
}
const languages = { javascript: 'JavaScript', typescript: 'TypeScript', html: 'HTML' }

export default function SourceExcerpt({ projectId, snapshotId, referenceId }) {
  const dialog = useRef(null)
  const title = useId()
  const [open, setOpen] = useState(false)
  const [view, setView] = useState('excerpt')
  const [expanded, setExpanded] = useState(false)
  const [response, setResponse] = useState(null)
  const key = JSON.stringify([projectId, snapshotId, referenceId, view])
  const state = response?.key === key ? response : null
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    let expiryTimer
    API.get('/v3/projects/' + projectId + '/excerpts/' + referenceId, {
      params: { snapshotId, view }, signal: controller.signal
    }).then(({ data }) => {
      if (controller.signal.aborted) return
      const { excerpt, file, expiresAt } = data
      const wait = Date.parse(expiresAt) - Date.now()
      if (excerpt?.snapshotId !== snapshotId || excerpt.referenceId !== referenceId ||
          (view === 'file' && (!file || file.snapshotId !== snapshotId || file.path !== excerpt.path || file.fileDigest !== excerpt.fileDigest))) {
        setResponse({ key, message: 'The returned source does not match this evidence reference.' })
      } else if (!(wait > 0)) {
        setResponse({ key, message: messages.EXCERPT_EXPIRED })
      } else {
        setResponse({ key, excerpt, document: view === 'file' ? file : excerpt })
        expiryTimer = setTimeout(() => setResponse({ key, message: messages.EXCERPT_EXPIRED }), wait)
      }
    }).catch(error => {
      if (controller.signal.aborted) return
      const failure = error.response?.data
      setResponse({ key, message: messages[failure?.code] ||
        (error.response?.status === 404 ? failure?.message || 'Source was not retained for this evidence reference.' :
          'The source could not be loaded. Close the viewer and try again.') })
    })
    return () => { controller.abort(); clearTimeout(expiryTimer) }
  }, [open, projectId, snapshotId, referenceId, view, key])

  const excerpt = state?.excerpt
  const source = state?.document
  const editorHeight = source ? Math.min(660, Math.max(230, (source.endLine - source.startLine + 1) * 21 + 32)) : 230
  function changeView(next) {
    setResponse(null)
    setView(next)
  }
  if (!projectId || !snapshotId || !/^(?:ev|qf)_[a-f0-9]{24}$/.test(referenceId)) return null
  return <div className="source-evidence-entry">
    <button type="button" className="source-evidence-link" onClick={() => {
      setOpen(true)
      dialog.current.showModal()
    }}>View source</button>
    <dialog ref={dialog} className={'source-viewer' + (expanded ? ' source-viewer-expanded' : '')}
      aria-labelledby={title} onClose={() => {
        setOpen(false)
        setResponse(null)
        setView('excerpt')
        setExpanded(false)
      }}>
      <div className="source-viewer-shell">
        <header className="source-viewer-header">
          <h2 id={title}>Source evidence</h2>
          <div className="source-viewer-actions">
            {excerpt?.fullFileAvailable && view === 'excerpt' && <button type="button" onClick={() => changeView('file')}>View Full File</button>}
            {view === 'file' && <button type="button" onClick={() => changeView('excerpt')}>Back to evidence lines</button>}
            <button type="button" onClick={() => setExpanded(!expanded)} aria-pressed={expanded}>{expanded ? 'Restore' : 'Expand'}</button>
            <button type="button" onClick={() => dialog.current.close()} autoFocus>Close</button>
          </div>
        </header>
        {source ? <>
          <div className="source-viewer-file">
            <code>{source.path}</code>
            <span>{languages[source.language]} <span aria-hidden="true">/</span> Read-only</span>
          </div>
          <div className="source-viewer-canvas" style={{ '--source-editor-height': editorHeight + 'px' }}>
            <Suspense fallback={<p role="status">Loading source editor...</p>}>
              <EvidenceEditor key={source.digest} document={source} start={excerpt.focusLine} end={excerpt.focusEndLine} />
            </Suspense>
          </div>
          <footer className="source-viewer-footer">
            <span>Evidence {excerpt.focusEndLine === excerpt.focusLine ? 'line ' + excerpt.focusLine :
              'lines ' + excerpt.focusLine + ' to ' + excerpt.focusEndLine}</span>
            <span>{view === 'file' ? 'Full file' : 'Showing lines ' + source.startLine + ' to ' + source.endLine}</span>
            {!excerpt.fullFileAvailable && <span>Excerpt only</span>}
            {source.redactions > 0 && <span>Sensitive values and comments may be masked</span>}
            <details><summary>Snapshot</summary><code>{snapshotId}</code></details>
          </footer>
        </> : <p className="source-viewer-status" role="status">{state?.message || 'Loading source evidence...'}</p>}
      </div>
    </dialog>
  </div>
}
