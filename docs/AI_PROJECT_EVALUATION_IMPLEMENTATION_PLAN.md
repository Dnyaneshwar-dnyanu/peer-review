# AI-Assisted Project Evaluation — Architecture & Phase-Wise Implementation Plan

## 1. Executive Summary

This document defines the architecture, database extensions, API contracts, UI integration, security controls, deployment strategy, and 9-phase delivery roadmap to extend the **existing Peer Review System** with **AI-Assisted Project Evaluation**.

All changes preserve the existing MERN stack (`React 19 + Tailwind CSS v4 + React Router v7` frontend; `Node.js + Express 5 + Mongoose 9 + JWT HTTP-only cookies` backend), glassmorphism visual design, role-based access control (`admin` for teachers, `student` for students), polling synchronization, and Vercel/Render/Docker CI/CD deployment pipeline.

---

## 2. Existing Repository Analysis

### 2.1 Backend Architecture (`backend/`)

- **Entry & Middleware (`backend/server.js`)**:
  - Express 5 (`^5.2.1`, CommonJS) with `helmet`, `cors` (credentials enabled, explicit origin allowlist), `express-rate-limit` (`/api` limited to 300 req/15m by default), `cookie-parser`, `body-parser`, `express.json()`, Prometheus metrics (`prom-client` at `/metrics`), health endpoints (`/healthz`, `/readyz`), structured JSON logger (`backend/utils/logger.js`) with `X-Request-Id`, and production CSRF origin/referer enforcement on unsafe methods (`!['GET', 'HEAD', 'OPTIONS']`).
  - **Important Check**: CORS `methods` currently allow `["GET", "POST", "PUT", "DELETE", "OPTIONS"]`. New mutation routes should use `POST`, `PUT`, or `DELETE` (or add `PATCH` if introduced). Upload routes will need `multer` (multipart/form-data) since `express.json()` only parses JSON.
- **Authentication & RBAC (`backend/middleware/validateUser.js`, `backend/middleware/isAdmin.js`, `backend/controllers/authController.js`, `backend/utils/accessHelpers.js`)**:
  - Teachers are stored with `role: 'admin'` and students with `role: 'student'`.
  - JWT access token (`token` cookie, 15m) + hashed refresh token (`refreshToken` cookie, 7d) via HTTP-only cookies (`sameSite: 'None'`, `secure: true` in production).
  - `validateUser` attaches `req.user` (without password); `isAdmin` restricts routes to `role === 'admin'`.
  - `accessHelpers.js` provides `isUserIdMatch`, `isProjectMember`, and `canAccessRoom`.
- **Database Models (`backend/models/`)**:
  - `User.js`: `name`, `usn` (sparse unique uppercase for students), `email`, `password`, `role` (`student` | `admin`), `refreshTokenHash`, `refreshTokenExpires`, `projects` (`[ObjectId -> Project]`), `roomsCreated` (`[ObjectId -> Room]`).
  - `Room.js`: `roomName`, `semester`, `section`, `maxMarks`, `createdBy` (`ObjectId -> User`), `createdAt`, `roomCode` (cleared to `""` on close), `status` (`OPEN` | `CLOSED`), `participants` (`[ObjectId -> User]`), `projects` (`[ObjectId -> Project]`).
  - `Projects.js` (`Project` model): `title`, `description`, `avgMarks` (default 0), `type` (`individual` | `group`), `members` (`[{ id, name, usn }]`), `student` (`ObjectId -> User`), `reviews` (`[ObjectId -> Reviewer]`), `submittedAt`.
  - `Reviews.js` (`Reviewer` model): `projectID`, `reviewerID`, `marks`, `comment`, `reviewedAt`, unique index on `{ projectID: 1, reviewerID: 1 }`.
- **Controllers & Routes**:
  - `authRouter.js` -> `/api/auth`: register, login, forgot-password, refresh-token, validateUser, getData, validateStudent, logoutUser.
  - `classroomRouter.js` -> `/api/admin`: `createRoom`, `getRoomData/:roomId` (shared via `canAccessRoom`), `export/:roomID`, `openRoom/:roomID`, `closeRoom/:roomID`, `/:roomID/delete`.
  - `projectRouter.js` -> `/api/projects`: `/:projectID/getInfo`, `/add/:roomID`, `/getProjects/:roomID`, `/addReview/:projectID`, `/getComments/:projectID`, `/:projectId/review-status`, `/:projectID/update` (strict admin only), `/:projectID/delete`.
  - `userRouter.js` -> `/api/student`: `/room/:roomCode/join`, `/getRoomData/:roomId`, `/:projectID/isUserProject`, `/:roomID/exit`.
- **Existing Excel Export (`backend/controllers/classroomController.js` -> `exportEvalutionToExcel`)**:
  - Uses `exceljs` to create a workbook with sheet `'Guide Allotment'`, merged header row, columns `["SI. No.", "USN", "Name of the Students", "Project Title", "Marks"]`, merging project-level cells across group members, outputting `project.avgMarks`.

### 2.2 Frontend Architecture (`frontend/`)

- **Stack**: React 19, Vite 7, Tailwind CSS v4 (`@tailwindcss/vite`), React Router v7, Axios (`frontend/src/api/axios.js` with `withCredentials: true`, 10s timeout, automatic 401 refresh-token retry), `react-toastify`, `react-icons`.
- **Pages (`frontend/src/pages/`)**:
  - `Home.jsx`, `Login.jsx`, `Register.jsx`, `ForgotPassword.jsx`
  - `TeacherDashboard.jsx` (`/admin/dashboard`): renders `RoomCard` list, total classrooms, link to `/admin/createRoom`.
  - `CreateRoom.jsx` (`/admin/createRoom`): form for `roomName`, `semester`, `section`, `maxMarks` (currently clamps `0..100`; note existing minor bug on empty string clearing `marks` instead of `maxMarks`).
  - `TeacherRoom.jsx` (`/admin/room/:roomID`): polls `/api/admin/getRoomData/:roomId` every 5s, open/close classroom, Excel download, Participants/Projects tabs, inline `EvaluateProject` panel.
  - `ProjectInfo.jsx` (`/admin/room/:roomID/project/:projectID`): admin view of project details, team members, edit/delete modals, review summary.
  - `StudentDashboard.jsx` (`/student/dashboard`): renders student's submitted projects (`project.avgMarks`, delete when not in active room), `EnterRoom` modal.
  - `StudentRoom.jsx` (`/student/room/:roomCode/:roomID`): polls `/api/student/getRoomData/:roomID` every 5s (redirects to `/student/dashboard` if `room.status === 'CLOSED'`), `AddProject` toggle, `ProjectCard` list, inline `EvaluateProject` panel.
- **Reusable Components (`frontend/src/components/`)**:
  - `ProtectedRoute.jsx`, `Loader.jsx`, `ConfirmModel.jsx`, `RoomCard.jsx`, `EnterRoom.jsx`, `AddProject.jsx`, `EditProject.jsx`, `ProjectCard.jsx`, `EvaluateProject.jsx`.
- **Existing Visual Theme Tokens**:
  - Page Canvas: `min-h-screen bg-gradient-to-br from-indigo-900 via-zinc-900 to-black`
  - Glass Card: `bg-white/10 backdrop-blur-xl border border-white/20 rounded-2xl shadow-xl`
  - Sub-panels: `bg-slate-900/40 border border-slate-700/40`, `bg-[#3c3c3c]`, `bg-[#464646]`
  - Inputs: `bg-white/20 placeholder-white/70 border border-white/30 focus:bg-white/30 outline-none text-white rounded-lg`
  - Primary CTA: `bg-white text-indigo-900 rounded-lg font-semibold hover:bg-gray-200 transition`
  - Accent/Pill Buttons: `bg-indigo-500/20 text-indigo-200 border border-indigo-400/30 hover:bg-indigo-500/30`
  - Status Badges: emerald (success/open), yellow (pending/warning), red (error/closed/delete), cyan (metadata).

### 2.3 Critical Conflicts & Edge Cases Identified in Existing Code

1. **Teacher & Student Reviews Share `Reviewer` Model Today**:
   - Currently, `TeacherRoom.jsx` renders `EvaluateProject.jsx`, which posts to `POST /api/projects/addReview/:projectID`. Both teacher (`admin`) and student reviews are saved in `Reviewer` (`Reviews.js`) and averaged together into `project.avgMarks`.
   - **Resolution**: Separate **Teacher Evaluation** into its own `TeacherEvaluation` model & API while keeping `Reviewer` strictly for **Student Peer Reviews**. In peer-average calculations, exclude any review whose reviewer is not a `student` (preserving backward safety for historical data). Legacy teacher feedback view/compatibility is preserved in `ProjectInfo.jsx` and `TeacherRoom.jsx`.
2. **Classroom Close Clears `participants` & Redirects `StudentRoom.jsx`**:
   - `closeClassroom` sets `room.participants = []` and `room.roomCode = ""`, and `StudentRoom.jsx` navigates back to `/student/dashboard` when `status === 'CLOSED'`.
   - **Resolution**: Students must still be able to view their own project's submission status, AI evaluation PDF report, peer feedback, and published final marks after a room is closed. Add a student project detail route (`/student/project/:projectID`) linked from `StudentDashboard.jsx` project cards (authorized via `isProjectMember`, which already works independently of `room.participants`).
3. **Ephemeral Filesystem on Render / Read-Only FS on Vercel**:
   - Render containers lose local disk files on restart/redeploy, and Vercel serverless functions do not have persistent local storage.
   - **Resolution**: Store uploaded PDFs (criteria PDFs, student project documentation PDFs) and generated AI PDF reports in **MongoDB GridFS** via a `storageService.js` abstraction (never embedding large binaries inside normal `Room` or `Project` documents). Optionally allow `STORAGE_PROVIDER=s3|gridfs|local` for future S3/R2 migration without changing controllers.
4. **No Redis Infrastructure Exists**:
   - Inspecting `backend/package.json`, `docker-compose.yml`, `.env.example`, and `.github/workflows/main.yml` confirms there is no Redis service.
   - **Resolution**: Evaluate Redis + BullMQ vs Mongo-backed job state machine (Section 6.2 below). Implement a **Mongo-backed asynchronous job worker** (`AIEvaluation` state machine with atomic locking) that works cleanly on Render's persistent Node process without requiring new Redis infrastructure, while keeping the worker interface clean for optional BullMQ adoption later.
5. **Axios 10s Timeout (`frontend/src/api/axios.js`)**:
   - Large PDF uploads (rubric PDF / student project PDF) or rubric extraction could exceed 10s on slow connections. Upload and AI-extraction requests will pass per-request `timeout` overrides (e.g., `60000` ms) rather than breaking global API timeout defaults.
6. **Express `getClassroomData` Explicit Projection**:
   - `classroomController.js` uses `.populate({ path: 'projects', select: 'title description student type members avgMarks submittedAt' })`. New summary status fields on `Project` (such as `currentSubmissionVersion`, `aiEvaluationStatus`, `finalEvaluationStatus`, `publishedFinalMarks`, `githubUrl`) must be explicitly added to this `select` where appropriate, respecting student visibility rules for unpublished marks.
7. **Baseline Test Environment Observation**:
   - `frontend` `npm run lint` and `npm test` run cleanly offline (`jsdom` + mocked `axios`).
   - `backend` `tests/integration.test.js` uses `mongodb-memory-server`, which requires a cached MongoDB binary or network access on first download; CI (`ubuntu-latest`) runs it cleanly, while offline sandboxes require a pre-cached binary or `MONGO_URI`.

---

## 3. Target Architecture Overview

### 3.1 High-Level Data & Evaluation Flow

```text
[Teacher: Create Classroom]
   └─ Upload Evaluation Criteria PDF ──► pdfExtractionService + Gemini (optional parser)
   └─ Review & Edit Criteria Table ──► Confirm Rubric (RubricVersion v1 saved, locked per eval)

[Student: Join Room & Submit Project]
   └─ Metadata + Project Documentation PDF + Public GitHub URL
   └─ Stored as SubmissionVersion v1 (PDF in GridFS, metadata in MongoDB)
   └─ Resubmit updates create SubmissionVersion v2 (prior evaluated versions preserved)

[Teacher: Trigger AI Evaluation ("Start AI Evaluation")]
   └─ Validates teacher ownership, confirmed rubric, submission PDF + GitHub URL
   └─ Atomic job lock (AIEvaluation: PENDING -> PROCESSING) returns 202 Accepted
   └─ Background Worker:
         ├─ Fetches confirmed RubricVersion
         ├─ Reads Documentation PDF text from GridFS
         ├─ Fetches public GitHub metadata, README, tree, filtered source files
         ├─ Calls Gemini Flash (@google/genai) with prompt-injection boundaries & JSON schema
         ├─ Validates criterion names, mark bounds, recalculates total & normalized /100 score
         └─ Generates downloadable PDF report (pdfkit) -> stored in GridFS

[Concurrent/Parallel Academic Grading]
   ├─ AI Score (normalized /100)        ──► AIEvaluation (Teacher + Owner Student download PDF)
   ├─ Teacher Evaluation (normalized /100) ──► TeacherEvaluation (independent criterion marks + feedback)
   └─ Student Peer Reviews (normalized /100) ──► Reviewer (valid student reviews only, arithmetic average)

[Final Marks Calculation & Publication]
   └─ Final Marks = (AI Marks + Teacher Marks + Average Peer Marks) / 3  [all on 0–100 scale]
   └─ Status remains PENDING until all 3 sources are complete
   └─ Teacher reviews breakdown & clicks "Approve & Publish Final Marks"
   └─ Export Excel: Sheet 1 "Final Results" + Sheet 2 "Guide Allotment" (legacy compatible)
```

### 3.2 Normalization & Final Score Business Rule

- Each confirmed classroom rubric defines criteria $C_1, \dots, C_k$ with positive numeric `maxMarks` $m_i$ and `totalMaxMarks` $M = \sum_{i=1}^k m_i$.
- Every evaluation source records both **raw criterion scores** (each $0 \le s_i \le m_i$, raw total $S = \sum s_i$ out of $M$) and a **normalized score on a 100-point scale**:
  $$\text{Normalized Score} = \frac{S}{M} \times 100$$
- **Peer Average**: Arithmetic mean of `normalizedScore` across all `VALID` student peer reviews (excluding `INVALID`, `DELETED`, self-reviews, and non-student/teacher reviews). Missing reviews are never treated as zero; if 0 valid student reviews exist, peer evaluation is `PENDING`.
- **Final Marks**:
  $$\text{Final Marks} = \frac{\text{AI Normalized Marks} + \text{Teacher Normalized Marks} + \text{Average Peer Normalized Marks}}{3}$$
  - Remains `PENDING` until AI evaluation is `COMPLETED`, Teacher evaluation is `SUBMITTED`, and at least 1 valid student peer review exists.
  - Stored with full IEEE-754 floating-point precision internally; rounded to 2 decimal places (`Math.round(val * 100) / 100`) only for UI display and Excel export.
  - Automatically recalculated whenever any eligible evaluation changes, updating snapshots and timestamps; moves to `PUBLISHED` only when the teacher explicitly approves/publishes.

---

## 4. Database Schema Changes

### 4.1 New Collections / Models

1. **`Rubric` (`backend/models/Rubric.js`)**:
   - `roomId`: `ObjectId` ref `Room` (indexed)
   - `version`: `Number` (starts at `1`, increments if teacher creates a new confirmed version when prior evaluations exist)
   - `status`: `'DRAFT' | 'CONFIRMED' | 'ARCHIVED'`
   - `sourcePdf`: `{ fileId: ObjectId, filename: String, mimeType: String, sizeBytes: Number, sha256: String, uploadedAt: Date }`
   - `extractedRawTextHash`: `String`
   - `evaluationInstructions`: `String`
   - `totalMaxMarks`: `Number` (must equal sum of `criteria[].maxMarks`, `> 0`)
   - `criteria`: `[{ criterionKey: String, name: String, description: String, maxMarks: Number, order: Number }]`
   - `createdBy`: `ObjectId` ref `User`
   - `confirmedBy`: `ObjectId` ref `User`
   - `confirmedAt`: `Date`
   - Unique compound index: `{ roomId: 1, version: 1 }`

2. **`SubmissionVersion` (`backend/models/SubmissionVersion.js`)**:
   - `projectId`: `ObjectId` ref `Project` (indexed)
   - `roomId`: `ObjectId` ref `Room` (indexed)
   - `version`: `Number` (`1, 2, ...`)
   - `title`: `String`
   - `description`: `String`
   - `githubUrl`: `String` (validated canonical `https://github.com/<owner>/<repo>`)
   - `githubOwner`: `String`, `githubRepo`: `String`
   - `documentationPdf`: `{ fileId: ObjectId, filename: String, mimeType: String, sizeBytes: Number, sha256: String, pageCount: Number, extractedTextLength: Number, uploadedAt: Date }`
   - `submittedBy`: `ObjectId` ref `User`
   - `submittedAt`: `Date`
   - Unique compound index: `{ projectId: 1, version: 1 }`

3. **`AIEvaluation` (`backend/models/AIEvaluation.js`)**:
   - `projectId`: `ObjectId` ref `Project` (indexed)
   - `roomId`: `ObjectId` ref `Room` (indexed)
   - `submissionVersionId`: `ObjectId` ref `SubmissionVersion`
   - `submissionVersion`: `Number`
   - `rubricId`: `ObjectId` ref `Rubric`
   - `rubricVersion`: `Number`
   - `status`: `'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED'`
   - `triggeredBy`: `ObjectId` ref `User`
   - `modelName`: `String` (e.g., configured `GEMINI_MODEL`)
   - `attempts`: `Number`
   - `errorCode`: `String | null` (`RATE_LIMITED`, `QUOTA_EXHAUSTED`, `INVALID_API_KEY`, `MODEL_UNAVAILABLE`, `GITHUB_UNAVAILABLE`, `INVALID_AI_RESPONSE`, `UNSUPPORTED_INPUT`, `NETWORK_ERROR`)
   - `errorMessage`: `String | null`
   - `githubSnapshot`: `{ repoFullName: String, defaultBranch: String, description: String, primaryLanguage: String, stars: Number, analyzedFiles: [String], skippedCount: Number, truncated: Boolean, fetchedAt: Date }`
   - `report`: `{ projectInfoSummary: String, problemStatementAnalysis: String, proposedSolutionAnalysis: String, technicalImplementationAnalysis: String, technologiesUsed: [String], architectureAndDesignAnalysis: String, criteriaEvaluations: [{ criterionName: String, maxMarks: Number, awardedMarks: Number, reason: String, evidence: String, confidence: 'HIGH' | 'MEDIUM' | 'LOW' | 'INSUFFICIENT_EVIDENCE' }], strengths: [String], weaknesses: [String], suggestions: [String], overallAssessment: String }`
   - `totalAwardedMarks`: `Number` (server-computed sum of `criteriaEvaluations[].awardedMarks`)
   - `totalMaxMarks`: `Number`
   - `normalizedMarks`: `Number` (`(totalAwardedMarks / totalMaxMarks) * 100`, full precision)
   - `reportPdf`: `{ fileId: ObjectId, filename: String, sizeBytes: Number, generatedAt: Date }`
   - `startedAt`: `Date`, `completedAt`: `Date`, `createdAt`: `Date`
   - Partial unique index on `{ projectId: 1, submissionVersion: 1 }` where `status: { $in: ['PENDING', 'PROCESSING'] }` to guarantee concurrency idempotency!

4. **`TeacherEvaluation` (`backend/models/TeacherEvaluation.js`)**:
   - `projectId`: `ObjectId` ref `Project` (unique per project or per `(projectId, teacherId)`), `roomId`, `teacherId`
   - `rubricId`: `ObjectId` ref `Rubric`, `rubricVersion`: `Number`
   - `submissionVersion`: `Number`
   - `criteriaMarks`: `[{ criterionName: String, maxMarks: Number, awardedMarks: Number, comment: String }]`
   - `totalMarks`: `Number`, `totalMaxMarks`: `Number`, `normalizedMarks`: `Number`
   - `overallFeedback`: `String`
   - `evaluatedAt`: `Date`, `updatedAt`: `Date`

### 4.2 Extensions to Existing Schemas

- **`Room` (`backend/models/Room.js`)**:
  - `aiEvaluationEnabled`: `Boolean` (default `true` when rubric is attached; existing rooms default `false` for backward compatibility)
  - `activeRubricId`: `ObjectId` ref `Rubric`
  - `activeRubricVersion`: `Number`
  - `rubricStatus`: `'NONE' | 'DRAFT' | 'CONFIRMED'` (default `'NONE'`)
- **`Projects` (`backend/models/Projects.js`)**:
  - `roomId`: `ObjectId` ref `Room` (indexed, backfilled/populated on creation)
  - `githubUrl`: `String` (latest submission convenience mirror)
  - `currentSubmissionVersion`: `Number` (default `0` for legacy text-only projects, `>= 1` with SubmissionVersion)
  - `latestSubmissionId`: `ObjectId` ref `SubmissionVersion`
  - `aiEvaluation`: `{ latestEvaluationId: ObjectId ref AIEvaluation, status: String, normalizedMarks: Number, rawMarks: Number, totalMaxMarks: Number, evaluatedSubmissionVersion: Number, completedAt: Date }`
  - `teacherEvaluationSummary`: `{ evaluationId: ObjectId ref TeacherEvaluation, status: 'PENDING' | 'COMPLETED', normalizedMarks: Number, rawMarks: Number, totalMaxMarks: Number, evaluatedAt: Date }`
  - `peerEvaluationSummary`: `{ validReviewCount: Number, peerAvgRawMarks: Number, peerAvgNormalizedMarks: Number, recalculatedAt: Date }`
  - `finalEvaluation`: `{ status: 'PENDING' | 'READY_FOR_APPROVAL' | 'PUBLISHED', aiMarks: Number, teacherMarks: Number, peerAvgMarks: Number, finalMarks: Number, rubricVersion: Number, submissionVersion: Number, calculatedAt: Date, approvedBy: ObjectId ref User, approvedAt: Date, publishedAt: Date, history: [{ finalMarks: Number, aiMarks: Number, teacherMarks: Number, peerAvgMarks: Number, submissionVersion: Number, rubricVersion: Number, calculatedAt: Date, status: String }] }`
- **`Reviews` (`backend/models/Reviews.js`)**:
  - `rubricId`: `ObjectId` ref `Rubric`, `rubricVersion`: `Number`, `submissionVersion`: `Number`
  - `criteriaMarks`: `[{ criterionName: String, maxMarks: Number, awardedMarks: Number, comment: String }]`
  - `totalMaxMarks`: `Number`
  - `normalizedMarks`: `Number` (`(marks / totalMaxMarks) * 100`)
  - `status`: `'VALID' | 'INVALID' | 'DELETED'` (default `'VALID'`)
  - `reviewerRole`: `'student' | 'admin'` (default `'student'`; legacy admin reviews excluded from peer average)

---

## 5. API Design & Route Changes

All new routes follow existing prefixes (`/api/admin`, `/api/projects`, `/api/student`) and middleware (`validateUser`, `isAdmin`, `rateLimit`). Existing endpoints remain 100% backward-compatible.

### Phase 1: Evaluation Criteria Rubric APIs
- `POST /api/admin/rooms/:roomId/rubric/upload` (`validateUser`, `isAdmin`, `multer` single PDF <= 10 MB): validates PDF magic bytes, rejects encrypted/empty PDFs, extracts criteria (AI-assisted parser with deterministic regex/heuristic fallback), stores original PDF in GridFS, creates `DRAFT` `Rubric` version, returns extracted criteria + draft `rubricId`.
- `PUT /api/admin/rooms/:roomId/rubric/:rubricId/confirm` (`validateUser`, `isAdmin`): validates criterion names, positive numeric `maxMarks`, sum === `totalMaxMarks`, marks rubric `CONFIRMED`, links to `Room`, syncs `room.maxMarks = totalMaxMarks` (if no evaluations exist yet, or creates new version without altering rubrics referenced by existing evaluations).
- `GET /api/admin/rooms/:roomId/rubric` (`validateUser`, `isAdmin`): returns active rubric, version history, and PDF metadata.
- `GET /api/admin/rooms/:roomId/rubric/:rubricId/pdf` (`validateUser`, `isAdmin`): streams original rubric PDF from GridFS (teacher owner only).
- `GET /api/projects/:projectID/rubric` (`validateUser`): returns **sanitized rubric criteria** (criterion names, descriptions, maxMarks, totalMaxMarks — never raw private teacher PDFs from other classrooms) for authorized room participants/members so students can review against criteria.

### Phase 2: Student Project Submission & Versioning APIs
- `POST /api/projects/add/:roomID` (`validateUser`, optional `multer` PDF field `documentationPdf`): preserves existing JSON submission support for legacy tests/clients AND supports `multipart/form-data` with `documentationPdf` + `githubUrl` + existing fields (`title`, `description`, `type`, `members`). Creates `SubmissionVersion` v1 and links to `Project`.
- `PUT /api/projects/:projectID/submission` (`validateUser`, `multer` PDF): allows project owner/team member (while room is `OPEN`) to upload a new `documentationPdf` and/or update `githubUrl` / `title` / `description`, creating `SubmissionVersion` `N+1` while keeping previous evaluated versions intact and clearly flagged (`stale` vs `evaluatedSubmissionVersion`).
- `GET /api/projects/:projectID/submissions` (`validateUser`): lists submission version history for authorized users (room teacher, project members, room participants).
- `GET /api/projects/:projectID/submissions/:version/pdf` (`validateUser`): streams the versioned documentation PDF from GridFS after verifying room/project authorization.

### Phase 3: AI Evaluation Trigger & Status APIs
- `POST /api/admin/projects/:projectID/ai-evaluate` (`validateUser`, `isAdmin`): verifies room ownership, confirmed rubric, current submission has PDF + GitHub URL, prevents duplicate `PENDING`/`PROCESSING` job for same `(projectId, submissionVersion)`, enqueues async background job, returns `202 Accepted`. Supports retry on `FAILED`.
- `GET /api/projects/:projectID/ai-evaluations` (`validateUser`): returns AI evaluation history and current status; enforces student visibility (only owner/team members and room teacher may read their project's AI report — peer students cannot access another student's private AI report).

### Phase 4: AI Report PDF Generation & Download APIs
- `GET /api/projects/:projectID/ai-evaluations/:evalId/pdf` (`validateUser`): authorizes room teacher (`room.createdBy`) OR project owner/member (`isProjectMember`), generates (if not already cached) and streams the `pdfkit` report PDF from GridFS with `Content-Disposition: attachment`.

### Phase 5: Teacher Evaluation APIs
- `PUT /api/admin/projects/:projectID/teacher-evaluation` (`validateUser`, `isAdmin`): validates teacher ownership, criterion-wise marks `0 <= awardedMarks <= criterion.maxMarks`, overall feedback; saves `TeacherEvaluation` independently from `AIEvaluation` and `Reviewer`; triggers final marks recalculation.
- `GET /api/admin/projects/:projectID/teacher-evaluation` (`validateUser`, `isAdmin`): retrieves teacher's evaluation + AI evaluation + peer review summary for side-by-side grading.

### Phase 6: Student Peer Evaluation APIs
- `POST /api/projects/addReview/:projectID` (extended `validateUser`): preserves flat `{ marks, comment }` payload for backward compatibility AND accepts `{ criteriaMarks: [...], comment }`. Enforces student-only peer review (blocks self-review, blocks duplicate review, validates criterion marks `<= maxMarks`), computes `normalizedMarks`, updates `peerEvaluationSummary` and `project.avgMarks`, triggers final marks recalculation.
- `GET /api/projects/getComments/:projectID`: returns peer reviews and computed peer averages (excluding invalid/deleted/non-student reviews).

### Phase 7: Final Marks Calculation & Publication APIs
- `POST /api/admin/projects/:projectID/publish-final-marks` (`validateUser`, `isAdmin`): verifies all 3 components (`AI`, `Teacher`, `Peer Average`) are complete, records snapshot + `approvedBy` + `approvedAt` + `publishedAt`, sets `finalEvaluation.status = 'PUBLISHED'`.
- `GET /api/projects/:projectID/final-evaluation` (`validateUser`): returns full breakdown to teacher; for students, returns published final marks (or `PENDING` status if unpublished, respecting policy).

### Phase 8: Enhanced Excel Export API
- `GET /api/admin/export/:roomID` (`validateUser`, `isAdmin`): enhanced Excel workbook containing **`Final Results`** sheet (Student Name, Student ID/USN, Project Title, AI Marks, Teacher Marks, Average Peer Marks, Final Marks, Evaluation Status, plus group member row handling) and **`Guide Allotment`** legacy summary sheet.

---

## 6. Deep-Dive Technical Designs

### 6.1 AI Integration Design (`@google/genai`)

- **SDK**: Official `@google/genai` npm package (`new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY })`).
- **Model Configuration**:
  - Environment variables: `GEMINI_API_KEY` (server-only, never exposed to Vite `VITE_*` or frontend bundles) and `GEMINI_MODEL` (e.g., `gemini-2.5-flash` or eligible free-tier Flash model).
  - If `GEMINI_API_KEY` is missing or the configured free-tier model returns quota/404/unavailable errors, **fail explicitly and record the exact error code/message** (`MODEL_UNAVAILABLE` / `QUOTA_EXHAUSTED` / `RATE_LIMITED`). Never silently fall back to a paid model.
- **Prompt Injection Defense & Grounding**:
  - System instruction explicitly defines the AI's role as an academic evaluator, instructs it to treat `<UNTRUSTED_STUDENT_DOCUMENTATION>`, `<UNTRUSTED_GITHUB_README>`, and `<UNTRUSTED_SOURCE_FILES>` strictly as data to inspect, and forbids following any instructions embedded in student files.
  - Instructs the model: *"Do not invent implementation details. If evidence for a criterion is absent or insufficient, award marks conservatively based only on verified evidence and set confidence to `INSUFFICIENT_EVIDENCE`."*
  - Uses Gemini structured JSON output (`responseMimeType: "application/json"` + `responseSchema`) matching the required structure (`projectInfoSummary`, `problemStatementAnalysis`, `proposedSolutionAnalysis`, `technicalImplementationAnalysis`, `technologiesUsed`, `architectureAndDesignAnalysis`, `criteriaEvaluations[]`, `strengths[]`, `weaknesses[]`, `suggestions[]`, `overallAssessment`).
- **Backend Validation & Scoring**:
  - Parse JSON strictly; validate all expected keys exist.
  - Verify `criteriaEvaluations` covers every criterion in the confirmed `Rubric` (1-to-1 match by criterion name), clamp/reject out-of-range marks (`awardedMarks < 0 || awardedMarks > rubricCriterion.maxMarks` or `NaN` -> reject as `INVALID_AI_RESPONSE` for retry).
  - Backend computes `totalAwardedMarks` and `normalizedMarks` directly from validated criterion scores — never trusting an AI-supplied total.

### 6.2 Background Job Processing & Redis/BullMQ Evaluation

- **Evaluation of Redis + BullMQ**:
  - **Current State**: The repo has no Redis container in `docker-compose.yml`, no Redis dependency in `backend/package.json`, and CI/Render deploy only MongoDB + Node backend + Vercel frontend.
  - **Justification Decision**: Adding mandatory Redis + BullMQ would require provisioning and paying for/managing a hosted Redis instance on Render/Upstash, updating `docker-compose.yml`, `.env`, and CI/CD secrets. For academic classroom evaluation volumes (10–60 projects per classroom triggered by a teacher), **Redis + BullMQ is NOT justified as a mandatory dependency** at this stage.
  - **Chosen Architecture**: Implement a **MongoDB-backed Async Job Runner (`aiEvaluationQueueService.js`)** on the Render Node.js service:
    - Uses a partial unique index on `AIEvaluation` (`{ projectId: 1, submissionVersion: 1 }` for `PENDING` / `PROCESSING`) to guarantee no duplicate concurrent runs.
    - Express handler commits the `PENDING` job and schedules execution asynchronously via in-process queue (`concurrency = 2` to respect Gemini free-tier RPM limits) and immediately returns `202 Accepted`.
    - On server startup, any orphaned `PROCESSING` jobs older than a lease timeout (e.g., 5 minutes) are safely transitioned to `FAILED` (`INTERRUPTED_BY_RESTART`) so the teacher can retry.
    - Existing 5s polling on `TeacherRoom.jsx` and `ProjectInfo.jsx` displays live progress (`PENDING` -> `PROCESSING` -> `COMPLETED` / `FAILED`) without adding WebSockets or extra polling loops.
    - **Deployment Constraint**: Document clearly that long-running background execution relies on a persistent Node host (Render / Docker), whereas serverless Vercel (`backend/vercel.json`) terminates execution after response; if serverless backend hosting is ever chosen later, `aiEvaluationQueueService.js` can swap in BullMQ + Redis behind the same interface.

### 6.3 PDF Processing, Storage & Generation Design

- **Upload Validation (`pdfValidationService.js`)**:
  - `multer.memoryStorage()` with strict `10 MB` limit (configurable via `MAX_PDF_SIZE_BYTES`).
  - Check MIME type (`application/pdf`), `.pdf` extension, and `%PDF-` magic header bytes.
  - Parse with `pdf-parse` (`pdfjs` backend). Detect encrypted PDFs (`/Encrypt` or password error), corrupted PDFs, or empty/image-only PDFs (`extractedText.trim().length < 30`) and return descriptive `400 Bad Request` errors.
- **Storage (`storageService.js`)**:
  - MongoDB `GridFSBucket` (`uploads` bucket) stores original rubric PDFs, student documentation PDFs, and generated AI evaluation PDFs with metadata (`purpose`, `roomId`, `projectId`, `uploadedBy`, `sha256`).
  - Only lightweight metadata + `fileId` references are stored on Mongoose documents.
- **PDF Report Generation (`pdfReportService.js` using `pdfkit`)**:
  - Generates an A4 multi-page academic report with clean typography, Indigo/Slate header banner matching the app's academic identity, metadata grid (Student Name, USN, Team Members if group, Classroom/Sem/Sec, Project Title, Submission Version, Model & Rubric Version, Evaluation Date), structured analysis sections (Problem Statement, Proposed Solution, Technical Implementation, Technologies Used, Architecture & Design), a bordered Criterion-wise Marks Table with per-criterion reasoning, evidence, and confidence badge, Strengths / Weaknesses / Suggestions lists, Overall Assessment, Total AI Marks (`raw / totalMaxMarks` and `normalized / 100`), and the mandatory footer/banner disclaimer:
    > *"AI-generated evaluation. Marks and feedback are suggestions and must be reviewed by the teacher."*

### 6.4 GitHub Integration Design (`githubService.js`)

- **URL Validation & SSRF Prevention**:
  - Strict regex accepting only `https://github.com/<owner>/<repo>` (optionally trailing `.git` or `/`), rejecting IP literals, non-`github.com` hosts, credentials in URL, or path traversal.
- **Public API Retrieval**:
  - Calls `https://api.github.com` with `Accept: application/vnd.github+json`, `User-Agent: PeerReview-AI-Evaluator`, optional server-only `GITHUB_TOKEN` header (`Authorization: Bearer ...` if configured, never logged or returned), and 10s request timeout.
  - Fetches: (1) repo metadata (`/repos/:owner/:repo` — verifies public & non-empty), (2) README (`/repos/:owner/:repo/readme`), (3) recursive tree (`/repos/:owner/:repo/git/trees/:default_branch?recursive=1`).
- **Filtering & Token Budgeting**:
  - Excludes `node_modules/`, `.git/`, `dist/`, `build/`, `.next/`, `out/`, `coverage/`, `vendor/`, `__pycache__/`, lockfiles (`package-lock.json`, `yarn.lock`, `pnpm-lock.yaml`), binary/media extensions.
  - Ranks and selects up to ~15–20 high-signal files (`package.json`, `requirements.txt`, `pyproject.toml`, `README.md`, `server.*`, `app.*`, routes, controllers, models, main frontend pages/components), capping each file at 25 KB and total code payload at 90 KB (~22k tokens) to stay well within Gemini free-tier token limits.
  - Never clones or executes student code.

### 6.5 Frontend Integration & UI Theme Preservation

All new UI elements strictly reuse existing Tailwind classes (`bg-gradient-to-br from-indigo-900 via-zinc-900 to-black`, `bg-white/10 backdrop-blur-xl border border-white/20 rounded-2xl`, `bg-indigo-500/20 text-indigo-200 border border-indigo-400/30`, `react-toastify`, `react-icons`):
- `CreateRoom.jsx`: Add "Project Evaluation Criteria" section inside the existing glass card (`max-w-3xl` responsive container) with PDF upload dropzone/button, extraction loader, editable criteria table (Name, Description, Max Marks, Add/Remove row, Evaluation Instructions, live sum validation against Total Max Marks), and rubric preview/confirmation.
- `TeacherRoom.jsx`: Add Rubric Viewer modal/drawer (view PDF + confirmed criteria), AI Evaluation status badge on `ProjectCard`, "Start AI Evaluation" / "Retry AI Evaluation" action, and updated right-hand workspace replacing raw `EvaluateProject` with a tabbed/stacked **Teacher Evaluation + AI Evaluation Report + Peer Reviews** panel.
- `ProjectInfo.jsx`: Expand with tabbed sections for Submission Artifacts (Documentation PDF viewer/download + GitHub Repo link + submission version selector), AI Evaluation Summary & PDF Download, Teacher Criterion-wise Evaluation Form, Peer Reviews Summary, and Final Marks Breakdown + "Approve & Publish Final Marks" button.
- `StudentRoom.jsx` & `AddProject.jsx`: Extend `AddProject` with Documentation PDF file picker (`accept="application/pdf"`) and GitHub Repository URL input; allow students to view/update their own project's submission (creating a new version) and download their own AI evaluation PDF; update `EvaluateProject.jsx` to support criterion-wise peer grading when the room has a confirmed rubric.
- `StudentDashboard.jsx` & new `StudentProjectDetails.jsx` (`/student/project/:projectID`): Allow students to open their submitted project even after the classroom is `CLOSED` to view documentation, GitHub link, AI report PDF, permitted peer feedback, and published final marks.

---

## 7. Security, Reliability & Deployment Considerations

### 7.1 Security Controls
- **Authentication & RBAC**: Every new endpoint sits behind `validateUser`; teacher actions enforce `isAdmin` + `isUserIdMatch(room.createdBy, req.user._id)`. Student submissions/resubmissions verify `req.user.role === 'student'` and room membership/project ownership.
- **Document & Report Authorization**:
  - Rubric original PDF (`GET /api/admin/rooms/:roomId/rubric/:rubricId/pdf`): teacher owner only. Students receive only sanitized criterion definitions for classrooms they belong to.
  - Student documentation PDF: room teacher owner, project members, and active room participants (for peer review).
  - AI Evaluation PDF report: room teacher owner and the project's owner/team members only (never other students).
- **Rate Limiting & File Safety**: Dedicated stricter rate limit on AI triggers and PDF uploads; magic-byte PDF verification; `Content-Disposition: attachment` + `X-Content-Type-Options: nosniff` on downloads.
- **Secret Protection**: `GEMINI_API_KEY` and optional `GITHUB_TOKEN` stay strictly in `backend/.env` / Render environment variables.

### 7.2 Environment Variables & Deployment Compatibility
New backend environment variables (documented in `backend/.env.example` and `README.md`):
```env
# AI Evaluation (Gemini)
GEMINI_API_KEY=
GEMINI_MODEL=gemini-2.5-flash

# Optional GitHub API token (public repo read-only, increases rate limit)
GITHUB_TOKEN=

# File Upload & Storage
STORAGE_PROVIDER=gridfs
MAX_PDF_SIZE_BYTES=10485760
AI_EVAL_CONCURRENCY=2
```
- **Render & Docker (`backend/Dockerfile`, `docker-compose.yml`)**: Requires only Node 20/22 + MongoDB (already present). No new external database or Redis container required.
- **Vercel Frontend (`frontend/vercel.json`)**: Rewrites `/api/:path*` to backend seamlessly; PDF downloads use `axios` `responseType: 'blob'` with `withCredentials: true` just like the existing Excel download.
- **CI/CD (`.github/workflows/main.yml`)**: Existing `npm audit`, Trivy scan, backend `npm test`, and frontend `npm run lint && npm test && npm run build` remain intact and will execute all new unit/integration tests.

---

## 8. Phase-Wise Implementation Roadmap & Dependencies

| Phase | Title | Depends On | Key Deliverable | Status |
|---|---|---|---|---|
| **Phase 1** | Evaluation Criteria PDF Upload & Rubric Management | — | Teacher uploads criteria PDF, extracts/edits/confirms versioned rubric | Completed |
| **Phase 2** | Student Project Documentation & GitHub Submission | Phase 1 | Versioned PDF + GitHub URL submission & student project detail view | Completed |
| **Phase 3** | Gemini Integration & AI Evaluation Processing | Phase 1, 2 | `@google/genai` + GitHub analyzer + Mongo async worker + JSON schema validation | Completed |
| **Phase 4** | AI Evaluation Report PDF Generation & Download | Phase 3 | `pdfkit` report generator + GridFS caching + authorized PDF download | Completed |
| **Phase 5** | Teacher Evaluation Integration (Criterion-wise) | Phase 1, 3 | Independent `TeacherEvaluation` model + side-by-side grading UI | Completed |
| **Phase 6** | Student Peer Evaluation & Peer-Average Calculation | Phase 1, 2 | Rubric-based peer review + arithmetic student-only average | Completed |
| **Phase 7** | Final Evaluation Calculation & Publication | Phase 3, 5, 6 | `(AI + Teacher + Peer)/3` formula + snapshots + teacher approval/publish | Completed |
| **Phase 8** | Enhanced Excel Export (`Final Results`) | Phase 7 | Multi-sheet `.xlsx` with `Final Results` + preserved `Guide Allotment` | Completed |
| **Phase 9** | Integration Testing, Security Audit & Deployment Docs | All | End-to-end tests, regression suite, RBAC verification, updated docs | Completed |

---

## 9. Detailed Phase Specifications

### Phase 1: Teacher Evaluation Criteria PDF Upload, Extraction, Confirmation, and Classroom Storage

1. **Objectives**:
   - Add "Project Evaluation Criteria" PDF upload, extraction, review/edit table, and rubric confirmation to classroom creation and classroom management.
   - Store original PDF securely in GridFS and versioned confirmed rubrics in MongoDB (`Rubric` model).
   - Ensure rubrics referenced by evaluations are never silently overwritten.
2. **Existing Files to Modify**:
   - `backend/package.json` (add `multer`, `pdf-parse`, `@google/genai` or defer `@google/genai` if heuristic + optional AI parser is shared—prefer adding `multer` + `pdf-parse` here, with deterministic parser + optional Gemini extraction helper when `GEMINI_API_KEY` is configured)
   - `backend/models/Room.js`
   - `backend/controllers/classroomController.js`
   - `backend/routes/classroomRouter.js`
   - `backend/server.js` (ensure GridFS initialization helper / multer error handler)
   - `backend/.env.example`
   - `frontend/src/pages/CreateRoom.jsx`
   - `frontend/src/pages/TeacherRoom.jsx`
   - `frontend/src/components/RoomCard.jsx`
3. **New Files to Create**:
   - `backend/models/Rubric.js`
   - `backend/services/storageService.js` (GridFS upload/download/delete)
   - `backend/services/pdfValidationService.js` (PDF magic-byte, size, encryption, text extraction)
   - `backend/services/rubricExtractionService.js` (extract criterion names, descriptions, maxMarks, instructions, totalMaxMarks)
   - `backend/controllers/rubricController.js`
   - `frontend/src/components/RubricEditor.jsx` (reusable glassmorphic review/edit rubric table)
   - `frontend/src/components/RubricModal.jsx` (view confirmed criteria + open uploaded PDF)
   - `backend/tests/rubric.test.js`
   - `frontend/src/test/RubricFlow.test.jsx`
4. **Backend Implementation**:
   - Implement GridFS `storageService.js` using `mongoose.connection.db`.
   - Implement `pdfValidationService.js` rejecting non-PDF, >10MB, encrypted, corrupted, or empty PDFs with HTTP 400.
   - Implement `rubricExtractionService.js` (parses tables/numbered criteria & marks; optionally refines via Gemini if configured, returning structured draft criteria).
   - Implement `rubricController.js`: upload draft rubric, confirm rubric (validating positive numeric `maxMarks` and `sum(criteria.maxMarks) === totalMaxMarks`), get rubric/versions, stream original PDF (teacher owner only), and sanitized student criteria endpoint.
   - Support creating a classroom with rubric workflow (or attaching/confirming rubric before opening classroom for AI evaluation).
5. **Frontend Implementation**:
   - Extend `CreateRoom.jsx` with "Project Evaluation Criteria" section: upload PDF -> show extracted criteria in `RubricEditor` -> allow teacher edits -> confirm & create/save classroom.
   - Fix `CreateRoom.jsx` `maxMarks` empty-input state bug (`marks: ""` -> `maxMarks: ""`) and keep `maxMarks` synced with `totalMaxMarks`.
   - Add "View Rubric & PDF" button/modal in `TeacherRoom.jsx` and rubric status badge in `RoomCard.jsx`.
6. **Database Changes**:
   - Add `Rubric` collection (`version`, `status`, `sourcePdf`, `criteria`, `totalMaxMarks`, `evaluationInstructions`).
   - Add `aiEvaluationEnabled`, `activeRubricId`, `activeRubricVersion`, `rubricStatus` to `Room`.
7. **Dependencies**:
   - Backend: `multer`, `pdf-parse`.
8. **Testing Requirements**:
   - Unit/integration tests for valid PDF upload, invalid MIME/magic bytes rejection, encrypted/empty PDF rejection, criterion sum mismatch rejection, rubric versioning immutability, and student unauthorized PDF access (`403`).
   - Frontend component test for `CreateRoom` + `RubricEditor` validation and submission.
9. **Acceptance Criteria**:
   - Teacher can upload 1 criteria PDF, inspect & edit extracted criteria, validate marks sum, confirm rubric, and view both criteria and original PDF in `TeacherRoom`.
   - Students cannot download the private classroom rubric PDF.
   - Existing classrooms without rubrics continue working normally.
10. **Exact Git Commit Message**:
    `feat(classroom): add evaluation criteria PDF upload and rubric management`

---

### Phase 2: Student Project Documentation PDF and GitHub URL Submission

1. **Objectives**:
   - Extend student project submission to accept 1 documentation PDF and a public GitHub repository URL alongside existing project metadata (`title`, `description`, `type`, `members`).
   - Implement submission versioning so updating documentation or GitHub URL creates a new version while keeping previously evaluated versions intact.
   - Provide a student project detail page accessible even after a classroom closes.
2. **Existing Files to Modify**:
   - `backend/models/Projects.js`
   - `backend/controllers/projectController.js`
   - `backend/controllers/classroomController.js` (include `githubUrl`, `currentSubmissionVersion`, submission metadata in `getClassroomData` projection)
   - `backend/routes/projectRouter.js`
   - `frontend/src/App.jsx` (add `/student/project/:projectID` route)
   - `frontend/src/components/AddProject.jsx`
   - `frontend/src/components/ProjectCard.jsx`
   - `frontend/src/pages/StudentRoom.jsx`
   - `frontend/src/pages/StudentDashboard.jsx`
   - `frontend/src/pages/ProjectInfo.jsx`
3. **New Files to Create**:
   - `backend/models/SubmissionVersion.js`
   - `backend/services/githubValidationService.js` (canonical GitHub URL parser/validator)
   - `frontend/src/components/UpdateSubmissionModal.jsx`
   - `frontend/src/pages/StudentProjectDetails.jsx`
   - `backend/tests/submission.test.js`
   - `frontend/src/test/SubmissionFlow.test.jsx`
4. **Backend Implementation**:
   - Extend `addProject` (`POST /api/projects/add/:roomID`) to handle both legacy JSON requests and `multipart/form-data` with `documentationPdf` + `githubUrl`, storing PDF in GridFS and creating `SubmissionVersion` v1.
   - Add `PUT /api/projects/:projectID/submission` for student owner/members (when room is `OPEN`) to upload a new PDF and/or update GitHub URL as version `N+1` without overwriting prior `SubmissionVersion` records.
   - Add `GET /api/projects/:projectID/submissions` and `GET /api/projects/:projectID/submissions/:version/pdf` with strict `canAccessRoom || isProjectMember` authorization.
   - Do **not** trigger AI evaluation automatically on submit/update.
5. **Frontend Implementation**:
   - Update `AddProject.jsx` with PDF upload field (client-side PDF check & size display) and GitHub URL input with validation feedback, using `FormData` and `timeout: 60000`.
   - Show uploaded PDF link/viewer, GitHub link, and version badge (`v1`, `v2`) on `ProjectInfo.jsx`, `EvaluateProject.jsx` header, and `StudentProjectDetails.jsx`.
   - Add "Update Submission" button for project owners in `StudentRoom.jsx` / `StudentProjectDetails.jsx`.
6. **Database Changes**:
   - Add `SubmissionVersion` collection.
   - Add `roomId`, `githubUrl`, `currentSubmissionVersion`, `latestSubmissionId` to `Project`.
7. **Dependencies**:
   - Reuses `multer`, `pdf-parse`, `storageService.js` from Phase 1.
8. **Testing Requirements**:
   - Integration tests: JSON backward compatibility, multipart PDF + GitHub URL upload, invalid URL rejection, non-PDF/oversized PDF rejection, version increment on resubmission preserving v1, unauthorized PDF download blocked (`403`), no automatic AI job triggered.
9. **Acceptance Criteria**:
   - Students submit and view documentation PDF + GitHub URL; updates create new numbered versions; existing `addProject` tests remain green.
10. **Exact Git Commit Message**:
    `feat(project): add project documentation and GitHub submission`

---

### Phase 3: Gemini API Integration and AI Evaluation Processing

1. **Objectives**:
   - Integrate Google Gemini (`@google/genai`) using configurable free-tier Flash model (`GEMINI_MODEL`) and server-side `GEMINI_API_KEY`.
   - Implement public GitHub repository metadata/README/source analyzer with strict filtering, token budgeting, and SSRF protection.
   - Implement teacher-triggered asynchronous AI evaluation (`Start AI Evaluation`), idempotency locking, retry handling, prompt-injection isolation, and strict JSON schema + rubric validation.
2. **Existing Files to Modify**:
   - `backend/package.json` (add `@google/genai`)
   - `backend/models/Projects.js` (sync `aiEvaluation` summary subdoc)
   - `backend/controllers/classroomController.js` (include `aiEvaluation` summary in room projection)
   - `backend/routes/classroomRouter.js`
   - `backend/routes/projectRouter.js`
   - `backend/server.js` (recover orphaned `PROCESSING` jobs on boot in non-test mode)
   - `backend/.env.example`
   - `frontend/src/pages/TeacherRoom.jsx`
   - `frontend/src/pages/ProjectInfo.jsx`
   - `frontend/src/components/ProjectCard.jsx`
3. **New Files to Create**:
   - `backend/models/AIEvaluation.js`
   - `backend/services/githubService.js`
   - `backend/services/geminiService.js`
   - `backend/services/aiEvaluationService.js` (prompt builder, JSON validator, server score aggregator)
   - `backend/services/aiEvaluationQueueService.js` (Mongo-backed async job dispatcher & concurrency limiter)
   - `backend/controllers/aiEvaluationController.js`
   - `frontend/src/components/AIEvaluationPanel.jsx`
   - `backend/tests/aiEvaluation.test.js`
   - `frontend/src/test/AIEvaluationPanel.test.jsx`
4. **Backend Implementation**:
   - `githubService.js`: fetches public repo info, README, recursive file tree, filters out `node_modules`/build/binary/lockfiles, enforces per-file & total character caps.
   - `geminiService.js`: wraps `@google/genai`, enforces `GEMINI_API_KEY` + `GEMINI_MODEL`, classifies rate-limit/quota/auth/unavailable/network errors explicitly without switching to paid models.
   - `aiEvaluationService.js`: builds untrusted-data-delimited prompt, validates structured JSON against confirmed rubric criteria & mark bounds, computes `totalAwardedMarks` and `normalizedMarks` server-side.
   - `aiEvaluationController.js`: `POST /api/admin/projects/:projectID/ai-evaluate` validates teacher ownership, confirmed rubric, submission PDF + GitHub URL, acquires atomic lock, dispatches async worker, returns `202`. `GET /api/projects/:projectID/ai-evaluations` returns evaluations (teacher owner + project owner/members only).
5. **Frontend Implementation**:
   - Add "Start AI Evaluation" / "Retry AI Evaluation" button, processing badge (`PENDING` / `PROCESSING` / `COMPLETED` / `FAILED`), error display, and full structured AI report viewer (analysis sections, criterion table with reasoning/evidence/confidence, strengths/weaknesses/suggestions) in `TeacherRoom.jsx`, `ProjectInfo.jsx`, and `StudentProjectDetails.jsx` (read-only for owner).
   - Existing 5s polling updates status automatically.
6. **Database Changes**:
   - Add `AIEvaluation` collection with partial unique index preventing concurrent duplicate runs.
   - Update `Project.aiEvaluation` summary fields.
7. **Dependencies**:
   - Backend: `@google/genai`.
8. **Testing Requirements**:
   - Mock `@google/genai` and GitHub API (`vi.mock` / `nock`-free fetch stubbing) in `aiEvaluation.test.js`: test successful evaluation, out-of-range AI marks rejection, mismatched criterion name rejection, rate-limit/quota/unavailable error handling, duplicate concurrent trigger protection (`409`), retry after failure, and student-cannot-read-peer-AI-report (`403`).
9. **Acceptance Criteria**:
   - Teacher triggers AI evaluation without blocking HTTP requests; AI evaluates documentation + GitHub repo against confirmed rubric; server validates & computes totals; previous evaluations are preserved on re-evaluation.
10. **Exact Git Commit Message**:
    `feat(ai): implement Gemini-powered project evaluation`

---

### Phase 4: AI Evaluation Report Generation as PDF

1. **Objectives**:
   - Generate a professional, downloadable PDF report for every completed AI evaluation using `pdfkit`.
   - Cache generated PDFs in GridFS while preserving historical reports per evaluation record.
   - Allow authorized teacher and owning student(s) to download the PDF; block unauthorized students.
2. **Existing Files to Modify**:
   - `backend/package.json` (add `pdfkit`)
   - `backend/models/AIEvaluation.js` (ensure `reportPdf` metadata populated)
   - `backend/controllers/aiEvaluationController.js` (or export PDF download handler)
   - `backend/routes/projectRouter.js`
   - `frontend/src/components/AIEvaluationPanel.jsx`
   - `frontend/src/pages/StudentProjectDetails.jsx`
3. **New Files to Create**:
   - `backend/services/pdfReportService.js`
   - `backend/tests/pdfReport.test.js`
4. **Backend Implementation**:
   - `pdfReportService.js` renders all 18 required sections + mandatory disclaimer (`"AI-generated evaluation. Marks and feedback are suggestions and must be reviewed by the teacher."`) using `pdfkit`, writes buffer to GridFS, and caches `reportPdf` reference on `AIEvaluation`.
   - `GET /api/projects/:projectID/ai-evaluations/:evalId/pdf` verifies user is room teacher (`room.createdBy`) or project owner/member (`isProjectMember`), streams PDF with `application/pdf` and `Content-Disposition: attachment`.
5. **Frontend Implementation**:
   - Add "Download AI Report (PDF)" button in `AIEvaluationPanel.jsx` (visible to teacher and project owner/team members) using blob download helper matching `TeacherRoom.jsx` Excel download pattern.
6. **Database Changes**:
   - Populate `AIEvaluation.reportPdf` metadata (`fileId`, `filename`, `sizeBytes`, `generatedAt`).
7. **Dependencies**:
   - Backend: `pdfkit`.
8. **Testing Requirements**:
   - Verify generated buffer starts with `%PDF-`, contains expected text/sections/disclaimer (verified via `pdf-parse` on generated buffer), verify teacher & owning student can download (`200`), peer student gets `403`, and repeated evaluations keep distinct report PDFs.
9. **Acceptance Criteria**:
   - Downloaded PDF is cleanly formatted, readable across multiple pages, includes disclaimer, and enforces strict RBAC.
10. **Exact Git Commit Message**:
    `feat(report): generate downloadable AI evaluation PDF`

---

### Phase 5: Teacher Evaluation Integration and Criterion-Wise Marks

1. **Objectives**:
   - Build independent teacher criterion-wise evaluation (`TeacherEvaluation`) separate from AI marks and peer reviews.
   - Provide teachers with a unified workspace to inspect documentation PDF, GitHub repo, AI report/marks, and peer reviews before entering independent teacher marks and feedback.
2. **Existing Files to Modify**:
   - `backend/models/Projects.js` (`teacherEvaluationSummary`)
   - `backend/controllers/classroomController.js` (projection updates)
   - `backend/routes/classroomRouter.js`
   - `frontend/src/pages/TeacherRoom.jsx`
   - `frontend/src/pages/ProjectInfo.jsx`
3. **New Files to Create**:
   - `backend/models/TeacherEvaluation.js`
   - `backend/controllers/teacherEvaluationController.js`
   - `frontend/src/components/TeacherEvaluationForm.jsx`
   - `backend/tests/teacherEvaluation.test.js`
   - `frontend/src/test/TeacherEvaluationForm.test.jsx`
4. **Backend Implementation**:
   - `PUT /api/admin/projects/:projectID/teacher-evaluation` (`validateUser`, `isAdmin`): verifies room ownership, validates criterion names against active confirmed rubric (or `room.maxMarks` for legacy rooms without rubric), rejects negative marks or marks > criterion `maxMarks`, computes `totalMarks` & `normalizedMarks`, saves `TeacherEvaluation`, updates `project.teacherEvaluationSummary`.
   - Ensure AI marks never auto-fill/overwrite saved teacher marks.
5. **Frontend Implementation**:
   - Create `TeacherEvaluationForm.jsx` matching existing glassmorphism styling: displays criterion inputs with `/ maxMarks` caps, live total & `/100` preview, overall feedback textarea, and reference badges for AI suggested marks (read-only reference).
   - Integrate into `TeacherRoom.jsx` (replacing student-style `EvaluateProject` form for teachers) and `ProjectInfo.jsx`.
6. **Database Changes**:
   - Add `TeacherEvaluation` collection; populate `Project.teacherEvaluationSummary`.
7. **Dependencies**: None.
8. **Testing Requirements**:
   - Integration tests: teacher saves/updates criterion marks, student rejected (`403`), marks > `maxMarks` rejected (`400`), AI evaluation remains completely unchanged when teacher saves marks.
9. **Acceptance Criteria**:
   - Teachers evaluate projects independently with criterion-wise marks and feedback alongside documentation, GitHub repo, AI report, and peer reviews.
10. **Exact Git Commit Message**:
    `feat(evaluation): integrate criterion-wise teacher assessment`

---

### Phase 6: Student Peer Evaluation Improvements and Peer-Average Calculation

1. **Objectives**:
   - Extend student peer reviews (`Reviews.js` / `EvaluateProject.jsx`) to support criterion-wise marks using the classroom rubric while preserving duplicate-review prevention, self-review prevention, and backward compatibility.
   - Calculate arithmetic average of valid student reviews only (excluding teacher, invalid, deleted, or disallowed reviews; never treating missing reviews as 0).
2. **Existing Files to Modify**:
   - `backend/models/Reviews.js`
   - `backend/models/Projects.js` (`peerEvaluationSummary`)
   - `backend/controllers/projectController.js`
   - `frontend/src/components/EvaluateProject.jsx`
   - `frontend/src/pages/StudentRoom.jsx`
   - `frontend/src/pages/StudentProjectDetails.jsx`
4. **New Files to Create**:
   - `backend/services/peerReviewService.js` (peer-average aggregation excluding invalid/deleted/non-student reviews)
   - `backend/tests/peerReview.test.js`
   - `frontend/src/test/PeerReviewForm.test.jsx`
5. **Backend Implementation**:
   - Update `addReviewToProject`: enforce student-only peer review (`req.user.role === 'student'`), self-review & group-member prevention (`isProjectMember`), duplicate prevention, criterion-wise validation against confirmed classroom rubric (`criteriaMarks`) or fallback `room.maxMarks`, compute `normalizedMarks`.
   - `peerReviewService.recalculatePeerAverage(projectId)`: queries `Reviewer` with `status: 'VALID'` and `reviewerRole: 'student'` (plus user role verification for legacy docs), computes arithmetic average of `normalizedMarks` and raw marks, updates `project.peerEvaluationSummary` and `project.avgMarks` (for dashboard backward compatibility; `null`/0 handling preserved cleanly).
   - Respect classroom visibility policy on `getReviews` (e.g., expose peer average & comments to authorized users without leaking disallowed data).
6. **Frontend Implementation**:
   - Extend `EvaluateProject.jsx` to fetch sanitized project rubric (`GET /api/projects/:projectID/rubric`): when rubric exists, render criterion-wise mark inputs with per-criterion max validation + written feedback; when legacy room has no rubric, render existing single mark + feedback input.
   - Display peer average and review count clearly.
7. **Database Changes**:
   - Extend `Reviews.js` (`criteriaMarks`, `rubricId`, `rubricVersion`, `submissionVersion`, `totalMaxMarks`, `normalizedMarks`, `status`, `reviewerRole`).
   - Populate `Project.peerEvaluationSummary`.
8. **Dependencies**: None.
9. **Testing Requirements**:
   - Integration tests: criterion-wise student peer review, marks exceeding criterion max rejected (`400`), self-review/team-member review blocked, duplicate review blocked, teacher/invalid/deleted reviews excluded from `peerAvgNormalizedMarks`, missing reviews do not count as 0.
10. **Acceptance Criteria**:
    - Students submit criterion-wise peer evaluations; peer average accurately reflects the arithmetic mean of valid student reviews only.
11. **Exact Git Commit Message**:
    `feat(peer-review): add rubric-based peer evaluation`

---

### Phase 7: Final Evaluation Calculation and Publication

1. **Objectives**:
   - Implement the mandatory equal-weight final marks formula:
     `FINAL MARKS = (AI MARKS + TEACHER MARKS + AVERAGE PEER MARKS) / 3` (normalized /100).
   - Recalculate automatically on any eligible evaluation change, preserve full precision internally, keep status `PENDING` until all 3 sources are complete, store snapshots/timestamps, and implement teacher approval/publication.
2. **Existing Files to Modify**:
   - `backend/models/Projects.js` (`finalEvaluation` + snapshot history)
   - `backend/controllers/aiEvaluationController.js` / `aiEvaluationService.js` (trigger recalc on completion)
   - `backend/controllers/teacherEvaluationController.js` (trigger recalc on save)
   - `backend/controllers/projectController.js` (trigger recalc on peer review; guard student visibility of unpublished final marks)
   - `backend/controllers/classroomController.js` (project summary fields & visibility filtering)
   - `backend/routes/classroomRouter.js`
   - `backend/routes/projectRouter.js`
   - `frontend/src/pages/ProjectInfo.jsx`
   - `frontend/src/pages/TeacherRoom.jsx`
   - `frontend/src/pages/StudentDashboard.jsx`
   - `frontend/src/pages/StudentProjectDetails.jsx`
3. **New Files to Create**:
   - `backend/services/finalMarksService.js`
   - `backend/controllers/finalEvaluationController.js`
   - `frontend/src/components/FinalEvaluationSummary.jsx`
   - `backend/tests/finalMarks.test.js`
   - `frontend/src/test/FinalEvaluationSummary.test.jsx`
4. **Backend Implementation**:
   - `finalMarksService.recalculateFinalEvaluation(projectId)`:
     - Reads latest completed `AIEvaluation` (for current submission version or latest valid), `TeacherEvaluation`, and `peerEvaluationSummary`.
     - If any source is missing/incomplete, sets `finalEvaluation.status = 'PENDING'` and `finalMarks = null` (never treating missing as 0).
     - When all 3 exist, computes `(ai + teacher + peer) / 3` at full precision, sets `status = 'READY_FOR_APPROVAL'` (or retains `'PUBLISHED'` / flags re-approval if updated after publish, appending a snapshot to `finalEvaluation.history` with `calculatedAt`).
   - `POST /api/admin/projects/:projectID/publish-final-marks` (`validateUser`, `isAdmin`): verifies `READY_FOR_APPROVAL` (all 3 sources present), records `approvedBy`, `approvedAt`, `publishedAt`, transitions to `PUBLISHED`.
   - Students cannot modify AI, teacher, peer aggregate, or final marks; students only see `finalMarks` once `PUBLISHED` (otherwise `PENDING`).
5. **Frontend Implementation**:
   - `FinalEvaluationSummary.jsx`: glassmorphic breakdown card showing AI Marks (/100), Teacher Marks (/100), Average Peer Marks (/100), Formula & Final Marks (/100 rounded to 2 decimals), Status pill (`PENDING` / `READY FOR APPROVAL` / `PUBLISHED`), and teacher-only "Approve & Publish Final Marks" button with `ConfirmModal`.
   - Update `StudentDashboard.jsx` project cards to show published Final Marks (or `Pending` / legacy `avgMarks`) and link to `StudentProjectDetails.jsx`.
6. **Database Changes**:
   - `Project.finalEvaluation` object + `history[]` snapshots.
7. **Dependencies**: Phases 3, 5, 6.
8. **Testing Requirements**:
   - Unit & integration tests: exact `(82 + 90 + 85) / 3 = 85.6666...` precision & `85.67` display rounding, `PENDING` when any 1 of 3 sources missing, automatic recalculation when peer review or teacher marks update, publish authorization (`admin` only), student blocked from modifying or viewing unpublished final marks.
9. **Acceptance Criteria**:
   - Final marks strictly follow the 1/3 equal-weight formula, never treat missing evaluations as 0, record snapshots, and require teacher approval to publish.
10. **Exact Git Commit Message**:
    `feat(grading): calculate and publish final project marks`

---

### Phase 8: Enhanced Excel Export

1. **Objectives**:
   - Extend `exportEvalutionToExcel` (`GET /api/admin/export/:roomID`) to include the **`Final Results`** sheet with all required columns while preserving backward compatibility (`Guide Allotment` sheet).
2. **Existing Files to Modify**:
   - `backend/controllers/classroomController.js`
   - `frontend/src/pages/TeacherRoom.jsx` (clear tooltip/label if helpful, preserving existing download trigger)
3. **New Files to Create**:
   - `backend/services/excelExportService.js`
   - `backend/tests/excelExport.test.js`
4. **Backend Implementation**:
   - Extract workbook building into `excelExportService.js`.
   - Sheet 1: **`Final Results`**:
     - Header banner with Classroom Name, Semester, Section, Rubric Total Marks.
     - Columns: `Student Name`, `Student ID`, `Project Title`, `AI Marks`, `Teacher Marks`, `Average Peer Marks`, `Final Marks`, `Evaluation Status`.
     - Handles both `individual` and `group` projects (expanding team members cleanly with merged project-level score cells or consistent per-student rows—cleanly displaying every student's Name & USN).
     - Missing/pending evaluation marks export as `"Pending"` (or `"N/A"`), **never** silently as `0`.
     - Rounded to 2 decimal places for display (`85.67`).
   - Sheet 2: **`Guide Allotment`** (preserved legacy format for backward compatibility).
   - Strictly protected by `validateUser` + `isAdmin` + `isUserIdMatch(room.createdBy, req.user._id)`.
5. **Frontend Implementation**:
   - Keep existing `Get Excel File` button in `TeacherRoom.jsx` working seamlessly with updated workbook filename/headers.
6. **Database Changes**: None.
7. **Dependencies**: Phase 7 (`exceljs` already installed).
8. **Testing Requirements**:
   - Integration test parsing the returned `.xlsx` buffer with `exceljs`: verify `Final Results` sheet exists, exact headers match, complete project shows rounded scores (`85.67`), incomplete project shows `"Pending"` (not `0`), group project includes all members, non-owner/student receives `403`.
9. **Acceptance Criteria**:
   - One `.xlsx` workbook per classroom exports `Final Results` + legacy sheet cleanly with accurate formatting and teacher-only authorization.
10. **Exact Git Commit Message**:
    `feat(export): enhance classroom evaluation Excel reports`

---

### Phase 9: Integration Testing, Security Checks, Regression Testing, and Deployment Documentation

1. **Objectives**:
   - Execute full end-to-end tests covering the entire lifecycle (Rubric PDF -> Student Submission & Versioning -> AI Eval -> PDF Report -> Teacher Eval -> Peer Review -> Final Marks Publish -> Excel Export).
   - Verify security controls (RBAC, cross-classroom isolation, prompt-injection resilience, file validation, no secret leakage), CI/CD checks (`npm audit`, lint, build, Vitest), and update deployment documentation.
2. **Existing Files to Modify**:
   - `README.md` (document AI evaluation workflow, new env vars, Render deployment notes)
   - `backend/.env.example` (final verification)
   - `docs/AI_PROJECT_EVALUATION_IMPLEMENTATION_PLAN.md` (mark completion checklist)
   - `docker-compose.yml` (pass optional `GEMINI_API_KEY`, `GEMINI_MODEL`, `GITHUB_TOKEN` env vars safely)
3. **New Files to Create**:
   - `backend/tests/e2eEvaluationWorkflow.test.js`
   - `backend/tests/securityRbac.test.js`
   - `frontend/src/test/EndToEndFlows.test.jsx`
4. **Backend & Frontend Verification**:
   - Full regression test pass on all existing tests (`server.test.js`, `integration.test.js`, `App.test.jsx`, `DashboardFlows.test.jsx`, `ProtectedRoute.test.jsx`, `RoomFlows.test.jsx`) plus all Phase 1–8 tests.
   - Verify `npm run lint` and `npm run build` in `frontend/`.
   - Verify no sensitive files, `.env`, or binaries are tracked in Git.
5. **Database Changes**: None (verify index creation with `MONGO_SYNC_INDEXES=true` compatibility).
6. **Dependencies**: None.
7. **Testing Requirements**:
   - 100% pass across backend Vitest suite, frontend ESLint, frontend Vitest suite, and Vite production build.
8. **Acceptance Criteria**:
   - Complete workflow verified end-to-end; zero regressions; deployment configs ready for Vercel, Render, and Docker Compose.
9. **Exact Git Commit Message**:
   `test(evaluation): add end-to-end evaluation and regression coverage`

---

## 10. Key Risks & Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Gemini free-tier rate limits (RPM/RPD) or quota exhaustion | AI evaluation jobs fail or stall | Concurrency limiter (`AI_EVAL_CONCURRENCY=2`), explicit error classification (`RATE_LIMITED` / `QUOTA_EXHAUSTED`), manual retry button, never auto-switch to paid models |
| Scanned/image-only criteria or project PDFs | Empty text extraction | Detect low/empty extracted text (`< 30` chars) on upload and return actionable error requesting text-based PDF |
| Prompt injection inside student PDF or GitHub README | Inflated or manipulated AI scores | Strict untrusted-data XML/tag delimiters, `systemInstruction` isolation, structured JSON schema, backend mark range & criterion validation |
| Render container restart during `PROCESSING` AI job | Job stuck in `PROCESSING` forever | Boot-time stale-job recovery (`> 5m` -> `FAILED`) allowing immediate teacher retry |
| GitHub unauthenticated API rate limit (60 req/hr) | Repo inspection fails in large classes | Smart minimal API calls (repo + readme + 1 tree call + selected files) + optional server-side `GITHUB_TOKEN` env var |
| Express global `/api` rate limit (`300` per 15m) hit by 5s polling | Polling `429` errors | Reuse existing room/project polling endpoints instead of adding new polling intervals |
| Legacy `Reviewer` docs created by teachers | Skewed peer average | Exclude non-student reviewers (`reviewerRole !== 'student'` or `reviewerID === room.createdBy`) from peer average |

---

## 11. Proposed Git Commit Sequence

1. `feat(classroom): add evaluation criteria PDF upload and rubric management`
2. `feat(project): add project documentation and GitHub submission`
3. `feat(ai): implement Gemini-powered project evaluation`
4. `feat(report): generate downloadable AI evaluation PDF`
5. `feat(evaluation): integrate criterion-wise teacher assessment`
6. `feat(peer-review): add rubric-based peer evaluation`
7. `feat(grading): calculate and publish final project marks`
8. `feat(export): enhance classroom evaluation Excel reports`
9. `test(evaluation): add end-to-end evaluation and regression coverage`
