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
const { MongoMemoryServer } = require('mongodb-memory-server');

const app = require('../server');
const userModel = require('../models/User');
const roomModel = require('../models/Room');
const rubricModel = require('../models/Rubric');
const projectModel = require('../models/Projects');
const submissionVersionModel = require('../models/SubmissionVersion');
const aiEvaluationModel = require('../models/AIEvaluation');
const { setRunnerOverrides, clearRunnerOverrides } = require('../services/aiEvaluationQueueService');
const { GeminiServiceError } = require('../services/geminiService');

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

const registerAndLogin = async ({ name, email, password, role, usn }) => {
  const regRes = await request(app)
    .post('/api/auth/register')
    .send({ name, email, password, role, usn });
  expect(regRes.statusCode).toBe(201);

  const agent = request.agent(app);
  const loginRes = await agent.post('/api/auth/login').send({ email, password });
  expect(loginRes.statusCode).toBe(200);
  return agent;
};

const waitForEvalStatus = async (agent, projectId, expectedStatuses, maxWaitMs = 4000) => {
  const started = Date.now();
  while (Date.now() - started < maxWaitMs) {
    const res = await agent.get(`/api/projects/${projectId}/ai-evaluations`);
    const latest = res.body?.latestEvaluation;
    if (latest && expectedStatuses.includes(latest.status)) {
      return res.body;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('Timed out waiting for AI evaluation status');
};

describe('Teacher-triggered AI evaluation workflow', () => {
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
      aiEvaluationModel.deleteMany({})
    ]);
  });

  afterEach(() => {
    clearRunnerOverrides();
  });

  it('triggers async AI evaluation, blocks duplicate concurrent runs, supports retry, and enforces private report RBAC', async () => {
    const teacherAgent = await registerAndLogin({
      name: 'Prof Turing',
      email: 'teacher-ai@test.com',
      password: 'password123',
      role: 'admin'
    });
    const ownerAgent = await registerAndLogin({
      name: 'Owner Student',
      email: 'student-ai1@test.com',
      password: 'password123',
      role: 'student',
      usn: '1MS23CS051'
    });
    const peerAgent = await registerAndLogin({
      name: 'Peer Student',
      email: 'student-ai2@test.com',
      password: 'password123',
      role: 'student',
      usn: '1MS23CS052'
    });

    const rubricPdf = buildPdfBuffer([
      '1. Problem Identification (20 marks): Clear scope',
      '2. Implementation (30 marks): Modular architecture',
      'Total Maximum Marks: 50'
    ]);
    const upRubric = await teacherAgent
      .post('/api/admin/rubrics/upload')
      .attach('criteriaPdf', rubricPdf, 'rubric.pdf');
    expect(upRubric.statusCode).toBe(201);

    const createRoom = await teacherAgent.post('/api/admin/createRoom').send({
      roomName: 'AI Systems',
      semester: 'VI',
      section: 'A',
      maxMarks: 50,
      aiEvaluationEnabled: true,
      rubricId: upRubric.body.rubric._id,
      totalMaxMarks: 50,
      criteria: [
        { name: 'Problem Identification', description: 'Clear scope', maxMarks: 20 },
        { name: 'Implementation', description: 'Modular code', maxMarks: 30 }
      ]
    });
    expect(createRoom.statusCode).toBe(201);
    const roomId = createRoom.body.room._id;

    const openRoom = await teacherAgent.post(`/api/admin/openRoom/${roomId}`);
    const roomCode = openRoom.body.code;

    await ownerAgent.post(`/api/student/room/${roomCode}/join`);
    await peerAgent.post(`/api/student/room/${roomCode}/join`);

    const docPdf = buildPdfBuffer([
      'AI Systems Capstone Documentation',
      'We identify manual grading bottlenecks and propose an Express + React solution.'
    ]);
    const addProject = await ownerAgent
      .post(`/api/projects/add/${roomId}`)
      .field('title', 'AutoGrader')
      .field('description', 'Automated code grading assistant')
      .field('type', 'individual')
      .field('githubUrl', 'https://github.com/octocat/Hello-World')
      .attach('documentationPdf', docPdf, 'docs.pdf');
    expect(addProject.statusCode).toBe(201);
    const projectId = addProject.body.project._id;

    // Student cannot trigger AI evaluation
    const studentTrigger = await ownerAgent.post(`/api/admin/projects/${projectId}/ai-evaluate`);
    expect(studentTrigger.statusCode).toBe(403);

    // 1. Simulate a rate-limited failure first (and delay slightly to test duplicate concurrent protection)
    let releaseRunner;
    const gate = new Promise((resolve) => {
      releaseRunner = resolve;
    });

    setRunnerOverrides({
      fetchPublicRepositoryContext: async () => {
        await gate;
        return {
          canonicalUrl: 'https://github.com/octocat/Hello-World',
          repoFullName: 'octocat/Hello-World',
          defaultBranch: 'main',
          description: 'Demo repo',
          primaryLanguage: 'JavaScript',
          stars: 1,
          readmeText: '# Hello World',
          folderStructure: ['server.js'],
          fileContents: [{ path: 'server.js', content: 'const app = require("express")();' }],
          analyzedFiles: ['server.js'],
          skippedCount: 0,
          truncated: false,
          fetchedAt: new Date()
        };
      },
      evaluateProjectWithAI: async () => {
        throw new GeminiServiceError('Rate limit reached', 'RATE_LIMITED', 429);
      }
    });

    const firstTrigger = await teacherAgent.post(`/api/admin/projects/${projectId}/ai-evaluate`);
    expect(firstTrigger.statusCode).toBe(202);
    expect(firstTrigger.body.evaluation.status).toBe('PENDING');

    // Duplicate concurrent trigger blocked with 409
    const duplicateTrigger = await teacherAgent.post(`/api/admin/projects/${projectId}/ai-evaluate`);
    expect(duplicateTrigger.statusCode).toBe(409);

    releaseRunner();
    const failedResult = await waitForEvalStatus(teacherAgent, projectId, ['FAILED']);
    expect(failedResult.latestEvaluation.errorCode).toBe('RATE_LIMITED');

    // 2. Retry with working AI response
    setRunnerOverrides({
      fetchPublicRepositoryContext: async () => ({
        canonicalUrl: 'https://github.com/octocat/Hello-World',
        repoFullName: 'octocat/Hello-World',
        defaultBranch: 'main',
        description: 'Demo repo',
        primaryLanguage: 'JavaScript',
        stars: 1,
        readmeText: '# Hello World',
        folderStructure: ['server.js'],
        fileContents: [{ path: 'server.js', content: 'const app = require("express")();' }],
        analyzedFiles: ['server.js'],
        skippedCount: 0,
        truncated: false,
        fetchedAt: new Date()
      }),
      geminiClientFactory: () => ({
        models: {
          generateContent: async () => ({
            text: JSON.stringify({
              projectInfoSummary: 'AutoGrader web app',
              problemStatementAnalysis: 'Well defined problem.',
              proposedSolutionAnalysis: 'Uses Gemini Flash + GitHub.',
              technicalImplementationAnalysis: 'Express and React.',
              technologiesUsed: ['Node.js', 'Express', 'React'],
              architectureAndDesignAnalysis: 'Modular services.',
              criteriaEvaluations: [
                {
                  criterionName: 'Problem Identification',
                  maxMarks: 20,
                  awardedMarks: 17,
                  reason: 'Clear scope in documentation.',
                  evidence: 'PDF page 1',
                  confidence: 'HIGH'
                },
                {
                  criterionName: 'Implementation',
                  maxMarks: 30,
                  awardedMarks: 24,
                  reason: 'Clean server setup.',
                  evidence: 'server.js',
                  confidence: 'MEDIUM'
                }
              ],
              strengths: ['Clear documentation'],
              weaknesses: ['Needs more unit tests'],
              suggestions: ['Add integration coverage'],
              overallAssessment: 'Good project overall.'
            })
          })
        }
      })
    });

    const retryTrigger = await teacherAgent.post(`/api/admin/projects/${projectId}/ai-evaluate`);
    expect(retryTrigger.statusCode).toBe(202);
    expect(retryTrigger.body.evaluation.attempts).toBe(2);

    const completedResult = await waitForEvalStatus(teacherAgent, projectId, ['COMPLETED']);
    expect(completedResult.evaluations).toHaveLength(2); // Preserved failed + completed history
    expect(completedResult.latestEvaluation.totalAwardedMarks).toBe(41);
    expect(completedResult.latestEvaluation.normalizedMarks).toBe(82);

    // Owning student can read their own AI report
    const ownerRead = await ownerAgent.get(`/api/projects/${projectId}/ai-evaluations`);
    expect(ownerRead.statusCode).toBe(200);
    expect(ownerRead.body.latestEvaluation.totalAwardedMarks).toBe(41);

    // Peer student CANNOT read another student's private AI report
    const peerRead = await peerAgent.get(`/api/projects/${projectId}/ai-evaluations`);
    expect(peerRead.statusCode).toBe(403);

    // Peer student room data does NOT leak other student's aiEvaluation summary
    const peerRoomData = await peerAgent.get(`/api/student/getRoomData/${roomId}`);
    expect(peerRoomData.statusCode).toBe(200);
    expect(peerRoomData.body.projects[0].aiEvaluation).toBeUndefined();

    // Owner student room data keeps their own aiEvaluation summary
    const ownerRoomData = await ownerAgent.get(`/api/student/getRoomData/${roomId}`);
    expect(ownerRoomData.statusCode).toBe(200);
    expect(ownerRoomData.body.projects[0].aiEvaluation.status).toBe('COMPLETED');
  }, 20000);
});
