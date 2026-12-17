const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { renderSiteSmsTemplate, normalizeIranMobile } = require('../src/services/smsProvider');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

/**
 * Pull a top-level function out of a client chunk so it can be exercised
 * directly. The chunks are plain scripts, not modules, so there is nothing to
 * require -- this is how the behaviour gets tested rather than pattern-matched.
 */
function extractFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `${name} not found`);
  let depth = 0;
  for (let i = source.indexOf('{', start); i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1);
  }
  throw new Error(`${name} is unbalanced`);
}

test('ورود با موبایل به همان شکلی که ثبت شده نرمال می‌شود', () => {
  const api = read('src/routes/api.js');

  // Registration stores whatever normalizeIranMobile() produces. Login used to
  // compare the raw typed string against that column, so every shape except the
  // stored one failed with "wrong username or password".
  const shapes = ['09121234567', '+989121234567', '00989121234567', '0912 123 4567', '0912-123-4567'];
  const normalized = shapes.map((value) => normalizeIranMobile(value));
  assert.deepEqual(new Set(normalized), new Set(['09121234567']), 'every accepted shape must reduce to one stored form');

  // A non-mobile identity yields '', and the clause is dropped rather than
  // matching accounts that have no mobile stored.
  assert.equal(normalizeIranMobile('behdad'), '');
  assert.match(api, /const identityMobile = normalizeIranMobile\(identity\);/);
  assert.match(api, /\.\.\.\(identityMobile \? \[\{ mobile: identityMobile \}\] : \[\]\)/);
  assert.doesNotMatch(api, /\{ mobile: identity \},/);

  // Only active accounts get in; pending and blocked are refused after the
  // password check, so account status never leaks through timing of the reply.
  assert.match(api, /if \(user\.status !== 'active'\)/);
});

test('نام کاربری در ثبت‌نام اجباری است و همان قاعده در تغییر توسط مدیر اجرا می‌شود', () => {
  const api = read('src/routes/api.js');
  const shell = read('src/services/pageShell.js');
  const catalog = read('src/client/680f87f2ec7473c2.js');

  // One definition of the rule, shared by registration and the admin rename.
  assert.match(api, /const USERNAME_PATTERN = \/\^\[a-zA-Z0-9_\.-\]\{3,60\}\$\//);
  assert.doesNotMatch(api, /body\('username'\)\.optional/);
  assert.match(api, /body\('username'\)\.trim\(\)\.notEmpty\(\)[\s\S]*?\.matches\(USERNAME_PATTERN\)/);

  // The form says it is required and asks for it without the optional label.
  assert.match(shell, /<span>نام کاربری<\/span><input name="username"[^>]*required>/);
  assert.doesNotMatch(shell, /نام کاربری \(اختیاری\)/);

  // Client-side check is a convenience; it must not be the only guard.
  assert.match(catalog, /path === '\/auth\/register'/);
  assert.match(catalog, /نام کاربری را وارد کنید/);
});

test('نام کاربری کاربر روی همان فرم ویرایش مدیر تغییر می‌کند، نه از یک اکشن جدا', () => {
  const api = read('src/routes/api.js');
  const admin = read('src/client/93a41de00e82f453.js');

  // The standalone route is gone -- there is one way to change a username now.
  assert.doesNotMatch(api, /router\.patch\('\/admin\/users\/:id\/username'/);
  assert.doesNotMatch(admin, /function openUsernameChange\(/);
  assert.doesNotMatch(admin, /data-user-username/);

  // It lives on the generic user-edit form, so it is saved with the other
  // fields under the same PUT, which already carries requireRole + audit().
  assert.match(api, /router\.put\(`\/admin\/\$\{name\}\/:id`, requireResourceAccess\(name, 'update'\), audit\(`update\.\$\{name\}`, name\)/);
  // The allowlist is the whole set of account fields an admin may change.
  assert.match(api, /users: new Set\(\['fullName', 'username', 'email', 'mobile', 'role', 'status'\]\)/);
  assert.match(api, /await applyAdminUserIdentity\(payload, req\.params\.id\)/);
  assert.match(api, /if \(name === 'users'\) await applyAdminUserIdentity\(payload, null\)/);

  // The rule and the conflict check are the registration ones.
  const identity = api.slice(api.indexOf('async function applyAdminUserIdentity('), api.indexOf('function normalizeCategoryBranches('));
  assert.match(identity, /const username = String\(payload\.username \|\| ''\)\.trim\(\)\.toLowerCase\(\)/);
  assert.match(identity, /USERNAME_PATTERN\.test\(username\)/);
  assert.match(identity, /username,\s*\n\s*deletedAt: \{ \$exists: false \}/);
  assert.match(identity, /این نام کاربری قبلاً برای حساب دیگری ثبت شده است/);
  // A blank username on the form means "leave it", never "clear it".
  assert.match(identity, /if \(!username\) \{\s*\n\s*delete payload\.username;/);

  // The customer still hears about a username change, and it is still logged.
  assert.match(api, /payload\.username !== userBefore\.username/);
  assert.match(api, /logger\.info\('admin changed a username'/);
  assert.match(api, /نام کاربری شما تغییر کرد/);

  // The field is on the form, left-to-right, with the format hint.
  assert.match(admin, /\{ name: 'username', label: 'نام کاربری', dir: 'ltr'/);
  // A typo is caught before the round trip so other edits are not lost.
  assert.match(admin, /key === 'users' && payload\.username && !\/\^\[a-zA-Z0-9_\.-\]\{3,60\}\$\/\.test\(payload\.username\)/);

  // Regular users are still told to contact support rather than given a field.
  assert.doesNotMatch(api, /router\.patch\('\/account\/username'/);
});

test('نام کامل فاصله میانی را در هر مسیر نوشتن نگه می‌دارد', () => {
  const api = read('src/routes/api.js');
  const models = read('src/models/index.js');

  // Every place that writes fullName collapses runs of whitespace to one space.
  // It must never remove them: "بهداد علیزاده" is two words and stays two.
  const normalize = (value) => String(value || '').trim().replace(/\s+/g, ' ');
  assert.equal(normalize('  بهداد   علیزاده  '), 'بهداد علیزاده');
  assert.ok(normalize('بهداد علیزاده').includes(' '));

  // Registration and the account settings route both use that same collapse,
  // and neither strips.
  const writes = api.match(/String\((?:data|input)\.fullName \|\| ''\)\.trim\(\)\.replace\(\/\\s\+\/g, ' '\)/g) || [];
  assert.ok(writes.length >= 2, 'both fullName write paths must collapse rather than strip');
  assert.match(models, /this\.fullName = String\(this\.fullName\)\.trim\(\)\.replace\(\/\\s\+\/g, ' '\)/);

  // identityNameKey exists to compare and de-duplicate names. It must be a
  // derived value only -- if it ever fed back into fullName, the stored name
  // would lose its shape.
  assert.match(api, /const fullNameKey = identityNameKey\(fullName\);/);
  assert.doesNotMatch(api, /fullName = identityNameKey/);
});

test('نام دو کلمه‌ای در تنظیمات و ویرایش مدیر بدون خطای ۵۰۰ ذخیره می‌شود', () => {
  const api = read('src/routes/api.js');
  const { escapeRegExp } = require('../src/security/policy');
  const { BSON } = require('mongodb');

  // legacyFullNamePattern is handed straight to MongoDB as a query. Its regex
  // engine is PCRE, which has no \uXXXX escape -- a pattern containing one is
  // rejected wholesale, and the driver surfaces that as a plain server error,
  // i.e. a 500. The separator only appears *between* words, so a single-word
  // name never tripped it and a multi-word name always did: exactly the
  // reported bug, in every route that runs this (registration, the user's own
  // settings save, the admin user-edit form, the admin profile).
  const separatorLine = api.match(/const NAME_WORD_SEPARATOR = .+;/)[0];
  const pattern = new Function('escapeRegExp', `
    ${separatorLine}
    ${extractFunction(api, 'legacyFullNamePattern').replace('function legacyFullNamePattern', 'return function legacyFullNamePattern')}
  `)(escapeRegExp);

  const wire = (re) => BSON.deserialize(BSON.serialize({ x: re }), { bsonRegExp: true }).x;
  const hasUnicodeEscape = /\\u[0-9a-fA-F]{4}/;

  for (const name of ['بهداد علیزاده', 'بهداد', 'علی رضا احمدی', 'John Doe']) {
    const sent = wire(pattern(name)).pattern;
    assert.doesNotMatch(sent, hasUnicodeEscape,
      `the pattern MongoDB receives for "${name}" must not carry a \\uXXXX escape`);
  }

  // It must still catch the stored-name variants it exists to catch: a plain
  // space, a zero-width non-joiner, and collapsed runs of whitespace between
  // the same two words -- but not a different name.
  const p = pattern('بهداد علیزاده');
  assert.ok(p.test('بهداد علیزاده'));
  assert.ok(p.test('بهداد‌علیزاده'));
  assert.ok(p.test('  بهداد   علیزاده '));
  assert.ok(!p.test('بهداد رضایی'));

  // The separator is a real ZWNJ character in the source, not the two-character
  // ‌ escape that broke it.
  assert.doesNotMatch(separatorLine, /\\u200c/, 'the \\u200c escape must be gone');
  assert.ok(separatorLine.includes('‌'), 'the separator uses a literal ZWNJ');
});

test('ویرایش تنوع در پنل مدیر به عنوان تغییر واقعی شناخته می‌شود', () => {
  const shared = read('src/client/ad1368115c7c3ae4.js');
  const signature = new Function(`
    ${extractFunction(shared, 'stablePayloadSignature')}
    ${extractFunction(shared, 'fieldSignatureKey')}
    ${extractFunction(shared, 'formValueSignature')}
    return formValueSignature;
  `)();

  const input = (value, name) => ({ tagName: 'INPUT', type: 'text', value, ...(name ? { name } : {}) });
  // The admin variant editor binds volume/price/stock by data-attribute, so
  // those three inputs carry no name at all.
  const form = (stock) => ({ elements: [
    input('عطر تست', 'title'),
    input('active', 'status'),
    input('100'), input('1500000'), input(String(stock))
  ] });

  // A real stock change must be seen. It was not: unnamed fields were skipped,
  // so the signature never moved and the save was refused before it was sent.
  assert.notEqual(signature(form('10')), signature(form('25')), 'a stock change is a change');

  // A genuine no-op is still a no-op, handled without a false error.
  assert.equal(signature(form('10')), signature(form('10')), 'an untouched form reports no change');

  // Adding a variant row counts too.
  const grown = { elements: [...form('10').elements, input('50'), input('900000'), input('4')] };
  assert.notEqual(signature(grown), signature(form('10')), 'a new variant row is a change');
});

test('پیامک موجود شدن کالا بدون کند کردن ذخیره مدیر و فقط برای موبایل تأییدشده ارسال می‌شود', () => {
  const api = read('src/routes/api.js');
  const renderer = read('src/services/frontendRenderer.js');

  // Plain, direct Persian naming the brand and the product.
  const message = renderSiteSmsTemplate('backInStock', { title: 'عطر تست', volume: '۱۰۰ میلی‌لیتر' });
  assert.match(message, /^چویل/);
  assert.match(message, /عطر تست \(۱۰۰ میلی‌لیتر\) دوباره موجود شد/);
  assert.doesNotMatch(renderSiteSmsTemplate('backInStock', { title: 'عطر تست' }), /\(\)/);

  // Unverified numbers are never messaged.
  assert.match(api, /mobileVerifiedAt: \{ \$exists: true, \$ne: null \}/);
  // Grouped by variant so identical messages go out in one gateway call.
  assert.match(api, /await sendSmsBroadcast\(message, mobiles\);/);
  // Detached from the admin's save, with failures logged rather than thrown.
  assert.match(api, /dispatchBackInStockSms\(after, ready\)\.catch\(/);
  assert.match(api, /logger\.warn\('back-in-stock sms failed'/);
  // Requests are consumed so nobody is texted twice.
  assert.match(api, /StockNotification\.updateMany\(\{ _id: \{ \$in: ready\.map/);

  // The copy the customer taps.
  assert.match(renderer, />وقتی موجود شد خبر بده</);
  assert.match(renderer, />وقتی این حجم موجود شد خبر بده</);
  assert.doesNotMatch(renderer, /خبرم کنید/);
});

test('ناموجود روی کارت، صفحه محصول و سبد یکسان دیده می‌شود', () => {
  const renderer = read('src/services/frontendRenderer.js');
  const styles = read('src/styles/d4f1c9a7e625308b.css');

  // The trigger is marked, so the treatment cannot leak onto buttons disabled
  // for other reasons.
  assert.match(renderer, /const soldOut = !\(stock > 0\);/);
  assert.match(renderer, /product-cart-trigger\$\{soldOut \? ' is-unavailable' : ''\}/);

  // One token, defined once, behind all three surfaces.
  assert.match(styles, /--cv-danger: #b3261e;/);
  assert.match(styles, /\.product-cart-trigger\.is-unavailable[\s\S]*?background: var\(--cv-danger\);[\s\S]*?color: #fff;/);
  assert.match(styles, /\.product-stock-pill\.is-unavailable \{ background: var\(--cv-danger\); color: #fff; \}/);
  assert.match(styles, /\.variant-option\.is-unavailable small \{[\s\S]*?background: var\(--cv-danger\);[\s\S]*?color: #fff;/);
  assert.match(styles, /\.cart-line-unavailable \{[\s\S]*?background: var\(--cv-danger\);[\s\S]*?color: #fff;/);
});

test('کارت سفارش پرداخت‌نشده به همان جریان پرداخت همان سفارش وصل است', () => {
  const api = read('src/routes/api.js');
  const catalog = read('src/client/680f87f2ec7473c2.js');
  const styles = read('src/styles/d4f1c9a7e625308b.css');

  assert.match(catalog, />پرداخت مجدد</);
  assert.doesNotMatch(catalog, />بررسی پرداخت</);
  assert.match(catalog, /is-awaiting-payment">در انتظار پرداخت</);
  assert.match(styles, /\.order-status-chip\.is-awaiting-payment/);

  // Only orders genuinely awaiting payment, and never a client-supplied amount.
  assert.match(api, /paymentStatus: 'pending',\s*\n\s*status: \{ \$nin: \['canceled', 'refunded'\] \}/);
  assert.match(api, /const amount = Number\(order\.gatewayAmount\) \|\| 0;/);

  // Verify before charging again, then retire stale records so only one
  // authority can settle the order.
  const resume = api.slice(api.indexOf("router.post('/orders/:id/resume-payment'"));
  const verifyAt = resume.indexOf("verifyAndFinalizePayment(latest, 'customer.order-resume')");
  const requestAt = resume.indexOf('zarinpal.requestPayment');
  assert.ok(verifyAt > -1 && requestAt > verifyAt, 'the existing payment must be verified before a new one is requested');
  assert.match(resume, /status: \{ \$in: \['pending', 'verifying'\] \} \},\s*\n\s*\{ \$set: \{ status: 'cancelled' \} \}/);

  // verifyAndFinalizePayment talks to the gateway over the network, so a
  // callback for this same order can land and settle it while that call is in
  // flight. Without a re-read afterwards this route would cancel nothing (a
  // successful payment is not pending), mint a second authority and send an
  // already-paid customer back to the gateway to pay again. The re-read has to
  // sit between the verify and the creation of the new payment.
  const recheckAt = resume.indexOf('const stillAwaitingPayment');
  assert.ok(recheckAt > verifyAt, 'the order is re-read AFTER the gateway round trip');
  assert.ok(recheckAt < resume.indexOf('await Payment.create'), 'and BEFORE a new payment is opened');
  assert.ok(resume.includes('if (!stillAwaitingPayment) {'), 'and the route bails out when it is no longer pending');
});

test('صفحه ۴۰۴ روی فونت میزبانی‌شده خود سایت می‌ایستد', () => {
  const notFound = read('public/404.html');
  const manifest = JSON.parse(read('public/fonts/manifest.json'));

  // The page used to link a stylesheet that no longer exists, then to @import
  // the Google Fonts CDN -- which style-src 'self' refuses and font-src 'self'
  // would refuse again. Nothing may be fetched cross-origin here.
  assert.doesNotMatch(notFound, /https?:\/\//);
  assert.doesNotMatch(notFound, /@import/);
  assert.doesNotMatch(notFound, /assets\/chavill\.css/);

  // It carries its own @font-face pointing at the real hashed files, so a
  // filename cannot drift away from the manifest without this failing.
  const referenced = [...notFound.matchAll(/\/fonts\/([\w.-]+\.woff2)/g)].map((match) => match[1]);
  assert.ok(referenced.length >= 2, 'the arabic and latin subsets must both be declared');
  const known = new Set(manifest.map((face) => face.file));
  for (const file of referenced) assert.ok(known.has(file), `${file} is not in public/fonts/manifest.json`);
  assert.match(notFound, /font-family:'Vazirmatn'/);

  // Consistent with the site, and a way back, in plain Persian.
  assert.match(notFound, /#0a8062/);
  assert.match(notFound, /href="\/"/);
  assert.match(notFound, /href="\/products"/);
});
