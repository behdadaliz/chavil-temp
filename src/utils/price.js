const AppError = require('./AppError');
const { Product, DiscountCode, ShippingMethod } = require('../models');

/** Is this percentage campaign running right now? */
function windowIsOpen(source = {}, now = new Date()) {
  const startsAt = source.startsAt ? new Date(source.startsAt) : null;
  const endsAt = source.endsAt ? new Date(source.endsAt) : null;
  return Boolean(source.active)
    && (!startsAt || startsAt <= now)
    && (!endsAt || endsAt >= now);
}

/**
 * The percentage campaigns running on a product right now.
 *
 * Two of them, deliberately separate:
 *   offer           - the general «آفر», set per product in the admin editor
 *   specialDiscount - «تخفیف ویژه», the timed batch, and the ONLY one that
 *                     feeds the homepage's «پیشنهاد ویژه» section
 * Both discount the price the same way; only their reach differs.
 */
function activePercentages(product = {}, now = new Date()) {
  const percentages = [];
  const offer = product.offer || {};
  if (windowIsOpen(offer, now) && Number(offer.percent) > 0) percentages.push(Number(offer.percent));
  const special = product.specialDiscount || {};
  if (specialDiscountIsLive(special, now)) percentages.push(Number(special.percent));
  return percentages;
}

/** «تخفیف ویژه» is live: active, a real percentage, and not yet expired. */
function specialDiscountIsLive(special = {}, now = new Date()) {
  if (!special.active || !(Number(special.percent) > 0) || !special.expiresAt) return false;
  return new Date(special.expiresAt) > now;
}

/** The live «تخفیف ویژه» on a product, or null. */
function currentSpecialDiscount(product = {}, now = new Date()) {
  const special = product.specialDiscount || {};
  return specialDiscountIsLive(special, now) ? special : null;
}

function applyPercent(base, percent) {
  return Math.max(0, Math.floor(Number(base || 0) * (100 - Number(percent)) / 100));
}

function activeTimedPrice(product) {
  const discount = product.scheduledDiscount || {};
  const now = new Date();
  if (discount.active && discount.price > 0 && (!discount.startsAt || discount.startsAt <= now) && (!discount.endsAt || discount.endsAt >= now)) {
    return discount.price;
  }
  const sale = product.flashSale || {};
  if (sale.active && sale.price > 0 && (!sale.startsAt || sale.startsAt <= now) && (!sale.endsAt || sale.endsAt >= now)) {
    return sale.price;
  }
  return null;
}

function currentFlashSale(product) {
  const sale = product.flashSale || {};
  const now = new Date();
  return sale.active && sale.price > 0 && (!sale.startsAt || sale.startsAt <= now) && (!sale.endsAt || sale.endsAt >= now) ? sale : null;
}

/**
 * The list price a discount comes off: what this line would cost with no
 * campaign running. For a variant that is the variant's own price.
 */
function listPrice(product = {}, variant = null) {
  if (variant && Number(variant.price) > 0) return Number(variant.price);
  return Number(product.price || 0);
}

/**
 * What this product -- or this volume of it -- actually costs, right now.
 *
 * This is the one function that answers that question: calculateCart charges
 * with it and the storefront displays with it, so the two cannot disagree.
 *
 * It used to return early on `variant.price` and never look at the product's
 * percentage campaigns at all. Because a volume list is required on every
 * product in this shop, EVERY product has variants -- so that early return
 * meant no percentage discount was ever applied to anything, anywhere. The
 * admin could set «آفر فعال» with a percentage and a deadline, the value saved
 * correctly, and nothing changed on the site. That is the whole of the
 * "discounts never display" bug.
 *
 * A percentage now applies to whatever the line would otherwise cost, and the
 * lowest candidate wins. Lowest, rather than a precedence order, because every
 * candidate is a price someone deliberately set: charging more than the
 * cheapest of them during a sale is never the intent, and "30% off" should
 * never come out dearer than the standing price it replaced.
 */
function effectivePrice(product, variant) {
  const base = listPrice(product, variant);
  const candidates = [];

  if (variant) {
    if (Number(variant.discountPrice) > 0 && Number(variant.discountPrice) < Number(variant.price)) {
      candidates.push(Number(variant.discountPrice));
    }
  } else {
    if (Number(product.discountPrice) > 0 && Number(product.discountPrice) < Number(product.price)) {
      candidates.push(Number(product.discountPrice));
    }
    // Absolute prices, set for the product as a whole. They say nothing about
    // what one volume of it should cost, so they are not applied to a variant.
    const timed = activeTimedPrice(product);
    if (timed) candidates.push(Number(timed));
  }

  // Percentages apply to whatever the line costs -- including a variant, which
  // is the half that was missing.
  for (const percent of activePercentages(product)) candidates.push(applyPercent(base, percent));

  if (!candidates.length) return base;
  return Math.min(base, ...candidates);
}

/* --------------------------------------------------------------------------
 * The same questions, asked of the database.
 *
 * "Is this product discounted right now" is answered in two places -- in JS
 * when pricing a line, and in Mongo when filtering a list -- and the two used
 * to disagree. The catalogue's «تخفیف‌دار» filter never looked at `offer` at
 * all, and none of the filters checked whether a campaign had expired, so a
 * lapsed sale still matched and a live «آفر» never did. These fragments are
 * the query half, kept next to the JS half so they are changed together.
 * -------------------------------------------------------------------------- */

/** A live «تخفیف ویژه»: active, a real percentage, and not yet expired. */
function liveSpecialDiscountQuery(now = new Date()) {
  return {
    'specialDiscount.active': true,
    'specialDiscount.percent': { $gt: 0 },
    'specialDiscount.expiresAt': { $gt: now }
  };
}

/** A live general «آفر». */
function liveOfferQuery(now = new Date()) {
  return {
    'offer.active': true,
    'offer.percent': { $gt: 0 },
    $and: [
      { $or: [{ 'offer.startsAt': { $exists: false } }, { 'offer.startsAt': null }, { 'offer.startsAt': { $lte: now } }] },
      { $or: [{ 'offer.endsAt': { $exists: false } }, { 'offer.endsAt': null }, { 'offer.endsAt': { $gte: now } }] }
    ]
  };
}

/**
 * Anything that makes a product cost less than its list price right now --
 * every mechanism the shop has, each checked for still being in its window.
 */
function anyLiveDiscountQuery(now = new Date()) {
  return {
    $or: [
      liveOfferQuery(now),
      liveSpecialDiscountQuery(now),
      { discountPrice: { $gt: 0 } },
      { 'variants.discountPrice': { $gt: 0 } },
      { 'scheduledDiscount.active': true, 'scheduledDiscount.price': { $gt: 0 }, 'scheduledDiscount.startsAt': { $lte: now }, 'scheduledDiscount.endsAt': { $gte: now } },
      { 'flashSale.active': true, 'flashSale.price': { $gt: 0 }, 'flashSale.startsAt': { $lte: now }, 'flashSale.endsAt': { $gte: now } }
    ]
  };
}

function resolveSelectedBox(product, variantSku, boxSelections, { requireExplicitBox = false } = {}) {
  const boxes = Array.isArray(product?.boxes)
    ? product.boxes.filter((entry) => entry && entry.imageUrl).sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0))
    : [];
  if (!boxes.length) return null;

  const productId = String(product._id || '');
  const lineKey = `${productId}:${String(variantSku || '')}`;
  let requestedBoxId = '';

  if (Array.isArray(boxSelections)) {
    const exact = boxSelections.find((entry) => String(entry?.productId || entry?.product || '') === productId && String(entry?.variantSku || '') === String(variantSku || ''));
    const byProduct = boxSelections.find((entry) => String(entry?.productId || entry?.product || '') === productId && !entry?.variantSku);
    requestedBoxId = String((exact || byProduct)?.boxId || '').trim();
  } else if (boxSelections && typeof boxSelections === 'object') {
    requestedBoxId = String(boxSelections[lineKey] ?? boxSelections[productId] ?? '').trim();
  }

  let chosen = requestedBoxId ? boxes.find((entry) => String(entry.id || entry._id || '') === requestedBoxId) : null;
  if (!chosen && !requestedBoxId && !requireExplicitBox) {
    chosen = boxes.find((entry) => Boolean(entry.isDefault)) || boxes[0] || null;
  }
  if (!chosen) return { invalid: true, boxes };
  const unitPrice = chosen.chargePrice && Number(chosen.price) > 0 ? Math.round(Number(chosen.price)) : 0;
  return {
    invalid: false,
    boxId: String(chosen.id || chosen._id || ''),
    boxName: String(chosen.name || '').trim() || 'باکس اختصاصی چویل',
    boxImageUrl: String(chosen.imageUrl || '').trim(),
    boxUnitPrice: unitPrice
  };
}

async function calculateCart(items, discountCode, options = {}) {
  if (!items || items.length === 0) throw new AppError('سبد خرید شما خالی است', 400, { errorCode: 'EMPTY_CART' });

  const normalizedItems = [];
  let subtotal = 0;
  let boxTotal = 0;

  for (const item of items) {
    if (!Number.isSafeInteger(Number(item.quantity)) || Number(item.quantity) < 1 || Number(item.quantity) > 99) {
      throw new AppError('تعداد یکی از محصولات سبد خرید معتبر نیست', 409, { errorCode: 'INVALID_QUANTITY' });
    }
    const product = await Product.findOne({ _id: item.product, status: 'active', $or: [{ publishAt: { $exists: false } }, { publishAt: { $lte: new Date() } }], deletedAt: { $exists: false } });
    if (!product) throw new AppError('یکی از محصولات سبد خرید در دسترس نیست', 400, { errorCode: 'OUT_OF_STOCK' });
    if (product.variants?.length && !item.variantSku) throw new AppError(`حجم محصول ${product.title} را دوباره انتخاب کنید`, 409, { errorCode: 'MISSING_REQUIRED_FIELDS' });
    const variant = item.variantSku ? product.variants.find((entry) => entry.sku === item.variantSku) : null;
    if (item.variantSku && !variant) throw new AppError(`حجم انتخاب‌شده برای ${product.title} دیگر در دسترس نیست`, 409, { errorCode: 'OUT_OF_STOCK' });
    const stock = variant ? variant.stock : product.stock;
    if (stock < item.quantity) throw new AppError('موجودی یکی از کالاهای سبد خرید کافی نیست', 400, { errorCode: 'OUT_OF_STOCK' });

    const price = effectivePrice(product, variant);
    const quantity = Number(item.quantity);
    subtotal += price * quantity;

    const resolvedBox = resolveSelectedBox(product, item.variantSku, options.boxSelections, {
      requireExplicitBox: Boolean(options.requireExplicitBox)
    });
    if (resolvedBox?.invalid) {
      throw new AppError('انتخاب باکس اجباری است', 422, { errorCode: 'BOX_SELECTION_REQUIRED', field: 'boxSelections' });
    }
    const boxUnitPrice = resolvedBox ? resolvedBox.boxUnitPrice : 0;
    const boxTotalPrice = boxUnitPrice * quantity;
    boxTotal += boxTotalPrice;

    normalizedItems.push({
      product: product._id,
      variantSku: item.variantSku,
      volume: variant ? String(variant.capacity || variant.title || variant.sku) : 'استاندارد',
      title: variant ? `${product.title} - ${variant.title || variant.sku}` : product.title,
      price,
      quantity,
      thumbnail: variant?.image || product.thumbnail,
      ...(resolvedBox ? {
        boxId: resolvedBox.boxId,
        boxName: resolvedBox.boxName,
        boxImageUrl: resolvedBox.boxImageUrl,
        boxUnitPrice,
        boxTotalPrice
      } : {})
    });
  }

  let discountTotal = 0;
  let coupon = null;
  let couponStatus = discountCode ? 'invalid' : 'empty';
  let couponMessage = discountCode ? 'کد تخفیف نامعتبر یا منقضی است' : '';
  if (discountCode) {
    const normalizedCode = String(discountCode).trim();
    coupon = await DiscountCode.findOne({ code: normalizedCode });
    const userUsage = options.userId && coupon ? coupon.usedBy.find((entry) => String(entry.user) === String(options.userId))?.count || 0 : 0;
    if (!coupon) couponMessage = 'کد تخفیف نامعتبر یا منقضی است';
    else if (!coupon.active) couponMessage = 'کد تخفیف نامعتبر یا منقضی است';
    else if (coupon.expiresAt && coupon.expiresAt <= new Date()) couponMessage = 'کد تخفیف نامعتبر یا منقضی است';
    else if (subtotal < (coupon.minOrderAmount || 0)) couponMessage = `حداقل مبلغ سفارش برای این کد ${Number(coupon.minOrderAmount || 0).toLocaleString('fa-IR')} تومان است`;
    else if (coupon.usageLimit && coupon.usedCount >= coupon.usageLimit) couponMessage = 'ظرفیت استفاده از این کد تخفیف تکمیل شده است';
    else if (userUsage >= (coupon.perUserUsageLimit || 1)) couponMessage = 'شما قبلاً از سقف مجاز این کد تخفیف استفاده کرده‌اید';
    else {
      couponStatus = 'applied';
      discountTotal = coupon.type === 'percentage' ? Math.floor(subtotal * coupon.amount / 100) : coupon.amount;
      discountTotal = Math.min(discountTotal, subtotal);
      couponMessage = `کد تخفیف اعمال شد؛ مبلغ تخفیف ${discountTotal.toLocaleString('fa-IR')} تومان`;
    }
    if (couponStatus !== 'applied') {
      coupon = null;
      if (options.strictCoupon) {
        throw new AppError(couponMessage || 'کد تخفیف نامعتبر یا منقضی است', 422, { field: 'couponCode', errorCode: 'INVALID_COUPON' });
      }
    }
  }

  const shippingMethod = options.shippingMethodId ? await ShippingMethod.findOne({ _id: options.shippingMethodId, active: true }) : await ShippingMethod.findOne({ active: true }).sort('order');
  const defaultFreeMinimum = Number(options.freeShippingMinimum || 1500000);
  const shippingBase = shippingMethod?.cost ?? 79000;
  const freeMinimum = shippingMethod?.freeShippingMinimum ?? defaultFreeMinimum;
  const shippingCost = subtotal - discountTotal >= freeMinimum ? 0 : shippingBase;
  // goodsTotal is what the cart page shows: the goods after any discount, with
  // no shipping or boxes in it. finalAmount stays the amount actually charged,
  // including verified boxTotal and shippingCost.
  const goodsTotal = Math.max(0, subtotal - discountTotal);
  return { items: normalizedItems, subtotal, discountTotal, boxTotal, goodsTotal, shippingCost, shippingMethod, finalAmount: goodsTotal + boxTotal + shippingCost, coupon, couponStatus, couponMessage };
}

module.exports = {
  calculateCart, effectivePrice, currentFlashSale, activeTimedPrice,
  // The «تخفیف ویژه» helpers, so the storefront, the filters and the homepage
  // all decide "is this one live" with the same expression.
  activePercentages, specialDiscountIsLive, currentSpecialDiscount, listPrice, applyPercent,
  liveSpecialDiscountQuery, liveOfferQuery, anyLiveDiscountQuery
};
