const mongoose = require('mongoose');

const criterionSchema = new mongoose.Schema(
    {
        criterionKey: {
            type: String,
            required: true,
            trim: true
        },
        name: {
            type: String,
            required: true,
            trim: true
        },
        description: {
            type: String,
            default: '',
            trim: true
        },
        maxMarks: {
            type: Number,
            required: true,
            min: [0.01, 'Criterion maxMarks must be positive']
        },
        order: {
            type: Number,
            required: true,
            min: 1
        }
    },
    { _id: false }
);

const rubricSchema = new mongoose.Schema(
    {
        roomId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Room',
            default: null,
            index: true
        },
        version: {
            type: Number,
            required: true,
            min: 1,
            default: 1
        },
        status: {
            type: String,
            enum: ['DRAFT', 'CONFIRMED', 'ARCHIVED'],
            default: 'DRAFT',
            index: true
        },
        sourcePdf: {
            fileId: {
                type: mongoose.Schema.Types.ObjectId,
                required: true
            },
            filename: {
                type: String,
                required: true
            },
            mimeType: {
                type: String,
                default: 'application/pdf'
            },
            sizeBytes: {
                type: Number,
                required: true
            },
            sha256: {
                type: String,
                required: true
            },
            pageCount: {
                type: Number,
                default: 0
            },
            uploadedAt: {
                type: Date,
                default: Date.now
            }
        },
        extractedTextPreview: {
            type: String,
            default: ''
        },
        evaluationInstructions: {
            type: String,
            default: '',
            trim: true
        },
        totalMaxMarks: {
            type: Number,
            required: true,
            min: [0.01, 'Total maxMarks must be positive']
        },
        criteria: {
            type: [criterionSchema],
            default: []
        },
        usedInEvaluations: {
            type: Boolean,
            default: false
        },
        createdBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: true,
            index: true
        },
        confirmedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            default: null
        },
        confirmedAt: {
            type: Date,
            default: null
        }
    },
    { timestamps: true }
);

rubricSchema.index(
    { roomId: 1, version: 1 },
    {
        unique: true,
        partialFilterExpression: { roomId: { $type: 'objectId' } }
    }
);

module.exports = mongoose.model('Rubric', rubricSchema);
