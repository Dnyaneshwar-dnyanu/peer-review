const mongoose = require('mongoose');
const projectModel = require('../models/Projects');
const roomModel = require('../models/Room');
const logger = require('../utils/logger');
const { isUserIdMatch, isProjectMember } = require('../utils/accessHelpers');
const {
    recalculateFinalEvaluation,
    roundToTwoDecimals,
    sanitizeFinalEvaluationForStudent
} = require('../services/finalMarksService');

const resolveRoomForProject = (project) => {
    if (project?.roomId) {
        return roomModel.findById(project.roomId);
    }
    return roomModel.findOne({ projects: project._id });
};

/**
 * Teacher approves and publishes final marks once all 3 evaluation sources are complete.
 */
module.exports.publishFinalMarks = async (req, res) => {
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
        if (!room || !isUserIdMatch(room.createdBy, req.user._id)) {
            return res.status(403).json({ success: false, message: 'Unauthorized: You do not own this classroom' });
        }

        const recalculated = await recalculateFinalEvaluation(project._id, 'pre_publish_verification');

        const missing = [];
        if (recalculated.aiMarks === null) missing.push('AI evaluation');
        if (recalculated.teacherMarks === null) missing.push('Teacher evaluation');
        if (recalculated.peerAvgMarks === null) missing.push('Student peer review');

        if (missing.length > 0 || recalculated.finalMarks === null) {
            return res.status(400).json({
                success: false,
                message: `Cannot publish final marks. Pending evaluations: ${missing.join(', ')}.`,
                missingSources: missing,
                finalEvaluation: recalculated
            });
        }

        const now = new Date();
        const updatedProject = await projectModel.findById(project._id);
        updatedProject.finalEvaluation.status = 'PUBLISHED';
        updatedProject.finalEvaluation.approvedBy = req.user._id;
        updatedProject.finalEvaluation.approvedAt = now;
        updatedProject.finalEvaluation.publishedAt = now;
        updatedProject.finalEvaluation.history.push({
            status: 'PUBLISHED',
            aiMarks: updatedProject.finalEvaluation.aiMarks,
            teacherMarks: updatedProject.finalEvaluation.teacherMarks,
            peerAvgMarks: updatedProject.finalEvaluation.peerAvgMarks,
            finalMarks: updatedProject.finalEvaluation.finalMarks,
            submissionVersion: updatedProject.finalEvaluation.submissionVersion,
            rubricVersion: updatedProject.finalEvaluation.rubricVersion,
            calculatedAt: now,
            triggerReason: 'teacher_published'
        });

        await updatedProject.save();

        return res.status(200).json({
            success: true,
            message: 'Final marks approved and published.',
            finalEvaluation: updatedProject.finalEvaluation,
            display: {
                aiMarks: roundToTwoDecimals(updatedProject.finalEvaluation.aiMarks),
                teacherMarks: roundToTwoDecimals(updatedProject.finalEvaluation.teacherMarks),
                peerAvgMarks: roundToTwoDecimals(updatedProject.finalEvaluation.peerAvgMarks),
                finalMarks: roundToTwoDecimals(updatedProject.finalEvaluation.finalMarks)
            }
        });
    } catch (err) {
        logger.error('final-eval.publish.error', {
            error: err.message,
            stack: err.stack,
            requestId: req.id,
            userId: req.user?._id ? String(req.user._id) : null
        });
        return res.status(500).json({ success: false, message: 'Failed to publish final marks' });
    }
};

/**
 * Retrieve final evaluation breakdown for a project.
 * Teachers see full live calculation; owning students see final marks only once PUBLISHED.
 */
module.exports.getFinalEvaluation = async (req, res) => {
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
            return res.status(403).json({ success: false, message: 'Access denied' });
        }

        const finalEval = project.finalEvaluation || { status: 'PENDING' };

        if (!isTeacherOwner) {
            return res.status(200).json({
                success: true,
                finalEvaluation: sanitizeFinalEvaluationForStudent(finalEval)
            });
        }

        return res.status(200).json({
            success: true,
            finalEvaluation: finalEval,
            display: {
                aiMarks: roundToTwoDecimals(finalEval.aiMarks),
                teacherMarks: roundToTwoDecimals(finalEval.teacherMarks),
                peerAvgMarks: roundToTwoDecimals(finalEval.peerAvgMarks),
                finalMarks: roundToTwoDecimals(finalEval.finalMarks)
            }
        });
    } catch (err) {
        logger.error('final-eval.get.error', {
            error: err.message,
            stack: err.stack,
            requestId: req.id,
            userId: req.user?._id ? String(req.user._id) : null
        });
        return res.status(500).json({ success: false, message: 'Failed to load final evaluation' });
    }
};
