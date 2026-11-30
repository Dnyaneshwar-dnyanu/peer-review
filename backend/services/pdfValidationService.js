const {
    PDFParse,
    PasswordException,
    InvalidPDFException,
    FormatError
} = require('pdf-parse');

const DEFAULT_MAX_PDF_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

const getMaxPdfSizeBytes = () => {
    const configured = Number(process.env.MAX_PDF_SIZE_BYTES);
    return Number.isFinite(configured) && configured > 0
        ? configured
        : DEFAULT_MAX_PDF_SIZE_BYTES;
};

class PdfValidationError extends Error {
    constructor(message, statusCode = 400, code = 'INVALID_PDF') {
        super(message);
        this.name = 'PdfValidationError';
        this.statusCode = statusCode;
        this.code = code;
    }
}

const isPdfMagicHeader = (buffer) => {
    if (!Buffer.isBuffer(buffer) || buffer.length < 5) return false;
    // Allow optional leading UTF-8 BOM or whitespace before %PDF-
    const head = buffer.subarray(0, Math.min(buffer.length, 1024)).toString('latin1');
    return /%PDF-\d\.\d/.test(head);
};

const hasEncryptionMarker = (buffer) => {
    if (!Buffer.isBuffer(buffer)) return false;
    // Check trailer / dictionary region for /Encrypt entries common in encrypted PDFs
    const tailSlice = buffer.subarray(Math.max(0, buffer.length - 8192)).toString('latin1');
    return /\/Encrypt\s+\d+\s+\d+\s+R/.test(tailSlice);
};

/**
 * Validate uploaded PDF file metadata, binary header, encryption status, and extract text.
 */
const validateAndExtractPdf = async (file, options = {}) => {
    const maxBytes = options.maxBytes || getMaxPdfSizeBytes();
    const minTextLength = options.minTextLength ?? 20;

    if (!file) {
        throw new PdfValidationError('A PDF file is required.', 400, 'MISSING_FILE');
    }

    const filename = String(file.originalname || 'document.pdf');
    const mimeType = String(file.mimetype || '').toLowerCase();

    if (mimeType && mimeType !== 'application/pdf' && mimeType !== 'application/x-pdf' && mimeType !== 'application/octet-stream') {
        throw new PdfValidationError('Only PDF files are supported.', 400, 'UNSUPPORTED_FILE_TYPE');
    }

    if (!filename.toLowerCase().endsWith('.pdf') && mimeType !== 'application/pdf') {
        throw new PdfValidationError('Uploaded file must have a .pdf extension.', 400, 'UNSUPPORTED_FILE_TYPE');
    }

    const buffer = file.buffer;
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
        throw new PdfValidationError('Uploaded PDF file is empty.', 400, 'EMPTY_PDF');
    }

    if (buffer.length > maxBytes) {
        const maxMb = Math.round((maxBytes / (1024 * 1024)) * 10) / 10;
        throw new PdfValidationError(`PDF file exceeds the maximum allowed size of ${maxMb} MB.`, 400, 'FILE_TOO_LARGE');
    }

    if (!isPdfMagicHeader(buffer)) {
        throw new PdfValidationError('Invalid PDF file: missing PDF signature.', 400, 'INVALID_PDF_HEADER');
    }

    let parser;
    try {
        parser = new PDFParse({ data: new Uint8Array(buffer) });
        const textResult = await parser.getText();
        const extractedText = String(textResult?.text || '').replace(/\r\n/g, '\n').trim();
        const pageCount = Number(textResult?.total || textResult?.pages?.length || 0);

        if (extractedText.length < minTextLength) {
            throw new PdfValidationError(
                'PDF contains no extractable text (it may be empty or scanned as an image). Please upload a text-based PDF.',
                400,
                'EMPTY_PDF_TEXT'
            );
        }

        let tableRows = [];
        try {
            const tableResult = await parser.getTable();
            if (Array.isArray(tableResult?.mergedTables)) {
                tableRows = tableResult.mergedTables;
            }
        } catch {
            // Table extraction is best-effort; plain text remains primary
        }

        return {
            extractedText,
            pageCount,
            tableRows,
            sizeBytes: buffer.length,
            filename
        };
    } catch (err) {
        if (err instanceof PdfValidationError) {
            throw err;
        }
        if (
            err instanceof PasswordException ||
            /password|encrypted/i.test(err?.name || '') ||
            /password|encrypted/i.test(err?.message || '') ||
            hasEncryptionMarker(buffer)
        ) {
            throw new PdfValidationError(
                'Encrypted or password-protected PDFs are not supported. Please upload an unlocked PDF.',
                400,
                'ENCRYPTED_PDF'
            );
        }
        if (err instanceof InvalidPDFException || err instanceof FormatError) {
            throw new PdfValidationError(
                'Invalid or corrupted PDF document.',
                400,
                'CORRUPTED_PDF'
            );
        }
        throw new PdfValidationError(
            'Unable to parse the uploaded PDF document. Ensure it is a valid, unencrypted PDF.',
            400,
            'PDF_PARSE_FAILED'
        );
    } finally {
        if (parser && typeof parser.destroy === 'function') {
            try {
                await parser.destroy();
            } catch {
                // Ignore cleanup failure
            }
        }
    }
};

module.exports = {
    validateAndExtractPdf,
    PdfValidationError,
    getMaxPdfSizeBytes,
    isPdfMagicHeader
};
