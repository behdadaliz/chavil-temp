const test = require('node:test');
const assert = require('node:assert/strict');
const env = require('../src/config/env');
const logger = require('../src/utils/logger');
const { featureReadiness, reportFeatureReadiness, webPushReadiness, shippingSmsReadiness } = require('../src/services/featureReadiness');
const { sendSmsIrTemplate } = require('../src/services/smsProvider');

/**
 * Both of these features are built to fail quiet -- an order must not break
 * because a push key or an SMS template is missing. That is right, and it is
 * also how both of them sat dead in production while every test passed and the
 * logs said nothing at all. These tests are about the saying-so.
 */

/** Run something with parts of env replaced, then put it back exactly. */
function withEnv(patch, fn) {
  const saved = { webPush: { ...env.webPush }, smsIr: { ...env.smsIr } };
  Object.assign(env.webPush, patch.webPush || {});
  Object.assign(env.smsIr, patch.smsIr || {});
  try { return fn(); }
  finally { Object.assign(env.webPush, saved.webPush); Object.assign(env.smsIr, saved.smsIr); }
}

/** Collect what reportFeatureReadiness would put in the log. */
function captureReport() {
  const lines = [];
  reportFeatureReadiness({
    info: (message, meta) => lines.push({ level: 'info', message, meta }),
    warn: (message, meta) => lines.push({ level: 'warn', message, meta })
  });
  return lines;
}

// ------------------------------------------------------------ what is missing

test('وقتی کلید پوش تنظیم نشده، دقیقاً نام متغیرهای غایب گزارش می‌شود', () => {
  withEnv({ webPush: { enabled: false, publicKey: '', privateKey: '' } }, () => {
    const push = webPushReadiness();
    assert.equal(push.enabled, false);
    // Naming the variables is the whole point: "push disabled" alone still
    // leaves someone guessing which of the two keys is absent.
    assert.match(push.reason, /VAPID_PUBLIC_KEY/);
    assert.match(push.reason, /VAPID_PRIVATE_KEY/);
  });

  withEnv({ webPush: { enabled: false, publicKey: 'BPublicKeyLooksLikeThis', privateKey: '' } }, () => {
    const push = webPushReadiness();
    assert.match(push.reason, /VAPID_PRIVATE_KEY/);
    assert.doesNotMatch(push.reason, /VAPID_PUBLIC_KEY/);
  });
});

test('قالب پیامک ارسال، وقتی نبود یا عدد نبود، جداگانه گزارش می‌شود', () => {
  withEnv({ smsIr: { apiKey: '', shippingTemplateId: '', lineNumber: '' } }, () => {
    const sms = shippingSmsReadiness();
    assert.equal(sms.enabled, false);
    assert.match(sms.reason, /SMS_IR_API_KEY/);
    assert.match(sms.reason, /SMS_IR_SHIPPING_TEMPLATE_ID/);
  });

  // A template id pasted as a name rather than a number is the mistake the
  // provider itself only reports as a generic failure much later.
  withEnv({ smsIr: { apiKey: 'k', shippingTemplateId: 'ارسال-سفارش', lineNumber: '3000' } }, () => {
    const sms = shippingSmsReadiness();
    assert.equal(sms.enabled, false);
    assert.match(sms.reason, /عدد معتبر نیست/);
  });

  withEnv({ smsIr: { apiKey: 'k', shippingTemplateId: '123456', lineNumber: '3000' } }, () => {
    const sms = shippingSmsReadiness();
    assert.equal(sms.enabled, true);
    assert.equal(sms.reason, '');
    assert.equal(sms.detail.templateId, 123456);
  });
});

test('هر قابلیت خاموش یک هشدار در لاگ راه‌اندازی می‌گذارد', () => {
  const lines = withEnv(
    { webPush: { enabled: false, publicKey: '', privateKey: '' }, smsIr: { apiKey: '', shippingTemplateId: '', lineNumber: '' } },
    captureReport
  );
  const disabled = lines.filter((line) => line.level === 'warn');
  // Silence at startup is what let this go unnoticed; every off feature speaks.
  assert.ok(disabled.some((line) => /web push/.test(line.message)));
  assert.ok(disabled.some((line) => /shipping sms/.test(line.message)));
  for (const line of disabled) assert.match(line.message, /DISABLED/);
});

test('هیچ مقدار محرمانه‌ای وارد لاگ راه‌اندازی نمی‌شود', () => {
  const secrets = { pub: 'BPublicKeyValue0000', priv: 'PrivateKeyValue1111', api: 'ApiKeyValue2222' };
  const lines = withEnv(
    {
      webPush: { enabled: true, publicKey: secrets.pub, privateKey: secrets.priv },
      smsIr: { apiKey: secrets.api, shippingTemplateId: '99', verifyTemplateId: '98', lineNumber: '3000' }
    },
    captureReport
  );
  const text = JSON.stringify(lines);
  // Presence may be reported. The values themselves never may.
  for (const value of Object.values(secrets)) assert.ok(!text.includes(value), `${value} must not reach the log`);
  assert.ok(lines.every((line) => line.level === 'info'), 'fully configured means no warnings');
  assert.equal(featureReadiness().length, 3);
});

// -------------------------------------------------- what the provider replied

test('رد شدن درخواست از طرف SMS.ir با کد وضعیت و متن پاسخ لاگ می‌شود', async () => {
  // A refused send -- an unapproved template, an inactive line, a wrong key --
  // is only ever explained in this response body. Throwing away everything but
  // `message` made all of those look like the same nameless failure.
  const captured = [];
  const originalWarn = logger.warn;
  const originalFetch = global.fetch;
  logger.warn = (message, meta) => captured.push({ message, meta });
  global.fetch = async () => new Response(
    JSON.stringify({ status: 110, message: 'قالب تایید نشده است' }),
    { status: 400, headers: { 'content-type': 'application/json' } }
  );

  try {
    await withEnv({ smsIr: { apiKey: 'test-key' } }, async () => {
      await assert.rejects(
        () => sendSmsIrTemplate('09120000000', 654321, [{ name: 'NAME', value: 'رضا' }], 'ارسال سفارش'),
        /قالب تایید نشده است/
      );
    });
  } finally {
    logger.warn = originalWarn;
    global.fetch = originalFetch;
  }

  const refusal = captured.find((line) => line.message === 'sms.ir template send refused');
  assert.ok(refusal, 'the refusal must be written to the log');
  assert.equal(refusal.meta.httpStatus, 400);
  assert.equal(refusal.meta.providerStatus, 110);
  assert.equal(refusal.meta.templateId, 654321);
  assert.match(refusal.meta.body, /قالب تایید نشده است/);
});

test('پاسخ نامفهوم SMS.ir هم به‌جای فروپاشی، عیناً لاگ می‌شود', async () => {
  // An HTML error page from a proxy in front of the API parses as nothing; the
  // body is still the only clue about what answered instead of SMS.ir.
  const captured = [];
  const originalWarn = logger.warn;
  const originalFetch = global.fetch;
  logger.warn = (message, meta) => captured.push({ message, meta });
  global.fetch = async () => new Response('<html>403 Forbidden</html>', { status: 403 });

  try {
    await withEnv({ smsIr: { apiKey: 'test-key' } }, async () => {
      await assert.rejects(() => sendSmsIrTemplate('09120000000', 1, [], 'ارسال سفارش'));
    });
  } finally {
    logger.warn = originalWarn;
    global.fetch = originalFetch;
  }

  const refusal = captured.find((line) => line.message === 'sms.ir template send refused');
  assert.ok(refusal);
  assert.equal(refusal.meta.httpStatus, 403);
  assert.match(refusal.meta.body, /403 Forbidden/);
});

test('پیامک پذیرفته‌شده هم یک رد در لاگ می‌گذارد', async () => {
  const captured = [];
  const originalInfo = logger.info;
  const originalFetch = global.fetch;
  logger.info = (message, meta) => captured.push({ message, meta });
  global.fetch = async () => new Response(
    JSON.stringify({ status: 1, message: 'موفق', data: { messageId: 987 } }),
    { status: 200, headers: { 'content-type': 'application/json' } }
  );

  let result;
  try {
    result = await withEnv({ smsIr: { apiKey: 'test-key' } },
      () => sendSmsIrTemplate('09120000000', 42, [{ name: 'NAME', value: 'رضا' }], 'ارسال سفارش'));
  } finally {
    logger.info = originalInfo;
    global.fetch = originalFetch;
  }

  assert.deepEqual(result.references, ['987']);
  const accepted = captured.find((line) => line.message === 'sms.ir template send accepted');
  assert.ok(accepted, 'a successful send must be traceable too');
  assert.equal(accepted.meta.messageId, 987);
});

test('شکست راه‌اندازی با ردیابی کامل خطا لاگ می‌شود', () => {
  // The deploy that died on "Notification is not defined" logged the message
  // and nothing else, so the line that threw had to be found by reproducing it.
  const fs = require('node:fs');
  const path = require('node:path');
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(server, /logger\.error\('startup failed', \{ error: error\.message, stack: error\.stack \}\)/);
});
