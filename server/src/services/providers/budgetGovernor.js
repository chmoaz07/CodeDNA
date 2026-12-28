const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { ProviderError } = require('./geminiErrors');

const LEDGER_SCHEMA = 'codedna.experiment-ledger/1';
const SAFE_EXPERIMENT_ID = /^[A-Za-z0-9._-]{1,64}$/;
const SLEEP_BUFFER = new Int32Array(new SharedArrayBuffer(4));

function sleepSync(ms) {
  Atomics.wait(SLEEP_BUFFER, 0, 0, Math.max(1, ms));
}

function validateLedgerPath(rawPath) {
  if (!rawPath || typeof rawPath !== 'string') return null;
  const resolved = path.resolve(rawPath.trim());
  const normalized = resolved.replace(/\\/g, '/').toLowerCase();
  if (normalized.includes('/.keys/') || path.basename(resolved).startsWith('.env')) {
    throw new ProviderError('BUDGET_STOP_TRIGGERED', { validationReason: 'UNSAFE_LEDGER_PATH' });
  }
  return resolved;
}

/**
 * Executable shared budget & safety governor for bounded live evaluations and benchmark runs.
 * Counts initial requests, validation retries, transport retries, schema fallbacks, and provider fallbacks
 * uniformly before dispatching outbound model invocations. When ledgerPath or experimentId is configured,
 * reservations and ceilings persist atomically across process restarts and database cleanups.
 */
function createBudgetGovernor({
  maxRequests = 16,
  maxInitialRequests = null,
  maxCombinedTokens = 40_000,
  maxEstimatedCostUsd = null,
  pricingPerMillion = null,
  allowPaidFallback = false,
  allowedModels = null,
  maxTransientRetries = 1,
  maxRateLimitRetries = 1,
  maxRetries = null,
  taskLimits = null,
  experimentId = null,
  ledgerPath = null
} = {}) {
  const effectiveLedgerPath = validateLedgerPath(ledgerPath);
  const rawExpId = typeof experimentId === 'string' && experimentId.trim() ? experimentId.trim() : null;
  if (rawExpId && !SAFE_EXPERIMENT_ID.test(rawExpId)) {
    throw new ProviderError('BUDGET_STOP_TRIGGERED', { validationReason: 'INVALID_EXPERIMENT_ID' });
  }
  const effectiveExperimentId = rawExpId || (effectiveLedgerPath ? path.basename(effectiveLedgerPath, '.json') : null);
  const baseAllowedModels = Array.isArray(allowedModels) && allowedModels.length ? [...allowedModels] : null;
  const baseMaxRetries = Number.isInteger(maxRetries) && maxRetries >= 0 ? maxRetries : null;
  const baseMaxInitialRequests = Number.isInteger(maxInitialRequests) && maxInitialRequests >= 0 ? maxInitialRequests : null;

  const state = {
    experimentId: effectiveExperimentId,
    ledgerPath: effectiveLedgerPath,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    maxRequests,
    maxInitialRequests: baseMaxInitialRequests,
    maxCombinedTokens,
    maxEstimatedCostUsd,
    pricingPerMillion,
    allowPaidFallback: Boolean(allowPaidFallback),
    allowedModels: baseAllowedModels,
    maxTransientRetries,
    maxRateLimitRetries,
    maxRetries: baseMaxRetries,
    taskLimits: taskLimits && typeof taskLimits === 'object' ? Object.freeze({ ...taskLimits }) : null,
    requestsExecuted: 0,
    initialRequests: 0,
    validationRetries: 0,
    transportRetries: 0,
    schemaFallbackRetries: 0,
    providerFallbackRequests: 0,
    promptTokensActual: 0,
    completionTokensActual: 0,
    thinkingTokensActual: 0,
    cachedTokensActual: 0,
    totalTokensCommitted: 0,
    reservedTokensOpen: 0,
    usageUnavailableCount: 0,
    estimatedCostUsd: 0,
    rateLimitHits: 0,
    transientHits: 0,
    authFailures: 0,
    outcomes: {
      VALID_RESPONSE: 0,
      VALID_ABSTENTION: 0,
      INVALID_JSON: 0,
      INVALID_OUTPUT: 0,
      SAFETY_OR_LIMIT_FAILURE: 0,
      POLICY_BLOCK: 0,
      SCHEMA_FALLBACK: 0,
      PROVIDER_ERROR: 0
    },
    stopped: false,
    stopReason: null,
    stopDetails: null,
    nextId: 1,
    history: []
  };

  function serializeState() {
    return {
      schema: LEDGER_SCHEMA,
      experimentId: state.experimentId,
      createdAt: state.createdAt,
      updatedAt: new Date().toISOString(),
      maxRequests: state.maxRequests,
      maxInitialRequests: state.maxInitialRequests,
      maxRetries: state.maxRetries,
      maxCombinedTokens: state.maxCombinedTokens,
      maxEstimatedCostUsd: state.maxEstimatedCostUsd,
      allowPaidFallback: state.allowPaidFallback,
      allowedModels: state.allowedModels ? [...state.allowedModels] : null,
      maxTransientRetries: state.maxTransientRetries,
      maxRateLimitRetries: state.maxRateLimitRetries,
      requestsExecuted: state.requestsExecuted,
      initialRequests: state.initialRequests,
      validationRetries: state.validationRetries,
      transportRetries: state.transportRetries,
      schemaFallbackRetries: state.schemaFallbackRetries,
      providerFallbackRequests: state.providerFallbackRequests,
      promptTokensActual: state.promptTokensActual,
      completionTokensActual: state.completionTokensActual,
      thinkingTokensActual: state.thinkingTokensActual,
      cachedTokensActual: state.cachedTokensActual,
      totalTokensCommitted: state.totalTokensCommitted,
      reservedTokensOpen: state.reservedTokensOpen,
      usageUnavailableCount: state.usageUnavailableCount,
      estimatedCostUsd: state.estimatedCostUsd,
      rateLimitHits: state.rateLimitHits,
      transientHits: state.transientHits,
      authFailures: state.authFailures,
      outcomes: { ...state.outcomes },
      stopped: state.stopped,
      stopReason: state.stopReason,
      stopDetails: state.stopDetails,
      nextId: state.nextId,
      history: state.history.map((entry) => ({
        id: entry.id,
        pid: entry.pid || null,
        provider: entry.provider,
        model: entry.model,
        isPaid: Boolean(entry.isPaid),
        retryKind: entry.retryKind || null,
        fallbackFrom: entry.fallbackFrom || null,
        estimatedInputTokens: entry.estimatedInputTokens,
        estimatedOutputTokens: entry.estimatedOutputTokens,
        estimatedReserve: entry.estimatedReserve,
        actualTokens: entry.actualTokens ?? null,
        usageReported: typeof entry.usageReported === 'boolean' ? entry.usageReported : null,
        returnedModel: entry.returnedModel || null,
        status: entry.status,
        errorCode: entry.errorCode || null,
        validationReason: entry.validationReason || null,
        outcome: entry.outcome || null,
        at: entry.at,
        settledAt: entry.settledAt || null
      }))
    };
  }

  function applyDiskState(disk) {
    state.createdAt = disk.createdAt || state.createdAt;
    state.updatedAt = disk.updatedAt || state.updatedAt;
    state.requestsExecuted = disk.requestsExecuted || 0;
    state.initialRequests = disk.initialRequests || 0;
    state.validationRetries = disk.validationRetries || 0;
    state.transportRetries = disk.transportRetries || 0;
    state.schemaFallbackRetries = disk.schemaFallbackRetries || 0;
    state.providerFallbackRequests = disk.providerFallbackRequests || 0;
    state.promptTokensActual = disk.promptTokensActual || 0;
    state.completionTokensActual = disk.completionTokensActual || 0;
    state.thinkingTokensActual = disk.thinkingTokensActual || 0;
    state.cachedTokensActual = disk.cachedTokensActual || 0;
    state.totalTokensCommitted = disk.totalTokensCommitted || 0;
    state.reservedTokensOpen = disk.reservedTokensOpen || 0;
    state.usageUnavailableCount = disk.usageUnavailableCount || 0;
    state.estimatedCostUsd = disk.estimatedCostUsd || 0;
    state.rateLimitHits = disk.rateLimitHits || 0;
    state.transientHits = disk.transientHits || 0;
    state.authFailures = disk.authFailures || 0;
    state.outcomes = { ...state.outcomes, ...(disk.outcomes || {}) };
    state.stopped = Boolean(disk.stopped);
    state.stopReason = disk.stopReason || null;
    state.stopDetails = disk.stopDetails || null;
    state.nextId = Number.isInteger(disk.nextId) && disk.nextId >= 1 ? disk.nextId : 1;
    state.history = Array.isArray(disk.history) ? disk.history : [];
  }

  function readAndValidateDiskLedger({ enforceCeilings = true } = {}) {
    if (!effectiveLedgerPath || !fs.existsSync(effectiveLedgerPath)) return false;
    let raw = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        raw = fs.readFileSync(effectiveLedgerPath, 'utf8');
        break;
      } catch (err) {
        if (!['EPERM', 'EBUSY', 'EACCES'].includes(err?.code) || attempt === 4) {
          triggerStop('BUDGET_LEDGER_CORRUPTED', { reason: 'UNREADABLE_LEDGER_FILE' });
          return { existed: true, conflict: true, corrupted: true };
        }
        sleepSync(10 * (attempt + 1));
      }
    }
    let disk;
    try {
      disk = JSON.parse(raw);
    } catch {
      triggerStop('BUDGET_LEDGER_CORRUPTED', { reason: 'UNPARSEABLE_LEDGER_JSON' });
      return { existed: true, conflict: true, corrupted: true };
    }
    if (!disk || typeof disk !== 'object' || disk.schema !== LEDGER_SCHEMA) {
      triggerStop('BUDGET_LEDGER_CORRUPTED', { reason: 'INVALID_LEDGER_SCHEMA' });
      return { existed: true, conflict: true, corrupted: true };
    }
    applyDiskState(disk);
    if (enforceCeilings) {
      const sameModels = JSON.stringify(disk.allowedModels ?? null) === JSON.stringify(baseAllowedModels ?? null);
      const mismatch = (
        disk.experimentId !== effectiveExperimentId ||
        disk.maxRequests !== maxRequests ||
        (disk.maxInitialRequests ?? null) !== (baseMaxInitialRequests ?? null) ||
        disk.maxCombinedTokens !== maxCombinedTokens ||
        (disk.maxRetries ?? null) !== (baseMaxRetries ?? null) ||
        (disk.maxEstimatedCostUsd ?? null) !== (maxEstimatedCostUsd ?? null) ||
        Boolean(disk.allowPaidFallback) !== Boolean(allowPaidFallback) ||
        !sameModels
      );
      if (mismatch) {
        triggerStop('BUDGET_LEDGER_CONFIG_CONFLICT', {
          ledgerExperimentId: disk.experimentId,
          requestedExperimentId: effectiveExperimentId,
          ledgerRequests: disk.maxRequests,
          requestedRequests: maxRequests,
          ledgerTokens: disk.maxCombinedTokens,
          requestedTokens: maxCombinedTokens
        });
        return { existed: true, conflict: true };
      }
    }
    return { existed: true, conflict: false };
  }

  function writeLedgerAtomic() {
    if (!effectiveLedgerPath) return;
    fs.mkdirSync(path.dirname(effectiveLedgerPath), { recursive: true });
    const tmp = `${effectiveLedgerPath}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
    const body = JSON.stringify(serializeState(), null, 2) + '\n';
    fs.writeFileSync(tmp, body, 'utf8');
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        fs.renameSync(tmp, effectiveLedgerPath);
        return;
      } catch (err) {
        if (!['EPERM', 'EBUSY', 'EACCES'].includes(err?.code) || attempt === 4) {
          try { fs.unlinkSync(tmp); } catch {}
          throw err;
        }
        sleepSync(10 * (attempt + 1));
      }
    }
  }

  function withLedgerLock(fn, { writeOnExit = true } = {}) {
    if (!effectiveLedgerPath) return fn();
    fs.mkdirSync(path.dirname(effectiveLedgerPath), { recursive: true });
    const lockPath = `${effectiveLedgerPath}.lock`;
    const deadline = Date.now() + 6000;
    let fd = null;
    while (true) {
      try {
        fd = fs.openSync(lockPath, 'wx');
        fs.writeSync(fd, `${process.pid}:${Date.now()}\n`);
        fs.closeSync(fd);
        fd = null;
        break;
      } catch (err) {
        if (!['EEXIST', 'EPERM', 'EACCES', 'EBUSY'].includes(err?.code)) throw err;
        try {
          const st = fs.statSync(lockPath);
          if (Date.now() - st.mtimeMs > 15_000) {
            try { fs.unlinkSync(lockPath); } catch {}
            continue;
          }
        } catch {}
        if (Date.now() >= deadline) {
          throw new ProviderError('BUDGET_STOP_TRIGGERED', { validationReason: 'BUDGET_LEDGER_LOCK_TIMEOUT' });
        }
        sleepSync(8);
      }
    }
    try {
      const check = readAndValidateDiskLedger({ enforceCeilings: true });
      const conflict = Boolean(check?.conflict);
      const corrupted = Boolean(check?.corrupted);
      let threw = null;
      let result;
      try {
        result = fn();
      } catch (err) {
        threw = err;
      }
      if (!conflict && !corrupted && writeOnExit) {
        writeLedgerAtomic();
      }
      if (threw) throw threw;
      return result;
    } finally {
      try { fs.unlinkSync(lockPath); } catch {}
    }
  }

  if (effectiveLedgerPath) {
    withLedgerLock(() => null, { writeOnExit: false });
  }

  function estimateCostForTokens(inputTok, outputTok) {
    if (!state.pricingPerMillion) return 0;
    const inRate = Number(state.pricingPerMillion.input || 0);
    const outRate = Number(state.pricingPerMillion.output || 0);
    return Number((((inputTok / 1_000_000) * inRate) + ((outputTok / 1_000_000) * outRate)).toFixed(6));
  }

  function triggerStop(reason, details = {}) {
    if (!state.stopped) {
      state.stopped = true;
      state.stopReason = reason;
      state.stopDetails = details;
    }
    return state;
  }

  function isModelPermitted(model) {
    if (!state.allowedModels) return true;
    return state.allowedModels.some((allowed) => model === allowed || String(model || '').startsWith(allowed));
  }

  function reserve(options = {}) {
    return withLedgerLock(() => {
      const {
        provider = 'unknown',
        model = 'unknown',
        isPaid = false,
        estimatedInputTokens = 0,
        maxOutputTokens = 0,
        retryKind = null,
        fallbackFrom = null
      } = options;
      if (state.stopped) {
        throw new ProviderError('BUDGET_STOP_TRIGGERED', {
          validationReason: 'BUDGET_STOP_TRIGGERED',
          stopReason: state.stopReason,
          stopDetails: state.stopDetails
        });
      }
      if (fallbackFrom && isPaid && !state.allowPaidFallback) {
        throw new ProviderError('UNAPPROVED_PAID_FALLBACK', {
          validationReason: 'UNAPPROVED_PAID_FALLBACK',
          fallbackFrom,
          attemptedProvider: provider
        });
      }
      if (!isModelPermitted(model)) {
        triggerStop('UNAPPROVED_MODEL_SUBSTITUTION', { attemptedModel: model, allowedModels: state.allowedModels });
        throw new ProviderError('BUDGET_STOP_TRIGGERED', {
          validationReason: 'UNAPPROVED_MODEL_SUBSTITUTION',
          attemptedModel: model
        });
      }
      if (state.requestsExecuted + 1 > state.maxRequests) {
        triggerStop('BUDGET_REQUEST_LIMIT_EXCEEDED', { requestsExecuted: state.requestsExecuted, maxRequests: state.maxRequests });
        throw new ProviderError('BUDGET_REQUEST_LIMIT', {
          validationReason: 'BUDGET_REQUEST_LIMIT',
          requestsExecuted: state.requestsExecuted,
          maxRequests: state.maxRequests
        });
      }
      const isRetryAttempt = Boolean(fallbackFrom || retryKind !== null);
      const retriesExecuted = state.validationRetries + state.transportRetries + state.schemaFallbackRetries + state.providerFallbackRequests;
      if (!isRetryAttempt && state.maxInitialRequests !== null && state.initialRequests + 1 > state.maxInitialRequests) {
        triggerStop('BUDGET_INITIAL_REQUEST_LIMIT_EXCEEDED', { initialRequests: state.initialRequests, maxInitialRequests: state.maxInitialRequests });
        throw new ProviderError('BUDGET_INITIAL_REQUEST_LIMIT', {
          validationReason: 'BUDGET_INITIAL_REQUEST_LIMIT',
          initialRequests: state.initialRequests,
          maxInitialRequests: state.maxInitialRequests
        });
      }
      if (isRetryAttempt && state.maxRetries !== null && retriesExecuted + 1 > state.maxRetries) {
        triggerStop('BUDGET_RETRY_LIMIT_EXCEEDED', { retriesExecuted, maxRetries: state.maxRetries, retryKind: retryKind || 'fallback' });
        throw new ProviderError('BUDGET_RETRY_LIMIT', {
          validationReason: 'BUDGET_RETRY_LIMIT',
          retriesExecuted,
          maxRetries: state.maxRetries,
          retryKind: retryKind || 'fallback'
        });
      }

      const estIn = Math.max(0, Number(estimatedInputTokens) || 0);
      const estOut = Math.max(0, Number(maxOutputTokens) || 0);
      const estimatedReserve = estIn + estOut;
      if (state.totalTokensCommitted + estimatedReserve > state.maxCombinedTokens) {
        triggerStop('BUDGET_TOKEN_LIMIT_EXCEEDED', {
          totalTokensCommitted: state.totalTokensCommitted,
          requestedReserve: estimatedReserve,
          maxCombinedTokens: state.maxCombinedTokens
        });
        throw new ProviderError('BUDGET_TOKEN_LIMIT', {
          validationReason: 'BUDGET_TOKEN_LIMIT',
          totalTokensCommitted: state.totalTokensCommitted,
          requestedReserve: estimatedReserve,
          maxCombinedTokens: state.maxCombinedTokens
        });
      }

      const incrementalMaxCost = estimateCostForTokens(estIn, estOut);
      if (state.maxEstimatedCostUsd !== null && Number((state.estimatedCostUsd + incrementalMaxCost).toFixed(6)) > state.maxEstimatedCostUsd) {
        triggerStop('BUDGET_COST_LIMIT_EXCEEDED', {
          estimatedCostUsd: state.estimatedCostUsd,
          projectedCostUsd: Number((state.estimatedCostUsd + incrementalMaxCost).toFixed(6)),
          maxEstimatedCostUsd: state.maxEstimatedCostUsd
        });
        throw new ProviderError('BUDGET_COST_LIMIT', {
          validationReason: 'BUDGET_COST_LIMIT',
          estimatedCostUsd: state.estimatedCostUsd,
          maxEstimatedCostUsd: state.maxEstimatedCostUsd
        });
      }

      state.requestsExecuted++;
      if (fallbackFrom) state.providerFallbackRequests++;
      else if (retryKind === 'validation') state.validationRetries++;
      else if (retryKind === 'schema') state.schemaFallbackRetries++;
      else if (retryKind === 'transport' || retryKind === 'rate_limit') state.transportRetries++;
      else state.initialRequests++;

      state.reservedTokensOpen += estimatedReserve;
      state.totalTokensCommitted += estimatedReserve;

      const entry = {
        id: state.nextId++,
        pid: process.pid,
        provider,
        model,
        isPaid: Boolean(isPaid),
        retryKind: retryKind || null,
        fallbackFrom: fallbackFrom || null,
        estimatedInputTokens: estIn,
        estimatedOutputTokens: estOut,
        estimatedReserve,
        actualTokens: null,
        status: 'RESERVED',
        at: new Date().toISOString()
      };
      state.history.push(entry);
      return entry;
    }, { writeOnExit: true });
  }

  function outcomeBucketForError(code) {
    if (code === 'INVALID_JSON') return 'INVALID_JSON';
    if (code === 'INVALID_OUTPUT') return 'INVALID_OUTPUT';
    if (code === 'SAFETY_BLOCK' || code === 'RESPONSE_LIMIT') return 'SAFETY_OR_LIMIT_FAILURE';
    if (code === 'SCHEMA_FALLBACK') return 'SCHEMA_FALLBACK';
    if (['AUTHENTICATION', 'PRIVACY_POLICY_BLOCKED', 'AUTHORIZATION_REVOKED', 'INVALID_MODEL_OR_CONFIGURATION', 'UNEXPECTED_PII_OR_SOURCE_DISCLOSURE', 'UNSUPPORTED_PROVIDER_CONTRACT', 'OFFLINE_NETWORK_GUARD'].includes(code)) {
      return 'POLICY_BLOCK';
    }
    return 'PROVIDER_ERROR';
  }

  function checkPostReconcileCeilings() {
    if (state.totalTokensCommitted > state.maxCombinedTokens) {
      triggerStop('BUDGET_TOKEN_LIMIT_EXCEEDED', {
        totalTokensCommitted: state.totalTokensCommitted,
        maxCombinedTokens: state.maxCombinedTokens,
        postReconcileActualExceeded: true
      });
    } else if (state.maxEstimatedCostUsd !== null && state.estimatedCostUsd > state.maxEstimatedCostUsd) {
      triggerStop('BUDGET_COST_LIMIT_EXCEEDED', {
        estimatedCostUsd: state.estimatedCostUsd,
        maxEstimatedCostUsd: state.maxEstimatedCostUsd,
        postReconcileActualExceeded: true
      });
    }
  }

  function settleUsage(reservation, { usage = null, totalConsumedTokens = null, retainConservativeIfMissing = true } = {}) {
    state.reservedTokensOpen = Math.max(0, state.reservedTokensOpen - reservation.estimatedReserve);

    const promptTok = Number.isSafeInteger(usage?.promptTokenCount) && usage.promptTokenCount >= 0 ? usage.promptTokenCount : null;
    const compTok = Number.isSafeInteger(usage?.candidatesTokenCount) && usage.candidatesTokenCount >= 0 ? usage.candidatesTokenCount : null;
    const thoughtTok = Number.isSafeInteger(usage?.thoughtsTokenCount) && usage.thoughtsTokenCount >= 0 ? usage.thoughtsTokenCount : null;
    const cachedTok = Number.isSafeInteger(usage?.cachedContentTokenCount) && usage.cachedContentTokenCount >= 0 ? usage.cachedContentTokenCount : 0;
    const toolPromptTok = Number.isSafeInteger(usage?.toolUsePromptTokenCount) && usage.toolUsePromptTokenCount >= 0 ? usage.toolUsePromptTokenCount : 0;

    // Use explicit provider semantics rather than fragile sum equality alone.
    const thoughtsIncludedInComp = typeof usage?.thoughtsIncludedInCandidates === 'boolean'
      ? usage.thoughtsIncludedInCandidates
      : ['groq', 'local-llm'].includes(reservation.provider);
    const disjointThoughtTok = thoughtTok !== null && !thoughtsIncludedInComp ? thoughtTok : 0;

    const rawTotal = Number.isSafeInteger(usage?.totalTokenCount) && usage.totalTokenCount >= 0
      ? usage.totalTokenCount
      : null;
    const derivedTotal = (promptTok !== null && compTok !== null)
      ? (promptTok + compTok + disjointThoughtTok + toolPromptTok)
      : null;
    // Do not trust totalTokenCount: 0 without explicit 0 prompt and completion counts on response-bearing paths.
    const usableRawTotal = rawTotal !== null && (rawTotal > 0 || (promptTok === 0 && compTok === 0))
      ? rawTotal
      : null;
    const usageTotal = usableRawTotal !== null ? usableRawTotal : derivedTotal;

    if (usageTotal !== null) {
      const thTok = thoughtTok || 0;
      const pTok = promptTok !== null ? promptTok : 0;
      const cTok = compTok !== null ? compTok : 0;
      const accounted = pTok + cTok + disjointThoughtTok + toolPromptTok;
      // Bill any remaining unattributed totalTokenCount delta at the higher rate when prompt/candidate counts are incomplete.
      const unattributedDelta = Math.max(0, usageTotal - accounted);
      const inRate = Number(state.pricingPerMillion?.input || 0);
      const outRate = Number(state.pricingPerMillion?.output || 0);
      const conservativeCost = unattributedDelta > 0
        ? Number((((unattributedDelta / 1_000_000) * Math.max(inRate, outRate))).toFixed(6))
        : 0;

      state.promptTokensActual += (promptTok !== null ? promptTok : 0) + toolPromptTok;
      state.completionTokensActual += cTok;
      state.thinkingTokensActual += thTok;
      state.cachedTokensActual += cachedTok;
      state.totalTokensCommitted = Math.max(0, state.totalTokensCommitted - reservation.estimatedReserve + usageTotal);
      state.estimatedCostUsd = Number((
        state.estimatedCostUsd +
        estimateCostForTokens(pTok + toolPromptTok, cTok + disjointThoughtTok) +
        conservativeCost
      ).toFixed(6));
      reservation.actualTokens = usageTotal;
      reservation.usageReported = true;
      checkPostReconcileCeilings();
      return;
    }

    const actual = Number.isSafeInteger(totalConsumedTokens) && totalConsumedTokens >= 0 ? totalConsumedTokens : null;
    if (actual !== null && (actual > 0 || !retainConservativeIfMissing)) {
      state.totalTokensCommitted = Math.max(0, state.totalTokensCommitted - reservation.estimatedReserve + actual);
      reservation.actualTokens = actual;
      reservation.usageReported = false;
      checkPostReconcileCeilings();
      return;
    }

    if (retainConservativeIfMissing) {
      state.usageUnavailableCount++;
      state.estimatedCostUsd = Number((state.estimatedCostUsd + estimateCostForTokens(
        reservation.estimatedInputTokens, reservation.estimatedOutputTokens
      )).toFixed(6));
      reservation.actualTokens = reservation.estimatedReserve;
      reservation.usageReported = false;
      checkPostReconcileCeilings();
      return;
    }

    // Release speculative output reservation on failed request before model billing
    state.totalTokensCommitted = Math.max(0, state.totalTokensCommitted - reservation.estimatedOutputTokens);
    reservation.actualTokens = reservation.estimatedInputTokens;
    reservation.usageReported = false;
    checkPostReconcileCeilings();
  }

  function assertPermittedModel(returnedModel) {
    if (returnedModel && !isModelPermitted(returnedModel)) {
      triggerStop('UNAPPROVED_MODEL_SUBSTITUTION', { returnedModel, allowedModels: state.allowedModels });
      throw new ProviderError('BUDGET_STOP_TRIGGERED', {
        validationReason: 'UNAPPROVED_MODEL_SUBSTITUTION',
        returnedModel
      });
    }
  }

  function reconcileSuccess(reservation, { usage = {}, returnedModel = null, outcome = 'VALID_RESPONSE' } = {}) {
    if (!reservation) return;
    withLedgerLock(() => {
      const target = state.history.find((h) => h.id === reservation.id);
      if (!target || target.status !== 'RESERVED') return;
      settleUsage(target, { usage, retainConservativeIfMissing: true });
      const resolvedOutcome = outcome === 'VALID_ABSTENTION' ? 'VALID_ABSTENTION' : 'VALID_RESPONSE';
      target.returnedModel = returnedModel || target.model;
      target.status = 'SUCCEEDED';
      target.outcome = resolvedOutcome;
      target.settledAt = new Date().toISOString();
      state.outcomes[resolvedOutcome]++;
      reservation.actualTokens = target.actualTokens;
      reservation.status = target.status;
      assertPermittedModel(returnedModel);
    }, { writeOnExit: true });
  }

  function reconcileError(reservation, { code = 'PROVIDER_UNAVAILABLE', usage = null, returnedModel = null, totalConsumedTokens = null, retryAfterMs = null, validationReason = null } = {}) {
    withLedgerLock(() => {
      const isValidation = ['INVALID_JSON', 'INVALID_OUTPUT'].includes(code);
      const isResponseFailure = isValidation || ['SAFETY_BLOCK', 'RESPONSE_LIMIT'].includes(code);
      const retainMissingUsageFullReserve = isResponseFailure || code === 'TIMEOUT';
      const bucket = outcomeBucketForError(code);
      const target = reservation ? state.history.find((h) => h.id === reservation.id) : null;
      if (target && target.status === 'RESERVED') {
        settleUsage(target, { usage, totalConsumedTokens, retainConservativeIfMissing: retainMissingUsageFullReserve });
        target.returnedModel = returnedModel || target.model;
        target.status = isValidation ? 'VALIDATION_FAILED' : 'FAILED';
        target.errorCode = code;
        if (validationReason) target.validationReason = validationReason;
        target.outcome = bucket;
        target.settledAt = new Date().toISOString();
        state.outcomes[bucket]++;
        reservation.actualTokens = target.actualTokens;
        reservation.status = target.status;
      }

      if (['AUTHENTICATION', 'PRIVACY_POLICY_BLOCKED', 'AUTHORIZATION_REVOKED', 'INVALID_MODEL_OR_CONFIGURATION', 'SAFETY_BLOCK', 'UNEXPECTED_PII_OR_SOURCE_DISCLOSURE', 'UNSUPPORTED_PROVIDER_CONTRACT'].includes(code)) {
        if (code === 'AUTHENTICATION') state.authFailures++;
        triggerStop(code, { retryAfterMs: retryAfterMs || null });
      } else if (code === 'RATE_LIMITED') {
        state.rateLimitHits++;
        if (state.rateLimitHits > state.maxRateLimitRetries) {
          triggerStop('RATE_LIMIT_RETRY_CAP_EXCEEDED', { rateLimitHits: state.rateLimitHits, retryAfterMs: retryAfterMs || null });
        }
      } else if (code === 'TRANSIENT' || code === 'TIMEOUT') {
        state.transientHits++;
        if (state.transientHits > state.maxTransientRetries) {
          triggerStop('TRANSIENT_RETRY_CAP_EXCEEDED', { transientHits: state.transientHits, lastCode: code });
        }
      }
      if (isResponseFailure) assertPermittedModel(returnedModel);
    }, { writeOnExit: true });
  }

  function reconcileValidationFailure(reservation, options = {}) {
    return reconcileError(reservation, { code: options.code || 'INVALID_OUTPUT', ...options });
  }

  function summary() {
    if (effectiveLedgerPath) {
      readAndValidateDiskLedger({ enforceCeilings: true });
    }
    const retriesExecuted = state.validationRetries + state.transportRetries + state.schemaFallbackRetries + state.providerFallbackRequests;
    const unresolvedReservedCount = state.history.filter((h) => h.status === 'RESERVED').length;
    return {
      experimentId: state.experimentId,
      persistentLedger: Boolean(effectiveLedgerPath),
      maxRequests: state.maxRequests,
      maxInitialRequests: state.maxInitialRequests,
      maxRetries: state.maxRetries,
      maxCombinedTokens: state.maxCombinedTokens,
      maxEstimatedCostUsd: state.maxEstimatedCostUsd,
      requestsExecuted: state.requestsExecuted,
      initialRequests: state.initialRequests,
      retriesExecuted,
      validationRetries: state.validationRetries,
      transportRetries: state.transportRetries,
      schemaFallbackRetries: state.schemaFallbackRetries,
      providerFallbackRequests: state.providerFallbackRequests,
      promptTokensActual: state.promptTokensActual,
      completionTokensActual: state.completionTokensActual,
      thinkingTokensActual: state.thinkingTokensActual,
      cachedTokensActual: state.cachedTokensActual,
      totalTokensCommitted: state.totalTokensCommitted,
      reservedTokensOpen: state.reservedTokensOpen,
      unresolvedReservedCount,
      usageUnavailableCount: state.usageUnavailableCount,
      estimatedCostUsd: state.estimatedCostUsd,
      reserveCeilingNature: 'PRE_CALL_ESTIMATE_ACTUAL_UPSTREAM_MAY_EXCEED',
      costDisclaimer: state.pricingPerMillion
        ? 'ESTIMATED_FROM_PUBLIC_RATE_TABLE_NOT_ACTUAL_BILLING'
        : 'RATE_TABLE_UNCONFIGURED_ZERO_ESTIMATE',
      rateLimitHits: state.rateLimitHits,
      transientHits: state.transientHits,
      authFailures: state.authFailures,
      outcomes: { ...state.outcomes },
      stopped: state.stopped,
      stopReason: state.stopReason,
      stopDetails: state.stopDetails,
      history: state.history
    };
  }

  return {
    reserve,
    reconcileSuccess,
    reconcileError,
    reconcileValidationFailure,
    triggerStop: (reason, details = {}) => withLedgerLock(() => triggerStop(reason, details), { writeOnExit: true }),
    summary,
    taskLimits: state.taskLimits,
    isStopped: () => {
      if (effectiveLedgerPath) readAndValidateDiskLedger({ enforceCeilings: true });
      return state.stopped;
    }
  };
}

module.exports = { createBudgetGovernor };
