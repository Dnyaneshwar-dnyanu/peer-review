const userModel = require('../models/User');
const roomModel = require('../models/Room');
const reviewModel = require('../models/Reviews');
const projectModel = require('../models/Projects');
const rubricModel = require('../models/Rubric');
const submissionVersionModel = require('../models/SubmissionVersion');
const aiEvaluationModel = require('../models/AIEvaluation');
const teacherEvaluationModel = require('../models/TeacherEvaluation');
const { v4: uuidv4 } = require('uuid');
const ExcelJS = require("exceljs");
const mongoose = require('mongoose');
const logger = require('../utils/logger');

const { isUserIdMatch, isProjectMember, canAccessRoom } = require('../utils/accessHelpers');
const { validateRubricPayload } = require('./rubricController');
const { deleteFile } = require('../services/storageService');
const { sanitizeFinalEvaluationForStudent } = require('../services/finalMarksService');

// --- Admin Services ---

module.exports.createClassroom = async (req, res) => {
    try {
        let {
            roomName,
            semester,
            section,
            maxMarks,
            aiEvaluationEnabled,
            rubricId,
            criteria,
            totalMaxMarks,
            evaluationInstructions
        } = req.body;

        const useAiEvaluation = aiEvaluationEnabled === true || aiEvaluationEnabled === 'true';

        if (!roomName || !semester || !section || (!maxMarks && !useAiEvaluation)) {
            return res.status(400).json({ success: false, message: "All fields are required" });
        }

        let confirmedRubric = null;
        let validatedRubricData = null;

        if (useAiEvaluation) {
            if (!rubricId || !mongoose.Types.ObjectId.isValid(rubricId)) {
                return res.status(400).json({
                    success: false,
                    message: "Evaluation criteria PDF and confirmed rubric are required for AI-enabled classrooms."
                });
            }

            confirmedRubric = await rubricModel.findById(rubricId);
            if (!confirmedRubric || !isUserIdMatch(confirmedRubric.createdBy, req.user._id)) {
                return res.status(404).json({
                    success: false,
                    message: "Uploaded evaluation criteria rubric not found."
                });
            }

            if (confirmedRubric.roomId || confirmedRubric.status !== 'DRAFT') {
                return res.status(400).json({
                    success: false,
                    message: "This rubric draft has already been used. Please upload the criteria PDF again."
                });
            }

            const effectiveTotal = totalMaxMarks ?? maxMarks ?? confirmedRubric.totalMaxMarks;
            const validation = validateRubricPayload({
                criteria: criteria ?? confirmedRubric.criteria,
                totalMaxMarks: effectiveTotal,
                evaluationInstructions: evaluationInstructions ?? confirmedRubric.evaluationInstructions
            });

            if (validation.error) {
                return res.status(400).json({ success: false, message: validation.error });
            }

            if (maxMarks !== undefined && maxMarks !== '' && Number(maxMarks) !== validation.value.totalMaxMarks) {
                return res.status(400).json({
                    success: false,
                    message: `Classroom max marks (${maxMarks}) must equal rubric total max marks (${validation.value.totalMaxMarks}).`
                });
            }

            validatedRubricData = validation.value;
            maxMarks = validation.value.totalMaxMarks;
        }

        const numericMaxMarks = Number(maxMarks);
        if (!Number.isFinite(numericMaxMarks) || numericMaxMarks <= 0) {
            return res.status(400).json({ success: false, message: "Maximum marks must be a positive number" });
        }

        let room = await roomModel.create({
            roomName,
            semester,
            section,
            maxMarks: numericMaxMarks,
            aiEvaluationEnabled: useAiEvaluation,
            activeRubricId: confirmedRubric ? confirmedRubric._id : null,
            activeRubricVersion: confirmedRubric ? confirmedRubric.version : null,
            rubricStatus: confirmedRubric ? 'CONFIRMED' : 'NONE',
            createdBy: req.user._id,
            roomCode: ""
        });

        if (confirmedRubric && validatedRubricData) {
            confirmedRubric.roomId = room._id;
            confirmedRubric.criteria = validatedRubricData.criteria;
            confirmedRubric.totalMaxMarks = validatedRubricData.totalMaxMarks;
            confirmedRubric.evaluationInstructions = validatedRubricData.evaluationInstructions;
            confirmedRubric.status = 'CONFIRMED';
            confirmedRubric.confirmedBy = req.user._id;
            confirmedRubric.confirmedAt = new Date();
            await confirmedRubric.save();
        }

        let user = await userModel.findOne({ _id: req.user._id });
        user.roomsCreated.push(room._id);
        await user.save();

        res.status(201).json({ success: true, room: room, rubric: confirmedRubric });
    } catch (err) {
        logger.error("classroom.create.error", { error: err.message, stack: err.stack, requestId: req.id, userId: req.user?._id ? String(req.user._id) : null });
        res.status(500).json({ success: false, message: "Internal Server Error" });
    }
}

module.exports.openClassroom = async (req, res) => {
    try {
        let room = await roomModel.findOne({ _id: req.params.roomID });
        if (!room) return res.status(404).json({ success: false, message: "Room not found" });

        if (!isUserIdMatch(room.createdBy, req.user._id)) {
            return res.status(403).json({ success: false, message: "Unauthorized: You do not own this room" });
        }

        if (room.aiEvaluationEnabled && (room.rubricStatus !== 'CONFIRMED' || !room.activeRubricId)) {
            return res.status(400).json({
                success: false,
                message: "Confirm an evaluation rubric before opening an AI-enabled classroom."
            });
        }

        let code = uuidv4().slice(0, 6).toUpperCase();
        room.roomCode = code;
        room.status = "OPEN";
        room.participants = [];
        await room.save();

        res.status(200).json({ success: true, code: code });
    } catch (err) {
        logger.error("classroom.open.error", { error: err.message, stack: err.stack, requestId: req.id, userId: req.user?._id ? String(req.user._id) : null });
        res.status(500).json({ success: false, message: "Internal Server Error" });
    }
}

module.exports.closeClassroom = async (req, res) => {
    try {
        let room = await roomModel.findOne({ _id: req.params.roomID });
        if (!room) return res.status(404).json({ success: false, message: "Room not found" });

        if (!isUserIdMatch(room.createdBy, req.user._id)) {
            return res.status(403).json({ success: false, message: "Unauthorized: You do not own this room" });
        }

        room.roomCode = "";
        room.status = "CLOSED";
        room.participants = [];
        await room.save();

        res.status(200).json({ success: true, code: room.roomCode, message: "Room Closed Successfully" });
    } catch (err) {
        logger.error("classroom.close.error", { error: err.message, stack: err.stack, requestId: req.id, userId: req.user?._id ? String(req.user._id) : null });
        res.status(500).json({ success: false, message: "Internal Server Error" });
    }
}

module.exports.deleteClassroom = async (req, res) => {
    try {
        let roomID = req.params.roomID;
        let room = await roomModel.findById(roomID)
            .populate({
                path: "projects",
                populate: {
                    path: "reviews"
                }
            });

        if (!room) {
            return res.status(404).json({ success: false, message: "Room not found" });
        }

        if (!isUserIdMatch(room.createdBy, req.user._id)) {
            return res.status(403).json({ success: false, message: "Unauthorized: You do not own this room" });
        }

        // Delete reviews and projects in the room in bulk (fixing N+1)
        const projectIds = room.projects.map(p => p._id);
        const reviewIds = room.projects.flatMap(p => p.reviews.map(r => r._id));
        
        if (reviewIds.length > 0) {
            await reviewModel.deleteMany({ _id: { $in: reviewIds } });
        }
        if (projectIds.length > 0) {
            const submissions = await submissionVersionModel.find({ projectId: { $in: projectIds } }).lean();
            if (submissions.length > 0) {
                const uniqueFileIds = [...new Set(
                    submissions
                        .map((s) => s?.documentationPdf?.fileId)
                        .filter(Boolean)
                        .map(String)
                )];
                await Promise.all(uniqueFileIds.map((fileId) => deleteFile(fileId).catch(() => {})));
                await submissionVersionModel.deleteMany({ projectId: { $in: projectIds } });
            }
            const aiEvaluations = await aiEvaluationModel.find({ projectId: { $in: projectIds } }).lean();
            if (aiEvaluations.length > 0) {
                const aiPdfIds = aiEvaluations.map((ev) => ev?.reportPdf?.fileId).filter(Boolean);
                await Promise.all(aiPdfIds.map((fileId) => deleteFile(fileId).catch(() => {})));
                await aiEvaluationModel.deleteMany({ projectId: { $in: projectIds } });
            }
            await teacherEvaluationModel.deleteMany({ projectId: { $in: projectIds } });
            await projectModel.deleteMany({ _id: { $in: projectIds } });
        }

        const rubrics = await rubricModel.find({ roomId: room._id }).lean();
        if (rubrics.length > 0) {
            await Promise.all(
                rubrics.map((rubric) =>
                    rubric?.sourcePdf?.fileId ? deleteFile(rubric.sourcePdf.fileId).catch(() => {}) : Promise.resolve()
                )
            );
            await rubricModel.deleteMany({ roomId: room._id });
        }

        await roomModel.findByIdAndDelete(roomID);

        let user = await userModel.findById(req.user._id);
        if (user) {
            user.roomsCreated = user.roomsCreated.filter(rId => rId.toString() !== roomID.toString());
            await user.save();
        }

        res.status(200).json({ success: true, message: "Successfully deleted the classroom" });
    }
    catch (err) {
        logger.error("classroom.delete.error", { error: err.message, stack: err.stack, requestId: req.id, userId: req.user?._id ? String(req.user._id) : null });
        res.status(500).json({ success: false, message: "Internal Server Error" })
    }
}

module.exports.exportEvalutionToExcel = async (req, res) => {
    try {
        let room = await roomModel.findOne({ _id: req.params.roomID })
            .populate({
                path: 'projects',
                populate: {
                    path: 'student',
                    select: 'name usn'
                }
            }).lean();

        if (!room) {
            return res.status(404).json({ success: false, message: 'Room not found' });
        }

        if (!isUserIdMatch(room.createdBy, req.user._id)) {
            return res.status(403).json({ success: false, message: "Unauthorized: You do not own this room" });
        }

        const workbook = new ExcelJS.Workbook();
        const worksheet = workbook.addWorksheet('Guide Allotment');

        // 🔹 TITLE (merged)
        worksheet.mergeCells('A1:E1');
        worksheet.getCell('A1').value = `${room.roomName} Projects Evaluation (Sem: ${room.semester}, Sec: ${room.section})`;
        worksheet.getCell('A1').font = { bold: true, size: 16 };
        worksheet.getCell('A1').alignment = { horizontal: 'center' };

        // 🔹 HEADER
        const header = ["SI. No.", "USN", "Name of the Students", "Project Title", "Marks"];
        const headerRow = worksheet.addRow(header);

        headerRow.font = { bold: true };
        headerRow.alignment = { horizontal: 'center' };

        headerRow.eachCell(cell => {
            cell.border = {
                top: { style: 'thin' },
                left: { style: 'thin' },
                bottom: { style: 'thin' },
                right: { style: 'thin' }
            };
        });

        let rowIndex = 3;
        let serialNo = 1;

        room.projects.forEach(project => {

            const startRow = rowIndex;

            if (project.type === 'group') {

                const students = [
                    {
                        name: project.student?.name,
                        usn: project.student?.usn
                    },
                    ...(project.members || [])
                ];

                students.forEach((stu, i) => {
                    const row = worksheet.addRow([
                        i === 0 ? serialNo : "",
                        stu.usn || "N/A",
                        stu.name || "N/A",
                        i === 0 ? project.title : "",
                        i === 0 ? project.avgMarks : ""
                    ]);

                    row.eachCell(cell => {
                        cell.border = {
                            top: { style: 'thin' },
                            left: { style: 'thin' },
                            bottom: { style: 'thin' },
                            right: { style: 'thin' }
                        };
                    });

                    rowIndex++;
                });

                worksheet.mergeCells(`A${startRow}:A${rowIndex - 1}`);
                worksheet.mergeCells(`D${startRow}:D${rowIndex - 1}`);
                worksheet.mergeCells(`E${startRow}:E${rowIndex - 1}`);

                serialNo++;
            }

            else {
                const row = worksheet.addRow([
                    serialNo,
                    project.student?.usn || "N/A",
                    project.student?.name || "N/A",
                    project.title,
                    project.avgMarks
                ]);

                row.eachCell(cell => {
                    cell.border = {
                        top: { style: 'thin' },
                        left: { style: 'thin' },
                        bottom: { style: 'thin' },
                        right: { style: 'thin' }
                    };
                });

                rowIndex++;
                serialNo++;
            }
        });

        // 🔹 Column width
        worksheet.columns = [
            { width: 7 },
            { width: 15 },
            { width: 30 },
            { width: 30 },
            { width: 10 }
        ];

        worksheet.columns[0].alignment = { horizontal: 'center'};
        worksheet.columns[4].alignment = { horizontal: 'center'};

        // 🔹 Response
        res.setHeader(
            "Content-Type",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        );

        res.setHeader(
            "Content-Disposition",
            `attachment; filename=${room.roomName}_${room.semester}_${room.section}.xlsx`
        );

        await workbook.xlsx.write(res);
        res.end();

    } catch (err) {
        logger.error("classroom.export.error", { error: err.message, stack: err.stack, requestId: req.id, userId: req.user?._id ? String(req.user._id) : null });
        res.status(500).json({ success: false, message: 'Failed to download file' });
    }
};

// --- Student Services ---

module.exports.joinClassroom = async (req, res) => {
    try {
        const { roomCode } = req.params;

        if (!roomCode || roomCode.trim() === "") {
            return res.status(400).json({ success: false, message: "Room code is required" });
        }

        // Only find rooms that are currently OPEN, and ensure code is uppercase
        let room = await roomModel.findOne({ 
            roomCode: roomCode.trim().toUpperCase(), 
            status: "OPEN" 
        });

        if (room) {
            let isInsideRoom = room.participants.find(
                item => item.toString() === req.user._id.toString()
            )
            if (!isInsideRoom) {
                room.participants.push(req.user._id);
                await room.save();
            }

            return res.status(200).json({ success: true, message: "Joined the room", roomID: room._id });
        }

        res.status(404).json({ success: false, message: "Invalid or Closed Room Code" });
    } catch (err) {
        logger.error("classroom.join.error", { error: err.message, stack: err.stack, requestId: req.id, userId: req.user?._id ? String(req.user._id) : null });
        res.status(500).json({ success: false, message: "Internal Server Error" });
    }
}

module.exports.exitClassroom = async (req, res) => {
    try {
        let room = await roomModel.findById(req.params.roomID);

        if (!room)
            return res.status(404).json({ success: false, message: "Room not found" });

        room.participants = room.participants.filter(pId => pId.toString() !== req.user._id.toString());
        await room.save();

        res.status(200).json({ success: true, message: "Exited from Classroom" });
    } catch (err) {
        logger.error("classroom.exit.error", { error: err.message, stack: err.stack, requestId: req.id, userId: req.user?._id ? String(req.user._id) : null });
        res.status(500).json({ success: false, message: "Internal Server Error" });
    }
}

// --- Shared Services ---

module.exports.getClassroomData = async (req, res) => {
    try {
        let room = await roomModel.findOne({ _id: req.params.roomId })
            .populate({
                path: 'participants',
                select: 'name usn' // Only names and USNs
            })
            .populate({
                path: 'projects',
                select: 'title description student type members avgMarks submittedAt roomId githubUrl currentSubmissionVersion latestSubmissionId aiEvaluation teacherEvaluationSummary peerEvaluationSummary finalEvaluation',
                populate: [
                    {
                        path: 'student',
                        select: 'name usn'
                    },
                    {
                        path: 'latestSubmissionId',
                        select: 'version githubUrl documentationPdf.filename documentationPdf.sizeBytes documentationPdf.pageCount submittedAt'
                    }
                ]
            }).lean();

        if (!room) return res.status(404).json({ success: false, message: "Room not found" });

        if (!canAccessRoom(room, req.user)) {
            return res.status(403).json({ success: false, message: "Access denied" });
        }

        // Prevent leaking private AI/teacher/unpublished final marks of other students in StudentRoom
        const visibleProjects = req.user.role === 'admin'
            ? room.projects
            : (room.projects || []).map((proj) => {
                if (isProjectMember(proj, req.user._id)) {
                    const ownerCopy = { ...proj };
                    ownerCopy.finalEvaluation = sanitizeFinalEvaluationForStudent(ownerCopy.finalEvaluation);
                    if (ownerCopy.finalEvaluation.status !== 'PUBLISHED') {
                        delete ownerCopy.teacherEvaluationSummary;
                    }
                    return ownerCopy;
                }
                const sanitized = { ...proj };
                delete sanitized.aiEvaluation;
                delete sanitized.teacherEvaluationSummary;
                delete sanitized.finalEvaluation;
                return sanitized;
            });

        res.status(200).json({ success: true, room: { ...room, projects: visibleProjects }, projects: visibleProjects });
    } catch (err) {
        logger.error("classroom.get.error", { error: err.message, stack: err.stack, requestId: req.id, userId: req.user?._id ? String(req.user._id) : null });
        res.status(500).json({ success: false, message: "Internal Server Error" });
    }
}
