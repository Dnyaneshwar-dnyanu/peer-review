import { toast } from "react-toastify";
import { useEffect, useState } from "react";
import { FaFilePdf, FaGithub } from "react-icons/fa";
import api from "../api/axios";

function EvaluateForm({ project, maxMarks }) {
    const [form, setForm] = useState({ marks: "", comment: "" });
    const [rubric, setRubric] = useState(null);
    const [criteriaInputs, setCriteriaInputs] = useState([]);
    const [reviews, setReviews] = useState([]);
    const [marks, setMarks] = useState(project.avgMarks);
    const [peerSummary, setPeerSummary] = useState(project.peerEvaluationSummary || null);
    const [viewType, setViewType] = useState(false);
    const [loading, setLoading] = useState(false);
    const [reviewStatus, setReviewStatus] = useState(false);
    const [isProjectValid, setIsProjectValid] = useState(true);

    useEffect(() => {
        if (!project?._id || !isProjectValid) return;

        const getComments = async () => {
            try {
                const res = await api.get(`/api/projects/getComments/${project._id}`);
                setReviews(res.data.reviews || []);
                setMarks(res.data.avgMarks);
                if (res.data.peerEvaluationSummary) {
                    setPeerSummary(res.data.peerEvaluationSummary);
                }
            } catch (err) {
                if (err.response && isProjectValid) {
                    setIsProjectValid(false);
                    toast.error("Project no longer available");
                }
            }
        };

        const init = async () => {
            try {
                await Promise.all([
                    getComments(),
                    api.get(`/api/student/${project._id}/isUserProject`)
                        .then(res => setViewType(res.data.status ? "viewReview" : "addReview")),
                    api.get(`/api/projects/${project._id}/review-status`)
                        .then(res => setReviewStatus(res.data.status)),
                    api.get(`/api/projects/${project._id}/rubric`)
                        .then(res => {
                            const fetchedRubric = res.data?.rubric || null;
                            setRubric(fetchedRubric);
                            if (fetchedRubric?.criteria?.length > 0) {
                                const sorted = [...fetchedRubric.criteria].sort((a, b) => a.order - b.order);
                                setCriteriaInputs(
                                    sorted.map((c) => ({
                                        criterionName: c.name,
                                        description: c.description || "",
                                        maxMarks: c.maxMarks,
                                        awardedMarks: "",
                                        comment: ""
                                    }))
                                );
                            } else {
                                setCriteriaInputs([]);
                            }
                        })
                        .catch(() => {
                            setRubric(null);
                            setCriteriaInputs([]);
                        })
                ]);
            } catch (err) {
                console.error(err);
            }
        };

        init();

        let timeoutId;
        const poll = () => {
            timeoutId = setTimeout(async () => {
                if (!document.hidden) {
                    await getComments();
                }
                poll();
            }, 3000);
        };

        poll();

        return () => clearTimeout(timeoutId);

    }, [project?._id, isProjectValid]);

    const handleCriterionChange = (index, field, value) => {
        setCriteriaInputs((prev) =>
            prev.map((item, idx) => (idx === index ? { ...item, [field]: value } : item))
        );
    };

    const addReview = async () => {
        let payload;

        if (rubric && criteriaInputs.length > 0) {
            for (const item of criteriaInputs) {
                if (item.awardedMarks === "" || item.awardedMarks === null || item.awardedMarks === undefined) {
                    return toast.error(`Please enter marks for "${item.criterionName}"`);
                }
                const numeric = Number(item.awardedMarks);
                if (!Number.isFinite(numeric) || numeric < 0 || numeric > item.maxMarks) {
                    return toast.error(`Marks for "${item.criterionName}" must be between 0 and ${item.maxMarks}`);
                }
            }
            payload = {
                criteriaMarks: criteriaInputs.map((item) => ({
                    criterionName: item.criterionName,
                    awardedMarks: Number(item.awardedMarks),
                    comment: item.comment
                })),
                comment: form.comment
            };
        } else {
            if (form.marks === "" || form.marks === undefined) {
                return toast.error("Please enter marks");
            }

            if (Number(form.marks) < 0 || Number(form.marks) > maxMarks) {
                return toast.error(`Marks must be between 0 and ${maxMarks}`);
            }

            payload = {
                marks: Number(form.marks),
                comment: form.comment
            };
        }

        try {
            setLoading(true);
            const res = await api.post(`/api/projects/addReview/${project._id}`, payload);

            if (res.data.success) {
                toast.success(res.data.message);
                setReviewStatus(true);
                const resComm = await api.get(`/api/projects/getComments/${project._id}`);
                setReviews(resComm.data.reviews || []);
                setMarks(resComm.data.avgMarks);
                if (resComm.data.peerEvaluationSummary) {
                    setPeerSummary(resComm.data.peerEvaluationSummary);
                }
                setForm({ marks: "", comment: "" });
                setCriteriaInputs((prev) => prev.map((c) => ({ ...c, awardedMarks: "", comment: "" })));
            }
        } catch (err) {
            const message = err.response?.data?.message || "Failed to submit feedback";
            toast.error(message);
        } finally {
            setLoading(false);
        }
    };

    const handleChange = (e) => {
        setForm({ ...form, [e.target.name]: e.target.value });
    };

    if (!isProjectValid || !project?._id) {
        return (
            <div className="
                h-full flex items-center justify-center
                text-white/70 text-lg
                bg-white/10
                border border-white/20 rounded-md
                p-6
            ">
                Select a project to give the review ✨
            </div>
        );
    }

    const totalEntered =
        rubric && criteriaInputs.length > 0
            ? Math.round(criteriaInputs.reduce((sum, c) => sum + (Number(c.awardedMarks) || 0), 0) * 100) / 100
            : Number(form.marks) || 0;

    const effectiveMax = rubric?.totalMaxMarks || maxMarks || 100;
    const validCount = peerSummary?.validReviewCount ?? reviews.length;

    return (
        <div className="
        md:p-8 p-4 rounded-md
        border border-white/20
        shadow-xl text-white
        h-full">
            {/* Header */}
            <div className="mb-6 flex md:flex-row flex-col justify-between items-start md:items-center gap-4 border-b border-white/10 pb-6">
                <div>
                    <h2 className="text-2xl font-bold capitalize">
                        {project.title}
                    </h2>
                    <p className="text-white/70 mt-1">
                        {project.description}
                    </p>
                    {(project.githubUrl || project.currentSubmissionVersion > 0) && (
                        <div className="flex flex-wrap items-center gap-2 mt-3 text-xs">
                            {project.githubUrl && (
                                <a
                                    href={project.githubUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-white/10 text-white border border-white/20 hover:bg-white/20 transition"
                                >
                                    <FaGithub /> GitHub Repo
                                </a>
                            )}
                            {project.currentSubmissionVersion > 0 && (
                                <button
                                    type="button"
                                    onClick={async () => {
                                        try {
                                            const res = await api.get(
                                                `/api/projects/${project._id}/submissions/${project.currentSubmissionVersion}/pdf`,
                                                { responseType: "blob", timeout: 60000 }
                                            );
                                            const blob = new Blob([res.data], { type: "application/pdf" });
                                            const url = window.URL.createObjectURL(blob);
                                            window.open(url, "_blank", "noopener,noreferrer");
                                            setTimeout(() => window.URL.revokeObjectURL(url), 60000);
                                        } catch (err) {
                                            toast.error(err.response?.data?.message || "Failed to load PDF");
                                        }
                                    }}
                                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-indigo-500/20 text-indigo-200 border border-indigo-400/30 hover:bg-indigo-500/30 transition"
                                >
                                    <FaFilePdf /> Docs PDF (v{project.currentSubmissionVersion})
                                </button>
                            )}
                        </div>
                    )}
                </div>
                <div>
                    <h2 className="text-2xl font-bold capitalize">
                        {project.student.name}
                    </h2>
                    <div className="flex md:flex-col flex-row md:gap-0 gap-4">
                        <p className="text-white/70 mt-1">
                            {project.student.usn}
                        </p>
                        <p className="text-white/70 mt-1">
                            <span className="md:hidden inline-block mr-2"> • </span>
                            Peer Avg: {validCount > 0 ? `${marks} (${validCount})` : "Pending"}
                        </p>
                    </div>
                </div>
            </div>

            {
                project.type === "group" && project.members?.length > 0 && (
                    <div className="mt-2 mb-6">
                        <p className="text-white/60 text-xs mb-2 uppercase tracking-wide">
                            Team Members
                        </p>

                        <div className="flex flex-wrap gap-2">
                            {project.members.map((member, index) => (
                                <span
                                    key={member._id || index}
                                    className="
                                        flex items-center gap-2
                                        px-3 py-1 rounded-full
                                        bg-indigo-500/20 text-indigo-200
                                        border border-indigo-400/30
                                        text-xs font-medium
                                        transition hover:bg-indigo-500/30
                                ">
                                    <span className="w-5 h-5 flex items-center justify-center rounded-full bg-indigo-400/30 text-[10px] font-bold">
                                        {member.name?.charAt(0)}
                                    </span>
                                    {member.usn}
                                </span>
                            ))}
                        </div>
                    </div>
                )
            }

            {(viewType === "addReview" && !reviewStatus) &&
                <form onSubmit={(e) => { e.preventDefault(); addReview(); }} className="mb-8 p-6 rounded-2xl bg-white/10 backdrop-blur-lg border border-white/20 shadow-lg space-y-4">
                    {rubric && criteriaInputs.length > 0 ? (
                        <div className="space-y-3">
                            <div className="flex items-center justify-between border-b border-white/10 pb-2">
                                <span className="text-sm font-semibold text-white">
                                    Peer Evaluation Criteria
                                </span>
                                <span className="text-xs font-semibold px-3 py-1 rounded-full bg-indigo-500/20 text-indigo-200 border border-indigo-400/30">
                                    Total: {totalEntered} / {effectiveMax}
                                </span>
                            </div>

                            {criteriaInputs.map((item, idx) => (
                                <div
                                    key={item.criterionName}
                                    className="p-3 rounded-xl bg-white/10 border border-white/20 space-y-2"
                                >
                                    <div className="flex justify-between items-start gap-2">
                                        <div>
                                            <p className="text-sm font-semibold text-white">{item.criterionName}</p>
                                            {item.description && (
                                                <p className="text-xs text-white/60">{item.description}</p>
                                            )}
                                        </div>
                                        <span className="text-xs text-indigo-200 font-semibold shrink-0">
                                            Max: {item.maxMarks}
                                        </span>
                                    </div>

                                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                        <input
                                            type="number"
                                            min="0"
                                            max={item.maxMarks}
                                            step="any"
                                            required
                                            aria-label={`Peer marks for ${item.criterionName}`}
                                            value={item.awardedMarks}
                                            onChange={(e) => handleCriterionChange(idx, "awardedMarks", e.target.value)}
                                            placeholder={`0 - ${item.maxMarks}`}
                                            className="p-2.5 rounded-lg bg-white/10 text-white placeholder-white/50 border border-white/20 focus:bg-white/20 outline-none text-sm"
                                        />
                                        <input
                                            type="text"
                                            value={item.comment}
                                            onChange={(e) => handleCriterionChange(idx, "comment", e.target.value)}
                                            placeholder="Criterion remark (optional)"
                                            className="sm:col-span-2 p-2.5 rounded-lg bg-white/10 text-white placeholder-white/50 border border-white/20 focus:bg-white/20 outline-none text-sm"
                                        />
                                    </div>
                                </div>
                            ))}
                        </div>
                    ) : (
                        <div>
                            <label className="block text-white/80 mb-1">
                                Marks
                            </label>
                            <input
                                type="number"
                                name="marks"
                                placeholder="Enter marks"
                                autoFocus
                                required
                                value={form.marks}
                                onChange={(e) => {
                                    const raw = e.target.value;

                                    if (raw === "") {
                                        setForm({ ...form, marks: "" });
                                        return;
                                    }

                                    const numeric = Number(raw);

                                    if (isNaN(numeric)) return;

                                    const value = Math.min(maxMarks, Math.max(0, numeric));

                                    setForm({ ...form, marks: value });
                                }}
                                className="
                                    w-full p-3 rounded-xl
                                    bg-white/10 text-white
                                    placeholder-white/50
                                    border border-white/20
                                    focus:bg-white/20
                                    focus:border-indigo-400
                                    transition outline-none
                                "
                            />
                        </div>
                    )}

                    {/* Feedback */}
                    <div>
                        <label className="block text-white/80 mb-1">
                            Feedback
                        </label>
                        <textarea
                            name="comment"
                            rows="4"
                            placeholder="Write feedback about the project"
                            onChange={handleChange}
                            value={form.comment}
                            className="
                                w-full p-3 rounded-lg
                                bg-white/20 text-white
                                placeholder-white/60
                                border border-white/30
                                focus:bg-white/30 outline-none
                                resize-none
                            "
                        />
                    </div>

                    {/* Submit Button */}
                    <button
                        type="submit"
                        disabled={loading}
                        className={`
                            w-full py-3
                            bg-indigo-500 hover:bg-indigo-600
                            rounded-xl font-semibold
                            shadow-md
                            transition-all duration-200
                            hover:scale-[1.02]
                            ${loading && "cursor-disabled"}
                    `}>
                        {loading ? "Submitting..." : "Submit Feedback"}
                    </button>
                </form>
            }

            <div className="
                mt-6 p-6 rounded-2xl
                bg-white/5 backdrop-blur-lg
                border border-white/10
                shadow-inner
            ">

                <h3 className="text-xl font-semibold mb-4">Peer Feedback</h3>
                {reviews.length === 0 ? (
                    <p className="text-white/70 italic">
                        No feedback added yet
                    </p>
                ) : (
                    <div className="space-y-3">
                        {reviews
                            .filter(review => (review.comment && review.comment.trim().length > 0) || (review.criteriaMarks && review.criteriaMarks.length > 0))
                            .map((review, index) => (
                                <div
                                    key={review._id || index}
                                    className="
                                        p-3 rounded-lg
                                        bg-white/20
                                        border border-white/20
                                        space-y-2
                                    "
                                >
                                    {review.criteriaMarks?.length > 0 && (
                                        <div className="flex flex-wrap gap-1.5 text-[11px]">
                                            {review.criteriaMarks.map((cm, cIdx) => (
                                                <span
                                                    key={cIdx}
                                                    className="px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-100 border border-indigo-400/30"
                                                >
                                                    {cm.criterionName}: {cm.awardedMarks}/{cm.maxMarks}
                                                </span>
                                            ))}
                                        </div>
                                    )}
                                    {review.comment && (
                                        <p className="text-white/90">
                                            {review.comment}
                                        </p>
                                    )}
                                </div>
                            ))}
                    </div>
                )}
            </div>

        </div>
    );
}

export default EvaluateForm;
