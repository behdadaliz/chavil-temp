const fs = require('fs');
const path = require('path');
const { fontFaceCss } = require('./fonts');
const { currencySprite, tomanMark } = require('./currencyMark');

/**
 * The two documents an order produces on paper: the customer's invoice and the
 * packing slip the shop works from.
 *
 * Both are rendered here rather than in the browser so that the printed sheet
 * and the page on screen cannot drift apart -- the invoice view on the site is
 * the same markup this file produces, wrapped in the site shell instead of a
 * standalone page.
 *
 * They are HTML, printed through the browser, which is how the rest of this
 * project already produces PDFs. That is a deliberate choice: Persian needs
 * bidi reordering and Arabic contextual shaping, and the browser's text engine
 * does both correctly. A server-side PDF writer would have to reimplement them,
 * and gets it wrong in the ways that are most visible -- letters unjoined,
 * words reversed -- on a document that represents the shop.
 */

const LOGO_PATH = path.resolve(__dirname, '..', '..', 'public', 'favicon.svg');

/** The real site mark, inlined so the sheet needs nothing from the network. */
function siteLogo() {
  try {
    return fs.readFileSync(LOGO_PATH, 'utf8')
      .replace(/<\?xml[\s\S]*?\?>/, '')
      .replace('<svg', '<svg class="doc-logo" role="img" aria-label="چویل" focusable="false"')
      .trim();
  } catch {
    return '';
  }
}

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[char]));
}

const faNumber = (value) => Number(value || 0).toLocaleString('fa-IR');

/** A price, with the drawn تومان mark rather than the word. */
const money = (value) => `${faNumber(value)}${tomanMark()}`;

function faDate(value, withTime = false) {
  if (!value) return '—';
  try {
    return new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
      year: 'numeric', month: '2-digit', day: '2-digit',
      ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {})
    }).format(new Date(value));
  } catch {
    return '—';
  }
}

const PAYMENT_STATE = {
  success: 'پرداخت شده',
  pending: 'در انتظار پرداخت',
  failed: 'ناموفق',
  cancelled: 'لغو شده',
  verifying: 'در حال بررسی'
};

const ORDER_STATE = {
  pending: 'ثبت سفارش', paid: 'تأیید پرداخت', processing: 'آماده‌سازی',
  shipped: 'تحویل به پست', delivered: 'تحویل داده شده',
  canceled: 'لغو شده', refunded: 'مرجوع شده', custom: 'وضعیت دیگر'
};

function paymentMethodLabel(order) {
  if (Number(order.gatewayAmount) > 0 && Number(order.walletUsed) > 0) return 'ترکیبی (کیف پول و درگاه)';
  if (Number(order.gatewayAmount) > 0) return 'درگاه پرداخت زرین‌پال';
  return 'کیف پول چویل';
}

/** The volume a line was sold in, however the order recorded it. */
function lineVolume(item) {
  return item.volume || item.variantTitle || item.variantSku || 'استاندارد';
}

/**
 * The meta strip under the masthead: order number, tracking code, dates.
 *
 * Each cell stacks its label over its value rather than setting the two on one
 * line with the space between them. A label and its value can therefore never
 * be split across a line boundary by a column that is a few pixels too narrow,
 * which is exactly how "کد رهگیری: TRK-..." used to break. Values that are
 * codes are additionally held on one line and set LTR, so the Latin characters
 * and digits read in the order they were issued in.
 */
function metaStrip(entries) {
  const cells = entries
    .filter(Boolean)
    .map(([label, value, code]) => `<div class="meta-cell">
        <dt>${escapeHtml(label)}</dt>
        <dd${code ? ' class="is-code" dir="ltr"' : ''}>${escapeHtml(value || '—')}</dd>
      </div>`)
    .join('');
  return `<dl class="doc-meta">${cells}</dl>`;
}

/**
 * The shop's own postal identity, read from site settings at the moment the
 * document is generated. Absent fields are simply not printed, so a shop that
 * has not filled the setting in yet gets a clean sheet rather than a row of
 * em dashes.
 */
function companyLines(company = {}) {
  const source = company && typeof company === 'object' ? company : {};
  return {
    address: String(source.address || '').trim(),
    postalCode: String(source.postalCode || '').trim(),
    phone: String(source.phone || '').trim()
  };
}

function hasCompanyDetails(company) {
  const { address, postalCode, phone } = companyLines(company);
  return Boolean(address || postalCode || phone);
}

/** The sender block on the packing slip: who the parcel is going out from. */
function companySenderHtml(company) {
  const { address, postalCode, phone } = companyLines(company);
  if (!address && !postalCode && !phone) return '';
  const codes = [
    postalCode ? `<span>کد پستی <b dir="ltr">${escapeHtml(postalCode)}</b></span>` : '',
    phone ? `<span>تلفن <b dir="ltr">${escapeHtml(phone)}</b></span>` : ''
  ].filter(Boolean).join('');
  return `<section class="pack-sender">
    <span class="doc-label">فرستنده</span>
    <div class="sender-body">
      <b>فروشگاه اینترنتی چویل</b>
      ${address ? `<p>${escapeHtml(address)}</p>` : ''}
      ${codes ? `<div class="sender-codes">${codes}</div>` : ''}
    </div>
  </section>`;
}

/**
 * The invoice body.
 *
 * Exported on its own so the /invoice page on the site shows exactly this, and
 * the printable sheet shows exactly this. One renderer, one layout.
 *
 * The old version had five column headers but only ever showed four values: it
 * rendered a quantity column and then overwrote every cell in it with the
 * volume after the fact, so the number of units a customer bought never
 * appeared on their invoice at all. Volume and quantity are separate columns
 * here because they are separate facts.
 */
function invoiceBodyHtml(order = {}, company = {}) {
  const address = order.addressSnapshot || order.address || {};
  const items = Array.isArray(order.items) ? order.items : [];
  const discount = Number(order.discountTotal) || 0;
  const { address: companyAddress, postalCode: companyPostalCode, phone: companyPhone } = companyLines(company);

  const rows = items.map((item, index) => {
    const unit = Number(item.price) || 0;
    const quantity = Number(item.quantity) || 0;
    const boxTotalPrice = Number(item.boxTotalPrice) || 0;
    const boxNote = item.boxName ? `<small>باکس: ${escapeHtml(item.boxName)}${boxTotalPrice > 0 ? ` (${money(boxTotalPrice)})` : ''}</small>` : '';
    return `<tr>
      <td class="col-index">${faNumber(index + 1)}</td>
      <td class="col-title"><b>${escapeHtml(item.title || 'کالا')}</b>${item.productCode ? `<small dir="ltr">${escapeHtml(item.productCode)}</small>` : ''}${boxNote}</td>
      <td class="col-volume">${escapeHtml(lineVolume(item))}</td>
      <td class="col-qty">${faNumber(quantity)}</td>
      <td class="col-unit">${money(unit)}</td>
      <td class="col-total"><b>${money(unit * quantity + boxTotalPrice)}</b></td>
    </tr>`;
  }).join('');

  return `<article class="doc doc-invoice">
  <header class="doc-head">
    <div class="doc-masthead">
      <div class="doc-brand">
        ${siteLogo()}
        <div class="brand-text">
          <b>فروشگاه اینترنتی چویل</b>
          <span>chavilperfume.com</span>
        </div>
      </div>
      <div class="doc-title">
        <b>صورت‌حساب فروش کالا</b>
        <span class="doc-state">${escapeHtml(PAYMENT_STATE[order.paymentStatus] || order.paymentStatus || '—')}</span>
      </div>
    </div>
    ${metaStrip([
      ['شماره سفارش', order.orderNumber, true],
      ['کد رهگیری', order.trackingCode, true],
      ['تاریخ صدور', faDate(order.createdAt, true), false],
      ['روش پرداخت', paymentMethodLabel(order), false]
    ])}
  </header>

  <section class="doc-parties">
    <!-- The shop's postal identity is printed once, in the footer band below,
         where an official document carries it. Repeating it here as well only
         made the sheet say the same address twice. -->
    <div class="party-box">
      <span class="doc-label">فروشنده</span>
      <b>فروشگاه اینترنتی چویل</b>
      <p>chavilperfume.com</p>
      <div class="party-codes">
        ${companyPhone ? `<p><span>تلفن</span><b dir="ltr">${escapeHtml(companyPhone)}</b></p>` : ''}
      </div>
    </div>
    <div class="party-box">
      <span class="doc-label">خریدار</span>
      <b>${escapeHtml(address.receiverName || order.user?.fullName || '—')}</b>
      <p>${escapeHtml([address.province, address.city, address.line].filter(Boolean).join('، ') || '—')}</p>
      <div class="party-codes">
        ${address.postalCode ? `<p><span>کد پستی</span><b dir="ltr">${escapeHtml(address.postalCode)}</b></p>` : ''}
        <p><span>شماره تماس</span><b dir="ltr">${escapeHtml(address.mobile || '—')}</b></p>
      </div>
    </div>
  </section>

  <section class="doc-lines">
    <table>
      <thead><tr>
        <th class="col-index">ردیف</th>
        <th class="col-title">شرح کالا</th>
        <th class="col-volume">حجم</th>
        <th class="col-qty">تعداد</th>
        <th class="col-unit">قیمت واحد</th>
        <th class="col-total">مبلغ کل</th>
      </tr></thead>
      <tbody>${rows || '<tr><td colspan="6" class="doc-empty">قلمی برای این سفارش ثبت نشده است.</td></tr>'}</tbody>
    </table>
  </section>

  <section class="doc-foot">
    <div class="doc-notes">
      <span class="doc-label">اطلاعات سفارش</span>
      <p><span>وضعیت سفارش</span><b>${escapeHtml(order.statusLabel || ORDER_STATE[order.status] || order.status || '—')}</b></p>
      <p><span>روش ارسال</span><b>${escapeHtml(order.shippingMethodTitle || '—')}</b></p>
      <p><span>تعداد اقلام</span><b>${faNumber(items.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0))}</b></p>
    </div>
    <div class="doc-totals">
      <p><span>جمع کالاها</span><b>${money(order.subtotal)}</b></p>
      ${discount > 0 ? `<p class="is-discount"><span>تخفیف</span><b>− ${money(discount)}</b></p>` : ''}
      ${Number(order.boxTotal) > 0 ? `<p><span>هزینه باکس</span><b>${money(order.boxTotal)}</b></p>` : ''}
      <p><span>هزینه ارسال</span><b>${money(order.shippingCost)}</b></p>
      ${Number(order.walletUsed) > 0 ? `<p><span>پرداخت از کیف پول</span><b>${money(order.walletUsed)}</b></p>` : ''}
      <p class="is-final"><span>مبلغ قابل پرداخت</span><b>${money(order.finalAmount)}</b></p>
    </div>
  </section>

  <footer class="doc-legal">
    ${hasCompanyDetails(company) ? `<div class="legal-company">
      <b>فروشگاه اینترنتی چویل</b>
      ${companyAddress ? `<span>${escapeHtml(companyAddress)}</span>` : ''}
      ${companyPostalCode ? `<span>کد پستی: <i dir="ltr">${escapeHtml(companyPostalCode)}</i></span>` : ''}
      ${companyPhone ? `<span>تلفن: <i dir="ltr">${escapeHtml(companyPhone)}</i></span>` : ''}
    </div>` : ''}
    <p>این صورت‌حساب به‌صورت الکترونیکی صادر شده و بدون مهر و امضا معتبر است.</p>
    <p>chavilperfume.com · پشتیبانی: از طریق بخش تیکت‌های حساب کاربری</p>
  </footer>
</article>`;
}

/**
 * The packing slip.
 *
 * A shipping document, not an invoice: no prices anywhere on it. What it
 * carries is what someone at a packing bench or a post office counter needs --
 * where it goes, who receives it, what goes in the box, and the label to scan.
 */
function packingSlipBodyHtml(order = {}, qrImage = '', company = {}) {
  const address = order.addressSnapshot || order.address || {};
  const items = Array.isArray(order.items) ? order.items : [];
  const totalUnits = items.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);

  const rows = items.map((item, index) => `<tr>
      <td class="col-index">${faNumber(index + 1)}</td>
      <td class="col-title"><b>${escapeHtml(item.title || 'کالا')}</b>${item.productCode ? `<small dir="ltr">${escapeHtml(item.productCode)}</small>` : ''}</td>
      <td class="col-volume">${escapeHtml(lineVolume(item))}</td>
      <td class="col-qty">${faNumber(item.quantity)}</td>
      <td class="col-check"></td>
    </tr>`).join('');

  return `<article class="doc doc-packing">
  <header class="doc-head">
    <div class="doc-masthead">
      <div class="doc-brand">
        ${siteLogo()}
        <div class="brand-text">
          <b>فروشگاه اینترنتی چویل</b>
          <span>chavilperfume.com</span>
        </div>
      </div>
      <div class="doc-title">
        <b>برگه بسته‌بندی و ارسال</b>
        <span>سند حمل — بدون مبلغ</span>
      </div>
    </div>
    ${metaStrip([
      ['شماره سفارش', order.orderNumber, true],
      ['کد رهگیری', order.trackingCode, true],
      ['تاریخ ثبت', faDate(order.createdAt), false],
      ['تعداد کل اقلام', faNumber(totalUnits), false]
    ])}
  </header>

  ${companySenderHtml(company)}

  <section class="pack-ship">
    <div class="pack-address">
      <span class="doc-label">گیرنده</span>
      <b class="pack-name">${escapeHtml(address.receiverName || '—')}</b>
      <p class="pack-line">${escapeHtml(address.line || '—')}</p>
      <p class="pack-city">${escapeHtml([address.province, address.city].filter(Boolean).join('، ') || '—')}</p>
      <div class="pack-codes">
        <p><span>کد پستی</span><b dir="ltr">${escapeHtml(address.postalCode || '—')}</b></p>
        <p><span>شماره تماس</span><b dir="ltr">${escapeHtml(address.mobile || '—')}</b></p>
      </div>
    </div>
    <div class="pack-qr">
      ${qrImage ? `<img src="${escapeHtml(qrImage)}" alt="کد پیگیری سفارش" width="132" height="132">` : ''}
      <small dir="ltr">${escapeHtml(order.trackingCode || '')}</small>
      <span>برای ثبت مرحله بعدی، این کد را اسکن کنید</span>
    </div>
  </section>

  ${order.customerNote ? `<section class="pack-note">
    <span class="doc-label">یادداشت مشتری</span>
    <p>${escapeHtml(order.customerNote)}</p>
  </section>` : ''}

  <section class="doc-lines">
    <table>
      <thead><tr>
        <th class="col-index">ردیف</th>
        <th class="col-title">کالا</th>
        <th class="col-volume">حجم</th>
        <th class="col-qty">تعداد</th>
        <th class="col-check">بررسی</th>
      </tr></thead>
      <tbody>${rows || '<tr><td colspan="5" class="doc-empty">قلمی برای این سفارش ثبت نشده است.</td></tr>'}</tbody>
    </table>
  </section>

  <section class="pack-sign">
    <div><span>بسته‌بندی توسط</span><i></i></div>
    <div><span>تاریخ تحویل به پست</span><i></i></div>
    <div><span>امضا و مهر</span><i></i></div>
  </section>

  <footer class="doc-legal">
    <p>روش ارسال: <b>${escapeHtml(order.shippingMethodTitle || '—')}</b></p>
    <p>این برگه سند فروش نیست و مبلغی روی آن درج نمی‌شود.</p>
  </footer>
</article>`;
}

/**
 * Shared document styling. One sheet, A4, nothing fetched from the network.
 *
 * The layout runs on a single spacing scale (--gap-*), so every block on the
 * sheet is separated by a value from the same short list rather than by a
 * number picked per element. That is what makes the rhythm read as deliberate
 * instead of crowded in one place and empty in another.
 *
 * Backgrounds and rules are printed, not dropped: print-color-adjust is set
 * exact, because the header rule and the totals panel are what separate the
 * blocks from each other, and a sheet that loses them on paper is the cramped
 * sheet this redesign replaces.
 */
function documentCss() {
  return `${fontFaceCss()}
*{box-sizing:border-box}
@page{size:A4;margin:12mm}
:root{
  --ink:#16261f;--muted:#65756d;--line:#d9e5e0;--rule:#b9cec6;--soft:#f5faf8;--brand:#0a8062;--brand-ink:#075f49;
  --gap-1:4px;--gap-2:8px;--gap-3:12px;--gap-4:16px;--gap-5:22px;--gap-6:30px;
}
body{margin:0;padding:20px;background:#eef3f1;color:var(--ink);font-family:Vazirmatn,Tahoma,Arial,sans-serif;font-size:12px;line-height:1.7;-webkit-font-smoothing:antialiased}
.doc{width:190mm;min-height:272mm;margin:0 auto;padding:14mm 13mm;background:#fff;box-shadow:0 12px 40px rgba(9,42,33,.12);display:flex;flex-direction:column}
.doc,.doc *{-webkit-print-color-adjust:exact;print-color-adjust:exact}
.toman-mark{width:1.05em;height:.62em;margin-inline-start:.22em;fill:currentColor;vertical-align:-.02em}

/* ---- Masthead ------------------------------------------------------- */
.doc-head{margin-bottom:var(--gap-5)}
.doc-masthead{display:flex;align-items:center;justify-content:space-between;gap:var(--gap-4);padding-bottom:var(--gap-3);border-bottom:2.5px solid var(--brand)}
.doc-brand{display:flex;align-items:center;gap:var(--gap-3)}
.doc-logo{width:44px;height:44px;flex:0 0 44px}
.brand-text b{display:block;font-size:15px;font-weight:900;line-height:1.45}
.brand-text span{display:block;color:var(--muted);font-size:10.5px;letter-spacing:.02em}
.doc-title{text-align:left}
.doc-title b{display:block;font-size:15px;font-weight:900;color:var(--brand-ink);line-height:1.45;white-space:nowrap}
.doc-title span{display:block;color:var(--muted);font-size:10.5px}
.doc-title .doc-state{color:var(--brand);font-weight:800}

/* Label above value: a pair can never be split by a narrow column. */
.doc-meta{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:0;margin:var(--gap-3) 0 0;border:1px solid var(--line);border-radius:10px;overflow:hidden;background:var(--soft)}
.meta-cell{padding:var(--gap-2) var(--gap-3);border-inline-start:1px solid var(--line)}
.meta-cell:first-child{border-inline-start:0}
.doc-meta dt{margin-bottom:2px;color:var(--muted);font-size:9.5px;font-weight:600;line-height:1.5}
.doc-meta dd{margin:0;font-size:12px;font-weight:800;line-height:1.55}
/* Order numbers and tracking codes have no fixed length -- a reissued order or
   a courier's longer label runs past the cell. They wrap inside it instead of
   spilling over the neighbouring cell and printing on top of it. Wrapping is
   safe here precisely because the label sits on its own line above: the value
   can take two lines without ever being split away from what it is called. */
.doc-meta dd.is-code{font-size:11.5px;letter-spacing:.02em;overflow-wrap:anywhere}

/* ---- Shared blocks --------------------------------------------------- */
.doc-label{display:block;margin-bottom:var(--gap-1);color:var(--brand);font-size:10px;font-weight:800;letter-spacing:.03em}

/* ---- Invoice: parties ------------------------------------------------ */
.doc-parties{display:grid;grid-template-columns:1fr 1fr;gap:var(--gap-3);margin-bottom:var(--gap-5)}
.party-box{padding:var(--gap-3) var(--gap-4);border:1px solid var(--line);border-radius:10px;background:var(--soft)}
.party-box>b{display:block;margin-bottom:var(--gap-1);font-size:13px;font-weight:800}
.party-box>p{margin:0;color:var(--muted);font-size:11px;line-height:1.85}
.party-codes{display:flex;flex-wrap:wrap;gap:var(--gap-2) var(--gap-5);margin-top:var(--gap-2);padding-top:var(--gap-2);border-top:1px dashed var(--line)}
.party-codes p{margin:0}
.party-codes span{display:block;color:var(--muted);font-size:9.5px;line-height:1.5}
.party-codes b{font-size:12px;font-weight:800;letter-spacing:.03em;white-space:nowrap}

/* ---- Packing slip: sender -------------------------------------------- */
.pack-sender{padding:var(--gap-2) var(--gap-4);margin-bottom:var(--gap-3);border:1px solid var(--line);border-radius:10px;background:var(--soft)}
.sender-body{display:flex;flex-wrap:wrap;align-items:baseline;gap:var(--gap-1) var(--gap-4)}
.sender-body b{font-size:12px;font-weight:800}
.sender-body p{margin:0;color:var(--muted);font-size:11px;line-height:1.8}
.sender-codes{display:flex;gap:var(--gap-4)}
.sender-codes span{color:var(--muted);font-size:10.5px;white-space:nowrap}
.sender-codes b{font-weight:800;letter-spacing:.03em}

/* ---- Packing slip: recipient + QR ------------------------------------ */
.pack-ship{display:grid;grid-template-columns:1fr 160px;gap:var(--gap-3);margin-bottom:var(--gap-3)}
.pack-address{padding:var(--gap-3) var(--gap-4);border:1.5px solid var(--ink);border-radius:10px}
.pack-name{display:block;margin-bottom:var(--gap-2);font-size:17px;font-weight:900;line-height:1.5}
.pack-line{margin:0 0 var(--gap-1);font-size:13px;font-weight:700;line-height:1.85}
.pack-city{margin:0;color:var(--muted);font-size:11.5px}
.pack-codes{display:flex;gap:var(--gap-6);margin-top:var(--gap-2);padding-top:var(--gap-2);border-top:1px dashed var(--line)}
.pack-codes p{margin:0}
.pack-codes span{display:block;color:var(--muted);font-size:9.5px;line-height:1.5}
.pack-codes b{font-size:14px;font-weight:900;letter-spacing:.05em;white-space:nowrap}
.pack-qr{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:var(--gap-1);padding:var(--gap-2);border:1px solid var(--line);border-radius:10px;text-align:center}
.pack-qr img{display:block;width:132px;height:132px}
.pack-qr small{font-size:8.5px;font-weight:800;letter-spacing:.02em;word-break:break-all;line-height:1.5}
.pack-qr span{color:var(--muted);font-size:8.5px;line-height:1.5}
.pack-note{padding:var(--gap-2) var(--gap-4);margin-bottom:var(--gap-3);border:1px dashed var(--rule);border-radius:10px}
.pack-note p{margin:0;font-size:11px;line-height:1.85}

/* ---- Item table ------------------------------------------------------ */
.doc-lines{margin-bottom:var(--gap-4)}
.doc-lines table{width:100%;border-collapse:collapse}
.doc-lines th{padding:var(--gap-2) var(--gap-2);border-bottom:2px solid var(--brand);color:var(--brand-ink);font-size:10px;font-weight:800;text-align:right;white-space:nowrap}
.doc-lines td{padding:11px var(--gap-2);border-bottom:1px solid var(--line);font-size:11.5px;vertical-align:middle}
.doc-lines tbody tr:nth-child(even){background:#fafdfc}
.col-index{width:32px;text-align:center;color:var(--muted)}
.col-volume,.col-qty{width:62px;text-align:center}
.col-unit,.col-total{width:118px;white-space:nowrap;text-align:left}
.col-check{width:56px;text-align:center}
/* An actual box to tick, so the column earns its header at the packing bench. */
.doc-packing .col-check::after{content:"";display:inline-block;width:15px;height:15px;border:1.5px solid var(--ink);border-radius:3px;vertical-align:middle}
.doc-packing thead .col-check::after{content:none}
.doc-lines .col-title b{font-weight:800;line-height:1.6}
.doc-lines .col-title small{display:block;margin-top:1px;color:var(--muted);font-size:9.5px;font-weight:600}
.doc-lines .col-qty{font-weight:800}
.doc-empty{padding:var(--gap-5);color:var(--muted);text-align:center}

/* ---- Invoice: notes + totals ----------------------------------------- */
.doc-foot{display:grid;grid-template-columns:1fr 1fr;gap:var(--gap-3);margin-bottom:var(--gap-4)}
.doc-notes,.doc-totals{padding:var(--gap-3) var(--gap-4);border:1px solid var(--line);border-radius:10px}
.doc-totals{background:var(--soft)}
.doc-notes p,.doc-totals p{display:flex;align-items:baseline;justify-content:space-between;gap:var(--gap-4);margin:0 0 var(--gap-2);font-size:11.5px}
.doc-notes p:last-child,.doc-totals p:last-child{margin-bottom:0}
.doc-notes span,.doc-totals span{color:var(--muted);white-space:nowrap}
.doc-notes b,.doc-totals b{font-weight:800;text-align:left}
.doc-totals .is-discount b{color:#b3261e}
.doc-totals .is-final{padding-top:var(--gap-2);margin-top:var(--gap-2);border-top:1.5px solid var(--brand)}
.doc-totals .is-final span{color:var(--ink);font-weight:800}
.doc-totals .is-final b{color:var(--brand);font-size:15px;font-weight:900}

/* ---- Signatures ------------------------------------------------------ */
.pack-sign{display:grid;grid-template-columns:repeat(3,1fr);gap:var(--gap-5);margin-top:auto;padding-top:var(--gap-5)}
.pack-sign div span{display:block;margin-bottom:var(--gap-5);color:var(--muted);font-size:10px}
.pack-sign i{display:block;border-bottom:1px dotted var(--ink)}

/* ---- Legal footer ---------------------------------------------------- */
.doc-legal{margin-top:auto;padding-top:var(--gap-3);border-top:1px solid var(--line);color:var(--muted);font-size:9.5px;line-height:1.9;text-align:center}
.doc-legal p{margin:0}
.legal-company{display:flex;flex-wrap:wrap;justify-content:center;gap:var(--gap-1) var(--gap-3);margin-bottom:var(--gap-2);padding-bottom:var(--gap-2);border-bottom:1px dashed var(--line);color:var(--ink);font-size:10.5px}
.legal-company b{font-weight:800}
.legal-company i{font-style:normal;font-weight:700;letter-spacing:.03em}
.doc-packing .pack-sign+.doc-legal{margin-top:var(--gap-5)}

/* ---- Print control --------------------------------------------------- */
.doc-print{position:fixed;top:16px;inset-inline-start:16px;padding:10px 18px;border:0;border-radius:10px;background:var(--brand);color:#fff;font:inherit;font-size:12px;font-weight:800;cursor:pointer;box-shadow:0 8px 22px rgba(10,128,98,.3);z-index:10}

@media print{
  body{padding:0;background:#fff}
  .doc{width:auto;min-height:auto;margin:0;padding:0;box-shadow:none}
  .doc-print{display:none}
  .doc-lines tbody tr{break-inside:avoid}
  .doc-head,.pack-ship,.pack-sender,.pack-note,.doc-parties,.doc-foot,.pack-sign,.doc-legal{break-inside:avoid}
  thead{display:table-header-group}
}

/* A phone opening the slip to check an address should not have to pinch-zoom. */
@media screen and (max-width:820px){
  body{padding:10px}
  .doc{width:100%;min-height:0;padding:16px 14px}
  .doc-meta{grid-template-columns:repeat(2,minmax(0,1fr))}
  .meta-cell:nth-child(3){border-inline-start:0}
  .meta-cell:nth-child(n+3){border-top:1px solid var(--line)}
  .doc-masthead{flex-direction:column;align-items:flex-start;gap:var(--gap-2)}
  .doc-title{text-align:right}
  .doc-parties,.doc-foot,.pack-ship{grid-template-columns:1fr}
  .pack-sign{grid-template-columns:1fr;gap:var(--gap-4)}
}`;
}

/**
 * Wrap a body in a standalone, self-contained, printable page.
 *
 * The print control is bound with addEventListener from a real <script>, not an
 * onclick attribute. helmet's default CSP -- which this app takes with
 * `useDefaults: true` -- sends `script-src-attr 'none'`, and that blocks every
 * inline event handler outright. A nonce cannot rescue an attribute handler:
 * nonces apply to script elements, so the old `onclick="window.print()"` was
 * refused by the browser and the button did nothing at all on both documents.
 * The server's res.send wrapper stamps a nonce onto this <script> tag, so it
 * runs under the same policy that rejects the attribute.
 */
function printableDocument({ title, body, autoPrint = true }) {
  return `<!doctype html>
<html lang="fa" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="robots" content="noindex,nofollow">
  <title>${escapeHtml(title)}</title>
  <style>${documentCss()}</style>
</head>
<body>
  ${currencySprite()}
  <button class="doc-print" type="button" data-doc-print>چاپ یا ذخیره PDF</button>
  ${body}
  <script>
    (function () {
      var button = document.querySelector('[data-doc-print]');
      if (button) button.addEventListener('click', function () { window.print(); });
      ${autoPrint ? 'window.addEventListener("load", function () { setTimeout(function () { window.print(); }, 350); });' : ''}
    })();
  </script>
</body>
</html>`;
}

function invoiceDocument(order, company = {}, options = {}) {
  return printableDocument({
    title: `فاکتور سفارش ${order?.orderNumber || ''} | چویل`,
    body: invoiceBodyHtml(order, company),
    ...options
  });
}

function packingSlipDocument(order, qrImage, company = {}, options = {}) {
  return printableDocument({
    title: `برگه ارسال سفارش ${order?.orderNumber || ''} | چویل`,
    body: packingSlipBodyHtml(order, qrImage, company),
    ...options
  });
}

module.exports = {
  invoiceBodyHtml,
  packingSlipBodyHtml,
  invoiceDocument,
  packingSlipDocument,
  documentCss,
  siteLogo
};
