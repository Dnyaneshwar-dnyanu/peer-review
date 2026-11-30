import { useState, useEffect, useCallback } from "react";
import { FaRobot, FaRedo, FaExclamationTriangle, FaCheckCircle, FaSpinner, FaHistory, FaFilePdf } from "react-icons/fa";
import { toast } from "react-toastify";
import api from "../api/axios";

const STATUS_BADGE_STYLES = {
  NOT_STARTED: "bg-white/10 text-white/70 border-white/20",
  PENDING: "bg-yellow-500/15 text-yellow-200 border-yellow-400/30",
  PROCESSING: "bg-indigo-500/20 text-indigo-200 border-indigo-400/30",
  COMPLETED: "bg-emerald-500/20 text-emerald-200 border-emerald-400/30",
  FAILED: "bg-red-500/20 text-red-200 border-red-400/30"
};

const CONFIDENCE_STYLES = {
  HIGH: "bg-emerald-500/20 text-emerald-200 border-emerald-400/30",
  MEDIUM: "bg-cyan-500/20 text-cyan-200 border-cyan-400/30",
  LOW: "bg-yellow-500/15 text-yellow-200 border-yellow-400/30",
  INSUFFICIENT_EVIDENCE: "bg-red-500/20 text-red-200 border-red-400/30"
};

function AIEvaluationPanel({
  project,
  isTeacher = false,
  roomRubricConfirmed = false,
  onEvaluationUpdated
}) {
  const [evaluations, setEvaluations] = useState([]);
  const [selectedEval, setSelectedEval] = useState(null);
  const [loading, setLoading] = useState(false);
  const [triggering, setTriggering] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  const projectId = project?._id;
  const projectAiStatus = project?.aiEvaluation?.status;
  const currentSubVersion = project?.currentSubmissionVersion || 0;

  const fetchEvaluations = useCallback(async (selectLatest = false) => {
    if (!projectId) return;
    try {
      const res = await api.get(`/api/projects/${projectId}/ai-evaluations`);
      if (res.data.success) {
        const list = res.data.evaluations || [];
        setEvaluations(list);
        setSelectedEval((prev) => {
          if (!list.length) return null;
          if (selectLatest) return list[0];
          if (prev && list.some((e) => e._id === prev._id)) {
            return list.find((e) => e._id === prev._id) || list[0];
          }
          return list[0];
        });
      }
    } catch (err) {
      if (err.response?.status !== 403) {
        console.error(err);
      }
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    if (!projectId) return;
    setLoading(true);
    setSelectedEval(null);
    fetchEvaluations();
  }, [projectId, projectAiStatus, currentSubVersion, fetchEvaluations]);

  // Poll rapidly while active job is running
  const activeJobRunning =
    selectedEval?.status === "PENDING" ||
    selectedEval?.status === "PROCESSING" ||
    evaluations[0]?.status === "PENDING" ||
    evaluations[0]?.status === "PROCESSING";

  useEffect(() => {
    if (!activeJobRunning) return;
    const timer = setTimeout(() => {
      fetchEvaluations();
      onEvaluationUpdated?.();
    }, 1500);
    return () => clearTimeout(timer);
  }, [activeJobRunning, fetchEvaluations, onEvaluationUpdated]);

  const handleTrigger = async () => {
    if (!projectId) return;
    try {
      setTriggering(true);
      const res = await api.post(`/api/admin/projects/${projectId}/ai-evaluate`);
      if (res.data.success) {
        if (res.data.evaluation) {
          setSelectedEval(res.data.evaluation);
        }
        toast.info(res.data.message || "AI evaluation started!");
        await fetchEvaluations(true);
        onEvaluationUpdated?.();
      }
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to start AI evaluation");
    } finally {
      setTriggering(false);
    }
  };

  const handleDownloadPdf = async (evaluation) => {
    if (!projectId || !evaluation?._id) return;
    try {
      setDownloadingPdf(true);
      const res = await api.get(
        `/api/projects/${projectId}/ai-evaluations/${evaluation._id}/pdf`,
        { responseType: "blob", timeout: 60000 }
      );
      const blob = new Blob([res.data], { type: "application/pdf" });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;

      const contentDisposition = res.headers?.["content-disposition"];
      let fileName = `ai-evaluation-v${evaluation.submissionVersion || 1}.pdf`;
      if (contentDisposition) {
        const match = contentDisposition.match(/filename="?([^"]+)"?/);
        if (match) fileName = match[1];
      }

      link.setAttribute("download", fileName);
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => window.URL.revokeObjectURL(url), 60000);
      toast.success("AI evaluation report downloaded!");
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to download AI report PDF");
    } finally {
      setDownloadingPdf(false);
    }
  };

  if (!projectId) return null;

  const latestEval = evaluations[0] || null;
  const displayEval = selectedEval || latestEval;
  const effectiveStatus = displayEval?.status || projectAiStatus || "NOT_STARTED";
  const isOutdated =
    latestEval &&
    currentSubVersion > 0 &&
    latestEval.submissionVersion < currentSubVersion;

  const canTrigger =
    isTeacher &&
    roomRubricConfirmed &&
    currentSubVersion > 0 &&
    Boolean(project.githubUrl) &&
    effectiveStatus !== "PENDING" &&
    effectiveStatus !== "PROCESSING" &&
    !triggering;

  return (
    <div className="p-5 rounded-2xl bg-slate-900/40 border border-slate-700/40 backdrop-blur-md text-white space-y-5">
      {/* Header & Trigger Action */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/10 pb-4">
        <div>
          <h3 className="text-xl font-semibold flex items-center gap-2">
            <FaRobot className="text-indigo-300" /> AI-Assisted Evaluation
          </h3>
          <p className="text-xs text-white/60 mt-1">
            Analyzes submitted documentation PDF and public GitHub repository against the confirmed rubric.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border ${
              STATUS_BADGE_STYLES[effectiveStatus] || STATUS_BADGE_STYLES.NOT_STARTED
            }`}
          >
            {(effectiveStatus === "PENDING" || effectiveStatus === "PROCESSING") && (
              <FaSpinner className="animate-spin" />
            )}
            {effectiveStatus === "COMPLETED" && <FaCheckCircle />}
            {effectiveStatus === "FAILED" && <FaExclamationTriangle />}
            {effectiveStatus}
          </span>

          {displayEval?.status === "COMPLETED" && (
            <button
              type="button"
              disabled={downloadingPdf}
              onClick={() => handleDownloadPdf(displayEval)}
              className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-indigo-500/20 text-indigo-200 border border-indigo-400/30 hover:bg-indigo-500/30 transition text-xs font-semibold disabled:opacity-50"
            >
              <FaFilePdf />
              {downloadingPdf ? "Preparing PDF..." : "Download Report (PDF)"}
            </button>
          )}

          {isTeacher && (
            <button
              type="button"
              disabled={!canTrigger}
              onClick={handleTrigger}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-white text-indigo-900 font-semibold text-sm hover:bg-gray-200 disabled:opacity-50 transition"
            >
              {effectiveStatus === "FAILED" ? (
                <>
                  <FaRedo /> Retry AI Evaluation
                </>
              ) : latestEval && latestEval.status === "COMPLETED" ? (
                <>
                  <FaRedo /> {isOutdated ? `Evaluate v${currentSubVersion}` : "Re-run AI Evaluation"}
                </>
              ) : (
                <>
                  <FaRobot /> {triggering ? "Starting..." : "Start AI Evaluation"}
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Preconditions & Staleness Alerts */}
      {isTeacher && !roomRubricConfirmed && (
        <div className="p-3 rounded-xl bg-yellow-500/10 border border-yellow-400/30 text-yellow-200 text-xs">
          Confirm a classroom evaluation rubric before running AI evaluation.
        </div>
      )}

      {isTeacher && roomRubricConfirmed && (!currentSubVersion || !project.githubUrl) && (
        <div className="p-3 rounded-xl bg-yellow-500/10 border border-yellow-400/30 text-yellow-200 text-xs">
          Waiting for the student to submit both a documentation PDF and a public GitHub URL.
        </div>
      )}

      {isOutdated && (
        <div className="p-3 rounded-xl bg-yellow-500/10 border border-yellow-400/30 text-yellow-200 text-xs">
          Student updated submission to v{currentSubVersion} (showing evaluation for v{latestEval.submissionVersion}).
        </div>
      )}

      {/* Version / Run History Selector */}
      {evaluations.length > 1 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 text-xs uppercase tracking-wider text-white/60 mr-1">
            <FaHistory /> Reports:
          </span>
          {evaluations.map((ev, idx) => (
            <button
              key={ev._id || idx}
              type="button"
              onClick={() => setSelectedEval(ev)}
              className={`px-3 py-1 rounded-full text-xs font-semibold border transition ${
                displayEval?._id === ev._id
                  ? "bg-white text-indigo-900 border-white"
                  : "bg-white/10 text-white/80 border-white/20 hover:bg-white/20"
              }`}
            >
              Sub v{ev.submissionVersion} #{ev.attempts} ({ev.status})
            </button>
          ))}
        </div>
      )}

      {loading && !displayEval ? (
        <p className="text-sm text-white/70">Loading AI evaluation status...</p>
      ) : !displayEval ? (
        <div className="p-4 rounded-xl bg-white/5 border border-white/10 text-white/70 text-sm">
          {isTeacher
            ? 'Click "Start AI Evaluation" to analyze this project.'
            : "AI evaluation has not been run for this project yet."}
        </div>
      ) : displayEval.status === "PENDING" || displayEval.status === "PROCESSING" ? (
        <div className="p-5 rounded-xl bg-indigo-500/10 border border-indigo-400/30 text-indigo-100 text-sm flex items-center gap-3">
          <FaSpinner className="animate-spin text-xl shrink-0" />
          <div>
            <p className="font-semibold">
              AI evaluation is {displayEval.status.toLowerCase()} for submission v{displayEval.submissionVersion}...
            </p>
            <p className="text-xs text-indigo-200/80 mt-1">
              Inspecting documentation PDF and GitHub repository with {displayEval.modelName}. This page updates automatically.
            </p>
          </div>
        </div>
      ) : displayEval.status === "FAILED" ? (
        <div className="p-4 rounded-xl bg-red-500/15 border border-red-400/30 text-red-100 text-sm space-y-1">
          <p className="font-semibold flex items-center gap-2">
            <FaExclamationTriangle /> Evaluation Failed ({displayEval.errorCode || "ERROR"})
          </p>
          <p className="text-xs text-red-200/90">{displayEval.errorMessage}</p>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Mandatory AI Disclaimer */}
          <div className="p-3 rounded-xl bg-indigo-500/15 border border-indigo-400/30 text-indigo-100 text-xs">
            AI-generated evaluation. Marks and feedback are suggestions and must be reviewed by the teacher.
          </div>

          {/* Score & Metadata Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="p-4 rounded-xl bg-white/10 border border-white/20">
              <span className="text-xs uppercase tracking-wider text-white/60">AI Rubric Score</span>
              <p className="text-2xl font-bold text-emerald-300 mt-1">
                {displayEval.totalAwardedMarks} / {displayEval.totalMaxMarks}
              </p>
            </div>
            <div className="p-4 rounded-xl bg-white/10 border border-white/20">
              <span className="text-xs uppercase tracking-wider text-white/60">Normalized (/100)</span>
              <p className="text-2xl font-bold text-cyan-200 mt-1">
                {Number(displayEval.normalizedMarks || 0).toFixed(2)} / 100
              </p>
            </div>
            <div className="p-4 rounded-xl bg-white/10 border border-white/20 text-xs text-white/80 space-y-1">
              <p><span className="text-white/50">Model:</span> {displayEval.modelName}</p>
              <p><span className="text-white/50">Submission:</span> v{displayEval.submissionVersion}</p>
              <p><span className="text-white/50">Rubric:</span> v{displayEval.rubricVersion}</p>
            </div>
          </div>

          {/* Technologies */}
          {displayEval.report?.technologiesUsed?.length > 0 && (
            <div>
              <h4 className="text-xs uppercase tracking-wider text-white/60 mb-2">Technologies Detected</h4>
              <div className="flex flex-wrap gap-2">
                {displayEval.report.technologiesUsed.map((tech, i) => (
                  <span
                    key={i}
                    className="px-3 py-1 rounded-full text-xs bg-indigo-500/20 text-indigo-200 border border-indigo-400/30"
                  >
                    {tech}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Narrative Analyses */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
            <div className="p-4 rounded-xl bg-white/5 border border-white/10 space-y-1">
              <h4 className="font-semibold text-indigo-200">Problem Statement Analysis</h4>
              <p className="text-white/80 leading-relaxed">{displayEval.report?.problemStatementAnalysis}</p>
            </div>
            <div className="p-4 rounded-xl bg-white/5 border border-white/10 space-y-1">
              <h4 className="font-semibold text-indigo-200">Proposed Solution Analysis</h4>
              <p className="text-white/80 leading-relaxed">{displayEval.report?.proposedSolutionAnalysis}</p>
            </div>
            <div className="p-4 rounded-xl bg-white/5 border border-white/10 space-y-1">
              <h4 className="font-semibold text-indigo-200">Technical Implementation</h4>
              <p className="text-white/80 leading-relaxed">{displayEval.report?.technicalImplementationAnalysis}</p>
            </div>
            <div className="p-4 rounded-xl bg-white/5 border border-white/10 space-y-1">
              <h4 className="font-semibold text-indigo-200">Architecture &amp; Design</h4>
              <p className="text-white/80 leading-relaxed">{displayEval.report?.architectureAndDesignAnalysis}</p>
            </div>
          </div>

          {/* Criterion-Wise Breakdown */}
          <div>
            <h4 className="text-base font-semibold mb-3">Criterion-Wise AI Evaluation</h4>
            <div className="space-y-3">
              {displayEval.report?.criteriaEvaluations?.map((item, idx) => (
                <div key={idx} className="p-4 rounded-xl bg-white/10 border border-white/20 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-white">{item.criterionName}</span>
                    <div className="flex items-center gap-2">
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                          CONFIDENCE_STYLES[item.confidence] || CONFIDENCE_STYLES.MEDIUM
                        }`}
                      >
                        {item.confidence}
                      </span>
                      <span className="px-3 py-0.5 rounded-full text-xs font-bold bg-white/15 text-emerald-200 border border-white/20">
                        {item.awardedMarks} / {item.maxMarks}
                      </span>
                    </div>
                  </div>
                  <p className="text-sm text-white/85">{item.reason}</p>
                  <p className="text-xs text-white/60">
                    <span className="font-semibold text-white/75">Evidence:</span> {item.evidence}
                  </p>
                </div>
              ))}
            </div>
          </div>

          {/* Strengths, Weaknesses, Suggestions */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-sm">
            <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-400/20">
              <h4 className="font-semibold text-emerald-200 mb-2">Strengths</h4>
              <ul className="list-disc list-inside space-y-1 text-white/80">
                {(displayEval.report?.strengths || []).map((s, i) => <li key={i}>{s}</li>)}
              </ul>
            </div>
            <div className="p-4 rounded-xl bg-red-500/10 border border-red-400/20">
              <h4 className="font-semibold text-red-200 mb-2">Weaknesses</h4>
              <ul className="list-disc list-inside space-y-1 text-white/80">
                {(displayEval.report?.weaknesses || []).map((w, i) => <li key={i}>{w}</li>)}
              </ul>
            </div>
            <div className="p-4 rounded-xl bg-indigo-500/10 border border-indigo-400/20">
              <h4 className="font-semibold text-indigo-200 mb-2">Suggestions</h4>
              <ul className="list-disc list-inside space-y-1 text-white/80">
                {(displayEval.report?.suggestions || []).map((s, i) => <li key={i}>{s}</li>)}
              </ul>
            </div>
          </div>

          <div className="p-4 rounded-xl bg-white/10 border border-white/20 text-sm">
            <h4 className="font-semibold text-white mb-1">Overall Assessment</h4>
            <p className="text-white/80 leading-relaxed">{displayEval.report?.overallAssessment}</p>
          </div>
        </div>
      )}
    </div>
  );
}

export default AIEvaluationPanel;
