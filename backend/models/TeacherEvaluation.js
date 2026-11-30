const mongoose = require('mongoose');

const teacherCriterionMarkSchema = new mongoose.Schema(
    {
        criterionName: {
            type: String,
            required: true,
            trim: true
        },
        maxMarks: {
            type: Number,
            required: true,
            min: 0.01
        },
        awardedMarks: {
            type: Number,
            required: true,
            min: 0
        },
        comment: {
            type: String,
            default: '',
            trim: true
        }
    },
    { _id: false }
);

const teacherEvaluationSchema = new mongoose.Schema(
    {
        projectId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Project',
            required: true,
            unique: true,
            index: true
        },
        roomId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Room',
            required: true,
            index: true
        },
        teacherId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: true,
            index: true
        },
        rubricId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Rubric',
            default: null
        },
        rubricVersion: {
            type: Number,
            default: null
        },
        submissionVersion: {
            type: Number,
            default: 0
        },
        criteriaMarks: {
            type: [teacherCriterionMarkSchema],
            default: []
        },
        totalMarks: {
            type: Number,
            required: true,
            min: 0
        },
        totalMaxMarks: {
            type: Number,
            required: true,
            min: 0.01
        },
        normalizedMarks: {
            type: Number,
            required: true,
            min: 0,
            max: 100
        },
        overallFeedback: {
            type: String,
            default: '',
            trim: true
        },
        evaluatedAt: {
            type: Date,
            default: Date.now
        }
    },
    { timestamps: true }
);

module.exports = mongoose.model('TeacherEvaluation', teacherEvaluationSchema);
