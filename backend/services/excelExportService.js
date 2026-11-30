const ExcelJS = require('exceljs');
const { roundToTwoDecimals } = require('./finalMarksService');

const THIN_BORDER = {
    top: { style: 'thin' },
    left: { style: 'thin' },
    bottom: { style: 'thin' },
    right: { style: 'thin' }
};

const formatExportScore = (val) => {
    if (typeof val === 'number' && Number.isFinite(val)) {
        return roundToTwoDecimals(val);
    }
    return 'Pending';
};

const resolveProjectScores = (project) => {
    const finalEval = project.finalEvaluation || {};

    const aiRaw =
        typeof finalEval.aiMarks === 'number'
            ? finalEval.aiMarks
            : project.aiEvaluation?.status === 'COMPLETED' &&
              typeof project.aiEvaluation?.normalizedMarks === 'number'
            ? project.aiEvaluation.normalizedMarks
            : null;

    const teacherRaw =
        typeof finalEval.teacherMarks === 'number'
            ? finalEval.teacherMarks
            : project.teacherEvaluationSummary?.status === 'COMPLETED' &&
              typeof project.teacherEvaluationSummary?.normalizedMarks === 'number'
            ? project.teacherEvaluationSummary.normalizedMarks
            : null;

    const peerRaw =
        typeof finalEval.peerAvgMarks === 'number'
            ? finalEval.peerAvgMarks
            : project.peerEvaluationSummary?.validReviewCount > 0 &&
              typeof project.peerEvaluationSummary?.peerAvgNormalizedMarks === 'number'
            ? project.peerEvaluationSummary.peerAvgNormalizedMarks
            : null;

    const finalMarks =
        typeof finalEval.finalMarks === 'number' &&
        aiRaw !== null &&
        teacherRaw !== null &&
        peerRaw !== null
            ? finalEval.finalMarks
            : null;

    const status =
        finalEval.status === 'PUBLISHED' && finalMarks !== null
            ? 'PUBLISHED'
            : finalMarks !== null
            ? finalEval.status || 'READY_FOR_APPROVAL'
            : 'PENDING';

    return {
        aiMarks: formatExportScore(aiRaw),
        teacherMarks: formatExportScore(teacherRaw),
        peerAvgMarks: formatExportScore(peerRaw),
        finalMarks: formatExportScore(finalMarks),
        evaluationStatus: status
    };
};

const buildFinalResultsSheet = (workbook, room) => {
    const sheet = workbook.addWorksheet('Final Results');

    sheet.mergeCells('A1:H1');
    const titleCell = sheet.getCell('A1');
    titleCell.value = `${room.roomName} — Final Results (Sem: ${room.semester || '-'}, Sec: ${room.section || '-'})`;
    titleCell.font = { bold: true, size: 14 };
    titleCell.alignment = { horizontal: 'center', vertical: 'middle' };

    const headers = [
        'Student Name',
        'Student ID',
        'Project Title',
        'AI Marks',
        'Teacher Marks',
        'Average Peer Marks',
        'Final Marks',
        'Evaluation Status'
    ];

    const headerRow = sheet.addRow(headers);
    headerRow.font = { bold: true };
    headerRow.alignment = { horizontal: 'center', vertical: 'middle' };
    headerRow.eachCell((cell) => {
        cell.border = THIN_BORDER;
        cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FFE0E7FF' }
        };
    });

    let rowIndex = 3;
    const projects = Array.isArray(room.projects) ? room.projects : [];

    for (const project of projects) {
        const scores = resolveProjectScores(project);
        const students =
            project.type === 'group'
                ? [
                      {
                          name: project.student?.name,
                          usn: project.student?.usn
                      },
                      ...(project.members || [])
                  ]
                : [
                      {
                          name: project.student?.name,
                          usn: project.student?.usn
                      }
                  ];

        const startRow = rowIndex;
        students.forEach((stu, idx) => {
            const row = sheet.addRow([
                stu.name || 'N/A',
                stu.usn || 'N/A',
                idx === 0 ? project.title : '',
                idx === 0 ? scores.aiMarks : '',
                idx === 0 ? scores.teacherMarks : '',
                idx === 0 ? scores.peerAvgMarks : '',
                idx === 0 ? scores.finalMarks : '',
                idx === 0 ? scores.evaluationStatus : ''
            ]);

            row.eachCell((cell, colNumber) => {
                cell.border = THIN_BORDER;
                cell.alignment = {
                    vertical: 'middle',
                    horizontal: colNumber >= 4 ? 'center' : 'left'
                };
            });

            rowIndex++;
        });

        if (students.length > 1) {
            const endRow = rowIndex - 1;
            sheet.mergeCells(`C${startRow}:C${endRow}`);
            sheet.mergeCells(`D${startRow}:D${endRow}`);
            sheet.mergeCells(`E${startRow}:E${endRow}`);
            sheet.mergeCells(`F${startRow}:F${endRow}`);
            sheet.mergeCells(`G${startRow}:G${endRow}`);
            sheet.mergeCells(`H${startRow}:H${endRow}`);
        }
    }

    sheet.columns = [
        { width: 26 },
        { width: 16 },
        { width: 32 },
        { width: 13 },
        { width: 15 },
        { width: 20 },
        { width: 14 },
        { width: 22 }
    ];
};

const buildGuideAllotmentSheet = (workbook, room) => {
    const worksheet = workbook.addWorksheet('Guide Allotment');

    worksheet.mergeCells('A1:E1');
    worksheet.getCell('A1').value = `${room.roomName} Projects Evaluation (Sem: ${room.semester}, Sec: ${room.section})`;
    worksheet.getCell('A1').font = { bold: true, size: 16 };
    worksheet.getCell('A1').alignment = { horizontal: 'center' };

    const header = ['SI. No.', 'USN', 'Name of the Students', 'Project Title', 'Marks'];
    const headerRow = worksheet.addRow(header);

    headerRow.font = { bold: true };
    headerRow.alignment = { horizontal: 'center' };
    headerRow.eachCell((cell) => {
        cell.border = THIN_BORDER;
    });

    let rowIndex = 3;
    let serialNo = 1;

    (room.projects || []).forEach((project) => {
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
                    i === 0 ? serialNo : '',
                    stu.usn || 'N/A',
                    stu.name || 'N/A',
                    i === 0 ? project.title : '',
                    i === 0 ? project.avgMarks : ''
                ]);

                row.eachCell((cell) => {
                    cell.border = THIN_BORDER;
                });

                rowIndex++;
            });

            if (students.length > 1) {
                worksheet.mergeCells(`A${startRow}:A${rowIndex - 1}`);
                worksheet.mergeCells(`D${startRow}:D${rowIndex - 1}`);
                worksheet.mergeCells(`E${startRow}:E${rowIndex - 1}`);
            }

            serialNo++;
        } else {
            const row = worksheet.addRow([
                serialNo,
                project.student?.usn || 'N/A',
                project.student?.name || 'N/A',
                project.title,
                project.avgMarks
            ]);

            row.eachCell((cell) => {
                cell.border = THIN_BORDER;
            });

            rowIndex++;
            serialNo++;
        }
    });

    worksheet.columns = [
        { width: 7 },
        { width: 15 },
        { width: 30 },
        { width: 30 },
        { width: 10 }
    ];

    worksheet.columns[0].alignment = { horizontal: 'center' };
    worksheet.columns[4].alignment = { horizontal: 'center' };
};

/**
 * Build a classroom evaluation ExcelJS workbook containing:
 * 1. "Final Results" (AI, Teacher, Average Peer, Final Marks, Evaluation Status)
 * 2. "Guide Allotment" (preserved legacy sheet)
 */
const buildClassroomEvaluationWorkbook = (room) => {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'PeerReview';
    workbook.created = new Date();

    buildFinalResultsSheet(workbook, room);
    buildGuideAllotmentSheet(workbook, room);

    return workbook;
};

module.exports = {
    buildClassroomEvaluationWorkbook,
    resolveProjectScores,
    formatExportScore
};
