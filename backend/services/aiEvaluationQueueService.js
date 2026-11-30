const aiEvaluationModel = require('../models/AIEvaluation');
const projectModel = require('../models/Projects');
const roomModel = require('../models/Room');
const rubricModel = require('../models/Rubric');
const submissionVersionModel = require('../models/SubmissionVersion');
const logger = require('../utils/logger');

const { downloadBuffer } = require('./storageService');
const { validateAndExtractPdf } = require('./pdfValidationService');
const { fetchPublicRepositoryContext } = require('./githubService');
const { evaluateProjectWithAI } = require('./aiEvaluationService');
const { ensureAndStoreAIEvaluationPdf } = require('./pdfReportService');
const { recalculateFinalEvaluation } = require('./finalMarksService');

const pendingQueue = [];
const queuedIds = new Set();
let activeWorkers = 0;

let runnerOverrides = {};

const getConcurrencyLimit = () => {
    const val = Number(process.env.AI_EVAL_CONCURRENCY);
    return Number.isInteger(val) && val > 0 ? val : 2;
};

const setRunnerOverrides = (overrides = {}) => {
    runnerOverrides = overrides || {};
};

const clearRunnerOverrides = () => {
    runnerOverrides = {};
};

const markEvaluationFailed = async (evaluationId, projectId, errorCode, errorMessage) => {
    const completedAt = new Date();
    await aiEvaluationModel.updateOne(
        { _id: evaluationId },
        {
            $set: {
                status: 'FAILED',
                errorCode: errorCode || 'EVALUATION_FAILED',
                errorMessage: errorMessage || 'AI evaluation failed.',
                completedAt
            }
        }
    );

    if (projectId) {
        await projectModel.updateOne(
            { _id: projectId, 'aiEvaluation.latestEvaluationId': evaluationId },
            {
                $set: {
                    'aiEvaluation.status': 'FAILED',
                    'aiEvaluation.errorCode': errorCode || 'EVALUATION_FAILED',
                    'aiEvaluation.errorMessage': errorMessage || 'AI evaluation failed.',
                    'aiEvaluation.completedAt': completedAt
                }
            }
        );
    }
};

const executeEvaluationJob = async (evaluationId) => {
    const evaluation = await aiEvaluationModel.findOneAndUpdate(
        { _id: evaluationId, status: 'PENDING' },
        { $set: { status: 'PROCESSING', startedAt: new Date(), errorCode: null, errorMessage: null } },
        { new: true }
    );

    if (!evaluation) {
        return;
    }

    try {
        await projectModel.updateOne(
            { _id: evaluation.projectId, 'aiEvaluation.latestEvaluationId': evaluation._id },
            {
                $set: {
                    'aiEvaluation.status': 'PROCESSING',
                    'aiEvaluation.errorCode': null,
                    'aiEvaluation.errorMessage': null
                }
            }
        );

        const [project, room, rubric, submission] = await Promise.all([
            projectModel.findById(evaluation.projectId).populate('student', 'name usn').lean(),
            roomModel.findById(evaluation.roomId).lean(),
            rubricModel.findById(evaluation.rubricId).lean(),
            submissionVersionModel.findById(evaluation.submissionVersionId).lean()
        ]);

        if (!project || !room || !rubric || !submission) {
            throw Object.assign(new Error('Required project, classroom, rubric, or submission record is missing.'), {
                code: 'UNSUPPORTED_INPUT'
            });
        }

        if (!submission.documentationPdf?.fileId) {
            throw Object.assign(new Error('Submitted project documentation PDF is missing.'), {
                code: 'UNSUPPORTED_INPUT'
            });
        }

        if (!submission.githubUrl) {
            throw Object.assign(new Error('Submitted GitHub repository URL is missing.'), {
                code: 'UNSUPPORTED_INPUT'
            });
        }

        const downloadPdfFn = runnerOverrides.downloadBuffer || downloadBuffer;
        const extractPdfFn = runnerOverrides.validateAndExtractPdf || validateAndExtractPdf;
        const fetchGithubFn = runnerOverrides.fetchPublicRepositoryContext || fetchPublicRepositoryContext;
        const evaluateFn = runnerOverrides.evaluateProjectWithAI || evaluateProjectWithAI;

        const pdfBuffer = await downloadPdfFn(submission.documentationPdf.fileId);
        const extractedPdf = await extractPdfFn({
            originalname: submission.documentationPdf.filename || 'documentation.pdf',
            mimetype: submission.documentationPdf.mimeType || 'application/pdf',
            buffer: pdfBuffer
        });

        const githubContext = await fetchGithubFn(submission.githubUrl);

        const aiResult = await evaluateFn({
            rubric,
            project,
            submission,
            pdfText: extractedPdf.extractedText,
            githubContext,
            clientFactory: runnerOverrides.geminiClientFactory
        });

        const completedAt = new Date();
        await aiEvaluationModel.updateOne(
            { _id: evaluation._id },
            {
                $set: {
                    status: 'COMPLETED',
                    modelName: aiResult.modelName || evaluation.modelName,
                    githubSnapshot: {
                        repoFullName: githubContext.repoFullName,
                        defaultBranch: githubContext.defaultBranch,
                        description: githubContext.description,
                        primaryLanguage: githubContext.primaryLanguage,
                        stars: githubContext.stars,
                        analyzedFiles: githubContext.analyzedFiles || [],
                        skippedCount: githubContext.skippedCount || 0,
                        truncated: Boolean(githubContext.truncated),
                        fetchedAt: githubContext.fetchedAt || completedAt
                    },
                    report: aiResult.report,
                    totalAwardedMarks: aiResult.totalAwardedMarks,
                    totalMaxMarks: aiResult.totalMaxMarks,
                    normalizedMarks: aiResult.normalizedMarks,
                    errorCode: null,
                    errorMessage: null,
                    completedAt
                }
            }
        );

        await rubricModel.updateOne({ _id: rubric._id }, { $set: { usedInEvaluations: true } });

        await projectModel.updateOne(
            { _id: project._id },
            {
                $set: {
                    'aiEvaluation.latestEvaluationId': evaluation._id,
                    'aiEvaluation.status': 'COMPLETED',
                    'aiEvaluation.normalizedMarks': aiResult.normalizedMarks,
                    'aiEvaluation.rawMarks': aiResult.totalAwardedMarks,
                    'aiEvaluation.totalMaxMarks': aiResult.totalMaxMarks,
                    'aiEvaluation.evaluatedSubmissionVersion': submission.version,
                    'aiEvaluation.rubricVersion': rubric.version,
                    'aiEvaluation.errorCode': null,
                    'aiEvaluation.errorMessage': null,
                    'aiEvaluation.completedAt': completedAt
                }
            }
        );

        await recalculateFinalEvaluation(project._id, 'ai_evaluation_completed');

        // Pre-generate and cache downloadable PDF report (non-fatal if deferred to download)
        try {
            const completedDoc = await aiEvaluationModel.findById(evaluation._id).lean();
            if (completedDoc) {
                await ensureAndStoreAIEvaluationPdf({ evaluation: completedDoc, project, room });
            }
        } catch (pdfErr) {
            logger.warn('ai.report-pdf.pregen-failed', {
                evaluationId: String(evaluation._id),
                error: pdfErr.message
            });
        }

        logger.info('ai.evaluation.completed', {
            evaluationId: String(evaluation._id),
            projectId: String(project._id),
            submissionVersion: submission.version,
            modelName: aiResult.modelName || evaluation.modelName
        });
    } catch (err) {
        const errorCode = err?.code || 'EVALUATION_FAILED';
        const errorMessage = err?.message || 'AI evaluation failed unexpectedly.';
        logger.error('ai.evaluation.failed', {
            evaluationId: String(evaluation._id),
            projectId: String(evaluation.projectId),
            errorCode,
            error: errorMessage
        });
        await markEvaluationFailed(evaluation._id, evaluation.projectId, errorCode, errorMessage);
    }
};

const drainQueue = () => {
    const limit = getConcurrencyLimit();
    while (activeWorkers < limit && pendingQueue.length > 0) {
        const nextId = pendingQueue.shift();
        queuedIds.delete(String(nextId));
        activeWorkers++;

        Promise.resolve()
            .then(() => executeEvaluationJob(nextId))
            .catch((err) => {
                logger.error('ai.queue.unhandled', { evaluationId: String(nextId), error: err.message });
            })
            .finally(() => {
                activeWorkers--;
                if (pendingQueue.length > 0) {
                    setImmediate(drainQueue);
                }
            });
    }
};

const enqueueAIEvaluation = (evaluationId) => {
    const key = String(evaluationId);
    if (!queuedIds.has(key)) {
        queuedIds.add(key);
        pendingQueue.push(evaluationId);
    }
    setImmediate(drainQueue);
};

/**
 * Recover orphaned PENDING/PROCESSING jobs after an unexpected server restart.
 */
const recoverInterruptedEvaluations = async () => {
    try {
        const interrupted = await aiEvaluationModel
            .find({ status: { $in: ['PENDING', 'PROCESSING'] } })
            .select('_id projectId')
            .lean();

        if (interrupted.length === 0) return;

        await Promise.all(
            interrupted.map((job) =>
                markEvaluationFailed(
                    job._id,
                    job.projectId,
                    'INTERRUPTED_BY_RESTART',
                    'Evaluation was interrupted by a server restart. Please retry.'
                )
            )
        );
        logger.warn('ai.evaluation.recovered', { count: interrupted.length });
    } catch (err) {
        logger.error('ai.evaluation.recover-error', { error: err.message });
    }
};

module.exports = {
    enqueueAIEvaluation,
    executeEvaluationJob,
    recoverInterruptedEvaluations,
    setRunnerOverrides,
    clearRunnerOverrides
};
