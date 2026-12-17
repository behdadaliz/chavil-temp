const crypto = require('crypto');
const env = require('../config/env');
const AppError = require('../utils/AppError');
const logger = require('../utils/logger');

function normalizeDigits(value) {
  return String(value || '')
    .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)));
}

function normalizeIranMobile(value) {
  let mobile = normalizeDigits(value).trim().replace(/[\s\-()]/g, '');
  if (mobile.startsWith('+98')) mobile = `0${mobile.slice(3)}`;
  else if (mobile.startsWith('0098')) mobile = `0${mobile.slice(4)}`;
  else if (/^989\d{9}$/.test(mobile)) mobile = `0${mobile.slice(2)}`;
  return /^09\d{9}$/.test(mobile) ? mobile : '';
}

function normalizeMobiles(values) {
  const source = Array.isArray(values) ? values : [];
  const normalized = source.map(normalizeIranMobile);
  const mobiles = [...new Set(normalized.filter(Boolean))];
  if (!mobiles.length || mobiles.length > 5000 || normalized.some((mobile) => !mobile)) {
    throw new AppError('فهرست شماره‌های پیامک معتبر نیست', 422);
  }
  return mobiles;
}

function normalizeMessage(value) {
  const message = String(value || '').trim();
  if (!message || message.length > 1000) throw new AppError('متن پیامک باید بین ۱ تا ۱۰۰۰ کاراکتر باشد', 422);
  return message;
}

async function sendSmsIr(messageText, mobiles) {
  if (!env.smsIr.apiKey || !env.smsIr.lineNumber) throw new AppError('تنظیمات SMS.ir کامل نشده است', 503);
  const references = [];
  for (let index = 0; index < mobiles.length; index += 100) {
    const batch = mobiles.slice(index, index + 100);
    const response = await fetch('https://api.sms.ir/v1/send/bulk', {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json', 'x-api-key': env.smsIr.apiKey },
      body: JSON.stringify({
        lineNumber: String(env.smsIr.lineNumber).trim(),
        MessageText: messageText,
        Mobiles: batch,
        SendDateTime: null
      }),
      signal: AbortSignal.timeout(15000)
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || payload.status !== 1) throw new AppError(payload.message || 'ارسال پیامک از SMS.ir ناموفق بود', 502);
    if (!payload.data?.packId) throw new AppError('SMS.ir شناسه پیگیری ارسال را برنگرداند', 502);
    references.push(String(payload.data.packId));
  }
  return { acceptedCount: mobiles.length, deliveredCount: mobiles.length, failedCount: 0, references };
}

/**
 * Send one SMS through an SMS.ir template.
 *
 * The request shape is taken from SMS.ir's own published API description for
 * POST /v1/send/verify: a body of { mobile, templateId, parameters }, where
 * each parameter is { name, value }. A parameter named CODE fills the #CODE#
 * placeholder in the template written in the SMS.ir panel.
 *
 * The endpoint is called "verify", but it is SMS.ir's general templated-send
 * route -- it is not limited to one-time codes, which is why this is the shared
 * helper for every templated message the shop sends.
 *
 * @param {string} mobile      recipient, in the stored 09xxxxxxxxx form
 * @param {number|string} templateId  the numeric id from the SMS.ir panel
 * @param {Array<{name: string, value: string}>} parameters
 * @param {string} label       what to call this send in an error message
 */
async function sendSmsIrTemplate(mobile, templateId, parameters = [], label = 'پیامک') {
  const id = Number(templateId);
  if (!env.smsIr.apiKey || !Number.isSafeInteger(id) || id <= 0) {
    throw new AppError(`تنظیمات قالب ${label} در SMS.ir کامل نشده است`, 503);
  }
  const response = await fetch('https://api.sms.ir/v1/send/verify', {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json', 'x-api-key': env.smsIr.apiKey },
    body: JSON.stringify({
      mobile,
      templateId: id,
      parameters: parameters.map((entry) => ({ name: String(entry.name), value: String(entry.value ?? '') }))
    }),
    signal: AbortSignal.timeout(15000)
  });
  const raw = await response.text().catch(() => '');
  let payload = {};
  try { payload = raw ? JSON.parse(raw) : {}; } catch { payload = {}; }
  if (!response.ok || payload.status !== 1) {
    // The reason SMS.ir refused is only ever in this response. Throwing just
    // its `message` lost the status and the body, which is what made a refused
    // send -- an unapproved template, an inactive line, a bad key -- look
    // identical to any other failure in the logs.
    logger.warn('sms.ir template send refused', {
      label,
      templateId: id,
      httpStatus: response.status,
      providerStatus: payload.status,
      body: raw.slice(0, 400)
    });
    throw new AppError(payload.message || `ارسال ${label} از SMS.ir ناموفق بود`, 502);
  }
  logger.info('sms.ir template send accepted', { label, templateId: id, messageId: payload.data?.messageId });
  if (!payload.data?.messageId) throw new AppError(`SMS.ir شناسه پیگیری ${label} را برنگرداند`, 502);
  return {
    acceptedCount: 1,
    deliveredCount: 1,
    failedCount: 0,
    references: [String(payload.data.messageId)]
  };
}

async function sendSmsIrVerify(mobile, code) {
  return sendSmsIrTemplate(mobile, env.smsIr.verifyTemplateId, [{ name: 'CODE', value: code }], 'کد تأیید');
}

/**
 * Tell a customer their parcel is on its way.
 *
 * `link` is the courier's own tracking page, as typed in by the admin on the
 * order. Not the QR label URL, which is deliberately burned the moment an order
 * reaches تحویل به پست, and not the shop's own tracking page either: what the
 * customer wants at this point is where their parcel physically is, and only
 * the postal company can answer that. The caller does not send this message at
 * all until that link exists.
 */
async function sendSmsIrShipping(mobile, { name, trackingCode, link }) {
  return sendSmsIrTemplate(mobile, env.smsIr.shippingTemplateId, [
    { name: 'NAME', value: name },
    { name: 'TRACKING', value: trackingCode },
    { name: 'LINK', value: link }
  ], 'اطلاع ارسال سفارش');
}

async function sendSmsBroadcast(messageText, recipients) {
  const message = normalizeMessage(messageText);
  const mobiles = normalizeMobiles(recipients);
  if (env.smsProvider === 'disabled') throw new AppError('ارسال پیامک در این محیط غیرفعال است', 503);
  if (env.smsProvider === 'mock') {
    return {
      acceptedCount: mobiles.length,
      deliveredCount: mobiles.length,
      failedCount: 0,
      references: [`mock-${crypto.createHash('sha256').update(`${message}:${mobiles.join(',')}`).digest('hex').slice(0, 16)}`],
      mocked: true
    };
  }
  return sendSmsIr(message, mobiles);
}

const siteSmsTemplates = Object.freeze({
  registerOtp: ({ code }) => `چویل
کد تأیید شما: ${code}
این کد تا ۱۰ دقیقه معتبر است.
این کد را در اختیار دیگران قرار ندهید.`,
  passwordResetOtp: ({ code }) => `چویل
کد تأیید شما: ${code}
این کد تا ۱۰ دقیقه معتبر است.
این کد را در اختیار دیگران قرار ندهید.`,
  cartRecovery: ({ url }) => `چویل
سبد خرید شما هنوز محفوظ است.
ادامه خرید:
${url}`,
  backInStock: ({ title, volume }) => `چویل
${title}${volume ? ` (${volume})` : ''} دوباره موجود شد.
تا تمام نشده سفارش خود را ثبت کنید.`
});

function renderSiteSmsTemplate(template, parameters = {}) {
  const renderer = siteSmsTemplates[template];
  if (!renderer) throw new AppError('قالب پیامک چویل معتبر نیست', 500);
  if (template.endsWith('Otp') && !/^\d{6}$/.test(String(parameters.code || ''))) {
    throw new AppError('کد یک‌بارمصرف پیامک معتبر نیست', 500);
  }
  if (template === 'cartRecovery') {
    try {
      const url = new URL(String(parameters.url || ''));
      if (url.origin !== new URL(env.appUrl).origin) throw new Error('invalid origin');
    } catch {
      throw new AppError('لینک بازیابی سبد خرید معتبر نیست', 500);
    }
  }
  return normalizeMessage(renderer(parameters));
}

async function sendSiteSms(template, mobile, parameters = {}) {
  const message = renderSiteSmsTemplate(template, parameters);
  const normalizedMobile = normalizeMobiles([mobile])[0];
  if (env.smsProvider === 'smsir' && template.endsWith('Otp')) {
    const result = await sendSmsIrVerify(normalizedMobile, String(parameters.code));
    return { ...result, template };
  }
  const result = await sendSmsBroadcast(message, [mobile]);
  return { ...result, template };
}

module.exports = {
  sendSmsBroadcast,
  sendSiteSms,
  sendSmsIrTemplate,
  sendSmsIrShipping,
  renderSiteSmsTemplate,
  normalizeMobiles,
  normalizeIranMobile,
  normalizeDigits,
  normalizeMessage
};
