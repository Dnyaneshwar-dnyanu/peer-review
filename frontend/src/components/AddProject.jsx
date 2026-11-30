import { useState } from 'react';
import api from '../api/axios';
import { toast } from 'react-toastify';
import { useParams } from 'react-router-dom';
import { FaFilePdf, FaGithub, FaUpload, FaTimes } from 'react-icons/fa';

const GITHUB_REPO_REGEX = /^https:\/\/(www\.)?github\.com\/[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?\/[a-zA-Z0-9._-]+(?:\.git)?\/?$/;

function AddProject({ onClose, aiEvaluationEnabled = false }) {
    const roomID = useParams().roomID;
    const [form, setForm] = useState({
        title: "",
        description: "",
        type: "individual",
        githubUrl: ""
    });
    const [documentationPdf, setDocumentationPdf] = useState(null);
    const [disableButton, setDisableButton] = useState(false);
    const [members, setMembers] = useState([]);
    const [memberUSN, setMemberUSN] = useState("");

    let handleChange = (e) => {
        setForm({ ...form, [e.target.name]: e.target.value });
    }

    function isValidUSN(usn) {
        const regex = /^1MS\d{2}[A-Z]{2}\d{3}$/;
        return regex.test(usn);
    }

    const handleFileSelect = (e) => {
        const file = e.target.files?.[0];
        e.target.value = "";
        if (!file) return;

        if (file.type && file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
            toast.error("Only PDF files are supported for project documentation.");
            return;
        }

        if (file.size > 10 * 1024 * 1024) {
            toast.error("Documentation PDF must be 10 MB or smaller.");
            return;
        }

        setDocumentationPdf(file);
    };

    const addMember = async () => {
        const uppercaseUSN = memberUSN.trim().toUpperCase();

        if (uppercaseUSN.length < 10) {
            return toast.error("Enter the details of member to add!");
        }

        if (!isValidUSN(uppercaseUSN)) {
            return toast.error("Enter valid USN");
        }

        const alreadyMember = members.some((member) => member.usn === uppercaseUSN);

        if (alreadyMember) {
            return toast.error('This student is already added!');
        }

        try {
            let res = await api.post(`/api/auth/validateStudent`, { usn: uppercaseUSN });

            setMembers((prev) => [
                ...prev,
                {
                    id: res.data._id,
                    name: res.data.name,
                    usn: uppercaseUSN,
                },
            ]);

            toast.success(res.data.message || "Student added!");

        } catch (err) {
            const errMessage = err.response?.data?.message || "Internal server error";
            toast.error(errMessage);

        } finally {
            setMemberUSN("");
        }
    };

    const removeMember = (usn) => {
        setMembers(members.filter((m) => m.usn !== usn));
        toast.success("Student removed successfully!");
    };

    let submitProject = async (e) => {
        e.preventDefault();

        if (!form.title || form.title.trim().length <= 3) {
            return toast.error('Project title must be at least 4 characters');
        }

        if (form.type === "group" && members.length === 0) {
            return toast.error('Please add at least one group member');
        }

        const trimmedGithub = form.githubUrl.trim();
        if (aiEvaluationEnabled && !documentationPdf) {
            return toast.error('Project documentation PDF is required for this classroom.');
        }

        if (aiEvaluationEnabled && !trimmedGithub) {
            return toast.error('Public GitHub repository URL is required for this classroom.');
        }

        if (trimmedGithub && !GITHUB_REPO_REGEX.test(trimmedGithub)) {
            return toast.error('Enter a valid public GitHub URL (https://github.com/owner/repo)');
        }

        try {
            setDisableButton(true);

            let res;
            if (documentationPdf) {
                const formData = new FormData();
                formData.append("title", form.title.trim());
                formData.append("description", form.description);
                formData.append("type", form.type);
                formData.append("members", JSON.stringify(members));
                if (trimmedGithub) formData.append("githubUrl", trimmedGithub);
                formData.append("documentationPdf", documentationPdf);

                res = await api.post(`/api/projects/add/${roomID}`, formData, {
                    headers: { "Content-Type": "multipart/form-data" },
                    timeout: 60000
                });
            } else {
                res = await api.post(`/api/projects/add/${roomID}`, {
                    title: form.title.trim(),
                    description: form.description,
                    type: form.type,
                    members,
                    githubUrl: trimmedGithub || undefined
                });
            }

            if (res.data.success) {
                toast.success('Project added successfully!');
                setMembers([]);
                setDocumentationPdf(null);
                setForm({ title: "", description: "", type: "individual", githubUrl: "" });
                onClose();
            }
        } catch (err) {
            const message = err.response?.data?.message || "Failed to add project";
            toast.error(message);
        } finally {
            setDisableButton(false);
        }
    };

    return (
        <div className="p-6 rounded-2xl bg-white/10 backdrop-blur-xl border border-white/20 shadow-xl md:mb-10 mb-6">
            <h2 className="text-2xl text-white font-bold mb-4">Submit Your Project</h2>

            <form onSubmit={submitProject}>
                <div className="flex flex-col items-center gap-3 md:px-10 text-white/80">

                    <input
                        type="text"
                        name="title"
                        value={form.title}
                        autoComplete='off'
                        placeholder="Project title"
                        autoFocus
                        onChange={handleChange}
                        className="w-full border outline-none p-3 rounded-lg bg-white/20 border-white/30 placeholder-white/70 focus:bg-white/30 text-white"
                    />
                    <textarea
                        name="description"
                        value={form.description}
                        onChange={handleChange}
                        placeholder="Tell us about your project...."
                        className="w-full border outline-none p-3 rounded-lg bg-white/20 border-white/30 placeholder-white/70 focus:bg-white/30 text-white"
                    />

                    {/* GitHub Repository URL */}
                    <div className="w-full">
                        <label className="block text-xs text-white/70 mb-1">
                            Public GitHub Repository URL {aiEvaluationEnabled ? <span className="text-red-300">*</span> : "(Optional)"}
                        </label>
                        <div className="relative">
                            <FaGithub className="absolute left-3 top-3.5 text-white/70 text-lg" />
                            <input
                                type="url"
                                name="githubUrl"
                                value={form.githubUrl}
                                onChange={handleChange}
                                placeholder="https://github.com/username/repository"
                                className="w-full border outline-none p-3 pl-10 rounded-lg bg-white/20 border-white/30 placeholder-white/60 focus:bg-white/30 text-white"
                            />
                        </div>
                    </div>

                    {/* Project Documentation PDF */}
                    <div className="w-full p-3 rounded-lg bg-white/10 border border-white/20">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                                <p className="text-sm font-semibold text-white">
                                    Project Documentation PDF {aiEvaluationEnabled ? <span className="text-red-300">*</span> : "(Optional)"}
                                </p>
                                <p className="text-xs text-white/60">
                                    Upload one text-based PDF (max 10 MB).
                                </p>
                            </div>

                            <label className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-500/20 text-indigo-200 border border-indigo-400/30 hover:bg-indigo-500/30 transition text-sm font-semibold cursor-pointer">
                                <FaUpload />
                                <span>{documentationPdf ? "Replace PDF" : "Upload PDF"}</span>
                                <input
                                    type="file"
                                    accept="application/pdf,.pdf"
                                    onChange={handleFileSelect}
                                    className="hidden"
                                />
                            </label>
                        </div>

                        {documentationPdf && (
                            <div className="mt-2 flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-white/10 border border-white/20 text-xs text-white">
                                <span className="inline-flex items-center gap-2 truncate">
                                    <FaFilePdf className="text-red-300 shrink-0" />
                                    <span className="truncate">{documentationPdf.name}</span>
                                    <span className="text-white/50">
                                        ({(documentationPdf.size / (1024 * 1024)).toFixed(2)} MB)
                                    </span>
                                </span>
                                <button
                                    type="button"
                                    onClick={() => setDocumentationPdf(null)}
                                    aria-label="Remove selected PDF"
                                    className="text-red-300 hover:text-red-200"
                                >
                                    <FaTimes />
                                </button>
                            </div>
                        )}
                    </div>

                    <div className='w-full flex justify-start gap-4 py-2 px-3'>
                        <label className="inline-flex items-center gap-2 cursor-pointer">
                            <input type="radio" name="type" value="individual" checked={form.type === "individual"} onChange={handleChange} className='w-4' /> Individual
                        </label>
                        <label className="inline-flex items-center gap-2 cursor-pointer">
                            <input type="radio" name="type" value="group" checked={form.type === "group"} onChange={handleChange} className='w-4' /> Group
                        </label>
                    </div>
                    <div className={`
                        overflow-hidden
                        transition-all duration-500 ease-in-out w-full 
                        ${form.type === "group" ? 'max-h-[800px] opacity-100' : 'max-h-0 opacity-0'} `}>
                        <div className="mt-2 w-full grid grid-cols-1 md:grid-cols-2 gap-4">
                            <input
                                type="text"
                                value={memberUSN}
                                onChange={(e) => setMemberUSN(e.target.value)}
                                placeholder="Student USN"
                                className="px-4 py-2 uppercase rounded-xl border border-white/30 bg-white/20 text-white placeholder-white/70 focus:outline-none"
                            />

                            <button
                                type="button"
                                onClick={addMember}
                                className="md:w-auto px-6 py-3 rounded-xl bg-gradient-to-r from-sky-500 to-emerald-500 text-white font-semibold shadow hover:opacity-90 transition"
                            >
                                + Add Member
                            </button>

                        </div>
                        <div className='mt-3 flex flex-col gap-2'>
                            {
                                members.length === 0 ? (
                                    <p className='ml-3'>No teammates added yet.</p>
                                ) : (
                                    members.map(member => {
                                        return <div
                                            key={member.id}
                                            className="w-full flex items-center justify-between gap-4 px-4 py-2 rounded-xl border border-gray-200 bg-white"
                                        >
                                            <div className='flex items-center gap-4'>
                                                <p className="font-semibold text-gray-900">{member.name}</p>
                                                <p className="text-sm text-gray-600">{member.usn}</p>
                                            </div>

                                            <button
                                                type="button"
                                                onClick={() => removeMember(member.usn)}
                                                className="px-4 py-2 rounded-lg border border-red-200 text-red-600 font-semibold hover:bg-red-50 transition"
                                            >
                                                Remove
                                            </button>
                                        </div>
                                    })
                                )
                            }
                        </div>
                    </div>
                    <div className="w-full flex gap-3 mt-2">
                        <button
                            type="button"
                            onClick={onClose}
                            className="w-1/3 px-6 py-3 bg-red-500/20 text-red-200 border border-red-400/30 rounded-lg font-semibold hover:bg-red-500/30 transition"
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            disabled={disableButton}
                            className={`w-2/3 px-6 py-3 bg-white text-indigo-900 rounded-lg font-semibold hover:bg-gray-200 transition ${disableButton && "cursor-disabled"}`}>
                            {disableButton ? "Submitting..." : "Submit Project"}
                        </button>
                    </div>
                </div>
            </form>
        </div>
    );
}

export default AddProject;
