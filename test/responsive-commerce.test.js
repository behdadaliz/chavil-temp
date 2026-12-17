const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const QRCode = require('qrcode');
const { productGrid, renderCart, renderProductDetail } = require('../src/services/frontendRenderer');
const { renderPageShell } = require('../src/services/pageShell');

const read = (file) => fs.readFileSync(file, 'utf8');

const product = {
  _id: '66b000000000000000000001',
  title: 'عطر نمونه',
  slug: 'sample-perfume',
  thumbnail: '/api/media/66b000000000000000000099',
  productCode: '۱۰۱',
  price: 900000,
  stock: 5,
  variants: [
    { sku: 'PERFUME-50', title: '۵۰ میلی‌لیتر', capacity: '۵۰ میلی‌لیتر', price: 900000, stock: 3 },
    { sku: 'PERFUME-100', title: '۱۰۰ میلی‌لیتر', capacity: '۱۰۰ میلی‌لیتر', price: 1500000, stock: 2 }
  ]
};

test('کارت محصول دارای حجم، انتخاب‌گر واقعی و تصویر جایگزین دارد', () => {
  const html = productGrid([product], { catalog: true, cart: new Set(), wishlist: new Set(), compare: new Set() });
  // The card is a link now, with no picker on it: the volume is chosen on the
  // product page. It still says «از», because it shows the cheapest volume's
  // price and most of the others cost more.
  assert.doesNotMatch(html, /data-variant-picker=/);
  assert.doesNotMatch(html, /<button/);
  assert.match(html, /href="\/product\?slug=sample-perfume"/);
  assert.match(html, /data-image-fallback="\/img-placeholder\.svg"/);
  assert.match(html, /<span class="price">از /);
  // ...and the picker the card used to open is on the page it links to.
  const page = renderProductDetail({ product, questions: [], related: [] }, { catalog: true, cart: new Set(), wishlist: new Set(), compare: new Set() });
  assert.match(page, /<select[^>]+id="variantSku"/);
});

test('محصول تک‌حجمی بدون درخواست انتخاب، همان حجم را پیش‌فرض استفاده می‌کند', () => {
  const singleVolumeProduct = { ...product, variants: [product.variants[0]], description: 'توضیح محصول' };
  const state = { catalog: true, cart: new Set(), wishlist: new Set(), compare: new Set() };
  const card = productGrid([singleVolumeProduct], state);
  const detail = renderProductDetail({ product: singleVolumeProduct, questions: [], related: [] }, state);
  // One volume: no «از» on the card, because there is nothing to be "from".
  assert.doesNotMatch(card, /<span class="price">از /);
  assert.doesNotMatch(card, /data-variant-picker=/);
  // The single volume is still selected for the customer on the product page.
  assert.match(detail, /data-cart-add="66b000000000000000000001"/);
  assert.match(detail, /id="variantSku" type="hidden" value="PERFUME-50"/);
  assert.doesNotMatch(detail, /<select[^>]+id="variantSku"/);
  assert.doesNotMatch(detail, /data-volume-required="true"/);
  assert.doesNotMatch(detail, /قیمت همان حجم پس از انتخاب نمایش داده می‌شود/);
});

test('سبد خرید حجم، تعداد، قیمت ردیف و حذف دقیق همان حجم را رندر می‌کند', () => {
  const html = renderCart({
    items: [{ product, variantSku: 'PERFUME-50', quantity: 2 }],
    savedForLater: [],
    summary: { subtotal: 1800000, discountTotal: 0, finalAmount: 1800000 }
  });
  // The line drives the shared coalescing stepper: it names the product and
  // pins itself to this one size, rather than baking the next quantity into
  // the markup where a burst of taps would all resend the same stale target.
  assert.match(html, /data-product-cart-control data-product-id="66b000000000000000000001"/);
  assert.match(html, /data-variant-fixed="true" data-min-quantity="1"/);
  assert.doesNotMatch(html, /data-next-quantity/);
  assert.match(html, /data-cart-remove="66b000000000000000000001" data-variant-sku="PERFUME-50"/);
  assert.match(html, /جمع این کالا/);
  // The amount now carries the drawn تومان mark, with the unit kept as real text
  // for screen readers and copy/paste.
  assert.match(html, /۱٬۸۰۰٬۰۰۰<span class="sr-only" aria-hidden="true"> تومان<\/span>/);
  assert.match(html, /<svg class="toman-mark"[^>]*><use href="#tomanMark"\/><\/svg>/);
});

test('نشان تومان به صورت مسیر SVG رسم می‌شود و متن فارسی داخل SVG قرار نمی‌گیرد', () => {
  const { currencySprite, tomanMark } = require('../src/services/currencyMark');
  const sprite = currencySprite();
  // iOS Safari does not shape Arabic inside SVG <text>; the mark must be outlines.
  assert.doesNotMatch(sprite, /<text/);
  assert.doesNotMatch(tomanMark(), /<text/);
  assert.match(sprite, /<symbol id="tomanMark" viewBox="[^"]+"><path d="M/);
  // The per-price markup stays tiny because it references the one sprite.
  assert.ok(tomanMark().length < 200, 'per-price mark should reference the sprite, not inline the path');
  // The shell emits the sprite on every page, so the reference always resolves.
  const shell = renderPageShell('/cart', 'test');
  assert.match(shell, /<symbol id="tomanMark"/);
});

test('MFA یک QR معتبر تولید می‌کند و رابط همیشه finally و retry دارد', async () => {
  const qr = await QRCode.toDataURL('otpauth://totp/Chavill:test?secret=JBSWY3DPEHPK3PXP');
  assert.match(qr, /^data:image\/png;base64,/);
  const api = read('src/routes/api.js');
  const client = read('src/client/680f87f2ec7473c2.js');
  assert.match(api, /QRCode\.toDataURL\(enrollment\.uri/);
  assert.match(client, /data-security-retry/);
  assert.match(client, /panel\.removeAttribute\('aria-busy'\)/);
  assert.match(client, /result\.qrDataUrl/);
});

test('سرور قیمت و موجودی Variant را مستقل از فرانت‌اند اعتبارسنجی می‌کند', () => {
  const api = read('src/routes/api.js');
  const price = read('src/utils/price.js');
  assert.match(api, /router\.get\('\/products\/:id\/purchase-options'/);
  assert.match(api, /price: effectivePrice\(product, variant\)/);
  assert.match(api, /availableStock < nextQuantity/);
  assert.match(api, /router\.patch\('\/cart\/:product'/);
  assert.doesNotMatch(api, /req\.body\.price/);
  assert.match(price, /stock < item\.quantity/);
  assert.match(price, /effectivePrice\(product, variant\)/);
});

test('تأیید سفارش بدون متغیر تعریف‌نشده اجرا می‌شود و شرایط در تب تازه باز می‌شود', () => {
  const client = read('src/client/680f87f2ec7473c2.js');
  const submitCheckout = client.slice(client.indexOf('async function submitCheckout'), client.indexOf('function authFlowModal'));
  assert.match(client, /href="\/terms" target="_blank" rel="noopener noreferrer">شرایط و ضوابط<\/a>/);
  assert.doesNotMatch(submitCheckout, /\bdata\./);
  assert.match(submitCheckout, /paymentMethod: form\.paymentMethod/);
});

test('SSE عمومی باقی می‌ماند و Socket.IO فقط برای تیکت به‌صورت تنبل بارگذاری می‌شود', () => {
  const client = read('src/client/ad1368115c7c3ae4.js');
  const server = read('server.js');
  const support = read('src/client/262df0ac2310163c.js');
  assert.match(client, /new EventSource\('\/api\/events'/);
  assert.match(client, /startEventStream\(\)/);
  assert.match(client, /script\.src = '\/socket\.io\/socket\.io\.js'/);
  assert.match(client, /autoConnect:\s*false/);
  assert.match(support, /connectTicketRealtime\(/);
  assert.doesNotMatch(support, /setInterval\(loadSupportChat/);
  assert.match(server, /attachTicketSocket/);
  assert.match(server, /deploymentVersion[\s\S]*assetFingerprint\(\)/);
});

test('لایه Responsive برای عرض‌های کوچک از بیرون‌زدگی و قطع داشبورد جلوگیری می‌کند', () => {
  const css = read('src/styles/d4f1c9a7e625308b.css');
  const rangeCss = read('src/styles/1f64ff1451024178.css');
  const admin = read('src/client/93a41de00e82f453.js');
  assert.match(css, /--cv-page-gutter/);
  assert.match(css, /#dashboard[\s\S]*overflow: visible/);
  assert.match(css, /@media \(max-width: 480px\)[\s\S]*panel-summary-grid/);
  assert.match(css, /\.cart-line[\s\S]*grid-template-columns/);
  assert.match(css, /\.variant-picker-overlay/);
  assert.match(css, /@media \(max-width: 1024px\)[\s\S]*\.footer-grid/);
  assert.match(css, /\.admin-volume-row[\s\S]*grid-template-columns/);
  // The card box carries `.card` so it outranks the legacy `.product.card` padding/gap.
  assert.match(css, /\.card\.home-product-card,\s*\n\.card\.catalog-product-card \{/);
  assert.match(css, /main\[data-page="product"\] #detail[\s\S]*width: 100%/);
  assert.match(rangeCss, /\.range-slider input\[type="range"\]\s*\{[\s\S]*direction: rtl/);
  assert.match(admin, /type: 'volume-list'/);
  assert.match(admin, /data-volume-add/);
  assert.match(admin, /data-volume-price/);
  assert.match(admin, /data-volume-stock/);
});

test('کارت‌های خانه عمودی‌اند، دسکتاپ ۵ کارت بدون اسکرول نشان می‌دهد و تصویر کمپین و محصول از قاب خارج نمی‌شود', () => {
  const css = read('src/styles/d4f1c9a7e625308b.css');
  const baseCss = read('src/styles/aefbe585773be8e3.css');
  assert.match(baseCss, /@media \(min-width: 1025px\)[\s\S]*\.home-scroll-strip\s*\{[\s\S]*grid-template-columns:\s*repeat\(5, minmax\(0, 1fr\)\)/);
  assert.match(css, /\.home-product-card \.product-media,\s*\n\.catalog-product-card \.product-media \{[\s\S]*?aspect-ratio:\s*1 \/ 1/);
  assert.match(css, /\.card\.home-product-card,\s*\n\.card\.catalog-product-card \{[\s\S]*?max-width:\s*none/);
  assert.match(css, /\.home-hero-premium \.campaign-hero-visual\s*\{[\s\S]*background-position:\s*center 24%/);
  assert.match(css, /main\[data-page="product"\] \.product-main-image \.thumb[\s\S]*position:\s*static/);
  assert.match(css, /@media \(max-width: 1024px\)[\s\S]*\.campaign-hero-slide\.is-active[\s\S]*position:\s*relative/);
});

test('فرم افزودن محصول تصویر اصلی را از فضای پایدار فروشگاه آپلود می‌کند', () => {
  const adminClient = read('src/client/93a41de00e82f453.js');
  assert.match(adminClient, /name: 'thumbnail'.*type: 'upload'/);
  assert.match(adminClient, /image\/jpeg,image\/png,image\/webp,image\/gif/);
  assert.match(adminClient, /apiForm\('\/admin\/upload', formData\)/);
  assert.match(adminClient, /data-upload-preview/);
});

test('صفحات داخلی و پنل‌ها در موبایل مسیر کوتاه و ساختار خوانا دارند', () => {
  const shell = read('src/services/pageShell.js');
  const css = read('src/styles/d4f1c9a7e625308b.css');
  const userClient = read('src/client/680f87f2ec7473c2.js');
  const adminClient = read('src/client/93a41de00e82f453.js');
  assert.match(shell, /class="container section auth-page" data-page="login"/);
  assert.match(shell, /class="field-label"><span>موبایل، ایمیل یا نام کاربری/);
  assert.match(shell, /<nav class="card side" aria-label="بخش‌های حساب کاربری">/);
  assert.match(shell, /<nav class="card side" aria-label="بخش‌های مدیریت فروشگاه">/);
  assert.match(css, /\.premium-panel > \.side[\s\S]*overflow-x: auto/);
  assert.match(css, /\.product-media-specs \{ display: contents; \}/);
  assert.match(css, /\.product-main-image[\s\S]*order: 1/);
  assert.match(css, /\.product-detail-main \{ order: 2; \}/);
  assert.match(userClient, /class="settings-block(?:\s[^"']*)?"/);
  assert.match(userClient, /class="wallet-balance-card"/);
  assert.match(adminClient, /class="admin-resource-search"/);
  assert.match(adminClient, /<h2>وضعیت فروش و سفارش‌ها<\/h2>/);
});

test('قابلیت‌های نگهداشت مشتری و تقاضای جست‌وجو به داده واقعی وصل هستند', () => {
  const recommender = read('src/services/perfumeRecommender.js');
  const api = read('src/routes/api.js');
  const models = read('src/models/index.js');
  const userClient = read('src/client/680f87f2ec7473c2.js');
  const adminClient = read('src/client/93a41de00e82f453.js');
  assert.match(api, /router\.post\('\/orders\/:id\/reorder'/);
  // «ثبت تجربه رایحه» and its POST /orders/:id/feedback route are gone: it
  // upserted the same (user, product) review row as POST /products/:id/reviews,
  // so whichever form a customer filled in last silently replaced the other's
  // answers. One button, one form, one row now.
  assert.doesNotMatch(api, /router\.post\('\/orders\/:id\/feedback'/);
  assert.match(api, /router\.post\('\/products\/:id\/back-in-stock'/);
  assert.match(api, /wishlist: after\._id[\s\S]*قیمت یکی از علاقه‌مندی‌ها کم شد/);
  // The gift pack's "fewer than two products is not a pack" rule moved out of
  // the route and into buildGiftBundle, which the route now calls.
  assert.match(api, /const bundle = buildGiftBundle\(ranked, budget, frontendRenderer\.activePrice\)/);
  assert.match(recommender, /minItems = 2/);
  assert.match(recommender, /if \(matches\.length < minItems\) return \{ matches: \[\], total: 0 \};/);
  // The scent fields stay on the schema so answers already given remain
  // readable; nothing collects them any more.
  assert.match(models, /scentFit: \{ type: String, enum: \['love', 'good', 'neutral', 'dislike'\]/);
  assert.doesNotMatch(userClient, /data-order-feedback=/);
  assert.match(userClient, /data-order-review=/);
  assert.match(adminClient, /zeroResultSearches/);
  assert.match(adminClient, /customerSegment/);
});

test('پرداخت مبهم پیش از لغو سفارش دوباره با درگاه تطبیق داده می‌شود', () => {
  const api = read('src/routes/api.js');
  const gateway = read('src/services/zarinpal.js');
  const client = read('src/client/680f87f2ec7473c2.js');
  assert.match(gateway, /\/pg\/v4\/payment\/inquiry\.json/);
  assert.match(api, /async function verifyAndFinalizePayment/);
  assert.match(api, /verificationAttemptId: attemptId/);
  assert.match(api, /router\.post\('\/orders\/:id\/reconcile-payment'/);
  assert.match(api, /verifyAndFinalizePayment\(payment, 'customer\.cancel-check'\)/);
  // An ambiguous payment must be positively dead before anything is cancelled.
  // Accepting "the inquiry call did not error" cancelled orders the gateway
  // reported as PAID, releasing their stock with the money already taken.
  assert.doesNotMatch(api, /inquiry\?\.error/);
  assert.match(api, /reconciliation\.inquiryOutcome !== 'dead'/);
  assert.match(api, /result\.inquiryOutcome === 'dead'/);
  // The panel's pending-payment button is now "پرداخت مجدد", which resumes the
  // order's payment. It still settles an ambiguous payment before doing
  // anything: the resume route verifies whatever is already at the gateway
  // first, so a customer whose callback was lost is never sent to pay twice.
  assert.match(client, /data-order-resume-payment/);
  assert.match(api, /router\.post\('\/orders\/:id\/resume-payment'/);
  assert.match(api, /verifyAndFinalizePayment\(latest, 'customer\.order-resume'\)/);
});

test('فرانت‌اند درخواست‌های تکراری را پیش از شبکه حذف می‌کند', () => {
  const sharedClient = read('src/client/ad1368115c7c3ae4.js');
  const userClient = read('src/client/680f87f2ec7473c2.js');
  const adminClient = read('src/client/93a41de00e82f453.js');
  assert.match(sharedClient, /apiInFlightMutations = new Map/);
  assert.match(sharedClient, /apiRecentMutations = new Map/);
  assert.match(sharedClient, /apiInFlightReads = new Map/);
  assert.match(sharedClient, /apiResponseCache = new Map/);
  assert.match(sharedClient, /apiReadControllers = new Map/);
  assert.match(sharedClient, /function formDataSignature/);
  assert.match(sharedClient, /cancelKey:\s*'header-search'/);
  assert.match(sharedClient, /setTimeout\(\(\) => searchSuggestions\(value, input\), SEARCH_SUGGEST_DEBOUNCE_MS\)/);
  assert.match(sharedClient, /const SEARCH_SUGGEST_DEBOUNCE_MS = 300;/);
  assert.match(sharedClient, /invalidateApiCache\(\)/);
  assert.match(sharedClient, /navigator\.onLine === false/);
  assert.match(sharedClient, /Date\.now\(\) - recent\.at < 1100/);
  assert.match(userClient, /canonicalProductQuery\(query\) === canonicalProductQuery\(location\.search\)/);
  assert.match(userClient, /whenVisible\(bundleTarget/);
  assert.match(userClient, /cacheTtl:\s*15_000/);
  assert.match(userClient, /api\('\/account\/password', \{ method: 'PATCH'/);
  assert.match(userClient, /payload\.newPassword !== payload\.passwordConfirm/);
  assert.match(adminClient, /تغییری برای ذخیره وجود ندارد/);
});

test('کش‌های کوتاه فقط داده‌های کم‌ریسک را نگه می‌دارند و با تغییر زنده باطل می‌شوند', () => {
  const api = read('src/routes/api.js');
  const sharedClient = read('src/client/ad1368115c7c3ae4.js');
  const bootstrap = read('src/client/aefbe585773be8e3.js');

  assert.match(api, /lightweightPublicCache = new Map/);
  assert.match(api, /suggestions:[^\n]*cachedPublicRead|cachedPublicRead\(cacheKey, 30_000/s);
  assert.match(api, /cachedPublicRead\('categories:visible-tree', 30_000/);
  assert.match(api, /event\?\.type === 'content:update'[\s\S]*lightweightPublicCache\.clear/);
  assert.match(api, /allowPrivateRevalidation\(res, 30\)/);
  assert.match(sharedClient, /Math\.min\(Number\(cacheTtl\), 60_000\)/);
  assert.match(sharedClient, /realtimeReconnectDelay = Math\.min\(realtimeReconnectDelay \* 2, 60_000\)/);
  assert.match(sharedClient, /Date\.now\(\) - lastNotificationRefreshAt >= 2 \* 60 \* 1000/);
  assert.match(bootstrap, /container\?\.dataset\.loaded === 'true'[\s\S]*activatePanelSection/);
  assert.doesNotMatch(sharedClient, /purchase-options[^\n]*cacheTtl/);
});
