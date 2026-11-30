const mongoose = require('mongoose');
const roomModel = require('../models/Room');
const rubricModel = require('../models/Rubric');
const logger = require('../utils/logger');
const { isUserIdMatch, canAccessRoom } = require('../utils/accessHelpers');
const { validateAndExtractPdf, PdfValidationError } = require('../services/pdfValidationService');
const { extractRubricFromPdf, slugifyKey } = require('../services/rubricExtractionService');
const { uploadBuffer, openDownloadStream, getFileMetadata, deleteFile } = require('../services/storageService');

/**
 * Validate and normalize teacher-edited criteria against totalMaxMarks.
 */
const validateRubricPayload = ({ criteria, totalMaxMarks, evaluationInstructions }) => {
    const parsedTotal = Number(totalMaxMarks);
    if (!Number.isFinite(parsedTotal) || parsedTotal <= 0) {
        return { error: 'Total maximum marks must be a positive number.' };
    }

    if (!Array.isArray(criteria) || criteria.length === 0) {
        return { error: 'At least one evaluation criterion is required.' };
    }

    const normalizedCriteria = [];
    const seenNames = new Set();

    for (let i = 0; i < criteria.length; i++) {
        const raw = criteria[i] || {};
        const name = String(raw.name || '').trim();
        const description = String(raw.description || '').trim();
        const maxMarks = Number(raw.maxMarks);

        if (!name) {
            return { error: `Criterion #${i + 1} must have a valid name.` };
        }

        const lowerName = name.toLowerCase();
        if (seenNames.has(lowerName)) {
            return { error: `Duplicate criterion name "${name}". Criterion names must be unique.` };
        }
        seenNames.add(lowerName);

        if (!Number.isFinite(maxMarks) || maxMarks <= 0) {
            return { error: `Criterion "${name}" must have a positive numeric max marks value.` };
        }

        normalizedCriteria.push({
            criterionKey: raw.criterionKey ? String(raw.criterionKey).trim() : slugifyKey(name, i),
            name,
            description,
            maxMarks: Math.round(maxMarks * 100) / 100,
            order: i + 1
        });
    }

    const criteriaSum = normalizedCriteria.reduce((acc, item) => acc + item.maxMarks, 0);
    if (Math.abs(criteriaSum - parsedTotal) > 0.01) {
        return {
            error: `Sum of criterion maximum marks (${Math.round(criteriaSum * 100) / 100}) must equal total maximum marks (${parsedTotal}).`
        };
    }

    return {
        value: {
            criteria: normalizedCriteria,
            totalMaxMarks: Math.round(parsedTotal * 100) / 100,
            evaluationInstructions: String(evaluationInstructions || '').trim()
        }
    };
};

/**
 * Upload an evaluation criteria PDF, validate/extract rubric data, and store draft rubric.
 * Supports both pre-room creation (/api/admin/rubrics/upload) and existing room (/api/admin/rooms/:roomId/rubric/upload).
 */
module.exports.uploadCriteriaPdf = async (req, res) => {
    let uploadedFileId = null;
    try {
        const roomId = req.params.roomId || null;
        let room = null;
        let nextVersion = 1;

        if (roomId) {
            if (!mongoose.Types.ObjectId.isValid(roomId)) {
                return res.status(400).json({ success: false, message: 'Invalid room ID' });
            }
            room = await roomModel.findById(roomId);
            if (!room) {
                return res.status(404).json({ success: false, message: 'Room not found' });
            }
            if (!isUserIdMatch(room.createdBy, req.user._id)) {
                return res.status(403).json({ success: false, message: 'Unauthorized: You do not own this room' });
            }

            const latest = await rubricModel.findOne({ roomId: room._id }).sort({ version: -1 }).lean();
            nextVersion = latest ? latest.version + 1 : 1;
        }

        const pdfResult = await validateAndExtractPdf(req.file);
        const extracted = extractRubricFromPdf(pdfResult);

        const storedFile = await uploadBuffer({
            buffer: req.file.buffer,
            filename: req.file.originalname,
            contentType: 'application/pdf',
            metadata: {
                purpose: 'evaluation_criteria_rubric',
                roomId: room ? String(room._id) : null,
                uploadedBy: String(req.user._id)
            }
        });
        uploadedFileId = storedFile.fileId;

        const rubric = await rubricModel.create({
            roomId: room ? room._id : null,
            version: nextVersion,
            status: 'DRAFT',
            sourcePdf: {
                fileId: storedFile.fileId,
                filename: storedFile.filename,
                mimeType: storedFile.mimeType,
                sizeBytes: storedFile.sizeBytes,
                sha256: storedFile.sha256,
                pageCount: pdfResult.pageCount,
                uploadedAt: new Date()
            },
            extractedTextPreview: pdfResult.extractedText.slice(0, 4000),
            evaluationInstructions: extracted.evaluationInstructions,
            totalMaxMarks: extracted.totalMaxMarks,
            criteria: extracted.criteria,
            createdBy: req.user._id
        });

        if (room && room.rubricStatus === 'NONE') {
            room.rubricStatus = 'DRAFT';
            await room.save();
        }

        return res.status(201).json({
            success: true,
            message: 'Evaluation criteria PDF processed successfully.',
            rubric,
            extractionWarnings: extracted.extractionWarnings
        });
    } catch (err) {
        if (uploadedFileId) {
            await deleteFile(uploadedFileId).catch(() => {});
        }
        if (err instanceof PdfValidationError) {
            return res.status(err.statusCode).json({
                success: false,
                code: err.code,
                message: err.message
            });
        }
        logger.error('rubric.upload.error', {
            error: err.message,
            stack: err.stack,
            requestId: req.id,
            userId: req.user?._id ? String(req.user._id) : null
        });
        return res.status(500).json({ success: false, message: 'Failed to process criteria PDF' });
    }
};

/**
 * Confirm a draft rubric for an existing classroom.
 * Confirmed/Archived rubrics are immutable to preserve historical evaluations.
 */
module.exports.confirmRoomRubric = async (req, res) => {
    try {
        const { roomId, rubricId } = req.params;
        if (!mongoose.Types.ObjectId.isValid(roomId) || !mongoose.Types.ObjectId.isValid(rubricId)) {
            return res.status(400).json({ success: false, message: 'Invalid room or rubric ID' });
        }

        const room = await roomModel.findById(roomId);
        if (!room) {
            return res.status(404).json({ success: false, message: 'Room not found' });
        }
        if (!isUserIdMatch(room.createdBy, req.user._id)) {
            return res.status(403).json({ success: false, message: 'Unauthorized: You do not own this room' });
        }

        const rubric = await rubricModel.findById(rubricId);
        if (!rubric || (rubric.roomId && !isUserIdMatch(rubric.roomId, room._id))) {
            return res.status(404).json({ success: false, message: 'Rubric not found for this classroom' });
        }
        if (!isUserIdMatch(rubric.createdBy, req.user._id)) {
            return res.status(403).json({ success: false, message: 'Unauthorized: You do not own this rubric' });
        }

        if (rubric.status !== 'DRAFT') {
            return res.status(409).json({
                success: false,
                message: 'This rubric version is already confirmed or archived and cannot be modified. Upload a new PDF version instead.'
            });
        }

        const validation = validateRubricPayload({
            criteria: req.body.criteria ?? rubric.criteria,
            totalMaxMarks: req.body.totalMaxMarks ?? rubric.totalMaxMarks,
            evaluationInstructions: req.body.evaluationInstructions ?? rubric.evaluationInstructions
        });

        if (validation.error) {
            return res.status(400).json({ success: false, message: validation.error });
        }

        // Archive previous confirmed version without mutating its criteria/marks
        await rubricModel.updateMany(
            { roomId: room._id, status: 'CONFIRMED', _id: { $ne: rubric._id } },
            { $set: { status: 'ARCHIVED' } }
        );

        rubric.roomId = room._id;
        rubric.criteria = validation.value.criteria;
        rubric.totalMaxMarks = validation.value.totalMaxMarks;
        rubric.evaluationInstructions = validation.value.evaluationInstructions;
        rubric.status = 'CONFIRMED';
        rubric.confirmedBy = req.user._id;
        rubric.confirmedAt = new Date();
        await rubric.save();

        room.aiEvaluationEnabled = true;
        room.activeRubricId = rubric._id;
        room.activeRubricVersion = rubric.version;
        room.rubricStatus = 'CONFIRMED';
        room.maxMarks = validation.value.totalMaxMarks;
        await room.save();

        return res.status(200).json({
            success: true,
            message: `Rubric v${rubric.version} confirmed and saved.`,
            rubric,
            room
        });
    } catch (err) {
        logger.error('rubric.confirm.error', {
            error: err.message,
            stack: err.stack,
            requestId: req.id,
            userId: req.user?._id ? String(req.user._id) : null
        });
        return res.status(500).json({ success: false, message: 'Failed to confirm rubric' });
    }
};

/**
 * Get active rubric and version history for a teacher's classroom.
 */
module.exports.getRoomRubricForTeacher = async (req, res) => {
    try {
        const { roomId } = req.params;
        if (!mongoose.Types.ObjectId.isValid(roomId)) {
            return res.status(400).json({ success: false, message: 'Invalid room ID' });
        }

        const room = await roomModel.findById(roomId).lean();
        if (!room) {
            return res.status(404).json({ success: false, message: 'Room not found' });
        }
        if (!isUserIdMatch(room.createdBy, req.user._id)) {
            return res.status(403).json({ success: false, message: 'Unauthorized: You do not own this room' });
        }

        const versions = await rubricModel
            .find({ roomId: room._id })
            .sort({ version: -1 })
            .lean();

        const activeRubric = room.activeRubricId
            ? versions.find((v) => String(v._id) === String(room.activeRubricId)) || null
            : null;

        return res.status(200).json({
            success: true,
            activeRubric,
            versions
        });
    } catch (err) {
        logger.error('rubric.get.error', {
            error: err.message,
            stack: err.stack,
            requestId: req.id,
            userId: req.user?._id ? String(req.user._id) : null
        });
        return res.status(500).json({ success: false, message: 'Failed to fetch classroom rubric' });
    }
};

/**
 * Stream the original uploaded criteria PDF securely (teacher owner only).
 */
module.exports.downloadRubricPdf = async (req, res) => {
    try {
        const { roomId, rubricId } = req.params;
        if (!mongoose.Types.ObjectId.isValid(rubricId)) {
            return res.status(400).json({ success: false, message: 'Invalid rubric ID' });
        }

        const rubric = await rubricModel.findById(rubricId).lean();
        if (!rubric) {
            return res.status(404).json({ success: false, message: 'Rubric not found' });
        }

        if (roomId) {
            if (!mongoose.Types.ObjectId.isValid(roomId)) {
                return res.status(400).json({ success: false, message: 'Invalid room ID' });
            }
            const room = await roomModel.findById(roomId).lean();
            if (!room) {
                return res.status(404).json({ success: false, message: 'Room not found' });
            }
            if (!isUserIdMatch(room.createdBy, req.user._id)) {
                return res.status(403).json({ success: false, message: 'Unauthorized: You do not own this room' });
            }
            if (!rubric.roomId || !isUserIdMatch(rubric.roomId, room._id)) {
                return res.status(404).json({ success: false, message: 'Rubric does not belong to this room' });
            }
        } else if (!isUserIdMatch(rubric.createdBy, req.user._id)) {
            return res.status(403).json({ success: false, message: 'Unauthorized: You do not own this rubric' });
        }

        const fileMeta = await getFileMetadata(rubric.sourcePdf.fileId);
        if (!fileMeta) {
            return res.status(404).json({ success: false, message: 'Original rubric PDF file is missing' });
        }

        const dispositionType = req.query.download === '1' ? 'attachment' : 'inline';
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader(
            'Content-Disposition',
            `${dispositionType}; filename="${rubric.sourcePdf.filename || 'evaluation-criteria.pdf'}"`
        );

        const stream = openDownloadStream(rubric.sourcePdf.fileId);
        stream.on('error', (streamErr) => {
            logger.error('rubric.pdf.stream-error', { error: streamErr.message, requestId: req.id });
            if (!res.headersSent) {
                res.status(500).json({ success: false, message: 'Failed to stream PDF' });
            }
        });
        return stream.pipe(res);
    } catch (err) {
        logger.error('rubric.pdf.download.error', {
            error: err.message,
            stack: err.stack,
            requestId: req.id,
            userId: req.user?._id ? String(req.user._id) : null
        });
        return res.status(500).json({ success: false, message: 'Failed to download rubric PDF' });
    }
};

/**
 * Return sanitized confirmed rubric criteria to authorized classroom members (no raw private PDFs).
 */
module.exports.getClassroomCriteriaForMember = async (req, res) => {
    try {
        const { roomId } = req.params;
        if (!mongoose.Types.ObjectId.isValid(roomId)) {
            return res.status(400).json({ success: false, message: 'Invalid room ID' });
        }

        const room = await roomModel.findById(roomId).populate('projects', 'student members').lean();
        if (!room) {
            return res.status(404).json({ success: false, message: 'Room not found' });
        }

        if (!canAccessRoom(room, req.user)) {
            return res.status(403).json({ success: false, message: 'Access denied' });
        }

        if (!room.activeRubricId) {
            return res.status(200).json({ success: true, rubric: null });
        }

        const rubric = await rubricModel
            .findById(room.activeRubricId)
            .select('version status totalMaxMarks evaluationInstructions criteria confirmedAt')
            .lean();

        return res.status(200).json({
            success: true,
            rubric: rubric && rubric.status === 'CONFIRMED' ? rubric : null
        });
    } catch (err) {
        logger.error('rubric.member-get.error', {
            error: err.message,
            stack: err.stack,
            requestId: req.id,
            userId: req.user?._id ? String(req.user._id) : null
        });
        return res.status(500).json({ success: false, message: 'Failed to load evaluation criteria' });
    }
};

module.exports.validateRubricPayload = validateRubricPayload;
