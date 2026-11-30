const mongoose = require('mongoose');

const criterionEvaluationSchema = new mongoose.Schema(
    {
        criterionName: { type: String, required: true, trim: true },
        maxMarks: { type: Number, required: true, min: 0.01 },
        awardedMarks: { type: Number, required: true, min: 0 },
        reason: { type: String, required: true, trim: true },
        evidence: { type: String, required: true, trim: true },
        confidence: {
            type: String,
            enum: ['HIGH', 'MEDIUM', 'LOW', 'INSUFFICIENT_EVIDENCE'],
            required: true
        }
    },
    { _id: false }
);

const aiEvaluationSchema = new mongoose.Schema(
    {
        projectId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Project',
            required: true,
            index: true
        },
        roomId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Room',
            required: true,
            index: true
        },
        submissionVersionId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'SubmissionVersion',
            required: true
        },
        submissionVersion: {
            type: Number,
            required: true,
            min: 1
        },
        rubricId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Rubric',
            required: true
        },
        rubricVersion: {
            type: Number,
            required: true,
            min: 1
        },
        status: {
            type: String,
            enum: ['PENDING', 'PROCESSING', 'COMPLETED', 'FAILED'],
            default: 'PENDING',
            index: true
        },
        triggeredBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: true
        },
        modelName: {
            type: String,
            required: true,
            trim: true
        },
        attempts: {
            type: Number,
            default: 1,
            min: 1
        },
        errorCode: {
            type: String,
            default: null
        },
        errorMessage: {
            type: String,
            default: null
        },
        githubSnapshot: {
            repoFullName: { type: String, default: '' },
            defaultBranch: { type: String, default: '' },
            description: { type: String, default: '' },
            primaryLanguage: { type: String, default: '' },
            stars: { type: Number, default: 0 },
            analyzedFiles: { type: [String], default: [] },
            skippedCount: { type: Number, default: 0 },
            truncated: { type: Boolean, default: false },
            fetchedAt: { type: Date, default: null }
        },
        report: {
            projectInfoSummary: { type: String, default: '' },
            problemStatementAnalysis: { type: String, default: '' },
            proposedSolutionAnalysis: { type: String, default: '' },
            technicalImplementationAnalysis: { type: String, default: '' },
            technologiesUsed: { type: [String], default: [] },
            architectureAndDesignAnalysis: { type: String, default: '' },
            criteriaEvaluations: { type: [criterionEvaluationSchema], default: [] },
            strengths: { type: [String], default: [] },
            weaknesses: { type: [String], default: [] },
            suggestions: { type: [String], default: [] },
            overallAssessment: { type: String, default: '' }
        },
        totalAwardedMarks: {
            type: Number,
            default: null
        },
        totalMaxMarks: {
            type: Number,
            default: null
        },
        normalizedMarks: {
            type: Number,
            default: null
        },
        reportPdf: {
            fileId: { type: mongoose.Schema.Types.ObjectId, default: null },
            filename: { type: String, default: '' },
            sizeBytes: { type: Number, default: 0 },
            generatedAt: { type: Date, default: null }
        },
        startedAt: {
            type: Date,
            default: null
        },
        completedAt: {
            type: Date,
            default: null
        }
    },
    { timestamps: true }
);

// Prevent duplicate concurrent evaluations for the same project submission version
aiEvaluationSchema.index(
    { projectId: 1, submissionVersion: 1 },
    {
        unique: true,
        partialFilterExpression: { status: { $in: ['PENDING', 'PROCESSING'] } }
    }
);

module.exports = mongoose.model('AIEvaluation', aiEvaluationSchema);
