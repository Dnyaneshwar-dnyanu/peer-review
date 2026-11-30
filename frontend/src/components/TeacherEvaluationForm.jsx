import { useEffect, useState, useCallback } from "react";
import { FaChalkboardTeacher, FaFilePdf, FaGithub, FaCheckCircle, FaRobot } from "react-icons/fa";
import { toast } from "react-toastify";
import api from "../api/axios";

function TeacherEvaluationForm({ project, maxMarks, onSaved }) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [rubric, setRubric] = useState(null);
  const [aiRef, setAiRef] = useState(null);
  const [peerReviews, setPeerReviews] = useState([]);
  const [criteriaInputs, setCriteriaInputs] = useState([]);
  const [legacyMarks, setLegacyMarks] = useState("");
  const [overallFeedback, setOverallFeedback] = useState("");
  const [savedEval, setSavedEval] = useState(null);

  const projectId = project?._id;

  const loadWorkspace = useCallback(async () => {
    if (!projectId) return;
    try {
      setLoading(true);
      const res = await api.get(`/api/admin/projects/${projectId}/teacher-evaluation`);
      if (res.data.success) {
        const fetchedRubric = res.data.rubric || null;
        const existingEval = res.data.teacherEvaluation || null;
        const fetchedProject = res.data.project || project;

        setRubric(fetchedRubric);
        setAiRef(res.data.latestAIEvaluation || null);
        setSavedEval(existingEval);
        setPeerReviews(fetchedProject?.reviews || []);
        setOverallFeedback(existingEval?.overallFeedback || "");

        if (fetchedRubric && fetchedRubric.criteria?.length > 0) {
          const sortedCriteria = [...fetchedRubric.criteria].sort((a, b) => a.order - b.order);
          const existingMap = new Map(
            (existingEval?.criteriaMarks || []).map((c) => [
              String(c.criterionName).trim().toLowerCase(),
              c
            ])
          );

          // Never auto-fill teacher marks from AI marks; use saved teacher evaluation or blank
          setCriteriaInputs(
            sortedCriteria.map((c) => {
              const prev = existingMap.get(String(c.name).trim().toLowerCase());
              return {
                criterionName: c.name,
                description: c.description || "",
                maxMarks: c.maxMarks,
                awardedMarks: prev ? String(prev.awardedMarks) : "",
                comment: prev?.comment || ""
              };
            })
          );
        } else {
          setCriteriaInputs([]);
          setLegacyMarks(existingEval ? String(existingEval.totalMarks) : "");
        }
      }
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to load teacher evaluation workspace");
    } finally {
      setLoading(false);
    }
  }, [projectId, project]);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  const handleCriterionChange = (index, field, value) => {
    setCriteriaInputs((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, [field]: value } : item))
    );
  };

  const handleViewDocsPdf = async () => {
    if (!projectId || !project?.currentSubmissionVersion) return;
    try {
      const res = await api.get(
        `/api/projects/${projectId}/submissions/${project.currentSubmissionVersion}/pdf`,
        { responseType: "blob", timeout: 60000 }
      );
      const blob = new Blob([res.data], { type: "application/pdf" });
      const url = window.URL.createObjectURL(blob);
      window.open(url, "_blank", "noopener,noreferrer");
      setTimeout(() => window.URL.revokeObjectURL(url), 60000);
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to open project documentation PDF");
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    let payload;
    if (rubric && criteriaInputs.length > 0) {
      for (const item of criteriaInputs) {
        if (item.awardedMarks === "" || item.awardedMarks === null || item.awardedMarks === undefined) {
          toast.error(`Please enter marks for "${item.criterionName}".`);
          return;
        }
        const numeric = Number(item.awardedMarks);
        if (!Number.isFinite(numeric) || numeric < 0 || numeric > item.maxMarks) {
          toast.error(`Marks for "${item.criterionName}" must be between 0 and ${item.maxMarks}.`);
          return;
        }
      }

      payload = {
        criteriaMarks: criteriaInputs.map((item) => ({
          criterionName: item.criterionName,
          awardedMarks: Number(item.awardedMarks),
          comment: item.comment
        })),
        overallFeedback
      };
    } else {
      const numeric = Number(legacyMarks);
      const cap = Number(maxMarks || 100);
      if (legacyMarks === "" || !Number.isFinite(numeric) || numeric < 0 || numeric > cap) {
        toast.error(`Marks must be between 0 and ${cap}.`);
        return;
      }
      payload = {
        totalMarks: numeric,
        overallFeedback
      };
    }

    try {
      setSaving(true);
      const res = await api.put(`/api/admin/projects/${projectId}/teacher-evaluation`, payload);
      if (res.data.success) {
        toast.success(res.data.message || "Teacher evaluation saved!");
        setSavedEval(res.data.teacherEvaluation);
        onSaved?.(res.data.teacherEvaluation);
      }
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to save teacher evaluation");
    } finally {
      setSaving(false);
    }
  };

  if (!projectId) return null;

  if (loading) {
    return <p className="text-white/70 p-4 text-sm">Loading teacher evaluation form...</p>;
  }

  const aiByCriterion = new Map(
    (aiRef?.report?.criteriaEvaluations || []).map((c) => [
      String(c.criterionName).trim().toLowerCase(),
      c
    ])
  );

  const effectiveMax = rubric?.totalMaxMarks || Number(maxMarks || 100);
  const currentTotal =
    rubric && criteriaInputs.length > 0
      ? criteriaInputs.reduce((sum, item) => sum + (Number(item.awardedMarks) || 0), 0)
      : Number(legacyMarks) || 0;
  const roundedTotal = Math.round(currentTotal * 100) / 100;
  const normalizedPreview = effectiveMax > 0 ? ((roundedTotal / effectiveMax) * 100).toFixed(2) : "0.00";

  return (
    <div className="p-5 rounded-2xl bg-slate-900/40 border border-slate-700/40 backdrop-blur-md text-white space-y-5">
      {/* Header + Quick Artifact Links */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/10 pb-4">
        <div>
          <h3 className="text-xl font-semibold flex items-center gap-2">
            <FaChalkboardTeacher className="text-indigo-300" /> Teacher Evaluation
          </h3>
          <p className="text-xs text-white/60 mt-1">
            Enter independent teacher marks and feedback. AI marks remain separate suggestions.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {project.githubUrl && (
            <a
              href={project.githubUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 text-white border border-white/20 hover:bg-white/20 transition"
            >
              <FaGithub /> GitHub Repo
            </a>
          )}
          {project.currentSubmissionVersion > 0 && (
            <button
              type="button"
              onClick={handleViewDocsPdf}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-500/20 text-indigo-200 border border-indigo-400/30 hover:bg-indigo-500/30 transition"
            >
              <FaFilePdf /> View Docs PDF (v{project.currentSubmissionVersion})
            </button>
          )}
        </div>
      </div>

      {/* Independent Score Summary Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="p-3.5 rounded-xl bg-white/10 border border-white/20">
          <span className="text-[11px] uppercase tracking-wider text-white/60">Teacher Score</span>
          <p className="text-xl font-bold text-emerald-300 mt-0.5">
            {roundedTotal} / {effectiveMax}
          </p>
        </div>
        <div className="p-3.5 rounded-xl bg-white/10 border border-white/20">
          <span className="text-[11px] uppercase tracking-wider text-white/60">Normalized (/100)</span>
          <p className="text-xl font-bold text-cyan-200 mt-0.5">{normalizedPreview} / 100</p>
        </div>
        <div className="p-3.5 rounded-xl bg-white/10 border border-white/20">
          <span className="text-[11px] uppercase tracking-wider text-white/60">AI Reference</span>
          <p className="text-sm font-semibold text-indigo-200 mt-1 flex items-center gap-1.5">
            <FaRobot />
            {aiRef
              ? `${aiRef.totalAwardedMarks} / ${aiRef.totalMaxMarks} (${Number(aiRef.normalizedMarks).toFixed(2)}/100)`
              : "Not run yet"}
          </p>
        </div>
      </div>

      {savedEval && (
        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-emerald-500/20 text-emerald-200 border border-emerald-400/30 text-xs font-semibold">
          <FaCheckCircle /> Saved on {new Date(savedEval.evaluatedAt).toLocaleString()}
        </div>
      )}

      {/* Teacher Evaluation Form */}
      <form onSubmit={handleSubmit} className="space-y-4">
        {rubric && criteriaInputs.length > 0 ? (
          <div className="space-y-3">
            {criteriaInputs.map((item, idx) => {
              const aiCrit = aiByCriterion.get(String(item.criterionName).trim().toLowerCase());
              return (
                <div
                  key={item.criterionName}
                  className="p-4 rounded-xl bg-white/10 border border-white/20 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-semibold text-white">{item.criterionName}</p>
                      {item.description && (
                        <p className="text-xs text-white/60">{item.description}</p>
                      )}
                    </div>

                    {aiCrit && (
                      <span className="px-2.5 py-0.5 rounded-full text-[11px] bg-indigo-500/20 text-indigo-200 border border-indigo-400/30">
                        AI Ref: {aiCrit.awardedMarks} / {aiCrit.maxMarks}
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                    <div>
                      <label className="block text-[11px] text-white/70 mb-1">
                        Teacher Marks (Max: {item.maxMarks})
                      </label>
                      <input
                        type="number"
                        min="0"
                        max={item.maxMarks}
                        step="any"
                        required
                        aria-label={`Marks for ${item.criterionName}`}
                        value={item.awardedMarks}
                        onChange={(e) =>
                          handleCriterionChange(idx, "awardedMarks", e.target.value)
                        }
                        placeholder={`0 - ${item.maxMarks}`}
                        className="w-full p-2.5 rounded-lg bg-white/20 text-white placeholder-white/50 border border-white/30 focus:bg-white/30 outline-none text-sm"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-[11px] text-white/70 mb-1">
                        Criterion Note (Optional)
                      </label>
                      <input
                        type="text"
                        value={item.comment}
                        onChange={(e) => handleCriterionChange(idx, "comment", e.target.value)}
                        placeholder="Criterion-specific remarks..."
                        className="w-full p-2.5 rounded-lg bg-white/20 text-white placeholder-white/50 border border-white/30 focus:bg-white/30 outline-none text-sm"
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div>
            <label className="block text-sm text-white/80 mb-1">
              Teacher Marks (Max: {effectiveMax})
            </label>
            <input
              type="number"
              min="0"
              max={effectiveMax}
              step="any"
              required
              value={legacyMarks}
              onChange={(e) => setLegacyMarks(e.target.value)}
              placeholder={`Enter marks (0 - ${effectiveMax})`}
              className="w-full p-3 rounded-xl bg-white/20 text-white placeholder-white/50 border border-white/30 focus:bg-white/30 outline-none"
            />
          </div>
        )}

        <div>
          <label className="block text-sm text-white/80 mb-1">Overall Teacher Feedback</label>
          <textarea
            rows="3"
            value={overallFeedback}
            onChange={(e) => setOverallFeedback(e.target.value)}
            placeholder="Write constructive academic feedback for the student(s)..."
            className="w-full p-3 rounded-xl bg-white/20 text-white placeholder-white/60 border border-white/30 focus:bg-white/30 outline-none"
          />
        </div>

        <button
          type="submit"
          disabled={saving}
          className="w-full py-3 rounded-xl bg-white text-indigo-900 font-semibold hover:bg-gray-200 transition disabled:opacity-50"
        >
          {saving ? "Saving Evaluation..." : savedEval ? "Update Teacher Evaluation" : "Save Teacher Evaluation"}
        </button>
      </form>

      {/* Peer Reviews Reference */}
      <div className="pt-4 border-t border-white/10 space-y-3">
        <h4 className="text-base font-semibold">
          Student Peer Feedback ({peerReviews.length})
        </h4>
        {peerReviews.length === 0 ? (
          <p className="text-xs text-white/60 italic">No peer reviews submitted yet.</p>
        ) : (
          <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
            {peerReviews.map((rev, i) => (
              <div key={rev._id || i} className="p-3 rounded-xl bg-white/5 border border-white/10 text-xs space-y-1">
                <div className="flex justify-between text-white/70">
                  <span className="font-semibold text-indigo-200">
                    {rev.reviewerID?.name || "Student"} {rev.reviewerID?.usn ? `(${rev.reviewerID.usn})` : ""}
                  </span>
                  <span className="font-bold text-emerald-200">Marks: {rev.marks}</span>
                </div>
                {rev.comment && <p className="text-white/80">{rev.comment}</p>}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export default TeacherEvaluationForm;
