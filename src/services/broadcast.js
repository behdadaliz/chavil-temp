const nodemailerModule = require('nodemailer');
const nodemailer = typeof nodemailerModule?.createTransport === 'function'
  ? nodemailerModule
  : nodemailerModule?.default;
const env = require('../config/env');
const AppError = require('../utils/AppError');
const logger = require('../utils/logger');
const { sendSmsBroadcast } = require('./smsProvider');
const { sanitizeStrictEmail } = require('../security/deviceBinding');

function chunks(items, size) {
  const result = [];
  for (let index = 0; index < items.length; index += size) result.push(items.slice(index, index + size));
  return result;
}

function assertMailConfigured() {
  if (!env.smtp.host || !env.smtp.user || !env.smtp.password || !env.smtp.from) {
    throw new AppError('تنظیمات ارسال ایمیل در سرور کامل نشده است', 503);
  }
  if (!Number.isInteger(env.smtp.port) || env.smtp.port < 1 || env.smtp.port > 65535) {
    throw new AppError('پورت SMTP معتبر نیست', 503);
  }
  const fromAddress = smtpFromAddress();
  if (!fromAddress) throw new AppError('نشانی فرستنده SMTP معتبر نیست', 503);
  if (fromAddress !== String(env.smtp.user).trim().toLowerCase()) {
    throw new AppError('نشانی SMTP_FROM باید با حساب SMTP_USER یکسان باشد', 503);
  }
  if (env.smtp.port === 465 && !env.smtp.secure) {
    throw new AppError('برای پورت ۴۶۵ باید SMTP_SECURE روی true باشد', 503);
  }
}

function smtpFromAddress() {
  const value = String(env.smtp.from || '').trim();
  if (/[\r\n]/.test(value)) return '';
  const bracketAddress = value.match(/<\s*([^<>\s@]+@[^<>\s@]+)\s*>$/);
  const address = bracketAddress ? bracketAddress[1] : value;
  return sanitizeStrictEmail(address);
}

function mailTransport() {
  assertMailConfigured();
  return nodemailer.createTransport({
    host: env.smtp.host,
    port: env.smtp.port,
    secure: env.smtp.secure,
    requireTLS: !env.smtp.secure,
    auth: { user: env.smtp.user, pass: env.smtp.password },
    pool: true,
    maxConnections: 3,
    maxMessages: 50,
    connectionTimeout: 15000,
    greetingTimeout: 10000,
    socketTimeout: 30000,
    tls: {
      minVersion: 'TLSv1.2',
      servername: env.smtp.host
    }
  });
}

function mailFailure(error) {
  if (error instanceof AppError) return error;
  if (error?.code === 'EAUTH') return new AppError('نام کاربری یا رمز عبور SMTP پذیرفته نشد', 502);
  if (['ECONNECTION', 'ETIMEDOUT', 'ESOCKET'].includes(error?.code)) {
    return new AppError('ارتباط با سرور ایمیل برقرار نشد؛ آدرس، پورت و نوع اتصال را بررسی کنید', 502);
  }
  return new AppError('ارسال ایمیل ناموفق بود؛ تنظیمات سرویس ایمیل را بررسی کنید', 502);
}

function normalizedAddresses(values) {
  return (Array.isArray(values) ? values : [])
    .map((value) => String(value?.address || value || '').trim().toLowerCase())
    .filter(Boolean);
}

function acceptedDelivery(info, recipient) {
  const accepted = normalizedAddresses(info?.accepted);
  const expected = String(recipient || '').trim().toLowerCase();
  const rejected = normalizedAddresses(info?.rejected);
  const pending = normalizedAddresses(info?.pending);
  if (!accepted.includes(expected)) {
    const reason = rejected.includes(expected)
      ? 'سرور ایمیل گیرنده را رد کرد'
      : pending.includes(expected)
        ? 'پیام هنوز توسط سرور ایمیل پذیرفته نشده است'
        : 'سرور ایمیل پذیرش گیرنده را تأیید نکرد';
    throw new AppError(reason, 502);
  }
  return {
    recipient: expected,
    messageId: String(info.messageId || ''),
    response: String(info.response || '').slice(0, 500)
  };
}

async function verifyTransport(transport) {
  try {
    await transport.verify();
  } catch (error) {
    throw mailFailure(error);
  }
}

async function sendWithTransport(transport, message) {
  const safeRecipient = sanitizeStrictEmail(message?.to);
  if (!safeRecipient) {
    throw new AppError('نشانی ایمیل گیرنده نامعتبر است', 422);
  }
  const safeSubject = String(message?.subject || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 200);
  try {
    const info = await transport.sendMail({
      ...message,
      to: safeRecipient,
      subject: safeSubject,
      envelope: { from: smtpFromAddress(), to: safeRecipient },
      disableFileAccess: true,
      disableUrlAccess: true
    });
    const delivery = acceptedDelivery(info, safeRecipient);
    logger.info('smtp message accepted', {
      messageId: delivery.messageId,
      response: delivery.response
    });
    return delivery;
  } catch (error) {
    const failure = mailFailure(error);
    logger.warn('smtp message rejected', {
      code: error?.code,
      responseCode: error?.responseCode,
      error: failure.message
    });
    throw failure;
  }
}

async function sendEmailBroadcast(subject, html, emails) {
  const transport = mailTransport();
  let deliveredCount = 0;
  let failedCount = 0;
  const references = [];
  const failures = [];
  try {
    await verifyTransport(transport);
    for (const batch of chunks(emails, 40)) {
      const results = await Promise.allSettled(
        batch.map((email) => sendWithTransport(transport, { from: env.smtp.from, to: email, subject, html }))
      );
      for (const result of results) {
        if (result.status === 'fulfilled') {
          deliveredCount += 1;
          if (result.value.messageId) references.push(result.value.messageId);
        } else {
          failedCount += 1;
          failures.push(result.reason?.message || 'پذیرش پیام توسط SMTP ناموفق بود');
        }
      }
    }
  } finally {
    transport.close();
  }
  if (!deliveredCount) {
    throw new AppError(failures[0] || 'سرور ایمیل هیچ‌کدام از پیام‌ها را نپذیرفت', 502);
  }
  return {
    deliveredCount,
    failedCount,
    references: references.slice(0, 20),
    failureSummary: [...new Set(failures)].slice(0, 3).join(' | ')
  };
}

module.exports = {
  sendSmsBroadcast,
  sendEmailBroadcast
};
