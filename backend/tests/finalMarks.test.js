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
const teacherEvaluationModel = require('../models/TeacherEvaluation');
const reviewModel = require('../models/Reviews');
const { computeFinalMarksEqualWeight, roundToTwoDecimals } = require('../services/finalMarksService');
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

const waitForEvalCompleted = async (agent, projectId, maxWaitMs = 5000) => {
  const started = Date.now();
  while (Date.now() - started < maxWaitMs) {
    const res = await agent.get(`/api/projects/${projectId}/ai-evaluations`);
    if (res.body?.latestEvaluation?.status === 'COMPLETED') {
      return res.body.latestEvaluation;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('Timed out waiting for AI evaluation');
};

describe('finalMarksService formula', () => {
  it('applies exact equal 1/3 formula, preserves full precision, and returns null if any source is missing', () => {
    const full = computeFinalMarksEqualWeight({
      aiMarks: 82,
      teacherMarks: 90,
      peerAvgMarks: 85
    });
    expect(full).toBeCloseTo(85.66666666666667, 10);
    expect(roundToTwoDecimals(full)).toBe(85.67);

    expect(computeFinalMarksEqualWeight({ aiMarks: 82, teacherMarks: 90, peerAvgMarks: null })).toBeNull();
    expect(computeFinalMarksEqualWeight({ aiMarks: null, teacherMarks: 90, peerAvgMarks: 85 })).toBeNull();
  });
});

describe('Final evaluation lifecycle, snapshots, and publication', () => {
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

  it('keeps final marks PENDING until all 3 sources finish, calculates (AI+Teacher+Peer)/3, publishes on approval, and recalculates on changes', async () => {
    const teacherAgent = await registerAndLogin({
      name: 'Prof Shannon',
      email: 'teacher-final@test.com',
      password: 'password123',
      role: 'admin'
    });
    const ownerAgent = await registerAndLogin({
      name: 'Owner Student',
      email: 'owner-final@test.com',
      password: 'password123',
      role: 'student',
      usn: '1MS23CS101'
    });
    const peer1Agent = await registerAndLogin({
      name: 'Peer One',
      email: 'peer1-final@test.com',
      password: 'password123',
      role: 'student',
      usn: '1MS23CS102'
    });
    const peer2Agent = await registerAndLogin({
      name: 'Peer Two',
      email: 'peer2-final@test.com',
      password: 'password123',
      role: 'student',
      usn: '1MS23CS103'
    });

    const rubricPdf = buildPdfBuffer([
      '1. Design (20 marks): Architecture',
      '2. Implementation (30 marks): Code',
      'Total Maximum Marks: 50'
    ]);
    const upRubric = await teacherAgent
      .post('/api/admin/rubrics/upload')
      .attach('criteriaPdf', rubricPdf, 'rubric.pdf');

    const createRoom = await teacherAgent.post('/api/admin/createRoom').send({
      roomName: 'Networks Lab',
      semester: 'VI',
      section: 'A',
      maxMarks: 50,
      aiEvaluationEnabled: true,
      rubricId: upRubric.body.rubric._id,
      totalMaxMarks: 50,
      criteria: [
        { name: 'Design', maxMarks: 20 },
        { name: 'Implementation', maxMarks: 30 }
      ]
    });
    const roomId = createRoom.body.room._id;
    const openRoom = await teacherAgent.post(`/api/admin/openRoom/${roomId}`);
    const roomCode = openRoom.body.code;

    await ownerAgent.post(`/api/student/room/${roomCode}/join`);
    await peer1Agent.post(`/api/student/room/${roomCode}/join`);
    await peer2Agent.post(`/api/student/room/${roomCode}/join`);

    const docPdf = buildPdfBuffer(['Packet Analyzer Documentation', 'Design and implementation details.']);
    const addProject = await ownerAgent
      .post(`/api/projects/add/${roomId}`)
      .field('title', 'Packet Analyzer')
      .field('description', 'TCP/IP inspector')
      .field('type', 'individual')
      .field('githubUrl', 'https://github.com/octocat/Hello-World')
      .attach('documentationPdf', docPdf, 'docs.pdf');
    const projectId = addProject.body.project._id;

    // 1. Trigger AI evaluation -> 41/50 = 82/100
    setRunnerOverrides({
      fetchPublicRepositoryContext: async () => ({
        canonicalUrl: 'https://github.com/octocat/Hello-World',
        repoFullName: 'octocat/Hello-World',
        defaultBranch: 'main',
        description: 'Demo',
        primaryLanguage: 'JavaScript',
        stars: 1,
        readmeText: '# Demo',
        folderStructure: ['server.js'],
        fileContents: [{ path: 'server.js', content: 'console.log(1);' }],
        analyzedFiles: ['server.js'],
        skippedCount: 0,
        truncated: false,
        fetchedAt: new Date()
      }),
      geminiClientFactory: () => ({
        models: {
          generateContent: async () => ({
            text: JSON.stringify({
              projectInfoSummary: 'Summary',
              problemStatementAnalysis: 'Problem',
              proposedSolutionAnalysis: 'Solution',
              technicalImplementationAnalysis: 'Tech',
              technologiesUsed: ['Node.js'],
              architectureAndDesignAnalysis: 'Arch',
              criteriaEvaluations: [
                { criterionName: 'Design', maxMarks: 20, awardedMarks: 17, reason: 'Clear', evidence: 'PDF', confidence: 'HIGH' },
                { criterionName: 'Implementation', maxMarks: 30, awardedMarks: 24, reason: 'Good', evidence: 'Repo', confidence: 'HIGH' }
              ],
              strengths: ['Clean'],
              weaknesses: ['More tests'],
              suggestions: ['Expand suite'],
              overallAssessment: 'Strong'
            })
          })
        }
      })
    });

    await teacherAgent.post(`/api/admin/projects/${projectId}/ai-evaluate`);
    await waitForEvalCompleted(teacherAgent, projectId);

    // 2. Teacher evaluation -> 45/50 = 90/100
    const teacherSave = await teacherAgent
      .put(`/api/admin/projects/${projectId}/teacher-evaluation`)
      .send({
        criteriaMarks: [
          { criterionName: 'Design', awardedMarks: 18 },
          { criterionName: 'Implementation', awardedMarks: 27 }
        ],
        overallFeedback: 'Strong design.'
      });
    expect(teacherSave.statusCode).toBe(200);
    // Still missing peer review -> status must remain PENDING
    expect(teacherSave.body.finalEvaluation.status).toBe('PENDING');
    expect(teacherSave.body.finalEvaluation.finalMarks).toBeNull();

    // Cannot publish while peer review is missing
    const prematurePublish = await teacherAgent.post(`/api/admin/projects/${projectId}/publish-final-marks`);
    expect(prematurePublish.statusCode).toBe(400);
    expect(prematurePublish.body.missingSources).toContain('Student peer review');

    // 3. Peer reviews: Peer 1 (40/50 = 80), Peer 2 (45/50 = 90) -> avg = 85/100
    await peer1Agent.post(`/api/projects/addReview/${projectId}`).send({
      criteriaMarks: [
        { criterionName: 'Design', awardedMarks: 16 },
        { criterionName: 'Implementation', awardedMarks: 24 }
      ]
    });
    await peer2Agent.post(`/api/projects/addReview/${projectId}`).send({
      criteriaMarks: [
        { criterionName: 'Design', awardedMarks: 18 },
        { criterionName: 'Implementation', awardedMarks: 27 }
      ]
    });

    // Teacher sees READY_FOR_APPROVAL with (82 + 90 + 85) / 3 = 85.67
    const teacherFinal = await teacherAgent.get(`/api/projects/${projectId}/final-evaluation`);
    expect(teacherFinal.statusCode).toBe(200);
    expect(teacherFinal.body.finalEvaluation.status).toBe('READY_FOR_APPROVAL');
    expect(teacherFinal.body.display.finalMarks).toBe(85.67);

    // Student CANNOT see unpublished final or teacher marks yet
    const studentPrePublish = await ownerAgent.get(`/api/projects/${projectId}/final-evaluation`);
    expect(studentPrePublish.statusCode).toBe(200);
    expect(studentPrePublish.body.finalEvaluation.status).toBe('PENDING');
    expect(studentPrePublish.body.finalEvaluation.finalMarks).toBeNull();

    // Student cannot publish final marks
    expect((await ownerAgent.post(`/api/admin/projects/${projectId}/publish-final-marks`)).statusCode).toBe(403);

    // Non-owner peer student cannot read final evaluation
    expect((await peer1Agent.get(`/api/projects/${projectId}/final-evaluation`)).statusCode).toBe(403);

    // Teacher publishes final marks
    const pubRes = await teacherAgent.post(`/api/admin/projects/${projectId}/publish-final-marks`);
    expect(pubRes.statusCode).toBe(200);
    expect(pubRes.body.finalEvaluation.status).toBe('PUBLISHED');
    expect(pubRes.body.display.finalMarks).toBe(85.67);
    expect(pubRes.body.finalEvaluation.history.length).toBeGreaterThanOrEqual(4);

    // Owning student can now see published final marks
    const studentPublished = await ownerAgent.get(`/api/projects/${projectId}/final-evaluation`);
    expect(studentPublished.statusCode).toBe(200);
    expect(studentPublished.body.finalEvaluation.status).toBe('PUBLISHED');
    expect(studentPublished.body.finalEvaluation.displayFinalMarks).toBe(85.67);

    // Updating teacher evaluation recalculates and resets to READY_FOR_APPROVAL until re-published
    const updatedTeacher = await teacherAgent
      .put(`/api/admin/projects/${projectId}/teacher-evaluation`)
      .send({
        criteriaMarks: [
          { criterionName: 'Design', awardedMarks: 19 },
          { criterionName: 'Implementation', awardedMarks: 29 }
        ],
        overallFeedback: 'Updated after demo'
      });
    expect(updatedTeacher.body.finalEvaluation.status).toBe('READY_FOR_APPROVAL');
    // (82 + 96 + 85) / 3 = 87.6666...
    expect(roundToTwoDecimals(updatedTeacher.body.finalEvaluation.finalMarks)).toBe(87.67);
  }, 25000);
});
