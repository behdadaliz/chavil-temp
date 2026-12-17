const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const renderer = require('../src/services/frontendRenderer');

const CSS = read('src/styles/d4f1c9a7e625308b.css');
const ADMIN = read('src/client/93a41de00e82f453.js');
const PANEL = read('src/client/680f87f2ec7473c2.js');
const API = read('src/routes/api.js');

/* ---------------------------------------------------------------------------
 * 1 - the add button and the stepper are the same control
 * ------------------------------------------------------------------------- */
test('the labelled cart control paints nothing of its own', () => {
  const block = CSS.slice(CSS.indexOf('.product-cart-control-labelled {'), CSS.indexOf('.product-cart-control-labelled .product-cart-trigger-labelled {'));
  // The shell used to carry a border, a pale fill and a shadow that were only
  // visible in one of the two states, which is what made the stepper look wider
  // and heavier even though the box never resized.
  assert.match(block, /border: 0;/);
  assert.match(block, /background: none;/);
  assert.match(block, /box-shadow: none;/);
});

test('both states share one geometry, so the swap cannot reflow', () => {
  const shared = CSS.slice(CSS.indexOf('.product-cart-control-labelled .product-cart-trigger-labelled,\n.product-cart-control-labelled .product-quantity-stepper {'));
  const rule = shared.slice(0, shared.indexOf('}') + 1);
  // one cell, one size, one radius, one fill
  assert.match(rule, /grid-area: 1 \/ 1;/);
  assert.match(rule, /width: 100%;/);
  assert.match(rule, /min-height: var\(--cart-control-height/);
  assert.match(rule, /border-radius: var\(--cart-control-radius/);
  assert.match(rule, /background: var\(--cv-brand\);/);
  assert.match(rule, /border: 0;/);
});

test('the icon control keeps its own growing pill, and only it', () => {
  // the base rules size the round icon control from 42px to a 100px pill; the
  // labelled control must be excluded or it inherits that 100px width
  assert.match(CSS, /\.product-cart-control\.has-items:not\(\.product-cart-control-labelled\) \{/);
  assert.match(CSS, /\.product-cart-control\.has-items:not\(\.product-cart-control-labelled\) \.product-quantity-stepper \{/);
  assert.match(CSS, /\.product-cart-control:not\(\.product-cart-control-labelled\) \.product-quantity-stepper \{/);
});

/* ---------------------------------------------------------------------------
 * 2 - the date picker
 * ------------------------------------------------------------------------- */
test('the calendar is anchored to its trigger and cannot be clipped', () => {
  // on <body>, so no ancestor overflow can cut it off
  assert.match(ADMIN, /document\.body\.appendChild\(calendar\)/);
  assert.doesNotMatch(ADMIN, /wrapper\.appendChild\(calendar\)/);
  // measured against the trigger's own rectangle
  assert.match(ADMIN, /function positionPopup\(popup, trigger/);
  assert.match(ADMIN, /const anchor = trigger\.getBoundingClientRect\(\)/);
  assert.match(ADMIN, /openJalaliCalendar\(input, trigger\)/);
  // fixed positioning, above the admin surfaces
  const rule = read('src/styles/c7f2a9e4b1d83650.css');
  assert.match(rule, /\.jalali-calendar-pop\{position:fixed;/);
});

test('the calendar flips, shifts, and closes the way a popup should', () => {
  const place = ADMIN.slice(ADMIN.indexOf('function positionPopup('), ADMIN.indexOf('function closeJalaliCalendars('));
  // flip to the free side
  assert.match(place, /const flip = roomBelow < popupRect\.height && roomAbove > roomBelow/);
  // cross-axis: right edges, then left edges, then clamp
  assert.match(place, /const alignRight = anchor\.right - popupRect\.width/);
  assert.match(place, /const alignLeft = anchor\.left/);
  assert.match(place, /Math\.max\(margin, Math\.min\(alignRight/);

  const open = ADMIN.slice(ADMIN.indexOf('function openJalaliCalendar('), ADMIN.indexOf('function prettyPrompt('));
  // tracks its trigger when anything scrolls, not just the window
  assert.match(open, /window\.addEventListener\('scroll', onScroll, true\)/);
  assert.match(open, /window\.addEventListener\('resize', onResize\)/);
  // closes on outside click and Escape, and hands focus back
  assert.match(open, /document\.addEventListener\('pointerdown', onPointerDown, true\)/);
  assert.match(open, /event\.key === 'Escape'/);
  assert.match(open, /if \(restoreFocus\) trigger\?\.focus\(\)/);
  // and every listener it added is removed again
  assert.match(open, /window\.removeEventListener\('scroll', onScroll, true\)/);
  assert.match(open, /document\.removeEventListener\('pointerdown', onPointerDown, true\)/);
});

/* ---------------------------------------------------------------------------
 * 3 + 4 - the cart totals and the coupon box
 * ------------------------------------------------------------------------- */
const cartWith = (over = {}) => renderer.renderCart({
  items: [{ product: { _id: 'p1', title: 'عطر', slug: 'p1', thumbnail: '/x.svg', price: 1000000, stock: 5, variants: [] }, variantSku: '', quantity: 1 }],
  savedForLater: [],
  couponCode: 'SAVE10',
  summary: { subtotal: 1000000, discountTotal: 100000, goodsTotal: 900000, shippingCost: 79000, finalAmount: 979000 },
  ...over
});

test('the cart totals the goods, not the shipping', () => {
  const html = cartWith();
  assert.match(html, /مجموع سبد خرید/);
  assert.doesNotMatch(html, /قابل پرداخت/);
  // 900,000 = subtotal - discount. 979,000 would mean shipping crept in.
  assert.match(html, /۹۰۰٬۰۰۰/);
  assert.doesNotMatch(html, /۹۷۹٬۰۰۰/);
  // and it says where shipping went
  assert.match(html, /هزینه ارسال در مرحله تسویه حساب/);
});

test('the goods total is computed server-side, not in the browser', () => {
  const price = read('src/utils/price.js');
  assert.match(price, /const goodsTotal = Math\.max\(0, subtotal - discountTotal\)/);
  assert.match(price, /finalAmount: goodsTotal \+ shippingCost/);
  // the amount actually charged still includes shipping
  assert.match(API, /amount: calc\.finalAmount/);
});

test('the cart has no discount box and checkout still does', () => {
  const html = cartWith();
  assert.doesNotMatch(html, /couponForm/);
  assert.doesNotMatch(html, /اعمال کد/);
  assert.doesNotMatch(html, /name="couponCode"/);

  // checkout keeps its field, and it reaches the route under the name the
  // route actually reads
  // the field is labelled now rather than relying on a placeholder
  const shell = read('src/services/pageShell.js');
  assert.match(shell, /<span class="form-cap">کد تخفیف<\/span><input name="couponCode"/);
  assert.match(PANEL, /discountCode: form\.couponCode/);
  assert.match(API, /req\.body\.discountCode \|\| cart\.couponCode/);
});

test('removing the cart box orphaned no endpoint or state', () => {
  // the coupon endpoint and the stored code are both still in use
  assert.match(API, /router\.post\('\/cart\/coupon'/);
  assert.match(API, /cart\.couponCode/);
  // and the client binding is optional, so its absence cannot throw
  assert.match(PANEL, /\$\('#couponForm'\)\?\.addEventListener/);
});

/* ---------------------------------------------------------------------------
 * 5 - a shipping method has to be chosen
 * ------------------------------------------------------------------------- */
test('the server refuses a checkout with no shipping method', () => {
  const checkout = API.slice(API.indexOf("router.post('/checkout'"), API.indexOf("router.post('/wallet/deposit'"));
  assert.match(checkout, /if \(!mongoose\.isValidObjectId\(requestedShippingMethod\)\) \{/);
  assert.match(checkout, /throw new AppError\('روش ارسال را انتخاب کنید', 422\)/);
  // and it must be a real, active method rather than any object id
  assert.match(checkout, /ShippingMethod\.findOne\(\{ _id: requestedShippingMethod, active: true \}\)/);
  assert.match(checkout, /shippingMethodId: chosenShippingMethod\._id/);
});

test('desktop holds the checkout button until a method is picked', () => {
  assert.match(PANEL, /function bindShippingRequirement\(shippingSelect\)/);
  const gate = PANEL.slice(PANEL.indexOf('function bindShippingRequirement('), PANEL.indexOf('async function showCheckoutConfirmation('));
  assert.match(gate, /const required = !isMobileLayout\(\)/);
  assert.match(gate, /submit\.disabled = required && !chosen/);
  assert.match(gate, /برای ادامه، روش ارسال را انتخاب کنید/);
  // touch layouts keep choosing one, exactly as before
  assert.match(PANEL, /if \(isMobileLayout\(\) && !shippingSelect\.value\)/);
});

test('the confirmation prices what is actually about to be charged', () => {
  assert.match(API, /router\.post\('\/checkout\/quote', requireAuth/);
  const quote = API.slice(API.indexOf("router.post('/checkout/quote'"), API.indexOf("router.post('/checkout'"));
  // reads the code and method from the request, prices them server-side, and
  // writes nothing
  assert.match(quote, /sanitizeObject\(req\.body\)\.discountCode/);
  assert.match(quote, /shippingChosen: Boolean\(shippingMethodId\)/);
  assert.doesNotMatch(quote, /\.save\(\)|updateOne|create\(/);
  assert.match(PANEL, /api\('\/checkout\/quote', \{/);
});

/* ---------------------------------------------------------------------------
 * 6 - out-of-stock lines
 * ------------------------------------------------------------------------- */
const soldOutCart = () => renderer.renderCart({
  items: [
    { product: { _id: 'ok', title: 'موجود', slug: 'ok', thumbnail: '/x.svg', price: 100000, stock: 5, variants: [] }, variantSku: '', quantity: 1 },
    { product: { _id: 'gone', title: 'تمام‌شده', slug: 'gone', thumbnail: '/x.svg', price: 100000, stock: 0, variants: [{ sku: 'v1', capacity: '۱۰۰', price: 100000, stock: 0 }] }, variantSku: 'v1', quantity: 1 }
  ],
  savedForLater: [],
  summary: { subtotal: 200000, discountTotal: 0, goodsTotal: 200000, finalAmount: 200000 }
});

test('an out-of-stock line is marked, explained and made inert', () => {
  const html = soldOutCart();
  assert.match(html, /class="card cart-item cart-line is-unavailable"/);
  assert.match(html, /موجودی این محصول به اتمام رسیده/);
  // its controls cannot be used
  const line = html.slice(html.indexOf('data-cart-line="gone"'));
  // The stepper carries the shared coalescing hooks now; an unavailable line
  // has both of its controls inert rather than a baked-in next quantity.
  assert.match(line.slice(0, 2200), /data-product-cart-step="-1"[^>]*disabled/);
  assert.match(line.slice(0, 2200), /data-product-cart-step="1"[^>]*disabled/);
});

test('a variant can be gone while the product is not', () => {
  // stock is read per variant, so one volume selling out does not condemn the
  // others
  const src = read('src/services/frontendRenderer.js');
  const meta = src.slice(src.indexOf('const itemMeta = (item) => {'), src.indexOf('const blockedItems'));
  assert.match(meta, /const stock = Number\(variant \? variant\.stock : item\.product\?\.stock \|\| 0\)/);
  assert.match(meta, /const outOfStock = stock <= 0/);
});

test('checkout is blocked while an unavailable line is in the cart', () => {
  const html = soldOutCart();
  assert.match(html, /cart-blocking-notice/);
  assert.match(html, /یکی از کالاهای سبد شما موجود نیست/);
  assert.match(html, /<button class="btn cart-checkout-action" type="button" disabled/);
  assert.match(html, /امکان ثبت سفارش نیست/);
  // and the way out is stated
  assert.match(html, /حذف کنید یا به «خریدهای بعدی» منتقل کنید/);

  // a healthy cart still gets a working link
  assert.match(cartWith(), /<a class="btn cart-checkout-action" href="\/checkout">/);
});

test('stock state comes from the server, not a cached snapshot', () => {
  // the cart route loads the products fresh on every request
  assert.match(API, /Cart\.findOne\(\{ user: req\.session\.user\.id \}\)\.populate\('items\.product'\)\.populate\('savedForLater\.product'\)/);
});

/* ---------------------------------------------------------------------------
 * 8 - the description editor
 * ------------------------------------------------------------------------- */
test('the weight classes exist globally, not behind a breakpoint', () => {
  // a formatting class scoped to a media query would apply on a phone and do
  // nothing on the desktop admin
  for (const name of ['rt-weight-700', 'rt-weight-800', 'rt-weight-900']) {
    const index = CSS.indexOf(`.${name} {`);
    assert.ok(index > 0, `${name} has no rule`);
    // nesting depth at that point must be zero
    const before = CSS.slice(0, index).replace(/\/\*[\s\S]*?\*\//g, '');
    const depth = (before.match(/\{/g) || []).length - (before.match(/\}/g) || []).length;
    assert.equal(depth, 0, `${name} is nested inside an at-rule and will not always apply`);
  }
});

test('the font can actually render the weights the editor asks for', () => {
  const { fontFaceCss } = require('../src/services/fonts');
  // a single-weight face would make font-weight:800 render identically to 400
  const faces = fontFaceCss().match(/font-weight:[^;]+;/g) || [];
  assert.ok(faces.length > 0);
  for (const face of faces) assert.match(face, /100 900/, `a face is not variable: ${face}`);
});

test('formatting survives both sanitisers on the way to the storefront', () => {
  const { sanitizeProductDescription } = require('../src/services/productDescription');
  const authored = '<span class="rt-weight-800">بولد</span> و <mark class="rt-highlight-yellow">هایلایت</mark>'
    + ' و <a href="https://example.com" target="_blank" rel="noopener noreferrer">لینک</a>';
  const saved = sanitizeProductDescription(authored);
  assert.match(saved, /rt-weight-800/);
  assert.match(saved, /rt-highlight-yellow/);
  assert.match(saved, /href="https:\/\/example\.com"/);
  // and the allowlist is still doing its job
  const attacked = sanitizeProductDescription('<script>alert(1)</script><span class="evil" onclick="x()">متن</span><img src=x onerror=y>');
  assert.doesNotMatch(attacked, /<script|onclick|onerror|class="evil"/);

  // the product page renders it through the same sanitiser
  assert.match(read('src/services/frontendRenderer.js'), /return sanitizeProductDescription\(value \|\| ''\)/);
});

test('the editor tells the customer when there is nothing to format', () => {
  // applying a weight with a collapsed caret used to look like a dead button
  const toolbar = ADMIN.slice(ADMIN.indexOf('function bindRichTextToolbar('));
  assert.match(toolbar, /اول بخشی از متن را انتخاب کنید/);
  assert.match(toolbar, /اول متن لینک را انتخاب کنید/);
});

test('the product save re-sanitises the raw description, not the xss-stripped copy', () => {
  // sanitizeObject runs xss() over every string and would strip the spans; the
  // description is deliberately taken from the untouched body instead
  assert.match(API, /payload\.description = sanitizeProductDescription\(bodyPayload\.description\)/);
});
