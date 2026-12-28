/**
 * src/components/ProvenanceCard.jsx
 * Chain-of-Custody, Git Provenance & Live Ed25519 Seal Verification Card
 */
import { useState, useEffect } from 'react'
import {
  ShieldCheck,
  GitBranch,
  ShieldAlert,
  Copy,
  CheckCheck,
  Lock,
  RotateCw,
  AlertTriangle
} from 'lucide-react'
import { verifyAuditSignature } from '../api/index.js'

const TruncatedHash = ({ hash, label }) => {
  const [copied, setCopied] = useState(false)
  if (!hash) return null

  const truncated = hash.length > 20 ? `${hash.slice(0, 10)}...${hash.slice(-10)}` : hash

  const handleCopy = () => {
    navigator.clipboard.writeText(hash).catch(() => {})
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <div className="flex items-center gap-2 mt-1 min-w-0">
      <code className="text-xs font-mono text-[#a5b4fc] bg-[#111114] px-2.5 py-1.5 rounded-md border border-[#27272a] truncate flex-1 min-w-0">
        {truncated}
      </code>
      <button
        type="button"
        onClick={handleCopy}
        title={`Copy full ${label}`}
        aria-label={`Copy full ${label}`}
        className="p-1.5 rounded-md bg-[#111114] border border-[#27272a] text-[#a1a1aa] hover:text-[#fafafa] hover:border-[#3f3f46] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6366f1] transition-colors shrink-0"
      >
        {copied ? <CheckCheck className="w-3.5 h-3.5 text-[#10b981]" /> : <Copy className="w-3.5 h-3.5" />}
      </button>
    </div>
  )
}

export default function ProvenanceCard({
  reportId = null,
  candidateInfo = null,
  provenance,
  auditSignature,
  submissionArchiveHash
}) {
  const [verifying, setVerifying] = useState(false)
  const [verifyResult, setVerifyResult] = useState(null)

  useEffect(() => {
    setVerifyResult(null)
  }, [reportId, auditSignature])

  if (!provenance && !auditSignature && !submissionArchiveHash) return null

  const { status, explanation } = provenance?.evidenceConfidence || {}
  const isGit = provenance?.sourceType === 'git'
  const hasCandidateGitEmail = Boolean(candidateInfo?.email && candidateInfo.email.trim())

  const displayExplanation =
    isGit && status === 'Repository History Observed' && !hasCandidateGitEmail
      ? 'Git repository commit history verified; enter candidate Git email at upload for automatic author-email matching.'
      : explanation

  let StatusIcon = ShieldAlert
  let statusBadge = 'bg-[#27272a] border-[#3f3f46] text-[#a1a1aa]'

  if (status === 'Repository History Observed') {
    StatusIcon = GitBranch
    statusBadge = hasCandidateGitEmail
      ? 'bg-[#f59e0b]/10 border-[#f59e0b]/30 text-[#f59e0b]'
      : 'bg-[#6366f1]/10 border-[#6366f1]/30 text-[#a5b4fc]'
  } else if (status === 'Provider Identity Matched') {
    StatusIcon = ShieldCheck
    statusBadge = 'bg-[#38bdf8]/10 border-[#38bdf8]/30 text-[#38bdf8]'
  } else if (status === 'Candidate Authorship Verified') {
    StatusIcon = ShieldCheck
    statusBadge = 'bg-[#10b981]/10 border-[#10b981]/30 text-[#10b981]'
  }

  const handleVerifySeal = async () => {
    if (!reportId || verifying) return
    setVerifying(true)
    try {
      const { data } = await verifyAuditSignature(reportId)
      setVerifyResult(data)
    } catch (err) {
      setVerifyResult({
        verified: false,
        algorithm: 'Ed25519',
        verifiedAt: new Date().toISOString(),
        reason: err.response?.data?.message || 'Verification request failed.'
      })
    } finally {
      setVerifying(false)
    }
  }

  return (
    <div className="bg-[#18181b] border border-[#27272a] rounded-xl overflow-hidden">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-[#27272a] bg-[#111114]">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-[#18181b] border border-[#27272a] flex items-center justify-center shrink-0">
            <Lock className="w-4 h-4 text-[#10b981]" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-[#fafafa] tracking-tight truncate">
              Chain of Custody & Integrity Seal
            </h3>
            <p className="text-[11px] text-[#71717a] font-mono truncate">
              Ed25519 Cryptographic Signature &amp; Source Provenance
              {(candidateInfo?.name || candidateInfo?.regNo) && (
                <span className="text-[#a1a1aa]">
                  {' '}· Candidate: {candidateInfo?.name || 'Assigned'}
                  {candidateInfo?.regNo ? ` · ${candidateInfo.regNo}` : ''}
                </span>
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {status && (
            <div className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium border ${statusBadge}`}>
              <StatusIcon className="w-3.5 h-3.5 shrink-0" />
              <span>{status}</span>
            </div>
          )}

          {reportId && (
            <button
              type="button"
              onClick={handleVerifySeal}
              disabled={verifying}
              aria-label="Verify Cryptographic Seal"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#18181b] border border-[#27272a] hover:border-[#3f3f46] text-xs font-medium text-[#fafafa] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6366f1] transition-colors disabled:opacity-50"
            >
              {verifying ? (
                <RotateCw className="w-3.5 h-3.5 animate-spin text-[#6366f1]" />
              ) : (
                <ShieldCheck className="w-3.5 h-3.5 text-[#10b981]" />
              )}
              <span>{verifying ? 'Verifying Seal...' : 'Verify Cryptographic Seal'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Live Seal Verification Banner */}
      {verifyResult && (
        <div
          className={`mx-5 mt-5 p-3.5 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-2 ${
            verifyResult.verified
              ? 'bg-[#10b981]/10 border-[#10b981]/30 text-[#10b981]'
              : 'bg-[#ef4444]/10 border-[#ef4444]/30 text-[#ef4444]'
          }`}
        >
          <div className="flex items-center gap-2 font-medium min-w-0">
            {verifyResult.verified ? (
              <ShieldCheck className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>
              {verifyResult.verified
                ? 'Ed25519 Signature Valid — Report Unmodified Since Signing'
                : 'Signature Mismatch — Document Modified After Signing'}
            </span>
          </div>
          <div className="font-mono text-[11px] opacity-90">
            {verifyResult.verified && verifyResult.verifiedAt
              ? `Verified ${new Date(verifyResult.verifiedAt).toLocaleTimeString()} · ${verifyResult.signedFields?.length || 14} canonical fields`
              : verifyResult.reason}
          </div>
        </div>
      )}

      {/* 3-Column Clean Responsive Metadata Grid */}
      <div className="p-5 grid grid-cols-1 md:grid-cols-3 gap-5">
        <div className="flex flex-col gap-1 min-w-0">
          <span className="text-[11px] font-mono uppercase tracking-wider text-[#71717a]">
            Ed25519 Audit Signature
          </span>
          {auditSignature ? (
            <TruncatedHash hash={auditSignature} label="audit signature" />
          ) : (
            <span className="text-xs text-[#71717a] font-mono mt-1">Not signed</span>
          )}
        </div>

        <div className="flex flex-col gap-1 min-w-0">
          <span className="text-[11px] font-mono uppercase tracking-wider text-[#71717a]">
            {isGit ? 'Repository Commit Snapshot' : 'SHA-256 Archive Hash'}
          </span>
          {submissionArchiveHash ? (
            <TruncatedHash hash={submissionArchiveHash} label="archive hash" />
          ) : (
            <span className="text-xs text-[#71717a] font-mono mt-1">Unavailable</span>
          )}
        </div>

        <div className="flex flex-col gap-1 min-w-0">
          <span className="text-[11px] font-mono uppercase tracking-wider text-[#71717a]">
            Development Activity
          </span>
          {isGit ? (
            <div className="mt-1 space-y-1 text-xs font-mono text-[#fafafa]">
              <div className="flex flex-wrap items-center gap-2 text-[#38bdf8]">
                <GitBranch className="w-3.5 h-3.5 shrink-0" />
                <span>{provenance.commitCount ?? 0} commits</span>
                <span className="text-[#71717a]">·</span>
                <span>{provenance.activeDevelopmentDays ?? 0} active days</span>
              </div>
              {provenance.branch && (
                <div className="text-[11px] text-[#a1a1aa] truncate">
                  Branch: {provenance.branch}
                </div>
              )}
            </div>
          ) : (
            <div className="mt-1 text-xs font-mono text-[#a1a1aa]">
              ZIP Archive Upload (no .git history attached)
            </div>
          )}
          {displayExplanation && (
            <p className="text-[11px] text-[#71717a] leading-relaxed mt-1">
              {displayExplanation}
            </p>
          )}
        </div>
      </div>

      {/* Commit Authorship Table (Git submissions) */}
      {isGit && provenance?.authorship?.length > 0 && (
        <div className="border-t border-[#27272a] px-5 pb-5 pt-4">
          <p className="text-[11px] font-mono uppercase tracking-wider text-[#71717a] mb-3">
            Git Commit Author Distribution
          </p>
          <div className="overflow-x-auto rounded-lg border border-[#27272a]">
            <table className="w-full text-left text-xs font-mono">
              <thead className="bg-[#111114] text-[#71717a] border-b border-[#27272a]">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Author</th>
                  <th className="px-4 py-2.5 font-medium text-right">Commits</th>
                  <th className="px-4 py-2.5 font-medium text-right text-[#10b981]">+Added</th>
                  <th className="px-4 py-2.5 font-medium text-right text-[#ef4444]">-Deleted</th>
                  <th className="px-4 py-2.5 font-medium text-center">Identity</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#27272a]">
                {provenance.authorship.map((a, i) => (
                  <tr key={i} className="hover:bg-[#111114]">
                    <td className="px-4 py-2.5 text-[#fafafa] truncate max-w-[220px]">
                      {a.email || a.author || 'Unknown'}
                    </td>
                    <td className="px-4 py-2.5 text-right text-[#fafafa]">{a.commitCount ?? 0}</td>
                    <td className="px-4 py-2.5 text-right text-[#10b981]">+{a.additions ?? 0}</td>
                    <td className="px-4 py-2.5 text-right text-[#ef4444]">-{a.deletions ?? 0}</td>
                    <td className="px-4 py-2.5 text-center">
                      {a.isVerified ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] bg-[#10b981]/10 text-[#10b981] border border-[#10b981]/30">
                          <ShieldCheck className="w-3 h-3" /> Matched
                        </span>
                      ) : (
                        <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] bg-[#27272a] text-[#a1a1aa] border border-[#3f3f46]">
                          Observed
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
