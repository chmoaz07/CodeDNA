/**
 * src/pages/PublicReport/PublicReportPage.jsx
 * Public, no-login-required anonymized evaluation summary (/report/:slug)
 * Aligns cleanly with CodeDNA v2.0 (ISO/IEC 5055, Rubric, Blueprint counts, Ed25519).
 */
import { useEffect, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import {
  ShieldCheck,
  Brain,
  GitBranch,
  ArrowLeft,
  Lock,
  Share2,
  Check,
  Database,
  Route,
  Workflow,
  AlertTriangle,
  RotateCw
} from 'lucide-react'
import { fetchPublicReport, verifyPublicAuditSignature } from '../../api/index.js'
import BrandLogo from '../../components/BrandLogo.jsx'

export default function PublicReportPage() {
  const { slug } = useParams()
  const navigate = useNavigate()
  const [report, setReport] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [copied, setCopied] = useState(false)
  const [verifyingSeal, setVerifyingSeal] = useState(false)
  const [sealStatus, setSealStatus] = useState(null)

  useEffect(() => {
    fetchPublicReport(slug)
      .then((res) => setReport(res.data.report))
      .catch((err) => {
        setError(err.response?.data?.message || 'This public report is unavailable or revoked.')
      })
      .finally(() => setLoading(false))
  }, [slug])

  const copyLink = () => {
    navigator.clipboard.writeText(window.location.href).catch(() => {})
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-[#09090b] flex items-center justify-center">
        <div className="w-8 h-8 border-2 border-[#6366f1] border-t-transparent rounded-full animate-spin" />
      </div>
    )
  }

  if (error || !report) {
    return (
      <div className="min-h-screen bg-[#09090b] flex items-center justify-center px-6 text-center">
        <div className="max-w-md bg-[#18181b] border border-[#27272a] rounded-xl p-8 space-y-4">
          <Lock className="w-10 h-10 text-[#71717a] mx-auto" />
          <h1 className="text-lg font-semibold text-[#fafafa]">Public Report Unavailable</h1>
          <p className="text-xs text-[#a1a1aa]">{error}</p>
          <button
            type="button"
            onClick={() => navigate('/')}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#111114] border border-[#27272a] text-xs font-medium text-[#fafafa]"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to CodeDNA
          </button>
        </div>
      </div>
    )
  }

  const iso = report.iso5055Health || {}
  const rubric = report.rubricEvaluation || {}
  const blueprint = report.projectBlueprint || {}
  const stack = blueprint.stackProfile || {}
  const counts = blueprint.summaryCounts || {}
  const devComp = report.verifiedDeveloperCompetency || {}
  const ec = report.evidenceConfidence || {}
  const verdict = report.mastermindVerdict?.executiveVerdict

  const codeHealth = iso.overallScore ?? rubric.codeHealthScore ?? report.projectEngineeringQuality?.overallScore ?? null
  const finalGrade = rubric.status === 'finalized' ? rubric.finalScore : null
  const solo = devComp.soloSummary

  const dimensions = [
    { title: 'Code Structure & Cleanliness', weight: '40%', data: iso.maintainability },
    { title: 'Crash & Error Safety', weight: '30%', data: iso.reliability },
    { title: 'Security Hygiene', weight: '30%', data: iso.security }
  ]

  return (
    <div className="min-h-screen bg-[#09090b] text-[#fafafa] font-sans pb-16">
      <header className="relative z-30 border-b border-[#27272a] bg-[#09090b]/95">
        <div className="max-w-5xl mx-auto flex items-center justify-between px-6 h-14">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => navigate('/')}
              className="flex items-center gap-2 text-xs text-[#a1a1aa] hover:text-[#fafafa]"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <BrandLogo size="sm" />
            </button>
            <span className="text-[#3f3f46]">/</span>
            <span className="text-xs font-medium text-[#fafafa]">Public Audit Summary</span>
            <span className="px-2 py-0.5 rounded bg-[#18181b] border border-[#27272a] text-[10px] font-mono text-[#a1a1aa]">
              VERIFIED PUBLIC DOSSIER
            </span>
          </div>
          <button
            type="button"
            onClick={copyLink}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#18181b] border border-[#27272a] hover:border-[#3f3f46] text-xs font-medium text-[#fafafa]"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-[#10b981]" /> : <Share2 className="w-3.5 h-3.5" />}
            <span>{copied ? 'Link Copied' : 'Copy Link'}</span>
          </button>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-6 pt-8 space-y-6">
        {/* Title & Key Numbers */}
        <div className="bg-[#18181b] border border-[#27272a] rounded-xl p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 mb-1.5">
                <span className="px-2.5 py-0.5 rounded bg-[#38bdf8]/10 border border-[#38bdf8]/25 text-[11px] font-mono text-[#38bdf8]">
                  {stack.frameworkType || 'Full-Stack-JS'}
                </span>
                {report.auditSignature && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded bg-[#10b981]/10 border border-[#10b981]/25 text-[11px] font-mono text-[#10b981]">
                    <ShieldCheck className="w-3 h-3" /> Ed25519 Verified
                  </span>
                )}
              </div>
              <h1 className="text-xl font-semibold text-[#fafafa]">{report.submissionName}</h1>
              {(report.candidateInfo?.name || report.candidateInfo?.regNo) && (
                <div className="text-xs font-mono text-[#a5b4fc] mt-1">
                  Candidate: {report.candidateInfo?.name || 'Evaluated Student'}
                  {report.candidateInfo?.regNo ? ` (${report.candidateInfo.regNo})` : ''}
                </div>
              )}
              <p className="text-xs font-mono text-[#71717a] mt-1">
                {new Date(report.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                {report.provenance?.sourceType === 'git'
                  ? ` · Git (${report.provenance.commitCount ?? 0} commits)`
                  : ' · Archive Upload'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
            <div className="p-3.5 rounded-lg bg-[#111114] border border-[#27272a]">
              <div className="text-[11px] text-[#71717a]">ISO/IEC 5055 Health</div>
              <div className="text-2xl font-bold font-mono text-[#fafafa] mt-1">
                {codeHealth != null ? `${codeHealth}/100` : 'N/A'}
              </div>
            </div>
            <div className="p-3.5 rounded-lg bg-[#111114] border border-[#27272a]">
              <div className="text-[11px] text-[#71717a]">Viva Defense</div>
              <div className="text-lg font-semibold font-mono text-[#fafafa] mt-1">
                {rubric.vivaScore != null ? `${rubric.vivaScore}/100` : 'Pending'}
              </div>
              {solo?.level && <div className="text-[11px] text-[#a5b4fc] font-mono">SOLO L{solo.level}</div>}
            </div>
            <div className="p-3.5 rounded-lg bg-[#111114] border border-[#27272a]">
              <div className="text-[11px] text-[#71717a]">Composite Grade</div>
              <div className="text-2xl font-bold font-mono text-[#10b981] mt-1">
                {finalGrade != null ? `${finalGrade}/100` : 'Provisional'}
              </div>
            </div>
            <div className="p-3.5 rounded-lg bg-[#111114] border border-[#27272a]">
              <div className="text-[11px] text-[#71717a]">Confidence</div>
              <div className="text-2xl font-bold font-mono text-[#fafafa] mt-1">
                {ec.score != null ? `${ec.score}%` : 'N/A'}
              </div>
            </div>
          </div>
        </div>

        {rubric.status === 'out_of_scope' || verdict?.primaryRiskCategory === 'STACK_OUT_OF_SCOPE' ? (
          <div className="bg-[#18181b] border border-amber-500/35 rounded-xl p-5 flex items-start gap-4">
            <div className="w-10 h-10 rounded-lg bg-amber-500/10 border border-amber-500/30 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5 text-amber-400" />
            </div>
            <div className="space-y-1.5 min-w-0">
              <div className="text-sm font-semibold text-[#fafafa]">
                Unsupported Technology Stack — Deep Scan Skipped
              </div>
              <p className="text-xs text-[#a1a1aa] leading-relaxed">
                CodeDNA v2.0 evaluates full-stack JavaScript and TypeScript architectures (MERN, MEAN, Express, React, Next.js). ISO/IEC 5055 scoring, Project Blueprint extraction, and Viva metrics are disabled for out-of-scope archives.
              </p>
            </div>
          </div>
        ) : (
          <>
            {/* ISO/IEC 5055 Cards */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              {dimensions.map((d) => (
                <div key={d.title} className="bg-[#18181b] border border-[#27272a] rounded-xl p-5 space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-[#fafafa]">{d.title}</span>
                    <span className="font-mono text-[#71717a]">{d.weight}</span>
                  </div>
                  <div className="text-2xl font-bold font-mono text-[#fafafa]">
                    {d.data?.score != null ? `${d.data.score}/100` : 'N/A'}{' '}
                    {d.data?.grade && <span className="text-xs text-[#38bdf8]">({d.data.grade})</span>}
                  </div>
                  <p className="text-xs text-[#a1a1aa] leading-relaxed">
                    {d.data?.plainEnglishSummary || 'No AST metrics recorded.'}
                  </p>
                </div>
              ))}
            </div>

            {/* Blueprint High-Level Summary */}
            <div className="bg-[#18181b] border border-[#27272a] rounded-xl p-5 space-y-4">
              <h2 className="text-sm font-semibold text-[#fafafa]">Architecture Summary</h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs font-mono">
                <div className="p-3 rounded-lg bg-[#111114] border border-[#27272a] flex items-center gap-2">
                  <Database className="w-4 h-4 text-[#10b981]" />
                  <span>{counts.modelsCount ?? blueprint.models?.length ?? 0} Database Models</span>
                </div>
                <div className="p-3 rounded-lg bg-[#111114] border border-[#27272a] flex items-center gap-2">
                  <Route className="w-4 h-4 text-[#38bdf8]" />
                  <span>{counts.routesCount ?? blueprint.routes?.length ?? 0} API Endpoints</span>
                </div>
                <div className="p-3 rounded-lg bg-[#111114] border border-[#27272a] flex items-center gap-2">
                  <Workflow className="w-4 h-4 text-[#6366f1]" />
                  <span>{counts.featureFlowsCount ?? blueprint.featureFlows?.length ?? 0} Feature Flows</span>
                </div>
              </div>
            </div>
          </>
        )}

        {/* Executive XAI Review */}
        {verdict && (
          <div className="bg-[#18181b] border border-[#27272a] rounded-xl p-5 space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-medium text-[#a5b4fc]">
              <Brain className="w-4 h-4" />
              <span>Executive XAI Review ({report.mastermindVerdict?.modelUsed || 'Fallback'})</span>
            </div>
            <div className="text-base font-semibold text-[#fafafa]">{verdict.headline}</div>
            <p className="text-xs sm:text-sm text-[#a1a1aa] leading-relaxed">{verdict.summaryNarrative}</p>
          </div>
        )}

        {/* Provenance & Live Seal Verification */}
        <div className="bg-[#18181b] border border-[#27272a] rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4 text-xs font-mono text-[#71717a]">
            <span className="inline-flex items-center gap-1.5">
              <GitBranch className="w-3.5 h-3.5" />
              Source: {report.provenance?.evidenceConfidence?.status || 'Archive Upload'}
            </span>
            <div className="flex flex-wrap items-center gap-3">
              {report.auditSignature && (
                <span className="truncate max-w-sm">Ed25519 Seal: {report.auditSignature}</span>
              )}
              <button
                type="button"
                disabled={verifyingSeal}
                onClick={async () => {
                  setVerifyingSeal(true)
                  try {
                    const { data } = await verifyPublicAuditSignature(slug)
                    setSealStatus(data)
                  } catch (err) {
                    setSealStatus({
                      verified: false,
                      reason: err.response?.data?.message || 'Verification failed.'
                    })
                  } finally {
                    setVerifyingSeal(false)
                  }
                }}
                aria-label="Verify Cryptographic Seal"
                className="px-3 py-1.5 rounded-lg bg-[#111114] border border-[#27272a] hover:border-[#3f3f46] text-xs font-sans font-medium text-[#fafafa] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6366f1] inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                {verifyingSeal ? <RotateCw className="w-3.5 h-3.5 animate-spin text-[#6366f1]" /> : <ShieldCheck className="w-3.5 h-3.5 text-[#10b981]" />}
                <span>Verify Cryptographic Seal</span>
              </button>
            </div>
          </div>

          {sealStatus && (
            <div
              className={`p-3 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-2 ${
                sealStatus.verified
                  ? 'bg-[#10b981]/10 border-[#10b981]/30 text-[#10b981]'
                  : 'bg-[#ef4444]/10 border-[#ef4444]/30 text-[#ef4444]'
              }`}
            >
              <span className="inline-flex items-center gap-2 font-medium">
                {sealStatus.verified ? <ShieldCheck className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
                {sealStatus.verified
                  ? 'Ed25519 Signature Valid — Report Unmodified Since Signing'
                  : 'Signature Mismatch — Document Modified After Signing'}
              </span>
              <span className="font-mono text-[11px] opacity-90">
                {sealStatus.verified && sealStatus.verifiedAt
                  ? `Verified ${new Date(sealStatus.verifiedAt).toLocaleTimeString()}`
                  : sealStatus.reason}
              </span>
            </div>
          )}
        </div>
      </main>
    </div>
  )
}
