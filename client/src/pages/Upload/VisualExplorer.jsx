import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ReactFlow, ReactFlowProvider, Controls, Background, MarkerType, Position, Handle } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import dagre from 'dagre'
import { useSearchParams } from 'react-router-dom'
import { AlertTriangle, Cpu, Database, FileCode2, Globe, Maximize2, Minimize2, Monitor, RotateCcw, Server, ShieldCheck } from 'lucide-react'
import API from '../../api/axiosInstance'
import SourceExcerpt from './SourceExcerpt'
import GraphScrollbars from './GraphScrollbars'

const GRAPH_GUTTER = 24
const NODE_WIDTH = 212
const NODE_HEIGHT = 84

function useView(id, snapshotId, mode, page, feature = '', filter = '') {
  const [reply, setReply] = useState(null)
  const [attempt, retry] = useState(0)
  const key = JSON.stringify([id, snapshotId, mode, page, feature, filter, attempt])
  useEffect(() => {
    if (mode === 'feature' && !feature) return
    const controller = new AbortController()
    API.get('/v3/projects/' + id + '/visual', { signal: controller.signal, params: { snapshotId, mode, page, feature, filter } })
      .then(({ data }) => { if (!controller.signal.aborted && data.snapshotId === snapshotId) setReply({ key, data }) })
      .catch(() => { if (!controller.signal.aborted) setReply({ key, error: true }) })
    return () => controller.abort()
  }, [key, id, snapshotId, mode, page, feature, filter])
  return { data: reply?.key === key ? reply.data : null, error: reply?.key === key && reply.error, retry: () => retry(n => n + 1) }
}

const label = value => String(value || '').replaceAll('_', ' ')
const edgeStatusMarker = { observed: 'Observed in source', inferred: 'Inferred from source', unresolved: 'Unresolved or external' }
const nodeStatusShort = { observed: 'Observed', inferred: 'Inferred', unresolved: 'Unresolved' }
const modeTitles = [
  ['feature', 'Functional workflow view'],
  ['architecture', 'Architecture layers'],
  ['technical', 'Technical AST graph']
]

function classifyNode(node) {
  const kind = String(node?.kind || '')
  const rawLabel = String(node?.label || '')
  if (node?.status === 'unresolved' || /resolution/i.test(kind) || rawLabel === 'Unresolved') {
    return { layer: 'unresolved', tag: 'Unresolved', Icon: AlertTriangle }
  }
  if (/^(ui_|frontend_|angular_template)/.test(kind) || rawLabel === 'Interface') {
    return { layer: 'client', tag: kind ? label(kind) : 'Client UI', Icon: Monitor }
  }
  if (/^(http_request|angular_service)/.test(kind) || rawLabel === 'Client services') {
    return { layer: 'client', tag: kind ? label(kind) : 'Client service', Icon: Globe }
  }
  if (/middleware/.test(kind)) {
    return { layer: 'api', tag: label(kind), Icon: ShieldCheck }
  }
  if (/^(express_|http_response)/.test(kind) || rawLabel === 'API and middleware') {
    return { layer: 'api', tag: kind ? label(kind) : 'Express API', Icon: Server }
  }
  if (/handler|service|controller/.test(kind) || rawLabel === 'Application logic') {
    return { layer: 'api', tag: kind ? label(kind) : 'Handler logic', Icon: Cpu }
  }
  if (/mongo|data_model/.test(kind) || rawLabel === 'Persistence') {
    return { layer: 'data', tag: kind ? label(kind) : 'MongoDB layer', Icon: Database }
  }
  return { layer: 'supporting', tag: kind ? label(kind) : 'Source layer', Icon: FileCode2 }
}

const SourceFlowNode = memo(function SourceFlowNode({ data, selected }) {
  const { Icon } = data
  const statusWord = nodeStatusShort[data.status] || (data.count != null ? `${data.count} refs` : 'Recorded')
  return (
    <div
      className={`flow-node${selected ? ' is-selected' : ''}${data.neighbor ? ' is-neighbor' : ''}${data.dimmed ? ' is-dimmed' : ''}`}
      data-layer={data.layer}
      data-status={data.status || 'observed'}
    >
      <Handle type="target" position={Position.Left} isConnectable={false} className="flow-handle" />
      <div className="flow-node-top">
        <span className="flow-node-layer">
          <Icon size={12} aria-hidden="true" />
          <span>{data.tag}</span>
        </span>
        <span className="flow-node-status">{statusWord}</span>
      </div>
      <strong className="flow-node-title" title={data.title}>{data.title}</strong>
      {data.subtitle && <small className="flow-node-sub" title={data.subtitle}>{data.subtitle}</small>}
      <Handle type="source" position={Position.Right} isConnectable={false} className="flow-handle" />
    </div>
  )
})

const nodeTypes = { sourceNode: SourceFlowNode }

function Pager({ page, total, size, change }) {
  if (total <= size) return null
  return <div className="pager"><button disabled={!page} onClick={() => change(page - 1)}>Previous</button>
    <span>Page {page + 1} of {Math.ceil(total / size)}</span><button disabled={(page + 1) * size >= total} onClick={() => change(page + 1)}>Next</button></div>
}

export default function VisualExplorer({ id, snapshotId }) {
  const camera = useRef(null)
  const [mode, setMode] = useState('feature')
  const [params, setParams] = useSearchParams()
  const listPage = Math.min(10000, Math.max(0, parseInt(params.get('flowPage'), 10) || 0))
  const chosen = params.get('feature') || ''
  function choose(featureId, newPage = listPage) {
    setParams(previous => {
      const next = new URLSearchParams(previous)
      if (featureId) next.set('feature', featureId)
      else next.delete('feature')
      next.set('flowPage', String(newPage))
      return next
    })
  }
  const [page, setPage] = useState(0)
  const [filter, setFilter] = useState('')
  const [selection, select] = useState(null)
  const [expanded, setExpanded] = useState(false)
  const [zoomPct, setZoomPct] = useState(null)
  const list = useView(id, snapshotId, 'features', listPage)
  const feature = list.data?.items.find(item => item.id === chosen) || (chosen ? { id: chosen } : list.data?.items[0])
  const view = useView(id, snapshotId, mode, page, feature?.id, filter)
  const data = view.data

  const activeEdge = data?.edges.includes(selection) ? selection : null
  const activeNode = activeEdge ? null : data?.nodes.find(n => n.id === selection) || data?.nodes[0]
  const hasExplicitSelection = Boolean(selection)

  const neighborIds = useMemo(() => {
    const ids = new Set()
    if (!data || !activeNode) return ids
    for (const e of data.edges) {
      if (e.from === activeNode.id) ids.add(e.to)
      if (e.to === activeNode.id) ids.add(e.from)
    }
    return ids
  }, [data, activeNode])

  const layoutGraph = useMemo(() => {
    if (!data) return null
    const isArch = mode === 'architecture'
    const layout = new dagre.graphlib.Graph().setGraph({
      rankdir: 'LR',
      nodesep: isArch ? 34 : 20,
      ranksep: isArch ? 48 : 34,
      edgesep: 18,
      marginx: 14,
      marginy: 14,
    }).setDefaultEdgeLabel(() => ({}))
    data.nodes.forEach(n => layout.setNode(n.id, { width: NODE_WIDTH, height: NODE_HEIGHT }))
    data.edges.forEach(e => layout.setEdge(e.from, e.to))
    dagre.layout(layout)
    const { width, height } = data.nodes.length ? layout.graph() : { width: 0, height: 0 }
    return {
      extent: [[-GRAPH_GUTTER, -GRAPH_GUTTER], [width + GRAPH_GUTTER, height + GRAPH_GUTTER]],
      nodes: data.nodes.map(n => {
        const meta = classifyNode(n)
        const subtitle = n.location?.path
          ? `${n.location.path.split('/').pop()}:${n.location.startLine}`
          : n.count != null ? `${n.count} source records` : label(n.kind)
        const statusDesc = nodeStatusShort[n.status] || 'Recorded'
        return {
          id: n.id,
          type: 'sourceNode',
          position: { x: layout.node(n.id).x - NODE_WIDTH / 2, y: layout.node(n.id).y - NODE_HEIGHT / 2 },
          targetPosition: Position.Left,
          sourcePosition: Position.Right,
          ariaRole: 'button',
          ariaLabel: `${n.label || label(n.kind)}, ${meta.tag}, ${statusDesc}${subtitle ? ', ' + subtitle : ''}`,
          baseData: {
            title: n.label || label(n.kind),
            subtitle,
            layer: meta.layer,
            tag: meta.tag,
            Icon: meta.Icon,
            status: n.status,
            count: n.count,
          },
        }
      }),
    }
  }, [data, mode])

  const graph = useMemo(() => {
    if (!layoutGraph || !data) return null
    const colors = { observed: '#3746b7', inferred: '#9a5b08', unresolved: '#a4353c' }
    return {
      extent: layoutGraph.extent,
      nodes: layoutGraph.nodes.map(n => {
        const isSel = n.id === activeNode?.id
        const isNbr = neighborIds.has(n.id)
        return {
          ...n,
          selected: isSel,
          domAttributes: { 'aria-pressed': isSel },
          data: {
            ...n.baseData,
            neighbor: isNbr,
            dimmed: hasExplicitSelection && Boolean(activeNode) && !isSel && !isNbr,
          },
        }
      }),
      edges: data.edges.map((e, i) => {
        const isEdgeSelected = data.edges[i] === activeEdge
        const touchesSelected = activeNode && (e.from === activeNode.id || e.to === activeNode.id)
        const dimmed = Boolean((activeNode || activeEdge) && !touchesSelected && !isEdgeSelected)
        const stroke = colors[e.status] || '#3746b7'
        return {
          id: String(i),
          type: mode === 'architecture' ? 'smoothstep' : 'default',
          source: e.from,
          target: e.to,
          selected: isEdgeSelected,
          zIndex: touchesSelected || isEdgeSelected ? 10 : 1,
          ariaLabel: `${data.nodes.find(n => n.id === e.from)?.label || e.from} to ${data.nodes.find(n => n.id === e.to)?.label || e.to}: ${label(e.type)}, ${edgeStatusMarker[e.status] || e.status}`,
          style: {
            stroke,
            strokeWidth: isEdgeSelected ? 4 : touchesSelected ? 3 : 2,
            opacity: dimmed ? 0.34 : 1,
            strokeDasharray: e.status === 'observed' ? undefined : e.status === 'unresolved' ? '3 5' : '7 4',
          },
          markerEnd: { type: MarkerType.ArrowClosed, color: stroke, width: 18, height: 18 },
        }
      }),
    }
  }, [layoutGraph, data, mode, activeNode, activeEdge, neighborIds, hasExplicitSelection])

  function reset() { setPage(0); setFilter(''); select(null) }
  const fitGraph = useCallback(() => {
    camera.current?.fitView({ padding: 0.1, minZoom: 0.22, maxZoom: 1.08, duration: 240 })
  }, [])
  const handleResetView = useCallback(() => {
    select(null)
    if (filter) setFilter('')
    if (page) setPage(0)
    requestAnimationFrame(() => camera.current?.fitView({ padding: 0.1, minZoom: 0.38, maxZoom: 1.08, duration: 240 }))
  }, [filter, page])
  const relationship = activeEdge?.example || activeEdge

  const inspectNode = useCallback((item) => {
    select(item.id)
    const entry = graph?.nodes.find(n => n.id === item.id)
    if (entry) camera.current?.setCenter(entry.position.x + NODE_WIDTH / 2, entry.position.y + NODE_HEIGHT / 2, { zoom: 1, duration: 240 })
  }, [graph])

  const incomingNodes = useMemo(() => {
    if (!data || !activeNode) return []
    const byId = new Map(data.nodes.map(n => [n.id, n]))
    return data.edges.filter(e => e.to === activeNode.id).map(e => byId.get(e.from)).filter(Boolean)
  }, [data, activeNode])

  const outgoingNodes = useMemo(() => {
    if (!data || !activeNode) return []
    const byId = new Map(data.nodes.map(n => [n.id, n]))
    return data.edges.filter(e => e.from === activeNode.id).map(e => byId.get(e.to)).filter(Boolean)
  }, [data, activeNode])

  const available = new Set(data?.sourceAccess?.references || [])
  const sourceNote = {
    AVAILABLE: 'Source lines were outside the retained evidence.',
    EXPIRED: 'Source retention ended. Reanalyze the original submission.',
    LEGACY: 'This snapshot retained masked excerpts. Reanalyze the original submission for readable source.',
    UNAVAILABLE: 'Readable source is unavailable for this snapshot.',
  }
  const sourceLink = referenceId => available.has(referenceId)
    ? <SourceExcerpt projectId={id} snapshotId={snapshotId} referenceId={referenceId} />
    : <p className="viz-caption">{sourceNote[data?.sourceAccess?.state] || sourceNote.UNAVAILABLE}</p>
  const descriptions = {
    ui_component: 'Component identified in the submitted interface source.',
    angular_template: 'Template binding recorded in the Angular source.',
    http_request: 'Client request expression found in the source.',
    express_endpoint: 'Method and route declaration in the Express source.',
    express_middleware: 'Middleware reference linked to the route or router mount.',
    route_handler: 'Request handler identified in server source.',
    backend_service: 'Server operation linked by static analysis.',
    mongo_operation: 'Database operation referenced in the submitted code.',
    mongoose_model: 'Model declaration linked to the operation.',
    http_response: 'Response construction found in server source.'
  }
  return <section className="visual-sheet">
    <header><p className="section-name">Architecture</p><h2>Explore the source</h2>
      <p className="viz-caption">Inspect relationships recorded in this source snapshot. Runtime behavior requires separate verification.</p></header>
    <div className="viz-modes">{modeTitles.map(([value, title]) =>
      <button aria-pressed={mode === value} key={value} onClick={() => { setMode(value); reset() }}>{title}</button>)}</div>
    {mode === 'feature' && <div className="viz-select"><label>Feature<select value={feature?.id || ''} onChange={e => { choose(e.target.value); reset() }}>
      {chosen && !feature?.title && <option value={chosen}>Selected workflow</option>}
      {(list.data?.items || []).map(f => <option key={f.id} value={f.id}>{f.title} · {label(f.status).toLowerCase()}</option>)}</select></label>
      {list.data && <Pager page={listPage} total={list.data.total} size={20} change={v => { choose('', v); reset() }} />}
      {(feature?.route || data?.feature?.title) && <code>{feature?.route || data.feature.title}</code>}</div>}
    {mode === 'technical' && <label>Relationship type <select value={filter} onChange={e => { setFilter(e.target.value); setPage(0); select(null) }}>
      <option value="">All types</option>{(data?.types || (filter ? [filter] : [])).map(type => <option key={type} value={type}>{label(type)}</option>)}</select></label>}
    {(view.error || list.error) ? <button className="paper-btn" onClick={() => { view.retry(); list.retry() }}>Retry source view</button> :
      mode === 'feature' && list.data?.total === 0 ? <p>No client workflow was detected. Open the Architecture layers view to inspect available evidence.</p> :
        !data ? <p role="status">Loading snapshot evidence…</p> : <>
          {data.limitations?.map(text => <p className="viz-gap" key={text}>{text}</p>)}
          <div className="viz-layer-bar" role="note" aria-label="Architecture layer key">
            <div className="viz-layer-pills">
              <span className="layer-key" data-layer="client">Client UI &amp; requests</span>
              <span className="layer-key" data-layer="api">Express API &amp; handlers</span>
              <span className="layer-key" data-layer="data">MongoDB persistence</span>
              <span className="layer-key" data-layer="unresolved">Unresolved target</span>
            </div>
            <div className="viz-toolbar-actions">
              {zoomPct != null && <span className="paper-pill viz-zoom-readout" aria-live="polite">Zoom {zoomPct}%</span>}
              <button type="button" className="paper-btn fit-graph-btn" onClick={fitGraph}>
                <Maximize2 size={14} aria-hidden="true" /> Fit graph
              </button>
              <button type="button" className="paper-btn fit-graph-btn" onClick={handleResetView}>
                <RotateCcw size={14} aria-hidden="true" /> Reset view
              </button>
              <button
                type="button"
                className="paper-btn fit-graph-btn"
                aria-pressed={expanded}
                onClick={() => {
                  setExpanded(v => !v)
                  setTimeout(() => camera.current?.fitView({ padding: 0.1, maxZoom: 1.05, duration: 220 }), 60)
                }}
              >
                {expanded ? <Minimize2 size={14} aria-hidden="true" /> : <Maximize2 size={14} aria-hidden="true" />}
                {expanded ? 'Standard height' : 'Expand canvas'}
              </button>
            </div>
          </div>
          <div className={`explorer-layout${expanded ? ' is-expanded' : ''}`}>
            <div className="flow-map">
              <ReactFlowProvider key={[snapshotId, mode, page, filter, feature?.id].join('/')}>
                <div className="viz-graph" role="group" aria-label="Interactive source graph">
                  <div
                    className="viz-canvas"
                    onKeyDownCapture={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        const nodeEl = e.target.closest?.('.react-flow__node')
                        const nodeId = nodeEl?.getAttribute('data-id')
                        if (nodeId) {
                          e.preventDefault()
                          e.stopPropagation()
                          select(nodeId)
                        }
                      }
                    }}
                  >
                    <ReactFlow
                      nodes={graph.nodes}
                      edges={graph.edges}
                      nodeTypes={nodeTypes}
                      onInit={instance => {
                        camera.current = instance
                        const vp = instance.getViewport?.()
                        if (vp?.zoom) setZoomPct(Math.round(vp.zoom * 100))
                      }}
                      onMoveEnd={(_, vp) => { if (vp?.zoom) setZoomPct(Math.round(vp.zoom * 100)) }}
                      translateExtent={graph.extent}
                      fitView
                      fitViewOptions={{ padding: 0.1, minZoom: 0.38, maxZoom: 1.08 }}
                      minZoom={0.22}
                      maxZoom={2}
                      nodesDraggable={false}
                      nodesConnectable={false}
                      nodesFocusable
                      onNodeClick={(_, n) => select(n.id)}
                      onEdgeClick={(_, e) => select(data.edges[Number(e.id)])}
                    >
                      <Background gap={22} size={1} color="#cfd7e8" />
                      <Controls showInteractive={false} />
                    </ReactFlow>
                  </div>
                  <GraphScrollbars extent={graph.extent} />
                </div>
              </ReactFlowProvider>
              <div className="viz-legend" role="note" aria-label="Graph relationship legend">
                <span>● Solid line · Observed AST reference</span>
                <span>◌ Dashed line · Inferred link</span>
                <span>△ Dotted line · Unresolved target</span>
              </div>
            </div>
            <section className="flow-navigator" aria-label="Source navigator">
              <div className="flow-navigator-head">
                <h3>{mode === 'feature' ? 'Workflow sources' : mode === 'architecture' ? 'Application layers' : 'Source references'}</h3>
                <span>{data.nodes.length} steps</span>
              </div>
              <ol>{data.nodes.map((item, index) => {
                const meta = classifyNode(item)
                return (
                  <li key={item.id}>
                    <button type="button" data-layer={meta.layer} aria-pressed={activeNode?.id === item.id} onClick={() => inspectNode(item)}>
                      <span className="source-index" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
                      <span>
                        <strong>{item.label || label(item.kind)}</strong>
                        <small>{meta.tag} · {item.location?.path ? item.location.path.split('/').pop() + ':' + item.location.startLine : item.count != null ? `${item.count} records` : 'Architecture layer'}</small>
                      </span>
                    </button>
                  </li>
                )
              })}</ol>
              {!data.nodes.length && <p className="p-3">No source references in this view.</p>}
            </section>
            <section id="flow-inspector" className="flow-inspector" aria-label="Selected source evidence" aria-live="polite">
              <p className="section-name">Source inspector</p>
              {activeNode ? <>
                <div className="inspector-header">
                  <h3>{activeNode.label}</h3>
                  <span className="paper-pill" data-layer={classifyNode(activeNode).layer}>
                    {classifyNode(activeNode).tag} · {nodeStatusShort[activeNode.status] || 'Recorded'}
                  </span>
                </div>
                <p>{descriptions[activeNode.kind] || (activeNode.count ? activeNode.count + ' source records in this layer.' : 'Inspect the recorded source and its relationships.')}</p>
                {(incomingNodes.length > 0 || outgoingNodes.length > 0) && (
                  <div className="inspector-trace">
                    {incomingNodes.length > 0 && (
                      <div>
                        <span className="paper-muted">From:</span>{' '}
                        {incomingNodes.map(prev => (
                          <button type="button" key={prev.id} className="trace-hop-btn" onClick={() => inspectNode(prev)}>
                            ← {prev.label}
                          </button>
                        ))}
                      </div>
                    )}
                    {outgoingNodes.length > 0 && (
                      <div>
                        <span className="paper-muted">Next:</span>{' '}
                        {outgoingNodes.map(next => (
                          <button type="button" key={next.id} className="trace-hop-btn" onClick={() => inspectNode(next)}>
                            {next.label} →
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {(activeNode.examples || [activeNode]).map(n => <div className="source-origin" key={n.id}>
                  <span>{label(n.kind)} · {edgeStatusMarker[n.status] || n.status || 'Status unavailable'}</span>
                  {n.location?.path && <code>{n.location.path}:{n.location.startLine}</code>}
                  {sourceLink(n.id)}
                </div>)}
              </> : activeEdge ? <>
                <h3>{label(activeEdge.type)}</h3>
                <p>{edgeStatusMarker[activeEdge.status] || activeEdge.status} · {activeEdge.count || 1} source link(s)</p>
                {[...new Set([relationship.from, relationship.to])].map((ref, index) => <div className="source-origin" key={ref}>
                  <strong>{index === 0 ? 'From source' : 'To source'}</strong>{sourceLink(ref)}
                </div>)}
              </> : <p>Choose a source or relationship to inspect its evidence.</p>}
            </section>
          </div>
          <details open={data.edges.length <= 12}><summary>Textual relationship summary ({data.edges.length})</summary>
            <ul className="viz-rel-list">{data.edges.map((e, i) => <li className="viz-rel-item" key={i}><button type="button" onClick={() => select(e)}>
              <span>{data.nodes.find(n => n.id === e.from)?.label} → {data.nodes.find(n => n.id === e.to)?.label} · <strong>{label(e.type)}</strong></span>
              <span>{edgeStatusMarker[e.status] || e.status}</span></button></li>)}</ul>
          </details>
          {mode !== 'architecture' && <Pager page={page} total={Math.max(data.total, data.stepCount)} size={16} change={v => { setPage(v); select(null) }} />}
        </>}
  </section>
}
