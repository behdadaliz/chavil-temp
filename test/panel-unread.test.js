const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const unread = require('../src/services/panelUnread');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

const at = (offsetMs) => new Date(Date.now() + offsetMs);

// ---------------------------------------------------------------- semantics

test('هر پنل فقط بخش‌هایی را نشان می‌دهد که واقعاً رویداد تازه دارند', () => {
  // Sections whose content is only ever written by staff carry no dot: another
  // admin editing a shipping cost is not news the team needs a badge for.
  for (const quiet of ['dashboard', 'categories', 'shippingMethods', 'campaigns', 'discounts', 'broadcasts', 'settings']) {
    assert.equal(unread.ADMIN_SECTIONS.includes(quiet), false, `${quiet} must not raise a dot`);
  }
  assert.deepEqual([...unread.ADMIN_SECTIONS], ['orders', 'notifications', 'products', 'users']);

  assert.equal(unread.USER_SECTIONS.includes('dashboard'), false, 'the landing view would only mirror its neighbours');
  assert.deepEqual([...unread.USER_SECTIONS], ['orders', 'notifications', 'wallet', 'wishlist']);
});

// ------------------------------------------------------------- the comparison

test('رویداد تازه‌تر از آخرین بازدید، نقطه همان بخش را روشن می‌کند', () => {
  const views = unread.viewMap([{ section: 'orders', viewedAt: at(-60_000) }]);
  const result = unread.resolveUnread({ orders: at(0), wallet: null }, views);
  assert.equal(result.orders, true, 'an order moved after the customer last looked');
  assert.equal(result.wallet, false, 'a section with no event is never unread');
});

test('باز کردن بخش، نقطه را پاک می‌کند', () => {
  const event = at(-60_000);
  // Before: never opened, so the event is unread.
  assert.equal(unread.resolveUnread({ orders: event }, unread.viewMap([])).orders, true);
  // After opening it now, the same event is behind the view.
  const afterView = unread.viewMap([{ section: 'orders', viewedAt: at(0) }]);
  assert.equal(unread.resolveUnread({ orders: event }, afterView).orders, false);
});

test('بخشی که هرگز باز نشده، با اولین رویداد خوانده‌نشده است', () => {
  assert.equal(unread.resolveUnread({ notifications: at(-1000) }, unread.viewMap([])).notifications, true);
  // ...but an empty section still shows nothing, even unopened.
  assert.equal(unread.resolveUnread({ notifications: null }, unread.viewMap([])).notifications, false);
});

test('رویدادی که در بخشِ همین حالا باز رخ دهد، دوباره اعلان نمی‌سازد', () => {
  // Viewing re-stamps the section, so an event that lands while it is open is
  // already behind the view and never raises a dot.
  const openedAt = at(0);
  const arrivedWhileOpen = at(-1);
  const views = unread.viewMap([{ section: 'notifications', viewedAt: openedAt }]);
  assert.equal(unread.resolveUnread({ notifications: arrivedWhileOpen }, views).notifications, false);
});

// ------------------------------------------------------------- scoping/storage

test('وضعیت خوانده‌شدن به ازای هر حساب ذخیره می‌شود، نه به‌صورت سراسری', () => {
  const models = read('src/models/index.js');
  const block = models.slice(models.indexOf('const PanelSectionView = new Schema('), models.indexOf('const StoreSetting = new Schema('));

  // One row per account per section: one admin reading the orders list must not
  // clear the dot for the rest of the team.
  assert.match(block, /user: \{ type: Schema\.Types\.ObjectId, ref: 'User', required: true \}/);
  assert.match(block, /panel: \{ type: String, enum: \['user', 'admin'\], required: true \}/);
  assert.match(block, /PanelSectionView\.index\(\{ user: 1, panel: 1, section: 1 \}, \{ unique: true \}\)/);

  // Stored server-side, so the same account sees the same state on another
  // device or after signing in again.
  assert.match(block, /viewedAt: \{ type: Date, default: Date\.now \}/);
});

test('محاسبه رویدادها به همان حسابی که می‌پرسد محدود است', () => {
  const api = read('src/routes/api.js');
  const fn = api.slice(api.indexOf('async function latestSectionEvents(req)'), api.indexOf("router.get('/panel/unread'"));

  // A customer only ever sees their own orders, wallet and notifications.
  assert.match(fn, /Order\.findOne\(\{ user: userId/);
  assert.match(fn, /WalletTransaction\.findOne\(\{ user: userId \}\)/);
  assert.match(fn, /Notification\.findOne\(\{ user: userId, readBy: \{ \$ne: userId \}/);

  // An admin's unread is their own reading history, not a shared flag.
  assert.match(fn, /audience: \{ \$in: \['admin', 'product_manager', 'all'\] \}/);
  assert.match(fn, /readBy: \{ \$ne: userId \}/);

  // The products dot is stock that needs attention, not any product edit.
  assert.match(fn, /stock: \{ \$lte: lowStockThreshold \}/);
});

test('مسیرهای نقطه‌ها نیازمند ورود و محدود به بخش‌های معتبرند', () => {
  const api = read('src/routes/api.js');
  assert.match(api, /router\.get\('\/panel\/unread', requireAuth/);
  assert.match(api, /router\.post\('\/panel\/unread\/:section\/seen', requireAuth, writeLimiter/);
  // An unknown or signal-less section is answered, not rejected: the client
  // should not need to know which sections carry a signal.
  assert.match(api, /if \(!panelUnread\.sectionsFor\(panel\)\.includes\(section\)\)/);
  assert.match(api, /return res\.json\(\{ panel, section, recorded: false \}\);/);
  // The view row is keyed on the asking account.
  assert.match(api, /\{ user: req\.session\.user\.id, panel, section \}/);
});

test('هر دو پنل هنگام باز شدن بخش، آن را خوانده‌شده ثبت می‌کنند', () => {
  const shared = read('src/client/ad1368115c7c3ae4.js');
  const user = read('src/client/680f87f2ec7473c2.js');
  const admin = read('src/client/93a41de00e82f453.js');

  assert.match(shared, /async function refreshPanelUnread\(\)/);
  assert.match(shared, /async function markPanelSectionSeen\(section\)/);
  // A cleared section clears on the next repaint rather than lingering.
  assert.match(shared, /\} else if \(dot\) \{\s*\n\s*dot\.setAttribute\('hidden', ''\);/);

  assert.match(user, /markPanelSectionSeen\(target\);/);
  assert.match(admin, /markPanelSectionSeen\(section\);/);
  // And the dots repaint when a live event arrives while another section is open.
  assert.match(shared, /refreshPanelUnread\(\);/);
});

/* --------------------------------------------- notification card proportions */

test('دکمه‌های کارت اعلان با طول متن پیام تغییر اندازه نمی‌دهند', () => {
  const panel = read('src/client/680f87f2ec7473c2.js');
  const admin = read('src/client/93a41de00e82f453.js');
  const css = read('src/styles/d4f1c9a7e625308b.css');

  // The controls live in their own column of fixed width, pinned to the top of
  // the row. Centred, they drifted to the middle of a very tall card and read
  // as though the button had grown with the text beside it.
  assert.match(css, /\.notification-row-controls \{[\s\S]*?width: 46px;[\s\S]*?align-self: start;/);
  assert.match(css, /\.notification-remove \{[\s\S]*?width: 40px;[\s\S]*?min-height: 40px;/);
  assert.match(css, /\.notification-open-label \{[^}]*width: 46px; min-height: 22px;/);

  // The message is what gives, not the buttons.
  assert.match(css, /\.notification-card p \{[\s\S]*?-webkit-line-clamp: 3;/);
  assert.match(css, /\.notification-row\.is-expanded \.notification-card p \{/);

  // Both panels render the same structure, so they cannot drift apart.
  for (const [name, source] of [['user panel', panel], ['admin', admin]]) {
    assert.match(source, /class="notification-row"/, `${name} wraps notifications in a row`);
    assert.match(source, /data-notification-expand hidden/, `${name} carries the expander`);
  }
  assert.match(admin, /bindNotificationExpanders\?\.\(\)/);
});

test('«نمایش کامل» فقط وقتی پیدا می‌شود که متن واقعاً بریده شده باشد', () => {
  const panel = read('src/client/680f87f2ec7473c2.js');
  const bind = panel.slice(panel.indexOf('function bindNotificationExpanders('), panel.indexOf('async function bindPushDeviceRow('));

  // Whether a message is clipped is only knowable after layout, so it is
  // measured rather than guessed from the character count.
  assert.match(bind, /text\.scrollHeight - text\.clientHeight < 4/);
  assert.match(bind, /expand\.hidden = false;/);
  // Clicking it must not also open the notification the card links to.
  assert.match(bind, /event\.stopPropagation\(\);/);
  assert.match(bind, /open \? 'بستن' : 'نمایش کامل'/);
});
