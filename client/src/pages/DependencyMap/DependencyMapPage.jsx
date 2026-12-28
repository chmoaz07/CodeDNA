/**
 * src/pages/DependencyMap/DependencyMapPage.jsx
 * Fullscreen Interactive Architecture & Dependency Map (Zero portal NaN errors)
 */
import { useEffect, useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { fetchAuditById } from '../../api/index.js';
import DependencyGraph from '../../components/DependencyGraph/DependencyGraph.jsx';
import { ArrowLeft } from 'lucide-react';

export default function DependencyMapPage() {
  const [searchParams] = useSearchParams();
  const reportId = searchParams.get('reportId');
  const navigate = useNavigate();

  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!reportId) {
      navigate('/dashboard');
      return;
    }
    fetchAuditById(reportId)
      .then(({ data }) => setReport(data.report))
      .catch((err) => console.error(err))
      .finally(() => setLoading(false));
  }, [reportId, navigate]);

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[80vh]">
        <div className="w-10 h-10 border-2 border-[#6366f1] border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!report) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[80vh] text-center space-y-3">
        <h2 className="text-lg font-semibold text-[#fafafa]">Report Not Found</h2>
        <button
          type="button"
          onClick={() => navigate('/dashboard')}
          className="px-4 py-2 rounded-lg bg-[#18181b] border border-[#27272a] text-xs font-medium text-[#fafafa]"
        >
          Return to Dashboard
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-[calc(100vh-56px)] lg:h-[calc(100vh-48px)] w-full min-w-0 gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="min-w-0">
          <h1 className="text-lg font-semibold tracking-tight text-[#fafafa]">
            Architectural Dependency Map
          </h1>
          <p className="text-xs text-[#a1a1aa] mt-0.5 truncate">
            {report.submissionName} · {report.projectBlueprint?.stackProfile?.frameworkType || 'Full-Stack JS'} · Interactive DAG Explorer
          </p>
        </div>

        <button
          type="button"
          onClick={() => navigate(`/dashboard?reportId=${reportId}`)}
          className="px-3.5 py-2 rounded-lg bg-[#18181b] border border-[#27272a] hover:border-[#3f3f46] text-xs font-medium text-[#fafafa] inline-flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6366f1] transition-colors shrink-0"
        >
          <ArrowLeft className="w-4 h-4 text-[#a1a1aa]" />
          Back to Dashboard
        </button>
      </div>

      <div className="flex-1 w-full min-w-0 min-h-0 flex flex-col">
        <DependencyGraph
          fileAnalyses={report.fileAnalyses}
          dependencyGraph={report.dependencyGraph}
          standalone={true}
          reportId={reportId}
        />
      </div>
    </div>
  );
}
