module.exports = function historicalOnly(_req, res, next) {
  if (process.env.NODE_ENV === 'test' && process.env.CODEDNA_LEGACY_TEST_FIXTURE === '1') return next();
  return res.status(410).json({ success: false, code: 'HISTORICAL_READ_ONLY',
    message: 'Historical assessments are read-only. Start a project in the evaluator workspace.' });
};
