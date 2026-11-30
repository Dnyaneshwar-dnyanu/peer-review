import { describe, it, expect } from 'vitest';

const { validateAndExtractPdf, PdfValidationError } = require('../services/pdfValidationService');
const { extractRubricFromPdf } = require('../services/rubricExtractionService');
const { validateRubricPayload } = require('../controllers/rubricController');

const buildPdfBuffer = (lines) => {
  const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const textOps = lines
    .map((line, i) => `BT /F1 12 Tf 50 ${750 - i * 18} Td (${esc(line)}) Tj ET`)
    .join('\n');

  const objects = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj',
    `4 0 obj << /Length ${Buffer.byteLength(textOps)} >> stream\n${textOps}\nendstream endobj`,
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj'
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${obj}\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return Buffer.from(pdf);
};

describe('pdfValidationService', () => {
  it('validates and extracts text from a valid text-based PDF', async () => {
    const buffer = buildPdfBuffer([
      'Evaluation Instructions: Grade strictly based on working implementation.',
      '1. Problem Identification (20 marks): Define clear scope',
      '2. Implementation (30 marks): Clean modular code',
      'Total Maximum Marks: 50'
    ]);

    const result = await validateAndExtractPdf({
      originalname: 'rubric.pdf',
      mimetype: 'application/pdf',
      buffer
    });

    expect(result.pageCount).toBe(1);
    expect(result.extractedText).toContain('Problem Identification');
    expect(result.extractedText).toContain('Total Maximum Marks: 50');
  });

  it('rejects non-PDF files and invalid magic headers', async () => {
    await expect(
      validateAndExtractPdf({
        originalname: 'notes.txt',
        mimetype: 'text/plain',
        buffer: Buffer.from('not a pdf')
      })
    ).rejects.toBeInstanceOf(PdfValidationError);

    await expect(
      validateAndExtractPdf({
        originalname: 'fake.pdf',
        mimetype: 'application/pdf',
        buffer: Buffer.from('NOT_A_REAL_PDF_HEADER')
      })
    ).rejects.toThrow(/missing PDF signature/i);
  });

  it('rejects empty buffer and empty-text PDFs', async () => {
    await expect(
      validateAndExtractPdf({
        originalname: 'empty.pdf',
        mimetype: 'application/pdf',
        buffer: Buffer.alloc(0)
      })
    ).rejects.toThrow(/empty/i);

    const blankPdf = buildPdfBuffer(['Hi']);
    await expect(
      validateAndExtractPdf({
        originalname: 'blank.pdf',
        mimetype: 'application/pdf',
        buffer: blankPdf
      })
    ).rejects.toThrow(/no extractable text/i);
  });

  it('rejects oversized PDFs', async () => {
    const buffer = buildPdfBuffer(['Sample valid text line exceeding min length']);
    await expect(
      validateAndExtractPdf(
        {
          originalname: 'big.pdf',
          mimetype: 'application/pdf',
          buffer
        },
        { maxBytes: 10 }
      )
    ).rejects.toThrow(/exceeds the maximum allowed size/i);
  });

  it('rejects encrypted PDFs', async () => {
    const encryptedFake = Buffer.from(
      '%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Size 2 /Root 1 0 R /Encrypt 9 0 R >>\n%%EOF'
    );
    await expect(
      validateAndExtractPdf({
        originalname: 'locked.pdf',
        mimetype: 'application/pdf',
        buffer: encryptedFake
      })
    ).rejects.toThrow(/encrypted|corrupted|unable to parse/i);
  });
});

describe('rubricExtractionService', () => {
  it('extracts criteria, descriptions, max marks, instructions, and total marks', () => {
    const extracted = extractRubricFromPdf({
      extractedText: [
        'Evaluation Instructions: Verify repository commits and architecture.',
        '1. Problem Identification (20 marks): Clear problem definition and motivation',
        '2. Technical Implementation (50 marks): Working backend and frontend',
        '3. Documentation & Testing (30 marks): Complete README and tests',
        'Total Maximum Marks: 100'
      ].join('\n')
    });

    expect(extracted.totalMaxMarks).toBe(100);
    expect(extracted.evaluationInstructions).toContain('Verify repository commits');
    expect(extracted.criteria).toHaveLength(3);
    expect(extracted.criteria[0]).toMatchObject({
      name: 'Problem Identification',
      maxMarks: 20
    });
    expect(extracted.criteria[1]).toMatchObject({
      name: 'Technical Implementation',
      maxMarks: 50
    });
    expect(extracted.criteria[2]).toMatchObject({
      name: 'Documentation & Testing',
      maxMarks: 30
    });
  });

  it('returns warning when no structured criteria can be parsed', () => {
    const extracted = extractRubricFromPdf({
      extractedText: 'General course syllabus overview without numbered marks.'
    });
    expect(extracted.criteria).toHaveLength(0);
    expect(extracted.extractionWarnings.length).toBeGreaterThan(0);
  });
});

describe('validateRubricPayload', () => {
  it('rejects negative/zero marks, duplicates, and sum mismatches', () => {
    expect(
      validateRubricPayload({
        criteria: [{ name: 'Design', maxMarks: 0 }],
        totalMaxMarks: 50
      }).error
    ).toMatch(/positive numeric max marks/i);

    expect(
      validateRubricPayload({
        criteria: [
          { name: 'Design', maxMarks: 25 },
          { name: 'design', maxMarks: 25 }
        ],
        totalMaxMarks: 50
      }).error
    ).toMatch(/duplicate criterion/i);

    expect(
      validateRubricPayload({
        criteria: [{ name: 'Design', maxMarks: 20 }],
        totalMaxMarks: 50
      }).error
    ).toMatch(/must equal total maximum marks/i);
  });

  it('accepts valid criteria summing to totalMaxMarks', () => {
    const res = validateRubricPayload({
      criteria: [
        { name: 'Design', description: 'Clean UI', maxMarks: 20 },
        { name: 'Code', description: 'Modular API', maxMarks: 30 }
      ],
      totalMaxMarks: 50,
      evaluationInstructions: 'Check tests'
    });

    expect(res.error).toBeUndefined();
    expect(res.value.totalMaxMarks).toBe(50);
    expect(res.value.criteria).toHaveLength(2);
  });
});
