const test = require('node:test');
const assert = require('node:assert/strict');
const nodemailer = require('nodemailer');
const env = require('../src/config/env');
const { sendEmailBroadcast } = require('../src/services/broadcast');

function mockSmtp(t, sendMail) {
  const original = { ...env.smtp };
  Object.assign(env.smtp, {
    host: 'smtp.example.test',
    port: 465,
    secure: true,
    user: 'no-reply@example.test',
    password: 'test-only-password',
    from: 'چویل <no-reply@example.test>'
  });
  t.after(() => Object.assign(env.smtp, original));
  t.mock.method(nodemailer, 'createTransport', () => ({
    verify: async () => true,
    sendMail,
    close() {}
  }));
}

test('ارسال ایمیل فقط پس از پذیرش گیرنده توسط SMTP موفق حساب می‌شود', { concurrency: false }, async (t) => {
  mockSmtp(t, async (message) => ({
    accepted: [message.to],
    rejected: [],
    pending: [],
    messageId: `<${message.to}>`,
    response: '250 2.0.0 queued'
  }));

  const result = await sendEmailBroadcast('تست', '<p>تست</p>', ['one@example.com', 'two@example.com']);
  assert.equal(result.deliveredCount, 2);
  assert.equal(result.failedCount, 0);
  assert.equal(result.references.length, 2);
});

test('پاسخ resolve شده بدون accepted به عنوان ارسال موفق گزارش نمی‌شود', { concurrency: false }, async (t) => {
  mockSmtp(t, async (message) => ({
    accepted: [],
    rejected: [message.to],
    pending: [],
    messageId: '',
    response: '550 5.1.1 rejected'
  }));

  await assert.rejects(
    sendEmailBroadcast('تست', '<p>تست</p>', ['missing@example.com']),
    /سرور ایمیل گیرنده را رد کرد/
  );
});
