const express = require('express');
const { validateUser } = require('../middleware/validateUser');
const { isAdmin } = require('../middleware/isAdmin');
const { createPdfUploadMiddleware } = require('../middleware/uploadPdf');
const { createClassroom, getClassroomData, openClassroom, closeClassroom, deleteClassroom, exportEvalutionToExcel } = require('../controllers/classroomController');
const {
    uploadCriteriaPdf,
    confirmRoomRubric,
    getRoomRubricForTeacher,
    downloadRubricPdf
} = require('../controllers/rubricController');
const { triggerAIEvaluation } = require('../controllers/aiEvaluationController');
const { getTeacherEvaluation, saveTeacherEvaluation } = require('../controllers/teacherEvaluationController');
const { updatePeerReviewStatus } = require('../controllers/projectController');
const { publishFinalMarks } = require('../controllers/finalEvaluationController');

const router = express.Router();
const uploadRubricPdf = createPdfUploadMiddleware('criteriaPdf');

router.post('/createRoom', validateUser, isAdmin, createClassroom);
router.post('/rubrics/upload', validateUser, isAdmin, uploadRubricPdf, uploadCriteriaPdf);
router.get('/rubrics/:rubricId/pdf', validateUser, isAdmin, downloadRubricPdf);
router.post('/rooms/:roomId/rubric/upload', validateUser, isAdmin, uploadRubricPdf, uploadCriteriaPdf);
router.put('/rooms/:roomId/rubric/:rubricId/confirm', validateUser, isAdmin, confirmRoomRubric);
router.get('/rooms/:roomId/rubric', validateUser, isAdmin, getRoomRubricForTeacher);
router.get('/rooms/:roomId/rubric/:rubricId/pdf', validateUser, isAdmin, downloadRubricPdf);
router.get('/getRoomData/:roomId', validateUser, getClassroomData);
router.get('/export/:roomID', validateUser, isAdmin, exportEvalutionToExcel);
router.post('/projects/:projectID/ai-evaluate', validateUser, isAdmin, triggerAIEvaluation);
router.get('/projects/:projectID/teacher-evaluation', validateUser, isAdmin, getTeacherEvaluation);
router.put('/projects/:projectID/teacher-evaluation', validateUser, isAdmin, saveTeacherEvaluation);
router.put('/projects/:projectID/reviews/:reviewID/status', validateUser, isAdmin, updatePeerReviewStatus);
router.post('/projects/:projectID/publish-final-marks', validateUser, isAdmin, publishFinalMarks);
router.post('/openRoom/:roomID', validateUser, isAdmin, openClassroom);
router.post('/closeRoom/:roomID', validateUser, isAdmin, closeClassroom);
router.delete('/:roomID/delete', validateUser, isAdmin, deleteClassroom);

module.exports = router;