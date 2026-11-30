import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';

process.env.NODE_ENV = 'test';
process.env.JWT_KEY = 'test-secret';
process.env.FRONTEND_URL = 'http://localhost:5173';
process.env.JWT_EXPIRES_IN = '15m';
process.env.REFRESH_TOKEN_EXPIRES_IN = '7d';
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.GEMINI_MODEL = 'gemini-2.5-flash';

const request = require('supertest');
const mongoose = require('mongoose');
const ExcelJS = require('exceljs');
const { PDFParse } = require('pdf-parse');
const { MongoMemoryServer } = require('mongodb-memory-server');

const app = require('../server');
const userModel = require('../models/User');
const roomModel = require('../models/Room');
const rubricModel = require('../models/Rubric');
const projectModel = require('../models/Projects');
const submissionVersionModel = require('../models/SubmissionVersion');
const aiEvaluationModel = require('../models/AIEvaluation');
const teacherEvaluationModel = require('../models/TeacherEvaluation');
const reviewModel = require('../models/Reviews');
const { setRunnerOverrides, clearRunnerOverrides } = require('../services/aiEvaluationQueueService');

let mongoServer;

const buildPdfBuffer = (lines) => {
  const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const textOps = lines
    .map((line, i) => `BT /F1 12 Tf 50 ${750 - i * 18} Td (${esc(line)}) Tj ET`)
    .join('\n');

  const objects = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj',
    `4 0 obj << /Length ${Buffer.byteLength(textOps)} >> stream\n${textOps}\nendstream endobj`,
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj'
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${obj}\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return Buffer.from(pdf);
};

const binaryParser = (res, callback) => {
  const chunks = [];
  res.on('data', (chunk) => chunks.push(chunk));
  res.on('end', () => callback(null, Buffer.concat(chunks)));
};

const registerAndLogin = async ({ name, email, password, role, usn }) => {
  const regRes = await request(app)
    .post('/api/auth/register')
    .send({ name, email, password, role, usn });
  expect(regRes.statusCode).toBe(201);

  const agent = request.agent(app);
  const loginRes = await agent.post('/api/auth/login').send({ email, password });
  expect(loginRes.statusCode).toBe(200);
  return { agent, user: regRes.body.user };
};

const waitForEvalCompleted = async (agent, projectId, maxWaitMs = 5000) => {
  const started = Date.now();
  while (Date.now() - started < maxWaitMs) {
    const res = await agent.get(`/api/projects/${projectId}/ai-evaluations`);
    const latest = res.body?.latestEvaluation;
    if (latest && (latest.status === 'COMPLETED' || latest.status === 'FAILED')) {
      return res.body;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('Timed out waiting for AI evaluation completion');
};

describe('End-to-End AI-Assisted Project Evaluation Workflow', () => {
  beforeAll(async () => {
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri());
  });

  afterAll(async () => {
    await mongoose.disconnect();
    if (mongoServer) {
      await mongoServer.stop();
    }
  });

  beforeEach(async () => {
    clearRunnerOverrides();
    await Promise.all([
      userModel.deleteMany({}),
      roomModel.deleteMany({}),
      rubricModel.deleteMany({}),
      projectModel.deleteMany({}),
      submissionVersionModel.deleteMany({}),
      aiEvaluationModel.deleteMany({}),
      teacherEvaluationModel.deleteMany({}),
      reviewModel.deleteMany({})
    ]);
  });

  afterEach(() => {
    clearRunnerOverrides();
  });

  it('completes full lifecycle from criteria PDF upload to AI eval, PDF report, teacher eval, peer review, publish, and Excel export', async () => {
    const { agent: teacherAgent } = await registerAndLogin({
      name: 'Dr Ada Lovelace',
      email: 'ada-e2e@test.com',
      password: 'password123',
      role: 'admin'
    });
    const { agent: ownerAgent } = await registerAndLogin({
      name: 'Alice Builder',
      email: 'alice-e2e@test.com',
      password: 'password123',
      role: 'student',
      usn: '1MS23CS301'
    });
    const { agent: peerAgent } = await registerAndLogin({
      name: 'Bob Reviewer',
      email: 'bob-e2e@test.com',
      password: 'password123',
      role: 'student',
      usn: '1MS23CS302'
    });

    // Step 1: Teacher uploads Criteria PDF and creates classroom with confirmed Rubric v1
    const rubricPdf = buildPdfBuffer([
      '1. Problem Identification (20 marks): Clear academic framing',
      '2. System Implementation (30 marks): Modular architecture and testing',
      'Total Maximum Marks: 50'
    ]);
    const uploadRubric = await teacherAgent
      .post('/api/admin/rubrics/upload')
      .attach('criteriaPdf', rubricPdf, 'e2e-rubric.pdf');
    expect(uploadRubric.statusCode).toBe(201);
    const rubricId = uploadRubric.body.rubric._id;

    const createRoom = await teacherAgent.post('/api/admin/createRoom').send({
      roomName: 'Distributed Systems E2E',
      semester: 'VII',
      section: 'A',
      maxMarks: 50,
      aiEvaluationEnabled: true,
      rubricId,
      totalMaxMarks: 50,
      evaluationInstructions: 'Check architecture, code quality, and evidence.',
      criteria: [
        { name: 'Problem Identification', description: 'Clear academic framing', maxMarks: 20 },
        { name: 'System Implementation', description: 'Modular architecture and testing', maxMarks: 30 }
      ]
    });
    expect(createRoom.statusCode).toBe(201);
    expect(createRoom.body.room.rubricStatus).toBe('CONFIRMED');
    const roomId = createRoom.body.room._id;

    const openRoom = await teacherAgent.post(`/api/admin/openRoom/${roomId}`);
    expect(openRoom.statusCode).toBe(200);
    const roomCode = openRoom.body.code;

    expect((await ownerAgent.post(`/api/student/room/${roomCode}/join`)).statusCode).toBe(200);
    expect((await peerAgent.post(`/api/student/room/${roomCode}/join`)).statusCode).toBe(200);

    // Step 2: Student submits documentation PDF v1 + GitHub URL (no automatic AI trigger)
    const docV1 = buildPdfBuffer([
      'Raft Consensus Engine v1',
      'Problem Identification: Distributed consensus under network partitions.',
      'Implementation: Initial Node.js prototype.'
    ]);
    const submitV1 = await ownerAgent
      .post(`/api/projects/add/${roomId}`)
      .field('title', 'Raft Consensus Engine')
      .field('description', 'Fault-tolerant log replication service')
      .field('type', 'individual')
      .field('githubUrl', 'https://github.com/octocat/Hello-World')
      .attach('documentationPdf', docV1, 'raft-v1.pdf');
    expect(submitV1.statusCode).toBe(201);
    const projectId = submitV1.body.project._id;
    expect(submitV1.body.project.currentSubmissionVersion).toBe(1);
    expect(submitV1.body.project.aiEvaluation.status).toBe('NOT_STARTED');

    // Step 3: Student updates submission to v2 (versions preserved, still no auto AI trigger)
    const docV2 = buildPdfBuffer([
      'Raft Consensus Engine v2',
      'Added leader election timeouts, snapshot tests, and REST diagnostics.'
    ]);
    const submitV2 = await ownerAgent
      .put(`/api/projects/${projectId}/submission`)
      .field('title', 'Raft Consensus Engine v2')
      .field('description', 'Fault-tolerant log replication with tests')
      .field('githubUrl', 'https://github.com/octocat/Spoon-Knife')
      .attach('documentationPdf', docV2, 'raft-v2.pdf');
    expect(submitV2.statusCode).toBe(200);
    expect(submitV2.body.project.currentSubmissionVersion).toBe(2);

    const historyRes = await ownerAgent.get(`/api/projects/${projectId}/submissions`);
    expect(historyRes.statusCode).toBe(200);
    expect(historyRes.body.submissions).toHaveLength(2);

    const preEvalCheck = await teacherAgent.get(`/api/projects/${projectId}/ai-evaluations`);
    expect(preEvalCheck.statusCode).toBe(200);
    expect(preEvalCheck.body.evaluations).toHaveLength(0);

    // Step 4: Teacher triggers AI Evaluation on v2 (AI = 41/50 -> 82/100)
    setRunnerOverrides({
      fetchPublicRepositoryContext: async (url) => ({
        canonicalUrl: url,
        repoFullName: 'octocat/Spoon-Knife',
        defaultBranch: 'main',
        description: 'Raft Engine',
        primaryLanguage: 'JavaScript',
        stars: 12,
        readmeText: '# Raft Consensus Engine v2\nLeader election and log replication.',
        folderStructure: ['src/raft.js', 'tests/raft.test.js'],
        fileContents: [{ path: 'src/raft.js', content: 'export function electLeader() { return true; }' }],
        analyzedFiles: ['src/raft.js'],
        skippedCount: 0,
        truncated: false,
        fetchedAt: new Date()
      }),
      geminiClientFactory: () => ({
        models: {
          generateContent: async () => ({
            text: JSON.stringify({
              projectInfoSummary: 'Raft Consensus Engine v2 using Node.js.',
              problemStatementAnalysis: 'Well-framed consensus problem under partitions.',
              proposedSolutionAnalysis: 'Implements leader election and replication.',
              technicalImplementationAnalysis: 'Verified electLeader and tests in repository.',
              technologiesUsed: ['Node.js', 'Vitest'],
              architectureAndDesignAnalysis: 'Separated state module and test harness.',
              criteriaEvaluations: [
                {
                  criterionName: 'Problem Identification',
                  maxMarks: 20,
                  awardedMarks: 17,
                  reason: 'Problem scope is clear.',
                  evidence: 'Documentation PDF section 1',
                  confidence: 'HIGH'
                },
                {
                  criterionName: 'System Implementation',
                  maxMarks: 30,
                  awardedMarks: 24,
                  reason: 'Core module implemented and tested.',
                  evidence: 'src/raft.js and tests/raft.test.js',
                  confidence: 'HIGH'
                }
              ],
              strengths: ['Clear Raft framing', 'Automated test coverage'],
              weaknesses: ['Missing multi-node chaos harness'],
              suggestions: ['Add failure-injection integration tests'],
              overallAssessment: 'Strong engineering execution on submission v2.'
            })
          })
        }
      })
    });

    const triggerRes = await teacherAgent.post(`/api/admin/projects/${projectId}/ai-evaluate`);
    expect(triggerRes.statusCode).toBe(202);

    const evalBody = await waitForEvalCompleted(teacherAgent, projectId);
    expect(evalBody.latestEvaluation.status).toBe('COMPLETED');
    expect(evalBody.latestEvaluation.submissionVersion).toBe(2);
    expect(evalBody.latestEvaluation.totalAwardedMarks).toBe(41);
    expect(evalBody.latestEvaluation.normalizedMarks).toBe(82);
    const evalId = evalBody.latestEvaluation._id;

    // Step 5: Teacher and owning student download AI PDF report; peer student blocked (403)
    const pdfRes = await ownerAgent
      .get(`/api/projects/${projectId}/ai-evaluations/${evalId}/pdf`)
      .buffer(true)
      .parse(binaryParser);
    expect(pdfRes.statusCode).toBe(200);
    expect(pdfRes.body.subarray(0, 5).toString('utf8')).toBe('%PDF-');

    const parser = new PDFParse({ data: pdfRes.body });
    const parsedPdf = await parser.getText();
    await parser.destroy();
    expect(parsedPdf.text).toContain('Raft Consensus Engine v2');
    expect(parsedPdf.text).toContain('AI-generated evaluation');

    const peerPdfAttempt = await peerAgent.get(`/api/projects/${projectId}/ai-evaluations/${evalId}/pdf`);
    expect(peerPdfAttempt.statusCode).toBe(403);

    // Step 6: Teacher submits independent criterion-wise evaluation (45/50 -> 90/100)
    const teacherEvalRes = await teacherAgent
      .put(`/api/admin/projects/${projectId}/teacher-evaluation`)
      .send({
        criteriaMarks: [
          { criterionName: 'Problem Identification', awardedMarks: 18 },
          { criterionName: 'System Implementation', awardedMarks: 27 }
        ],
        overallFeedback: 'Solid consensus architecture.'
      });
    expect(teacherEvalRes.statusCode).toBe(200);
    expect(teacherEvalRes.body.finalEvaluation.status).toBe('PENDING');

    // Verify AI marks preserved intact
    const postTeacherAi = await teacherAgent.get(`/api/projects/${projectId}/ai-evaluations`);
    expect(postTeacherAi.body.latestEvaluation.normalizedMarks).toBe(82);

    // Step 7: Peer Student submits criterion-wise peer review (42/50 -> 84/100)
    const peerReviewRes = await peerAgent.post(`/api/projects/addReview/${projectId}`).send({
      criteriaMarks: [
        { criterionName: 'Problem Identification', awardedMarks: 16 },
        { criterionName: 'System Implementation', awardedMarks: 26 }
      ],
      comment: 'Clean implementation and clear demo.'
    });
    expect(peerReviewRes.statusCode).toBe(200);

    // Verify Final Marks = (82 + 90 + 84) / 3 = 85.3333... (READY_FOR_APPROVAL, hidden from student)
    const teacherPrePublish = await teacherAgent.get(`/api/projects/${projectId}/final-evaluation`);
    expect(teacherPrePublish.statusCode).toBe(200);
    expect(teacherPrePublish.body.finalEvaluation.status).toBe('READY_FOR_APPROVAL');
    expect(teacherPrePublish.body.display.finalMarks).toBe(85.33);

    const ownerPrePublish = await ownerAgent.get(`/api/projects/${projectId}/final-evaluation`);
    expect(ownerPrePublish.statusCode).toBe(200);
    expect(ownerPrePublish.body.finalEvaluation.status).toBe('PENDING');
    expect(ownerPrePublish.body.finalEvaluation.finalMarks).toBeNull();

    // Step 8: Teacher approves & publishes final marks
    const publishRes = await teacherAgent.post(`/api/admin/projects/${projectId}/publish-final-marks`);
    expect(publishRes.statusCode).toBe(200);
    expect(publishRes.body.finalEvaluation.status).toBe('PUBLISHED');

    const ownerPostPublish = await ownerAgent.get(`/api/projects/${projectId}/final-evaluation`);
    expect(ownerPostPublish.statusCode).toBe(200);
    expect(ownerPostPublish.body.finalEvaluation.status).toBe('PUBLISHED');
    expect(ownerPostPublish.body.finalEvaluation.finalMarks).toBeCloseTo(85.3333, 2);

    // Step 9: Teacher exports Excel workbook & verifies Final Results + Guide Allotment sheets
    const exportRes = await teacherAgent
      .get(`/api/admin/export/${roomId}`)
      .buffer(true)
      .parse(binaryParser);
    expect(exportRes.statusCode).toBe(200);

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(exportRes.body);
    const finalSheet = workbook.getWorksheet('Final Results');
    const guideSheet = workbook.getWorksheet('Guide Allotment');

    expect(finalSheet).toBeDefined();
    expect(guideSheet).toBeDefined();
    expect(finalSheet.getCell('A3').value).toBe('Alice Builder');
    expect(finalSheet.getCell('B3').value).toBe('1MS23CS301');
    expect(finalSheet.getCell('C3').value).toBe('Raft Consensus Engine v2');
    expect(finalSheet.getCell('D3').value).toBe(82);
    expect(finalSheet.getCell('E3').value).toBe(90);
    expect(finalSheet.getCell('F3').value).toBe(84);
    expect(finalSheet.getCell('G3').value).toBe(85.33);
    expect(finalSheet.getCell('H3').value).toBe('PUBLISHED');
  }, 30000);
});
