
const { parentPort, workerData } = require('node:worker_threads');
const { acquire } = require('./acquisition');
const { analyze } = require('./analyzer');
const { IntakeError } = require('./policy');

(async () => {
  try {
    const started = performance.now();
    parentPort.postMessage({ phase: 'ACQUIRING' });
    const { buffer, sourceIdentity } = await acquire(workerData.source, workerData.limits);
    const acquireMs = performance.now() - started;
    const result = await analyze(buffer, sourceIdentity, workerData.limits, (phase) => parentPort.postMessage({ phase }), undefined,
      { quality: true,excerpts:true });
    result.processing.acquisitionMs = Math.round(acquireMs * 100) / 100;
    parentPort.postMessage({ result });
  } catch (error) {
    parentPort.postMessage({
      error: {
        code: error instanceof IntakeError ? error.code : 'ANALYSIS_FAILED',
        message: error instanceof IntakeError ? error.message : 'The project could not be analyzed.',
        retryable: error instanceof IntakeError && error.retryable
      }
    });
  }
})();
