const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

const CORE = 'src/client/ad1368115c7c3ae4.js';
const PANEL = 'src/client/680f87f2ec7473c2.js';
const ADMIN = 'src/client/93a41de00e82f453.js';
const TICKETS = 'src/client/262df0ac2310163c.js';
const TRACKING = 'src/client/aefbe585773be8e3.js';
const STOREFRONT_CHUNKS = [CORE, PANEL, TICKETS, TRACKING];

/* ---------------------------------------------------------------------------
 * The regression that broke the notifications button: a storefront chunk
 * calling a function only the admin chunk defines. Every one of those calls
 * fails with a ReferenceError the moment the admin bundle is not on the page.
 * ------------------------------------------------------------------------- */
function declaredNames(text) {
  const names = new Set();
  const rx = /^(?:async\s+)?function\s+([A-Za-z0-9_$]+)\s*\(|^(?:var|let|const)\s+([A-Za-z0-9_$]+)\s*=/gm;
  let match;
  while ((match = rx.exec(text))) names.add(match[1] || match[2]);
  return names;
}

test('shared UI primitives are not marooned in the admin chunk', () => {
  const core = read(CORE);
  // prettyConfirm is used by the account panel, the ticket view and order
  // cancellation, so it has to be somewhere all of them can see it.
  assert.match(core, /function prettyConfirm\(/);
  assert.doesNotMatch(read(ADMIN), /function prettyConfirm\(/);

  // and nobody should need to feel around for it any more
  for (const file of STOREFRONT_CHUNKS) {
    assert.doesNotMatch(read(file), /typeof\s+prettyConfirm\s*===\s*'function'/,
      `${file} still guards against prettyConfirm being absent`);
  }
});

test('every JS chunk is served to every page, so cross-chunk calls resolve', () => {
  const pipeline = read('src/services/assetPipeline.js');
  // Withholding a chunk per page is only safe once the chunk boundaries follow
  // the page boundaries; today they do not (compare/invoice live in the admin
  // bundle), so pageJsChunks must hand back the full list.
  assert.match(pipeline, /function pageJsChunks\(\)\s*\{\s*return jsChunks;/);
  const { pageJsChunks, jsChunks, assetManifest } = require('../src/services/assetPipeline');
  assert.equal(pageJsChunks().length, jsChunks.length);
  assert.equal(assetManifest('test').mode, 'backend-owned-chunks');
});

/* ---------------------------------------------------------------------------
 * Item 4 - deleting notifications
 * ------------------------------------------------------------------------- */
test('notifications can be cleared and removed one at a time', () => {
  const api = read('src/routes/api.js');
  assert.match(api, /router\.delete\('\/notifications',\s*requireAuth/);
  assert.match(api, /router\.delete\('\/notifications\/:id',\s*requireAuth/);

  const single = api.slice(api.indexOf("router.delete('/notifications/:id'"));
  // scoped to the caller: the lookup is filtered before anything is touched
  assert.match(single, /Notification\.findOne\(\{ _id: req\.params\.id, \.\.\.notificationFilter\(req\) \}\)/);
  // a personal row is deleted, and the delete is scoped a second time
  assert.match(single, /deleteOne\(\{ _id: notification\._id, user: req\.session\.user\.id \}\)/);
  // a broadcast is hidden for this viewer only, never deleted for everyone
  assert.match(single, /\$addToSet: \{ dismissedBy: req\.session\.user\.id/);
});

test('the notification controls are bound and report back in Persian', () => {
  const panel = read(PANEL);
  assert.match(panel, /\$\('\[data-user-notifications-delete\]'\)\?\.addEventListener\('click'/);
  assert.match(panel, /data-user-notification-remove/);
  assert.match(panel, /api\(`\/notifications\/\$\{encodeURIComponent\(id\)\}`, \{ method: 'DELETE' \}\)/);
  // feedback on both outcomes goes through the existing toast
  assert.match(panel, /toast\(result\.error \|\| result\.message\)/);
  // the remove control must not be nested inside the card button
  assert.match(panel, /<div class="notification-row">/);
});

/* ---------------------------------------------------------------------------
 * Item 3 - account settings validation surfaces as 422, never 500
 * ------------------------------------------------------------------------- */
test('account settings rejects bad input with 422 and Persian messages', () => {
  const api = read('src/routes/api.js');
  const route = api.slice(api.indexOf("router.patch('/account/settings'"), api.indexOf("router.get('/panel'"));
  for (const rx of [
    /نام و نام خانوادگی معتبر وارد کنید', 422/,
    /ایمیل معتبر نیست', 422/,
    /شماره موبایل حساب الزامی است', 422/,
    /ایمیل اطلاعیه معتبر نیست', 422/,
    /شماره موبایل اطلاعیه معتبر نیست', 422/
  ]) assert.match(route, rx);
  // a name or email already in use is a conflict, not a server fault
  assert.match(route, /نام یا ایمیل قبلاً برای حساب دیگری ثبت شده است', 409/);
});

test('the error handler maps schema and duplicate-key faults off 500', () => {
  const handler = read('src/middlewares/errorHandler.js');
  assert.match(handler, /err\.name === 'ValidationError' \|\| err\.name === 'CastError'/);
  assert.match(handler, /isDuplicateKey = err\.code === 11000/);
  assert.match(handler, /isDuplicateKey \? 409/);
  assert.match(handler, /isValidationError \? 422/);
});

test('every field the settings form posts is handled by the route', () => {
  const panel = read(PANEL);
  const api = read('src/routes/api.js');
  const route = api.slice(api.indexOf("router.patch('/account/settings'"), api.indexOf("router.get('/panel'"));
  const payload = panel.slice(panel.indexOf('const payload = {', panel.indexOf('bindAccountSettingsForm')));
  const fields = ['fullName', 'email', 'mobile', 'appearanceTheme', 'defaultPaymentMethod',
    'newsletterEnabled', 'newsletterEmail', 'newsletterMobile'];
  for (const field of fields) {
    assert.ok(payload.includes(field), `client stopped sending ${field}`);
    assert.ok(route.includes(field), `route does not read ${field}`);
  }
  for (const key of ['receiverName', 'province', 'city', 'postalCode', 'line']) {
    assert.ok(route.includes(key), `route does not persist checkout.${key}`);
  }
});

/* ---------------------------------------------------------------------------
 * Items 5a / 8 - no formatter may put markup into a text context
 * ------------------------------------------------------------------------- */
test('admin table cells never escape their own markup', () => {
  const admin = read(ADMIN);
  // adminValue is the TEXT formatter: its caller escapes it, so returning the
  // SVG mark from it printed the raw markup in every money column.
  const adminValue = admin.slice(admin.indexOf('function adminValue('), admin.indexOf('async function compare('));
  assert.doesNotMatch(adminValue, /fmtHtml\(/);
  assert.match(adminValue, /ADMIN_MONEY_COLUMNS\.has\(column\)\) return fmt\(/);
  // markup lives in the dedicated cell renderer instead
  assert.match(admin, /function adminCellHtml\(/);
  // The cell still gets its markup from adminCellHtml and nowhere else. The
  // data-label carries the column heading so the table can restack as cards
  // on a phone; it is escaped, because it is interpolated into an attribute.
  assert.match(admin, /<td data-label="\$\{escapeHtml\(adminColumnLabel\(column\)\)\}">\$\{adminCellHtml\(item\[column\], column, item\)\}<\/td>/);
  // the only escapeHtml(adminValue(...)) left is the one inside adminCellHtml,
  // which is where escaping the non-money columns is supposed to happen
  const escapes = [...admin.matchAll(/escapeHtml\(adminValue\(/g)];
  assert.equal(escapes.length, 1);
  const cellRenderer = admin.slice(admin.indexOf('function adminCellHtml('), admin.indexOf('function adminColumnLabel('));
  assert.match(cellRenderer, /escapeHtml\(adminValue\(/);
});

test('no price formatter output is passed through escapeHtml anywhere', () => {
  for (const file of [...STOREFRONT_CHUNKS, ADMIN, 'src/services/frontendRenderer.js', 'src/services/pageShell.js']) {
    assert.doesNotMatch(read(file), /escapeHtml\([^)]*\bfmtHtml\(/, `${file} escapes formatted markup`);
  }
});

test('the currency mark is drawn outlines referenced from one sprite', () => {
  const { currencySprite, tomanMark } = require('../src/services/currencyMark');
  const sprite = currencySprite();
  const inline = tomanMark();
  // never <text>: iOS Safari does not shape Arabic inside SVG text
  assert.doesNotMatch(sprite, /<text/);
  assert.doesNotMatch(inline, /<text/);
  // one <symbol> of path data per page, referenced by every price
  assert.match(sprite, /<symbol id="tomanMark" viewBox="[^"]+"><path d="M/);
  assert.match(inline, /<use href="#tomanMark"\/>/);
  assert.ok(inline.length < 200, 'per-price markup should be a reference, not the path data');

  // the client repeats the same markup; if the two viewBoxes drift the mark
  // renders squashed, so they are checked against each other here.
  const { TOMAN_VIEWBOX } = require('../src/services/currencyMark');
  assert.ok(read(CORE).includes(`viewBox="${TOMAN_VIEWBOX}"`),
    'client TOMAN_MARK_HTML viewBox no longer matches currencyMark.js');

  // it has to read as a mark, not as another word of body text
  const css = read('src/styles/d4f1c9a7e625308b.css');
  // slice to the rule's own closing brace rather than a fixed length, which
  // broke the moment the rule gained a comment
  const ruleStart = css.indexOf('.toman-mark {');
  const rule = css.slice(ruleStart, css.indexOf('}', ruleStart) + 1);
  // sized in em so it tracks the price; taller than before because the mark now
  // carries a rule beneath the word
  assert.match(rule, /height: \.\d+em/);
  assert.match(rule, /vertical-align: -?\.?\d*em|vertical-align: baseline/);
  assert.match(rule, /opacity: \./);
  assert.match(rule, /fill: currentColor/);
});

/* ---------------------------------------------------------------------------
 * Item 6 - one definition of the wallet minimum
 * ------------------------------------------------------------------------- */
test('the transaction bounds are 10,000 to 60,000,000 and defined once', () => {
  const env = require('../src/config/env');
  assert.equal(env.minWalletDeposit, 10000);
  assert.equal(env.maxWalletDeposit, 60000000);

  const api = read('src/routes/api.js');
  const route = api.slice(api.indexOf("router.post('/wallet/deposit'"), api.indexOf("router.post('/wallet/deposit'") + 1800);
  assert.match(route, /min: env\.minWalletDeposit/);
  assert.match(route, /amount < env\.minWalletDeposit/);
  // no hard-coded floor left in the route, the validator or the form
  assert.doesNotMatch(route, /10000/);
  assert.doesNotMatch(read(PANEL), /min="10000"/);
  // the form renders only the bounds the server actually sent
  assert.match(read(PANEL), /\$\{walletMin \? ` min="\$\{walletMin\}"` : ''\}/);
  assert.doesNotMatch(read(PANEL), /: 100000000;/);
  assert.match(api, /walletLimits: \{ min: env\.minWalletDeposit, max: env\.maxWalletDeposit \}/);
});

/* ---------------------------------------------------------------------------
 * Item 1 - updates apply themselves, with no prompt and no reload loop
 * ------------------------------------------------------------------------- */
test('the manual update prompt is gone everywhere', () => {
  for (const file of [...STOREFRONT_CHUNKS, ADMIN]) {
    const text = read(file);
    assert.doesNotMatch(text, /pwa-update-bar/, `${file} still builds the update bar`);
    assert.doesNotMatch(text, /showUpdatePrompt/, `${file} still calls the update prompt`);
    assert.doesNotMatch(text, /SKIP_WAITING/, `${file} still sends SKIP_WAITING`);
  }
  for (const file of fs.readdirSync(path.join(root, 'src/styles'))) {
    assert.doesNotMatch(read(path.join('src/styles', file)), /pwa-update-bar/, `${file} still styles the update bar`);
  }
});

test('a new worker takes over on its own without reloading in a loop', () => {
  const { serviceWorkerSource } = require('../src/services/pwa');
  const sw = serviceWorkerSource('test-version');
  assert.doesNotThrow(() => new Function(sw));
  assert.match(sw, /await self\.skipWaiting\(\)/);
  assert.match(sw, /await self\.clients\.claim\(\)/);
  // stale caches go on activate, so a page is never served a mix of builds
  assert.match(sw, /caches\.delete\(key\)/);
  // and the new version is announced so a client can reload at most once for it
  assert.match(sw, /type: 'CHAVILL_ACTIVATED', version: VERSION/);

  const core = read(CORE);
  assert.match(core, /const hadControllerAtStartup = Boolean\(navigator\.serviceWorker\.controller\)/);
  assert.match(core, /if \(!hadControllerAtStartup\) return;/);
  assert.match(core, /sessionStorage\.setItem\(UPDATE_RELOAD_KEY/);
  assert.match(core, /already === \(pendingUpdateVersion \|\| 'unknown'\)/);
});

test('a refresh never interrupts a visitor mid-task', () => {
  const core = read(CORE);
  const guard = core.slice(core.indexOf('function isSafeToRefresh()'), core.indexOf('function performUpdateRefresh()'));
  // money first: checkout and the payment result are never swapped underneath
  assert.match(core, /REFRESH_FORBIDDEN_PAGES = \['\/checkout', '\/payment-result'/);
  assert.match(guard, /REFRESH_FORBIDDEN_PAGES\.includes\(page\)/);
  // an open support conversation, a modal, an in-flight request, typed input
  assert.match(guard, /ticketRealtimeState\.socket/);
  assert.match(guard, /aria-modal="true"/);
  assert.match(guard, /data-busy="true"/);
  assert.match(guard, /hasUnsavedInput\(\)/);
  assert.match(core, /function hasUnsavedInput\(\)/);
});

/* ---------------------------------------------------------------------------
 * Item 7 - Instagram under the description on desktop only
 * ------------------------------------------------------------------------- */
test('the desktop footer shows a bare Instagram icon under the description', () => {
  const { renderPageShell } = require('../src/services/pageShell');
  const html = renderPageShell('/', 'test');
  // the icon-only anchor sits inside the brand column
  const brand = html.slice(html.indexOf('<div class="footer-brand">'), html.indexOf('</div><nav class="footer-links"'));
  assert.match(brand, /class="footer-social footer-social--brand"/);
  assert.doesNotMatch(brand, /<span>اینستاگرام چویل<\/span>/);
  // both anchors keep the destination and the safe rel
  const anchors = [...html.matchAll(/<a class="footer-social[^"]*"[^>]*>/g)].map((m) => m[0]);
  assert.equal(anchors.length, 2);
  for (const anchor of anchors) {
    assert.match(anchor, /href="https:\/\/instagram\.com\/Chavil\.perfume"/);
    assert.match(anchor, /target="_blank"/);
    assert.match(anchor, /rel="noopener noreferrer"/);
    assert.match(anchor, /aria-label="صفحه اینستاگرام چویل"/);
  }
  // the mobile treatment keeps its label
  assert.match(html, /<span>اینستاگرام چویل<\/span>/);

  const css = read('src/styles/d4f1c9a7e625308b.css');
  assert.match(css, /\.footer \.footer-social--brand \{ display: none; \}/);
  assert.match(css, /@media \(min-width: 1025px\) \{[\s\S]{0,400}\.footer \.footer-social--brand \{/);
});

/* ------------------------------------------------- user panel usability pass */

test('نمای کلی حساب یک اطلاعات را دو بار نشان نمی‌دهد', () => {
  const panel = read('src/client/680f87f2ec7473c2.js');
  const dashboard = panel.slice(panel.indexOf('<section id="dashboard"'), panel.indexOf('<section id="wallet"'));

  // The four tiles used to be dead numbers with a separate row of buttons
  // underneath pointing at the same four destinations, saying everything twice.
  // Each tile is now the shortcut itself.
  assert.doesNotMatch(dashboard, /panel-quick-actions/);
  for (const target of ['#wallet', '#orders', '#notifications', '#wishlist']) {
    assert.match(dashboard, new RegExp(`class="panel-summary-card[^"]*" href="${target}"`),
      `the ${target} tile should be its own shortcut`);
  }
  // The one action with no tile of its own keeps a place.
  assert.match(dashboard, /panel-support-line/);
  assert.match(dashboard, /href="\/contact"/);
});

test('بخش‌هایی که ساخته می‌شدند و بلافاصله حذف، دیگر ساخته نمی‌شوند', () => {
  const panel = read('src/client/680f87f2ec7473c2.js');
  // #profile, #addresses and #tickets were rendered into the panel and removed
  // again three lines later, so nothing in them was reachable by anyone.
  for (const call of ["$('#profile')?.remove()", "$('#addresses')?.remove()", "$('#tickets')?.remove()"]) {
    assert.ok(!panel.includes(call), `${call} should be gone along with what it removed`);
  }
  assert.doesNotMatch(panel, /<section id="profile"/);
  assert.doesNotMatch(panel, /<section id="tickets"/);
  // And the line that explained the shop's own session mechanics to a customer.
  assert.doesNotMatch(panel, /از نشست ورود شما دریافت شده است/);
});

test('تیکت‌ها و مرجوعی‌های باز که تا حالا نمایش داده نمی‌شدند، دیده می‌شوند', () => {
  const panel = read('src/client/680f87f2ec7473c2.js');
  // Both were fetched on every panel load and rendered nowhere.
  assert.match(panel, /const openFollowUps = \[/);
  assert.match(panel, /\(data\.tickets \|\| \[\]\)/);
  assert.match(panel, /\(data\.returns \|\| \[\]\)/);
  // Only what is still open: a closed ticket is not something to chase.
  assert.match(panel, /ticket\.status !== 'closed'/);
  assert.match(panel, /\['completed', 'rejected'\]\.includes\(request\.status\)/);
  // Hidden entirely when there is nothing outstanding, rather than an empty box.
  assert.match(panel, /\$\{openFollowUps\.length \? `<div class="panel-followups">/);
});

test('رنگ وضعیت سفارش همان واژگان مشترک دو پنل را دنبال می‌کند', () => {
  const panel = read('src/client/680f87f2ec7473c2.js');
  const css = read('src/styles/d4f1c9a7e625308b.css');

  // The vocabulary already existed in the stylesheet; the customer panel simply
  // never applied it, so every order state was the same neutral grey.
  assert.match(panel, /function orderStatusTone\(status, paymentStatus = ''\)/);
  assert.match(panel, /if \(paymentStatus === 'pending' \|\| status === 'pending'\) return 'is-wait';/);
  assert.match(panel, /if \(status === 'canceled' \|\| status === 'refunded'\) return 'is-stop';/);
  assert.match(panel, /if \(status === 'delivered'\) return 'is-ok';/);
  // Applied in both places an order state is shown to a customer.
  assert.match(panel, /order-status-chip \$\{orderStatusTone\(order\.status, order\.paymentStatus\)\}/);
  assert.match(panel, /order-status-chip \$\{orderStatusTone\(latestOrder\.status, latestOrder\.paymentStatus\)\}/);
  // Every tone the helper can return has to exist in the stylesheet.
  for (const tone of ['is-ok', 'is-wait', 'is-stop', 'is-idle', 'is-info']) {
    assert.match(css, new RegExp(`\.order-status-chip\.${tone}`), `${tone} must be defined`);
  }
});

test('کارت آخرین سفارش، کاری را که بیشتر لازم است یک کلیک دورتر می‌کند', () => {
  const panel = read('src/client/680f87f2ec7473c2.js');
  const dashboard = panel.slice(panel.indexOf('<section id="dashboard"'), panel.indexOf('<section id="wallet"'));

  // Tracking, the invoice, and paying an unpaid order: all reachable from the
  // overview instead of after a trip through the orders section.
  assert.match(dashboard, /href="\/tracking\?id=\$\{latestOrder\._id\}"/);
  assert.match(dashboard, /href="\/invoice\?id=\$\{latestOrder\._id\}"/);
  assert.match(dashboard, /data-order-resume-payment="\$\{latestOrder\._id\}"/);
  // The tracking code is the thing people come to copy.
  assert.match(dashboard, /latestOrder\.trackingCode/);
  // An account with no orders yet gets a sentence and a way forward.
  assert.match(dashboard, /هنوز سفارشی ثبت نکرده‌اید/);
});
