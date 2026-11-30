# Student Peer-Review System

<div align="center">
  <img width="400" height="300" alt="Student Peer-Review System" src="https://github.com/user-attachments/assets/01c05d14-2454-4d40-952d-27412cfb5095" />

  <br />

  A full-stack web application designed to streamline the **academic project evaluation process** in colleges.

  The platform enables **teachers to create classrooms and define evaluation rubrics**, **students to submit project documentation and GitHub repositories**, and an AI-powered evaluation system to assist teachers with structured project assessment, peer reviews, and final result generation.
</div>

<br />

---

## 🚀 Live Demo

- 🌐 **Frontend:** [https://student-peer-review-nu.vercel.app/](https://student-peer-review-nu.vercel.app/)
- 🔗 **Backend:** [https://peer-review-backend-r75l.onrender.com](https://peer-review-backend-r75l.onrender.com)

## 🚀 Features

<table>
<tr>
<td width="33%" valign="top">

### 👩‍🏫 Teacher

- Create and manage classrooms
- Generate unique classroom join codes
- Upload evaluation criteria PDF
- Review and confirm extracted evaluation rubrics
- View classroom participants and submissions
- Manually trigger AI project evaluation
- View and download AI evaluation reports
- Enter independent criterion-wise marks and feedback
- View peer evaluation results
- Approve and publish final marks
- Close classrooms
- Export evaluation results as Excel (XLSX)

</td>
<td width="33%" valign="top">

### 🧑‍🎓 Student

- Join classrooms using a room code
- Submit project documentation in PDF format
- Link a public GitHub repository
- Update project submissions with version tracking
- View AI-generated evaluation reports
- Review feedback and published marks
- Evaluate other students' projects using the classroom rubric
- Submit criterion-wise marks and feedback
- View final published evaluation results

</td>
<td width="33%" valign="top">

### 🔐 General

- Secure authentication
- Role-based access control (Teacher / Student)
- JWT authentication using HTTP-only cookies
- Responsive glassmorphism UI
- Background AI evaluation processing
- MongoDB GridFS document storage
- Versioned project submissions and AI reports
- Automated score calculation
- Excel evaluation export
- Real-time UI updates using polling

</td>
</tr>
</table>

---

## 🧭 System Workflow

The application follows a structured project evaluation lifecycle.

### 1. Classroom and Rubric Setup

- Teachers create classrooms and generate unique join codes.
- Teachers upload a Project Evaluation Criteria PDF.
- The system extracts evaluation criteria, descriptions, and maximum marks.
- Teachers review and confirm the extracted rubric before it is used for evaluation.
- The confirmed rubric is stored with version information.

### 2. Student Project Submission

- Students join classrooms using the generated room code.
- Students submit project documentation as a PDF.
- Students provide their public GitHub repository URL.
- Project submission updates are maintained as separate versions.
- Submitted projects are accessible only to authorized classroom members and teachers.

### 3. AI-Assisted Project Evaluation

- Teachers manually initiate AI evaluation for a submitted project.
- The system analyzes:
  - Teacher-confirmed evaluation criteria.
  - Student project documentation PDF.
  - Accessible GitHub repository information and source code.
- The AI evaluates the project against the confirmed rubric.
- Criterion-wise marks, explanations, supporting evidence, strengths, weaknesses, and suggestions are generated.
- The backend validates the AI-generated evaluation data and calculates the total AI marks.
- A structured PDF evaluation report is generated and stored.
- Teachers and authorized students can access the evaluation report.

### 4. Peer and Teacher Evaluation

- Students evaluate other students' projects using the classroom rubric.
- Self-evaluation and duplicate reviews are prevented.
- Peer evaluations contain criterion-wise marks and feedback.
- Teachers independently evaluate projects using the same confirmed rubric.
- AI marks, teacher marks, and peer marks are maintained separately.

### 5. Final Result Calculation

The system calculates final marks using equal contributions from all three evaluation sources.

**Final Marks Formula:**

```text
Final Marks = (AI Marks + Teacher Marks + Average Peer Marks) / 3
```

- All three scores are normalized to the same evaluation scale.
- Missing evaluation sources are not treated as zero.
- Final marks remain pending until all required evaluations are completed.
- Teachers review and approve the final results before publishing them.

### 6. Excel Export

Teachers can export classroom evaluation data into an Excel workbook.

The export includes:

- **Final Results:** Student details, project information, AI marks, teacher marks, average peer marks, final marks, and evaluation status.
- **Guide Allotment:** Classroom guide allotment information.

---

## 🏗️ Architecture Diagram

<img width="1300" height="500" alt="System Architecture" src="https://github.com/user-attachments/assets/65f91d02-6ed0-4e76-ba1f-f8920b9ac506" />

---

## 🛠️ Tech Stack

### Frontend

- React.js
- Tailwind CSS
- React Router

### Backend

- Node.js
- Express.js
- MongoDB
- Mongoose
- JWT Authentication
- bcrypt

### AI Integration and Document Processing

- Google Gemini API
- `@google/genai`
- PDF text extraction
- GitHub REST API
- Structured AI evaluation and JSON validation
- PDFKit for evaluation report generation

### Storage and Background Processing

- MongoDB GridFS for PDF storage
- MongoDB-backed asynchronous evaluation jobs
- Atomic evaluation status management

### DevOps and Deployment

- Docker
- GitHub Actions
- GitHub Container Registry (GHCR)
- Trivy security scanning
- Prometheus
- UptimeRobot
- Vercel
- Render

---

## 🤖 AI-Assisted Evaluation System

The AI evaluation module is integrated into the existing MERN backend.

### Evaluation Input

The AI evaluation process uses three primary sources:

1. **Teacher Evaluation Rubric:** The confirmed evaluation criteria extracted from the teacher's PDF.
2. **Project Documentation:** The PDF submitted by the student.
3. **GitHub Repository:** Accessible repository README, folder structure, and relevant source code.

### Evaluation Report

The AI generates a structured evaluation containing:

- Project overview
- Problem statement
- Proposed solution
- Technical implementation
- Technologies used
- System architecture and modules
- Criterion-wise marks
- Reasoning and supporting evidence
- Project strengths
- Identified weaknesses
- Improvement suggestions
- Overall assessment
- Total AI evaluation marks

The backend validates the generated evaluation data and calculates the total from the individual criterion marks rather than trusting an AI-generated total.

### Evaluation Principles

- AI evaluation is advisory and does not replace teacher judgment.
- The AI evaluation is initiated manually by the teacher.
- Missing evidence is identified instead of being fabricated.
- Student-provided documents and repository content are treated as untrusted input.
- AI evaluations and reports are maintained separately from teacher evaluations.
- Previous evaluation reports are retained when a project is evaluated again.

---

## 📊 Evaluation and Grading System

The application maintains three independent evaluation sources.

| Evaluation Type | Description |
|---|---|
| AI Evaluation | AI-generated criterion-wise marks based on the confirmed rubric and submitted project evidence |
| Teacher Evaluation | Independent criterion-wise marks and feedback entered by the teacher |
| Peer Evaluation | Average of valid criterion-wise peer evaluations submitted by eligible students |

### Final Marks Calculation

```text
Final Marks = (AI Marks + Teacher Marks + Peer Average) / 3
```

The system calculates final marks only when all three evaluation sources are available.

Teachers retain the authority to approve and publish final results.

---

## 🔐 Authentication and Authorization

- JWT tokens are generated during authentication.
- Tokens are maintained using HTTP-only cookies.
- Middleware validates authentication for protected routes.
- Role-based authorization separates teacher and student permissions.
- Classroom membership is verified before accessing classroom submissions.
- Evaluation reports and uploaded documents are accessible only to authorized users.

---

## 📁 Document Storage

The application uses MongoDB GridFS to store uploaded and generated PDF documents.

Documents include:

- Teacher evaluation criteria PDFs.
- Student project documentation PDFs.
- Generated AI evaluation reports.

GridFS allows document storage outside regular MongoDB document fields and avoids relying on ephemeral application-container storage.

The application also validates uploaded files, enforces configured file-size limits, and protects document access through backend authorization.

---

## ⚙️ Background AI Evaluation Processing

AI evaluation is executed asynchronously so that long-running model requests do not block normal classroom operations.

The application uses a MongoDB-backed evaluation state machine:

```text
PENDING
   |
   v
PROCESSING
   |
   +------> COMPLETED
   |
   +------> FAILED
```

- Teachers manually trigger evaluations.
- Atomic state transitions help prevent duplicate processing.
- Stale jobs can be recovered when the backend restarts.
- Evaluation concurrency is configurable.
- Failed evaluations can be retried manually.
- Gemini quota, rate-limit, and availability errors are surfaced transparently.

The current implementation does not require Redis for evaluation job processing.

---

## 🔄 Real-Time Updates Strategy

The application uses **polling** to synchronize information across users.

- Clients periodically fetch updated classroom and project information.
- Students and teachers see updated submission and evaluation statuses.
- AI evaluation progress is reflected in the application.
- Polling avoids the additional infrastructure complexity of WebSockets.

---

## ▶️ How to Run the Project

### 1. Clone the repository

```bash
git clone https://github.com/dnyaneshwar-dnyanu/peer-review-system.git
cd peer-review-system
```

### 2. Backend setup

```bash
cd backend
npm install
npm start
```

Create a `.env` file in the backend directory:

```env
MONGO_URI=mongodb://localhost:27017/peer-review

JWT_KEY=your_secret_key
FRONTEND_URL=http://localhost:5173
CORS_ORIGINS=http://localhost:5173

JWT_EXPIRES_IN=15m
REFRESH_TOKEN_EXPIRES_IN=7d

LOG_LEVEL=info

STORAGE_PROVIDER=gridfs
MAX_PDF_SIZE_BYTES=10485760

GEMINI_API_KEY=your_google_ai_studio_gemini_key
GEMINI_MODEL=gemini-3.5-flash-lite

GITHUB_TOKEN=

AI_EVAL_CONCURRENCY=2
```

**Environment variable notes:**

- `MONGO_URI`: MongoDB connection string.
- `JWT_KEY`: Secret used for JWT authentication.
- `FRONTEND_URL`: Frontend application URL.
- `CORS_ORIGINS`: Allowed frontend origins.
- `STORAGE_PROVIDER`: Document storage provider.
- `MAX_PDF_SIZE_BYTES`: Maximum allowed PDF upload size.
- `GEMINI_API_KEY`: Google Gemini API key.
- `GEMINI_MODEL`: Gemini model used for project evaluation.
- `GITHUB_TOKEN`: Optional GitHub token for repository API access.
- `AI_EVAL_CONCURRENCY`: Maximum configured concurrent AI evaluations.

Use a Gemini model currently available to your API account and update `GEMINI_MODEL` if required. Never expose API keys in frontend code or commit `.env` files.

### 3. Frontend setup

Open another terminal:

```bash
cd frontend
npm install
npm run dev
```

The frontend will be available at:

```text
http://localhost:5173
```

---

## 📈 Monitoring

### UptimeRobot

- Monitor `GET /healthz` for application uptime.
- Optionally monitor `GET /readyz` for database readiness.
- Configure alerts using the public backend URL.

### Prometheus

- A sample Prometheus configuration is provided in `prometheus.yml`.
- Default scrape target: `host.docker.internal:3000`.
- Update the scrape configuration if the metrics endpoint or deployment target changes.

---

## 🧪 DevOps Pipeline (CI/CD)

The repository includes a GitHub Actions workflow:

```text
.github/workflows/main.yml
```

### On every push or pull request to `main`

**Security – Audit and Scan**
- Installs project dependencies.
- Runs `npm audit`.
- Builds the backend Docker image.
- Scans the image using Trivy.

**Backend – Test**
- Installs backend dependencies.
- Runs `npm test`.

**Frontend – Lint, Test and Build**
- Runs `npm run lint`.
- Runs `npm test`.
- Runs `npm run build`.

### On push to `main`

**Backend – Build and Push Docker Image**
- Builds the backend image.
- Pushes the image to GitHub Container Registry (GHCR).

**Backend – Trigger Render Deployment**
- Calls the Render deployment hook.
- Verifies backend health using `/healthz`.

### CI/CD Secrets

Configure the following GitHub Actions secrets:

- `RENDER_DEPLOY_HOOK` – Triggers backend deployment on Render.
- `BACKEND_HEALTH_URL` – Backend URL used for health checks.
- `RENDER_ROLLBACK_HOOK` – Optional rollback hook.

---

## 🔮 Future Enhancements

- 📅 **Interactive Presentation Scheduling:** Calendar-based presentation slot booking.
- ⚡ **Real-Time Notifications:** WebSocket-based notifications and alerts.
- 📈 **Advanced Analytics:** Classroom and departmental performance dashboards.
- 📝 **Student Activity Audit Trail:** Detailed tracking of student actions and evaluation activities.
- 🔗 **Extended Repository Support:** Private GitHub repository integration and GitLab support.
- 📊 **Evaluation Insights:** Historical performance comparisons and evaluation trends.

---

## 👨‍💻 Author

Built to help college teachers streamline project evaluation, reduce manual effort, and make academic assessment more structured, transparent, and evidence-based.

