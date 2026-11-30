const multer = require('multer');
const { getMaxPdfSizeBytes } = require('../services/pdfValidationService');

const createPdfUploadMiddleware = (fieldName) => {
    const upload = multer({
        storage: multer.memoryStorage(),
        limits: {
            fileSize: getMaxPdfSizeBytes(),
            files: 1
        },
        fileFilter: (_req, file, cb) => {
            const mime = String(file.mimetype || '').toLowerCase();
            const extOk = String(file.originalname || '').toLowerCase().endsWith('.pdf');
            const mimeOk = mime === 'application/pdf' || mime === 'application/x-pdf' || (mime === 'application/octet-stream' && extOk);
            if (!mimeOk && !extOk) {
                const err = new Error('Only PDF files are supported.');
                err.statusCode = 400;
                err.code = 'UNSUPPORTED_FILE_TYPE';
                return cb(err);
            }
            return cb(null, true);
        }
    });

    return (req, res, next) => {
        upload.single(fieldName)(req, res, (err) => {
            if (!err) return next();

            if (err instanceof multer.MulterError) {
                if (err.code === 'LIMIT_FILE_SIZE') {
                    const maxMb = Math.round((getMaxPdfSizeBytes() / (1024 * 1024)) * 10) / 10;
                    return res.status(400).json({
                        success: false,
                        message: `PDF file exceeds the maximum allowed size of ${maxMb} MB.`
                    });
                }
                if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') {
                    return res.status(400).json({
                        success: false,
                        message: `Please upload exactly one PDF file under field "${fieldName}".`
                    });
                }
                return res.status(400).json({
                    success: false,
                    message: err.message || 'Invalid file upload.'
                });
            }

            return res.status(err.statusCode || 400).json({
                success: false,
                message: err.message || 'Invalid PDF upload.'
            });
        });
    };
};

module.exports = {
    createPdfUploadMiddleware
};
