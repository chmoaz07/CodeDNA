const statuses = {
  PARTIAL: 'Automatic evaluation was incomplete. Available recommendations are saved.',
  COMPLETE: 'Automatic evaluation finished. Review the recommendations before approving.',
  QUEUED: 'Evaluating eligible responses with AI. You can leave this screen and return.',
}

const reasonMessages = {
  AUTHORIZATION_REVOKED: 'AI processing consent was withdrawn for this project. Review the saved answers manually.',
  PARTICIPANT_DECLINED_AI: 'The participant declined AI answer processing at the viva session notice. Review the saved answers manually.',
  SESSION_STARTED_LOCAL_ONLY: 'This viva session was started for local manual review only. Authorize AI evaluation on the project (with paid/institutional Gemini or local LLM) to enable automatic answer scoring.',
  API_KEY_MISSING: 'Automatic answer assessment is inactive because no AI provider API key is configured in this environment. Review saved answers manually or configure an authorized provider.',
  PROVIDER_FLAG_DISABLED: 'Automatic answer assessment is inactive because AI reasoning is disabled in server configuration.',
  FREE_TIER_SYNTHETIC_OR_PUBLIC_ONLY: 'Automatic answer assessment for ordinary human answers requires a paid/institutional Gemini tier, Groq Zero Data Retention (ZDR), or a local loopback LLM. Free/default retention tiers only permit synthetic demos.',
  ORDINARY_AI_OPT_IN_DISABLED: 'Set CODEDNA_ALLOW_ORDINARY_AI=enabled alongside authorized provider opt-in (or enable a local loopback LLM) to allow automatic answer scoring.',
  SYNTHETIC_ANSWERS_DISABLED: 'Synthetic test evaluation is disabled in this environment.',
  AWAITING_PARTICIPANT_CONSENT: 'Participant consent for AI answer evaluation was not granted.'
}

export default function VivaEvaluationControls({ phase, privacy, competency, evaluation, automatic, busy, evaluate, actionLabel = 'Run automatic assessment' }) {
  if (phase === 'APPROVED') return <p role="status">Viva approved by the evaluator.</p>
  if (phase !== 'SUBMITTED') return null
  const local = privacy?.mode === 'LOCAL'
  const consent = privacy?.participantAllowed
  const running = evaluation?.status === 'QUEUED'
  const canEvaluate = competency.canEvaluate
  const simulated = competency.remarks?.some(remark=>remark.origin==='SYNTHETIC_TRANSPORT')
  const localModel = competency.remarks?.some(remark=>remark.origin==='LOCAL_MODEL')
  const reasonCode = competency.aiAvailabilityReason || privacy?.answerUnavailabilityReason
  const unavailable = (reasonCode && reasonMessages[reasonCode])
    || (local
      ? reasonMessages.SESSION_STARTED_LOCAL_ONLY
      : !consent
        ? reasonMessages.AWAITING_PARTICIPANT_CONSENT
        : competency.eligible > 0
          ? 'Automatic AI evaluation is currently unavailable. Review saved answers manually.'
          : 'There are no eligible committed responses remaining for automatic assessment.')

  if (automatic && !evaluation && !canEvaluate) {
    return <div className="viva-evaluation-controls"><p>{unavailable}</p></div>
  }
  const showButton = !running && (canEvaluate || !evaluation || evaluation.status === 'PARTIAL')

  return <div className="viva-evaluation-controls">
    {statuses[evaluation?.status] && <p role="status">{simulated && evaluation.status==='COMPLETE'
      ? 'Test-provider evaluation finished. Review the recommendations before approving.'
      : localModel && evaluation.status==='COMPLETE'
        ? 'Local AI model evaluation finished. Review the recommendations before approving.'
        : statuses[evaluation.status]}</p>}
    {running && <progress aria-label="Semantic evaluation progress" value={evaluation.total-evaluation.remaining} max={evaluation.total}/>}
    {showButton && <button type="button" className="primary-link" disabled={busy || !canEvaluate} onClick={evaluate}>
      {evaluation?.status==='PARTIAL' || automatic ? 'Retry automatic assessment' : actionLabel}
    </button>}
    {showButton && !canEvaluate && <p>{unavailable}</p>}
  </div>
}
