/**
 * src/components/Dashboard/ProjectBlueprintPanel.jsx
 * Deterministic MERN/MEAN Project Blueprint Explorer & Stitched Feature Flow Visualizer
 */
import { useState, useEffect } from 'react'
import {
  Database,
  Route,
  Cpu,
  Layout,
  Workflow,
  ArrowRight,
  CheckCircle2,
  XCircle,
  Code2,
  X
} from 'lucide-react'
import Editor from '../LocalCodeEditor'
import DependencyGraph from '../DependencyGraph/DependencyGraph.jsx'
import { sanitizePath } from '../../api/index.js'
import { ARCH_LAYERS } from '../../constants/designTokens.js'

const METHOD_BADGE = {
  GET: 'bg-[#10b981]/10 text-[#10b981] border-[#10b981]/30',
  POST: 'bg-[#38bdf8]/10 text-[#38bdf8] border-[#38bdf8]/30',
  PUT: 'bg-[#f59e0b]/10 text-[#f59e0b] border-[#f59e0b]/30',
  PATCH: 'bg-[#f59e0b]/10 text-[#f59e0b] border-[#f59e0b]/30',
  DELETE: 'bg-[#f43f5e]/10 text-[#f43f5e] border-[#f43f5e]/30',
  USE: 'bg-[#27272a] text-[#a1a1aa] border-[#3f3f46]'
}

export default function ProjectBlueprintPanel({ report }) {
  const [inventoryTab, setInventoryTab] = useState('models')
  const [inspectedController, setInspectedController] = useState(null)

  useEffect(() => {
    if (!inspectedController) return
    const onKey = (e) => {
      if (e.key === 'Escape') setInspectedController(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [inspectedController])

  const isOutOfScope =
    report?.rubricEvaluation?.status === 'out_of_scope' ||
    report?.mastermindVerdict?.executiveVerdict?.primaryRiskCategory === 'STACK_OUT_OF_SCOPE' ||
    !report?.projectBlueprint

  if (isOutOfScope) {
    return null
  }

  const blueprint = report?.projectBlueprint || {}
  const stack = blueprint.stackProfile || {}
  const counts = blueprint.summaryCounts || {}
  const models = blueprint.models || []
  const routes = blueprint.routes || []
  const controllers = blueprint.controllers || []
  const frontendPages = blueprint.frontendPages || []
  const featureFlows = blueprint.featureFlows || []

  const inventoryTabs = [
    { id: 'models', label: 'Database Models', count: models.length, icon: Database },
    { id: 'routes', label: 'API Routes', count: routes.length, icon: Route },
    { id: 'controllers', label: 'Controllers', count: controllers.length, icon: Cpu },
    { id: 'pages', label: 'Frontend Pages', count: frontendPages.length, icon: Layout }
  ]

  return (
    <div className="space-y-6">
      {/* ── 1. Stack Profile & Inventory Counts Strip ── */}
      <div className="bg-[#18181b] border border-[#27272a] rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-[#fafafa] tracking-tight">
              System Architecture Blueprint
            </h3>
            <p className="text-xs text-[#71717a] mt-0.5">
              Deterministic Babel AST extraction of schemas, routes, controllers, and end-to-end feature flows.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2.5 py-1 rounded-md text-xs font-mono font-semibold bg-[#6366f1]/15 text-[#a5b4fc] border border-[#6366f1]/30">
              {stack.frameworkType || 'Full-Stack-JS'}
            </span>
            {stack.realtime && (
              <span className="px-2.5 py-1 rounded-md text-xs font-mono bg-[#38bdf8]/10 text-[#38bdf8] border border-[#38bdf8]/30">
                Real-Time Enabled
              </span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {[
            { label: 'Frontend', value: stack.frontendFramework || 'None' },
            { label: 'Backend', value: stack.backendFramework || 'None' },
            { label: 'Database', value: stack.database || 'None' },
            { label: 'State Mgmt', value: stack.stateManagement?.length ? stack.stateManagement.join(', ') : 'Local State' },
            { label: 'Auth Pattern', value: stack.authMechanisms?.length ? stack.authMechanisms.join(', ') : 'None Detected' },
            {
              label: 'Files Audited',
              value: counts.totalFiles ?? report?.totalFilesScanned ?? 0
            }
          ].map((item) => (
            <div key={item.label} className="bg-[#111114] border border-[#27272a] rounded-lg px-3.5 py-2.5 min-w-0">
              <div className="text-[10px] uppercase tracking-wider text-[#71717a] truncate">{item.label}</div>
              <div className="text-xs font-mono font-medium text-[#fafafa] mt-1 truncate" title={String(item.value)}>
                {item.value}
              </div>
            </div>
          ))}
        </div>

        {/* Summary Count Chips */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {[
            { label: 'Models', value: counts.modelsCount ?? models.length, color: ARCH_LAYERS.model.hex },
            { label: 'API Routes', value: counts.routesCount ?? routes.length, color: ARCH_LAYERS.route.hex },
            { label: 'Controllers', value: counts.controllersCount ?? controllers.length, color: ARCH_LAYERS.controller.hex },
            { label: 'UI Pages / Modules', value: counts.pagesCount ?? frontendPages.length, color: ARCH_LAYERS.page.hex },
            { label: 'Tests', value: counts.testFiles ?? 0, color: '#10b981' },
            { label: 'Feature Flows', value: counts.featureFlowsCount ?? featureFlows.length, color: ARCH_LAYERS.state.hex }
          ].map((chip) => (
            <span
              key={chip.label}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#111114] border border-[#27272a] text-xs font-mono text-[#a1a1aa]"
            >
              <span className="w-2 h-2 rounded-sm shrink-0" style={{ backgroundColor: chip.color }} />
              <strong className="text-[#fafafa]">{chip.value}</strong> {chip.label}
            </span>
          ))}
        </div>
      </div>

      {/* ── 2. End-to-End Feature Flows (Hero Section) ── */}
      <div className="bg-[#18181b] border border-[#27272a] rounded-xl p-5">
        <div className="flex items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#111114] border border-[#27272a] flex items-center justify-center shrink-0">
              <Workflow className="w-4 h-4 text-[#38bdf8]" />
            </div>
            <div>
              <h4 className="text-sm font-semibold text-[#fafafa]">End-to-End Feature Flows</h4>
              <p className="text-xs text-[#71717a]">
                Stitched execution chains from frontend triggers to database collections
              </p>
            </div>
          </div>
          <span className="text-xs font-mono text-[#71717a]">
            {featureFlows.length} {featureFlows.length === 1 ? 'flow' : 'flows'} stitched
          </span>
        </div>

        {featureFlows.length === 0 ? (
          <div className="py-8 px-4 rounded-lg bg-[#111114] border border-[#27272a] text-center text-xs text-[#71717a]">
            No multi-layer feature flows were stitched from the scanned codebase structure.
          </div>
        ) : (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {featureFlows.map((flow, idx) => (
              <div
                key={`${flow.featureName}-${idx}`}
                className="p-4 rounded-xl bg-[#111114] border border-[#27272a] hover:border-[#3f3f46] transition-colors space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-[#fafafa]">{flow.featureName || `Feature Flow ${idx + 1}`}</span>
                  <span className="text-[11px] font-mono text-[#71717a]">E2E Trace</span>
                </div>

                {/* Wrapping chain: UI (Sky) -> API (Indigo) -> Guard/Ctrl (Violet) -> DB (Amber) */}
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
                  <span className={`px-2 py-1 rounded border ${ARCH_LAYERS.page.bgClass} ${ARCH_LAYERS.page.borderClass} ${ARCH_LAYERS.page.textClass}`}>
                    UI: {flow.frontendFiles?.length ? flow.frontendFiles.map((f) => sanitizePath(f).split('/').pop()).slice(0, 2).join(', ') : 'Client / API Caller'}
                  </span>
                  <ArrowRight className="w-3 h-3 text-[#71717a] shrink-0" />
                  <span className={`px-2 py-1 rounded border ${ARCH_LAYERS.route.bgClass} ${ARCH_LAYERS.route.borderClass} text-[#a5b4fc]`}>
                    API: {flow.endpoints?.length ? flow.endpoints.slice(0, 2).join(', ') : 'Direct Call'}
                  </span>
                  {flow.middlewares?.length > 0 && (
                    <>
                      <ArrowRight className="w-3 h-3 text-[#71717a] shrink-0" />
                      <span className={`px-2 py-1 rounded border ${ARCH_LAYERS.controller.bgClass} ${ARCH_LAYERS.controller.borderClass} ${ARCH_LAYERS.controller.textClass}`}>
                        Guard: {flow.middlewares.slice(0, 2).join(', ')}
                      </span>
                    </>
                  )}
                  <ArrowRight className="w-3 h-3 text-[#71717a] shrink-0" />
                  <span className={`px-2 py-1 rounded border ${ARCH_LAYERS.controller.bgClass} ${ARCH_LAYERS.controller.borderClass} text-[#d8b4fe]`}>
                    Ctrl: {flow.controllers?.length ? flow.controllers.slice(0, 2).join(', ') : 'Inline Handler'}
                  </span>
                  <ArrowRight className="w-3 h-3 text-[#71717a] shrink-0" />
                  <span className={`px-2 py-1 rounded border ${ARCH_LAYERS.model.bgClass} ${ARCH_LAYERS.model.borderClass} ${ARCH_LAYERS.model.textClass}`}>
                    DB: {flow.models?.length ? flow.models.join(', ') : 'Stateless'}
                  </span>
                </div>

                {flow.summary && (
                  <p className="text-xs text-[#a1a1aa] leading-relaxed">
                    {flow.summary}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ── 3. Interactive Architecture Inventory ── */}
      <div className="bg-[#18181b] border border-[#27272a] rounded-xl overflow-hidden">
        <div className="px-5 pt-4 border-b border-[#27272a] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 overflow-x-auto pb-px">
            {inventoryTabs.map((tab) => {
              const Icon = tab.icon
              const isActive = inventoryTab === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setInventoryTab(tab.id)}
                  className={`flex items-center gap-2 px-3.5 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                    isActive
                      ? 'border-[#6366f1] text-[#fafafa]'
                      : 'border-transparent text-[#a1a1aa] hover:text-[#fafafa]'
                  }`}
                >
                  <Icon className={`w-3.5 h-3.5 ${isActive ? 'text-[#6366f1]' : 'text-[#71717a]'}`} />
                  <span>{tab.label}</span>
                  <span className="px-1.5 py-0.5 rounded bg-[#111114] border border-[#27272a] text-[10px] font-mono text-[#a1a1aa]">
                    {tab.count}
                  </span>
                </button>
              )
            })}
          </div>
        </div>

        <div className="p-5 overflow-x-auto">
          {inventoryTab === 'models' && (
            models.length === 0 ? (
              <p className="text-xs text-[#71717a] py-6 text-center">No Mongoose or ORM schemas detected.</p>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#27272a] text-[#71717a] uppercase text-[10px] tracking-wider">
                  <tr>
                    <th className="py-2.5 pr-4">Model</th>
                    <th className="py-2.5 pr-4">Schema Fields</th>
                    <th className="py-2.5 pr-4">References</th>
                    <th className="py-2.5 pr-4">Timestamps</th>
                    <th className="py-2.5">Source File</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#27272a]">
                  {models.map((m, idx) => (
                    <tr key={idx} className="hover:bg-[#111114]">
                      <td className="py-3 pr-4 font-mono font-semibold text-amber-400 whitespace-nowrap">{m.name}</td>
                      <td className="py-3 pr-4 text-[#a1a1aa] font-mono max-w-md">
                        {m.fields?.length ? m.fields.join(', ') : '—'}
                      </td>
                      <td className="py-3 pr-4 text-[#fafafa] font-mono">
                        {m.references?.length ? m.references.join(', ') : 'None'}
                      </td>
                      <td className="py-3 pr-4">
                        {m.hasTimestamps ? (
                          <span className="inline-flex items-center gap-1 text-[#10b981] text-[11px]">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Yes
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[#71717a] text-[11px]">
                            <XCircle className="w-3.5 h-3.5" /> No
                          </span>
                        )}
                      </td>
                      <td className="py-3 font-mono text-[#71717a] whitespace-nowrap">{sanitizePath(m.file)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          )}

          {inventoryTab === 'routes' && (
            routes.length === 0 ? (
              <p className="text-xs text-[#71717a] py-6 text-center">No HTTP endpoints extracted.</p>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#27272a] text-[#71717a] uppercase text-[10px] tracking-wider">
                  <tr>
                    <th className="py-2.5 pr-4">Method</th>
                    <th className="py-2.5 pr-4">Mounted Path</th>
                    <th className="py-2.5 pr-4">Middleware Chain</th>
                    <th className="py-2.5 pr-4">Handler</th>
                    <th className="py-2.5">Source File</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#27272a]">
                  {routes.map((r, idx) => {
                    const method = (r.method || 'GET').toUpperCase()
                    const badgeCls = METHOD_BADGE[method] || METHOD_BADGE.USE
                    return (
                      <tr key={idx} className="hover:bg-[#111114]">
                        <td className="py-3 pr-4">
                          <span className={`px-2 py-0.5 rounded border text-[10px] font-mono font-semibold ${badgeCls}`}>
                            {method}
                          </span>
                        </td>
                        <td className="py-3 pr-4 font-mono text-[#fafafa] whitespace-nowrap">{r.path}</td>
                        <td className="py-3 pr-4 font-mono text-purple-300">
                          {r.middlewares?.length ? r.middlewares.join(' -> ') : 'Public / None'}
                        </td>
                        <td className="py-3 pr-4 font-mono text-purple-400">{r.handlerName || 'inline'}</td>
                        <td className="py-3 font-mono text-[#71717a] whitespace-nowrap">{sanitizePath(r.file)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )
          )}

          {inventoryTab === 'controllers' && (
            controllers.length === 0 ? (
              <p className="text-xs text-[#71717a] py-6 text-center">No controller handlers extracted.</p>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#27272a] text-[#71717a] uppercase text-[10px] tracking-wider">
                  <tr>
                    <th className="py-2.5 pr-4">Controller / Handler</th>
                    <th className="py-2.5 pr-4">Safety</th>
                    <th className="py-2.5 pr-4">Models Used</th>
                    <th className="py-2.5 pr-4">HTTP Statuses</th>
                    <th className="py-2.5 text-right">Source</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#27272a]">
                  {controllers.map((c, idx) => (
                    <tr key={idx} className="hover:bg-[#111114]">
                      <td className="py-3 pr-4">
                        <div className="font-mono font-semibold text-[#fafafa]">{c.name}()</div>
                        <div className="font-mono text-[11px] text-[#71717a]">{sanitizePath(c.file)}</div>
                      </td>
                      <td className="py-3 pr-4">
                        <div className="flex flex-wrap gap-1.5">
                          <span className="px-2 py-0.5 rounded bg-[#111114] border border-[#27272a] font-mono text-[10px] text-[#a1a1aa]">
                            {c.isAsync ? 'async' : 'sync'}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded border font-mono text-[10px] ${
                              c.hasTryCatch
                                ? 'bg-[#10b981]/10 border-[#10b981]/30 text-[#10b981]'
                                : 'bg-[#f59e0b]/10 border-[#f59e0b]/30 text-[#f59e0b]'
                            }`}
                          >
                            {c.hasTryCatch ? 'try/catch' : 'no try/catch'}
                          </span>
                        </div>
                      </td>
                      <td className="py-3 pr-4 font-mono text-[#10b981]">
                        {c.modelsReferenced?.length ? c.modelsReferenced.join(', ') : '—'}
                      </td>
                      <td className="py-3 pr-4 font-mono text-[#a1a1aa]">
                        {c.httpStatusCodes?.length ? c.httpStatusCodes.join(', ') : '—'}
                      </td>
                      <td className="py-3 text-right">
                        {c.snippet ? (
                          <button
                            type="button"
                            onClick={() => setInspectedController(c)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#111114] border border-[#27272a] hover:border-[#6366f1] text-[#fafafa] text-[11px] font-medium transition-colors"
                          >
                            <Code2 className="w-3.5 h-3.5 text-[#6366f1]" /> View Snippet
                          </button>
                        ) : (
                          <span className="text-[#71717a] text-[11px]">No snippet</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          )}

          {inventoryTab === 'pages' && (
            frontendPages.length === 0 ? (
              <p className="text-xs text-[#71717a] py-6 text-center">No frontend views or state slices extracted.</p>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#27272a] text-[#71717a] uppercase text-[10px] tracking-wider">
                  <tr>
                    <th className="py-2.5 pr-4">Component / Module</th>
                    <th className="py-2.5 pr-4">Kind</th>
                    <th className="py-2.5 pr-4">Hooks / Decorators</th>
                    <th className="py-2.5 pr-4">API Calls</th>
                    <th className="py-2.5">Source File</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#27272a]">
                  {frontendPages.map((p, idx) => {
                    const isStateLayer = p.kind === 'state-slice' || p.kind === 'service'
                    const badgeStyle = isStateLayer
                      ? `${ARCH_LAYERS.state.bgClass} ${ARCH_LAYERS.state.borderClass} ${ARCH_LAYERS.state.textClass}`
                      : `${ARCH_LAYERS.page.bgClass} ${ARCH_LAYERS.page.borderClass} ${ARCH_LAYERS.page.textClass}`
                    return (
                    <tr key={idx} className="hover:bg-[#111114]">
                      <td className="py-3 pr-4 font-mono font-semibold text-[#fafafa]">{p.name}</td>
                      <td className="py-3 pr-4">
                        <span className={`px-2 py-0.5 rounded border font-mono text-[10px] ${badgeStyle}`}>
                          {p.kind}
                        </span>
                      </td>
                      <td className="py-3 pr-4 font-mono text-[#a1a1aa]">
                        {p.hooksOrDecorators?.length ? p.hooksOrDecorators.slice(0, 4).join(', ') : '—'}
                      </td>
                      <td className="py-3 pr-4 font-mono text-[#a5b4fc]">
                        {p.apiCalls?.length ? p.apiCalls.join(', ') : 'None'}
                      </td>
                      <td className="py-3 font-mono text-[#71717a] whitespace-nowrap">{sanitizePath(p.file)}</td>
                    </tr>
                    )
                  })}
                </tbody>
              </table>
            )
          )}
        </div>
      </div>

      {/* ── 4. Full-Width Interactive Module Dependency Map ── */}
      <div className="min-h-[520px] w-full">
        <DependencyGraph
          fileAnalyses={report?.fileAnalyses}
          dependencyGraph={report?.dependencyGraph}
          reportId={report?._id}
        />
      </div>

      {/* ── Controller Snippet Inspector Modal ── */}
      {inspectedController && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setInspectedController(null)}
          role="dialog"
          aria-modal="true"
          aria-label="Controller Source Snippet"
        >
          <div
            className="w-full max-w-3xl bg-[#18181b] border border-[#27272a] rounded-xl overflow-hidden flex flex-col max-h-[85vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-[#27272a] flex items-center justify-between gap-3 bg-[#111114]">
              <div className="min-w-0">
                <div className="text-sm font-mono font-semibold text-[#fafafa] truncate">
                  {inspectedController.name}()
                </div>
                <div className="text-xs font-mono text-[#71717a] truncate">
                  {sanitizePath(inspectedController.file)}
                  {inspectedController.lineStart ? ` · Lines ${inspectedController.lineStart}–${inspectedController.lineEnd}` : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setInspectedController(null)}
                className="p-1.5 rounded-lg text-[#a1a1aa] hover:text-[#fafafa] hover:bg-[#27272a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6366f1] transition-colors"
                aria-label="Close code snippet modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="h-[420px]">
              <Editor
                height="100%"
                language="javascript"
                theme="vs-dark"
                value={inspectedController.snippet || '// No snippet available'}
                options={{
                  readOnly: true,
                  minimap: { enabled: false },
                  fontSize: 12,
                  fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
                  scrollBeyondLastLine: false
                }}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
