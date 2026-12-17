const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { renderPageShell } = require('../src/services/pageShell');
const { productGrid } = require('../src/services/frontendRenderer');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

/**
 * A usability test found that someone could not tell the products page held
 * products, could not find the way in to an account, and got lost part-way
 * through checkout. These cover the parts of that fix which live in markup and
 * stylesheets, where a regression would be silent.
 */

/* ------------------------------------------------------------ the storefront */

test('کارت محصول قیمت و تخفیف را می‌گوید، اما دیگر نشان موجودی ندارد', () => {
  const product = { _id: 'p1', slug: 'x', title: 'عطر نمونه', price: 1000000, discountPrice: 750000, stock: 5 };
  const html = productGrid([product], {});
  // A discount still says how much -- as a small pill beside the struck price,
  // in the body, rather than a badge over the photo.
  assert.match(html, /class="product-card-off">۲۵٪</);
  assert.match(html, /<del>/);
  assert.match(html, /class="price"/);

  // The stock badges are gone with every other badge: the final card is a
  // photo, a name, a price and a rating, and «ناموجود» is now first said on
  // the product page the card links to. That page still says it.
  const soldOut = productGrid([{ ...product, stock: 0, discountPrice: 0 }], {});
  assert.doesNotMatch(soldOut, /product-badge/);
  assert.doesNotMatch(productGrid([{ ...product, stock: 2, discountPrice: 0 }], {}), /product-badge/);
  const page = require('../src/services/frontendRenderer').renderProductDetail(
    { product: { ...product, stock: 0, variants: [], specifications: [] }, discussions: [], related: [] }, {}
  );
  assert.match(page, /product-stock-pill is-unavailable">ناموجود</);

  // And nothing at all is shouted when there is nothing to shout about.
  assert.doesNotMatch(productGrid([{ ...product, discountPrice: 0, stock: 40 }], {}), /product-card-off/);
  assert.doesNotMatch(productGrid([{ ...product, discountPrice: 0, stock: 40 }], {}), /<del>/);
});

test('کارت محصول لبه دیده‌شدنی دارد و قیمت از نام بزرگ‌تر است', () => {
  const css = read('src/styles/d4f1c9a7e625308b.css');
  const tokens = read('src/styles/c7f2a9e4b1d83650.css');

  // The old border was #e8f1ed on a white card against a near-white page.
  assert.match(tokens, /--cv-card-line: #d7e3de;/);
  assert.match(css, /\.store-product-card \{[\s\S]*?border: 1px solid var\(--cv-card-line/);
  // A product card is deliberately outside the theme's softer surface line,
  // which is what was quietly overriding the heavier edge.
  assert.match(css, /html\[data-theme\] :where\(\.card:not\(\.store-product-card\)/);
  assert.match(css, /html\[data-theme\] \.store-product-card \{ border-color: var\(--cv-card-line\); \}/);

  // The price still outweighs the title -- at the card's new, smaller scale.
  assert.match(css, /\.store-product-card \.product-card-price \.price \{[\s\S]*?font-size: 1\.02rem;[\s\S]*?font-weight: 900;/);
  assert.match(css, /\.store-product-card h3 \{[\s\S]*?font-size: \.8rem;/);
  // The catalogue sits on a tint of its own so the grid reads as one region.
  assert.match(css, /background: var\(--cv-catalog-bg\)/);
});

test('کارت محصول برچسب دسته‌بندی روی تصویر ندارد؛ این اطلاعات در صفحه محصول است', () => {
  const renderer = require('../src/services/frontendRenderer');
  const css = read('src/styles/d4f1c9a7e625308b.css');
  const product = {
    _id: 'p1', slug: 'x', title: 'عطر نمونه', price: 1000000, stock: 5,
    category: { title: 'مردانه' }, categoryLabel: 'جنسیت / مردانه', brandName: 'دیور'
  };

  // The card carries no category pill over the image, on any surface it renders.
  for (const state of [{}, { catalog: true }]) {
    const html = renderer.productCard(product, state);
    assert.doesNotMatch(html, /product-card-category/);
    assert.doesNotMatch(html, /جنسیت \/ مردانه/);
    // The image area still ends cleanly at the icon actions -- no leftover node.
    const media = html.match(/<div class="product-media">[\s\S]*?<\/div>\s*<div class="product-card-body">/)[0];
    assert.doesNotMatch(media, /<span class="product-card-category"/);
  }

  // The style that positioned it over the image is gone too, not just orphaned.
  assert.doesNotMatch(css, /product-card-category/);

  // ...but the single product page still shows the category and its specs.
  const detail = renderer.renderProductDetail({
    product: { ...product, categorySpecifications: [{ key: 'جنسیت', value: 'مردانه' }] },
    discussions: [], related: []
  }, {});
  assert.match(detail, /<span class="product-category-label">جنسیت \/ مردانه<\/span>/);
  assert.match(detail, /<h3>مشخصات محصول<\/h3>/);
  assert.match(detail, /<th>جنسیت<\/th><td>مردانه<\/td>/);
});

test('صفحه محصولات تعداد کالاها و اسکلت بارگذاری دارد', () => {
  const shell = renderPageShell('/products', 'test');
  assert.match(shell, /id="catalogResultCount"/);
  // Never a blank gap while loading.
  assert.match(shell, /cv-skeleton-card/);
  const client = read('src/client/680f87f2ec7473c2.js');
  assert.match(client, /محصول پیدا شد/);
  // An empty result offers somewhere to go instead of a dead end.
  assert.match(client, /async function offerCatalogSuggestions\(target\)/);
  assert.match(client, /شاید این‌ها به کارتان بیاید/);
});

/* ------------------------------------------------------------- finding things */

test('سبد خرید و حساب کاربری روی موبایل همیشه در دسترس‌اند', () => {
  const shell = renderPageShell('/', 'test');
  // The phone header used to hold only the logo, the menu button and search.
  assert.match(shell, /class="nav-quick-actions"/);
  assert.match(shell, /class="nav-quick-action" href="\/cart"/);
  assert.match(shell, /data-account-entry/);
  // Header and bottom bar both carry the live count the shared chunk updates.
  assert.ok((shell.match(/data-cart-count/g) || []).length >= 3);

  // The bottom bar: four destinations, on every page.
  assert.match(shell, /class="bottom-nav"/);
  for (const label of ['خانه', 'محصولات', 'سبد خرید', 'حساب کاربری']) {
    assert.ok(shell.includes(`<span>${label}</span>`), `bottom nav should offer ${label}`);
  }
  assert.match(renderPageShell('/checkout', 'test'), /class="bottom-nav"/);
});

test('نوار پایین با چیزی که از قبل ثابت بود برخورد نمی‌کند', () => {
  const css = read('src/styles/d4f1c9a7e625308b.css');
  // Space is reserved so it never covers the end of the page...
  assert.match(css, /body \{ padding-bottom: calc\(78px \+ env\(safe-area-inset-bottom, 0px\)\); \}/);
  // ...including when the browser scrolls something into view itself, which is
  // what put the add-to-cart button underneath it.
  assert.match(css, /scroll-padding-bottom: calc\(82px \+ env\(safe-area-inset-bottom, 0px\)\)/);
  // The cookie notice that used to be lifted above the bar is gone entirely.
  assert.doesNotMatch(css, /cookie-consent-pop/);
  // Below a dialog in z-order, so a modal still covers it. Every popup now
  // reads one token for its layer instead of picking its own number, so this
  // is a comparison between two values rather than a spot-check of one modal.
  assert.match(css, /\.bottom-nav \{[\s\S]*?z-index: 60;/);
  const tokens = read('src/styles/c7f2a9e4b1d83650.css');
  const modalLayer = Number(tokens.match(/--cv-modal-z: (\d+);/)[1]);
  assert.ok(modalLayer > 60, 'a popup must sit above the bottom bar');
  assert.match(css, /\.cv-modal \{[\s\S]*?z-index: var\(--cv-modal-z\);/);
});

/* --------------------------------------------------- signing in where you are */

test('کاربر مهمان به‌جای پیام خطا، راه ورود و ثبت‌نام می‌بیند', () => {
  const shared = read('src/client/ad1368115c7c3ae4.js');
  const panel = read('src/client/680f87f2ec7473c2.js');

  assert.match(shared, /function promptSignIn\(/);
  assert.match(shared, /function isSignInRequired\(error\)/);
  assert.match(shared, /Number\(error\?\.status\) === 401/);
  // Both ways in, as real buttons, where the requirement appeared.
  assert.match(shared, /href="\/login" data-signin-go>ورود/);
  assert.match(shared, /href="\/register" data-signin-go>ثبت‌نام/);

  // Add-to-cart routes a refusal to the dialog instead of a bare toast.
  const add = panel.slice(panel.indexOf('async function addCart('), panel.indexOf('function canonicalProductQuery('));
  assert.match(add, /if \(isSignInRequired\(error\)\) \{/);
  assert.match(add, /promptSignIn\(\{ intent: \{ action: 'cart-add'/);
});

test('کاری که نیمه‌کاره مانده بود بعد از ورود ادامه پیدا می‌کند', () => {
  const shared = read('src/client/ad1368115c7c3ae4.js');
  const panel = read('src/client/680f87f2ec7473c2.js');

  assert.match(shared, /async function resumePendingIntent\(\)/);
  // Only on the page it was stored for, and only once.
  assert.match(shared, /if \(intent\.returnTo && intent\.returnTo !== here\) return;/);
  assert.match(shared, /clearPendingIntent\(\);/);
  // It expires, so an abandoned intent cannot fire much later.
  assert.match(shared, /Date\.now\(\) - intent\.at > 30 \* 60 \* 1000/);
  // Signing in returns to where they were; an admin still lands in the panel.
  assert.match(panel, /pendingIntentReturnUrl\(\)/);
  assert.match(panel, /result\.user\?\.role !== 'admin' && pendingIntentReturnUrl\(\)/);

  // The requirement itself is untouched: the replay is an ordinary call that
  // the server can still refuse.
  assert.match(shared, /await addCart\(intent\.product, intent\.variantSku \|\| '', null\)/);
});

/* ------------------------------------------------------------------ checkout */

test('تسویه حساب می‌گوید کجای کار هستید', () => {
  const shell = renderPageShell('/checkout', 'test');
  assert.match(shell, /id="checkoutProgress"/);
  for (const label of ['نشانی', 'ارسال', 'پرداخت']) {
    assert.ok(shell.includes(`<b>${label}</b>`), `progress should name ${label}`);
  }
  const client = read('src/client/680f87f2ec7473c2.js');
  // Driven by what is filled in, not by where the page is scrolled.
  assert.match(client, /function updateCheckoutProgress\(form\)/);
  assert.match(client, /const current = !done\.address \? 'address' : \(!done\.shipping \? 'shipping' : 'payment'\)/);
  assert.match(client, /step\.setAttribute\('aria-current', 'step'\)/);
});

test('جمله اطمینان کنار دکمه پرداخت فقط چیز درست می‌گوید', () => {
  const shell = renderPageShell('/checkout', 'test');
  // True of this shop: Zarinpal is the gateway, and POST /returns accepts an
  // order once it has shipped or been delivered.
  assert.match(shell, /پرداخت از طریق درگاه امن زرین‌پال انجام می‌شود/);
  assert.match(shell, /پس از تحویل سفارش، امکان ثبت درخواست مرجوعی/);
  // No invented return window: nothing in the code enforces one.
  assert.doesNotMatch(shell, /روز(ه)? (مهلت|ضمانت) (مرجوع|بازگشت)/);

  // The delivery estimate is whatever the chosen method itself carries.
  const client = read('src/client/680f87f2ec7473c2.js');
  assert.match(client, /function updateDeliveryEstimate\(form\)/);
  assert.match(client, /data-estimated-days=/);
  assert.match(client, /if \(!estimate\) \{/);
});

/* -------------------------------------------------------------- tap targets */

test('هدف‌های لمسی روی موبایل به اندازه انگشت هستند', () => {
  const css = read('src/styles/d4f1c9a7e625308b.css');
  const legacy = read('src/styles/c7f2a9e4b1d83650.css');
  const minified = read('src/styles/aefbe585773be8e3.css');
  // The catalogue's filter rows were 34px in two files at once, which is why
  // raising one of them changed nothing on screen.
  // The card itself has no targets left to size: it carries no controls, and
  // the whole card is one tap target. The stepper it used to hold lives on the
  // product page and keeps its 40px floor there.
  assert.match(css, /\.product-purchase-actions \.product-quantity-stepper button \{ min-width: 40px; min-height: 40px; \}/);
  assert.doesNotMatch(css, /\.product-card-actions/);
  assert.match(legacy, /\.catalog-page \.check-row \{ min-height: 40px;/);
  assert.match(minified, /\.catalog-page \.check-row\{min-height:40px/);
  assert.match(css, /\.mobile-menu-toggle \{ min-width: 42px; min-height: 42px; \}/);
});
