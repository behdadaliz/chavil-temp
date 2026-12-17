const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { requireRole } = require('../src/middlewares/auth');
const { markProvisionedMobileVerified } = require('../src/services/adminBootstrap');
const {
  ARCHIVE_AFTER_DAYS, ABANDONED_ARCHIVE_AFTER_HOURS,
  archiveCutoff, abandonedCutoff, archivableFilter
} = require('../src/services/orderArchive');
const { FakeCollection, matches } = require('./helpers/fakeStore');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const api = read('src/routes/api.js');
const adminUi = read('src/client/93a41de00e82f453.js');
const panelUi = read('src/client/680f87f2ec7473c2.js');

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-09-14T12:00:00.000Z');
const ago = (ms) => new Date(NOW - ms);

/* ============================ 1. the user edit form ===================== */

test('the admin user form carries every field on the account an admin may change', () => {
  const resource = adminUi.slice(adminUi.indexOf('  users: {'), adminUi.indexOf('  orders: {'));
  for (const field of ['fullName', 'username', 'mobile', 'email', 'role', 'status']) {
    assert.match(resource, new RegExp(`name: '${field}'`), `the form is missing ${field}`);
  }
  // A bare select shows only its current value, which read as a stray «مشتری»
  // sitting between the labelled inputs.
  assert.match(resource, /name: 'role', label: 'نقش', type: 'select', captioned: true/);
  assert.match(resource, /name: 'status', label: 'وضعیت', type: 'select', captioned: true/);
  // The server decides what may actually be written, so the two must agree.
  assert.match(api, /users: new Set\(\['fullName', 'username', 'email', 'mobile', 'role', 'status'\]\)/);

  // Credentials and machine-owned identifiers stay off the form on purpose.
  for (const forbidden of ['passwordHash', 'referralCode', 'twoFactor', 'activeSessions', 'fullNameKey']) {
    assert.doesNotMatch(resource, new RegExp(`name: '${forbidden}'`), `${forbidden} must not be editable here`);
  }
  // And the allowlist strips them even if a request names them anyway.
  assert.match(api, /for \(const field of \['_id', '__v', 'createdAt', 'updatedAt', 'passwordHash'/);
});

test('mobile and email are held to the same rules and uniqueness as the username', () => {
  const identity = api.slice(
    api.indexOf('async function applyAdminUserIdentity('),
    api.indexOf('function normalizeCategoryBranches(')
  );
  // Normalised before it is compared, so 0912... and +98912... cannot both live.
  assert.match(identity, /const mobile = normalizeIranMobile\(raw\)/);
  assert.match(identity, /شماره موبایل معتبر نیست/);
  assert.match(identity, /این شماره موبایل قبلاً برای حساب دیگری ثبت شده است/);
  assert.match(identity, /این ایمیل قبلاً برای حساب دیگری ثبت شده است/);
  // Each conflict lookup excludes the account being edited, or a no-op save of
  // a user's own number would report a conflict with themselves.
  assert.equal((identity.match(/targetId \? \{ _id: \{ \$ne: targetId \} \} : \{\}/g) || []).length, 4);
  // Blank means "leave it", never "clear it": both are sign-in identifiers.
  assert.match(identity, /if \(!raw\) \{\s*delete payload\.mobile;/);
  assert.match(identity, /if \(!email\) \{\s*delete payload\.email;/);
  // Errors name their field, so the form can point at the offending input.
  assert.match(identity, /422, \{ field: 'mobile' \}/);
  assert.match(identity, /409, \{ field: 'email' \}/);
});

test('last seen is recorded, but not on every single request', () => {
  const auth = read('src/middlewares/auth.js');
  const models = read('src/models/index.js');
  assert.match(models, /lastSeenAt: \{ type: Date, index: true \}/);

  // One conditional write: it matches nothing unless the stored stamp is
  // already older than the throttle, so a burst of requests costs one write.
  assert.match(auth, /const LAST_SEEN_THROTTLE_MS = 5 \* 60 \* 1000;/);
  assert.match(auth, /\$or: \[\{ lastSeenAt: \{ \$exists: false \} \}, \{ lastSeenAt: \{ \$lt: new Date\(Date\.now\(\) - LAST_SEEN_THROTTLE_MS\) \} \}\]/);
  assert.match(auth, /\{ \$currentDate: \{ lastSeenAt: true \} \}/);

  // The column is on the list, and reads as words rather than a raw timestamp.
  assert.match(adminUi, /columns: \['fullName', 'username', 'customerSegment', 'successfulOrders', 'totalSpent', 'role', 'status', 'walletBalance', 'lastSeenAt'\]/);
  assert.match(adminUi, /lastSeenAt: 'آخرین بازدید'/);
});

test('the last-seen label is relative and readable', () => {
  const source = adminUi.slice(adminUi.indexOf('function lastSeenLabel('), adminUi.indexOf('function adminValue('));
  const context = { faDate: () => 'ABSOLUTE', Date, Number, Math };
  vm.createContext(context);
  vm.runInContext(source, context);
  const label = (msAgo) => context.lastSeenLabel(msAgo === null ? null : new Date(Date.now() - msAgo));

  assert.equal(label(null), 'هرگز', 'an account that never signed in says so');
  assert.equal(label(0), 'همین حالا');
  // Inside the server-side throttle window, "now" is the only honest answer.
  assert.equal(label(4 * 60 * 1000), 'همین حالا');
  assert.equal(label(25 * 60 * 1000), '۲۵ دقیقه پیش');
  assert.equal(label(3 * 60 * 60 * 1000), '۳ ساعت پیش');
  assert.equal(label(30 * 60 * 60 * 1000), 'دیروز');
  assert.equal(label(4 * DAY), '۴ روز پیش');
  // Past a week the relative form stops helping and it hands back to the date.
  assert.equal(label(40 * DAY), 'ABSOLUTE');
});

test('wallet credit lives on the same form, but the money still takes the audited path', () => {
  // One place to edit an account: the standalone action is gone.
  assert.doesNotMatch(adminUi, /data-admin-wallet/);
  assert.doesNotMatch(adminUi, /function renderWalletAdjustment\(/);
  assert.match(adminUi, /name: 'walletAdjustment'/);
  assert.match(adminUi, /name: 'walletAdjustmentNote'/);
  assert.match(adminUi, /bindWalletCreditSection\(editor, key, item\)/);

  // The amount is never pre-filled from the record, so re-saving the form
  // cannot silently apply the same adjustment twice.
  const walletInput = adminUi.slice(adminUi.indexOf('if (field.wallet) return `<label class="admin-wallet-field"><span>${escapeHtml(field.label)}</span><input'));
  assert.match(walletInput.slice(0, 400), /value=""/);

  // The amount is a `number` field, so its branch has to sit at the top level
  // of adminField -- not inside the `select` block, where it would never be
  // reached and the field would fall through to the plain-text branch and
  // never make it into the section.
  const renderer = adminUi.slice(adminUi.indexOf('function adminField(field, item) {'), adminUi.indexOf('function openUserNotification('));
  const selectBlock = renderer.slice(
    renderer.indexOf("if (field.type === 'select') {"),
    renderer.indexOf("if (field.type === 'checkbox') {")
  );
  assert.ok(
    !selectBlock.includes('admin-wallet-field'),
    'the wallet input branch must not be nested inside the select branch'
  );
  // And it is matched before the plain-text branch, which its hint would
  // otherwise claim first.
  assert.ok(renderer.indexOf('if (field.wallet) return `<label class="admin-wallet-field"><span>${escapeHtml(field.label)}</span><input') < renderer.indexOf('if (field.hint || field.dir) {'));

  // The money still goes to the endpoint that owns idempotency, the balance
  // guard, the ledger row and the wallet.adjust audit entry.
  const save = adminUi.slice(adminUi.indexOf('async function saveAdminItem('), adminUi.indexOf('function sanitizeRichEditorMarkup('));
  assert.match(save, /delete payload\.walletAdjustment;/);
  assert.match(save, /delete payload\.walletAdjustmentNote;/);
  assert.match(save, /api\('\/admin\/wallet-adjust'/);
  assert.match(save, /'Idempotency-Key': idempotencyKey/);
  // Credited only after the account fields saved, so a rejected edit never
  // leaves money moved against a form the admin has to submit again.
  assert.ok(save.indexOf('await api(path, { method, body: payload })') < save.indexOf("api('/admin/wallet-adjust'"));
  assert.match(api, /router\.post\('\/admin\/wallet-adjust', requireRole\('admin'\), audit\('wallet\.adjust', 'Wallet'\)/);
});

/* ============================ 2. admin mobile ========================== */

test('the admin mobile that came from the environment counts as verified', () => {
  // The number the environment provided, on the account that has it: stamped.
  const fresh = { mobile: '09120000000' };
  assert.equal(markProvisionedMobileVerified(fresh, '09120000000'), true);
  assert.ok(fresh.mobileVerifiedAt instanceof Date);

  // Already verified: left exactly as it was, never re-stamped.
  const previously = new Date('2026-01-01T00:00:00.000Z');
  const already = { mobile: '09120000000', mobileVerifiedAt: previously };
  assert.equal(markProvisionedMobileVerified(already, '09120000000'), false);
  assert.equal(already.mobileVerifiedAt, previously);

  // THE SCOPE: an admin who changed their number through the panel has a
  // different one on the account, and it stays unverified until a real code
  // comes back. Nothing here exempts an admin from verifying a new number.
  const changed = { mobile: '09350001111' };
  assert.equal(markProvisionedMobileVerified(changed, '09120000000'), false);
  assert.equal(changed.mobileVerifiedAt, undefined);

  // No number configured means nothing to trust and nothing to stamp.
  assert.equal(markProvisionedMobileVerified({ mobile: '09120000000' }, ''), false);
});

test('no check anywhere was bypassed for the admin role', () => {
  const bootstrap = read('src/services/adminBootstrap.js');
  // The gate that needed this still reads the account's own verified stamp --
  // it was not relaxed for admins; the data is simply correct now.
  assert.match(api, /if \(!mobile \|\| !admin\.mobileVerifiedAt\)/);
  assert.doesNotMatch(bootstrap, /role === 'admin' \?/);
  // Both env-provisioned admins are covered, and only at provisioning time:
  // one definition plus the two paths that adopt an admin account that already
  // existed, then the two paths that create one outright.
  assert.equal((bootstrap.match(/markProvisionedMobileVerified\(/g) || []).length, 3);
  assert.match(bootstrap, /mobileVerifiedAt: new Date\(\),/, 'a newly created primary admin is stamped');
  assert.match(bootstrap, /admin\.mobileVerifiedAt = admin\.mobileVerifiedAt \|\| new Date\(\)/, 'and so is the secondary');
  // The stamp is applied at provisioning only -- never from a request handler.
  assert.doesNotMatch(api, /markProvisionedMobileVerified/);
});

/* ================= 3 + 6. archiving cancelled and abandoned ============= */

test('a cancelled order is archived after thirty days, by the delivered-order mechanism', () => {
  const filter = archivableFilter(NOW);
  const store = new FakeCollection([
    { _id: 'delivered-old', status: 'delivered', deliveredAt: ago(40 * DAY) },
    { _id: 'delivered-new', status: 'delivered', deliveredAt: ago(10 * DAY) },
    { _id: 'canceled-old', status: 'canceled', canceledAt: ago(40 * DAY) },
    { _id: 'canceled-new', status: 'canceled', canceledAt: ago(10 * DAY) },
    { _id: 'canceled-29d', status: 'canceled', canceledAt: ago(29 * DAY) },
    { _id: 'canceled-no-date', status: 'canceled' },
    { _id: 'already-archived', status: 'canceled', canceledAt: ago(40 * DAY), archivedAt: ago(DAY) },
    { _id: 'still-open', status: 'processing', canceledAt: ago(40 * DAY) }
  ]);
  const swept = store.docs.filter((doc) => matches(doc, filter)).map((doc) => doc._id);

  assert.deepEqual(swept.sort(), ['canceled-old', 'delivered-old']);
  // The existing delivered-order behaviour is untouched by the widening.
  assert.ok(swept.includes('delivered-old'));
  assert.ok(!swept.includes('delivered-new'));
  // A cancellation under the window, or with no date at all, is left alone.
  assert.ok(!swept.includes('canceled-new'));
  assert.ok(!swept.includes('canceled-29d'));
  assert.ok(!swept.includes('canceled-no-date'), 'orders from before canceledAt existed stay visible');
  assert.ok(!swept.includes('already-archived'));
  assert.ok(!swept.includes('still-open'));
  assert.equal(ARCHIVE_AFTER_DAYS, 30);
});

test('abandoned checkouts are retired sooner, deliberate cancellations are not', () => {
  const filter = archivableFilter(NOW);
  const store = new FakeCollection([
    // An expired checkout: cancelled by the sweep, so it carries abandonedAt.
    { _id: 'abandoned', status: 'canceled', canceledAt: ago(2 * DAY), abandonedAt: ago(2 * DAY) },
    { _id: 'abandoned-fresh', status: 'canceled', canceledAt: ago(3 * 60 * 60 * 1000), abandonedAt: ago(3 * 60 * 60 * 1000) },
    // Cancelled by a person: no abandonedAt, so it waits the full thirty days.
    { _id: 'admin-cancelled', status: 'canceled', canceledAt: ago(2 * DAY) }
  ]);
  const swept = store.docs.filter((doc) => matches(doc, filter)).map((doc) => doc._id);

  assert.deepEqual(swept, ['abandoned']);
  assert.ok(!swept.includes('abandoned-fresh'), 'a day is allowed for the customer to come back');
  assert.ok(!swept.includes('admin-cancelled'), 'a deliberate cancellation is never swept early');
  assert.equal(ABANDONED_ARCHIVE_AFTER_HOURS, 24);
  assert.equal(abandonedCutoff(NOW).getTime(), NOW - DAY);
  assert.ok(abandonedCutoff(NOW) > archiveCutoff(NOW));
});

test('archiving still deletes nothing, through one sweep rather than two', () => {
  const service = read('src/services/orderArchive.js');
  assert.doesNotMatch(service, /deleteOne|deleteMany|findOneAndDelete|remove\(/);
  assert.match(service, /\$currentDate: \{ archivedAt: true \}/);
  // One sweep, one flag, one timer -- not a second parallel cleanup.
  assert.equal((service.match(/setInterval\(/g) || []).length, 1);
  assert.equal((service.match(/Order\.updateMany\(/g) || []).length, 1);
});

test('the cancellation date is stamped once, and only an expiry marks an order abandoned', () => {
  const models = read('src/models/index.js');
  assert.match(models, /canceledAt: Date,/);
  assert.match(models, /abandonedAt: Date,/);

  // Only an expiry marks an order abandoned; every other reason is a plain
  // cancellation on the ordinary clock.
  const stamps = api.slice(api.indexOf('function cancellationStamps('), api.indexOf('async function releaseWalletReservation('));
  assert.match(stamps, /const expired = String\(reason \|\| ''\) === 'reservation_expired'/);
  assert.match(stamps, /\{ canceledAt: true, \.\.\.\(expired \? \{ abandonedAt: true \} : \{\}\) \}/);

  // An admin cancelling from the panel stamps it once and never moves it.
  assert.match(api, /const marksCanceled = req\.body\.status === 'canceled' && !currentOrder\.canceledAt;/);
  assert.match(api, /\.\.\.\(marksCanceled \? \{ canceledAt: true \} : \{\}\)/);
});

/* ===================== 4 + 5. the right refusal codes =================== */

test('an anonymous request gets 401 and a wrong-role one gets 403', () => {
  const guard = requireRole('admin');
  const run = (sessionUser) => {
    let status = 'allowed';
    guard({ session: { user: sessionUser }, originalUrl: '/api/admin/users' }, {}, (error) => {
      if (error) status = error.statusCode || 'error';
    });
    return status;
  };

  // "We do not know who you are." Signing in is the answer.
  assert.equal(run(null), 401);
  assert.equal(run(undefined), 401);
  // "We know who you are, and you still may not." Signing in changes nothing.
  assert.equal(run({ role: 'customer' }), 403);
  assert.equal(run({ role: 'product_manager' }), 403);
  assert.equal(run({ role: 'admin' }), 'allowed');

  // Both messages are Persian and say which of the two actually happened.
  const messageFor = (sessionUser) => {
    let message = '';
    guard({ session: { user: sessionUser }, originalUrl: '/api/admin/users' }, {}, (error) => { message = error?.message || ''; });
    return message;
  };
  assert.equal(messageFor(null), 'برای ادامه وارد حساب کاربری شوید');
  assert.equal(messageFor({ role: 'customer' }), 'دسترسی شما مجاز نیست');
  assert.notEqual(messageFor(null), messageFor({ role: 'customer' }));
});

test('every admin route sits behind the same guard and answers with clear JSON', () => {
  // Every /admin route inherits requireAuth (401) before requireRole (403).
  assert.match(api, /router\.use\('\/admin', requireAuth, requireRole\('admin', 'product_manager'\), adminLimiter\)/);
  // requireAuth itself answers 401 for a missing, dead or revoked session.
  const auth = read('src/middlewares/auth.js');
  assert.match(auth, /if \(!sessionUser\) return next\(new AppError\('برای ادامه وارد حساب کاربری شوید', 401\)\)/);
  assert.match(auth, /نشست شما منقضی یا لغو شده است؛ دوباره وارد شوید\.', 401/);
  // The error handler turns any of them into a JSON body carrying the message.
  const handler = read('src/middlewares/errorHandler.js');
  assert.match(handler, /const status = err\.statusCode \|\|/);
  assert.match(handler, /res\.status\(status\)\.json\(\{/);
});

test('the admin panel page answers a non-admin with a real, readable 403', () => {
  const server = read('server.js');
  // Not a bare text body that reads like a browser network error any more.
  assert.doesNotMatch(server, /refused to connect/);
  assert.match(server, /res\.status\(403\)\.sendFile\(path\.join\(__dirname, 'public', '403\.html'\)\)/);
  // An API-style caller gets the same code, as JSON.
  assert.match(server, /if \(!req\.accepts\('html'\)\) return res\.status\(403\)\.json/);
  assert.match(server, /app\.get\(env\.adminPanelPath, requireVerifiedAdminPage/);

  // The page itself is a real page, in the 404 page's design language.
  const forbidden = read('public/403.html');
  const notFound = read('public/404.html');
  assert.match(forbidden, /<html lang="fa" dir="rtl">/);
  assert.match(forbidden, /۴۰۳/);
  assert.match(forbidden, /دسترسی به این صفحه مجاز نیست/);
  assert.match(forbidden, /class="not-found"/);
  // Same self-hosted fonts and palette, so it cannot drift from the 404 page.
  assert.ok(forbidden.includes('/fonts/vazirmatn-arabic.84a382e46c.woff2'));
  assert.ok(forbidden.includes('--cv-brand:#0a8062'));
  assert.equal(
    forbidden.slice(forbidden.indexOf('<style>'), forbidden.indexOf('</style>')),
    notFound.slice(notFound.indexOf('<style>'), notFound.indexOf('</style>')),
    'the 403 page reuses the 404 page stylesheet verbatim'
  );
  // It must never be indexed, and it offers the way back in.
  assert.match(forbidden, /noindex,nofollow/);
  assert.match(forbidden, /href="\/login"/);
});

/* ===================== 6. a dead retry never reaches the gateway ======== */

test('retrying payment on an expired reservation never reaches the gateway', () => {
  const route = api.slice(
    api.indexOf("router.post('/orders/:id/resume-payment'"),
    api.indexOf('// Put an order\'s items back in the cart.')
  );
  // The expiry is read before anything else decides what to do.
  assert.match(route, /const reservationExpired = Boolean\(order\.stockReservationExpiresAt\)/);
  assert.ok(route.indexOf('reservationExpired') < route.indexOf('zarinpal.startPayUrl'));

  // A live reservation still replays its authority; an expired one cannot.
  assert.match(route, /if \(!reservationExpired && current\?\.status === 'pending' && current\.authority && zarinpal\.validAuthority\(current\.authority\)\)/);

  // Paid-but-lost-callback is still checked FIRST, so a customer who actually
  // paid is told so instead of having their order cancelled underneath them.
  assert.ok(route.indexOf("verifyAndFinalizePayment(latest, 'customer.order-resume')") < route.indexOf('if (reservationExpired) {'));

  // Then the hold is released here and now, not left for the next sweep tick.
  assert.match(route, /await releaseWalletReservation\(order\._id, 'reservation_expired'\)/);
  assert.match(route, /status: 'expired'/);
  assert.match(route, /مهلت نگه‌داشتن این سفارش تمام شده و پرداخت آن دیگر ممکن نیست/);
  assert.match(route, /canReorder: true/);
});

test('an abandoned order can be put back in the cart without being revived', () => {
  const reorder = api.slice(api.indexOf("router.post('/orders/:id/reorder'"));
  const handler = reorder.slice(0, reorder.indexOf('const ids = ['));
  // A paid order, or one that was cancelled without ever being paid.
  assert.match(handler, /\{ paymentStatus: 'success' \},\s*\{ status: 'canceled', paymentStatus: \{ \$ne: 'success' \} \}/);
  // Still the caller's own order only.
  assert.match(handler, /user: req\.session\.user\.id/);
  // Nothing is resurrected: the order stays cancelled and every line is
  // re-checked against today's catalogue, so it confers no claim on price.
  assert.doesNotMatch(handler, /paymentStatus: 'pending'/);
  assert.match(reorder.slice(0, 3000), /status: 'active'/);

  // The offer is a standing button in the list, not a modal that vanishes.
  assert.match(panelUi, /order\.status === 'canceled' && order\.paymentStatus !== 'success' \? `<button class="btn secondary" type="button" data-reorder="\$\{order\._id\}">خرید دوباره<\/button>`/);
  assert.match(panelUi, /if \(result\.status === 'expired'\)/);
});

/* ===================== 7. roots only in the category list =============== */

test('the category list shows roots only and subcategories stay in the edit view', () => {
  const resource = adminUi.slice(adminUi.indexOf('  categories: {'), adminUi.indexOf('  users: {'));
  const body = resource.slice(resource.indexOf('listRows(rows = [])'));
  const source = body.slice(0, body.indexOf('\n    },') + 6);
  const context = { Map, String, Number };
  vm.createContext(context);
  // Declared onto the context (not with `const`, which would stay internal).
  vm.runInContext(`listRows = function ${source.replace('listRows', '')}`, context);

  const rows = [
    { _id: 'r1', title: 'عطر مردانه', parentId: null, pathIds: ['r1'] },
    { _id: 'c1', title: 'شرقی', parentId: 'r1', pathIds: ['r1', 'c1'] },
    { _id: 'g1', title: 'شرقی چوبی', parentId: 'c1', pathIds: ['r1', 'c1', 'g1'] },
    { _id: 'r2', title: 'ست هدیه', parentId: null, pathIds: ['r2'] }
  ];
  const listed = context.listRows(rows);

  assert.deepEqual(listed.map((row) => row._id), ['r1', 'r2'], 'only roots are listed');
  // The count reaches all the way down, not just to the direct children.
  assert.equal(listed.find((row) => row._id === 'r1').childCount, 2);
  assert.equal(listed.find((row) => row._id === 'r2').childCount, 0);

  // The table shows the roots; the form behind it still receives every row,
  // or the branch editor would believe each root was childless.
  assert.match(adminUi, /function renderAdminTable\(key, resource, rows, dataRows = rows\)/);
  assert.match(adminUi, /JSON\.stringify\(dataRows\)/);
  assert.match(adminUi, /renderAdminTable\(key, resource, listed, rows\)/);
  assert.match(adminUi, /const listed = resource\.listRows \? resource\.listRows\(rows\) : rows;/);

  // Nothing was taken away: subcategories are still managed, at any depth.
  assert.match(resource, /type: 'category-branch-editor'/);
  assert.match(adminUi, /categoryBranchMarkup\(child, categories, depth \+ 1\)/);
  assert.match(adminUi, /data-category-add-child/);
  // And the endpoint still returns the whole tree for them to be drawn from.
  assert.match(api, /if \(name === 'categories'\) return res\.json\(enrichCategories\(rows\)\)/);
});

/* ===================== 8. exactly one alert per failed payment ========== */

test('one failed payment raises exactly one admin notification', async () => {
  const source = api.slice(api.indexOf('async function claimPaymentAdminAlert('), api.indexOf('function cancellationStamps('));
  const payments = new FakeCollection([{ _id: 'p1' }, { _id: 'p2' }]);
  const context = {
    Payment: { updateOne: (filter, update) => Promise.resolve(payments.updateOne(filter, update)) },
    Number,
    Promise
  };
  vm.createContext(context);
  vm.runInContext(source, context);

  // The very scenario that used to page the admin once a minute: the
  // reservation sweep re-observing the same dead payment, over and over.
  const attempts = [];
  for (let tick = 0; tick < 12; tick++) {
    attempts.push(await context.claimPaymentAdminAlert('p1', 'amountMismatch'));
  }
  assert.equal(attempts.filter(Boolean).length, 1, 'exactly one notification is raised');
  assert.equal(attempts[0], true, 'and it is the first observation that raises it');

  // Concurrent callers cannot both believe they are first.
  const raced = await Promise.all([
    context.claimPaymentAdminAlert('p2', 'paidNotVerified'),
    context.claimPaymentAdminAlert('p2', 'paidNotVerified'),
    context.claimPaymentAdminAlert('p2', 'paidNotVerified')
  ]);
  assert.equal(raced.filter(Boolean).length, 1);

  // A different problem with the same payment is still worth hearing about.
  assert.equal(await context.claimPaymentAdminAlert('p1', 'paidNotVerified'), true);
  // And a different payment is a different alert.
  assert.equal(await context.claimPaymentAdminAlert('p2', 'amountMismatch'), true);

  // The claim and the write are one atomic step, as every other claim here is.
  assert.match(source, /\{ _id: paymentId, \[field\]: \{ \$exists: false \} \}/);
  assert.match(source, /\{ \$currentDate: \{ \[field\]: true \} \}/);
});

test('all three places that alert the admin about a payment sit behind that claim', () => {
  const models = read('src/models/index.js');
  assert.match(models, /adminAlerts: \{/);
  assert.match(models, /amountMismatch: Date,/);
  assert.match(models, /paidNotVerified: Date/);

  // Every Notification.create for an admin payments alert is guarded.
  assert.match(api, /if \(\[-50, -52, -53\]\.includes\(verifyCode\) && await claimPaymentAdminAlert\(claimed\._id, 'amountMismatch'\)\)/);
  assert.match(api, /if \(await claimPaymentAdminAlert\(payment\._id, 'paidNotVerified'\)\)/);
  assert.match(api, /if \(await claimPaymentAdminAlert\(knownPayment\._id, 'paidNotVerified'\)\)/);
  assert.equal((api.match(/claimPaymentAdminAlert\(/g) || []).length, 4, 'one definition, three call sites');

  // The sweep and the callback share one key: "paid but not verifiable" is one
  // problem, whichever code path happens to notice it first.
  const sweep = api.slice(api.indexOf('async function runPaymentReservationSweep('), api.indexOf('function startPaymentReservationSweep('));
  assert.match(sweep, /claimPaymentAdminAlert\(payment\._id, 'paidNotVerified'\)/);
});
