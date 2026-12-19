const env = require('../config/env');
const logger = require('../utils/logger');
const { removeUploadedFiles } = require('./upload');

function validationMessage(err) {
  if (err.name === 'ValidationError' && err.errors) {
    const messages = Object.values(err.errors).map((item) => item.message).filter(Boolean);
    if (messages.length) return messages.join('، ');
  }
  if (err.name === 'CastError') return 'شناسه یا مقدار ارسال‌شده معتبر نیست';
  return 'اطلاعات ارسال‌شده معتبر نیست؛ فیلدها و فایل‌ها را بررسی کنید';
}

function notFound(req, res) {
  if (req.accepts('html')) return res.status(404).sendFile('404.html', { root: 'public' });
  res.status(404).json({ message: 'صفحه یا مسیر مورد نظر یافت نشد' });
}

function errorHandler(err, req, res, next) {
  if (req.files?.length) removeUploadedFiles(req.files).catch(() => {});
  const isUploadError = err.name === 'MulterError';
  const isValidationError = err.name === 'ValidationError' || err.name === 'CastError';
  const isDuplicateKey = err.code === 11000;
  const status = err.statusCode || (err.code === 'EBADCSRFTOKEN' ? 403 : isDuplicateKey ? 409 : isUploadError ? 400 : isValidationError ? 422 : 500);
  const message = err.code === 'EBADCSRFTOKEN'
    ? 'اعتبار فرم پایان یافته است؛ صفحه را تازه‌سازی کنید'
    : isDuplicateKey
      ? 'این عملیات یا داده قبلاً ثبت شده است'
    : isUploadError
      ? 'فایل انتخاب‌شده قابل دریافت نیست؛ حجم یا تعداد فایل‌ها را بررسی کنید'
    : isValidationError
      ? validationMessage(err)
    : err.isOperational || status < 500
      ? err.message
      : 'خطایی رخ داد؛ لطفاً دوباره تلاش کنید';

  logger.error('request failed', {
    status,
    requestId: req.id,
    message: err.message,
    path: req.path,
    method: req.method,
    stack: env.exposeErrorStacks ? err.stack : undefined
  });

  res.status(status).json({
    message,
    requestId: req.id,
    // Only for operational errors: an unexpected failure must not describe the
    // shape of anything internal.
    ...(err.isOperational && err.field ? { field: err.field } : {}),
    ...(err.isOperational && err.errorCode ? { errorCode: err.errorCode } : {}),
    ...(err.isOperational && typeof err.hasAlternativeGateway === 'boolean' ? { hasAlternativeGateway: err.hasAlternativeGateway } : {}),
    ...(err.code === 'EBADCSRFTOKEN' ? { code: 'CSRF_INVALID', errorCode: 'CSRF_INVALID' } : {}),
    ...(!err.errorCode && status === 401 ? { errorCode: 'UNAUTHORIZED' } : {}),
    ...(env.exposeErrorStacks ? { stack: err.stack } : {})
  });
}

module.exports = { notFound, errorHandler };
