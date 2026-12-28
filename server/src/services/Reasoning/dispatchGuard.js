const activeDispatches = new Map();

/**
 * Registers an in-flight provider dispatch scoped to a project ID so that
 * concurrent withdrawal (/revoke-ai) can abort the HTTP request cleanly and
 * mark the dispatch invalidated before response persistence.
 */
function register(projectId, upstreamSignal = null) {
  const key = String(projectId || '');
  const controller = new AbortController();
  const entry = { controller, abortedByRevocation: false };

  let onUpstreamAbort = null;
  if (upstreamSignal) {
    if (upstreamSignal.aborted) {
      controller.abort(upstreamSignal.reason);
    } else {
      onUpstreamAbort = () => controller.abort(upstreamSignal.reason);
      upstreamSignal.addEventListener('abort', onUpstreamAbort, { once: true });
    }
  }

  if (key) {
    if (!activeDispatches.has(key)) activeDispatches.set(key, new Set());
    activeDispatches.get(key).add(entry);
  }

  return {
    signal: controller.signal,
    wasAbortedByRevocation: () => entry.abortedByRevocation,
    release: () => {
      if (key && activeDispatches.has(key)) {
        const bucket = activeDispatches.get(key);
        bucket.delete(entry);
        if (!bucket.size) activeDispatches.delete(key);
      }
      if (upstreamSignal && onUpstreamAbort) {
        upstreamSignal.removeEventListener('abort', onUpstreamAbort);
      }
    }
  };
}

function abortProject(projectId) {
  const key = String(projectId || '');
  const bucket = activeDispatches.get(key);
  if (!bucket) return 0;
  let count = 0;
  for (const entry of bucket) {
    entry.abortedByRevocation = true;
    try {
      entry.controller.abort(Object.assign(new Error('AUTHORIZATION_REVOKED'), { code: 'AUTHORIZATION_REVOKED' }));
    } catch {}
    count++;
  }
  return count;
}

module.exports = { register, abortProject };
