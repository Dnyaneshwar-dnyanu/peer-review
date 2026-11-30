const mongoose = require('mongoose');
const projectModel = require('../models/Projects');
const userModel = require('../models/User');
const roomModel = require('../models/Room');
const reviewModel = require('../models/Reviews');
const rubricModel = require('../models/Rubric');
const submissionVersionModel = require('../models/SubmissionVersion');
const aiEvaluationModel = require('../models/AIEvaluation');
const teacherEvaluationModel = require('../models/TeacherEvaluation');
const logger = require('../utils/logger');

const { isUserIdMatch, isProjectMember, canAccessRoom } = require('../utils/accessHelpers');
const { validateAndExtractPdf, PdfValidationError } = require('../services/pdfValidationService');
const { validateGitHubRepoUrl } = require('../services/githubValidationService');
const { uploadBuffer, openDownloadStream, getFileMetadata, deleteFile } = require('../services/storageService');
const { recalculatePeerAverage } = require('../services/peerReviewService');
const { recalculateFinalEvaluation, sanitizeFinalEvaluationForStudent } = require('../services/finalMarksService');

const getRoomForProject = (project) => {
    if (project?.roomId) {
        return roomModel.findById(project.roomId).select('roomName semester section maxMarks createdBy participants status aiEvaluationEnabled activeRubricId activeRubricVersion rubricStatus');
    }
    return roomModel.findOne({ projects: project._id || project }).select('roomName semester section maxMarks createdBy participants status aiEvaluationEnabled activeRubricId activeRubricVersion rubricStatus');
};

const parseMembersField = (members) => {
    if (Array.isArray(members)) return members;
    if (typeof members === 'string' && members.trim()) {
        try {
            const parsed = JSON.parse(members);
            return Array.isArray(parsed) ? parsed : [];
        } catch {
            return [];
        }
    }
    return [];
};

module.exports.getProjectInfo = async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.projectID)) {
            return res.status(400).json({ success: false, message: "Invalid project ID" });
        }

        let project = await projectModel.findOne({ _id: req.params.projectID })
            .populate({
                path: 'student',
                select: 'name usn'
            })
            .populate({
                path: 'reviews',
                populate: {
                    path: 'reviewerID',
                    select: 'name usn role'
                }
            })
            .populate('latestSubmissionId');
        
        if (!project) return res.status(404).json({ success: false, message: "Project not found" });

        const room = await getRoomForProject(project);
        const isOwnerOrMember = isProjectMember(project, req.user._id);

        if (room) {
            const allowed = canAccessRoom(room, req.user) || isOwnerOrMember;
            if (!allowed) {
                return res.status(403).json({ success: false, message: "Access denied" });
            }
        } else if (req.user.role !== 'admin' && !isOwnerOrMember) {
            return res.status(403).json({ success: false, message: "Access denied" });
        }

        const submissionVersions = await submissionVersionModel
            .find({ projectId: project._id })
            .sort({ version: -1 })
            .populate('submittedBy', 'name usn')
            .lean();

        const projectObj = project.toObject ? project.toObject() : { ...project };
        projectObj.reviews = (projectObj.reviews || []).filter(
            (rev) => !rev.status || rev.status === 'VALID'
        );

        if (req.user.role !== 'admin') {
            projectObj.finalEvaluation = sanitizeFinalEvaluationForStudent(projectObj.finalEvaluation);
            if (projectObj.finalEvaluation.status !== 'PUBLISHED') {
                delete projectObj.teacherEvaluationSummary;
            }
        }
        
        res.status(200).json({
            success: true,
            project: projectObj,
            room: room || null,
            submissionVersions
        });
    } catch (err) {
        logger.error("project.get-info.error", { error: err.message, stack: err.stack, requestId: req.id, userId: req.user?._id ? String(req.user._id) : null });
        res.status(500).json({ success: false, message: "Internal Server Error" });
    }
}

module.exports.addProject = async (req, res) => {
    let uploadedFileId = null;
    try {
        let { title, description, type, members, githubUrl } = req.body;

        if (req.user.role !== 'student') {
            return res.status(403).json({ success: false, message: "Only students can submit projects" });
        }

        if (!title || title.trim().length <= 3) {
            return res.status(400).json({ success: false, message: "Invalid project title" });
        }

        const room = await roomModel.findOne({ _id: req.params.roomID });
        if (!room) return res.status(404).json({ success: false, message: "Room not found" });

        if (room.status !== 'OPEN') {
            return res.status(400).json({ success: false, message: "Room is closed" });
        }

        const isParticipant = room.participants?.some(
            (participant) => participant.toString() === req.user._id.toString()
        );

        if (!isParticipant) {
            return res.status(403).json({ success: false, message: "Join the room before submitting" });
        }

        const membersList = parseMembersField(members);

        if (type === "group" && membersList.length === 0) {
            return res.status(400).json({ success: false, message: "Group members are required" });
        }

        const hasGithubInput = typeof githubUrl === 'string' && githubUrl.trim().length > 0;
        const hasPdfFile = Boolean(req.file);

        if (room.aiEvaluationEnabled) {
            if (!hasPdfFile) {
                return res.status(400).json({
                    success: false,
                    message: "Project documentation PDF is required for this classroom."
                });
            }
            if (!hasGithubInput) {
                return res.status(400).json({
                    success: false,
                    message: "Public GitHub repository URL is required for this classroom."
                });
            }
        }

        let validatedGithub = null;
        if (hasGithubInput) {
            const ghResult = validateGitHubRepoUrl(githubUrl);
            if (!ghResult.valid) {
                return res.status(400).json({ success: false, message: ghResult.error });
            }
            validatedGithub = ghResult;
        }

        let pdfInfo = null;
        let storedPdf = null;
        if (hasPdfFile) {
            pdfInfo = await validateAndExtractPdf(req.file);
            storedPdf = await uploadBuffer({
                buffer: req.file.buffer,
                filename: req.file.originalname,
                contentType: 'application/pdf',
                metadata: {
                    purpose: 'project_documentation',
                    roomId: String(room._id),
                    uploadedBy: String(req.user._id),
                    version: 1
                }
            });
            uploadedFileId = storedPdf.fileId;
        }

        const hasSubmissionArtifact = Boolean(storedPdf || validatedGithub);

        const projectPayload = {
            title: title.trim(),
            description,
            type,
            roomId: room._id,
            githubUrl: validatedGithub ? validatedGithub.canonicalUrl : '',
            currentSubmissionVersion: hasSubmissionArtifact ? 1 : 0,
            student: req.user._id
        };

        if (type === "group") {
            projectPayload.members = membersList;
        }

        const projectCreated = await projectModel.create(projectPayload);

        if (hasSubmissionArtifact) {
            const submission = await submissionVersionModel.create({
                projectId: projectCreated._id,
                roomId: room._id,
                version: 1,
                title: projectCreated.title,
                description: projectCreated.description || '',
                githubUrl: validatedGithub ? validatedGithub.canonicalUrl : '',
                githubOwner: validatedGithub ? validatedGithub.owner : '',
                githubRepo: validatedGithub ? validatedGithub.repo : '',
                documentationPdf: storedPdf
                    ? {
                        fileId: storedPdf.fileId,
                        filename: storedPdf.filename,
                        mimeType: storedPdf.mimeType,
                        sizeBytes: storedPdf.sizeBytes,
                        sha256: storedPdf.sha256,
                        pageCount: pdfInfo.pageCount,
                        extractedTextLength: pdfInfo.extractedText.length,
                        uploadedAt: new Date()
                    }
                    : {},
                submittedBy: req.user._id,
                submittedAt: new Date()
            });

            projectCreated.latestSubmissionId = submission._id;
            await projectCreated.save();
        }

        if (type === "group") {
            await Promise.all(membersList.map(async member => {
                let user = await userModel.findOne({ _id: member.id });
                if (user) {
                    user.projects.push(projectCreated._id);
                    await user.save();
                }
            }));
        }

        let user = await userModel.findOne({ _id: req.user._id });
        user.projects.push(projectCreated._id);
        await user.save();

        room.projects.push(projectCreated._id);
        await room.save();

        res.status(201).json({ success: true, project: projectCreated });
    } catch (err) {
        if (uploadedFileId) {
            await deleteFile(uploadedFileId).catch(() => {});
        }
        if (err instanceof PdfValidationError) {
            return res.status(err.statusCode).json({ success: false, code: err.code, message: err.message });
        }
        logger.error("project.add.error", { error: err.message, stack: err.stack, requestId: req.id, userId: req.user?._id ? String(req.user._id) : null });
        res.status(500).json({ success: false, message: "Internal Server Error" });
    }
}

module.exports.updateProjectSubmission = async (req, res) => {
    let uploadedFileId = null;
    try {
        if (req.user.role !== 'student') {
            return res.status(403).json({ success: false, message: "Only students can update project submissions" });
        }

        const { projectID } = req.params;
        if (!mongoose.Types.ObjectId.isValid(projectID)) {
            return res.status(400).json({ success: false, message: "Invalid project ID" });
        }

        const project = await projectModel.findById(projectID);
        if (!project) {
            return res.status(404).json({ success: false, message: "Project not found" });
        }

        if (!isProjectMember(project, req.user._id)) {
            return res.status(403).json({ success: false, message: "Unauthorized: You are not a member of this project" });
        }

        const room = await getRoomForProject(project);
        if (!room) {
            return res.status(404).json({ success: false, message: "Associated classroom not found" });
        }

        if (room.status !== 'OPEN') {
            return res.status(400).json({ success: false, message: "Classroom is closed. Submissions can no longer be updated." });
        }

        const previousVersion = project.latestSubmissionId
            ? await submissionVersionModel.findById(project.latestSubmissionId).lean()
            : await submissionVersionModel.findOne({ projectId: project._id }).sort({ version: -1 }).lean();

        const nextTitle = req.body.title !== undefined ? String(req.body.title).trim() : project.title;
        if (!nextTitle || nextTitle.length <= 3) {
            return res.status(400).json({ success: false, message: "Project title must be at least 4 characters" });
        }
        const nextDescription = req.body.description !== undefined ? String(req.body.description) : (project.description || '');

        let validatedGithub = null;
        if (req.body.githubUrl !== undefined) {
            const rawGithub = String(req.body.githubUrl).trim();
            if (rawGithub) {
                const ghResult = validateGitHubRepoUrl(rawGithub);
                if (!ghResult.valid) {
                    return res.status(400).json({ success: false, message: ghResult.error });
                }
                validatedGithub = ghResult;
            } else if (room.aiEvaluationEnabled) {
                return res.status(400).json({ success: false, message: "GitHub repository URL is required for this classroom." });
            }
        } else if (previousVersion?.githubUrl) {
            validatedGithub = {
                canonicalUrl: previousVersion.githubUrl,
                owner: previousVersion.githubOwner || '',
                repo: previousVersion.githubRepo || ''
            };
        } else if (project.githubUrl) {
            const ghResult = validateGitHubRepoUrl(project.githubUrl);
            if (ghResult.valid) validatedGithub = ghResult;
        }

        let documentationPdfMeta = previousVersion?.documentationPdf?.fileId
            ? { ...previousVersion.documentationPdf }
            : null;

        if (req.file) {
            const pdfInfo = await validateAndExtractPdf(req.file);
            const nextVerNumber = (project.currentSubmissionVersion || 0) + 1;
            const storedPdf = await uploadBuffer({
                buffer: req.file.buffer,
                filename: req.file.originalname,
                contentType: 'application/pdf',
                metadata: {
                    purpose: 'project_documentation',
                    roomId: String(room._id),
                    projectId: String(project._id),
                    uploadedBy: String(req.user._id),
                    version: nextVerNumber
                }
            });
            uploadedFileId = storedPdf.fileId;
            documentationPdfMeta = {
                fileId: storedPdf.fileId,
                filename: storedPdf.filename,
                mimeType: storedPdf.mimeType,
                sizeBytes: storedPdf.sizeBytes,
                sha256: storedPdf.sha256,
                pageCount: pdfInfo.pageCount,
                extractedTextLength: pdfInfo.extractedText.length,
                uploadedAt: new Date()
            };
        }

        if (room.aiEvaluationEnabled && (!documentationPdfMeta?.fileId || !validatedGithub?.canonicalUrl)) {
            if (uploadedFileId) await deleteFile(uploadedFileId).catch(() => {});
            return res.status(400).json({
                success: false,
                message: "Both documentation PDF and public GitHub URL are required for this classroom."
            });
        }

        if (!req.file && req.body.githubUrl === undefined && req.body.title === undefined && req.body.description === undefined) {
            return res.status(400).json({
                success: false,
                message: "Please provide a new documentation PDF or updated project details."
            });
        }

        const nextVersion = (project.currentSubmissionVersion || (previousVersion ? previousVersion.version : 0)) + 1;
        const newSubmission = await submissionVersionModel.create({
            projectId: project._id,
            roomId: room._id,
            version: nextVersion,
            title: nextTitle,
            description: nextDescription,
            githubUrl: validatedGithub ? validatedGithub.canonicalUrl : '',
            githubOwner: validatedGithub ? validatedGithub.owner : '',
            githubRepo: validatedGithub ? validatedGithub.repo : '',
            documentationPdf: documentationPdfMeta || {},
            submittedBy: req.user._id,
            submittedAt: new Date()
        });

        project.title = nextTitle;
        project.description = nextDescription;
        project.roomId = room._id;
        project.githubUrl = validatedGithub ? validatedGithub.canonicalUrl : '';
        project.currentSubmissionVersion = nextVersion;
        project.latestSubmissionId = newSubmission._id;
        project.submittedAt = newSubmission.submittedAt;
        await project.save();

        await recalculateFinalEvaluation(project._id, 'submission_updated');

        return res.status(200).json({
            success: true,
            message: `Submission updated to version ${nextVersion}.`,
            project,
            submission: newSubmission
        });
    } catch (err) {
        if (uploadedFileId) {
            await deleteFile(uploadedFileId).catch(() => {});
        }
        if (err instanceof PdfValidationError) {
            return res.status(err.statusCode).json({ success: false, code: err.code, message: err.message });
        }
        logger.error("project.submission.update.error", { error: err.message, stack: err.stack, requestId: req.id, userId: req.user?._id ? String(req.user._id) : null });
        return res.status(500).json({ success: false, message: "Failed to update project submission" });
    }
};

module.exports.getProjectSubmissions = async (req, res) => {
    try {
        const { projectID } = req.params;
        if (!mongoose.Types.ObjectId.isValid(projectID)) {
            return res.status(400).json({ success: false, message: "Invalid project ID" });
        }

        const project = await projectModel.findById(projectID).lean();
        if (!project) return res.status(404).json({ success: false, message: "Project not found" });

        const room = await getRoomForProject(project);
        const isOwnerOrMember = isProjectMember(project, req.user._id);

        if (room) {
            const allowed = canAccessRoom(room, req.user) || isOwnerOrMember;
            if (!allowed) {
                return res.status(403).json({ success: false, message: "Access denied" });
            }
        } else if (req.user.role !== 'admin' && !isOwnerOrMember) {
            return res.status(403).json({ success: false, message: "Access denied" });
        }

        const submissions = await submissionVersionModel
            .find({ projectId: project._id })
            .sort({ version: -1 })
            .populate('submittedBy', 'name usn')
            .lean();

        return res.status(200).json({
            success: true,
            currentSubmissionVersion: project.currentSubmissionVersion || 0,
            submissions
        });
    } catch (err) {
        logger.error("project.submissions.list.error", { error: err.message, stack: err.stack, requestId: req.id, userId: req.user?._id ? String(req.user._id) : null });
        return res.status(500).json({ success: false, message: "Failed to load submission history" });
    }
};

module.exports.downloadSubmissionPdf = async (req, res) => {
    try {
        const { projectID, version } = req.params;
        if (!mongoose.Types.ObjectId.isValid(projectID)) {
            return res.status(400).json({ success: false, message: "Invalid project ID" });
        }

        const project = await projectModel.findById(projectID).lean();
        if (!project) return res.status(404).json({ success: false, message: "Project not found" });

        const room = await getRoomForProject(project);
        const isOwnerOrMember = isProjectMember(project, req.user._id);

        if (room) {
            const allowed = canAccessRoom(room, req.user) || isOwnerOrMember;
            if (!allowed) {
                return res.status(403).json({ success: false, message: "Access denied" });
            }
        } else if (req.user.role !== 'admin' && !isOwnerOrMember) {
            return res.status(403).json({ success: false, message: "Access denied" });
        }

        const targetVersion = version === 'latest'
            ? (project.currentSubmissionVersion || 1)
            : Number(version);

        if (!Number.isInteger(targetVersion) || targetVersion < 1) {
            return res.status(400).json({ success: false, message: "Invalid submission version" });
        }

        const submission = await submissionVersionModel
            .findOne({ projectId: project._id, version: targetVersion })
            .lean();

        if (!submission || !submission.documentationPdf?.fileId) {
            return res.status(404).json({ success: false, message: "Documentation PDF not found for this version" });
        }

        const fileMeta = await getFileMetadata(submission.documentationPdf.fileId);
        if (!fileMeta) {
            return res.status(404).json({ success: false, message: "Documentation PDF file is missing" });
        }

        const dispositionType = req.query.download === '1' ? 'attachment' : 'inline';
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader(
            'Content-Disposition',
            `${dispositionType}; filename="${submission.documentationPdf.filename || `project-v${targetVersion}.pdf`}"`
        );

        const stream = openDownloadStream(submission.documentationPdf.fileId);
        stream.on('error', (streamErr) => {
            logger.error('project.submission.pdf-stream-error', { error: streamErr.message, requestId: req.id });
            if (!res.headersSent) {
                res.status(500).json({ success: false, message: "Failed to stream PDF" });
            }
        });
        return stream.pipe(res);
    } catch (err) {
        logger.error("project.submission.pdf-download.error", { error: err.message, stack: err.stack, requestId: req.id, userId: req.user?._id ? String(req.user._id) : null });
        return res.status(500).json({ success: false, message: "Failed to download documentation PDF" });
    }
};

module.exports.getProjects = async (req, res) => {
    try {
        let room = await roomModel
            .findOne({ _id: req.params.roomID })
            .populate('projects')
            .populate('projects.student');

        if (!room) return res.status(404).json({ success: false, message: "Room not found" });

        const allowedByRoom = canAccessRoom(room, req.user);
        const allowedByProject = room.projects?.some((project) =>
            isProjectMember(project, req.user._id)
        );

        if (!allowedByRoom && !allowedByProject) {
            return res.status(403).json({ success: false, message: "Access denied" });
        }

        res.status(200).json({ success: true, projects: room.projects });
    } catch (err) {
        logger.error("project.list.error", { error: err.message, stack: err.stack, requestId: req.id, userId: req.user?._id ? String(req.user._id) : null });
        res.status(500).json({ success: false, message: "Internal Server Error" });
    }
}

module.exports.getProjectRubric = async (req, res) => {
    try {
        const { projectID } = req.params;
        if (!mongoose.Types.ObjectId.isValid(projectID)) {
            return res.status(400).json({ success: false, message: "Invalid project ID" });
        }

        const project = await projectModel.findById(projectID).lean();
        if (!project) return res.status(404).json({ success: false, message: "Project not found" });

        const room = await getRoomForProject(project);
        const isOwnerOrMember = isProjectMember(project, req.user._id);

        if (room) {
            const allowed = canAccessRoom(room, req.user) || isOwnerOrMember;
            if (!allowed) {
                return res.status(403).json({ success: false, message: "Access denied" });
            }
        } else if (req.user.role !== 'admin' && !isOwnerOrMember) {
            return res.status(403).json({ success: false, message: "Access denied" });
        }

        if (!room?.activeRubricId || room.rubricStatus !== 'CONFIRMED') {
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
        logger.error("project.rubric.get.error", { error: err.message, stack: err.stack, requestId: req.id, userId: req.user?._id ? String(req.user._id) : null });
        return res.status(500).json({ success: false, message: "Failed to fetch project evaluation criteria" });
    }
};

module.exports.addReviewToProject = async (req, res) => {
    try {
        if (req.user.role !== 'student') {
            return res.status(403).json({
                success: false,
                message: "Only students can submit peer reviews. Teachers should use Teacher Evaluation."
            });
        }

        let user = await userModel.findOne({ _id: req.user._id });
        let isOwnProject = user.projects.some(
            project => project.toString() === req.params.projectID.toString()
        );

        let project = await projectModel.findOne({ _id: req.params.projectID });
        if (!project) return res.status(404).json({ success: false, message: "Project not found" });

        const isOwnerOrMember = isProjectMember(project, req.user._id);
        if (isOwnProject || isOwnerOrMember) {
            return res.status(400).json({ success: false, message: "You cannot review your own project" });
        }

        const room = await getRoomForProject(project);

        if (room) {
            const allowed = canAccessRoom(room, req.user);
            if (!allowed) {
                return res.status(403).json({ success: false, message: "Access denied" });
            }

            if (room.status !== 'OPEN') {
                return res.status(400).json({ success: false, message: "Room is closed" });
            }
        } else {
            return res.status(403).json({ success: false, message: "Access denied" });
        }

        let isItSecondTime = await reviewModel.findOne({ reviewerID: req.user._id, projectID: project._id });
        if (isItSecondTime) {
            return res.status(400).json({ success: false, message: "You have already submitted feedback" });
        }

        const activeRubric =
            room.activeRubricId && room.rubricStatus === 'CONFIRMED'
                ? await rubricModel.findById(room.activeRubricId).lean()
                : null;

        const comment = String(req.body.comment || '');
        let marksValue = 0;
        let totalMaxMarks = typeof room.maxMarks === 'number' && room.maxMarks > 0 ? room.maxMarks : 100;
        let validatedCriteriaMarks = [];

        if (activeRubric && activeRubric.criteria?.length > 0) {
            const incoming = req.body.criteriaMarks;
            if (!Array.isArray(incoming) || incoming.length !== activeRubric.criteria.length) {
                return res.status(400).json({
                    success: false,
                    message: `Criterion-wise marks are required for all ${activeRubric.criteria.length} evaluation criteria.`
                });
            }

            const incomingByName = new Map();
            for (const entry of incoming) {
                const key = String(entry?.criterionName || '').trim().toLowerCase();
                if (!key) {
                    return res.status(400).json({ success: false, message: "Each criterion must include criterionName." });
                }
                if (incomingByName.has(key)) {
                    return res.status(400).json({ success: false, message: `Duplicate criterion "${entry.criterionName}".` });
                }
                incomingByName.set(key, entry);
            }

            for (const rubricCrit of [...activeRubric.criteria].sort((a, b) => a.order - b.order)) {
                const entry = incomingByName.get(String(rubricCrit.name).trim().toLowerCase());
                if (!entry) {
                    return res.status(400).json({
                        success: false,
                        message: `Missing marks for criterion "${rubricCrit.name}".`
                    });
                }
                const awarded = Number(entry.awardedMarks);
                if (entry.awardedMarks === '' || entry.awardedMarks === null || entry.awardedMarks === undefined || !Number.isFinite(awarded)) {
                    return res.status(400).json({
                        success: false,
                        message: `Numeric marks are required for "${rubricCrit.name}".`
                    });
                }
                if (awarded < 0 || awarded > rubricCrit.maxMarks) {
                    return res.status(400).json({
                        success: false,
                        message: `Marks for "${rubricCrit.name}" must be between 0 and ${rubricCrit.maxMarks}.`
                    });
                }

                const roundedAwarded = Math.round(awarded * 100) / 100;
                marksValue += roundedAwarded;
                validatedCriteriaMarks.push({
                    criterionName: rubricCrit.name,
                    maxMarks: rubricCrit.maxMarks,
                    awardedMarks: roundedAwarded,
                    comment: String(entry.comment || '').trim()
                });
            }

            marksValue = Math.round(marksValue * 100) / 100;
            totalMaxMarks = activeRubric.totalMaxMarks;
        } else {
            let { marks } = req.body;
            if (marks === undefined || marks === null || marks === '') {
                return res.status(400).json({ success: false, message: "Marks are required" });
            }

            marksValue = Number(marks);
            if (Number.isNaN(marksValue)) {
                return res.status(400).json({ success: false, message: "Marks must be a number" });
            }

            if (room && typeof room.maxMarks === 'number') {
                if (marksValue < 0 || marksValue > room.maxMarks) {
                    return res.status(400).json({ success: false, message: `Marks must be between 0 and ${room.maxMarks}` });
                }
            }
        }

        const normalizedMarks = totalMaxMarks > 0 ? (marksValue / totalMaxMarks) * 100 : marksValue;

        let reviewAdded = await reviewModel.create({
            projectID: req.params.projectID,
            reviewerID: req.user._id,
            reviewerRole: 'student',
            rubricId: activeRubric ? activeRubric._id : null,
            rubricVersion: activeRubric ? activeRubric.version : null,
            submissionVersion: project.currentSubmissionVersion || 0,
            criteriaMarks: validatedCriteriaMarks,
            marks: marksValue,
            totalMaxMarks,
            normalizedMarks,
            comment,
            status: 'VALID'
        });

        project.reviews.push(reviewAdded._id);
        await project.save();

        if (activeRubric) {
            await rubricModel.updateOne({ _id: activeRubric._id }, { $set: { usedInEvaluations: true } });
        }

        const peerEvaluationSummary = await recalculatePeerAverage(project._id);
        await recalculateFinalEvaluation(project._id, 'peer_review_added');

        res.status(200).json({
            success: true,
            message: "Review added successfully!",
            peerEvaluationSummary
        });
    } catch (err) {
        logger.error("project.add-review.error", { error: err.message, stack: err.stack, requestId: req.id, userId: req.user?._id ? String(req.user._id) : null });
        res.status(500).json({ success: false, message: "Internal Server Error" });
    }
};

module.exports.updatePeerReviewStatus = async (req, res) => {
    try {
        const { projectID, reviewID } = req.params;
        const nextStatus = String(req.body.status || '').trim().toUpperCase();

        if (!['VALID', 'INVALID', 'DELETED'].includes(nextStatus)) {
            return res.status(400).json({ success: false, message: "Status must be VALID, INVALID, or DELETED." });
        }

        const project = await projectModel.findById(projectID).lean();
        if (!project) return res.status(404).json({ success: false, message: "Project not found" });

        const room = await getRoomForProject(project);
        if (!room || !isUserIdMatch(room.createdBy, req.user._id)) {
            return res.status(403).json({ success: false, message: "Unauthorized: You do not own this classroom" });
        }

        const review = await reviewModel.findOneAndUpdate(
            { _id: reviewID, projectID: project._id },
            { $set: { status: nextStatus } },
            { new: true }
        );

        if (!review) {
            return res.status(404).json({ success: false, message: "Review not found" });
        }

        const peerEvaluationSummary = await recalculatePeerAverage(project._id);
        await recalculateFinalEvaluation(project._id, 'peer_review_status_updated');

        return res.status(200).json({
            success: true,
            message: `Review marked as ${nextStatus}.`,
            review,
            peerEvaluationSummary
        });
    } catch (err) {
        logger.error("project.review-status-update.error", { error: err.message, stack: err.stack, requestId: req.id, userId: req.user?._id ? String(req.user._id) : null });
        return res.status(500).json({ success: false, message: "Failed to update review status" });
    }
};

module.exports.getReviews = async (req, res) => {
    try {
        let project = await projectModel.findOne({ _id: req.params.projectID }).populate({
            path: 'reviews',
            populate: {
                path: 'reviewerID',
                select: 'name usn role'
            }
        });
        if (!project) return res.status(404).json({ success: false, message: "Project not found" });

        const room = await getRoomForProject(project);
        const isOwnerOrMember = isProjectMember(project, req.user._id);

        if (room) {
            const allowed = canAccessRoom(room, req.user) || isOwnerOrMember;
            if (!allowed) {
                return res.status(403).json({ success: false, message: "Access denied" });
            }
        } else if (req.user.role !== 'admin' && !isOwnerOrMember) {
            return res.status(403).json({ success: false, message: "Access denied" });
        }

        const validReviews = (project.reviews || []).filter(
            (rev) =>
                (!rev.status || rev.status === 'VALID') &&
                (!rev.reviewerRole || rev.reviewerRole === 'student') &&
                (!rev.reviewerID?.role || rev.reviewerID.role === 'student')
        );

        res.status(200).json({
            success: true,
            avgMarks: project.avgMarks,
            peerEvaluationSummary: project.peerEvaluationSummary || {
                validReviewCount: validReviews.length,
                peerAvgRawMarks: validReviews.length > 0 ? project.avgMarks : null,
                peerAvgNormalizedMarks: null
            },
            reviews: validReviews
        });
    } catch (err) {
        logger.error("project.get-reviews.error", { error: err.message, stack: err.stack, requestId: req.id, userId: req.user?._id ? String(req.user._id) : null });
        res.status(500).json({ success: false, message: "Internal Server Error" });
    }
}

module.exports.getReviewStatus = async (req, res) => {
    try {
        let projectId = req.params.projectId;
        let project = await projectModel.findOne({ _id: projectId });

        if (!project) return res.status(404).json({ success: false, message: "Project not found" });

        const room = await getRoomForProject(project._id);
        const isOwnerOrMember = isProjectMember(project, req.user._id);

        if (room) {
            const allowed = canAccessRoom(room, req.user) || isOwnerOrMember;
            if (!allowed) {
                return res.status(403).json({ success: false, message: "Access denied" });
            }
        } else if (req.user.role !== 'admin' && !isOwnerOrMember) {
            return res.status(403).json({ success: false, message: "Access denied" });
        }

        const review = await reviewModel.findOne({
            projectID: projectId, reviewerID: req.user._id
        });
        res.status(200).json({ success: true, status: review ? true : false });
    } catch (err) {
        logger.error("project.review-status.error", { error: err.message, stack: err.stack, requestId: req.id, userId: req.user?._id ? String(req.user._id) : null });
        res.status(500).json({ success: false, message: "Internal Server Error" });
    }
}

module.exports.updateProject = async (req, res) => {
    try {
        let { title, description } = req.body;

        // Strict Admin Check
        if (req.user.role !== 'admin') {
            return res.status(403).json({
                success: false,
                message: "Only admin can update projects"
            });
        }

        let project = await projectModel.findById(req.params.projectID);
        if (!project) return res.status(404).json({ success: false, message: "Project not found" });

        const room = await getRoomForProject(project._id);
        if (room && !isUserIdMatch(room.createdBy, req.user._id)) {
            return res.status(403).json({ success: false, message: "Unauthorized: You do not own this room" });
        }

        project.title = title;
        project.description = description;
        await project.save();

        res.status(200).json({ success: true, message: "Project details updated successfully!" });
    } catch (err) {
        logger.error("project.update.error", { error: err.message, stack: err.stack, requestId: req.id, userId: req.user?._id ? String(req.user._id) : null });
        res.status(500).json({ success: false, message: "Internal Server Error" });
    }
}

module.exports.deleteProject = async (req, res) => {
    try {
        let project = await projectModel.findById(req.params.projectID).populate("reviews");
        if (!project) {
            return res.status(404).json({ success: false, message: "Project not found" });
        }

        const room = await roomModel.findOne({ projects: project._id });

        // Business Rule Check for Students
        if (req.user.role === 'student' && room) {
            return res.status(403).json({
                success: false,
                message: "Project cannot be deleted while room is active"
            });
        }

        if (req.user.role === 'admin' && room && !isUserIdMatch(room.createdBy, req.user._id)) {
            return res.status(403).json({ success: false, message: "Unauthorized" });
        }

        // Deletion access check (student can delete if not in room and they own it, or admin)
        if (req.user.role !== 'admin' && project.student.toString() !== req.user._id.toString()) {
            return res.status(403).json({ success: false, message: "Unauthorized" });
        }

        // If in a room, remove reference (only reached if admin or if student AND not blocked above)
        if (room) {
            room.projects = room.projects.filter(pId => pId.toString() !== project._id.toString());
            await room.save();
        }

        let user = await userModel.findById(project.student);
        if (user) {
            user.projects = user.projects.filter(pId => pId.toString() !== project._id.toString());
            await user.save();
        }

        if (project.type === 'group') {
            await Promise.all(project.members.map(async m => {
                let member = await userModel.findById(m.id);
                if (member) {
                    member.projects = member.projects.filter(pId => pId.toString() !== project._id.toString());
                    await member.save();
                }
            }));
        }

        await reviewModel.deleteMany({
            _id: { $in: project.reviews.map(r => r._id) }
        });

        const submissions = await submissionVersionModel.find({ projectId: project._id }).lean();
        if (submissions.length > 0) {
            const uniqueFileIds = [...new Set(
                submissions
                    .map((s) => s?.documentationPdf?.fileId)
                    .filter(Boolean)
                    .map(String)
            )];
            await Promise.all(uniqueFileIds.map((fileId) => deleteFile(fileId).catch(() => {})));
            await submissionVersionModel.deleteMany({ projectId: project._id });
        }

        const aiEvaluations = await aiEvaluationModel.find({ projectId: project._id }).lean();
        if (aiEvaluations.length > 0) {
            const aiPdfIds = aiEvaluations.map((ev) => ev?.reportPdf?.fileId).filter(Boolean);
            await Promise.all(aiPdfIds.map((fileId) => deleteFile(fileId).catch(() => {})));
            await aiEvaluationModel.deleteMany({ projectId: project._id });
        }

        await teacherEvaluationModel.deleteMany({ projectId: project._id });

        await projectModel.deleteOne({ _id: project._id });

        res.status(200).json({ success: true, message: "Successfully Deleted Project!" });

    } catch (err) {
        logger.error("project.delete.error", { error: err.message, stack: err.stack, requestId: req.id, userId: req.user?._id ? String(req.user._id) : null });
        res.status(500).json({ success: false, message: "Failed to delete the project" });
    }
}
