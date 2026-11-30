const projectModel = require('../models/Projects');
const roomModel = require('../models/Room');
const reviewModel = require('../models/Reviews');
const { isProjectMember } = require('../utils/accessHelpers');

/**
 * Recalculate the arithmetic peer-review average using ONLY valid student reviews.
 * Excludes invalid, deleted, teacher/admin, orphan, and disallowed self/member reviews.
 * Never treats missing reviews as zero.
 */
const recalculatePeerAverage = async (projectId) => {
    const project = await projectModel.findById(projectId).lean();
    if (!project) return null;

    const room = project.roomId
        ? await roomModel.findById(project.roomId).select('maxMarks createdBy').lean()
        : await roomModel.findOne({ projects: project._id }).select('maxMarks createdBy').lean();

    const reviews = await reviewModel
        .find({ projectID: project._id, status: { $ne: 'DELETED' } })
        .populate('reviewerID', 'role')
        .lean();

    const validReviews = reviews.filter((rev) => {
        if (rev.status && rev.status !== 'VALID') return false;
        if (!rev.reviewerID) return false;
        if (rev.reviewerRole && rev.reviewerRole !== 'student') return false;
        if (rev.reviewerID.role && rev.reviewerID.role !== 'student') return false;
        if (room?.createdBy && String(rev.reviewerID._id || rev.reviewerID) === String(room.createdBy)) {
            return false;
        }
        if (isProjectMember(project, rev.reviewerID._id || rev.reviewerID)) return false;
        if (typeof rev.marks !== 'number' || Number.isNaN(rev.marks) || rev.marks < 0) return false;
        return true;
    });

    const validReviewCount = validReviews.length;
    const recalculatedAt = new Date();

    if (validReviewCount === 0) {
        const peerEvaluationSummary = {
            validReviewCount: 0,
            peerAvgRawMarks: null,
            peerAvgNormalizedMarks: null,
            recalculatedAt
        };
        await projectModel.updateOne(
            { _id: project._id },
            {
                $set: {
                    avgMarks: 0,
                    peerEvaluationSummary
                }
            }
        );
        return peerEvaluationSummary;
    }

    let rawSum = 0;
    let normalizedSum = 0;

    for (const rev of validReviews) {
        rawSum += rev.marks;
        let norm;
        if (typeof rev.normalizedMarks === 'number' && !Number.isNaN(rev.normalizedMarks)) {
            norm = rev.normalizedMarks;
        } else if (rev.totalMaxMarks && rev.totalMaxMarks > 0) {
            norm = (rev.marks / rev.totalMaxMarks) * 100;
        } else if (room?.maxMarks && room.maxMarks > 0) {
            norm = (rev.marks / room.maxMarks) * 100;
        } else {
            norm = rev.marks;
        }
        normalizedSum += norm;
    }

    const peerAvgRawMarks = rawSum / validReviewCount;
    const peerAvgNormalizedMarks = normalizedSum / validReviewCount;
    const displayAvg = Math.round(peerAvgRawMarks * 100) / 100;

    const peerEvaluationSummary = {
        validReviewCount,
        peerAvgRawMarks,
        peerAvgNormalizedMarks,
        recalculatedAt
    };

    await projectModel.updateOne(
        { _id: project._id },
        {
            $set: {
                avgMarks: displayAvg,
                peerEvaluationSummary
            }
        }
    );

    return peerEvaluationSummary;
};

module.exports = {
    recalculatePeerAverage
};
