import { useEffect, useState, useCallback } from "react";
import { IoMdClose } from "react-icons/io";
import { FaFilePdf, FaUpload, FaCheckCircle, FaHistory } from "react-icons/fa";
import { toast } from "react-toastify";
import api from "../api/axios";
import RubricEditor from "./RubricEditor";

function RubricModal({ isOpen, roomId, onClose, onRubricUpdated }) {
  const [loading, setLoading] = useState(true);
  const [versions, setVersions] = useState([]);
  const [selectedVersion, setSelectedVersion] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [confirming, setConfirming] = useState(false);

  // Draft state for uploading a new rubric version
  const [draftRubric, setDraftRubric] = useState(null);
  const [draftEditorState, setDraftEditorState] = useState({
    criteria: [],
    totalMaxMarks: "",
    evaluationInstructions: ""
  });
  const [draftConfirmedInUi, setDraftConfirmedInUi] = useState(false);

  const fetchRubric = useCallback(async () => {
    if (!roomId) return;
    try {
      setLoading(true);
      const res = await api.get(`/api/admin/rooms/${roomId}/rubric`);
      const fetchedVersions = res.data.versions || [];
      setVersions(fetchedVersions);
      setSelectedVersion(res.data.activeRubric || fetchedVersions[0] || null);
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to load evaluation rubric");
    } finally {
      setLoading(false);
    }
  }, [roomId]);

  useEffect(() => {
    if (isOpen) {
      setDraftRubric(null);
      setDraftConfirmedInUi(false);
      fetchRubric();
    }
  }, [isOpen, fetchRubric]);

  if (!isOpen) return null;

  const handleViewPdf = async (rubric) => {
    if (!rubric?._id) return;
    try {
      const res = await api.get(`/api/admin/rooms/${roomId}/rubric/${rubric._id}/pdf`, {
        responseType: "blob",
        timeout: 60000
      });
      const blob = new Blob([res.data], { type: "application/pdf" });
      const url = window.URL.createObjectURL(blob);
      window.open(url, "_blank", "noopener,noreferrer");
      setTimeout(() => window.URL.revokeObjectURL(url), 60000);
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to open rubric PDF");
    }
  };

  const handleUploadNewPdf = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    if (file.type && file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
      toast.error("Please select a valid PDF file.");
      return;
    }

    const formData = new FormData();
    formData.append("criteriaPdf", file);

    try {
      setUploading(true);
      const res = await api.post(`/api/admin/rooms/${roomId}/rubric/upload`, formData, {
        headers: { "Content-Type": "multipart/form-data" },
        timeout: 60000
      });

      if (res.data.success) {
        const rubric = res.data.rubric;
        setDraftRubric(rubric);
        setDraftEditorState({
          criteria: rubric.criteria || [],
          totalMaxMarks: rubric.totalMaxMarks || "",
          evaluationInstructions: rubric.evaluationInstructions || ""
        });
        setDraftConfirmedInUi(false);
        toast.success("Criteria PDF extracted. Review and confirm below.");
        if (res.data.extractionWarnings?.length) {
          toast.info(res.data.extractionWarnings[0]);
        }
      }
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to process criteria PDF");
    } finally {
      setUploading(false);
    }
  };

  const handleSaveConfirmedVersion = async () => {
    if (!draftRubric?._id) return;
    if (!draftConfirmedInUi) {
      toast.error("Please click Confirm Rubric after reviewing the extracted criteria.");
      return;
    }

    try {
      setConfirming(true);
      const res = await api.put(
        `/api/admin/rooms/${roomId}/rubric/${draftRubric._id}/confirm`,
        draftEditorState
      );

      if (res.data.success) {
        toast.success(res.data.message || "Rubric version confirmed!");
        setDraftRubric(null);
        setDraftConfirmedInUi(false);
        await fetchRubric();
        onRubricUpdated?.();
      }
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to confirm rubric");
    } finally {
      setConfirming(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="w-full max-w-4xl max-h-[90vh] overflow-y-auto bg-white/10 backdrop-blur-xl border border-white/20 rounded-2xl shadow-2xl p-6 text-white animate-fadeIn">
        <div className="flex items-center justify-between border-b border-white/20 pb-4 mb-5">
          <div>
            <h2 className="text-2xl font-bold">Project Evaluation Criteria</h2>
            <p className="text-xs text-white/70 mt-1">
              View confirmed criteria, original PDF, version history, or upload a new rubric version.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close rubric modal"
            className="text-white/80 hover:text-white text-2xl p-1"
          >
            <IoMdClose />
          </button>
        </div>

        {loading ? (
          <p className="text-white/70 py-8 text-center">Loading evaluation rubric...</p>
        ) : (
          <div className="space-y-6">
            {/* Upload New Version */}
            <div className="p-4 rounded-xl bg-white/10 border border-white/20 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="font-semibold text-white">Upload Criteria PDF</h3>
                <p className="text-xs text-white/70">
                  Existing confirmed versions are preserved for historical evaluations.
                </p>
              </div>
              <label className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-500/30 text-indigo-100 border border-indigo-400/40 hover:bg-indigo-500/40 transition font-semibold text-sm cursor-pointer">
                <FaUpload />
                <span>{uploading ? "Extracting PDF..." : "Upload New Rubric PDF"}</span>
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  disabled={uploading}
                  onChange={handleUploadNewPdf}
                  className="hidden"
                />
              </label>
            </div>

            {/* Draft Review Interface */}
            {draftRubric && (
              <div className="space-y-4 p-4 rounded-2xl bg-indigo-500/10 border border-indigo-400/30">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-indigo-200">
                    New Draft: Version {draftRubric.version} ({draftRubric.sourcePdf?.filename})
                  </span>
                  <button
                    type="button"
                    onClick={() => handleViewPdf(draftRubric)}
                    className="inline-flex items-center gap-1.5 text-xs px-3 py-1 rounded-md bg-white/10 border border-white/20 hover:bg-white/20"
                  >
                    <FaFilePdf /> View Uploaded PDF
                  </button>
                </div>

                <RubricEditor
                  criteria={draftEditorState.criteria}
                  totalMaxMarks={draftEditorState.totalMaxMarks}
                  evaluationInstructions={draftEditorState.evaluationInstructions}
                  onChange={(next) => {
                    setDraftEditorState(next);
                    setDraftConfirmedInUi(false);
                  }}
                  confirmed={draftConfirmedInUi}
                  onToggleConfirm={setDraftConfirmedInUi}
                />

                <div className="flex justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => setDraftRubric(null)}
                    className="px-4 py-2 rounded-lg bg-white/10 border border-white/20 hover:bg-white/20 text-sm"
                  >
                    Discard Draft
                  </button>
                  <button
                    type="button"
                    disabled={!draftConfirmedInUi || confirming}
                    onClick={handleSaveConfirmedVersion}
                    className="px-5 py-2 rounded-lg bg-white text-indigo-900 font-semibold hover:bg-gray-200 disabled:opacity-50 text-sm"
                  >
                    {confirming ? "Saving..." : "Save Confirmed Rubric"}
                  </button>
                </div>
              </div>
            )}

            {/* Version Selector & Viewer */}
            {versions.length === 0 ? (
              <div className="p-6 rounded-xl bg-yellow-500/10 border border-yellow-400/30 text-yellow-200 text-sm">
                No evaluation criteria rubric has been uploaded for this classroom yet. Upload a PDF above to enable AI-assisted evaluation.
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 text-xs uppercase tracking-wider text-white/60 mr-2">
                    <FaHistory /> Versions:
                  </span>
                  {versions.map((ver) => (
                    <button
                      key={ver._id}
                      type="button"
                      onClick={() => setSelectedVersion(ver)}
                      className={`px-3 py-1 rounded-full text-xs font-semibold border transition ${
                        selectedVersion?._id === ver._id
                          ? "bg-white text-indigo-900 border-white"
                          : "bg-white/10 text-white/80 border-white/20 hover:bg-white/20"
                      }`}
                    >
                      v{ver.version} ({ver.status})
                    </button>
                  ))}
                </div>

                {selectedVersion && (
                  <div className="p-4 rounded-xl bg-slate-900/40 border border-slate-700/40 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-lg">Version {selectedVersion.version}</span>
                          <span
                            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold border ${
                              selectedVersion.status === "CONFIRMED"
                                ? "bg-emerald-500/20 text-emerald-200 border-emerald-400/30"
                                : selectedVersion.status === "ARCHIVED"
                                ? "bg-white/10 text-white/70 border-white/20"
                                : "bg-yellow-500/10 text-yellow-200 border-yellow-400/30"
                            }`}
                          >
                            <FaCheckCircle /> {selectedVersion.status}
                          </span>
                        </div>
                        <p className="text-xs text-white/60">
                          File: {selectedVersion.sourcePdf?.filename} • Total Max Marks:{" "}
                          <span className="text-white font-semibold">{selectedVersion.totalMaxMarks}</span>
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleViewPdf(selectedVersion)}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-500/20 text-indigo-200 border border-indigo-400/30 hover:bg-indigo-500/30 transition text-sm font-semibold"
                      >
                        <FaFilePdf /> View Uploaded PDF
                      </button>
                    </div>

                    {selectedVersion.evaluationInstructions && (
                      <div className="p-3 rounded-lg bg-white/5 border border-white/10 text-sm text-white/80">
                        <span className="block text-xs uppercase tracking-wider text-white/50 mb-1">
                          Evaluation Instructions
                        </span>
                        {selectedVersion.evaluationInstructions}
                      </div>
                    )}

                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-sm">
                        <thead>
                          <tr className="border-b border-white/20 text-white/70 text-xs uppercase">
                            <th className="py-2 pr-3">#</th>
                            <th className="py-2 pr-3">Criterion</th>
                            <th className="py-2 pr-3">Description</th>
                            <th className="py-2 text-right">Max Marks</th>
                          </tr>
                        </thead>
                        <tbody>
                          {selectedVersion.criteria.map((c, idx) => (
                            <tr key={idx} className="border-b border-white/10">
                              <td className="py-2.5 pr-3 text-white/60">{idx + 1}</td>
                              <td className="py-2.5 pr-3 font-medium text-white">{c.name}</td>
                              <td className="py-2.5 pr-3 text-white/75">{c.description || "—"}</td>
                              <td className="py-2.5 text-right font-semibold text-indigo-200">
                                {c.maxMarks}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default RubricModal;
