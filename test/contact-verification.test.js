const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

process.env.MFA_ENCRYPTION_KEY = process.env.MFA_ENCRYPTION_KEY || Buffer.alloc(32, 7).toString('base64');

const {
  VERIFIABLE_CONTACT_FIELDS,
  isVerifiableContactField,
  resolveContactChange,
  contactChallengeState,
  contactVerificationView
} = require('../src/services/contactVerification');

const root = path.join(__dirname, '..');
const source = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const apiSource = source('src/routes/api.js');
const panelSource = source('src/client/680f87f2ec7473c2.js');

const VERIFIED = '09121234567';
const NEW_NUMBER = '09351112233';

test('only the two settings numbers the shop actually contacts are verifiable', () => {
  assert.deepEqual(Object.keys(VERIFIABLE_CONTACT_FIELDS).sort(), ['checkoutMobile', 'newsletterMobile']);
  assert.equal(VERIFIABLE_CONTACT_FIELDS.newsletterMobile.label, 'موبایل اطلاعیه');
  assert.equal(VERIFIABLE_CONTACT_FIELDS.checkoutMobile.label, 'موبایل گیرنده');
  assert.equal(isVerifiableContactField('newsletterMobile'), true);
  assert.equal(isVerifiableContactField('checkoutMobile'), true);
  // Nothing else can be pushed through this endpoint.
  for (const field of ['mobile', 'email', 'password', 'role', '__proto__', 'constructor', '', null]) {
    assert.equal(isVerifiableContactField(field), false, `must reject: ${field}`);
  }
});

test('a newly typed number never takes effect on its own; the confirmed one stays', () => {
  const decision = resolveContactChange({
    requested: NEW_NUMBER,
    currentVerified: VERIFIED,
    accountMobile: VERIFIED,
    accountMobileVerified: true
  });
  assert.equal(decision.action, 'verify');
  // The number still in effect is the one that was already confirmed.
  assert.equal(decision.value, VERIFIED);
});

test('with no prior number, an unconfirmed one leaves the setting empty rather than active', () => {
  const decision = resolveContactChange({ requested: NEW_NUMBER, currentVerified: '', accountMobile: '', accountMobileVerified: false });
  assert.equal(decision.action, 'verify');
  assert.equal(decision.value, '', 'nothing unverified may be in effect');
});

test('a number that is already the account s own verified mobile needs no second code', () => {
  const decision = resolveContactChange({
    requested: VERIFIED,
    currentVerified: '',
    accountMobile: VERIFIED,
    accountMobileVerified: true
  });
  assert.equal(decision.action, 'accepted');
  assert.equal(decision.value, VERIFIED);
  // ...but only when that account mobile has actually been verified.
  const unproven = resolveContactChange({ requested: VERIFIED, currentVerified: '', accountMobile: VERIFIED, accountMobileVerified: false });
  assert.equal(unproven.action, 'verify');
});

test('leaving a number alone, or removing it, asks for nothing', () => {
  assert.deepEqual(
    resolveContactChange({ requested: VERIFIED, currentVerified: VERIFIED }),
    { action: 'unchanged', value: VERIFIED }
  );
  // The same number written in another shape is the same number.
  assert.equal(resolveContactChange({ requested: '+989121234567', currentVerified: VERIFIED }).action, 'unchanged');
  assert.equal(resolveContactChange({ requested: '۰۹۱۲۱۲۳۴۵۶۷', currentVerified: VERIFIED }).action, 'unchanged');
  // Removing a number claims nothing, so it applies at once.
  assert.deepEqual(resolveContactChange({ requested: '', currentVerified: VERIFIED }), { action: 'cleared', value: '' });
});

test('a malformed number is refused outright and changes nothing', () => {
  for (const bad of ['0912', '12345678901', 'abcdefghijk', '09123456789012']) {
    const decision = resolveContactChange({ requested: bad, currentVerified: VERIFIED });
    assert.equal(decision.action, 'invalid', `must reject ${bad}`);
    assert.equal(decision.value, VERIFIED, 'the working number survives a bad edit');
  }
});

test('a pending code expires, locks out after five tries, and cannot be used twice', () => {
  const now = new Date('2026-09-09T12:00:00Z');
  const live = { codeHash: 'a'.repeat(64), pending: NEW_NUMBER, expiresAt: new Date(now.getTime() + 60_000), attempts: 0 };
  assert.equal(contactChallengeState(live, now), 'ready');
  assert.equal(contactChallengeState(undefined, now), 'missing');
  assert.equal(contactChallengeState({ ...live, codeHash: '' }, now), 'missing');
  assert.equal(contactChallengeState({ ...live, pending: '' }, now), 'missing');
  assert.equal(contactChallengeState({ ...live, expiresAt: new Date(now.getTime() - 1) }, now), 'expired');
  assert.equal(contactChallengeState({ ...live, attempts: 5 }, now), 'locked');
  assert.equal(contactChallengeState({ ...live, attempts: 4 }, now), 'ready');
});

test('the panel is told which number is live and which is still waiting', () => {
  const waiting = contactVerificationView({ value: VERIFIED, verifiedAt: new Date(), pending: NEW_NUMBER });
  assert.equal(waiting.value, VERIFIED);
  assert.equal(waiting.verified, true);
  assert.equal(waiting.pending, NEW_NUMBER);
  assert.equal(waiting.awaitingVerification, true);

  const settled = contactVerificationView({ value: VERIFIED, verifiedAt: new Date(), pending: '' });
  assert.equal(settled.awaitingVerification, false);

  const empty = contactVerificationView({});
  assert.equal(empty.value, '');
  assert.equal(empty.verified, false);
  assert.equal(empty.awaitingVerification, false);
});

test('the settings save stores the confirmed number, and only parks the new one', () => {
  const patch = apiSource.slice(apiSource.indexOf("router.patch('/account/settings'"));
  const handler = patch.slice(0, patch.indexOf('\n}));'));
  // What is written to the two live settings is the resolved value, never the
  // raw input the customer typed.
  assert.match(handler, /'preferences\.newsletter': \{ enabled: newsletterEnabled, email: newsletterEmail, mobile: effectiveNewsletterMobile \}/);
  assert.match(handler, /mobile: contactDecisions\.checkoutMobile\.value/);
  // An unconfirmed number is held as pending and reported back, not applied.
  assert.match(handler, /if \(decision\.action === 'verify'\)/);
  assert.match(handler, /\$\{base\}\.pending/);
  assert.match(handler, /awaitingVerification/);
});

test('the code goes out through the same templated SMS.ir send as every other code', () => {
  const request = apiSource.slice(apiSource.indexOf("router.post('/account/contact-verification/request'"));
  const handler = request.slice(0, request.indexOf("router.post('/account/contact-verification/confirm'"));
  assert.match(handler, /ensureSmsDeliveryConfigured\('verify'\)/);
  assert.match(handler, /sendSiteSms\('registerOtp', mobile, \{ code \}\)/);
  // Same ten-minute window and one-a-minute resend limit as the account mobile.
  assert.match(handler, /10 \* 60 \* 1000/);
  assert.match(handler, /60 \* 1000/);
  // Stored hashed, and bound to both the field and the number it was sent to,
  // so a code for one setting cannot confirm the other.
  assert.match(handler, /accountCodeHash\(`verify-contact:\$\{field\}:\$\{mobile\}`, user\._id, code\)/);
  // A caller cannot nominate a number that was never saved as pending.
  assert.match(handler, /ابتدا شماره جدید را در تنظیمات ذخیره کنید/);
  // Both endpoints are behind the session and the same limiters as the other codes.
  assert.match(apiSource, /contact-verification\/request', requireAuth, authLimiter, recoveryIdentityLimiter/);
  assert.match(apiSource, /contact-verification\/confirm', requireAuth, authLimiter, recoveryIdentityLimiter/);
});

test('confirming promotes the pending number into the setting it backs', () => {
  const confirm = apiSource.slice(apiSource.indexOf("router.post('/account/contact-verification/confirm'"));
  const handler = confirm.slice(0, confirm.indexOf('\n}));'));
  assert.match(handler, /sameAccountCodeHash\(record\.codeHash, expected\)/);
  assert.match(handler, /\$inc: \{ \[`\$\{base\}\.attempts`\]: 1 \}/);
  // The verification record and the setting it backs are written together.
  assert.match(handler, /\[`\$\{base\}\.value`\]: mobile/);
  assert.match(handler, /\[VERIFIABLE_CONTACT_FIELDS\[field\]\.path\]: mobile/);
  // Single use: the hash is cleared as it is consumed.
  assert.match(handler, /\[`\$\{base\}\.codeHash`\]: ''/);
  assert.match(handler, /\[`\$\{base\}\.pending`\]: ''/);
});

/**
 * The projection these two endpoints send to MongoDB.
 *
 * The first version asked for a parent path *and* a path inside it -- e.g.
 * `preferences` together with `preferences.contactVerification.x.codeHash`.
 * Mongoose forwards that as an inclusion projection containing both, and the
 * server refuses it outright ("Path collision at preferences..."), so every
 * request to these endpoints failed against a real database while every
 * source-level test still passed. This asserts the shape actually sent.
 */
test('neither verification query asks MongoDB for a path and its parent at once', () => {
  const { User } = require('../src/models');
  const overlapping = (projection) => {
    const included = Object.keys(projection).filter((key) => projection[key] === 1 || projection[key] === true);
    return included.filter((a) => included.some((b) => a !== b && a.startsWith(`${b}.`)));
  };

  for (const field of Object.keys(VERIFIABLE_CONTACT_FIELDS)) {
    const query = User.findOne({}).select(`+preferences.contactVerification.${field}.codeHash`);
    query._applyPaths();
    const projection = query._fields || {};
    assert.deepEqual(overlapping(projection), [], `projection for ${field} collides with itself`);
    // The requested hash is readable...
    assert.notEqual(projection[`preferences.contactVerification.${field}.codeHash`], 0);
    // ...while the other field's hash stays hidden, so one code can never be
    // read out while confirming the other.
    const other = field === 'newsletterMobile' ? 'checkoutMobile' : 'newsletterMobile';
    assert.equal(projection[`preferences.contactVerification.${other}.codeHash`], 0);
  }

  // And the source uses that bare `+path` form, not the parent-plus-child one.
  const selects = apiSource.match(/\.select\(`[^`]*contactVerification[^`]*`\)/g) || [];
  assert.ok(selects.length >= 2, 'both endpoints must select the hash');
  for (const select of selects) {
    assert.doesNotMatch(select, /`preferences[. ]/, `parent-path select would collide: ${select}`);
    assert.match(select, /`\+preferences\.contactVerification\./);
  }
});

test('the stored code hash is never sent to the browser', () => {
  const models = source('src/models/index.js');
  const contact = models.slice(models.indexOf('const VerifiedContact = new Schema('));
  assert.match(contact.slice(0, contact.indexOf('}, { _id: false })')), /codeHash: \{ type: String, select: false \}/);
});

test('the panel shows «در انتظار تأیید» and offers the way to finish it', () => {
  assert.match(panelSource, /function contactVerificationHint\(field, label, record = \{\}\)/);
  assert.match(panelSource, /در انتظار تأیید/);
  // It says which number is actually live while the new one waits.
  assert.match(panelSource, /تا تأیید، <span dir="ltr">\$\{escapeHtml\(value\)\}<\/span> فعال است/);
  assert.match(panelSource, /تا تأیید، این شماره فعال نیست/);
  // Both fields carry it.
  assert.match(panelSource, /contactVerificationHint\('newsletterMobile', 'موبایل اطلاعیه'/);
  assert.match(panelSource, /contactVerificationHint\('checkoutMobile', 'موبایل گیرنده'/);
  // And the flow is the same two screens the account mobile already uses.
  assert.match(panelSource, /function openContactVerificationFlow\(field, label\)/);
  assert.match(panelSource, /api\('\/account\/contact-verification\/request'/);
  assert.match(panelSource, /api\('\/account\/contact-verification\/confirm'/);
  assert.match(panelSource, /data-verify-contact/);
});
