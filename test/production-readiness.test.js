const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const env = require('../src/config/env');
const { publicEvent } = require('../src/services/realtime');
const {
  sendSmsBroadcast,
  sendSiteSms,
  normalizeMobiles,
  normalizeIranMobile,
  normalizeMessage,
  renderSiteSmsTemplate
} = require('../src/services/smsProvider');
const { productionWarnings } = require('../src/config/productionReadiness');

function source(file) {
  return fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
}

test('رویدادهای خصوصی تیکت و کاربر در کانال عمومی SSE افشا نمی‌شوند', () => {
  assert.equal(publicEvent({ type: 'ticket:update', payload: { ticketId: 'private-ticket' } }), null);
  assert.equal(publicEvent({ type: 'order:update', payload: { userId: 'user-1' } }), null);
  assert.equal(publicEvent({ type: 'ticket:update', payload: { audience: 'admin' } }), null);
  assert.deepEqual(
    publicEvent({ type: 'content:update', payload: { resource: 'products', path: '/private' }, at: 'now' }),
    { type: 'content:update', payload: { resource: 'products' }, at: 'now' }
  );
});

test('ارائه‌دهنده mock پیامک بدون تماس خارجی نتیجه قابل تکرار می‌سازد', async () => {
  const previous = env.smsProvider;
  env.smsProvider = 'mock';
  try {
    assert.deepEqual(normalizeMobiles(['09121234567', '09121234567']), ['09121234567']);
    assert.equal(normalizeMessage(' پیام آزمایشی '), 'پیام آزمایشی');
    const first = await sendSmsBroadcast('پیام آزمایشی', ['09121234567']);
    const second = await sendSmsBroadcast('پیام آزمایشی', ['09121234567']);
    assert.equal(first.mocked, true);
    assert.equal(first.deliveredCount, 1);
    assert.deepEqual(first.references, second.references);
  } finally {
    env.smsProvider = previous;
  }
});

test('قالب‌های پیامکی چویل و شماره‌های فارسی قبل از ارسال اعتبارسنجی می‌شوند', () => {
  assert.equal(normalizeIranMobile('۰۹۱۲ ۱۲۳ ۴۵۶۷'), '09121234567');
  assert.equal(normalizeIranMobile('+989121234567'), '09121234567');
  assert.equal(normalizeIranMobile('08123456789'), '');
  assert.match(renderSiteSmsTemplate('registerOtp', { code: '123456' }), /کد تأیید شما: 123456/);
  assert.match(renderSiteSmsTemplate('passwordResetOtp', { code: '654321' }), /کد تأیید شما: 654321/);
  assert.throws(() => renderSiteSmsTemplate('registerOtp', { code: '123' }), /کد یک‌بارمصرف/);
  assert.throws(() => renderSiteSmsTemplate('cartRecovery', { url: 'https://evil.example/cart' }), /لینک بازیابی/);
});

test('SMS.ir receives the validated Chavill message and an exact string line number', async () => {
  const previousProvider = env.smsProvider;
  const previousApiKey = env.smsIr.apiKey;
  const previousLineNumber = env.smsIr.lineNumber;
  const previousFetch = global.fetch;
  let request;
  env.smsProvider = 'smsir';
  env.smsIr.apiKey = 'test-api-key';
  env.smsIr.lineNumber = '300000000000000001';
  global.fetch = async (url, options) => {
    request = { url, options };
    return new Response(JSON.stringify({ status: 1, data: { packId: 'pack-1' } }), {
      status: 200, headers: { 'content-type': 'application/json' }
    });
  };
  try {
    const result = await sendSmsBroadcast('Chavill test', ['09121234567']);
    const body = JSON.parse(request.options.body);
    assert.equal(request.url, 'https://api.sms.ir/v1/send/bulk');
    assert.equal(body.lineNumber, '300000000000000001');
    assert.deepEqual(body.Mobiles, ['09121234567']);
    assert.equal(body.MessageText, 'Chavill test');
    assert.equal(body.SendDateTime, null);
    assert.deepEqual(result.references, ['pack-1']);
  } finally {
    global.fetch = previousFetch;
    env.smsProvider = previousProvider;
    env.smsIr.apiKey = previousApiKey;
    env.smsIr.lineNumber = previousLineNumber;
  }
});

test('SMS.ir verify uses the approved CODE template for transactional OTP messages', async () => {
  const previousProvider = env.smsProvider;
  const previousApiKey = env.smsIr.apiKey;
  const previousTemplateId = env.smsIr.verifyTemplateId;
  const previousFetch = global.fetch;
  let request;
  env.smsProvider = 'smsir';
  env.smsIr.apiKey = 'test-api-key';
  env.smsIr.verifyTemplateId = '123456';
  global.fetch = async (url, options) => {
    request = { url, options };
    // A real Response, not a hand-made double: the double lacked text() and
    // status, so it answered questions the actual object would have answered
    // differently.
    return new Response(JSON.stringify({ status: 1, data: { messageId: 987654 } }), {
      status: 200, headers: { 'content-type': 'application/json' }
    });
  };
  try {
    const result = await sendSiteSms('registerOtp', '۰۹۱۲۱۲۳۴۵۶۷', { code: '123456' });
    const body = JSON.parse(request.options.body);
    assert.equal(request.url, 'https://api.sms.ir/v1/send/verify');
    // Field names follow SMS.ir's published schema for POST /v1/send/verify:
    // { mobile, templateId, parameters: [{ name, value }] }. A parameter named
    // CODE fills the #CODE# placeholder in the panel template.
    assert.deepEqual(body, {
      mobile: '09121234567',
      templateId: 123456,
      parameters: [{ name: 'CODE', value: '123456' }]
    });
    assert.deepEqual(result.references, ['987654']);
  } finally {
    global.fetch = previousFetch;
    env.smsProvider = previousProvider;
    env.smsIr.apiKey = previousApiKey;
    env.smsIr.verifyTemplateId = previousTemplateId;
  }
});

test('mobile verification and verified mobile change routes stay wired to the client', () => {
  const routes = source('src/routes/api.js');
  const client = source('src/client/680f87f2ec7473c2.js');
  assert.match(routes, /router\.post\('\/auth\/register\/verify'/);
  assert.match(routes, /router\.post\('\/account\/mobile-change\/request'/);
  assert.match(routes, /router\.post\('\/account\/mobile-change\/confirm'/);
  assert.match(routes, /برای تغییر شماره موبایل از دکمه تأیید شماره جدید استفاده کنید/);
  assert.match(client, /\/account\/mobile-change\/request/);
  assert.match(client, /\/account\/mobile-change\/confirm/);
});

test('هشدارهای تولید، sandbox و callback نامعتبر را بدون افشای مقدار گزارش می‌کنند', () => {
  const warnings = productionWarnings({
    isProduction: true,
    appUrl: 'https://shop.example',
    corsOrigins: ['https://shop.example'],
    healthcheckToken: 'configured',
    zarinpal: {
      sandbox: true,
      merchantId: 'configured',
      callbackUrl: 'https://wrong.example/payment/callback'
    },
    smsProvider: 'disabled',
    requireSharedRateLimit: true,
    mongoTransactionsEnabled: true
  });
  assert.ok(warnings.some((warning) => warning.includes('sandbox')));
  assert.ok(warnings.some((warning) => warning.includes('callback')));
  assert.ok(warnings.every((warning) => !warning.includes('shop.example')));
});

test('مسیر مالی کیف پول و callback قبل از موفقیت نهایی، عملیات داخلی را تکمیل می‌کند', () => {
  const routes = source('src/routes/api.js');
  assert.match(routes, /status: 'pending',[\s\S]*operationKey: `wallet:purchase:\$\{orderId\}`/);
  assert.match(routes, /await applySuccessfulOrderPayment\(\{ order: order\._id \}, writeSession\);[\s\S]*await finalizeWalletPurchase\(order\._id, writeSession\)/);
  const reconciliation = routes.slice(routes.indexOf('async function verifyAndFinalizePayment'), routes.indexOf("router.get('/payment/callback'"));
  assert.ok(reconciliation.indexOf('await applyWalletDeposit(lockedPayment, session)') < reconciliation.indexOf("{ $set: { status: 'success'"));
  assert.ok(reconciliation.indexOf('await applySuccessfulOrderPayment(lockedPayment, session)') < reconciliation.indexOf("{ $set: { status: 'success'"));
  assert.match(routes, /router\.get\('\/payment\/callback'[\s\S]*verifyAndFinalizePayment\(knownPayment/);
  assert.doesNotMatch(routes, /router\.get\('\/payment\/callback-legacy-disabled'/);
});

test('رزرو کوپن و job زمان‌بندی‌شده از عملیات اتمی و lease مشترک استفاده می‌کنند', () => {
  const routes = source('src/routes/api.js');
  const recovery = source('src/services/cartRecovery.js');
  assert.match(routes, /DiscountCode\.findOneAndUpdate\([\s\S]*usedCount: 1/);
  assert.match(routes, /usedBy: \{ \$elemMatch: \{ user: order\.user, count: \{ \$lt: perUserLimit \}/);
  assert.match(recovery, /JobLock\.findOneAndUpdate/);
  assert.match(recovery, /lockUntil/);
});

test('دامنه عمومی، CORS و callback نمونه فقط از دامنه اصلی چویل استفاده می‌کنند', () => {
  const combined = [
    source('.env.example'),
    source('README.md'),
    source('server.js'),
    source('test/security.test.js')
  ].join('\n');
  assert.match(combined, /APP_URL=https:\/\/chavilperfume\.com/);
  assert.match(combined, /CORS_ORIGIN=https:\/\/chavilperfume\.com/);
  assert.match(combined, /ZARINPAL_CALLBACK_URL=https:\/\/chavilperfume\.com\/payment\/callback/);
  assert.match(combined, /no-reply@chavilperfume\.com/);
});
