const mongoose = require('mongoose');

const peerCriterionMarkSchema = new mongoose.Schema(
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

const reviewSchema = mongoose.Schema({
     projectID: {
          type: mongoose.Schema.Types.ObjectId,
          ref: 'Project',
          required: true,
          index: true
     },
     reviewerID: {
          type: mongoose.Schema.Types.ObjectId,
          ref: 'User',
          required: true,
          index: true
     },
     reviewerRole: {
          type: String,
          enum: ['student', 'admin'],
          default: 'student'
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
          type: [peerCriterionMarkSchema],
          default: []
     },
     marks: {
          type: Number,
          required: true
     },
     totalMaxMarks: {
          type: Number,
          default: null
     },
     normalizedMarks: {
          type: Number,
          default: null
     },
     comment: {
          type: String,
          default: ""
     },
     status: {
          type: String,
          enum: ['VALID', 'INVALID', 'DELETED'],
          default: 'VALID',
          index: true
     },
     reviewedAt: {
          type: Date,
          default: Date.now,
          index: true
     }
});

// Ensure a user can only review a project once
reviewSchema.index({ projectID: 1, reviewerID: 1 }, { unique: true });

module.exports = mongoose.model('Reviewer', reviewSchema);