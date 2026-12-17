const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  cleanLandingPath,
  mergeAttribution,
  referrerAttribution
} = require('../src/services/analytics');

function request({ query = {}, referrer = '', session = {}, originalUrl = '/', host = 'chavilperfume.com' } = {}) {
  return {
    query,
    session,
    originalUrl,
    url: originalUrl,
    get(name) {
      if (name === 'referer' || name === 'referrer') return referrer;
      if (name === 'host') return host;
      return '';
    }
  };
}

test('پارامترهای رهگیری از مسیر ذخیره‌شده حذف و پارامترهای کاربردی حفظ می‌شوند', () => {
  const cleaned = cleanLandingPath('/products?search=rose&utm_source=instagram&utm_campaign=spring&fbclid=abc#list');
  assert.equal(cleaned, '/products?search=rose#list');
});

test('UTM صریح از تشخیص خودکار اولویت بیشتری دارد', () => {
  const session = {};
  const attribution = mergeAttribution(request({
    session,
    query: { utm_source: 'newsletter', utm_medium: 'sms', utm_campaign: 'summer' },
    referrer: 'https://www.google.com/search?q=chavil',
    originalUrl: '/products?utm_source=newsletter&utm_medium=sms&utm_campaign=summer'
  }));

  assert.equal(attribution.source, 'newsletter');
  assert.equal(attribution.medium, 'sms');
  assert.equal(attribution.campaign, 'summer');
  assert.equal(attribution.attributionMethod, 'utm');
  assert.equal(attribution.landingPath, '/products');
  assert.equal(session.attribution.firstTouch.source, 'newsletter');
});

test('ورودی بدون UTM از موتور جست‌وجو و شبکه اجتماعی تشخیص داده می‌شود', () => {
  assert.deepEqual(
    referrerAttribution('https://www.google.com/search?q=chavil', 'chavilperfume.com'),
    {
      referrerHost: 'google.com', content: 'google.com', attributionMethod: 'referrer',
      source: 'google', medium: 'organic', campaign: 'organic-search', channel: 'search', platform: 'google'
    }
  );
  assert.equal(referrerAttribution('android-app://com.instagram.android', 'chavilperfume.com').source, 'instagram');
});

test('شناسه تبلیغ منبع را مشخص می‌کند و ناوبری داخلی آن را بازنویسی نمی‌کند', () => {
  const session = {};
  const paid = mergeAttribution(request({
    session,
    query: { gclid: 'google-click-123' },
    originalUrl: '/?gclid=google-click-123'
  }));
  assert.equal(paid.source, 'google');
  assert.equal(paid.medium, 'cpc');
  assert.equal(paid.clickIdType, 'gclid');
  assert.equal(paid.attributionMethod, 'click-id');

  const internal = mergeAttribution(request({
    session,
    referrer: 'https://chavilperfume.com/',
    originalUrl: '/products'
  }));
  assert.equal(internal.source, 'google');
  assert.equal(internal.clickId, 'google-click-123');
});

test('اولین ورودی ثابت می‌ماند و آخرین ورودی خارجی به‌روز می‌شود', () => {
  const session = {};
  mergeAttribution(request({ session, referrer: 'https://www.google.com/search?q=chavil', originalUrl: '/' }));
  const latest = mergeAttribution(request({ session, referrer: 'https://t.me/chavil', originalUrl: '/products' }));

  assert.equal(latest.source, 'telegram');
  assert.equal(latest.firstTouch.source, 'google');
  assert.equal(session.attribution.firstTouch.source, 'google');
  assert.equal(session.attribution.lastTouch.source, 'telegram');
});

test('browser entry point captures and cleans tracking parameters without a reload', () => {
  const clientPath = path.join(__dirname, '..', 'src', 'client', 'ad1368115c7c3ae4.js');
  const client = fs.readFileSync(clientPath, 'utf8');

  assert.match(client, /captureAndCleanTrackingUrl\(\)/);
  assert.match(client, /history\.replaceState/);
  assert.match(client, /window\.chavillLandingAttribution/);
});
