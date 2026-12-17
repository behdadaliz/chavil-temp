const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const renderer = require('../src/services/frontendRenderer');

const CORE = 'src/client/ad1368115c7c3ae4.js';

const product = (over = {}) => ({
  _id: 'p1', title: 'عطر نمونه', slug: 'p1', thumbnail: '/x.svg',
  price: 250000, stock: 3, variants: [], ...over
});

const stateWith = (quantity = 0) => ({
  cart: new Set(quantity ? ['p1'] : []),
  cartItems: quantity ? [{ product: 'p1', variantSku: '', quantity }] : [],
  cartQuantities: new Map(quantity ? [['p1', quantity]] : []),
  cartVariants: new Map(),
  wishlist: new Set(),
  compare: new Set()
});

test('the card carries no cart control at all -- that lives on the product page', () => {
  // The final card is four things: a photo, a name, a price, a rating. Adding
  // to the basket moved to the product page with every other action.
  const card = renderer.productCard(product(), stateWith(2));
  assert.doesNotMatch(card, /data-product-cart-control/);
  assert.doesNotMatch(card, /product-cart-trigger/);
  assert.doesNotMatch(card, /product-quantity-stepper/);
  assert.doesNotMatch(card, /<button/);

  // The product page has exactly one, and it is the labelled shape.
  const page = renderer.renderProductDetail({ product: product(), discussions: [], related: [] }, stateWith(0));
  assert.equal((page.match(/data-product-cart-control/g) || []).length, 1);
  assert.match(page, /product-cart-control-labelled/);
});

test('the control renders as an add button when empty and a stepper when not', () => {
  const empty = renderer.renderProductDetail({ product: product(), discussions: [], related: [] }, stateWith(0));
  assert.match(empty, /افزودن به سبد/);
  assert.doesNotMatch(empty, /product-cart-control[^"]*has-items/);

  const filled = renderer.renderProductDetail({ product: product(), discussions: [], related: [] }, stateWith(2));
  assert.match(filled, /product-cart-control[^"]*has-items/);
  assert.match(filled, /data-product-cart-count[^>]*>۲</);
});

test('the stepper is reachable by keyboard and announced in Persian', () => {
  const html = renderer.renderProductDetail({ product: product(), discussions: [], related: [] }, stateWith(1));
  // real buttons, not divs
  assert.match(html, /<button type="button" data-product-cart-step="1"[^>]*aria-label="افزودن یکی به تعداد «عطر نمونه»"/);
  assert.match(html, /<button type="button" data-product-cart-step="-1"[^>]*aria-label="کم کردن یکی از تعداد «عطر نمونه»"/);
  assert.match(html, /role="group" aria-label="تعداد «عطر نمونه» در سبد خرید"/);
  // the live count is announced as one unit
  assert.match(html, /<output data-product-cart-count aria-live="polite" aria-atomic="true">/);

  const css = read('src/styles/d4f1c9a7e625308b.css');
  assert.match(css, /\.product-quantity-stepper button:focus-visible[\s\S]*?outline:/);
});

test('the stock ceiling travels with the control and caps the client', () => {
  const html = renderer.renderProductDetail({ product: product({ stock: 3 }), discussions: [], related: [] }, stateWith(3));
  assert.match(html, /data-stock="3"/);

  const core = read(CORE);
  // the increment is disabled once the ceiling is reached, in both the sync
  // pass and the optimistic paint
  // Both passes now also floor the decrement, so a cart line cannot delete
  // itself by tapping minus once too often.
  assert.match(core, /button\.disabled = step > 0\s*\?\s*\(stock > 0 && quantity >= stock\)\s*:\s*quantity <= floor;/);
  assert.equal((core.match(/button\.disabled = step > 0/g) || []).length, 2);
  // and the customer is told why, in Persian
  assert.match(core, /بیش از \$\{Number\(stock\)\.toLocaleString\('fa-IR'\)\} عدد از این محصول موجود نیست/);
  // the queue never sends a quantity above the ceiling
  // Announced when the tap reaches the ceiling, not only when it passes it:
  // the plus greys out at exactly that point and needs a reason attached.
  assert.match(core, /if \(stock > 0 && next >= stock\) \{/);
  assert.match(core, /if \(current < stock\) toast\(/);
  assert.match(core, /next = stock;/);
});

test('rapid taps coalesce into one request against the real cart endpoints', () => {
  const core = read(CORE);
  assert.match(core, /const PENDING_QUANTITY_FLUSH_MS = \d+;/);
  assert.match(core, /const pendingQuantitySteps = new Map\(\);/);
  // the pending delta is flushed once, after the tapping settles
  assert.match(core, /entry\.timer = setTimeout\(\(\) => flushPendingQuantity\(product, variantSku\), PENDING_QUANTITY_FLUSH_MS\);/);
  assert.match(core, /clearTimeout\(entry\.timer\);/);
  // an in-flight flush is not re-entered
  assert.match(core, /if \(!entry \|\| entry\.inFlight\) return;/);
  // the existing endpoints are reused; no parallel store is introduced
  assert.match(core, /api\('\/cart', \{ method: 'POST', body: \{ product, variantSku, quantity: target \} \}\)/);
  assert.match(core, /api\(`\/cart\/\$\{encodeURIComponent\(product\)\}`, \{ method: 'PATCH', body: \{ variantSku, quantity: target \} \}\)/);
  assert.match(core, /method: 'DELETE'/);
  // and the server's answer is what the control ends up showing
  assert.match(core, /await refreshProductCardControls\(product\);/);
});

test('a failed change puts the control back to what the server holds', () => {
  const core = read(CORE);
  const flush = core.slice(core.indexOf('async function flushPendingQuantity('), core.indexOf('function queueQuantityChange('));
  assert.match(flush, /toast\(error\.message\)/);
  assert.match(flush, /await refreshProductCardControls\(product, false\)\.catch\(\(\) => \{\}\)/);
  // the pending entry is always cleared, success or not
  assert.match(flush, /finally \{\s*pendingQuantitySteps\.delete\(key\);/);
});

test('quantities already in the cart are rendered on page load', () => {
  // the product page
  const detail = renderer.renderProductDetail({ product: product(), discussions: [], related: [] }, stateWith(2));
  assert.match(detail, /product-cart-control-labelled/);
  assert.match(detail, /data-product-cart-count[^>]*>۲</);
  // the server derives those quantities from the session cart
  const api = read('src/routes/api.js');
  assert.match(api, /cartQuantities\.set\(item\.product, Number\(cartQuantities\.get\(item\.product\) \|\| 0\) \+ item\.quantity\)/);
});

test('the product page keeps its own volume select rather than the card picker', () => {
  const withVariants = product({
    variants: [{ sku: 'a', capacity: '۵۰ میلی‌لیتر', price: 200000, stock: 2 },
      { sku: 'b', capacity: '۱۰۰ میلی‌لیتر', price: 300000, stock: 2 }]
  });
  const detail = renderer.renderProductDetail({ product: withVariants, discussions: [], related: [] }, stateWith(0));
  assert.match(detail, /data-variant-source="#variantSku"/);
  assert.match(detail, /data-volume-required="true"/);
  // The card, by contrast, opens nothing: a multi-volume product is a link to
  // this page, and the volume is chosen here from the select above.
  const card = renderer.productCard(withVariants, stateWith(0));
  assert.doesNotMatch(card, /data-variant-picker/);
  assert.match(card, /href="\/product\?slug=p1"/);
});

test('the header cart count is derived from the same state as the steppers', () => {
  const core = read(CORE);
  assert.match(core, /function refreshCartBadge\(\)/);
  assert.match(core, /\(productState\.cartItems \|\| \[\]\)\.reduce\(\(sum, item\) => sum \+ Number\(item\.quantity \|\| 0\), 0\)/);
  // it is refreshed wherever the controls are
  assert.match(core, /syncProductCardControls\(productId, animate\);\s*\n\s*refreshCartBadge\(\);/);
  // and the badge exists in the server-rendered header
  const { renderPageShell } = require('../src/services/pageShell');
  assert.match(renderPageShell('/', 'test'), /<span class="nav-cart-count" data-cart-count hidden aria-hidden="true"><\/span>/);
});

test('only one half of the control is interactive at a time', () => {
  const css = read('src/styles/d4f1c9a7e625308b.css');
  // stacked in one grid cell, so the inactive half must not eat the clicks
  assert.match(css, /\.product-cart-control-labelled \.product-quantity-stepper \{\s*visibility: hidden;\s*pointer-events: none;\s*\}/);
  assert.match(css, /\.product-cart-control-labelled\.has-items \.product-quantity-stepper \{\s*visibility: visible;\s*pointer-events: auto;\s*\}/);
  assert.match(css, /\.product-cart-control-labelled\.has-items \.product-cart-trigger-labelled \{[\s\S]*?pointer-events: none;/);
});
