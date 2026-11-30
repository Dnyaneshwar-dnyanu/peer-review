const mongoose = require('mongoose');
const projectModel = require('../models/Projects');
const roomModel = require('../models/Room');
const rubricModel = require('../models/Rubric');
const submissionVersionModel = require('../models/SubmissionVersion');
const aiEvaluationModel = require('../models/AIEvaluation');
const logger = require('../utils/logger');

const { isUserIdMatch, isProjectMember } = require('../utils/accessHelpers');
const { getConfiguredGeminiModel } = require('../services/geminiService');
const { enqueueAIEvaluation } = require('../services/aiEvaluationQueueService');
const { ensureAndStoreAIEvaluationPdf } = require('../services/pdfReportService');
const { openDownloadStream } = require('../services/storageService');

const resolveRoomForProject = (project) => {
    if (project?.roomId) {
        return roomModel.findById(project.roomId);
    }
    return roomModel.findOne({ projects: project._id });
};

/**
 * Trigger an asynchronous AI evaluation for the project's current submission version.
 */
module.exports.triggerAIEvaluation = async (req, res) => {
    try {
        const { projectID } = req.params;
        if (!mongoose.Types.ObjectId.isValid(projectID)) {
            return res.status(400).json({ success: false, message: 'Invalid project ID' });
        }

        const project = await projectModel.findById(projectID);
        if (!project) {
            return res.status(404).json({ success: false, message: 'Project not found' });
        }

        const room = await resolveRoomForProject(project);
        if (!room) {
            return res.status(404).json({ success: false, message: 'Associated classroom not found' });
        }

        if (!isUserIdMatch(room.createdBy, req.user._id)) {
            return res.status(403).json({ success: false, message: 'Unauthorized: You do not own this classroom' });
        }

        if (!room.activeRubricId || room.rubricStatus !== 'CONFIRMED') {
            return res.status(400).json({
                success: false,
                message: 'A confirmed evaluation rubric is required before starting AI evaluation.'
            });
        }

        const rubric = await rubricModel.findById(room.activeRubricId).lean();
        if (!rubric || rubric.status !== 'CONFIRMED' || !rubric.criteria?.length) {
            return res.status(400).json({
                success: false,
                message: 'Confirmed classroom evaluation rubric could not be found.'
            });
        }

        if (!project.currentSubmissionVersion || !project.latestSubmissionId) {
            return res.status(400).json({
                success: false,
                message: 'Student has not submitted project documentation and GitHub URL yet.'
            });
        }

        const submission = await submissionVersionModel.findById(project.latestSubmissionId).lean();
        if (!submission || !submission.documentationPdf?.fileId || !submission.githubUrl) {
            return res.status(400).json({
                success: false,
                message: 'Project submission must include both documentation PDF and GitHub repository URL.'
            });
        }

        const existingActive = await aiEvaluationModel
            .findOne({
                projectId: project._id,
                submissionVersion: submission.version,
                status: { $in: ['PENDING', 'PROCESSING'] }
            })
            .lean();

        if (existingActive) {
            return res.status(409).json({
                success: false,
                message: `AI evaluation is already ${existingActive.status.toLowerCase()} for submission v${submission.version}.`,
                evaluation: existingActive
            });
        }

        const priorAttempts = await aiEvaluationModel.countDocuments({
            projectId: project._id,
            submissionVersion: submission.version
        });

        const modelName = getConfiguredGeminiModel();

        let evaluation;
        try {
            evaluation = await aiEvaluationModel.create({
                projectId: project._id,
                roomId: room._id,
                submissionVersionId: submission._id,
                submissionVersion: submission.version,
                rubricId: rubric._id,
                rubricVersion: rubric.version,
                status: 'PENDING',
                triggeredBy: req.user._id,
                modelName,
                attempts: priorAttempts + 1
            });
        } catch (createErr) {
            if (createErr?.code === 11000) {
                return res.status(409).json({
                    success: false,
                    message: `AI evaluation is already in progress for submission v${submission.version}.`
                });
            }
            throw createErr;
        }

        project.aiEvaluation = {
            ...(project.aiEvaluation?.toObject ? project.aiEvaluation.toObject() : project.aiEvaluation || {}),
            latestEvaluationId: evaluation._id,
            status: 'PENDING',
            evaluatedSubmissionVersion: submission.version,
            rubricVersion: rubric.version,
            errorCode: null,
            errorMessage: null
        };
        await project.save();

        enqueueAIEvaluation(evaluation._id);

        return res.status(202).json({
            success: true,
            message: `AI evaluation queued for submission v${submission.version}.`,
            evaluation
        });
    } catch (err) {
        logger.error('ai.evaluation.trigger.error', {
            error: err.message,
            stack: err.stack,
            requestId: req.id,
            userId: req.user?._id ? String(req.user._id) : null
        });
        return res.status(500).json({ success: false, message: 'Failed to start AI evaluation' });
    }
};

/**
 * Retrieve AI evaluation reports and history for a project.
 * Only the classroom teacher and the project owner/team members are authorized.
 */
module.exports.getProjectAIEvaluations = async (req, res) => {
    try {
        const { projectID } = req.params;
        if (!mongoose.Types.ObjectId.isValid(projectID)) {
            return res.status(400).json({ success: false, message: 'Invalid project ID' });
        }

        const project = await projectModel.findById(projectID).lean();
        if (!project) {
            return res.status(404).json({ success: false, message: 'Project not found' });
        }

        const room = await resolveRoomForProject(project);
        const isTeacherOwner = room && req.user.role === 'admin' && isUserIdMatch(room.createdBy, req.user._id);
        const isMember = isProjectMember(project, req.user._id);

        if (!isTeacherOwner && !isMember) {
            return res.status(403).json({
                success: false,
                message: 'Access denied: AI evaluation reports are private to the teacher and project owner.'
            });
        }

        const evaluations = await aiEvaluationModel
            .find({ projectId: project._id })
            .sort({ createdAt: -1 })
            .populate('triggeredBy', 'name email')
            .lean();

        return res.status(200).json({
            success: true,
            latestEvaluation: evaluations[0] || null,
            evaluations
        });
    } catch (err) {
        logger.error('ai.evaluation.list.error', {
            error: err.message,
            stack: err.stack,
            requestId: req.id,
            userId: req.user?._id ? String(req.user._id) : null
        });
        return res.status(500).json({ success: false, message: 'Failed to fetch AI evaluations' });
    }
};

/**
 * Download the generated PDF report for a completed AI evaluation.
 * Only the classroom teacher and the project owner/team members are authorized.
 */
module.exports.downloadAIEvaluationPdf = async (req, res) => {
    try {
        const { projectID, evalId } = req.params;
        if (!mongoose.Types.ObjectId.isValid(projectID) || !mongoose.Types.ObjectId.isValid(evalId)) {
            return res.status(400).json({ success: false, message: 'Invalid project or evaluation ID' });
        }

        const project = await projectModel.findById(projectID).populate('student', 'name usn').lean();
        if (!project) {
            return res.status(404).json({ success: false, message: 'Project not found' });
        }

        const room = await resolveRoomForProject(project);
        const isTeacherOwner = room && req.user.role === 'admin' && isUserIdMatch(room.createdBy, req.user._id);
        const isMember = isProjectMember(project, req.user._id);

        if (!isTeacherOwner && !isMember) {
            return res.status(403).json({
                success: false,
                message: 'Access denied: AI evaluation reports are private to the teacher and project owner.'
            });
        }

        const evaluation = await aiEvaluationModel.findOne({
            _id: evalId,
            projectId: project._id
        }).lean();

        if (!evaluation) {
            return res.status(404).json({ success: false, message: 'AI evaluation report not found' });
        }

        if (evaluation.status !== 'COMPLETED') {
            return res.status(400).json({
                success: false,
                message: `AI evaluation report PDF is not available while status is ${evaluation.status}.`
            });
        }

        const reportPdf = await ensureAndStoreAIEvaluationPdf({
            evaluation,
            project,
            room
        });

        const disposition = req.query.inline === '1' ? 'inline' : 'attachment';
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader(
            'Content-Disposition',
            `${disposition}; filename="${reportPdf.filename || 'ai-evaluation-report.pdf'}"`
        );

        const stream = openDownloadStream(reportPdf.fileId);
        stream.on('error', (streamErr) => {
            logger.error('ai.report-pdf.stream-error', { error: streamErr.message, requestId: req.id });
            if (!res.headersSent) {
                res.status(500).json({ success: false, message: 'Failed to stream AI evaluation report PDF' });
            }
        });
        return stream.pipe(res);
    } catch (err) {
        logger.error('ai.report-pdf.download.error', {
            error: err.message,
            stack: err.stack,
            requestId: req.id,
            userId: req.user?._id ? String(req.user._id) : null
        });
        return res.status(500).json({ success: false, message: 'Failed to generate or download AI evaluation PDF' });
    }
};
