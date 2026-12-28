/**
 * Shared guard helpers for CodeDNA v2.0 AuditReports.
 */

function isOutOfScopeReport(report) {
  if (!report) return false;
  return (
    report.mastermindVerdict?.executiveVerdict?.primaryRiskCategory === 'STACK_OUT_OF_SCOPE' ||
    report.rubricEvaluation?.status === 'out_of_scope'
  );
}

module.exports = { isOutOfScopeReport };
