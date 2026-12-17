const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('تنظیمات پنل کاربر اطلاعات حساب، ترجیحات، نشانی و تغییر امن رمز را نمایش می‌دهد', () => {
  const client = read('src/client/680f87f2ec7473c2.js');
  const start = client.indexOf('function accountSettingsMarkup');
  const end = client.indexOf('\nfunction openMobileChangeFlow', start);
  const markup = client.slice(start, end);

  assert.match(markup, /name="currentPassword"/);
  assert.match(markup, /name="newPassword"/);
  assert.match(markup, /name="passwordConfirm"/);
  assert.match(markup, /name="fullName"/);
  assert.match(markup, /name="appearanceTheme"/);
  assert.match(markup, /name="newsletterEnabled"/);
  // The cookie-preferences toggle is gone: the site no longer asks for or
  // stores consent, so there is nothing for a setting to manage.
  assert.doesNotMatch(markup, /name="experienceCookies"/);
  assert.match(markup, /name="checkoutReceiverName"/);
  assert.match(markup, /data-change-account-mobile/);
  assert.match(client, /api\('\/account\/settings', \{ method: 'PATCH'/);
});

test('تغییر رمز سمت سرور رمز فعلی، تکرار و سیاست رمز را کنترل می‌کند', () => {
  const api = read('src/routes/api.js');
  const start = api.indexOf("router.patch('/account/password'");
  const end = api.indexOf("router.post('/account/mobile-change/request'", start);
  const route = api.slice(start, end);

  assert.match(route, /requireAuth, authLimiter/);
  assert.match(route, /newPassword !== passwordConfirm/);
  assert.match(route, /bcrypt\.compare\(currentPassword, user\.passwordHash\)/);
  assert.match(route, /passwordPolicyError\(newPassword/);
  assert.match(route, /bcrypt\.hash\(newPassword, 12\)/);
  assert.match(route, /entry\.sessionId === req\.sessionID/);
});

test('صفحه امنیت از اسکرول مودال استفاده نمی‌کند', () => {
  const css = read('src/styles/d4f1c9a7e625308b.css');
  assert.match(css, /\.security-page \{[\s\S]*align-items:\s*start;[\s\S]*overflow:\s*visible;/);
  assert.match(css, /\.security-page \.mfa-wizard-card \{[\s\S]*max-height:\s*none;[\s\S]*overflow:\s*visible;/);
});

test('آیکون‌های نرم پیوست و ارسال در تیکت کاربر و مدیر یکسان هستند', () => {
  const customer = read('src/client/262df0ac2310163c.js');
  const admin = read('src/client/93a41de00e82f453.js');
  const attachmentCss = read('src/styles/29e0d55049cdd7d4.css');
  const sendCss = read('src/styles/5f0a6dcee4e56afcb.css');

  for (const client of [customer, admin]) {
    assert.match(client, /class="ticket-icon-paperclip"/);
    assert.match(client, /class="ticket-icon-send"/);
  }
  assert.match(attachmentCss, /\.chat-file span svg[\s\S]*fill:\s*none;[\s\S]*stroke-linecap:\s*round/);
  assert.match(sendCss, /\.chat-send svg[\s\S]*fill:\s*none;[\s\S]*stroke-linejoin:\s*round/);
});
