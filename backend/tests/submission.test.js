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
const { validateGitHubRepoUrl } = require('../services/githubValidationService');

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

describe('githubValidationService', () => {
  it('normalizes valid public GitHub repository URLs and rejects invalid ones', () => {
    expect(validateGitHubRepoUrl('https://github.com/octocat/Hello-World.git/')).toEqual({
      valid: true,
      owner: 'octocat',
      repo: 'Hello-World',
      canonicalUrl: 'https://github.com/octocat/Hello-World'
    });

    expect(validateGitHubRepoUrl('http://github.com/octocat/repo').valid).toBe(false);
    expect(validateGitHubRepoUrl('https://gitlab.com/octocat/repo').valid).toBe(false);
    expect(validateGitHubRepoUrl('https://github.com/octocat').valid).toBe(false);
    expect(validateGitHubRepoUrl('https://github.com/settings/profile').valid).toBe(false);
    expect(validateGitHubRepoUrl('https://github.com/octocat/repo?tab=readme').valid).toBe(false);
  });
});

describe('Student project submission and versioning', () => {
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
      submissionVersionModel.deleteMany({})
    ]);
  });

  it('requires PDF + GitHub URL in AI rooms, supports versioning, preserves v1, and enforces RBAC', async () => {
    const teacherAgent = await registerAndLogin({
      name: 'Prof Hopper',
      email: 'teacher-sub@test.com',
      password: 'password123',
      role: 'admin'
    });

    const studentAgent = await registerAndLogin({
      name: 'Student Owner',
      email: 'student-sub1@test.com',
      password: 'password123',
      role: 'student',
      usn: '1MS23CS021'
    });

    const outsiderAgent = await registerAndLogin({
      name: 'Outsider Student',
      email: 'student-sub2@test.com',
      password: 'password123',
      role: 'student',
      usn: '1MS23CS022'
    });

    const rubricPdf = buildPdfBuffer([
      '1. Architecture (50 marks): Modular design',
      'Total Maximum Marks: 50'
    ]);

    const uploadRubric = await teacherAgent
      .post('/api/admin/rubrics/upload')
      .attach('criteriaPdf', rubricPdf, 'rubric.pdf');
    expect(uploadRubric.statusCode).toBe(201);

    const createRoom = await teacherAgent.post('/api/admin/createRoom').send({
      roomName: 'Software Eng',
      semester: 'VI',
      section: 'A',
      maxMarks: 50,
      aiEvaluationEnabled: true,
      rubricId: uploadRubric.body.rubric._id,
      totalMaxMarks: 50,
      criteria: [{ name: 'Architecture', description: 'Modular', maxMarks: 50 }]
    });
    expect(createRoom.statusCode).toBe(201);
    const roomId = createRoom.body.room._id;

    const openRoom = await teacherAgent.post(`/api/admin/openRoom/${roomId}`);
    expect(openRoom.statusCode).toBe(200);
    const roomCode = openRoom.body.code;

    const joinRes = await studentAgent.post(`/api/student/room/${roomCode}/join`);
    expect(joinRes.statusCode).toBe(200);

    // Missing PDF rejected
    const missingPdfRes = await studentAgent
      .post(`/api/projects/add/${roomId}`)
      .field('title', 'Smart Reviewer')
      .field('description', 'Project description')
      .field('type', 'individual')
      .field('githubUrl', 'https://github.com/octocat/Hello-World');
    expect(missingPdfRes.statusCode).toBe(400);

    const docPdfV1 = buildPdfBuffer([
      'Smart Reviewer Documentation Version 1',
      'Problem statement and system architecture details included here.'
    ]);

    // Invalid GitHub URL rejected
    const badGithubRes = await studentAgent
      .post(`/api/projects/add/${roomId}`)
      .field('title', 'Smart Reviewer')
      .field('description', 'Project description')
      .field('type', 'individual')
      .field('githubUrl', 'https://example.com/not-github/repo')
      .attach('documentationPdf', docPdfV1, 'docs-v1.pdf');
    expect(badGithubRes.statusCode).toBe(400);

    // Valid v1 submission
    const addRes = await studentAgent
      .post(`/api/projects/add/${roomId}`)
      .field('title', 'Smart Reviewer')
      .field('description', 'Initial submission')
      .field('type', 'individual')
      .field('githubUrl', 'https://github.com/octocat/Hello-World.git')
      .attach('documentationPdf', docPdfV1, 'docs-v1.pdf');
    expect(addRes.statusCode).toBe(201);
    expect(addRes.body.project.currentSubmissionVersion).toBe(1);
    expect(addRes.body.project.githubUrl).toBe('https://github.com/octocat/Hello-World');

    const projectId = addRes.body.project._id;

    // Outsider cannot update or download PDF
    const outsiderUpdate = await outsiderAgent
      .put(`/api/projects/${projectId}/submission`)
      .field('githubUrl', 'https://github.com/octocat/Spoon-Knife');
    expect(outsiderUpdate.statusCode).toBe(403);

    const outsiderPdf = await outsiderAgent.get(`/api/projects/${projectId}/submissions/1/pdf`);
    expect(outsiderPdf.statusCode).toBe(403);

    // Update creates v2 while preserving v1
    const docPdfV2 = buildPdfBuffer([
      'Smart Reviewer Documentation Version 2',
      'Expanded implementation, test coverage, and deployment architecture.'
    ]);
    const updateRes = await studentAgent
      .put(`/api/projects/${projectId}/submission`)
      .field('title', 'Smart Reviewer v2')
      .field('githubUrl', 'https://github.com/octocat/Spoon-Knife')
      .attach('documentationPdf', docPdfV2, 'docs-v2.pdf');
    expect(updateRes.statusCode).toBe(200);
    expect(updateRes.body.project.currentSubmissionVersion).toBe(2);

    const versionsRes = await studentAgent.get(`/api/projects/${projectId}/submissions`);
    expect(versionsRes.statusCode).toBe(200);
    expect(versionsRes.body.submissions).toHaveLength(2);
    expect(versionsRes.body.submissions.map((s) => s.version)).toEqual([2, 1]);

    // Teacher and owner can download both v1 and v2 PDFs
    const teacherPdfV1 = await teacherAgent.get(`/api/projects/${projectId}/submissions/1/pdf`);
    expect(teacherPdfV1.statusCode).toBe(200);
    expect(teacherPdfV1.headers['content-type']).toContain('application/pdf');

    const ownerPdfV2 = await studentAgent.get(`/api/projects/${projectId}/submissions/2/pdf`);
    expect(ownerPdfV2.statusCode).toBe(200);

    // Close room -> student cannot edit submission anymore, but can still view their project info & PDF
    const closeRes = await teacherAgent.post(`/api/admin/closeRoom/${roomId}`);
    expect(closeRes.statusCode).toBe(200);

    const closedUpdate = await studentAgent
      .put(`/api/projects/${projectId}/submission`)
      .field('githubUrl', 'https://github.com/octocat/Hello-World');
    expect(closedUpdate.statusCode).toBe(400);

    const closedInfo = await studentAgent.get(`/api/projects/${projectId}/getInfo`);
    expect(closedInfo.statusCode).toBe(200);
    expect(closedInfo.body.submissionVersions).toHaveLength(2);
  }, 20000);
});
