import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';

process.env.NODE_ENV = 'test';
process.env.JWT_KEY = 'test-secret';
process.env.FRONTEND_URL = 'http://localhost:5173';
process.env.JWT_EXPIRES_IN = '15m';
process.env.REFRESH_TOKEN_EXPIRES_IN = '7d';

const request = require('supertest');
const mongoose = require('mongoose');
const ExcelJS = require('exceljs');
const { MongoMemoryServer } = require('mongodb-memory-server');

const app = require('../server');
const userModel = require('../models/User');
const roomModel = require('../models/Room');
const projectModel = require('../models/Projects');

let mongoServer;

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

const binaryParser = (res, callback) => {
  const chunks = [];
  res.on('data', (chunk) => chunks.push(chunk));
  res.on('end', () => callback(null, Buffer.concat(chunks)));
};

describe('Enhanced Excel export (Final Results + Guide Allotment)', () => {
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
      projectModel.deleteMany({})
    ]);
  });

  it('exports Final Results and Guide Allotment sheets, formats Pending safely, and enforces teacher-only authorization', async () => {
    const { agent: teacherAgent, user: teacherUser } = await registerAndLogin({
      name: 'Prof Lovelace',
      email: 'teacher-xlsx@test.com',
      password: 'password123',
      role: 'admin'
    });
    const { agent: otherTeacherAgent } = await registerAndLogin({
      name: 'Prof Other',
      email: 'teacher2-xlsx@test.com',
      password: 'password123',
      role: 'admin'
    });
    const { agent: student1Agent, user: student1 } = await registerAndLogin({
      name: 'Alice Lead',
      email: 's1-xlsx@test.com',
      password: 'password123',
      role: 'student',
      usn: '1MS23CS201'
    });
    const { user: student2 } = await registerAndLogin({
      name: 'Bob Member',
      email: 's2-xlsx@test.com',
      password: 'password123',
      role: 'student',
      usn: '1MS23CS202'
    });
    const { user: student3 } = await registerAndLogin({
      name: 'Charlie Solo',
      email: 's3-xlsx@test.com',
      password: 'password123',
      role: 'student',
      usn: '1MS23CS203'
    });

    const createRoom = await teacherAgent.post('/api/admin/createRoom').send({
      roomName: 'Capstone Export',
      semester: 'VI',
      section: 'A',
      maxMarks: 100
    });
    const roomId = createRoom.body.room._id;

    // Project 1: Group project with complete published marks (82, 90, 85 -> 85.67)
    const p1 = await projectModel.create({
      title: 'Smart Review Hub',
      description: 'Complete project',
      type: 'group',
      roomId,
      student: student1._id,
      members: [{ id: String(student2._id), name: student2.name, usn: student2.usn }],
      avgMarks: 85,
      finalEvaluation: {
        status: 'PUBLISHED',
        aiMarks: 82,
        teacherMarks: 90,
        peerAvgMarks: 85,
        finalMarks: (82 + 90 + 85) / 3
      }
    });

    // Project 2: Individual project with missing teacher & peer evaluations -> must export "Pending", NOT 0
    const p2 = await projectModel.create({
      title: 'Pending Analytics',
      description: 'Partial project',
      type: 'individual',
      roomId,
      student: student3._id,
      avgMarks: 0,
      aiEvaluation: {
        status: 'COMPLETED',
        normalizedMarks: 76
      },
      finalEvaluation: {
        status: 'PENDING',
        aiMarks: 76,
        teacherMarks: null,
        peerAvgMarks: null,
        finalMarks: null
      }
    });

    await roomModel.updateOne({ _id: roomId }, { $set: { projects: [p1._id, p2._id] } });

    // Unauthorized access blocked
    expect((await student1Agent.get(`/api/admin/export/${roomId}`)).statusCode).toBe(403);
    expect((await otherTeacherAgent.get(`/api/admin/export/${roomId}`)).statusCode).toBe(403);

    // Teacher downloads workbook
    const exportRes = await teacherAgent
      .get(`/api/admin/export/${roomId}`)
      .buffer(true)
      .parse(binaryParser);

    expect(exportRes.statusCode).toBe(200);
    expect(exportRes.headers['content-type']).toContain(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(exportRes.body);

    const finalSheet = workbook.getWorksheet('Final Results');
    const guideSheet = workbook.getWorksheet('Guide Allotment');

    expect(finalSheet).toBeDefined();
    expect(guideSheet).toBeDefined();

    const headerValues = finalSheet.getRow(2).values.slice(1);
    expect(headerValues).toEqual([
      'Student Name',
      'Student ID',
      'Project Title',
      'AI Marks',
      'Teacher Marks',
      'Average Peer Marks',
      'Final Marks',
      'Evaluation Status'
    ]);

    // Row 3: Alice Lead (group project row 1)
    expect(finalSheet.getCell('A3').value).toBe('Alice Lead');
    expect(finalSheet.getCell('B3').value).toBe('1MS23CS201');
    expect(finalSheet.getCell('C3').value).toBe('Smart Review Hub');
    expect(finalSheet.getCell('D3').value).toBe(82);
    expect(finalSheet.getCell('E3').value).toBe(90);
    expect(finalSheet.getCell('F3').value).toBe(85);
    expect(finalSheet.getCell('G3').value).toBe(85.67);
    expect(finalSheet.getCell('H3').value).toBe('PUBLISHED');

    // Row 4: Bob Member (group project row 2)
    expect(finalSheet.getCell('A4').value).toBe('Bob Member');
    expect(finalSheet.getCell('B4').value).toBe('1MS23CS202');

    // Row 5: Charlie Solo (incomplete -> Pending, never 0)
    expect(finalSheet.getCell('A5').value).toBe('Charlie Solo');
    expect(finalSheet.getCell('B5').value).toBe('1MS23CS203');
    expect(finalSheet.getCell('C5').value).toBe('Pending Analytics');
    expect(finalSheet.getCell('D5').value).toBe(76);
    expect(finalSheet.getCell('E5').value).toBe('Pending');
    expect(finalSheet.getCell('F5').value).toBe('Pending');
    expect(finalSheet.getCell('G5').value).toBe('Pending');
    expect(finalSheet.getCell('H5').value).toBe('PENDING');

    expect(teacherUser.role).toBe('admin');
  }, 20000);
});
