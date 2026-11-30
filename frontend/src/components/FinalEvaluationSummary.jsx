import { useEffect, useState, useCallback } from "react";
import { FaAward, FaCheckCircle, FaClock, FaHistory } from "react-icons/fa";
import { toast } from "react-toastify";
import api from "../api/axios";
import ConfirmModal from "./ConfirmModel";

const formatScore = (val) =>
  typeof val === "number" && Number.isFinite(val) ? val.toFixed(2) : "Pending";

function FinalEvaluationSummary({ project, isTeacher = false, onPublished }) {
  const [finalEval, setFinalEval] = useState(project?.finalEvaluation || null);
  const [loading, setLoading] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [showConfirmPublish, setShowConfirmPublish] = useState(false);

  const projectId = project?._id;
  const externalStatus = project?.finalEvaluation?.status;
  const externalMarks = project?.finalEvaluation?.finalMarks;

  const fetchFinalEvaluation = useCallback(async () => {
    if (!projectId) return;
    try {
      setLoading(true);
      const res = await api.get(`/api/projects/${projectId}/final-evaluation`);
      if (res.data.success) {
        setFinalEval(res.data.finalEvaluation || null);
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
    fetchFinalEvaluation();
  }, [fetchFinalEvaluation, externalStatus, externalMarks]);

  const handlePublish = async () => {
    if (!projectId) return;
    try {
      setPublishing(true);
      const res = await api.post(`/api/admin/projects/${projectId}/publish-final-marks`);
      if (res.data.success) {
        toast.success(res.data.message || "Final marks published!");
        setFinalEval(res.data.finalEvaluation);
        setShowConfirmPublish(false);
        onPublished?.(res.data.finalEvaluation);
      }
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to publish final marks");
    } finally {
      setPublishing(false);
    }
  };

  if (!projectId) return null;

  const status = finalEval?.status || "PENDING";
  const isPublished = status === "PUBLISHED";
  const isReady = status === "READY_FOR_APPROVAL";

  const statusPillClass = isPublished
    ? "bg-emerald-500/20 text-emerald-200 border-emerald-400/30"
    : isReady
    ? "bg-indigo-500/20 text-indigo-200 border-indigo-400/30"
    : "bg-yellow-500/15 text-yellow-200 border-yellow-400/30";

  return (
    <>
      <div className="p-5 rounded-2xl bg-slate-900/40 border border-slate-700/40 backdrop-blur-md text-white space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/10 pb-4">
          <div>
            <h3 className="text-xl font-semibold flex items-center gap-2">
              <FaAward className="text-amber-300" /> Final Evaluation Summary
            </h3>
            <p className="text-xs text-white/60 mt-1">
              Final Marks = (AI Marks + Teacher Marks + Average Peer Marks) / 3 (normalized /100)
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border ${statusPillClass}`}
            >
              {isPublished ? <FaCheckCircle /> : <FaClock />}
              {status.replace(/_/g, " ")}
            </span>

            {isTeacher && !isPublished && (
              <button
                type="button"
                disabled={!isReady || publishing}
                onClick={() => setShowConfirmPublish(true)}
                className="px-4 py-2 rounded-lg bg-white text-indigo-900 font-semibold text-xs hover:bg-gray-200 disabled:opacity-50 transition"
              >
                {publishing ? "Publishing..." : "Approve & Publish Final Marks"}
              </button>
            )}
          </div>
        </div>

        {loading && !finalEval ? (
          <p className="text-sm text-white/70">Calculating final evaluation...</p>
        ) : !isTeacher && !isPublished ? (
          <div className="p-4 rounded-xl bg-yellow-500/10 border border-yellow-400/30 text-yellow-200 text-sm">
            Final marks are currently <strong>PENDING</strong> until AI, teacher, and peer evaluations are completed and published by your teacher.
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div className="p-4 rounded-xl bg-white/10 border border-white/20">
                <span className="text-[11px] uppercase tracking-wider text-white/60">AI Marks (1/3)</span>
                <p className="text-xl font-bold text-indigo-200 mt-1">
                  {typeof finalEval?.aiMarks === "number" ? `${formatScore(finalEval.aiMarks)} / 100` : "Pending"}
                </p>
              </div>
              <div className="p-4 rounded-xl bg-white/10 border border-white/20">
                <span className="text-[11px] uppercase tracking-wider text-white/60">Teacher Marks (1/3)</span>
                <p className="text-xl font-bold text-amber-200 mt-1">
                  {typeof finalEval?.teacherMarks === "number" ? `${formatScore(finalEval.teacherMarks)} / 100` : "Pending"}
                </p>
              </div>
              <div className="p-4 rounded-xl bg-white/10 border border-white/20">
                <span className="text-[11px] uppercase tracking-wider text-white/60">Peer Avg (1/3)</span>
                <p className="text-xl font-bold text-cyan-200 mt-1">
                  {typeof finalEval?.peerAvgMarks === "number" ? `${formatScore(finalEval.peerAvgMarks)} / 100` : "Pending"}
                </p>
              </div>
              <div className="p-4 rounded-xl bg-emerald-500/15 border border-emerald-400/30">
                <span className="text-[11px] uppercase tracking-wider text-emerald-200/80">Final Marks</span>
                <p className="text-2xl font-extrabold text-emerald-300 mt-1">
                  {typeof finalEval?.finalMarks === "number" ? `${formatScore(finalEval.finalMarks)} / 100` : "Pending"}
                </p>
              </div>
            </div>

            {finalEval?.publishedAt && (
              <p className="text-xs text-emerald-200">
                Approved &amp; published on {new Date(finalEval.publishedAt).toLocaleString()}
              </p>
            )}

            {isTeacher && finalEval?.history?.length > 0 && (
              <div className="pt-3 border-t border-white/10">
                <p className="inline-flex items-center gap-1.5 text-xs uppercase tracking-wider text-white/60 mb-2">
                  <FaHistory /> Calculation Snapshots ({finalEval.history.length})
                </p>
                <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1 text-xs">
                  {[...finalEval.history].reverse().slice(0, 5).map((snap, idx) => (
                    <div
                      key={idx}
                      className="flex flex-wrap justify-between gap-2 p-2 rounded-lg bg-white/5 border border-white/10 text-white/75"
                    >
                      <span>
                        {snap.status} ({snap.triggerReason || "update"})
                      </span>
                      <span>
                        {typeof snap.finalMarks === "number" ? `${formatScore(snap.finalMarks)}/100` : "Pending"} •{" "}
                        {new Date(snap.calculatedAt).toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {showConfirmPublish && (
        <ConfirmModal
          isOpen={showConfirmPublish}
          title="Approve & Publish Final Marks"
          message={`Publish final marks (${formatScore(finalEval?.finalMarks)} / 100) for "${project.title}"? Students will be able to view their published final score.`}
          onConfirm={handlePublish}
          onCancel={() => setShowConfirmPublish(false)}
        />
      )}
    </>
  );
}

export default FinalEvaluationSummary;
