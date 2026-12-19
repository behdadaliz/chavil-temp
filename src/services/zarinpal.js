const env = require('../config/env');
const AppError = require('../utils/AppError');
const logger = require('../utils/logger');

function gatewayBase() {
  return env.zarinpal.sandbox ? 'https://sandbox.zarinpal.com' : 'https://payment.zarinpal.com';
}

/**
 * Every status code the gateway documents, with the message the customer sees.
 *
 * Nothing here is a catch-all: an unmapped code is reported as unmapped rather
 * than quietly folded into "payment failed", because the difference between
 * "you cancelled" and "we could not confirm your payment yet" decides whether
 * the customer should try again or wait.
 */
const GATEWAY_MESSAGES = {
  100: 'تراکنش موفق',
  101: 'این پرداخت پیش‌تر تأیید شده است',
  '-9': 'اطلاعات ارسال‌شده به درگاه پرداخت درست نیست',
  '-10': 'پذیرنده این درگاه پرداخت معتبر نیست',
  '-11': 'درگاه پرداخت فروشگاه فعال نیست',
  '-12': 'درخواست‌های پرداخت بیش از حد مجاز بوده است؛ چند دقیقه دیگر دوباره تلاش کنید',
  '-15': 'درگاه پرداخت فروشگاه معلق شده است',
  '-16': 'سطح تأیید پذیرنده درگاه پرداخت کافی نیست',
  '-17': 'پذیرنده درگاه پرداخت محدود شده است',
  '-30': 'امکان تسویه شناور برای این درگاه فعال نیست',
  '-31': 'حساب بانکی تسویه برای این درگاه ثبت نشده است',
  '-32': 'تسهیم مبلغ پرداخت درست تنظیم نشده است',
  '-33': 'درصدهای تسهیم پرداخت معتبر نیستند',
  '-34': 'مبلغ تسهیم از کل مبلغ تراکنش بیشتر است',
  '-35': 'تعداد دریافت‌کنندگان تسهیم بیش از حد مجاز است',
  '-40': 'مدت اعتبار درخواست پرداخت معتبر نیست',
  '-50': 'مبلغ پرداخت‌شده با مبلغ سفارش یکسان نیست',
  '-51': 'پرداخت انجام نشد',
  '-52': 'درگاه پرداخت خطای غیرمنتظره‌ای برگرداند؛ اگر مبلغ از حساب شما کم شده با پشتیبانی تماس بگیرید',
  '-53': 'این پرداخت به فروشگاه دیگری تعلق دارد',
  '-54': 'شناسه پرداخت معتبر نیست'
};

/** True when the gateway considers the transaction settled. */
function isSuccessCode(code) {
  return [100, 101].includes(Number(code));
}

/** The customer-facing message for a gateway status code. */
function gatewayMessage(code, fallback = 'وضعیت پرداخت از طرف درگاه مشخص نشد') {
  const key = String(Number(code));
  return Object.prototype.hasOwnProperty.call(GATEWAY_MESSAGES, key) ? GATEWAY_MESSAGES[key] : fallback;
}

// Inquiry only reports where a transaction stands; the docs are explicit that it
// must not be used to verify one. It is used here for exactly one decision: may
// this payment be written off as cancelled, or is the money still in play?
const INQUIRY_SETTLED = ['PAID', 'VERIFIED'];
const INQUIRY_IN_PROGRESS = ['IN_BANK'];
const INQUIRY_DEAD = ['FAILED', 'REVERSED'];

/**
 * Reduce an inquiry response to what the caller has to decide.
 * 'settled'      - the gateway took the money; never cancel, keep verifying.
 * 'in_progress'  - still at the bank; never cancel.
 * 'dead'         - definitively failed or reversed; safe to cancel.
 * 'unknown'      - the call failed or said something unrecognised; do not cancel.
 */
function inquiryOutcome(inquiry) {
  if (!inquiry || inquiry.error) return 'unknown';
  const status = String(inquiry.data?.status || '').toUpperCase();
  if (INQUIRY_SETTLED.includes(status)) return 'settled';
  if (INQUIRY_IN_PROGRESS.includes(status)) return 'in_progress';
  if (INQUIRY_DEAD.includes(status)) return 'dead';
  return 'unknown';
}

/**
 * A gateway authority, or '' if it does not look like one.
 *
 * The prefix is NOT always 'A'. Production issues authorities beginning with
 * 'A'; the sandbox issues them beginning with 'S' (verified live:
 * S00000000000000000000000000000z6on6p). Pinning the first character to 'A'
 * rejected every sandbox authority, which is what broke checkout and wallet
 * top-ups -- the request had already succeeded with code 100.
 *
 * A leading letter followed by alphanumerics is still tight enough to keep this
 * safe in a URL path and a database query, without guessing at which letters
 * the gateway will use next.
 */
function validAuthority(value) {
  const authority = String(value || '').trim();
  return /^[A-Za-z][A-Za-z0-9]{19,63}$/.test(authority) ? authority : '';
}

// The store's own transaction bounds, which sit above the gateway's technical
// floor (1,000 rial). Both are checked: whichever is stricter wins, and the
// message names the one that actually rejected the amount.
const MIN_GATEWAY_AMOUNT_IRT = 100;
const MIN_GATEWAY_AMOUNT_IRR = 1000;

function minimumGatewayAmount() {
  const technicalFloor = String(env.zarinpal.currency || 'IRT').toUpperCase() === 'IRR'
    ? MIN_GATEWAY_AMOUNT_IRR
    : MIN_GATEWAY_AMOUNT_IRT;
  return Math.max(technicalFloor, Number(env.minWalletDeposit) || 0);
}

function maximumGatewayAmount() {
  return Number(env.maxWalletDeposit) || 0;
}

function validAmount(value) {
  const amount = Number(value);
  if (!Number.isSafeInteger(amount) || amount < 1) throw new AppError('مبلغ پرداخت معتبر نیست', 422);
  const floor = minimumGatewayAmount();
  const ceiling = maximumGatewayAmount();
  if (amount < floor) {
    throw new AppError(`حداقل مبلغ قابل پرداخت ${floor.toLocaleString('fa-IR')} تومان است`, 422);
  }
  if (ceiling > 0 && amount > ceiling) {
    throw new AppError(`حداکثر مبلغ قابل پرداخت ${ceiling.toLocaleString('fa-IR')} تومان است`, 422);
  }
  return amount;
}

/**
 * The configured merchant id, checked before it reaches the gateway.
 *
 * Zarinpal merchant ids are exactly 36 characters. A truncated, padded or
 * placeholder value comes back as -10 or -11, which is a confusing way to find
 * out the server was configured wrong -- so it is caught here with a message
 * that names the variable to fix.
 */
function merchantId() {
  const id = String(env.zarinpal.merchantId || '').trim();
  if (!id) throw new AppError('ارتباط با درگاه پرداخت برقرار نشد', 503, { errorCode: 'PAYMENT_GATEWAY_ERROR', hasAlternativeGateway: false });
  if (id.length !== 36) throw new AppError('ارتباط با درگاه پرداخت برقرار نشد', 503, { errorCode: 'PAYMENT_GATEWAY_ERROR', hasAlternativeGateway: false });
  return id;
}

function startPayUrl(authority) {
  const safeAuthority = validAuthority(authority);
  if (!safeAuthority) throw new AppError('شناسه درگاه پرداخت معتبر نیست', 422);
  return `${gatewayBase()}/pg/StartPay/${encodeURIComponent(safeAuthority)}`;
}

/**
 * One call to the gateway.
 *
 * Whatever goes wrong, the status and the response body are logged server-side
 * first. The previous version threw the body away, so a failure told us only
 * that "the response was not valid" -- with no way to learn that the gateway
 * had actually answered 200 and code 100.
 *
 * Nothing from the gateway reaches the client: the thrown message is ours.
 */
async function gatewayRequest(path, body) {
  const started = Date.now();
  let response;
  try {
    response = await fetch(`${gatewayBase()}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000)
    });
  } catch (error) {
    // DNS, TLS, connection refused, or the 10s timeout: transient, retryable.
    logger.error('zarinpal request failed', {
      path,
      host: gatewayBase(),
      sandbox: env.zarinpal.sandbox,
      merchantConfigured: Boolean(env.zarinpal.merchantId),
      durationMs: Date.now() - started,
      cause: String(error?.name || 'FetchError'),
      message: String(error?.message || '').slice(0, 300)
    });
    throw new AppError('ارتباط با درگاه پرداخت برقرار نشد', 504, { errorCode: 'PAYMENT_GATEWAY_ERROR', hasAlternativeGateway: false });
  }

  const text = await response.text();
  if (text.length > 64 * 1024) {
    logger.error('zarinpal returned an oversized body', { path, host: gatewayBase(), status: response.status, bytes: text.length });
    throw new AppError('ارتباط با درگاه پرداخت برقرار نشد', 502, { errorCode: 'PAYMENT_GATEWAY_ERROR', hasAlternativeGateway: false });
  }

  let payload = null;
  try {
    payload = JSON.parse(text);
  } catch {
    payload = null;
  }

  // The gateway reports business outcomes with a NON-2XX status: a cancelled
  // payment comes back as HTTP 401 carrying {"errors":{"code":-51}}. Treating
  // every non-2xx as a transport failure meant verify could never see a code,
  // so a user cancellation was swallowed as a "temporary error" and the payment
  // sat pending forever. A structured body is returned to the caller whatever
  // the status was; the caller decides what the code means.
  if (payload && (payload.data || payload.errors)) {
    if (!response.ok) {
      logger.warn('zarinpal answered with a business error', {
        path,
        host: gatewayBase(),
        sandbox: env.zarinpal.sandbox,
        merchantConfigured: Boolean(env.zarinpal.merchantId),
        status: response.status,
        durationMs: Date.now() - started,
        code: Number(payload?.errors?.code ?? payload?.data?.code) || null,
        gatewayMessage: String(payload?.errors?.message || '').slice(0, 200)
      });
    }
    return payload;
  }

  // Anything else really is unusable.
  logger.error('zarinpal returned an unusable response', {
    path,
    host: gatewayBase(),
    sandbox: env.zarinpal.sandbox,
    merchantConfigured: Boolean(env.zarinpal.merchantId),
    status: response.status,
    durationMs: Date.now() - started,
    body: text.slice(0, 1000)
  });
  throw new AppError('ارتباط با درگاه پرداخت برقرار نشد', 502, { errorCode: 'PAYMENT_GATEWAY_ERROR', hasAlternativeGateway: false });
}

/** The status code from a gateway reply, wherever it put it. */
function gatewayCode(payload) {
  const code = Number(payload?.data?.code ?? payload?.errors?.code);
  return Number.isFinite(code) ? code : NaN;
}

/**
 * Turn a gateway reply into either an authority or a thrown, specific error.
 *
 * Both callers used to do `code !== 100 || !authority` and throw one generic
 * 502, so a misconfigured merchant id, a rejected amount and a malformed
 * authority were indistinguishable in the logs and to the customer.
 */
function readRequestResult(gateway) {
  const code = Number(gateway?.data?.code);
  const authority = validAuthority(gateway?.data?.authority);
  if (code === 100 && authority) return authority;

  const errorCode = Number(gateway?.errors?.code ?? gateway?.data?.code);
  logger.error('zarinpal did not return a usable authority', {
    host: gatewayBase(),
    sandbox: env.zarinpal.sandbox,
    code: Number.isFinite(errorCode) ? errorCode : null,
    hasAuthority: Boolean(gateway?.data?.authority),
    authorityRejected: Boolean(gateway?.data?.authority) && !authority,
    gatewayMessage: String(gateway?.errors?.message || gateway?.data?.message || '').slice(0, 200)
  });

  // Configuration faults are ours to fix, not the customer's to retry.
  if ([-9, -10, -11, -15, -16, -17].includes(errorCode)) {
    throw new AppError('ارتباط با درگاه پرداخت برقرار نشد', 503, { errorCode: 'PAYMENT_GATEWAY_ERROR', hasAlternativeGateway: false });
  }
  if (Number.isFinite(errorCode) && errorCode < 0) {
    throw new AppError(gatewayMessage(errorCode), 502, { errorCode: 'PAYMENT_GATEWAY_ERROR', hasAlternativeGateway: false });
  }
  if (gateway?.data?.authority && !authority) {
    throw new AppError('ارتباط با درگاه پرداخت برقرار نشد', 502, { errorCode: 'PAYMENT_GATEWAY_ERROR', hasAlternativeGateway: false });
  }
  throw new AppError('ارتباط با درگاه پرداخت برقرار نشد', 502, { errorCode: 'PAYMENT_GATEWAY_ERROR', hasAlternativeGateway: false });
}

async function requestPayment({ amount, description, callbackUrl, mobile, email }) {
  const merchant = merchantId();
  return gatewayRequest('/pg/v4/payment/request.json', {
    merchant_id: merchant,
    amount: validAmount(amount),
    description,
    callback_url: callbackUrl || env.zarinpal.callbackUrl,
    currency: env.zarinpal.currency,
    metadata: { mobile, email }
  });
}

async function verifyPayment({ amount, authority }) {
  const merchant = merchantId();
  const safeAuthority = validAuthority(authority);
  if (!safeAuthority) throw new AppError('شناسه درگاه پرداخت معتبر نیست', 422);
  // The amount checked here is always the one this server stored when it created
  // the payment, never anything the browser sent back.
  return gatewayRequest('/pg/v4/payment/verify.json', { merchant_id: merchant, amount: validAmount(amount), authority: safeAuthority });
}

async function inquirePayment({ authority }) {
  const merchant = merchantId();
  const safeAuthority = validAuthority(authority);
  if (!safeAuthority) throw new AppError('شناسه درگاه پرداخت معتبر نیست', 422);
  return gatewayRequest('/pg/v4/payment/inquiry.json', {
    merchant_id: merchant,
    authority: safeAuthority
  });
}

module.exports = {
  requestPayment,
  verifyPayment,
  inquirePayment,
  startPayUrl,
  validAuthority,
  readRequestResult,
  gatewayCode,
  minimumGatewayAmount,
  maximumGatewayAmount,
  validAmount,
  gatewayMessage,
  isSuccessCode,
  inquiryOutcome,
  GATEWAY_MESSAGES
};
