import { useEffect, useState, useCallback } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import { IoArrowBackOutline } from "react-icons/io5";
import { FaFilePdf, FaGithub, FaUpload, FaHistory } from "react-icons/fa";
import { toast } from "react-toastify";
import api from "../api/axios";
import Loader from "../components/Loader";
import UpdateSubmissionModal from "../components/UpdateSubmissionModal";
import AIEvaluationPanel from "../components/AIEvaluationPanel";
import FinalEvaluationSummary from "../components/FinalEvaluationSummary";

function StudentProjectDetails() {
  const { projectID } = useParams();
  const navigate = useNavigate();
  const [project, setProject] = useState(null);
  const [room, setRoom] = useState(null);
  const [submissions, setSubmissions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showUpdateModal, setShowUpdateModal] = useState(false);

  const fetchDetails = useCallback(async () => {
    try {
      setLoading(true);
      const res = await api.get(`/api/projects/${projectID}/getInfo`);
      if (res.data.success && res.data.project) {
        setProject(res.data.project);
        setRoom(res.data.room || null);
        setSubmissions(res.data.submissionVersions || []);
      }
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to load project details");
      navigate("/student/dashboard");
    } finally {
      setLoading(false);
    }
  }, [projectID, navigate]);

  useEffect(() => {
    fetchDetails();
  }, [fetchDetails]);

  const handleViewPdf = async (version = "latest", download = false) => {
    try {
      const res = await api.get(
        `/api/projects/${projectID}/submissions/${version}/pdf${download ? "?download=1" : ""}`,
        { responseType: "blob", timeout: 60000 }
      );
      const blob = new Blob([res.data], { type: "application/pdf" });
      const url = window.URL.createObjectURL(blob);
      if (download) {
        const link = document.createElement("a");
        link.href = url;
        link.setAttribute("download", `project-v${version}.pdf`);
        document.body.appendChild(link);
        link.click();
        link.remove();
      } else {
        window.open(url, "_blank", "noopener,noreferrer");
      }
      setTimeout(() => window.URL.revokeObjectURL(url), 60000);
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to load documentation PDF");
    }
  };

  if (loading) return <Loader />;
  if (!project) return null;

  return (
    <div className="min-h-screen bg-gradient-to-br from-indigo-900 via-zinc-900 to-black md:p-8 p-6">
      <Link
        to="/student/dashboard"
        className="md:absolute relative sm:mb-0 mb-3 inline-flex items-center gap-2 py-2 px-3 border border-white/10 bg-white/65 font-semibold rounded-md"
      >
        <IoArrowBackOutline className="text-zinc-600" /> Back to Dashboard
      </Link>

      <div className="max-w-5xl mx-auto bg-white/10 backdrop-blur-xl border border-white/20 rounded-2xl shadow-xl p-6 md:p-8 text-white">
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-6">
          <div>
            <h1 className="text-3xl md:text-4xl font-bold capitalize">{project.title}</h1>
            {room && (
              <p className="text-white/70 text-sm mt-1">
                {room.roomName} • Sem {room.semester} • Sec {room.section} •{" "}
                <span className={room.status === "OPEN" ? "text-emerald-300" : "text-red-300"}>
                  {room.status}
                </span>
              </p>
            )}
          </div>

          {room?.status === "OPEN" && (
            <button
              type="button"
              onClick={() => setShowUpdateModal(true)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-white text-indigo-900 font-semibold hover:bg-gray-200 transition"
            >
              <FaUpload /> Update Submission
            </button>
          )}
        </div>

        <p className="text-white/80 leading-relaxed mb-5">{project.description}</p>

        <div className="flex flex-wrap gap-3 mb-6 text-sm">
          <span className="px-4 py-1.5 rounded-full bg-indigo-500/20 text-indigo-200 border border-indigo-400/30">
            {project.student?.name} ({project.student?.usn})
          </span>
          <span className="px-4 py-1.5 rounded-full bg-cyan-500/20 text-cyan-200 border border-cyan-400/30">
            Submission v{project.currentSubmissionVersion || 0}
          </span>
          <span className="px-4 py-1.5 rounded-full bg-white/10 text-white/80 border border-white/20">
            {new Date(project.submittedAt).toLocaleDateString()}
          </span>
        </div>

        {/* Submission Artifacts */}
        <div className="p-5 rounded-2xl bg-slate-900/40 border border-slate-700/40 space-y-4 mb-8">
          <h2 className="text-xl font-semibold">Project Documentation &amp; Repository</h2>

          <div className="flex flex-wrap gap-3">
            {project.githubUrl ? (
              <a
                href={project.githubUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-white/10 text-white border border-white/20 hover:bg-white/20 transition text-sm font-semibold"
              >
                <FaGithub /> {project.githubUrl}
              </a>
            ) : (
              <span className="text-sm text-white/60">No GitHub repository URL submitted.</span>
            )}

            {project.latestSubmissionId?.documentationPdf?.fileId ? (
              <button
                type="button"
                onClick={() => handleViewPdf(project.currentSubmissionVersion || "latest", false)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-500/20 text-indigo-200 border border-indigo-400/30 hover:bg-indigo-500/30 transition text-sm font-semibold"
              >
                <FaFilePdf /> View Documentation PDF ({project.latestSubmissionId.documentationPdf.filename})
              </button>
            ) : (
              <span className="text-sm text-white/60">No documentation PDF uploaded.</span>
            )}
          </div>

          {submissions.length > 0 && (
            <div className="pt-3 border-t border-white/10">
              <p className="inline-flex items-center gap-2 text-xs uppercase tracking-wider text-white/60 mb-3">
                <FaHistory /> Version History
              </p>
              <div className="space-y-2">
                {submissions.map((sub) => (
                  <div
                    key={sub._id || sub.version}
                    className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-white/5 border border-white/10 text-sm"
                  >
                    <div>
                      <span className="font-semibold text-indigo-200">v{sub.version}</span>{" "}
                      <span className="text-white/80">• {sub.title}</span>
                      <p className="text-xs text-white/50">
                        Submitted {new Date(sub.submittedAt).toLocaleString()}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {sub.githubUrl && (
                        <a
                          href={sub.githubUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-3 py-1 rounded-md bg-white/10 border border-white/20 hover:bg-white/20 text-xs inline-flex items-center gap-1"
                        >
                          <FaGithub /> Repo
                        </a>
                      )}
                      {sub.documentationPdf?.fileId && (
                        <button
                          type="button"
                          onClick={() => handleViewPdf(sub.version, false)}
                          className="px-3 py-1 rounded-md bg-indigo-500/20 text-indigo-200 border border-indigo-400/30 hover:bg-indigo-500/30 text-xs inline-flex items-center gap-1"
                        >
                          <FaFilePdf /> View PDF
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Final Evaluation Summary (visible to owning student once published) */}
        <div className="mb-8">
          <FinalEvaluationSummary project={project} isTeacher={false} />
        </div>

        {/* AI Evaluation Report (read-only for owning student) */}
        <div className="mb-8">
          <AIEvaluationPanel
            project={project}
            isTeacher={false}
            roomRubricConfirmed={room?.rubricStatus === "CONFIRMED"}
          />
        </div>

        {/* Review Summary */}
        <div>
          <h2 className="text-xl font-semibold mb-4">Peer Feedback &amp; Marks</h2>
          <p className="text-white/80 mb-4">
            Peer Average:{" "}
            <span className="font-bold text-emerald-300">
              {project.peerEvaluationSummary?.validReviewCount > 0
                ? `${Number(project.peerEvaluationSummary.peerAvgNormalizedMarks ?? project.avgMarks).toFixed(2)} / 100 (${project.peerEvaluationSummary.validReviewCount} reviews)`
                : project.reviews?.length > 0
                ? `${project.avgMarks}`
                : "Pending"}
            </span>
          </p>
          {project.reviews?.length > 0 ? (
            <div className="space-y-3">
              {project.reviews.map((review, index) => (
                <div key={review._id || index} className="p-4 rounded-xl bg-white/10 border border-white/20">
                  <p className="text-sm text-white/80">
                    <span className="font-semibold text-white">Marks:</span> {review.marks}
                  </p>
                  {review.comment && (
                    <p className="text-sm text-white/70 mt-1">{review.comment}</p>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="p-4 rounded-xl bg-yellow-500/10 border border-yellow-400/30 text-yellow-200 text-sm">
              No reviews submitted yet.
            </div>
          )}
        </div>
      </div>

      <UpdateSubmissionModal
        isOpen={showUpdateModal}
        project={project}
        aiEvaluationEnabled={Boolean(room?.aiEvaluationEnabled)}
        onClose={() => setShowUpdateModal(false)}
        onUpdated={() => fetchDetails()}
      />
    </div>
  );
}

export default StudentProjectDetails;
