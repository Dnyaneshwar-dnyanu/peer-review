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
    rubricModel.deleteMany({})
  ]);
});

describe('Rubric upload, confirmation, versioning, and RBAC', () => {
  it('supports uploading criteria PDF, confirming rubric on room creation, versioning, and blocks student access to private PDFs', async () => {
    const teacherAgent = await registerAndLogin({
      name: 'Prof Lovelace',
      email: 'teacher-rubric@test.com',
      password: 'password123',
      role: 'admin'
    });

    const studentAgent = await registerAndLogin({
      name: 'Student One',
      email: 'student-rubric@test.com',
      password: 'password123',
      role: 'student',
      usn: '1MS23CS010'
    });

    const pdfBuf = buildPdfBuffer([
      'Evaluation Instructions: Evaluate documentation and codebase carefully.',
      '1. Problem Identification (20 marks): Clear problem definition',
      '2. Implementation (30 marks): Working backend and frontend',
      'Total Maximum Marks: 50'
    ]);

    // Student cannot upload rubric
    const studentUpload = await studentAgent
      .post('/api/admin/rubrics/upload')
      .attach('criteriaPdf', pdfBuf, 'criteria.pdf');
    expect(studentUpload.statusCode).toBe(403);

    // Invalid file rejected
    const invalidUpload = await teacherAgent
      .post('/api/admin/rubrics/upload')
      .attach('criteriaPdf', Buffer.from('not-a-pdf'), 'criteria.txt');
    expect(invalidUpload.statusCode).toBe(400);

    // Valid upload
    const uploadRes = await teacherAgent
      .post('/api/admin/rubrics/upload')
      .attach('criteriaPdf', pdfBuf, 'criteria.pdf');
    expect(uploadRes.statusCode).toBe(201);
    expect(uploadRes.body.rubric.criteria).toHaveLength(2);
    expect(uploadRes.body.rubric.totalMaxMarks).toBe(50);

    const draftRubricId = uploadRes.body.rubric._id;

    // AI-enabled classroom requires rubric
    const missingRubricRoom = await teacherAgent
      .post('/api/admin/createRoom')
      .send({
        roomName: 'AI Lab',
        semester: 'VI',
        section: 'A',
        maxMarks: 50,
        aiEvaluationEnabled: true
      });
    expect(missingRubricRoom.statusCode).toBe(400);

    // Sum mismatch rejected
    const mismatchRoom = await teacherAgent
      .post('/api/admin/createRoom')
      .send({
        roomName: 'AI Lab',
        semester: 'VI',
        section: 'A',
        maxMarks: 50,
        aiEvaluationEnabled: true,
        rubricId: draftRubricId,
        totalMaxMarks: 50,
        criteria: [{ name: 'Problem', description: 'Desc', maxMarks: 25 }]
      });
    expect(mismatchRoom.statusCode).toBe(400);

    // Confirm and create classroom
    const createRes = await teacherAgent
      .post('/api/admin/createRoom')
      .send({
        roomName: 'AI Capstone',
        semester: 'VI',
        section: 'A',
        maxMarks: 50,
        aiEvaluationEnabled: true,
        rubricId: draftRubricId,
        totalMaxMarks: 50,
        evaluationInstructions: 'Grade strictly',
        criteria: [
          { name: 'Problem Identification', description: 'Clear problem', maxMarks: 20 },
          { name: 'Implementation', description: 'Working app', maxMarks: 30 }
        ]
      });
    expect(createRes.statusCode).toBe(201);
    expect(createRes.body.room.rubricStatus).toBe('CONFIRMED');
    expect(createRes.body.room.activeRubricVersion).toBe(1);

    const roomId = createRes.body.room._id;

    // Teacher can download original PDF
    const pdfRes = await teacherAgent.get(`/api/admin/rooms/${roomId}/rubric/${draftRubricId}/pdf`);
    expect(pdfRes.statusCode).toBe(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');

    // Student cannot download private rubric PDF or read other classroom criteria
    const studentPdfRes = await studentAgent.get(`/api/admin/rooms/${roomId}/rubric/${draftRubricId}/pdf`);
    expect(studentPdfRes.statusCode).toBe(403);

    const nonMemberCriteria = await studentAgent.get(`/api/student/rooms/${roomId}/rubric`);
    expect(nonMemberCriteria.statusCode).toBe(403);

    // Confirmed rubric cannot be mutated silently
    const mutateRes = await teacherAgent
      .put(`/api/admin/rooms/${roomId}/rubric/${draftRubricId}/confirm`)
      .send({
        totalMaxMarks: 50,
        criteria: [{ name: 'Only One', maxMarks: 50 }]
      });
    expect(mutateRes.statusCode).toBe(409);

    // Uploading a new version preserves v1 and activates v2
    const v2Upload = await teacherAgent
      .post(`/api/admin/rooms/${roomId}/rubric/upload`)
      .attach('criteriaPdf', pdfBuf, 'criteria-v2.pdf');
    expect(v2Upload.statusCode).toBe(201);
    expect(v2Upload.body.rubric.version).toBe(2);

    const v2Confirm = await teacherAgent
      .put(`/api/admin/rooms/${roomId}/rubric/${v2Upload.body.rubric._id}/confirm`)
      .send({
        totalMaxMarks: 60,
        criteria: [
          { name: 'Problem', maxMarks: 20 },
          { name: 'Implementation', maxMarks: 40 }
        ]
      });
    expect(v2Confirm.statusCode).toBe(200);
    expect(v2Confirm.body.room.activeRubricVersion).toBe(2);

    const historyRes = await teacherAgent.get(`/api/admin/rooms/${roomId}/rubric`);
    expect(historyRes.statusCode).toBe(200);
    expect(historyRes.body.versions).toHaveLength(2);
    const v1 = historyRes.body.versions.find((v) => v.version === 1);
    expect(v1.status).toBe('ARCHIVED');
    expect(v1.totalMaxMarks).toBe(50);
  }, 20000);
});
