import { useState } from "react";
import { IoMdClose } from "react-icons/io";
import { FaFilePdf, FaGithub, FaUpload } from "react-icons/fa";
import { toast } from "react-toastify";
import api from "../api/axios";

const GITHUB_REPO_REGEX = /^https:\/\/(www\.)?github\.com\/[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?\/[a-zA-Z0-9._-]+(?:\.git)?\/?$/;

function UpdateSubmissionModal({ isOpen, project, aiEvaluationEnabled, onClose, onUpdated }) {
  const [title, setTitle] = useState(project?.title || "");
  const [description, setDescription] = useState(project?.description || "");
  const [githubUrl, setGithubUrl] = useState(project?.githubUrl || "");
  const [documentationPdf, setDocumentationPdf] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  if (!isOpen) return null;

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    if (file.type && file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
      toast.error("Only PDF files are supported.");
      return;
    }

    if (file.size > 10 * 1024 * 1024) {
      toast.error("Documentation PDF must be 10 MB or smaller.");
      return;
    }

    setDocumentationPdf(file);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (!title || title.trim().length <= 3) {
      return toast.error("Project title must be at least 4 characters.");
    }

    const trimmedGithub = githubUrl.trim();
    if (aiEvaluationEnabled && !trimmedGithub) {
      return toast.error("GitHub repository URL is required.");
    }

    if (trimmedGithub && !GITHUB_REPO_REGEX.test(trimmedGithub)) {
      return toast.error("Please enter a valid GitHub URL (https://github.com/owner/repo).");
    }

    if (aiEvaluationEnabled && !documentationPdf && !project?.latestSubmissionId?.documentationPdf?.fileId) {
      return toast.error("Please upload a project documentation PDF.");
    }

    try {
      setSubmitting(true);
      const formData = new FormData();
      formData.append("title", title.trim());
      formData.append("description", description);
      formData.append("githubUrl", trimmedGithub);
      if (documentationPdf) {
        formData.append("documentationPdf", documentationPdf);
      }

      const res = await api.put(`/api/projects/${project._id}/submission`, formData, {
        headers: { "Content-Type": "multipart/form-data" },
        timeout: 60000
      });

      if (res.data.success) {
        toast.success(res.data.message || "Submission updated!");
        onUpdated?.(res.data);
        onClose();
      }
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to update submission");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="w-full max-w-2xl bg-white/10 backdrop-blur-xl border border-white/20 rounded-2xl shadow-2xl p-6 text-white animate-fadeIn">
        <div className="flex items-center justify-between border-b border-white/20 pb-3 mb-5">
          <div>
            <h2 className="text-2xl font-bold">Update Project Submission</h2>
            <p className="text-xs text-white/70 mt-1">
              Saves a new submission version while keeping previously evaluated versions identifiable.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close update submission modal"
            className="text-white/80 hover:text-white text-2xl"
          >
            <IoMdClose />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs text-white/70 mb-1">Project Title</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full p-3 rounded-lg bg-white/20 border border-white/30 text-white placeholder-white/60 focus:bg-white/30 outline-none"
              placeholder="Project title"
            />
          </div>

          <div>
            <label className="block text-xs text-white/70 mb-1">Project Description</label>
            <textarea
              rows="3"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full p-3 rounded-lg bg-white/20 border border-white/30 text-white placeholder-white/60 focus:bg-white/30 outline-none"
              placeholder="Project overview"
            />
          </div>

          <div>
            <label className="block text-xs text-white/70 mb-1">Public GitHub Repository URL</label>
            <div className="relative">
              <FaGithub className="absolute left-3 top-3.5 text-white/70 text-lg" />
              <input
                type="url"
                value={githubUrl}
                onChange={(e) => setGithubUrl(e.target.value)}
                placeholder="https://github.com/owner/repository"
                className="w-full p-3 pl-10 rounded-lg bg-white/20 border border-white/30 text-white placeholder-white/60 focus:bg-white/30 outline-none"
              />
            </div>
          </div>

          <div className="p-4 rounded-xl bg-white/10 border border-white/20 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold">Replace Documentation PDF (Optional)</p>
              <p className="text-xs text-white/60">
                {documentationPdf
                  ? `Selected: ${documentationPdf.name}`
                  : project?.latestSubmissionId?.documentationPdf?.filename
                  ? `Current PDF: ${project.latestSubmissionId.documentationPdf.filename}`
                  : "Upload a text-based PDF (max 10 MB)"}
              </p>
            </div>
            <label className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-500/20 text-indigo-200 border border-indigo-400/30 hover:bg-indigo-500/30 transition text-sm font-semibold cursor-pointer">
              <FaUpload />
              <span>{documentationPdf ? "Change PDF" : "Choose PDF"}</span>
              <input
                type="file"
                accept="application/pdf,.pdf"
                onChange={handleFileChange}
                className="hidden"
              />
            </label>
          </div>

          {documentationPdf && (
            <p className="inline-flex items-center gap-2 text-xs text-emerald-200">
              <FaFilePdf /> Ready to upload new PDF as v{(project?.currentSubmissionVersion || 0) + 1}
            </p>
          )}

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg bg-white/10 border border-white/20 hover:bg-white/20 text-sm"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 rounded-lg bg-white text-indigo-900 font-semibold hover:bg-gray-200 disabled:opacity-50 text-sm"
            >
              {submitting ? "Updating..." : "Save New Version"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default UpdateSubmissionModal;
