const mongoose = require('mongoose');
const projectModel = require('../models/Projects');
const roomModel = require('../models/Room');
const rubricModel = require('../models/Rubric');
const aiEvaluationModel = require('../models/AIEvaluation');
const teacherEvaluationModel = require('../models/TeacherEvaluation');
const logger = require('../utils/logger');
const { isUserIdMatch } = require('../utils/accessHelpers');
const { recalculateFinalEvaluation } = require('../services/finalMarksService');

const resolveRoomForProject = (project) => {
    if (project?.roomId) {
        return roomModel.findById(project.roomId);
    }
    return roomModel.findOne({ projects: project._id });
};

/**
 * Retrieve teacher evaluation workspace data:
 * existing teacher evaluation, confirmed rubric, latest completed AI evaluation (reference), and peer reviews.
 */
module.exports.getTeacherEvaluation = async (req, res) => {
    try {
        const { projectID } = req.params;
        if (!mongoose.Types.ObjectId.isValid(projectID)) {
            return res.status(400).json({ success: false, message: 'Invalid project ID' });
        }

        const project = await projectModel
            .findById(projectID)
            .populate('student', 'name usn')
            .populate({
                path: 'reviews',
                populate: {
                    path: 'reviewerID',
                    select: 'name usn role'
                }
            })
            .lean();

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

        const [teacherEvaluation, rubric, latestAIEvaluation] = await Promise.all([
            teacherEvaluationModel.findOne({ projectId: project._id }).lean(),
            room.activeRubricId
                ? rubricModel
                      .findById(room.activeRubricId)
                      .select('version status totalMaxMarks evaluationInstructions criteria')
                      .lean()
                : Promise.resolve(null),
            aiEvaluationModel
                .findOne({ projectId: project._id, status: 'COMPLETED' })
                .sort({ completedAt: -1, createdAt: -1 })
                .lean()
        ]);

        return res.status(200).json({
            success: true,
            project,
            room: {
                _id: room._id,
                roomName: room.roomName,
                semester: room.semester,
                section: room.section,
                maxMarks: room.maxMarks,
                aiEvaluationEnabled: room.aiEvaluationEnabled,
                rubricStatus: room.rubricStatus,
                activeRubricVersion: room.activeRubricVersion
            },
            rubric: rubric && rubric.status === 'CONFIRMED' ? rubric : null,
            teacherEvaluation: teacherEvaluation || null,
            latestAIEvaluation: latestAIEvaluation || null
        });
    } catch (err) {
        logger.error('teacher-eval.get.error', {
            error: err.message,
            stack: err.stack,
            requestId: req.id,
            userId: req.user?._id ? String(req.user._id) : null
        });
        return res.status(500).json({ success: false, message: 'Failed to load teacher evaluation' });
    }
};

/**
 * Save or update an independent teacher evaluation for a project.
 * Teacher marks never overwrite or depend on AI marks, and AI marks never overwrite teacher marks.
 */
module.exports.saveTeacherEvaluation = async (req, res) => {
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

        const overallFeedback = String(req.body.overallFeedback ?? req.body.comment ?? '').trim();
        const activeRubric =
            room.activeRubricId && room.rubricStatus === 'CONFIRMED'
                ? await rubricModel.findById(room.activeRubricId).lean()
                : null;

        let validatedCriteriaMarks = [];
        let totalMarks = 0;
        let totalMaxMarks = Number(room.maxMarks || 100);

        if (activeRubric && activeRubric.criteria?.length > 0) {
            const incoming = req.body.criteriaMarks;
            if (!Array.isArray(incoming) || incoming.length !== activeRubric.criteria.length) {
                return res.status(400).json({
                    success: false,
                    message: `Marks must be provided for all ${activeRubric.criteria.length} evaluation criteria.`
                });
            }

            const incomingByName = new Map();
            for (const item of incoming) {
                const key = String(item?.criterionName || '').trim().toLowerCase();
                if (!key) {
                    return res.status(400).json({ success: false, message: 'Each criterion mark entry must include criterionName.' });
                }
                if (incomingByName.has(key)) {
                    return res.status(400).json({ success: false, message: `Duplicate criterion "${item.criterionName}".` });
                }
                incomingByName.set(key, item);
            }

            for (const rubricCrit of [...activeRubric.criteria].sort((a, b) => a.order - b.order)) {
                const entry = incomingByName.get(String(rubricCrit.name).trim().toLowerCase());
                if (!entry) {
                    return res.status(400).json({
                        success: false,
                        message: `Missing marks for criterion "${rubricCrit.name}".`
                    });
                }

                const awarded = Number(entry.awardedMarks);
                if (entry.awardedMarks === '' || entry.awardedMarks === null || entry.awardedMarks === undefined || !Number.isFinite(awarded)) {
                    return res.status(400).json({
                        success: false,
                        message: `Numeric marks are required for criterion "${rubricCrit.name}".`
                    });
                }

                if (awarded < 0 || awarded > rubricCrit.maxMarks) {
                    return res.status(400).json({
                        success: false,
                        message: `Marks for "${rubricCrit.name}" must be between 0 and ${rubricCrit.maxMarks}.`
                    });
                }

                const roundedAwarded = Math.round(awarded * 100) / 100;
                totalMarks += roundedAwarded;
                validatedCriteriaMarks.push({
                    criterionName: rubricCrit.name,
                    maxMarks: rubricCrit.maxMarks,
                    awardedMarks: roundedAwarded,
                    comment: String(entry.comment || '').trim()
                });
            }

            totalMarks = Math.round(totalMarks * 100) / 100;
            totalMaxMarks = activeRubric.totalMaxMarks;
        } else {
            const rawMarks = Number(req.body.totalMarks ?? req.body.marks);
            if (!Number.isFinite(rawMarks) || rawMarks < 0 || rawMarks > totalMaxMarks) {
                return res.status(400).json({
                    success: false,
                    message: `Teacher marks must be between 0 and ${totalMaxMarks}.`
                });
            }
            totalMarks = Math.round(rawMarks * 100) / 100;
            validatedCriteriaMarks = [
                {
                    criterionName: 'Overall Evaluation',
                    maxMarks: totalMaxMarks,
                    awardedMarks: totalMarks,
                    comment: overallFeedback
                }
            ];
        }

        const normalizedMarks = (totalMarks / totalMaxMarks) * 100;
        const evaluatedAt = new Date();

        const teacherEvaluation = await teacherEvaluationModel.findOneAndUpdate(
            { projectId: project._id },
            {
                $set: {
                    roomId: room._id,
                    teacherId: req.user._id,
                    rubricId: activeRubric ? activeRubric._id : null,
                    rubricVersion: activeRubric ? activeRubric.version : null,
                    submissionVersion: project.currentSubmissionVersion || 0,
                    criteriaMarks: validatedCriteriaMarks,
                    totalMarks,
                    totalMaxMarks,
                    normalizedMarks,
                    overallFeedback,
                    evaluatedAt
                }
            },
            { upsert: true, new: true, setDefaultsOnInsert: true }
        );

        if (activeRubric) {
            await rubricModel.updateOne({ _id: activeRubric._id }, { $set: { usedInEvaluations: true } });
        }

        project.teacherEvaluationSummary = {
            evaluationId: teacherEvaluation._id,
            status: 'COMPLETED',
            normalizedMarks,
            rawMarks: totalMarks,
            totalMaxMarks,
            evaluatedAt
        };
        await project.save();

        const finalEvaluation = await recalculateFinalEvaluation(project._id, 'teacher_evaluation_saved');

        return res.status(200).json({
            success: true,
            message: 'Teacher evaluation saved successfully.',
            teacherEvaluation,
            finalEvaluation
        });
    } catch (err) {
        logger.error('teacher-eval.save.error', {
            error: err.message,
            stack: err.stack,
            requestId: req.id,
            userId: req.user?._id ? String(req.user._id) : null
        });
        return res.status(500).json({ success: false, message: 'Failed to save teacher evaluation' });
    }
};
