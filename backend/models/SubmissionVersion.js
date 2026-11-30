const mongoose = require('mongoose');

const submissionVersionSchema = new mongoose.Schema(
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
        version: {
            type: Number,
            required: true,
            min: 1
        },
        title: {
            type: String,
            required: true,
            trim: true
        },
        description: {
            type: String,
            default: ''
        },
        githubUrl: {
            type: String,
            default: '',
            trim: true
        },
        githubOwner: {
            type: String,
            default: '',
            trim: true
        },
        githubRepo: {
            type: String,
            default: '',
            trim: true
        },
        documentationPdf: {
            fileId: {
                type: mongoose.Schema.Types.ObjectId,
                default: null
            },
            filename: {
                type: String,
                default: ''
            },
            mimeType: {
                type: String,
                default: 'application/pdf'
            },
            sizeBytes: {
                type: Number,
                default: 0
            },
            sha256: {
                type: String,
                default: ''
            },
            pageCount: {
                type: Number,
                default: 0
            },
            extractedTextLength: {
                type: Number,
                default: 0
            },
            uploadedAt: {
                type: Date,
                default: null
            }
        },
        submittedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: true
        },
        submittedAt: {
            type: Date,
            default: Date.now,
            index: true
        }
    },
    { timestamps: true }
);

submissionVersionSchema.index({ projectId: 1, version: 1 }, { unique: true });

module.exports = mongoose.model('SubmissionVersion', submissionVersionSchema);
