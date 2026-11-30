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
const { PDFParse } = require('pdf-parse');

const app = require('../server');
const userModel = require('../models/User');
const roomModel = require('../models/Room');
const rubricModel = require('../models/Rubric');
const projectModel = require('../models/Projects');
const submissionVersionModel = require('../models/SubmissionVersion');
const aiEvaluationModel = require('../models/AIEvaluation');
const { generateAIEvaluationPdfBuffer, DISCLAIMER_TEXT } = require('../services/pdfReportService');
const { setRunnerOverrides, clearRunnerOverrides } = require('../services/aiEvaluationQueueService');

let mongoServer;

const buildSamplePdfBuffer = (lines) => {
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

const waitForEvalCompleted = async (agent, projectId, expectedCount = 1, maxWaitMs = 5000) => {
  const started = Date.now();
  while (Date.now() - started < maxWaitMs) {
    const res = await agent.get(`/api/projects/${projectId}/ai-evaluations`);
    const list = res.body?.evaluations || [];
    if (list.length >= expectedCount && list[0].status === 'COMPLETED') {
      return res.body;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('Timed out waiting for completed AI evaluation');
};

describe('pdfReportService unit', () => {
  it('generates a valid PDF containing all required report sections and disclaimer', async () => {
    const buffer = await generateAIEvaluationPdfBuffer({
      evaluation: {
        modelName: 'gemini-2.5-flash',
        submissionVersion: 2,
        rubricVersion: 1,
        totalAwardedMarks: 43,
        totalMaxMarks: 50,
        normalizedMarks: 86,
        completedAt: new Date('2026-11-30T12:00:00Z'),
        report: {
          problemStatementAnalysis: 'Clearly identifies grading delays.',
          proposedSolutionAnalysis: 'Uses Express, React, and Gemini Flash.',
          technicalImplementationAnalysis: 'Implements async queue and GridFS storage.',
          architectureAndDesignAnalysis: 'Clean layered service architecture.',
          technologiesUsed: ['Node.js', 'React', 'MongoDB'],
          criteriaEvaluations: [
            {
              criterionName: 'Problem Identification',
              maxMarks: 20,
              awardedMarks: 18,
              reason: 'Detailed problem scope.',
              evidence: 'Documentation Section 1',
              confidence: 'HIGH'
            },
            {
              criterionName: 'Implementation',
              maxMarks: 30,
              awardedMarks: 25,
              reason: 'Solid backend services.',
              evidence: 'backend/services/aiEvaluationService.js',
              confidence: 'HIGH'
            }
          ],
          strengths: ['Clean REST API'],
          weaknesses: ['Limited load testing'],
          suggestions: ['Add integration benchmarks'],
          overallAssessment: 'Strong engineering deliverable.'
        }
      },
      project: {
        title: 'AI Academic Grader',
        type: 'group',
        student: { name: 'Alice', usn: '1MS23CS001' },
        members: [{ name: 'Bob', usn: '1MS23CS002' }],
        githubUrl: 'https://github.com/octocat/Hello-World'
      },
      room: {
        roomName: 'Capstone Studio',
        semester: 'VI',
        section: 'A'
      }
    });

    expect(buffer.subarray(0, 5).toString('latin1')).toBe('%PDF-');

    const parser = new PDFParse({ data: new Uint8Array(buffer) });
    try {
      const parsed = await parser.getText();
      expect(parsed.text).toContain('PeerReview');
      expect(parsed.text).toContain('AI Academic Grader');
      expect(parsed.text).toContain('Alice (1MS23CS001)');
      expect(parsed.text).toContain('Capstone Studio');
      expect(parsed.text).toContain('Problem Identification');
      expect(parsed.text).toContain('Documentation Section 1');
      expect(parsed.text).toContain('43 / 50');
      expect(parsed.text).toContain(DISCLAIMER_TEXT);
    } finally {
      await parser.destroy();
    }
  });
});

describe('AI evaluation PDF download endpoint & RBAC', () => {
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

  it('allows teacher and owning student to download PDF, blocks peer student, and preserves repeated reports', async () => {
    const teacherAgent = await registerAndLogin({
      name: 'Prof Lovelace',
      email: 'teacher-pdf@test.com',
      password: 'password123',
      role: 'admin'
    });
    const ownerAgent = await registerAndLogin({
      name: 'Owner Student',
      email: 'student-pdf1@test.com',
      password: 'password123',
      role: 'student',
      usn: '1MS23CS071'
    });
    const peerAgent = await registerAndLogin({
      name: 'Peer Student',
      email: 'student-pdf2@test.com',
      password: 'password123',
      role: 'student',
      usn: '1MS23CS072'
    });

    const rubricPdf = buildSamplePdfBuffer([
      '1. Problem Identification (20 marks): Clear scope',
      '2. Implementation (30 marks): Clean code',
      'Total Maximum Marks: 50'
    ]);
    const upRubric = await teacherAgent
      .post('/api/admin/rubrics/upload')
      .attach('criteriaPdf', rubricPdf, 'rubric.pdf');

    const createRoom = await teacherAgent.post('/api/admin/createRoom').send({
      roomName: 'PDF Reports Lab',
      semester: 'VI',
      section: 'A',
      maxMarks: 50,
      aiEvaluationEnabled: true,
      rubricId: upRubric.body.rubric._id,
      totalMaxMarks: 50,
      criteria: [
        { name: 'Problem Identification', maxMarks: 20 },
        { name: 'Implementation', maxMarks: 30 }
      ]
    });
    const roomId = createRoom.body.room._id;
    const openRoom = await teacherAgent.post(`/api/admin/openRoom/${roomId}`);
    const roomCode = openRoom.body.code;

    await ownerAgent.post(`/api/student/room/${roomCode}/join`);
    await peerAgent.post(`/api/student/room/${roomCode}/join`);

    const docPdf = buildSamplePdfBuffer([
      'Project Documentation for PDF Export Test',
      'Detailed problem statement and technical design.'
    ]);
    const addProject = await ownerAgent
      .post(`/api/projects/add/${roomId}`)
      .field('title', 'Report Tester')
      .field('description', 'Tests PDF report generation')
      .field('type', 'individual')
      .field('githubUrl', 'https://github.com/octocat/Hello-World')
      .attach('documentationPdf', docPdf, 'docs.pdf');
    const projectId = addProject.body.project._id;

    let runScore = 15;
    setRunnerOverrides({
      fetchPublicRepositoryContext: async () => ({
        canonicalUrl: 'https://github.com/octocat/Hello-World',
        repoFullName: 'octocat/Hello-World',
        defaultBranch: 'main',
        description: 'Demo',
        primaryLanguage: 'JavaScript',
        stars: 2,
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
              problemStatementAnalysis: 'Problem analysis',
              proposedSolutionAnalysis: 'Solution analysis',
              technicalImplementationAnalysis: 'Implementation analysis',
              technologiesUsed: ['Node.js'],
              architectureAndDesignAnalysis: 'Architecture analysis',
              criteriaEvaluations: [
                {
                  criterionName: 'Problem Identification',
                  maxMarks: 20,
                  awardedMarks: runScore,
                  reason: 'Good clarity',
                  evidence: 'PDF page 1',
                  confidence: 'HIGH'
                },
                {
                  criterionName: 'Implementation',
                  maxMarks: 30,
                  awardedMarks: 25,
                  reason: 'Clean code',
                  evidence: 'server.js',
                  confidence: 'HIGH'
                }
              ],
              strengths: ['Modular'],
              weaknesses: ['Sparse docs'],
              suggestions: ['Add tests'],
              overallAssessment: 'Solid project'
            })
          })
        }
      })
    });

    await teacherAgent.post(`/api/admin/projects/${projectId}/ai-evaluate`);
    const firstEval = await waitForEvalCompleted(teacherAgent, projectId, 1);
    const evalId1 = firstEval.latestEvaluation._id;

    // Repeat evaluation with updated score and verify previous report PDF is preserved
    runScore = 19;
    await teacherAgent.post(`/api/admin/projects/${projectId}/ai-evaluate`);
    const secondEval = await waitForEvalCompleted(teacherAgent, projectId, 2);
    const evalId2 = secondEval.latestEvaluation._id;
    expect(evalId2).not.toBe(evalId1);

    const teacherPdf = await teacherAgent.get(`/api/projects/${projectId}/ai-evaluations/${evalId1}/pdf`);
    expect(teacherPdf.statusCode).toBe(200);
    expect(teacherPdf.headers['content-type']).toContain('application/pdf');
    expect(teacherPdf.headers['content-disposition']).toContain('attachment');

    const ownerPdf = await ownerAgent.get(`/api/projects/${projectId}/ai-evaluations/${evalId2}/pdf`);
    expect(ownerPdf.statusCode).toBe(200);
    expect(ownerPdf.headers['content-type']).toContain('application/pdf');

    const peerPdf = await peerAgent.get(`/api/projects/${projectId}/ai-evaluations/${evalId2}/pdf`);
    expect(peerPdf.statusCode).toBe(403);
  }, 20000);
});
