const projectModel = require('../models/Projects');
const aiEvaluationModel = require('../models/AIEvaluation');
const teacherEvaluationModel = require('../models/TeacherEvaluation');
const { recalculatePeerAverage } = require('./peerReviewService');

const roundToTwoDecimals = (value) => {
    if (typeof value !== 'number' || !Number.isFinite(value)) return null;
    return Math.round(value * 100) / 100;
};

/**
 * Pure calculation helper implementing the mandatory equal-weight formula:
 * FINAL MARKS = (AI MARKS + TEACHER MARKS + AVERAGE PEER MARKS) / 3
 * Preserves full floating-point precision internally.
 */
const computeFinalMarksEqualWeight = ({ aiMarks, teacherMarks, peerAvgMarks }) => {
    if (
        typeof aiMarks !== 'number' || !Number.isFinite(aiMarks) ||
        typeof teacherMarks !== 'number' || !Number.isFinite(teacherMarks) ||
        typeof peerAvgMarks !== 'number' || !Number.isFinite(peerAvgMarks)
    ) {
        return null;
    }
    return (aiMarks + teacherMarks + peerAvgMarks) / 3;
};

/**
 * Recalculate final project evaluation from AI, Teacher, and valid Student Peer Average.
 * Missing evaluations are never treated as zero; status remains PENDING until all 3 exist.
 */
const recalculateFinalEvaluation = async (projectId, triggerReason = 'evaluation_updated') => {
    const project = await projectModel.findById(projectId);
    if (!project) return null;

    const peerSummary = await recalculatePeerAverage(project._id);

    const aiQuery = { projectId: project._id, status: 'COMPLETED' };
    if (project.currentSubmissionVersion > 0) {
        aiQuery.submissionVersion = project.currentSubmissionVersion;
    }

    const [aiEval, teacherEval] = await Promise.all([
        aiEvaluationModel.findOne(aiQuery).sort({ completedAt: -1, createdAt: -1 }).lean(),
        teacherEvaluationModel.findOne({ projectId: project._id }).lean()
    ]);

    const aiMarks =
        aiEval && typeof aiEval.normalizedMarks === 'number' && Number.isFinite(aiEval.normalizedMarks)
            ? aiEval.normalizedMarks
            : null;

    const teacherMarks =
        teacherEval && typeof teacherEval.normalizedMarks === 'number' && Number.isFinite(teacherEval.normalizedMarks)
            ? teacherEval.normalizedMarks
            : null;

    const peerAvgMarks =
        peerSummary &&
        peerSummary.validReviewCount > 0 &&
        typeof peerSummary.peerAvgNormalizedMarks === 'number' &&
        Number.isFinite(peerSummary.peerAvgNormalizedMarks)
            ? peerSummary.peerAvgNormalizedMarks
            : null;

    const finalMarks = computeFinalMarksEqualWeight({ aiMarks, teacherMarks, peerAvgMarks });
    const nextStatus = finalMarks !== null ? 'READY_FOR_APPROVAL' : 'PENDING';
    const calculatedAt = new Date();
    const rubricVersion = aiEval?.rubricVersion ?? teacherEval?.rubricVersion ?? null;
    const submissionVersion = project.currentSubmissionVersion || 0;

    const existingHistory = Array.isArray(project.finalEvaluation?.history)
        ? project.finalEvaluation.history
        : [];

    const snapshot = {
        status: nextStatus,
        aiMarks,
        teacherMarks,
        peerAvgMarks,
        finalMarks,
        submissionVersion,
        rubricVersion,
        calculatedAt,
        triggerReason
    };

    project.finalEvaluation = {
        status: nextStatus,
        aiMarks,
        teacherMarks,
        peerAvgMarks,
        finalMarks,
        submissionVersion,
        rubricVersion,
        calculatedAt,
        approvedBy: null,
        approvedAt: null,
        publishedAt: null,
        history: [...existingHistory, snapshot]
    };

    await project.save();
    return project.finalEvaluation;
};

/**
 * Strip unpublished final/teacher marks from project objects before returning to students.
 */
const sanitizeFinalEvaluationForStudent = (finalEval) => {
    if (!finalEval || finalEval.status !== 'PUBLISHED') {
        return {
            status: 'PENDING',
            published: false,
            aiMarks: null,
            teacherMarks: null,
            peerAvgMarks: null,
            finalMarks: null,
            calculatedAt: finalEval?.calculatedAt || null,
            publishedAt: null
        };
    }

    return {
        status: 'PUBLISHED',
        published: true,
        aiMarks: finalEval.aiMarks,
        teacherMarks: finalEval.teacherMarks,
        peerAvgMarks: finalEval.peerAvgMarks,
        finalMarks: finalEval.finalMarks,
        displayFinalMarks: roundToTwoDecimals(finalEval.finalMarks),
        submissionVersion: finalEval.submissionVersion,
        rubricVersion: finalEval.rubricVersion,
        calculatedAt: finalEval.calculatedAt,
        publishedAt: finalEval.publishedAt
    };
};

module.exports = {
    recalculateFinalEvaluation,
    computeFinalMarksEqualWeight,
    roundToTwoDecimals,
    sanitizeFinalEvaluationForStudent
};
