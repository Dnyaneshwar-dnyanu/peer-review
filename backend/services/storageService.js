const mongoose = require('mongoose');
const crypto = require('crypto');
const { Readable } = require('stream');

const BUCKET_NAME = 'uploads';

const getBucket = () => {
    if (!mongoose.connection || mongoose.connection.readyState !== 1 || !mongoose.connection.db) {
        throw new Error('Database connection is not ready for GridFS storage');
    }
    return new mongoose.mongo.GridFSBucket(mongoose.connection.db, {
        bucketName: BUCKET_NAME
    });
};

const computeSha256 = (buffer) =>
    crypto.createHash('sha256').update(buffer).digest('hex');

/**
 * Store a binary Buffer in MongoDB GridFS without embedding large binaries in normal documents.
 */
const uploadBuffer = async ({ buffer, filename, contentType = 'application/pdf', metadata = {} }) => {
    const bucket = getBucket();
    const sha256 = computeSha256(buffer);
    const safeFilename = String(filename || 'document.pdf').replace(/[^\w.\-() ]+/g, '_');

    const uploadStream = bucket.openUploadStream(safeFilename, {
        contentType,
        metadata: {
            ...metadata,
            sha256,
            uploadedAt: new Date()
        }
    });

    await new Promise((resolve, reject) => {
        Readable.from(buffer)
            .pipe(uploadStream)
            .on('error', reject)
            .on('finish', resolve);
    });

    return {
        fileId: uploadStream.id,
        filename: safeFilename,
        mimeType: contentType,
        sizeBytes: buffer.length,
        sha256
    };
};

/**
 * Open a readable GridFS stream for an authorized file download.
 */
const openDownloadStream = (fileId) => {
    const bucket = getBucket();
    const objectId = typeof fileId === 'string' ? new mongoose.Types.ObjectId(fileId) : fileId;
    return bucket.openDownloadStream(objectId);
};

/**
 * Read a stored GridFS file back into a Buffer (for AI evaluation or PDF processing).
 */
const downloadBuffer = async (fileId) => {
    const stream = openDownloadStream(fileId);
    const chunks = [];

    return new Promise((resolve, reject) => {
        stream.on('data', (chunk) => chunks.push(chunk));
        stream.on('error', reject);
        stream.on('end', () => resolve(Buffer.concat(chunks)));
    });
};

/**
 * Fetch GridFS file metadata if it exists, or null otherwise.
 */
const getFileMetadata = async (fileId) => {
    const bucket = getBucket();
    const objectId = typeof fileId === 'string' ? new mongoose.Types.ObjectId(fileId) : fileId;
    const files = await bucket.find({ _id: objectId }).limit(1).toArray();
    return files[0] || null;
};

/**
 * Delete a stored GridFS file safely (ignores missing files).
 */
const deleteFile = async (fileId) => {
    if (!fileId) return;
    const bucket = getBucket();
    const objectId = typeof fileId === 'string' ? new mongoose.Types.ObjectId(fileId) : fileId;
    try {
        await bucket.delete(objectId);
    } catch (err) {
        if (!/FileNotFound/i.test(err.message)) {
            throw err;
        }
    }
};

module.exports = {
    uploadBuffer,
    openDownloadStream,
    downloadBuffer,
    getFileMetadata,
    deleteFile,
    computeSha256
};
