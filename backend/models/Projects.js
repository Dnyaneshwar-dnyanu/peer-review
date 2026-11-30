const mongoose = require('mongoose');

const projectSchema = mongoose.Schema({
     title: {
          type: String,
          required: true,
          trim: true
     },
     description: String,
     avgMarks: {
          type: Number,
          default: 0,
          index: true
     },
     type: {
          type: String,
          enum: ['individual', 'group'],
          required: true,
          index: true
     },
     members: [{
          id: String,
          name: String,
          usn: String
     }],
     student: {
          type: mongoose.Schema.Types.ObjectId,
          ref: 'User',
          required: true,
          index: true
     },
     roomId: {
          type: mongoose.Schema.Types.ObjectId,
          ref: 'Room',
          default: null,
          index: true
     },
     githubUrl: {
          type: String,
          default: '',
          trim: true
     },
     currentSubmissionVersion: {
          type: Number,
          default: 0
     },
     latestSubmissionId: {
          type: mongoose.Schema.Types.ObjectId,
          ref: 'SubmissionVersion',
          default: null
     },
     aiEvaluation: {
          latestEvaluationId: {
               type: mongoose.Schema.Types.ObjectId,
               ref: 'AIEvaluation',
               default: null
          },
          status: {
               type: String,
               enum: ['NOT_STARTED', 'PENDING', 'PROCESSING', 'COMPLETED', 'FAILED'],
               default: 'NOT_STARTED'
          },
          normalizedMarks: { type: Number, default: null },
          rawMarks: { type: Number, default: null },
          totalMaxMarks: { type: Number, default: null },
          evaluatedSubmissionVersion: { type: Number, default: null },
          rubricVersion: { type: Number, default: null },
          errorCode: { type: String, default: null },
          errorMessage: { type: String, default: null },
          completedAt: { type: Date, default: null }
     },
     teacherEvaluationSummary: {
          evaluationId: {
               type: mongoose.Schema.Types.ObjectId,
               ref: 'TeacherEvaluation',
               default: null
          },
          status: {
               type: String,
               enum: ['PENDING', 'COMPLETED'],
               default: 'PENDING'
          },
          normalizedMarks: { type: Number, default: null },
          rawMarks: { type: Number, default: null },
          totalMaxMarks: { type: Number, default: null },
          evaluatedAt: { type: Date, default: null }
     },
     peerEvaluationSummary: {
          validReviewCount: { type: Number, default: 0 },
          peerAvgRawMarks: { type: Number, default: null },
          peerAvgNormalizedMarks: { type: Number, default: null },
          recalculatedAt: { type: Date, default: null }
     },
     finalEvaluation: {
          status: {
               type: String,
               enum: ['PENDING', 'READY_FOR_APPROVAL', 'PUBLISHED'],
               default: 'PENDING'
          },
          aiMarks: { type: Number, default: null },
          teacherMarks: { type: Number, default: null },
          peerAvgMarks: { type: Number, default: null },
          finalMarks: { type: Number, default: null },
          submissionVersion: { type: Number, default: 0 },
          rubricVersion: { type: Number, default: null },
          calculatedAt: { type: Date, default: null },
          approvedBy: {
               type: mongoose.Schema.Types.ObjectId,
               ref: 'User',
               default: null
          },
          approvedAt: { type: Date, default: null },
          publishedAt: { type: Date, default: null },
          history: [
               {
                    status: {
                         type: String,
                         enum: ['PENDING', 'READY_FOR_APPROVAL', 'PUBLISHED']
                    },
                    aiMarks: { type: Number, default: null },
                    teacherMarks: { type: Number, default: null },
                    peerAvgMarks: { type: Number, default: null },
                    finalMarks: { type: Number, default: null },
                    submissionVersion: { type: Number, default: 0 },
                    rubricVersion: { type: Number, default: null },
                    calculatedAt: { type: Date, default: Date.now },
                    triggerReason: { type: String, default: '' }
               }
          ]
     },
     reviews: [
          {
               type: mongoose.Schema.Types.ObjectId,
               ref: 'Reviewer'
          }
     ],
     submittedAt: {
          type: Date,
          default: Date.now,
          index: true
     }
});

module.exports = mongoose.model('Project', projectSchema);