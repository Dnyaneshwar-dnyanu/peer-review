const PDFDocument = require('pdfkit');
const { uploadBuffer, getFileMetadata } = require('./storageService');
const aiEvaluationModel = require('../models/AIEvaluation');

const DISCLAIMER_TEXT =
    'AI-generated evaluation. Marks and feedback are suggestions and must be reviewed by the teacher.';

const COLORS = {
    primary: '#312e81',
    accent: '#4f46e5',
    text: '#1f2937',
    muted: '#4b5563',
    border: '#d1d5db',
    surface: '#f3f4f6',
    warnBg: '#fef3c7',
    warnBorder: '#f59e0b',
    warnText: '#92400e',
    tableHeaderBg: '#eef2ff'
};

const ensureSpace = (doc, neededHeight) => {
    const bottomLimit = doc.page.height - doc.page.margins.bottom - 28;
    if (doc.y + neededHeight > bottomLimit) {
        doc.addPage();
    }
};

const drawSectionHeading = (doc, title) => {
    ensureSpace(doc, 38);
    doc.moveDown(0.5);
    doc
        .font('Helvetica-Bold')
        .fontSize(12.5)
        .fillColor(COLORS.primary)
        .text(title);
    const lineY = doc.y + 2;
    doc
        .strokeColor(COLORS.accent)
        .lineWidth(1)
        .moveTo(doc.page.margins.left, lineY)
        .lineTo(doc.page.width - doc.page.margins.right, lineY)
        .stroke();
    doc.moveDown(0.4);
};

const drawParagraphSection = (doc, title, body) => {
    drawSectionHeading(doc, title);
    const text = String(body || 'Not provided.').trim();
    doc
        .font('Helvetica')
        .fontSize(10)
        .fillColor(COLORS.text)
        .text(text, { align: 'left', lineGap: 2 });
};

const drawBulletSection = (doc, title, items) => {
    drawSectionHeading(doc, title);
    const list = Array.isArray(items) && items.length > 0 ? items : ['None noted.'];
    doc.font('Helvetica').fontSize(10).fillColor(COLORS.text);
    for (const item of list) {
        ensureSpace(doc, 18);
        doc.text(`• ${String(item).trim()}`, { indent: 10, lineGap: 2 });
    }
};

const drawCriteriaTable = (doc, criteriaEvaluations, totalAwarded, totalMax) => {
    drawSectionHeading(doc, 'Criterion-Wise Marks Summary');

    const startX = doc.page.margins.left;
    const usableWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
    const colWidths = [
        Math.round(usableWidth * 0.44),
        Math.round(usableWidth * 0.16),
        Math.round(usableWidth * 0.16),
        usableWidth -
            Math.round(usableWidth * 0.44) -
            Math.round(usableWidth * 0.16) * 2
    ];

    const drawRow = (cells, { isHeader = false, isTotal = false, rowIndex = 0 } = {}) => {
        doc.font(isHeader || isTotal ? 'Helvetica-Bold' : 'Helvetica').fontSize(9.5);
        const cellHeights = cells.map((cell, idx) =>
            doc.heightOfString(String(cell), { width: colWidths[idx] - 12 })
        );
        const rowHeight = Math.max(...cellHeights, 14) + 10;

        ensureSpace(doc, rowHeight + 4);
        const y = doc.y;

        const bgColor = isHeader
            ? COLORS.tableHeaderBg
            : isTotal
            ? COLORS.surface
            : rowIndex % 2 === 1
            ? '#fafafa'
            : '#ffffff';

        doc.save();
        doc.rect(startX, y, usableWidth, rowHeight).fill(bgColor);
        doc.restore();

        doc
            .rect(startX, y, usableWidth, rowHeight)
            .strokeColor(COLORS.border)
            .lineWidth(0.6)
            .stroke();

        let x = startX;
        cells.forEach((cell, idx) => {
            if (idx > 0) {
                doc
                    .moveTo(x, y)
                    .lineTo(x, y + rowHeight)
                    .strokeColor(COLORS.border)
                    .lineWidth(0.5)
                    .stroke();
            }
            doc
                .fillColor(isHeader || isTotal ? COLORS.primary : COLORS.text)
                .text(String(cell), x + 6, y + 5, {
                    width: colWidths[idx] - 12,
                    align: idx === 1 || idx === 2 ? 'center' : 'left'
                });
            x += colWidths[idx];
        });

        doc.y = y + rowHeight;
        doc.x = startX;
    };

    drawRow(['Criterion', 'Awarded', 'Max Marks', 'Confidence'], { isHeader: true });

    (criteriaEvaluations || []).forEach((item, idx) => {
        drawRow(
            [
                item.criterionName,
                item.awardedMarks,
                item.maxMarks,
                item.confidence || 'MEDIUM'
            ],
            { rowIndex: idx }
        );
    });

    drawRow(['Total AI Marks', totalAwarded ?? 0, totalMax ?? 0, '—'], { isTotal: true });
};

/**
 * Generate a formatted multi-page PDF buffer for a completed AI evaluation report.
 */
const generateAIEvaluationPdfBuffer = async ({ evaluation, project, room }) => {
    const doc = new PDFDocument({
        size: 'A4',
        margin: 45,
        bufferPages: true,
        info: {
            Title: `AI Evaluation Report - ${project?.title || 'Project'}`,
            Author: 'PeerReview System'
        }
    });

    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));

    const left = doc.page.margins.left;
    const width = doc.page.width - doc.page.margins.left - doc.page.margins.right;

    // 1. Header Banner (App name + report title)
    doc.save();
    doc.rect(left, doc.y, width, 58).fill(COLORS.primary);
    doc.restore();

    const bannerTop = doc.y;
    doc
        .font('Helvetica-Bold')
        .fontSize(17)
        .fillColor('#ffffff')
        .text('PeerReview — AI-Assisted Project Evaluation Report', left + 14, bannerTop + 12, {
            width: width - 28
        });
    doc
        .font('Helvetica')
        .fontSize(9.5)
        .fillColor('#e0e7ff')
        .text(
            `Model: ${evaluation?.modelName || 'Gemini Flash'}  |  Submission v${evaluation?.submissionVersion || 1}  |  Rubric v${evaluation?.rubricVersion || 1}`,
            left + 14,
            bannerTop + 36,
            { width: width - 28 }
        );

    doc.y = bannerTop + 68;
    doc.x = left;

    // Disclaimer box
    doc.save();
    doc.rect(left, doc.y, width, 30).fill(COLORS.warnBg);
    doc.restore();
    doc
        .rect(left, doc.y, width, 30)
        .strokeColor(COLORS.warnBorder)
        .lineWidth(0.8)
        .stroke();
    doc
        .font('Helvetica-Bold')
        .fontSize(9)
        .fillColor(COLORS.warnText)
        .text(`DISCLAIMER: ${DISCLAIMER_TEXT}`, left + 10, doc.y + 9, { width: width - 20 });

    doc.y += 38;
    doc.x = left;

    // 2-6. Student, Classroom, Project, Submission Version, Evaluation Date
    const evalDate = evaluation?.completedAt
        ? new Date(evaluation.completedAt).toLocaleString()
        : new Date().toLocaleString();

    const studentName = project?.student?.name || 'N/A';
    const studentUsn = project?.student?.usn || 'N/A';
    const teamMembers =
        project?.type === 'group' && Array.isArray(project?.members) && project.members.length > 0
            ? project.members.map((m) => `${m.name} (${m.usn})`).join(', ')
            : null;

    const classroomLabel = room
        ? `${room.roomName} (Sem: ${room.semester || '-'}, Sec: ${room.section || '-'})`
        : 'N/A';

    const metadataLines = [
        `Project Title: ${project?.title || 'N/A'}`,
        `Student: ${studentName} (${studentUsn})`,
        ...(teamMembers ? [`Team Members: ${teamMembers}`] : []),
        `Classroom: ${classroomLabel}`,
        `Submission Version: v${evaluation?.submissionVersion || 1}`,
        `Evaluation Date: ${evalDate}`,
        ...(project?.githubUrl ? [`GitHub Repository: ${project.githubUrl}`] : [])
    ];

    doc.font('Helvetica').fontSize(9.5);
    const metaHeight =
        metadataLines.reduce(
            (acc, line) => acc + doc.heightOfString(line, { width: width - 20 }) + 3,
            14
        );

    ensureSpace(doc, metaHeight);
    const metaTop = doc.y;
    doc.save();
    doc.rect(left, metaTop, width, metaHeight).fill(COLORS.surface);
    doc.restore();
    doc
        .rect(left, metaTop, width, metaHeight)
        .strokeColor(COLORS.border)
        .lineWidth(0.6)
        .stroke();

    let cursorY = metaTop + 8;
    for (const line of metadataLines) {
        const [label, ...rest] = line.split(': ');
        doc.font('Helvetica-Bold').fillColor(COLORS.primary).text(`${label}: `, left + 10, cursorY, {
            continued: true,
            width: width - 20
        });
        doc.font('Helvetica').fillColor(COLORS.text).text(rest.join(': '), {
            width: width - 20
        });
        cursorY = doc.y + 2;
    }

    doc.y = metaTop + metaHeight + 10;
    doc.x = left;

    // 18. Total AI Marks Highlight
    const normalizedScore =
        evaluation?.normalizedMarks != null
            ? Number(evaluation.normalizedMarks).toFixed(2)
            : '0.00';

    ensureSpace(doc, 38);
    const scoreBoxTop = doc.y;
    doc.save();
    doc.rect(left, scoreBoxTop, width, 32).fill(COLORS.tableHeaderBg);
    doc.restore();
    doc
        .rect(left, scoreBoxTop, width, 32)
        .strokeColor(COLORS.accent)
        .lineWidth(0.8)
        .stroke();
    doc
        .font('Helvetica-Bold')
        .fontSize(11)
        .fillColor(COLORS.primary)
        .text(
            `Total AI Marks: ${evaluation?.totalAwardedMarks ?? 0} / ${evaluation?.totalMaxMarks ?? 0}   |   Normalized Score: ${normalizedScore} / 100`,
            left + 12,
            scoreBoxTop + 10,
            { width: width - 24, align: 'center' }
        );
    doc.y = scoreBoxTop + 42;
    doc.x = left;

    const report = evaluation?.report || {};

    // 7-10. Analyses & Technologies Used
    drawParagraphSection(doc, 'Problem Statement Analysis', report.problemStatementAnalysis);
    drawParagraphSection(doc, 'Proposed Solution Analysis', report.proposedSolutionAnalysis);
    drawParagraphSection(
        doc,
        'Technical Implementation Analysis',
        `${report.technicalImplementationAnalysis || ''}\n\nArchitecture & Design: ${report.architectureAndDesignAnalysis || 'N/A'}`.trim()
    );
    drawParagraphSection(
        doc,
        'Technologies Used',
        Array.isArray(report.technologiesUsed) && report.technologiesUsed.length > 0
            ? report.technologiesUsed.join(', ')
            : 'Not identified.'
    );

    // 11. Criterion-wise marks table
    drawCriteriaTable(
        doc,
        report.criteriaEvaluations,
        evaluation?.totalAwardedMarks,
        evaluation?.totalMaxMarks
    );

    // 12-13. Reasoning and Supporting Evidence per criterion
    drawSectionHeading(doc, 'Criterion-Wise Reasoning & Supporting Evidence');
    (report.criteriaEvaluations || []).forEach((item, idx) => {
        ensureSpace(doc, 65);
        doc
            .font('Helvetica-Bold')
            .fontSize(10)
            .fillColor(COLORS.primary)
            .text(
                `${idx + 1}. ${item.criterionName} — ${item.awardedMarks} / ${item.maxMarks} (${item.confidence || 'MEDIUM'})`
            );
        doc
            .font('Helvetica')
            .fontSize(9.5)
            .fillColor(COLORS.text)
            .text(`Reasoning: ${item.reason}`, { indent: 10, lineGap: 2 });
        doc
            .font('Helvetica-Oblique')
            .fontSize(9.5)
            .fillColor(COLORS.muted)
            .text(`Supporting Evidence: ${item.evidence}`, { indent: 10, lineGap: 2 });
        doc.moveDown(0.4);
    });

    // 14-17. Strengths, Weaknesses, Suggestions, Overall Assessment
    drawBulletSection(doc, 'Strengths', report.strengths);
    drawBulletSection(doc, 'Weaknesses', report.weaknesses);
    drawBulletSection(doc, 'Suggestions for Improvement', report.suggestions);
    drawParagraphSection(doc, 'Overall Assessment', report.overallAssessment);

    // Repeat disclaimer + page numbers in footer
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
        doc.switchToPage(i);
        const footerY = doc.page.height - doc.page.margins.bottom + 8;
        doc
            .font('Helvetica')
            .fontSize(8)
            .fillColor(COLORS.muted)
            .text(DISCLAIMER_TEXT, left, footerY, { width: width - 70, align: 'left' });
        doc.text(`Page ${i + 1} of ${range.count}`, left + width - 70, footerY, {
            width: 70,
            align: 'right'
        });
    }

    const done = new Promise((resolve, reject) => {
        doc.on('end', () => resolve(Buffer.concat(chunks)));
        doc.on('error', reject);
    });
    doc.end();

    return done;
};

/**
 * Generate and store the AI evaluation PDF in GridFS, caching its reference on the AIEvaluation record.
 */
const ensureAndStoreAIEvaluationPdf = async ({ evaluation, project, room }) => {
    if (evaluation?.reportPdf?.fileId) {
        const existing = await getFileMetadata(evaluation.reportPdf.fileId);
        if (existing) {
            return evaluation.reportPdf;
        }
    }

    const pdfBuffer = await generateAIEvaluationPdfBuffer({ evaluation, project, room });
    const safeTitle = String(project?.title || 'project')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40) || 'project';
    const filename = `ai-evaluation-${safeTitle}-v${evaluation.submissionVersion || 1}.pdf`;

    const stored = await uploadBuffer({
        buffer: pdfBuffer,
        filename,
        contentType: 'application/pdf',
        metadata: {
            purpose: 'ai_evaluation_report',
            evaluationId: String(evaluation._id),
            projectId: String(project?._id || evaluation.projectId),
            submissionVersion: evaluation.submissionVersion
        }
    });

    const reportPdfMeta = {
        fileId: stored.fileId,
        filename: stored.filename,
        sizeBytes: stored.sizeBytes,
        generatedAt: new Date()
    };

    await aiEvaluationModel.updateOne(
        { _id: evaluation._id },
        { $set: { reportPdf: reportPdfMeta } }
    );

    return reportPdfMeta;
};

module.exports = {
    generateAIEvaluationPdfBuffer,
    ensureAndStoreAIEvaluationPdf,
    DISCLAIMER_TEXT
};
