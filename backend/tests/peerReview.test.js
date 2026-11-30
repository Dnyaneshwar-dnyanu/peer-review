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
const reviewModel = require('../models/Reviews');
const { recalculatePeerAverage } = require('../services/peerReviewService');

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
  return { agent, user: regRes.body.user };
};

describe('Rubric-based student peer review & arithmetic peer average', () => {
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
      reviewModel.deleteMany({})
    ]);
  });

  it('supports criterion-wise student peer reviews, excludes invalid/deleted/teacher reviews, and does not count missing reviews as 0', async () => {
    const { agent: teacherAgent, user: teacherUser } = await registerAndLogin({
      name: 'Prof Dijkstra',
      email: 'teacher-peer@test.com',
      password: 'password123',
      role: 'admin'
    });
    const { agent: ownerAgent } = await registerAndLogin({
      name: 'Owner Student',
      email: 'owner-peer@test.com',
      password: 'password123',
      role: 'student',
      usn: '1MS23CS091'
    });
    const { agent: teammateAgent, user: teammateUser } = await registerAndLogin({
      name: 'Teammate Student',
      email: 'mate-peer@test.com',
      password: 'password123',
      role: 'student',
      usn: '1MS23CS092'
    });
    const { agent: peer1Agent } = await registerAndLogin({
      name: 'Peer One',
      email: 'peer1@test.com',
      password: 'password123',
      role: 'student',
      usn: '1MS23CS093'
    });
    const { agent: peer2Agent } = await registerAndLogin({
      name: 'Peer Two',
      email: 'peer2@test.com',
      password: 'password123',
      role: 'student',
      usn: '1MS23CS094'
    });

    const rubricPdf = buildPdfBuffer([
      '1. Design (20 marks): Architecture',
      '2. Implementation (30 marks): Code quality',
      'Total Maximum Marks: 50'
    ]);
    const upRubric = await teacherAgent
      .post('/api/admin/rubrics/upload')
      .attach('criteriaPdf', rubricPdf, 'rubric.pdf');

    const createRoom = await teacherAgent.post('/api/admin/createRoom').send({
      roomName: 'Distributed Systems',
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
    await teammateAgent.post(`/api/student/room/${roomCode}/join`);
    await peer1Agent.post(`/api/student/room/${roomCode}/join`);
    await peer2Agent.post(`/api/student/room/${roomCode}/join`);

    const docPdf = buildPdfBuffer(['Distributed KV Store Documentation', 'Raft consensus notes.']);
    const addProject = await ownerAgent
      .post(`/api/projects/add/${roomId}`)
      .field('title', 'Raft KV Store')
      .field('description', 'Consensus implementation')
      .field('type', 'group')
      .field('members', JSON.stringify([{ id: teammateUser._id, name: teammateUser.name, usn: teammateUser.usn }]))
      .field('githubUrl', 'https://github.com/octocat/Hello-World')
      .attach('documentationPdf', docPdf, 'docs.pdf');
    expect(addProject.statusCode).toBe(201);
    const projectId = addProject.body.project._id;

    // Missing reviews -> peerAvgNormalizedMarks stays null (never 0)
    const emptySummary = await recalculatePeerAverage(projectId);
    expect(emptySummary.validReviewCount).toBe(0);
    expect(emptySummary.peerAvgNormalizedMarks).toBeNull();

    // Teacher blocked from student peer review endpoint
    const teacherAttempt = await teacherAgent
      .post(`/api/projects/addReview/${projectId}`)
      .send({
        criteriaMarks: [
          { criterionName: 'Design', awardedMarks: 15 },
          { criterionName: 'Implementation', awardedMarks: 25 }
        ]
      });
    expect(teacherAttempt.statusCode).toBe(403);

    // Owner and teammate blocked from self-review
    expect(
      (await ownerAgent.post(`/api/projects/addReview/${projectId}`).send({
        criteriaMarks: [
          { criterionName: 'Design', awardedMarks: 20 },
          { criterionName: 'Implementation', awardedMarks: 30 }
        ]
      })).statusCode
    ).toBe(400);

    expect(
      (await teammateAgent.post(`/api/projects/addReview/${projectId}`).send({
        criteriaMarks: [
          { criterionName: 'Design', awardedMarks: 20 },
          { criterionName: 'Implementation', awardedMarks: 30 }
        ]
      })).statusCode
    ).toBe(400);

    // Exceeding criterion maxMarks rejected
    expect(
      (await peer1Agent.post(`/api/projects/addReview/${projectId}`).send({
        criteriaMarks: [
          { criterionName: 'Design', awardedMarks: 25 },
          { criterionName: 'Implementation', awardedMarks: 20 }
        ]
      })).statusCode
    ).toBe(400);

    // Peer 1 gives 16 + 24 = 40/50 (80/100)
    const peer1Res = await peer1Agent.post(`/api/projects/addReview/${projectId}`).send({
      criteriaMarks: [
        { criterionName: 'Design', awardedMarks: 16, comment: 'Clear architecture' },
        { criterionName: 'Implementation', awardedMarks: 24, comment: 'Good code' }
      ],
      comment: 'Solid work overall'
    });
    expect(peer1Res.statusCode).toBe(200);

    // Duplicate review rejected
    const dupRes = await peer1Agent.post(`/api/projects/addReview/${projectId}`).send({
      criteriaMarks: [
        { criterionName: 'Design', awardedMarks: 18 },
        { criterionName: 'Implementation', awardedMarks: 25 }
      ]
    });
    expect(dupRes.statusCode).toBe(400);

    // Peer 2 gives 18 + 27 = 45/50 (90/100)
    const peer2Res = await peer2Agent.post(`/api/projects/addReview/${projectId}`).send({
      criteriaMarks: [
        { criterionName: 'Design', awardedMarks: 18 },
        { criterionName: 'Implementation', awardedMarks: 27 }
      ],
      comment: 'Great Raft implementation'
    });
    expect(peer2Res.statusCode).toBe(200);
    expect(peer2Res.body.peerEvaluationSummary.validReviewCount).toBe(2);
    expect(peer2Res.body.peerEvaluationSummary.peerAvgRawMarks).toBe(42.5);
    expect(peer2Res.body.peerEvaluationSummary.peerAvgNormalizedMarks).toBe(85);

    // Insert a legacy/disallowed admin review directly into DB and confirm recalculate excludes it
    await reviewModel.create({
      projectID: projectId,
      reviewerID: teacherUser._id,
      reviewerRole: 'admin',
      marks: 10,
      totalMaxMarks: 50,
      normalizedMarks: 20,
      status: 'VALID'
    });
    const afterAdminRow = await recalculatePeerAverage(projectId);
    expect(afterAdminRow.validReviewCount).toBe(2);
    expect(afterAdminRow.peerAvgNormalizedMarks).toBe(85);

    // Teacher marks peer1's review as INVALID -> average recalculates to peer2 only (90/100)
    const commentsRes = await teacherAgent.get(`/api/projects/getComments/${projectId}`);
    expect(commentsRes.body.reviews).toHaveLength(2);
    const peer1Review = commentsRes.body.reviews.find((r) => r.marks === 40);

    const invalidateRes = await teacherAgent
      .put(`/api/admin/projects/${projectId}/reviews/${peer1Review._id}/status`)
      .send({ status: 'INVALID' });
    expect(invalidateRes.statusCode).toBe(200);
    expect(invalidateRes.body.peerEvaluationSummary.validReviewCount).toBe(1);
    expect(invalidateRes.body.peerEvaluationSummary.peerAvgNormalizedMarks).toBe(90);
  }, 20000);
});
