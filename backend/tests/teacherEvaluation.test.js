import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';

process.env.NODE_ENV = 'test';
process.env.JWT_KEY = 'test-secret';
process.env.FRONTEND_URL = 'http://localhost:5173';
process.env.JWT_EXPIRES_IN = '15m';
process.env.REFRESH_TOKEN_EXPIRES_IN = '7d';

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

describe('Independent criterion-wise teacher evaluation', () => {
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
    await Promise.all([
      userModel.deleteMany({}),
      roomModel.deleteMany({}),
      rubricModel.deleteMany({}),
      projectModel.deleteMany({}),
      submissionVersionModel.deleteMany({}),
      aiEvaluationModel.deleteMany({}),
      teacherEvaluationModel.deleteMany({})
    ]);
  });

  it('validates criterion bounds, stores teacher marks independently from AI marks, and enforces teacher RBAC', async () => {
    const teacherAgent = await registerAndLogin({
      name: 'Prof Curie',
      email: 'teacher-te@test.com',
      password: 'password123',
      role: 'admin'
    });
    const otherTeacherAgent = await registerAndLogin({
      name: 'Prof Bohr',
      email: 'teacher2-te@test.com',
      password: 'password123',
      role: 'admin'
    });
    const studentAgent = await registerAndLogin({
      name: 'Student One',
      email: 'student-te@test.com',
      password: 'password123',
      role: 'student',
      usn: '1MS23CS081'
    });

    const rubricPdf = buildPdfBuffer([
      '1. Problem Definition (20 marks): Scope and clarity',
      '2. Implementation (30 marks): Working features',
      'Total Maximum Marks: 50'
    ]);
    const upRubric = await teacherAgent
      .post('/api/admin/rubrics/upload')
      .attach('criteriaPdf', rubricPdf, 'rubric.pdf');

    const createRoom = await teacherAgent.post('/api/admin/createRoom').send({
      roomName: 'Compiler Lab',
      semester: 'VI',
      section: 'A',
      maxMarks: 50,
      aiEvaluationEnabled: true,
      rubricId: upRubric.body.rubric._id,
      totalMaxMarks: 50,
      criteria: [
        { name: 'Problem Definition', maxMarks: 20 },
        { name: 'Implementation', maxMarks: 30 }
      ]
    });
    const roomId = createRoom.body.room._id;
    const openRoom = await teacherAgent.post(`/api/admin/openRoom/${roomId}`);
    await studentAgent.post(`/api/student/room/${openRoom.body.code}/join`);

    const docPdf = buildPdfBuffer([
      'Compiler Project Documentation',
      'Lexical analysis, parser design, and AST generation details.'
    ]);
    const addProject = await studentAgent
      .post(`/api/projects/add/${roomId}`)
      .field('title', 'Mini Compiler')
      .field('description', 'C-like compiler')
      .field('type', 'individual')
      .field('githubUrl', 'https://github.com/octocat/Hello-World')
      .attach('documentationPdf', docPdf, 'docs.pdf');
    const projectId = addProject.body.project._id;

    // Seed an AI evaluation independently to verify teacher evaluation never overwrites or gets overwritten by AI
    const subDoc = await submissionVersionModel.findOne({ projectId });
    const aiEval = await aiEvaluationModel.create({
      projectId,
      roomId,
      submissionVersionId: subDoc._id,
      submissionVersion: 1,
      rubricId: upRubric.body.rubric._id,
      rubricVersion: 1,
      status: 'COMPLETED',
      triggeredBy: createRoom.body.room.createdBy,
      modelName: 'gemini-2.5-flash',
      totalAwardedMarks: 40,
      totalMaxMarks: 50,
      normalizedMarks: 80,
      report: {
        criteriaEvaluations: [
          {
            criterionName: 'Problem Definition',
            maxMarks: 20,
            awardedMarks: 16,
            reason: 'Clear',
            evidence: 'PDF',
            confidence: 'HIGH'
          },
          {
            criterionName: 'Implementation',
            maxMarks: 30,
            awardedMarks: 24,
            reason: 'Good',
            evidence: 'Repo',
            confidence: 'HIGH'
          }
        ]
      }
    });

    // Student & non-owner teacher rejected
    expect((await studentAgent.get(`/api/admin/projects/${projectId}/teacher-evaluation`)).statusCode).toBe(403);
    expect((await otherTeacherAgent.put(`/api/admin/projects/${projectId}/teacher-evaluation`).send({})).statusCode).toBe(403);

    // Exceeding criterion max marks rejected
    const overMax = await teacherAgent
      .put(`/api/admin/projects/${projectId}/teacher-evaluation`)
      .send({
        criteriaMarks: [
          { criterionName: 'Problem Definition', awardedMarks: 25 },
          { criterionName: 'Implementation', awardedMarks: 20 }
        ],
        overallFeedback: 'Over max test'
      });
    expect(overMax.statusCode).toBe(400);

    // Valid independent teacher evaluation
    const saveRes = await teacherAgent
      .put(`/api/admin/projects/${projectId}/teacher-evaluation`)
      .send({
        criteriaMarks: [
          { criterionName: 'Problem Definition', awardedMarks: 18, comment: 'Strong framing' },
          { criterionName: 'Implementation', awardedMarks: 27, comment: 'Clean parser' }
        ],
        overallFeedback: 'Well executed project.'
      });

    expect(saveRes.statusCode).toBe(200);
    expect(saveRes.body.teacherEvaluation.totalMarks).toBe(45);
    expect(saveRes.body.teacherEvaluation.normalizedMarks).toBe(90);

    // Verify AI evaluation remains untouched
    const aiReloaded = await aiEvaluationModel.findById(aiEval._id).lean();
    expect(aiReloaded.totalAwardedMarks).toBe(40);
    expect(aiReloaded.normalizedMarks).toBe(80);

    // Workspace fetch returns both independently
    const getRes = await teacherAgent.get(`/api/admin/projects/${projectId}/teacher-evaluation`);
    expect(getRes.statusCode).toBe(200);
    expect(getRes.body.teacherEvaluation.totalMarks).toBe(45);
    expect(getRes.body.latestAIEvaluation.totalAwardedMarks).toBe(40);
  }, 20000);
});
