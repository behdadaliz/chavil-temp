const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('نظرات و پرسش‌های محصول یک درخت گفت‌وگو با حذف نرم هستند', () => {
  const models = read('src/models/index.js');
  assert.match(models, /parent:\s*\{ type: Schema\.Types\.ObjectId, ref: 'ProductQuestion' \}/);
  assert.match(models, /root:\s*\{ type: Schema\.Types\.ObjectId, ref: 'ProductQuestion' \}/);
  assert.match(models, /isQuestion:\s*\{ type: Boolean, default: false \}/);
  assert.match(models, /deletedBy:\s*\{ type: Schema\.Types\.ObjectId, ref: 'User' \}/);
  assert.match(models, /ProductQuestion\.index\(\{ product: 1, parent: 1, createdAt: 1 \}\)/);
});

test('ثبت نظر، پرسش، پاسخ و حذف با مسیرهای زمینه‌ای محصول انجام می‌شود', () => {
  const routes = read('src/routes/api.js');
  assert.match(routes, /router\.post\('\/products\/:id\/discussions'/);
  assert.match(routes, /router\.post\('\/products\/:product\/discussions\/:parent\/replies'/);
  assert.match(routes, /router\.delete\('\/products\/:product\/discussions\/:entry'/);
  assert.match(routes, /entry\.deletedAt = new Date\(\)/);
  assert.match(routes, /serializeDiscussions\(rows, \{/);
  assert.doesNotMatch(routes, /router\.patch\('\/admin\/questions/);
  assert.doesNotMatch(routes, /questions:\s*ProductQuestion/);
});

test('پرسش‌ها و پاسخ‌ها اعلان مستقیم به همان پیام می‌سازند', () => {
  const routes = read('src/routes/api.js');
  assert.match(routes, /#discussion-\$\{entryId\}/);
  assert.match(routes, /title: 'پرسش جدید درباره محصول'/);
  assert.match(routes, /title: 'پاسخ جدید به پیام شما'/);
  assert.match(routes, /title: 'پاسخ جدید در نظرات محصول'/);
  assert.match(routes, /realtime\.publishLiveEvent\('notification:update'/);
});

test('رابط نظرات نام نمایشی، نشان خریدار، پاسخ درختی و تیک پرسش دارد', () => {
  const renderer = read('src/services/frontendRenderer.js');
  const client = read('src/client/680f87f2ec7473c2.js');
  const css = read('src/styles/d4f1c9a7e625308b.css');
  assert.match(renderer, /نظرات و پرسش‌ها/);
  assert.match(renderer, /سوالی در مورد محصول نوشتید؟/);
  assert.match(renderer, /خریدار محصول/);
  assert.match(renderer, /data-discussion-reply=/);
  assert.match(renderer, /discussion-children/);
  assert.doesNotMatch(renderer, /author\.username|user\?\.username/);
  assert.match(client, /\/discussions\/\$\{parentId\}\/replies/);
  assert.match(client, /scrollIntoView\(\{ behavior: 'smooth', block: 'center' \}\)/);
  assert.match(css, /\.discussion-children\s*\{/);
  assert.match(css, /\.discussion-node\.is-highlighted/);
});

test('کارت محصول هیچ دکمه‌ای ندارد و هیچ اثری از ردیف عملیات باقی نمانده است', () => {
  const css = read('src/styles/d4f1c9a7e625308b.css');
  const renderer = require('../src/services/frontendRenderer');
  // The floating glass group that hovered over the image went first, then the
  // action row that replaced it. The final card has no controls at all: every
  // action lives on the product page, and the card is one link to it.
  assert.doesNotMatch(css, /product-icon-actions/);
  assert.doesNotMatch(css, /data-card-reveal/);
  assert.doesNotMatch(css, /\.product-card-actions/);
  assert.doesNotMatch(css, /\.product-card-tag/);

  const card = renderer.productCard(
    { _id: 'p1', slug: 'p1', title: 'عطر', price: 100000, stock: 3, variants: [], specifications: [] },
    { wishlist: new Set(['p1']), cartQuantities: new Map([['p1', 1]]) }
  );
  assert.doesNotMatch(card, /<button/);
  assert.doesNotMatch(card, /product-card-actions/);
  assert.match(card, /^<a class="card product store-product-card/);
});


// --- 7b: an admin-removed comment must be invisible to everyone but its author ---
const { serializeDiscussions, REMOVED_NOTICE } = require('../src/services/discussionVisibility');

const AUTHOR = 'aaaaaaaaaaaaaaaaaaaaaaa1';
const STRANGER = 'bbbbbbbbbbbbbbbbbbbbbbb2';
const SECRET = 'متن نظری که پشتیبانی حذفش کرده است';

function fixtureRows() {
  return [
    { _id: 'c1', user: { _id: AUTHOR, fullName: 'نویسنده' }, question: 'نظر سالم اول', status: 'published', createdAt: new Date('2024-01-01') },
    {
      _id: 'c2',
      user: { _id: AUTHOR, fullName: 'نویسنده' },
      question: SECRET,
      status: 'published',
      createdAt: new Date('2024-01-02'),
      deletedAt: new Date('2024-02-01'),
      deletedBy: 'admin-1',
      removedByAdmin: true
    },
    { _id: 'c3', user: { _id: STRANGER, fullName: 'کاربر دیگر' }, parent: 'c2', question: 'پاسخ کاربر دیگر', status: 'published', createdAt: new Date('2024-01-03') },
    {
      _id: 'c4',
      user: { _id: STRANGER, fullName: 'کاربر دیگر' },
      question: 'نظری که خود کاربر پاک کرد',
      status: 'published',
      createdAt: new Date('2024-01-04'),
      deletedAt: new Date('2024-02-02'),
      deletedBy: STRANGER,
      removedByAdmin: false
    }
  ];
}

const serialize = (ctx) => serializeDiscussions(fixtureRows(), ctx);

test('نویسنده نظر حذف‌شده اعلان اختصاصی می‌بیند', () => {
  const rows = serialize({ actorId: AUTHOR, actorIsAdmin: false });
  const removed = rows.find((row) => row._id === 'c2');
  assert.ok(removed, 'author must still receive their own removed comment');
  assert.equal(removed.removedByAdmin, true);
  assert.equal(removed.removedNotice, REMOVED_NOTICE);
  // The notice replaces the text; the original wording is never sent back.
  assert.equal(removed.message, '');
  assert.doesNotMatch(JSON.stringify(rows), new RegExp(SECRET));
});

test('کاربر دیگر هیچ ردی از نظر حذف‌شده نمی‌بیند', () => {
  const rows = serialize({ actorId: STRANGER, actorIsAdmin: false });
  const payload = JSON.stringify(rows);
  assert.equal(rows.some((row) => row._id === 'c2'), false, 'removed comment must not be serialised at all');
  assert.doesNotMatch(payload, new RegExp(SECRET));
  assert.doesNotMatch(payload, new RegExp(REMOVED_NOTICE));
  // No placeholder row and no leftover gap.
  assert.equal(rows.some((row) => row.deleted && row.removedByAdmin), false);
});

test('بازدیدکننده مهمان هیچ ردی از نظر حذف‌شده نمی‌بیند', () => {
  const rows = serialize({ actorId: '', actorIsAdmin: false });
  const payload = JSON.stringify(rows);
  assert.equal(rows.some((row) => row._id === 'c2'), false);
  assert.doesNotMatch(payload, new RegExp(SECRET));
  assert.doesNotMatch(payload, new RegExp(REMOVED_NOTICE));
});

test('حذف توسط خود کاربر برای همه، از جمله خودش، ناپدید می‌شود', () => {
  const own = serialize({ actorId: STRANGER, actorIsAdmin: false });
  assert.equal(own.some((row) => row._id === 'c4'), false, 'a self-deletion needs no notice');
  const guest = serialize({ actorId: '', actorIsAdmin: false });
  assert.equal(guest.some((row) => row._id === 'c4'), false);
});

test('پاسخ‌های زیر یک نظر حذف‌شده برای بقیه باقی می‌مانند و آویزان نمی‌شوند', () => {
  const rows = serialize({ actorId: STRANGER, actorIsAdmin: false });
  const reply = rows.find((row) => row._id === 'c3');
  assert.ok(reply, "another user's reply must survive its parent being removed");
  // Promoted to a visible ancestor (here: thread root) so it is still reachable.
  assert.equal(reply.parentId, null);
  const ids = new Set(rows.map((row) => row._id));
  rows.forEach((row) => {
    if (row.parentId) assert.ok(ids.has(row.parentId), 'no reply may point at a row the viewer cannot see');
  });
});

test('شمارش نظرهای قابل مشاهده، نظر حذف‌شده را برای دیگران حساب نمی‌کند', () => {
  const authorRows = serialize({ actorId: AUTHOR, actorIsAdmin: false });
  const strangerRows = serialize({ actorId: STRANGER, actorIsAdmin: false });
  const guestRows = serialize({ actorId: '', actorIsAdmin: false });
  const liveCount = (rows) => rows.filter((row) => !row.deleted).length;
  // c1 + c3 are the only live comments anyone should be able to count.
  assert.equal(liveCount(strangerRows), 2);
  assert.equal(liveCount(guestRows), 2);
  assert.equal(liveCount(authorRows), 2);
  assert.equal(strangerRows.length, 2, 'no extra hidden rows inflate the payload');
  assert.equal(guestRows.length, 2);
});

test('مدیر وضعیت حذف را برای بازبینی می‌بیند', () => {
  const rows = serialize({ actorId: 'admin-1', actorIsAdmin: true });
  const removed = rows.find((row) => row._id === 'c2');
  assert.ok(removed, 'admins keep visibility for moderation');
  assert.equal(removed.removedByAdmin, true);
  assert.equal(removed.canDelete, false, 'an already removed comment cannot be removed again');
});

test('حذف مدیریتی نرم است، ثبت می‌شود و برای بقیه از پاسخ سرور حذف می‌شود', () => {
  const models = read('src/models/index.js');
  const routes = read('src/routes/api.js');
  assert.match(models, /removedByAdmin:\s*\{ type: Boolean, default: false \}/);
  assert.match(routes, /entry\.removedByAdmin = isAdmin && !isAuthor/);
  assert.match(routes, /action: 'discussion\.remove'/);
  // Filtering happens server-side, not by hiding markup in the browser.
  const visibility = read('src/services/discussionVisibility.js');
  assert.match(visibility, /const visible = rows\.filter\(canSee\)/);
});
