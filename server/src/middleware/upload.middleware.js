/**
 * @file src/middleware/upload.middleware.js
 * @description Multer configuration for .zip file ingestion.
 *
 * DESIGN DECISION: We store the uploaded .zip to disk (not memory) using diskStorage.
 * Memory storage (`memoryStorage`) would buffer the entire file as a Buffer in RAM,
 * which is a DoS risk for large uploads. Disk storage writes the stream to a temp
 * directory, allowing the Extraction Pipeline to process it as a file path.
 *
 * The temp directory is cleaned up by the AuditController after extraction.
 */

const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

// Ensure the temp upload directory exists at startup
const UPLOAD_TEMP_DIR = process.env.UPLOAD_TEMP_DIR || './uploads/temp';
if (!fs.existsSync(UPLOAD_TEMP_DIR)) {
  fs.mkdirSync(UPLOAD_TEMP_DIR, { recursive: true });
}

// --- Storage Engine: Write to disk with safe UUID filename (prevents filename path traversal) ---
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, UPLOAD_TEMP_DIR);
  },
  filename: (req, file, cb) => {
    cb(null, `${crypto.randomUUID()}.zip`);
  },
});

// --- File Filter: Accept ONLY .zip files ---
const fileFilter = (req, file, cb) => {
  const ext = path.extname(file.originalname).toLowerCase();
  const mimeType = file.mimetype;

  const isZip =
    ext === '.zip' &&
    (mimeType === 'application/zip' ||
      mimeType === 'application/x-zip-compressed' ||
      mimeType === 'application/octet-stream');

  if (isZip) {
    cb(null, true);
  } else {
    // Pass a 400 client error to Multer — caught cleanly by global errorHandler
    const err = new Error('Invalid file type. Only .zip archives are accepted.');
    err.statusCode = 400;
    cb(err, false);
  }
};

const upload = multer({
  storage,
  fileFilter,
  limits: {
    files: 1,
    fields: 8,
    fieldSize: 4096,
    parts: 9,
    fileSize: parseInt(process.env.MAX_UPLOAD_SIZE) || 52428800, // 50MB
  },
});

module.exports = upload;
