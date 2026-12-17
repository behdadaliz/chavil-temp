const crypto = require('crypto');
const { orderRiskConfig } = require('../config/orderRisk');

function hash(value = '') {
  return crypto.createHash('sha256').update(String(value || '')).digest('hex').slice(0, 40);
}

/**
 * A graduated weight.
 *
 * Step thresholds ("3 or more failed payments scores 18") are easy to sit just
 * underneath, and they treat 3 and 30 identically. This ramps linearly from
 * `from` to `to` and holds at `max`, so a signal getting worse costs more and
 * there is no cliff to hide below.
 */
function ramp(value, { from, to, max }) {
  const observed = Number(value || 0);
  if (!Number.isFinite(observed) || observed <= from) return 0;
  if (observed >= to) return max;
  return Math.round((max * (observed - from)) / (to - from));
}

/** A ramp for counts: the first `free` are ignored, each one after costs. */
function perUnit(count, { free = 0, perAccount, perAttempt, perOrder, perReturn, max }) {
  const step = perAccount ?? perAttempt ?? perOrder ?? perReturn ?? 0;
  const chargeable = Math.max(0, Number(count || 0) - free);
  return Math.min(max, Math.round(chargeable * step));
}

/** A ramp that gets *cheaper* as the input grows (used for account age). */
function inverseRamp(value, { from, to, max }) {
  const observed = Number(value || 0);
  if (observed >= to) return 0;
  if (observed <= from) return max;
  return Math.round((max * (to - observed)) / (to - from));
}

function normalizeName(value = '') {
  return String(value || '')
    .normalize('NFKC')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[‌‏]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLocaleLowerCase('fa-IR');
}

function riskLevel(score, levels = orderRiskConfig.levels) {
  if (score >= levels.critical) return 'critical';
  if (score >= levels.high) return 'high';
  if (score >= levels.medium) return 'medium';
  return 'low';
}

/**
 * Assess one order.
 *
 * Returns a score, a level, and a list of reasons. Each reason carries the
 * observed value that produced it, because a bare number tells an admin nothing
 * they can act on -- "۴ سفارش در ۱۰ دقیقه" is reviewable, "score 62" is not.
 *
 * Nothing here is ever sent to the browser; the caller stores it on the order
 * and only the admin panel reads it back.
 */
async function assessOrderRisk({
  Order, Payment, ReturnRequest, Address,
  user, amount, itemQuantity, items, discountTotal, address, req,
  config = orderRiskConfig
} = {}) {
  const weights = config.weights;
  const now = Date.now();
  const dayAgo = new Date(now - 24 * 60 * 60 * 1000);
  const velocityWindow = new Date(now - (weights.orderVelocity.window || 10 * 60 * 1000));
  const reasons = [];
  const userId = user?._id;
  const ipHash = hash(req?.ip);
  const userAgentHash = hash(req?.get?.('user-agent'));
  const accountAgeHours = user?.createdAt ? (now - new Date(user.createdAt).getTime()) / 3600000 : 0;
  const finalAmount = Number(amount || 0);

  const add = (code, label, weight, detail) => {
    const value = Math.round(Number(weight) || 0);
    if (value > 0) reasons.push({ code, label, weight: value, detail: detail === undefined ? '' : String(detail) });
  };

  const countOrDefault = (promise, fallback) => promise.catch(() => fallback);

  const [history, failedPayments, recentOrders, sharedNetwork, sharedDevice, returnCount, priorRejections, knownAddresses] =
    await Promise.all([
      countOrDefault(Order.aggregate([
        { $match: { user: userId, paymentStatus: 'success', deletedAt: { $exists: false } } },
        { $group: { _id: null, average: { $avg: '$finalAmount' }, count: { $sum: 1 } } }
      ]), []),
      countOrDefault(Payment.countDocuments({ user: userId, status: { $in: ['failed', 'cancelled'] }, createdAt: { $gte: dayAgo } }), 0),
      countOrDefault(Order.countDocuments({ user: userId, createdAt: { $gte: velocityWindow }, deletedAt: { $exists: false } }), 0),
      countOrDefault(Order.distinct('user', {
        'securityContext.ipHash': ipHash, user: { $ne: userId }, createdAt: { $gte: dayAgo }
      }), []),
      countOrDefault(Order.distinct('user', {
        'securityContext.userAgentHash': userAgentHash, user: { $ne: userId }, createdAt: { $gte: dayAgo }
      }), []),
      ReturnRequest
        ? countOrDefault(ReturnRequest.countDocuments({ user: userId }), 0)
        : Promise.resolve(0),
      countOrDefault(Order.countDocuments({ user: userId, 'risk.reviewStatus': 'rejected', deletedAt: { $exists: false } }), 0),
      Address
        ? countOrDefault(Address.find({ user: userId }).select('city line postalCode').lean(), [])
        : Promise.resolve([])
    ]);

  /* -- identity --------------------------------------------------------- */
  if (!user?.mobileVerifiedAt) {
    add('mobile_unverified', 'شماره موبایل حساب تأیید نشده است', weights.mobileUnverified);
  }
  add('new_account', 'حساب کاربری تازه ساخته شده است',
    inverseRamp(accountAgeHours, weights.accountAgeHours),
    accountAgeHours < 24
      ? `${Math.max(1, Math.round(accountAgeHours))} ساعت`
      : `${Math.round(accountAgeHours / 24)} روز`);

  if (address?.mobile && user?.mobile && String(address.mobile) !== String(user.mobile)) {
    add('recipient_mobile_changed', 'شماره گیرنده با شماره تأییدشده حساب متفاوت است', weights.recipientMobileMismatch);
  }
  if (address?.receiverName && user?.fullName && normalizeName(address.receiverName) !== normalizeName(user.fullName)) {
    add('recipient_name_changed', 'نام گیرنده با نام صاحب حساب متفاوت است', weights.recipientNameMismatch);
  }

  /* -- velocity --------------------------------------------------------- */
  add('rapid_orders', 'چند سفارش در فاصله زمانی کوتاه ثبت شده است',
    perUnit(recentOrders, weights.orderVelocity),
    `${recentOrders} سفارش در ${Math.round((weights.orderVelocity.window || 600000) / 60000)} دقیقه`);

  add('shared_network_accounts', 'از این شبکه برای چند حساب متفاوت سفارش ثبت شده است',
    perUnit(sharedNetwork.length, weights.networkAccounts),
    `${sharedNetwork.length} حساب دیگر`);

  add('shared_device_accounts', 'از این دستگاه برای چند حساب متفاوت سفارش ثبت شده است',
    perUnit(sharedDevice.length, weights.deviceAccounts),
    `${sharedDevice.length} حساب دیگر`);

  add('failed_payment_burst', 'پرداخت‌های ناموفق پیاپی برای این حساب ثبت شده است',
    perUnit(failedPayments, weights.failedPayments),
    `${failedPayments} تلاش ناموفق در ۲۴ ساعت`);

  /* -- value ------------------------------------------------------------ */
  const previous = history[0] || {};
  const previousCount = Number(previous.count || 0);
  const average = Number(previous.average || 0);

  if (previousCount >= weights.amountSpike.minHistory && average > 0
    && finalAmount >= average * weights.amountSpike.ratio
    && finalAmount - average >= weights.amountSpike.minDelta) {
    add('amount_spike', 'مبلغ سفارش نسبت به خریدهای قبلی این حساب جهش زیادی دارد',
      weights.amountSpike.max,
      `${Math.round(finalAmount / average)} برابر میانگین خرید`);
  } else if (!previousCount) {
    add('large_first_order', 'اولین سفارش این حساب مبلغ بالایی دارد',
      ramp(finalAmount, weights.firstOrderValue),
      `${finalAmount.toLocaleString('fa-IR')} تومان`);
  }

  if (accountAgeHours > 0) {
    add('value_per_account_age', 'نسبت مبلغ خرید به عمر حساب غیرعادی است',
      ramp(finalAmount / Math.max(1, accountAgeHours), weights.valuePerAccountHour),
      `${Math.round(finalAmount / Math.max(1, accountAgeHours)).toLocaleString('fa-IR')} تومان به ازای هر ساعت عمر حساب`);
  }

  /* -- basket ----------------------------------------------------------- */
  const totalUnits = Number(itemQuantity || 0);
  add('bulk_quantity', 'تعداد کل اقلام سفارش زیاد است',
    ramp(totalUnits, weights.bulkQuantity), `${totalUnits} عدد`);

  const largestLine = (items || []).reduce((most, item) => Math.max(most, Number(item?.quantity || 0)), 0);
  add('single_line_quantity', 'تعداد یک قلم خاص در این سفارش زیاد است',
    ramp(largestLine, weights.singleLineQuantity), `${largestLine} عدد از یک محصول`);

  const discount = Number(discountTotal || 0);
  const gross = finalAmount + discount;
  if (gross > 0) {
    const share = discount / gross;
    add('high_discount_ratio', 'سهم تخفیف از مبلغ سفارش غیرعادی است',
      ramp(share, weights.discountRatio), `${Math.round(share * 100)}٪ تخفیف`);
  }

  /* -- history ---------------------------------------------------------- */
  add('return_history', 'این حساب سابقه مرجوعی دارد',
    perUnit(returnCount, weights.returnHistory), `${returnCount} مرجوعی`);

  if (priorRejections > 0) {
    add('prior_rejection', 'سفارش قبلی این حساب در بررسی رد شده است',
      weights.priorRejection, `${priorRejections} سفارش ردشده`);
  }

  /* -- address ---------------------------------------------------------- */
  const postalCode = String(address?.postalCode || '').replace(/[^\d]/g, '');
  if (postalCode && postalCode.length !== 10) {
    add('postal_code_invalid', 'کد پستی گیرنده ده رقمی نیست', weights.postalCodeInvalid, postalCode.length + ' رقم');
  }
  const line = String(address?.line || '').trim();
  if (line && line.length < 15) {
    add('address_too_short', 'نشانی گیرنده برای ارسال بیش از حد کوتاه است', weights.addressTooShort, `${line.length} کاراکتر`);
  }
  if (knownAddresses.length && line) {
    const seen = knownAddresses.some((entry) => normalizeName(entry.line || '').slice(0, 20) === normalizeName(line).slice(0, 20)
      || (entry.postalCode && postalCode && String(entry.postalCode).replace(/[^\d]/g, '') === postalCode));
    if (!seen) {
      add('unfamiliar_address', 'نشانی این سفارش با نشانی‌های قبلی این حساب همخوانی ندارد', weights.unfamiliarAddress);
    }
  }

  /* -- total ------------------------------------------------------------ */
  reasons.sort((a, b) => b.weight - a.weight);
  const score = Math.min(100, reasons.reduce((sum, reason) => sum + reason.weight, 0));
  const level = riskLevel(score, config.levels);
  const needsReview = score >= config.reviewThreshold;

  return {
    risk: {
      score,
      level,
      reasons,
      // A one-line explanation, so the orders list is useful without opening
      // each order. Only the signals that actually drove the score.
      summary: reasons.slice(0, 3).map((reason) => (reason.detail ? `${reason.label} (${reason.detail})` : reason.label)).join('؛ ')
        || 'نشانه پرخطری یافت نشد',
      reviewStatus: needsReview ? 'pending' : 'clear',
      // Held for a human, never rejected automatically.
      fulfillmentHold: needsReview,
      evaluatedAt: new Date()
    },
    securityContext: { ipHash, userAgentHash }
  };
}

module.exports = { assessOrderRisk, riskLevel, ramp, perUnit, inverseRamp };
