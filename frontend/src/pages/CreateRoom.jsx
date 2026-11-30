import { useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import { toast } from "react-toastify";
import { IoArrowBackOutline } from "react-icons/io5";
import { FaChalkboard, FaLayerGroup, FaUsers, FaHashtag, FaFilePdf, FaUpload } from "react-icons/fa";
import api from "../api/axios";
import RubricEditor from "../components/RubricEditor";

function CreateRoom() {
     const navigate = useNavigate();
     const [form, setForm] = useState({
          roomName: "",
          semester: "",
          section: "",
          maxMarks: "",
     });
     const [aiEvaluationEnabled, setAiEvaluationEnabled] = useState(true);
     const [rubricDraft, setRubricDraft] = useState(null);
     const [rubricData, setRubricData] = useState({
          criteria: [],
          totalMaxMarks: "",
          evaluationInstructions: ""
     });
     const [rubricConfirmed, setRubricConfirmed] = useState(false);
     const [extractionWarnings, setExtractionWarnings] = useState([]);
     const [uploadingPdf, setUploadingPdf] = useState(false);
     const [loading, setLoading] = useState(false);

     const handleCriteriaPdfUpload = async (e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;

          if (file.type && file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
               toast.error("Only PDF files are supported.");
               return;
          }

          if (file.size > 10 * 1024 * 1024) {
               toast.error("Criteria PDF must be 10 MB or smaller.");
               return;
          }

          const formData = new FormData();
          formData.append("criteriaPdf", file);

          try {
               setUploadingPdf(true);
               const res = await api.post(`/api/admin/rubrics/upload`, formData, {
                    headers: { "Content-Type": "multipart/form-data" },
                    timeout: 60000
               });

               if (res.data.success) {
                    const rubric = res.data.rubric;
                    setRubricDraft(rubric);
                    const total = form.maxMarks ? Number(form.maxMarks) : rubric.totalMaxMarks;
                    setRubricData({
                         criteria: rubric.criteria || [],
                         totalMaxMarks: total,
                         evaluationInstructions: rubric.evaluationInstructions || ""
                    });
                    if (!form.maxMarks && total) {
                         setForm((prev) => ({ ...prev, maxMarks: total }));
                    }
                    setRubricConfirmed(false);
                    setExtractionWarnings(res.data.extractionWarnings || []);
                    toast.success("Criteria PDF uploaded and extracted. Please review and confirm.");
               }
          } catch (err) {
               const message = err.response?.data?.message || "Failed to process criteria PDF";
               toast.error(message);
          } finally {
               setUploadingPdf(false);
          }
     };

     const handlePreviewDraftPdf = async () => {
          if (!rubricDraft?._id) return;
          try {
               const res = await api.get(`/api/admin/rubrics/${rubricDraft._id}/pdf`, {
                    responseType: "blob",
                    timeout: 60000
               });
               const blob = new Blob([res.data], { type: "application/pdf" });
               const url = window.URL.createObjectURL(blob);
               window.open(url, "_blank", "noopener,noreferrer");
               setTimeout(() => window.URL.revokeObjectURL(url), 60000);
          } catch (err) {
               toast.error(err.response?.data?.message || "Failed to preview uploaded PDF");
          }
     };

     const createRoom = async () => {
          if (!form.roomName || !form.semester || !form.section || !form.maxMarks) {
               return toast.error("Please fill in all fields");
          }

          if (form.roomName.trim().length < 4) {
               return toast.error("Room name must be at least 4 characters");
          }

          if (aiEvaluationEnabled) {
               if (!rubricDraft?._id) {
                    return toast.error("Please upload an Evaluation Criteria PDF for AI-enabled classrooms.");
               }
               if (!rubricConfirmed) {
                    return toast.error("Please review and confirm the evaluation rubric before creating the classroom.");
               }
          }

          try {
               setLoading(true);

               const payload = aiEvaluationEnabled
                    ? {
                         ...form,
                         aiEvaluationEnabled: true,
                         rubricId: rubricDraft._id,
                         criteria: rubricData.criteria,
                         totalMaxMarks: Number(rubricData.totalMaxMarks),
                         evaluationInstructions: rubricData.evaluationInstructions
                    }
                    : {
                         ...form,
                         aiEvaluationEnabled: false
                    };

               const res = await api.post(`/api/admin/createRoom`, payload);

               if (res.data.success) {
                    toast.success("Classroom Created Successfully!");
                    navigate('/admin/dashboard');
               }

          } catch (err) {
               const message = err.response?.data?.message || "Failed to create classroom";
               toast.error(message);
          } finally {
               setLoading(false);
          }
     }

     const handleChange = (e) => {
          setForm({ ...form, [e.target.name]: e.target.value });
     };

     return (
          <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-indigo-900 via-zinc-900 to-black px-4 py-12 relative">
               <Link to='/admin/dashboard' className="absolute top-6 left-6 flex items-center gap-2 p-3 border border-white/10 bg-white/65 font-semibold rounded-md">
                    <IoArrowBackOutline className="text-zinc-600" />
                    Back to Home
               </Link>
               <div className={`
                    w-full ${aiEvaluationEnabled ? "max-w-3xl mt-12 md:mt-6" : "max-w-lg"} p-6 md:p-10 rounded-2xl shadow-2xl
                    bg-white/10 backdrop-blur-xl border border-white/20
                    transition-all duration-300
               `}>

                    <h1 className="text-3xl font-bold text-white text-center mb-2">
                         Create a Room
                    </h1>
                    <p className="text-center text-white/80 mb-8">
                         Set up a classroom for peer &amp; AI-assisted evaluation
                    </p>

                    <form onSubmit={(e) => { e.preventDefault(); createRoom(); }} className="flex flex-col gap-5 text-white">

                         {/* Room Name */}
                         <div className="relative">
                              <FaChalkboard className="absolute left-3 top-3.5 text-white/70 text-lg" />
                              <input
                                   type="text"
                                   name="roomName"
                                   value={form.roomName}
                                   onChange={handleChange}
                                   required
                                   autoComplete="off"
                                   autoFocus
                                   placeholder="Room Name (Ex: AI Lab, DBMS Section A)"
                                   className="w-full p-3 pl-10 rounded-lg bg-white/20 placeholder-white/70 border border-white/30 focus:bg-white/30 outline-none"
                              />
                         </div>

                         <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                              {/* Semester */}
                              <div className="relative">
                                   <FaLayerGroup className="absolute left-3 top-3.5 text-white/70 text-lg" />
                                   <select
                                        name="semester"
                                        value={form.semester}
                                        onChange={handleChange}
                                        required
                                        className="w-full p-3 pl-10 rounded-lg bg-white/20 border border-white/30 focus:bg-white/30 outline-none text-white"
                                   >
                                        <option value="" disabled className="text-black">Select the semester</option>
                                        <option value="I" className="text-black">I</option>
                                        <option value="II" className="text-black">II</option>
                                        <option value="III" className="text-black">III</option>
                                        <option value="IV" className="text-black">IV</option>
                                        <option value="V" className="text-black">V</option>
                                        <option value="VI" className="text-black">VI</option>
                                        <option value="VII" className="text-black">VII</option>
                                        <option value="VIII" className="text-black">VIII</option>
                                   </select>
                              </div>

                              {/* Section */}
                              <div className="relative">
                                   <FaUsers className="absolute left-3 top-3.5 text-white/70 text-lg" />
                                   <select
                                        name="section"
                                        value={form.section}
                                        onChange={handleChange}
                                        required
                                        className="w-full p-3 pl-10 rounded-lg bg-white/20 border border-white/30 focus:bg-white/30 outline-none text-white"
                                   >
                                        <option value="" disabled className="text-black">Select section</option>
                                        <option value="A" className="text-black">A</option>
                                        <option value="B" className="text-black">B</option>
                                        <option value="C" className="text-black">C</option>
                                        <option value="D" className="text-black">D</option>
                                        <option value="E" className="text-black">E</option>
                                   </select>
                              </div>

                              {/* Max Marks */}
                              <div className="relative">
                                   <FaHashtag className="absolute left-3 top-3.5 text-white/70 text-lg" />
                                   <input
                                        type="number"
                                        name="maxMarks"
                                        value={form.maxMarks}
                                        required
                                        autoComplete="off"
                                        placeholder="Maximum Marks"
                                        onChange={(e) => {
                                             const raw = e.target.value;

                                             if (raw === "") {
                                                  setForm({ ...form, maxMarks: "" });
                                                  if (rubricDraft) {
                                                       setRubricData((prev) => ({ ...prev, totalMaxMarks: "" }));
                                                       setRubricConfirmed(false);
                                                  }
                                                  return;
                                             }

                                             const numeric = Number(raw);
                                             if (isNaN(numeric)) return;

                                             const value = Math.min(1000, Math.max(0, numeric));
                                             setForm({ ...form, maxMarks: value });
                                             if (rubricDraft) {
                                                  setRubricData((prev) => ({ ...prev, totalMaxMarks: value }));
                                                  setRubricConfirmed(false);
                                             }
                                        }}
                                        className="w-full p-3 pl-10 rounded-lg bg-white/20 placeholder-white/70 border border-white/30 focus:bg-white/30 outline-none"
                                   />
                              </div>
                         </div>

                         {/* Project Evaluation Criteria Section */}
                         <div className="mt-2 p-5 rounded-2xl bg-white/10 border border-white/20 space-y-4">
                              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                   <div>
                                        <h2 className="text-xl font-semibold text-white">
                                             Project Evaluation Criteria
                                        </h2>
                                        <p className="text-xs text-white/70">
                                             Upload one PDF containing the grading rubric and maximum marks breakdown.
                                        </p>
                                   </div>

                                   <label className="inline-flex items-center gap-2 text-xs text-white/90 cursor-pointer select-none">
                                        <input
                                             type="checkbox"
                                             checked={aiEvaluationEnabled}
                                             onChange={(e) => setAiEvaluationEnabled(e.target.checked)}
                                             className="w-4 h-4 accent-indigo-500"
                                        />
                                        Enable AI Evaluation (Rubric Required)
                                   </label>
                              </div>

                              {aiEvaluationEnabled && (
                                   <>
                                        <div className="flex flex-wrap items-center gap-3">
                                             <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-indigo-500/20 text-indigo-200 border border-indigo-400/30 hover:bg-indigo-500/30 transition font-semibold text-sm cursor-pointer">
                                                  <FaUpload />
                                                  <span>
                                                       {uploadingPdf
                                                            ? "Extracting Criteria..."
                                                            : rubricDraft
                                                            ? "Replace Criteria PDF"
                                                            : "Upload Evaluation Criteria PDF"}
                                                  </span>
                                                  <input
                                                       type="file"
                                                       accept="application/pdf,.pdf"
                                                       disabled={uploadingPdf}
                                                       onChange={handleCriteriaPdfUpload}
                                                       className="hidden"
                                                  />
                                             </label>

                                             {rubricDraft && (
                                                  <button
                                                       type="button"
                                                       onClick={handlePreviewDraftPdf}
                                                       className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-white/10 text-white/90 border border-white/20 hover:bg-white/20 transition text-sm"
                                                  >
                                                       <FaFilePdf className="text-red-300" />
                                                       {rubricDraft.sourcePdf?.filename}
                                                  </button>
                                             )}
                                        </div>

                                        {extractionWarnings.length > 0 && (
                                             <div className="p-3 rounded-lg bg-yellow-500/10 border border-yellow-400/30 text-yellow-200 text-xs">
                                                  {extractionWarnings[0]}
                                             </div>
                                        )}

                                        {rubricDraft && (
                                             <RubricEditor
                                                  criteria={rubricData.criteria}
                                                  totalMaxMarks={rubricData.totalMaxMarks}
                                                  evaluationInstructions={rubricData.evaluationInstructions}
                                                  onChange={(next) => {
                                                       setRubricData(next);
                                                       setRubricConfirmed(false);
                                                       if (next.totalMaxMarks !== undefined) {
                                                            setForm((prev) => ({
                                                                 ...prev,
                                                                 maxMarks: next.totalMaxMarks
                                                            }));
                                                       }
                                                  }}
                                                  confirmed={rubricConfirmed}
                                                  onToggleConfirm={setRubricConfirmed}
                                             />
                                        )}
                                   </>
                              )}
                         </div>

                         {/* Button */}
                         <button
                              type="submit"
                              disabled={loading || uploadingPdf}
                              className={`w-full py-3 mt-2 bg-white text-indigo-900 rounded-lg font-semibold hover:bg-gray-200 transition ${(loading || uploadingPdf) && "cursor-disabled opacity-70"}`}
                         >
                              {loading ? "Creating Classroom..." : "Create Classroom"}
                         </button>

                    </form>
               </div>
          </div>
     );
}

export default CreateRoom;
