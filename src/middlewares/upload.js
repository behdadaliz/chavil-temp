const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const env = require('../config/env');
const AppError = require('../utils/AppError');

const uploadRoot = path.resolve(process.cwd(), env.uploadPath);
const privateUploadRoot = path.resolve(process.cwd(), env.privateUploadPath);
fs.mkdirSync(uploadRoot, { recursive: true });
fs.mkdirSync(privateUploadRoot, { recursive: true });

const IMAGE_TYPES = new Map([
  ['image/jpeg', '.jpg'],
  ['image/png', '.png'],
  ['image/webp', '.webp'],
  ['image/gif', '.gif']
]);
const ATTACHMENT_TYPES = new Map([
  ...IMAGE_TYPES,
  ['application/pdf', '.pdf'],
  ['text/plain', '.txt']
]);

function storageFor(allowedTypes, destination) {
  return multer.diskStorage({
    destination,
    filename: (req, file, callback) => {
      const extension = allowedTypes.get(String(file.mimetype).toLowerCase());
      callback(null, `${crypto.randomBytes(16).toString('hex')}${extension}`);
    }
  });
}

function uploader(allowedTypes, files, destination, { memory = false } = {}) {
  return multer({
    storage: memory ? multer.memoryStorage() : storageFor(allowedTypes, destination),
    limits: {
      fileSize: env.uploadMaxSizeMb * 1024 * 1024,
      files,
      fields: 30,
      fieldNameSize: 100,
      fieldSize: 64 * 1024,
      parts: 40
    },
    fileFilter(req, file, callback) {
      const mime = String(file.mimetype || '').toLowerCase();
      const expectedExtension = allowedTypes.get(mime);
      const suppliedExtension = path.extname(file.originalname || '').toLowerCase();
      if (!expectedExtension || (mime !== 'image/jpeg' && suppliedExtension !== expectedExtension)) {
        return callback(new AppError('نوع یا پسوند فایل مجاز نیست', 415));
      }
      if (mime === 'image/jpeg' && !['.jpg', '.jpeg'].includes(suppliedExtension)) {
        return callback(new AppError('پسوند تصویر JPEG معتبر نیست', 415));
      }
      return callback(null, true);
    }
  });
}

function hasExpectedSignature(mime, bytes) {
  if (mime === 'image/jpeg') return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mime === 'image/png') return bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (mime === 'image/gif') return ['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString('ascii'));
  if (mime === 'image/webp') return bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP';
  if (mime === 'application/pdf') return bytes.subarray(0, 5).toString('ascii') === '%PDF-';
  if (mime === 'text/plain') return !bytes.includes(0);
  return false;
}

async function removeUploadedFiles(files = []) {
  await Promise.all(files.filter((file) => file.path).map((file) => fs.promises.unlink(file.path).catch(() => {})));
}

async function validateUploadedFiles(req, res, next) {
  const files = Array.isArray(req.files) ? req.files : (req.file ? [req.file] : []);
  try {
    for (const file of files) {
      let bytes;
      if (file.buffer) {
        bytes = file.buffer.subarray(0, 512);
      } else {
        const handle = await fs.promises.open(file.path, 'r');
        const sample = Buffer.alloc(512);
        const { bytesRead } = await handle.read(sample, 0, sample.length, 0);
        await handle.close();
        bytes = sample.subarray(0, bytesRead);
      }
      if (!hasExpectedSignature(file.mimetype, bytes)) {
        throw new AppError('محتوای فایل با نوع اعلام‌شده مطابقت ندارد', 415);
      }
    }
    next();
  } catch (error) {
    await removeUploadedFiles(files);
    next(error);
  }
}

module.exports = {
  attachmentUpload: uploader(ATTACHMENT_TYPES, 3, privateUploadRoot, { memory: true }),
  imageUpload: uploader(IMAGE_TYPES, 6, uploadRoot, { memory: true }),
  validateUploadedFiles,
  removeUploadedFiles,
  hasExpectedSignature,
  IMAGE_TYPES,
  ATTACHMENT_TYPES,
  privateUploadRoot
};
