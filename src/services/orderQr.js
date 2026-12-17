const crypto = require('crypto');
const QRCode = require('qrcode');
const env = require('../config/env');
const { fontFaceCss } = require('./fonts');

/**
 * The scan-to-advance label, and the standalone page behind it.
 *
 * A QR code is printed on the package. Scanning it opens one page. What that
 * page does depends entirely on who is holding the phone, and that decision is
 * made on the server every time -- there is nothing in the URL, and nothing the
 * page is handed, that a scanner could change to become an admin.
 */

/**
 * The stages the label can walk, in order.
 *
 * Deliberately only the fulfilment stages. 'pending' is not here: an unpaid
 * order must never become paid because someone scanned a sticker, since that is
 * a money state and money states are settled by the gateway. The sequence ends
 * at 'shipped' -- تحویل به پست -- which is where the package leaves the shop and
 * the label stops being useful.
 */
const QR_STAGE_SEQUENCE = Object.freeze(['paid', 'processing', 'shipped']);

/** Reaching this stage burns the label permanently. */
const QR_TERMINAL_STAGE = 'shipped';

/** How long after an advance the label refuses to move again. */
const QR_ADVANCE_COOLDOWN_MS = 20 * 1000;

const STAGE_TITLES = Object.freeze({
  pending: 'در انتظار پرداخت',
  paid: 'پرداخت شده',
  processing: 'در حال آماده‌سازی',
  shipped: 'تحویل به پست',
  delivered: 'تحویل داده شده',
  canceled: 'لغو شده',
  refunded: 'مرجوع شده'
});

const STAGE_NOTES = Object.freeze({
  paid: 'پرداخت سفارش تأیید شد.',
  processing: 'سفارش در انبار در حال بسته‌بندی است.',
  shipped: 'بسته تحویل پست شد و در مسیر ارسال است.'
});

/** The next stage after `status`, or '' when the label cannot move from here. */
function nextQrStage(status) {
  const index = QR_STAGE_SEQUENCE.indexOf(String(status || ''));
  if (index < 0 || index >= QR_STAGE_SEQUENCE.length - 1) return '';
  return QR_STAGE_SEQUENCE[index + 1];
}

/**
 * The shape of a tracking code.
 *
 * One definition, imported everywhere rather than re-spelled, so generation and
 * validation cannot drift apart -- which is exactly what had happened: codes
 * were minted as 20 hex characters while this file was the only place that knew
 * it, and nothing else in the codebase agreed on a shape at all.
 *
 * Current codes are twelve characters drawn uniformly from A-Z0-9: 36^12, about
 * 4.7x10^18, far too large to walk.
 */
const TRACKING_CODE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const TRACKING_CODE_LENGTH = 12;
const TRACKING_CODE_PATTERN = /^TRK-[A-Z0-9]{12}$/;

/**
 * The older shape, still valid to look up.
 *
 * Codes minted before this change are 20 hex characters, and they are printed
 * on parcels, texted to customers and stored on real orders. Narrowing the
 * lookup guard to the new shape alone would turn every one of those QR stickers
 * into a 404. Nothing is generated in this shape any more; it is only accepted.
 */
const LEGACY_TRACKING_CODE_PATTERN = /^TRK-[0-9A-F]{20}$/;

/**
 * Is this the shape of a tracking code we ever issued?
 *
 * Used to guard lookups before a value reaches the database, so it accepts both
 * shapes. It is not the rule for minting a new code -- that is
 * isCurrentTrackingCodeShape, which accepts only the current format.
 */
function isTrackingCodeShape(value) {
  const code = String(value || '').trim().toUpperCase();
  return TRACKING_CODE_PATTERN.test(code) || LEGACY_TRACKING_CODE_PATTERN.test(code);
}

/** Strictly the current format: what every newly generated code must match. */
function isCurrentTrackingCodeShape(value) {
  return TRACKING_CODE_PATTERN.test(String(value || '').trim().toUpperCase());
}

/**
 * A new tracking code.
 *
 * Every position is drawn independently from the full 36-character alphabet
 * with crypto.randomInt, which rejection-samples internally -- taking a random
 * byte modulo 36 would quietly favour the first four letters, and mapping hex or
 * base64 output cannot produce this alphabet at all.
 */
function randomTrackingCode() {
  let code = '';
  for (let position = 0; position < TRACKING_CODE_LENGTH; position += 1) {
    code += TRACKING_CODE_ALPHABET[crypto.randomInt(TRACKING_CODE_ALPHABET.length)];
  }
  return `TRK-${code}`;
}

/** The exact URL the printed QR encodes. */
function qrTargetUrl(trackingCode) {
  return `${env.qrTrackingBaseUrl}/api/status/${encodeURIComponent(String(trackingCode || ''))}/qr_access`;
}

/** A PNG data URI, so it embeds in a printable page with nothing to fetch. */
async function qrDataUrl(trackingCode) {
  return QRCode.toDataURL(qrTargetUrl(trackingCode), {
    errorCorrectionLevel: 'M',
    margin: 1,
    width: 320,
    color: { dark: '#12241d', light: '#ffffff' }
  });
}

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[char]));
}

function faNumber(value) {
  return Number(value || 0).toLocaleString('fa-IR');
}

function faDate(value) {
  if (!value) return '—';
  try {
    return new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
    }).format(new Date(value));
  } catch {
    return '—';
  }
}

/**
 * The page a scan lands on.
 *
 * `canAdvance` is decided by the caller from a server-validated admin session.
 * When it is false the advance script is not written into the document at all:
 * a courier's phone has no timer to fire and no request to make, rather than
 * making one the server would refuse.
 */
function renderQrStatusPage({ order, canAdvance = false, visitToken = '', csrfToken = '', advanceUrl = '' }) {
  const status = String(order.status || 'pending');
  const reached = QR_STAGE_SEQUENCE.indexOf(status);
  const timeline = QR_STAGE_SEQUENCE.map((stage, index) => {
    const state = index < reached ? 'done' : index === reached ? 'current' : 'todo';
    return `<li class="stage is-${state}"><span class="dot" aria-hidden="true"></span><div><b>${escapeHtml(STAGE_TITLES[stage] || stage)}</b>${STAGE_NOTES[stage] ? `<small>${escapeHtml(STAGE_NOTES[stage])}</small>` : ''}</div></li>`;
  }).join('');

  const items = (order.items || []).map((item) => `<tr>
      <td>${escapeHtml(item.title || 'کالا')}${item.volume ? `<small>${escapeHtml(item.volume)}</small>` : ''}</td>
      <td class="qty">${faNumber(item.quantity)}</td>
    </tr>`).join('');

  // Only written for a viewer the server has already proven is an admin.
  const advanceScript = canAdvance
    ? `<script>
  (() => {
    const token = ${JSON.stringify(visitToken)};
    const csrf = ${JSON.stringify(csrfToken)};
    const url = ${JSON.stringify(advanceUrl)};
    const banner = document.getElementById('advanceBanner');
    const countdown = document.getElementById('advanceCount');
    let left = 3;
    const tick = () => {
      left -= 1;
      if (countdown) countdown.textContent = String(left).replace(/[0-9]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[d]);
      if (left > 0) return;
      clearInterval(timer);
      fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-csrf-token': csrf },
        credentials: 'same-origin',
        body: JSON.stringify({ visitToken: token })
      })
        .then((response) => response.json().catch(() => ({})))
        .then((result) => {
          if (banner) banner.textContent = result.message || 'وضعیت سفارش به‌روزرسانی شد';
          if (result.advanced) setTimeout(() => location.reload(), 1200);
        })
        .catch(() => { if (banner) banner.textContent = 'به‌روزرسانی وضعیت انجام نشد'; });
    };
    const timer = setInterval(tick, 1000);
  })();
</script>`
    : '';

  return `<!doctype html>
<html lang="fa" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
  <meta name="theme-color" content="#0a8062">
  <meta name="robots" content="noindex,nofollow">
  <title>وضعیت سفارش ${escapeHtml(order.orderNumber || '')} | چویل</title>
  <style>
    ${fontFaceCss()}
    *{box-sizing:border-box}
    :root{--ink:#1d3129;--muted:#64736c;--line:#e8f1ed;--soft:#f4fcf9;--brand:#0a8062;--page:#f8fcfa}
    body{margin:0;min-height:100vh;padding:20px;background:var(--page);color:var(--ink);font-family:Vazirmatn,Tahoma,Arial,sans-serif;-webkit-font-smoothing:antialiased}
    main{width:min(640px,100%);margin:0 auto}
    .card{padding:22px;margin-bottom:14px;border:1px solid var(--line);border-radius:20px;background:#fff;box-shadow:0 14px 40px rgba(11,55,43,.06)}
    .brand{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:18px}
    .brand b{color:var(--brand);font-size:1.2rem;font-weight:900}
    .brand small{color:var(--muted);font-size:.76rem}
    h1{margin:0 0 4px;font-size:1.2rem;font-weight:800}
    .meta{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-top:14px}
    .meta div{padding:10px 12px;border-radius:13px;background:var(--soft)}
    .meta span{display:block;color:var(--muted);font-size:.72rem}
    .meta b{font-size:.86rem;font-weight:800}
    .now{display:inline-flex;padding:7px 14px;border-radius:999px;background:var(--brand);color:#fff;font-size:.82rem;font-weight:800}
    ol{list-style:none;margin:16px 0 0;padding:0}
    .stage{display:flex;gap:12px;padding-bottom:16px;position:relative}
    .stage:not(:last-child)::before{content:"";position:absolute;top:16px;bottom:0;right:7px;width:2px;background:var(--line)}
    .stage.is-done::before{background:var(--brand)}
    .dot{position:relative;z-index:1;flex:0 0 16px;width:16px;height:16px;margin-top:4px;border-radius:50%;border:3px solid var(--line);background:#fff}
    .stage.is-done .dot{border-color:var(--brand);background:var(--brand)}
    .stage.is-current .dot{border-color:var(--brand);background:#fff;box-shadow:0 0 0 4px rgba(10,128,98,.15)}
    .stage b{font-size:.92rem;font-weight:800}
    .stage.is-todo b{color:var(--muted);font-weight:700}
    .stage small{display:block;margin-top:2px;color:var(--muted);font-size:.78rem}
    table{width:100%;border-collapse:collapse;margin-top:8px}
    th,td{padding:9px 6px;border-bottom:1px solid var(--line);text-align:right;font-size:.85rem}
    th{color:var(--muted);font-size:.74rem;font-weight:700}
    td small{display:block;color:var(--muted);font-size:.75rem}
    .qty{width:70px;text-align:center;font-weight:800}
    .banner{padding:12px 14px;margin-bottom:14px;border:1px solid #cfe9dd;border-radius:14px;background:#eefaf5;color:#0a6b52;font-size:.85rem;font-weight:700;text-align:center}
    footer{padding:6px 4px 0;color:var(--muted);font-size:.74rem;text-align:center;line-height:2}
    @media(max-width:480px){body{padding:12px}.card{padding:17px;border-radius:16px}}
  </style>
</head>
<body>
  <main>
    <div class="card">
      <div class="brand"><b>چویل</b><small>پیگیری سفارش</small></div>
      ${canAdvance ? '<p class="banner" id="advanceBanner">حالت مدیر: وضعیت سفارش تا <span id="advanceCount">۳</span> ثانیه دیگر یک مرحله جلو می‌رود.</p>' : ''}
      <h1>سفارش ${escapeHtml(order.orderNumber || '')}</h1>
      <p class="now">${escapeHtml(STAGE_TITLES[status] || status)}</p>
      <div class="meta">
        <div><span>کد رهگیری</span><b dir="ltr">${escapeHtml(order.trackingCode || '—')}</b></div>
        <div><span>تاریخ ثبت</span><b>${escapeHtml(faDate(order.createdAt))}</b></div>
        <div><span>تعداد اقلام</span><b>${faNumber((order.items || []).reduce((sum, item) => sum + Number(item.quantity || 0), 0))}</b></div>
      </div>
    </div>

    <div class="card">
      <h1>مراحل سفارش</h1>
      <ol>${timeline}</ol>
    </div>

    <div class="card">
      <h1>اقلام سفارش</h1>
      <table><thead><tr><th>کالا</th><th class="qty">تعداد</th></tr></thead><tbody>${items || '<tr><td colspan="2">قلمی ثبت نشده است.</td></tr>'}</tbody></table>
    </div>

    <footer>این صفحه فقط وضعیت ارسال سفارش را نشان می‌دهد.<br>فروشگاه چویل · chavilperfume.com</footer>
  </main>
  ${advanceScript}
</body>
</html>`;
}

module.exports = {
  QR_STAGE_SEQUENCE,
  QR_TERMINAL_STAGE,
  QR_ADVANCE_COOLDOWN_MS,
  STAGE_TITLES,
  nextQrStage,
  isTrackingCodeShape,
  isCurrentTrackingCodeShape,
  randomTrackingCode,
  TRACKING_CODE_PATTERN,
  TRACKING_CODE_ALPHABET,
  TRACKING_CODE_LENGTH,
  qrTargetUrl,
  qrDataUrl,
  renderQrStatusPage
};
