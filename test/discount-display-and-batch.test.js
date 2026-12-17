/**
 * Discounts that actually show, and the batch that creates them.
 *
 * The first half of this file is a regression test for a bug that made the
 * whole discount system invisible: effectivePrice() returned early on
 * `variant.price` and never consulted the product's percentage campaigns.
 * Every product in this shop has volumes -- `volumeOptions` is required on the
 * admin form -- so that early return meant no percentage discount was ever
 * applied to anything, anywhere. The admin could set «آفر فعال» at 30٪, the
 * value saved correctly, and not one number on the site moved.
 *
 * So these assertions are deliberately about products WITH variants. A fixture
 * without them would have passed against the broken code.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const renderer = require('../src/services/frontendRenderer');
const {
  effectivePrice, activePercentages, liveSpecialDiscountQuery, liveOfferQuery, anyLiveDiscountQuery
} = require('../src/utils/price');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const admin = read('src/client/93a41de00e82f453.js');

const minutesFromNow = (minutes) => new Date(Date.now() + minutes * 60_000);

/** A product with two volumes, like every product in this shop has. */
const withVolumes = (over = {}) => ({
  _id: 'p1',
  slug: 'atr',
  title: 'عطر',
  price: 1_000_000,
  specifications: [],
  variants: [
    { sku: 'v50', capacity: '۵۰ میل', price: 1_000_000, stock: 4 },
    { sku: 'v100', capacity: '۱۰۰ میل', price: 1_400_000, stock: 2 }
  ],
  ...over
});

const liveOffer = { active: true, percent: 30, startsAt: minutesFromNow(-5), endsAt: minutesFromNow(45) };
const liveBatch = { active: true, percent: 25, startedAt: minutesFromNow(-1), expiresAt: minutesFromNow(60) };

/* ============ 1. the bug ================================================ */

test('a percentage campaign reaches a product that has volumes', () => {
  const product = withVolumes({ offer: liveOffer });
  // This is the assertion that used to fail. It returned 1_000_000: the
  // variant's own price, handed back before the offer was ever looked at.
  assert.equal(effectivePrice(product, product.variants[0]), 700_000);
  assert.equal(effectivePrice(product, product.variants[1]), 980_000);
  // The percentage comes off the volume's own price, not the product headline,
  // so the bigger bottle is still the dearer one.
  assert.ok(effectivePrice(product, product.variants[0]) < effectivePrice(product, product.variants[1]));

  // «تخفیف ویژه» is a percentage too, and reaches volumes the same way.
  assert.equal(effectivePrice(withVolumes({ specialDiscount: liveBatch }), { sku: 'v50', price: 1_000_000 }), 750_000);
});

test('an expired or unstarted campaign changes nothing, with no sweep to run', () => {
  const lapsed = withVolumes({ offer: { ...liveOffer, startsAt: minutesFromNow(-60), endsAt: minutesFromNow(-1) } });
  assert.equal(effectivePrice(lapsed, lapsed.variants[0]), 1_000_000);
  const early = withVolumes({ offer: { ...liveOffer, startsAt: minutesFromNow(30), endsAt: minutesFromNow(60) } });
  assert.equal(effectivePrice(early, early.variants[0]), 1_000_000);
  const expired = withVolumes({ specialDiscount: { ...liveBatch, expiresAt: minutesFromNow(-1) } });
  assert.equal(effectivePrice(expired, expired.variants[0]), 1_000_000);
  assert.deepEqual(activePercentages(expired), []);
});

test('when discounts compete, the customer pays the lowest of them', () => {
  // Every candidate is a price someone deliberately set. Charging more than the
  // cheapest of them during a sale is never what was meant, and "۳۰٪ off"
  // must never come out dearer than the standing price it replaced.
  const product = withVolumes({
    offer: liveOffer,
    specialDiscount: liveBatch,
    variants: [{ sku: 'v50', capacity: '۵۰ میل', price: 1_000_000, discountPrice: 900_000, stock: 4 }]
  });
  assert.equal(effectivePrice(product, product.variants[0]), 700_000);
  // ...and a hand-set volume price still wins when it is the lowest.
  const cheapest = withVolumes({
    specialDiscount: liveBatch,
    variants: [{ sku: 'v50', price: 1_000_000, discountPrice: 600_000, stock: 4 }]
  });
  assert.equal(effectivePrice(cheapest, cheapest.variants[0]), 600_000);
});

/* ============ 2. where it has to show =================================== */

test('a card shows the discounted price, the old one and the percentage', () => {
  const card = renderer.productCard(withVolumes({ offer: liveOffer }), {});
  assert.match(card, /از ۷۰۰٬۰۰۰/);
  assert.match(card, /<del>۱٬۰۰۰٬۰۰۰/);
  assert.match(card, /<span class="product-card-off">۳۰٪<\/span>/);
  // Nothing struck through on a product with no campaign running.
  assert.doesNotMatch(renderer.productCard(withVolumes(), {}), /product-card-off/);
});

test('the product page marks the discount the same way the card did', () => {
  const detail = renderer.renderProductDetail({ product: withVolumes({ offer: liveOffer }), related: [], reviews: [] }, {});
  // The headline price, discounted.
  assert.match(detail, /data-product-volume-price>۷۰۰٬۰۰۰/);
  // ...and what it came off, beside the percentage.
  assert.match(detail, /<del data-product-was-amount>۱٬۰۰۰٬۰۰۰/);
  assert.match(detail, /<span class="product-price-off" data-product-off>۳۰٪<\/span>/);
  // Each volume in the picker is quoted at what it will actually cost, with
  // the price it came off carried alongside so switching volume moves both.
  assert.match(detail, /data-price="700000" data-was="1000000"/);
  assert.match(detail, /data-price="980000" data-was="1400000"/);
});

test('with nothing running, the product page strikes nothing through', () => {
  const detail = renderer.renderProductDetail({ product: withVolumes(), related: [], reviews: [] }, {});
  // The element ships regardless -- picking a discounted volume has to be able
  // to reveal it without rebuilding the row -- but empty and hidden.
  assert.match(detail, /<span class="product-price-was" data-product-price-was hidden>/);
  assert.match(detail, /<del data-product-was-amount><\/del>/);
});

test('the basket and the bundle are priced by the same function', () => {
  const source = read('src/services/frontendRenderer.js');
  // activePrice() used to be a second implementation of the pricing rules, and
  // being a copy it had drifted: it knew `offer` and `flashSale` but not
  // `scheduledDiscount` or «تخفیف ویژه».
  assert.match(source, /function activePrice\(product\) \{\s*\n\s*return Number\(effectivePrice\(product \|\| \{\}, null\) \|\| 0\);/);
  const product = withVolumes({ variants: [], specialDiscount: liveBatch });
  assert.equal(renderer.activePrice(product), 750_000);
  // No raw variant-price arithmetic left anywhere in the renderer.
  assert.doesNotMatch(source, /variant\.discountPrice > 0 && variant\.discountPrice < variant\.price/);
});

/* ============ 3. the two filters ======================================== */

/**
 * Enough of the query language to run the filters this file builds: implicit
 * equality, $gt/$gte/$lte, $exists, $or/$and, dotted paths, and a dotted path
 * that lands in an array (`variants.discountPrice`).
 *
 * Asserting the shape of a query object proves it was built; running it proves
 * it selects the right products, which is what item 5 is actually about.
 */
function matches(doc, query) {
  return Object.entries(query).every(([key, condition]) => {
    if (key === '$or') return condition.some((clause) => matches(doc, clause));
    if (key === '$and') return condition.every((clause) => matches(doc, clause));
    const values = resolve(doc, key.split('.'));
    return values.some((value) => test1(value, condition));
  });
}

function resolve(node, parts) {
  if (!parts.length) return [node];
  const [head, ...rest] = parts;
  if (Array.isArray(node)) return node.flatMap((entry) => resolve(entry, parts));
  if (node === null || node === undefined || !(head in node)) return [undefined];
  return resolve(node[head], rest);
}

function test1(value, condition) {
  if (condition === null || typeof condition !== 'object' || condition instanceof Date) return value === condition;
  return Object.entries(condition).every(([operator, operand]) => {
    if (operator === '$exists') return (value !== undefined) === operand;
    if (value === undefined) return false;
    const [left, right] = [value instanceof Date ? value.getTime() : value, operand instanceof Date ? operand.getTime() : operand];
    if (operator === '$gt') return left > right;
    if (operator === '$gte') return left >= right;
    if (operator === '$lt') return left < right;
    if (operator === '$lte') return left <= right;
    throw new Error('unsupported operator ' + operator);
  });
}

const catalogue = {
  plain: withVolumes(),
  offered: withVolumes({ offer: liveOffer }),
  offerNoDeadline: withVolumes({ offer: { active: true, percent: 15 } }),
  offerExpired: withVolumes({ offer: { ...liveOffer, endsAt: minutesFromNow(-1) } }),
  batched: withVolumes({ specialDiscount: liveBatch }),
  batchExpired: withVolumes({ specialDiscount: { ...liveBatch, expiresAt: minutesFromNow(-2) } }),
  batchOff: withVolumes({ specialDiscount: { ...liveBatch, active: false } }),
  volumeCut: withVolumes({ variants: [{ sku: 'v50', price: 1_000_000, discountPrice: 820_000, stock: 1 }] })
};

const selected = (query) => Object.entries(catalogue).filter(([, doc]) => matches(doc, query)).map(([name]) => name).sort();

test('«تخفیف‌دار» shows every live discount, «تخفیف ویژه» included', () => {
  assert.deepEqual(selected(anyLiveDiscountQuery()), ['batched', 'offerNoDeadline', 'offered', 'volumeCut']);
  // An offer with no deadline is open-ended, not broken; an expired one, a
  // finished batch and a switched-off batch are all simply back to full price.
  assert.deepEqual(selected(liveOfferQuery()), ['offerNoDeadline', 'offered']);
});

test('«تخفیف ویژه» shows the batch and nothing else', () => {
  assert.deepEqual(selected(liveSpecialDiscountQuery()), ['batched']);
  // Not the general offer -- the two mechanisms differ in reach, and this is
  // the reach.
  assert.ok(!matches(catalogue.offered, liveSpecialDiscountQuery()));
  assert.ok(!matches(catalogue.volumeCut, liveSpecialDiscountQuery()));
});

test('the catalogue route asks those same two questions', () => {
  const api = read('src/routes/api.js');
  assert.match(api, /if \(req\.query\.flash === 'true'\) filter\.\$and\.push\(liveSpecialDiscountQuery\(\)\);/);
  assert.match(api, /if \(req\.query\.discounted === 'true'\) filter\.\$and\.push\(anyLiveDiscountQuery\(\)\);/);
  // The homepage rails ask them too, so "discounted" and "featured" cannot
  // drift apart from what the catalogue means by the words.
  assert.match(api, /const activeDiscountFilter = \{ \.\.\.visibleProductFilter, \.\.\.anyLiveDiscountQuery\(now\) \};/);
  assert.match(api, /const activeFlashFilter = \{ \.\.\.visibleProductFilter, \.\.\.liveSpecialDiscountQuery\(now\) \};/);
});

/* ============ 4. building a batch ======================================= */

/**
 * The batch helpers, lifted out of the admin chunk and run against a fake
 * sessionStorage. They are plain scripts sharing a global scope, so there is
 * nothing to require.
 */
function batchSandbox() {
  const start = admin.indexOf('const SPECIAL_DISCOUNT_STORE');
  const end = admin.indexOf('/* ---- the interaction ---');
  const store = new Map();
  const sessionStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key)
  };
  const escapeHtml = (value = '') => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  // eslint-disable-next-line no-new-func
  const build = new Function('sessionStorage', 'escapeHtml', `${admin.slice(start, end)}
    return { readSpecialBatch, writeSpecialBatch, specialDiscountCell, specialDiscountToolbox, specialDiscountMinutesLeft, SPECIAL_DISCOUNT_APPLIED_MESSAGE };`);
  return build(sessionStorage, escapeHtml);
}

test('the pending batch survives a redraw and is keyed by product', () => {
  const batch = batchSandbox();
  assert.deepEqual(batch.readSpecialBatch(), {});
  batch.writeSpecialBatch({ a: 20, b: 35 });
  assert.deepEqual(batch.readSpecialBatch(), { a: 20, b: 35 });
  // A row taken back out leaves no trace, and an empty batch clears the key
  // rather than leaving "{}" behind.
  batch.writeSpecialBatch({ b: 35 });
  assert.deepEqual(batch.readSpecialBatch(), { b: 35 });
  batch.writeSpecialBatch({});
  assert.deepEqual(batch.readSpecialBatch(), {});
});

test('a row shows ticked only while it is pending', () => {
  const batch = batchSandbox();
  const row = { _id: 'a', title: 'عطر' };
  assert.doesNotMatch(batch.specialDiscountCell(row), /checked/);
  batch.writeSpecialBatch({ a: 40 });
  const cell = batch.specialDiscountCell(row);
  assert.match(cell, /value="40"/);
  assert.match(cell, /type="checkbox"[^>]*checked/);
  // A different row is unaffected by its neighbour's pending value.
  assert.doesNotMatch(batch.specialDiscountCell({ _id: 'b' }), /checked/);
});

test('the toolbar box says how many rows are waiting', () => {
  const batch = batchSandbox();
  assert.match(batch.specialDiscountToolbox(), /تخفیف ویژه/);
  assert.match(batch.specialDiscountToolbox(), /مدت به دقیقه/);
  assert.match(batch.specialDiscountToolbox(), /فعال‌سازی/);
  assert.match(batch.specialDiscountToolbox(), /برای هر محصول، درصد را در همان ردیف وارد کنید/);
  batch.writeSpecialBatch({ a: 20, b: 35 });
  assert.match(batch.specialDiscountToolbox(), /۲ محصول آمادهٔ فعال‌سازی است/);
});

test('a row already on a live batch says how long it has left', () => {
  const batch = batchSandbox();
  assert.equal(batch.specialDiscountMinutesLeft({ specialDiscount: liveBatch }), 60);
  assert.equal(batch.specialDiscountMinutesLeft({ specialDiscount: { ...liveBatch, expiresAt: minutesFromNow(-1) } }), 0);
  assert.equal(batch.specialDiscountMinutesLeft({}), 0);
});

test('typing a percentage arms a row, and says what to do next -- word for word', () => {
  const batch = batchSandbox();
  assert.equal(
    batch.SPECIAL_DISCOUNT_APPLIED_MESSAGE,
    'تخفیف ویژه برای این محصول اعمال شد؛ بعد از اعمال تخفیف برای همه محصولات مورد نظر، در بالای سایت در بخش تخفیف ویژه مدت زمان را مشخص و بعد تخفیف را فعال کنید.'
  );
  const cell = admin.slice(admin.indexOf("$$('[data-special-cell]')"), admin.indexOf("const minutes = $('[data-special-minutes]')"));
  // Blur is the trigger: a number typed, then anything else touched. `input`
  // would announce on every keystroke.
  assert.match(cell, /percent\.addEventListener\('blur'/);
  assert.match(cell, /check\.checked = true;/);
  assert.match(cell, /if \(!unchanged\) toast\(SPECIAL_DISCOUNT_APPLIED_MESSAGE\);/);
  // Unticking takes the row back out of the batch.
  assert.match(cell, /check\.addEventListener\('change'/);
  assert.match(cell, /if \(!check\.checked\) \{ drop\(\); return; \}/);
});

test('nothing is written until فعال‌سازی is pressed', () => {
  const module = admin.slice(admin.indexOf('const SPECIAL_DISCOUNT_STORE'), admin.indexOf('function adminPopup('));
  const rows = module.slice(module.indexOf("$$('[data-special-cell]')"), module.indexOf("const minutes = $('[data-special-minutes]')"));
  // The row handlers touch sessionStorage and the checkbox, never the server:
  // a percentage typed and then thought better of must leave no trace.
  assert.ok(!rows.includes('api('), 'a row must not save anything by itself');
  // One writer, and it sends the duration once for the whole batch.
  assert.equal((module.match(/api\('\/admin\/products\/special-discount'/g) || []).length, 1);
  const activate = module.slice(module.indexOf("$('[data-special-activate]')"));
  assert.match(activate, /Object\.entries\(readSpecialBatch\(\)\)\.map\(\(\[product, percent\]\) => \(\{ product, percent \}\)\)/);
  assert.match(activate, /body: \{ minutes: duration, items \}/);
  // Refuses rather than guesses when either half is missing.
  assert.match(activate, /اول برای محصول‌های موردنظر درصد تخفیف را وارد کنید/);
  assert.match(activate, /مدت تخفیف ویژه را به دقیقه وارد کنید/);
  // Once applied the batch stops being pending, or the next press would
  // silently re-apply it.
  assert.match(activate, /writeSpecialBatch\(\{\}\);/);
  assert.match(activate, /invalidateApiCache\(\['catalog', 'content'\]\);/);
});

test('the old per-product popup is gone, button and route alike', () => {
  assert.doesNotMatch(admin, /openFlashDiscountPopup|data-flash-discount|FLASH_DURATION_PRESETS/);
  assert.doesNotMatch(read('src/client/680f87f2ec7473c2.js'), /openFlashDiscountPopup|data-flash-discount/);
  assert.doesNotMatch(read('src/routes/api.js'), /flash-discount/);
  // The product manager's workspace renders the same table, so it gets the
  // same batch rather than a dead control.
  assert.match(read('src/client/680f87f2ec7473c2.js'), /typeof bindSpecialDiscountBatch === 'function'\) bindSpecialDiscountBatch\(\)/);
});
