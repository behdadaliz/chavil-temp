const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

process.env.MFA_ENCRYPTION_KEY = process.env.MFA_ENCRYPTION_KEY || Buffer.alloc(32, 7).toString('base64');

const {
  invoiceBodyHtml, packingSlipBodyHtml, invoiceDocument, packingSlipDocument, documentCss
} = require('../src/services/orderDocuments');
const { renderPageShell } = require('../src/services/pageShell');
const { assetManifest } = require('../src/services/assetPipeline');

const root = path.join(__dirname, '..');
const source = (file) => fs.readFileSync(path.join(root, file), 'utf8');

const COMPANY = {
  address: 'تهران، خیابان شریعتی، نبش کوچه یازدهم، پلاک ۴۲',
  postalCode: '1911843561',
  phone: '021-88456790'
};

const ORDER = {
  orderNumber: 'CHV-14040618-2291',
  trackingCode: 'TRK-9F3A7C21B8E45D06',
  createdAt: new Date('2025-09-01T10:22:00Z'),
  paymentStatus: 'success',
  status: 'processing',
  shippingMethodTitle: 'پست پیشتاز',
  customerNote: 'پیش از ارسال هماهنگ کنید.',
  subtotal: 4850000, discountTotal: 350000, shippingCost: 65000,
  walletUsed: 200000, gatewayAmount: 4365000, finalAmount: 4565000,
  addressSnapshot: {
    receiverName: 'زهرا محمدی‌نژاد', mobile: '09123456789',
    province: 'تهران', city: 'تهران', line: 'ولیعصر، پلاک ۱۲۴', postalCode: '1969764513'
  },
  items: [{ title: 'ادکلن دیور ساواج', productCode: 'P-100234', volume: '100ml', quantity: 2, price: 2450000 }]
};

/* ---------------------------------------------------------------- item 1 -- */

test('the print control is bound with a script, not an inline handler CSP refuses', () => {
  for (const html of [invoiceDocument(ORDER, COMPANY), packingSlipDocument(ORDER, '', COMPANY)]) {
    // helmet's defaults send script-src-attr 'none', which blocks every inline
    // event handler outright -- a nonce cannot rescue an attribute.
    assert.doesNotMatch(html, /onclick=/i, 'an inline handler would be refused by CSP');
    assert.match(html, /<button class="doc-print" type="button" data-doc-print>چاپ یا ذخیره PDF<\/button>/);
    assert.match(html, /querySelector\('\[data-doc-print\]'\)/);
    assert.match(html, /addEventListener\('click', function \(\) \{ window\.print\(\); \}\)/);
    // The script tag carries no nonce of its own: the server stamps one on.
    assert.doesNotMatch(html, /<script[^>]+nonce=/);
  }
  // That server-side stamping only rewrites <script> tags, which is exactly why
  // the attribute handler could never have worked.
  assert.match(source('server.js'), /<script\(\?!\[\^>\]\*\\b nonce=\)|<script\(\?!\[\^>\]\*\\bnonce=\)/);
});

test('auto-print can be turned off without touching the button', () => {
  const withAuto = packingSlipDocument(ORDER, '', COMPANY);
  const withoutAuto = packingSlipDocument(ORDER, '', COMPANY, { autoPrint: false });
  assert.match(withAuto, /window\.addEventListener\("load"/);
  assert.doesNotMatch(withoutAuto, /window\.addEventListener\("load"/);
  // The button is bound either way.
  assert.match(withoutAuto, /data-doc-print/);
  assert.match(withoutAuto, /addEventListener\('click'/);
});

/* ---------------------------------------------------------------- item 2 -- */

test('both documents keep every field they carried before the redesign', () => {
  const slip = packingSlipBodyHtml(ORDER, 'data:image/png;base64,AAA', COMPANY);
  // Header meta, recipient, items, QR, signatures, disclaimer.
  for (const fragment of ['شماره سفارش', 'کد رهگیری', 'CHV-14040618-2291', 'TRK-9F3A7C21B8E45D06',
    'گیرنده', 'زهرا محمدی‌نژاد', 'کد پستی', '1969764513', 'شماره تماس', '09123456789',
    'ادکلن دیور ساواج', 'P-100234', '100ml', 'یادداشت مشتری',
    'بسته‌بندی توسط', 'تاریخ تحویل به پست', 'امضا',
    'این برگه سند فروش نیست و مبلغی روی آن درج نمی‌شود']) {
    assert.ok(slip.includes(fragment), `packing slip must still carry: ${fragment}`);
  }
  assert.match(slip, /<img src="data:image\/png;base64,AAA" alt="کد پیگیری سفارش"/, 'the QR stays');
  // A shipping document still shows no money.
  assert.doesNotMatch(slip, /۴٬۵۶۵٬۰۰۰|۲٬۴۵۰٬۰۰۰/);

  const invoice = invoiceBodyHtml(ORDER, COMPANY);
  for (const fragment of ['صورت‌حساب فروش کالا', 'فروشنده', 'خریدار', 'جمع کالاها', 'تخفیف',
    'هزینه ارسال', 'پرداخت از کیف پول', 'مبلغ قابل پرداخت', 'قیمت واحد', 'مبلغ کل',
    'این صورت‌حساب به‌صورت الکترونیکی صادر شده و بدون مهر و امضا معتبر است']) {
    assert.ok(invoice.includes(fragment), `invoice must still carry: ${fragment}`);
  }
  // The drawn تومان mark, not the word.
  assert.match(invoice, /<svg class="toman-mark"/);
});

test('label and value are stacked, so neither can be split by a narrow column', () => {
  const slip = packingSlipBodyHtml(ORDER, '', COMPANY);
  // Each meta cell is its own dt/dd pair rather than a label and value pushed
  // to opposite ends of one line, which is how "کد رهگیری: TRK-..." used to break.
  assert.match(slip, /<div class="meta-cell">\s*<dt>کد رهگیری<\/dt>\s*<dd class="is-code" dir="ltr">TRK-9F3A7C21B8E45D06<\/dd>/);
  const css = documentCss();
  // Order numbers and tracking codes have no bounded length. They wrap inside
  // their own cell rather than being held on one line, because holding them
  // made a long code run over the cell beside it and print on top of the order
  // number. Wrapping cannot re-split label from value: the label is on its own
  // line above.
  assert.match(css, /\.doc-meta dd\.is-code\{[^}]*overflow-wrap:anywhere/);
  assert.doesNotMatch(css, /\.doc-meta dd\.is-code\{[^}]*white-space:nowrap/);
  // Bounded values -- a 10-digit postal code, a mobile number -- stay on one line.
  assert.match(css, /\.pack-codes b\{[^}]*white-space:nowrap/);
  assert.match(css, /\.doc-title b\{[^}]*white-space:nowrap/);
});

test('the sheet is built to print, not just to look right on screen', () => {
  const css = documentCss();
  assert.match(css, /@page\{size:A4/);
  // Backgrounds and rules are what separate the blocks; they must survive the
  // printer, or the printed sheet is the cramped one this replaced.
  assert.match(css, /print-color-adjust:exact/);
  assert.match(css, /@media print\{/);
  assert.match(css, /\.doc-print\{display:none\}/);
  assert.match(css, /\.doc-lines tbody tr\{break-inside:avoid\}/);
  // One spacing scale, so the rhythm is deliberate rather than per-element.
  assert.match(css, /--gap-1:4px;--gap-2:8px;--gap-3:12px;--gap-4:16px;--gap-5:22px;--gap-6:30px/);
});

/* ------------------------------------------------------------- items 4/5 -- */

test('the company address is printed on both documents, from the live setting', () => {
  const slip = packingSlipBodyHtml(ORDER, '', COMPANY);
  assert.match(slip, /<span class="doc-label">فرستنده<\/span>/, 'the slip carries a sender block');
  assert.ok(slip.includes(COMPANY.address));
  assert.ok(slip.includes(COMPANY.postalCode));
  assert.ok(slip.includes(COMPANY.phone));

  const invoice = invoiceBodyHtml(ORDER, COMPANY);
  assert.match(invoice, /<div class="legal-company">/, 'the invoice carries it in the footer');
  assert.ok(invoice.includes(COMPANY.address));
  assert.ok(invoice.includes(COMPANY.postalCode));
  // Printed once, not twice: the seller box no longer repeats the address.
  assert.equal(invoice.split(COMPANY.address).length - 1, 1);
});

test('a shop that has not filled the setting in yet gets a clean sheet', () => {
  for (const empty of [undefined, {}, { address: '', postalCode: '', phone: '' }]) {
    const slip = packingSlipBodyHtml(ORDER, '', empty);
    assert.doesNotMatch(slip, /فرستنده/, 'no empty sender block');
    const invoice = invoiceBodyHtml(ORDER, empty);
    assert.doesNotMatch(invoice, /legal-company/, 'no empty company band');
    // The rest of the document is unaffected.
    assert.ok(slip.includes('کد رهگیری') && invoice.includes('مبلغ قابل پرداخت'));
  }
});

test('the documents read the company setting at generation time, never a copy', () => {
  const api = source('src/routes/api.js');
  assert.match(api, /async function currentCompanyProfile\(\)/);
  // Every one of the three render sites asks for it fresh.
  assert.equal((api.match(/await currentCompanyProfile\(\)/g) || []).length, 3);
  assert.match(api, /invoiceDocument\(order, await currentCompanyProfile\(\)\)/);
  assert.match(api, /packingSlipDocument\(order, qrImage, await currentCompanyProfile\(\)\)/);
});

test('the admin can edit the company address, and it is validated before it is stored', () => {
  const api = source('src/routes/api.js');
  assert.match(api, /'companyProfile'/);
  assert.match(api, /companyProfile: validateCompanyProfile\(input\.companyProfile\)/);
  assert.match(api, /کد پستی شرکت باید ۱۰ رقم باشد/);
  assert.match(api, /شماره تلفن شرکت معتبر نیست/);
  const panel = source('src/client/93a41de00e82f453.js');
  assert.match(panel, /<h3>آدرس شرکت<\/h3>/);
  for (const field of ['companyAddress', 'companyPostalCode', 'companyPhone']) {
    assert.ok(panel.includes(`name="${field}"`), `the form needs ${field}`);
  }
  assert.match(panel, /companyProfile: \{\s*address: fields\.companyAddress\.value/);
});

/* ---------------------------------------------------------------- item 3 -- */

test('the homepage hero is in the document the server sends, not fetched afterwards', () => {
  const withCampaigns = renderPageShell('/', 'test', {
    campaigns: [{ link: '/products', ctaLabel: 'مشاهده', utmCampaign: 'nowruz' }]
  });
  assert.match(withCampaigns, /class="campaign-hero-slider"/, 'the real hero is in the first response');
  assert.match(withCampaigns, /data-hero-rendered="server"/);
  assert.ok(withCampaigns.includes('nowruz'));
  // The placeholder that used to flash is gone entirely.
  assert.doesNotMatch(withCampaigns, /home-shell-intro/);
});

test('with no campaign data the fallback is a skeleton at the hero s own size', () => {
  const skeleton = renderPageShell('/', 'test', { campaigns: null });
  assert.match(skeleton, /class="campaign-hero-skeleton"/);
  // Not marked as server-rendered, so the client still fills it in.
  assert.doesNotMatch(skeleton, /data-hero-rendered/);
  assert.doesNotMatch(skeleton, /home-shell-intro/, 'not a differently-shaped fallback hero');
  // Same grid placement, height and radius as the slider it stands in for, so
  // nothing below it moves when the real hero arrives.
  const css = source('src/styles/aefbe585773be8e3.css');
  const slider = css.slice(css.indexOf('.campaign-hero-slider {'), css.indexOf('.campaign-hero-slider::before'));
  const stand = css.slice(css.indexOf('.campaign-hero-skeleton {'), css.indexOf('@keyframes campaign-hero-skeleton'));
  for (const rule of ['grid-column: 1 / -1;', 'min-height: clamp(250px, 27vw, 330px);', 'border-radius: 2.1rem;']) {
    assert.ok(slider.includes(rule) && stand.includes(rule), `both need ${rule}`);
  }
});

test('the client leaves a server-rendered hero alone instead of swapping it', () => {
  const panel = source('src/client/680f87f2ec7473c2.js');
  assert.match(panel, /if \(hero && hero\.dataset\.heroRendered === 'server'\) delete hero\.dataset\.heroRendered;/);
  assert.match(panel, /else if \(hero\) hero\.innerHTML = data\.html\.hero \|\| '';/);
  // One renderer feeds both paths, so they cannot disagree about the hero.
  const renderer = source('src/services/frontendRenderer.js');
  assert.match(renderer, /function homeHeroCampaigns\(data = \{\}\)/);
  assert.match(renderer, /function renderHomeHero\(data = \{\}\)/);
  assert.match(renderer, /const campaigns = homeHeroCampaigns\(data\);/);
});

test('the homepage keeps its h1, outside the element the client replaces', () => {
  const html = renderPageShell('/', 'test', { campaigns: [] });
  assert.match(html, /<h1[^>]*>خرید آنلاین عطر و ادکلن اورجینال<\/h1>/);
  // It must sit before #hero, or a hero render would take it away -- which is
  // what the old in-the-placeholder h1 did once hydrated.
  assert.ok(html.indexOf('<h1 class="sr-only">') < html.indexOf('id="hero"'));
});

/* ---------------------------------------------------------------- item 7 -- */

test('both settings panels offer the install, through the floating button s own path', () => {
  const shared = source('src/client/ad1368115c7c3ae4.js');
  assert.match(shared, /function panelInstallButtonMarkup\(\)/);
  assert.match(shared, /function bindPanelInstallButton\(scope\)/);
  assert.match(shared, /async function requestPwaInstall\(\)/);
  // The dock consumes the prompt through the same function, not a copy of it.
  const dock = shared.slice(shared.indexOf("dock.querySelector('[data-pwa-install]')"));
  assert.match(dock.slice(0, 400), /const outcome = await requestPwaInstall\(\);/);
  // iOS still gets the manual sheet; the native prompt is still single-use.
  const request = shared.slice(shared.indexOf('async function requestPwaInstall()'), shared.indexOf('function bindPanelInstallButton('));
  assert.match(request, /if \(state\.ios\) \{ iosInstallSheet\(\); return 'ios'; \}/);
  assert.match(request, /chavillInstallPromptEvent = null;/);
  // Both panels render it.
  assert.match(source('src/client/93a41de00e82f453.js'), /\$\{panelInstallButtonMarkup\(\)\}/);
  assert.match(source('src/client/680f87f2ec7473c2.js'), /\$\{panelInstallButtonMarkup\(\)\}/);
  assert.match(source('src/client/93a41de00e82f453.js'), /bindPanelInstallButton\(/);
  assert.match(source('src/client/680f87f2ec7473c2.js'), /bindPanelInstallButton\(/);
});

test('an already-installed device is told so instead of being offered the install', () => {
  const shared = source('src/client/ad1368115c7c3ae4.js');
  const bind = shared.slice(shared.indexOf('function bindPanelInstallButton(scope)'), shared.indexOf('function panelInstallButtonMarkup()'));
  assert.match(bind, /در حال حاضر روی این دستگاه نصب شده است/);
  assert.match(bind, /button\.hidden = true;/);
  // The same availability rule the floating dock uses.
  const availability = shared.slice(shared.indexOf('function pwaInstallAvailability()'), shared.indexOf('async function requestPwaInstall()'));
  assert.match(availability, /if \(isStandaloneApp\(\)\) return \{ available: false, reason: 'standalone' \}/);
  assert.match(availability, /if \(chavillAppInstalled\) return \{ available: false, reason: 'installed' \}/);
});

/* -------------------------------------------------------------- manifest -- */

test('the asset pipeline still reports backend-owned chunks', () => {
  const manifest = assetManifest('test');
  assert.equal(manifest.mode, 'backend-owned-chunks');
  assert.equal(manifest.entrypoint, '/assets/app-loader.js');
  assert.ok(manifest.js.length && manifest.css.length);
});
