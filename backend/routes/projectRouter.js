const express = require('express');
const router = express.Router();
const { validateUser } = require('../middleware/validateUser');
const { createPdfUploadMiddleware } = require('../middleware/uploadPdf');
const {
    getProjectInfo,
    addProject,
    updateProjectSubmission,
    getProjectSubmissions,
    downloadSubmissionPdf,
    getProjectRubric,
    getProjects,
    addReviewToProject,
    getReviews,
    getReviewStatus,
    updateProject,
    deleteProject
} = require('../controllers/projectController');
const { getProjectAIEvaluations, downloadAIEvaluationPdf } = require('../controllers/aiEvaluationController');
const { getFinalEvaluation } = require('../controllers/finalEvaluationController');

const uploadDocumentationPdf = createPdfUploadMiddleware('documentationPdf');

router.get('/:projectID/getInfo', validateUser, getProjectInfo);
router.post('/add/:roomID', validateUser, uploadDocumentationPdf, addProject);
router.put('/:projectID/submission', validateUser, uploadDocumentationPdf, updateProjectSubmission);
router.get('/:projectID/submissions', validateUser, getProjectSubmissions);
router.get('/:projectID/submissions/:version/pdf', validateUser, downloadSubmissionPdf);
router.get('/:projectID/rubric', validateUser, getProjectRubric);
router.get('/:projectID/ai-evaluations', validateUser, getProjectAIEvaluations);
router.get('/:projectID/ai-evaluations/:evalId/pdf', validateUser, downloadAIEvaluationPdf);
router.get('/:projectID/final-evaluation', validateUser, getFinalEvaluation);
router.get('/getProjects/:roomID', validateUser, getProjects);
router.post('/addReview/:projectID', validateUser, addReviewToProject);
router.get('/getComments/:projectID', validateUser, getReviews);
router.get('/:projectId/review-status', validateUser, getReviewStatus);
router.put('/:projectID/update', validateUser, updateProject);
router.delete('/:projectID/delete', validateUser, deleteProject);

module.exports = router;