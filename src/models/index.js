const mongoose = require('mongoose');
const { Schema } = mongoose;

const roles = ['customer', 'admin', 'product_manager'];
const accountStatuses = ['active', 'blocked', 'hardware_banned', 'pending_verification', 'inactive'];
const productStatuses = ['draft', 'scheduled', 'active', 'inactive'];
const orderStatuses = ['pending', 'paid', 'processing', 'shipped', 'delivered', 'canceled', 'refunded', 'custom'];
const paymentStatuses = ['pending', 'verifying', 'success', 'failed', 'cancelled'];
const notificationCategories = ['orders', 'tickets', 'payments', 'inventory', 'products', 'users', 'system'];

/**
 * A phone number in a setting, and the proof that someone answered it.
 *
 * The shop texts these numbers -- the notification number carries order and
 * campaign messages, the default-address number is what a courier calls -- so a
 * typo in either is a message nobody receives, discovered only when it matters.
 * A number is therefore held here until a code sent to it comes back.
 *
 * `value` is the number in effect: it only ever changes to something that has
 * been confirmed. `pending` is what someone typed and has not confirmed yet,
 * and is what the panel shows as «در انتظار تأیید». The two never overwrite
 * each other, so a failed or abandoned verification leaves the working number
 * exactly as it was.
 */
const VerifiedContact = new Schema({
  value: String,
  verifiedAt: Date,
  pending: String,
  codeHash: { type: String, select: false },
  expiresAt: Date,
  attempts: { type: Number, default: 0 },
  sentAt: Date
}, { _id: false });

const User = new Schema({
  fullName: { type: String, required: true, trim: true, maxlength: 120 },
  fullNameKey: { type: String, unique: true, sparse: true, select: false, maxlength: 160 },
  username: { type: String, unique: true, sparse: true, trim: true, lowercase: true, maxlength: 60 },
  email: { type: String, unique: true, sparse: true, trim: true, lowercase: true, maxlength: 160 },
  mobile: { type: String, unique: true, sparse: true, trim: true, maxlength: 20 },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, enum: roles, default: 'customer' },
  status: { type: String, enum: accountStatuses, default: 'pending_verification' },
  referralCode: { type: String, unique: true, sparse: true },
  invitedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  mobileVerifiedAt: Date,
  mobileVerificationCodeHash: { type: String, select: false },
  mobileVerificationExpiresAt: Date,
  mobileVerificationAttempts: { type: Number, default: 0, select: false },
  mobileVerificationSentAt: Date,
  mobileChange: {
    pendingMobile: String,
    codeHash: { type: String, select: false },
    expiresAt: Date,
    attempts: { type: Number, default: 0, select: false },
    sentAt: Date
  },
  emailVerifiedAt: Date,
  resetPasswordTokenHash: { type: String, select: false },
  resetPasswordExpiresAt: Date,
  resetPasswordAttempts: { type: Number, default: 0, select: false },
  resetPasswordSentAt: Date,
  wishlist: [{ type: Schema.Types.ObjectId, ref: 'Product' }],
  preferences: {
    appearanceTheme: { type: String, enum: ['forest', 'ocean', 'plum'], default: 'forest' },
    defaultPaymentMethod: { type: String, enum: ['zarinpal', 'wallet', 'mixed'], default: 'zarinpal' },
    toastCategories: {
      type: [{ type: String, enum: notificationCategories }],
      default: () => [...notificationCategories]
    },
    newsletter: { enabled: { type: Boolean, default: true }, email: String, mobile: String },
    // The verification state behind preferences.newsletter.mobile and
    // preferences.checkout.mobile. Kept beside them rather than inside them so
    // the shape those two are read with everywhere else does not change.
    contactVerification: {
      newsletterMobile: { type: VerifiedContact, default: () => ({}) },
      checkoutMobile: { type: VerifiedContact, default: () => ({}) }
    },
    fragranceProfile: {
      // What the customer picked in the product finder, kept so the next visit
      // can start from it. `categoryIds` are the categories they chose and
      // `interest` is those titles joined for display.
      categoryIds: [{ type: Schema.Types.ObjectId, ref: 'Category' }],
      interest: String,
      priority: String,
      budget: Number,
      // Legacy. The finder used to store one of a fixed list of scent families
      // guessed from product text; nothing writes it any more, but the audience
      // list in the broadcast centre still reads it so profiles saved before
      // the change keep showing something useful.
      family: String,
      recommendedProducts: [{ type: Schema.Types.ObjectId, ref: 'Product' }],
      updatedAt: Date
    },
    checkout: {
      receiverName: String,
      mobile: String,
      province: String,
      city: String,
      postalCode: String,
      line: String
    }
  },
  adminNotes: [{ note: String, by: { type: Schema.Types.ObjectId, ref: 'User' }, createdAt: { type: Date, default: Date.now } }],
  activeSessions: [{ sessionId: String, deviceHash: String, ip: String, userAgent: String, lastSeenAt: Date, createdAt: { type: Date, default: Date.now } }],
  lastKnownDeviceHashes: { type: [String], default: [] },
  banCount: { type: Number, default: 0, min: 0 },
  hardwareBanActive: { type: Boolean, default: false, index: true },
  hardwareBanPermanent: { type: Boolean, default: false },
  hardwareBanUntil: { type: Date, default: null },
  // When this account was last active on the site, for the admin users list.
  // Written by requireAuth on authenticated traffic and throttled there, so it
  // is accurate to within a few minutes rather than to the request. Indexed
  // because the list sorts on it. It is deliberately separate from the
  // per-session activeSessions[].lastSeenAt above, which is scoped to one
  // device and is cleared whenever sessions are revoked.
  lastSeenAt: { type: Date, index: true },
  twoFactor: {
    enabled: { type: Boolean, default: false },
    method: { type: String, enum: ['totp', 'none'], default: 'none' },
    exempt: { type: Boolean, default: false },
    secretEncrypted: { type: String, select: false },
    pendingSecretEncrypted: { type: String, select: false },
    pendingRecoveryCodeHashes: { type: [String], select: false },
    recoveryCodeHashes: { type: [String], select: false },
    enrollmentExpiresAt: Date,
    lastUsedTimeStep: Number
  },
  deletedAt: Date
}, { timestamps: true });

User.pre('validate', function normalizeUserIdentity() {
  if (!this.fullName) return;
  this.fullName = String(this.fullName).trim().replace(/\s+/g, ' ');
  this.fullNameKey = this.fullName
    .normalize('NFKC')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[\u200c\u200f\u202a-\u202e]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLocaleLowerCase('fa-IR');
});

const Category = new Schema({
  title: { type: String, required: true, trim: true },
  slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
  parent: { type: Schema.Types.ObjectId, ref: 'Category' },
  image: String,
  icon: String,
  order: { type: Number, default: 0 },
  visible: { type: Boolean, default: true },
  deletedAt: Date
}, { timestamps: true });

const Brand = new Schema({
  title: { type: String, required: true, trim: true },
  slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
  logo: String,
  description: String,
  seoTitle: String,
  seoDescription: String,
  visible: { type: Boolean, default: true },
  deletedAt: Date
}, { timestamps: true });

const Product = new Schema({
  title: { type: String, required: true, trim: true, maxlength: 180 },
  sku: { type: String, required: true, unique: true, uppercase: true, trim: true },
  productCode: { type: String, required: true, unique: true, trim: true },
  slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
  shortDescription: { type: String, trim: true, maxlength: 320 },
  description: { type: String, trim: true, maxlength: 8000 },
  price: { type: Number, required: true, min: 0 },
  discountPrice: { type: Number, min: 0 },
  offer: { active: { type: Boolean, default: false }, percent: { type: Number, min: 0, max: 100 }, startsAt: Date, endsAt: Date },
  /* «تخفیف ویژه»: the timed batch the admin activates from the product list.
     Deliberately a separate field from `offer`, because the two differ in reach
     rather than in effect -- both discount the price the same way, but only
     this one puts the product in the homepage's «پیشنهاد ویژه» section. Sharing
     one field would have made "discounted" and "featured" the same thing.
     `expiresAt` is the moment it ends, computed once at activation from the
     minutes the admin typed. A duration would need something to count from,
     and that something drifts; an instant does not. */
  specialDiscount: {
    active: { type: Boolean, default: false },
    percent: { type: Number, min: 0, max: 100 },
    startedAt: Date,
    expiresAt: Date
  },
  stock: { type: Number, default: 0, min: 0 },
  category: { type: Schema.Types.ObjectId, ref: 'Category' },
  categories: [{ type: Schema.Types.ObjectId, ref: 'Category' }],
  brand: { type: Schema.Types.ObjectId, ref: 'Brand' },
  brandName: { type: String, trim: true },
  thumbnail: String,
  imageAlt: String,
  gallery: [{ url: String, alt: String }],
  specifications: [{ key: String, value: String }],
  variants: [{ sku: String, title: String, color: String, size: String, model: String, weight: String, capacity: String, price: Number, discountPrice: Number, stock: { type: Number, default: 0 }, image: String }],
  boxes: {
    type: [{
      id: { type: String, required: true, trim: true },
      name: { type: String, trim: true, maxlength: 120, default: '' },
      imageUrl: { type: String, required: true, trim: true },
      price: { type: Number, min: 0, default: 0 },
      chargePrice: { type: Boolean, default: false },
      isDefault: { type: Boolean, default: false },
      sortOrder: { type: Number, default: 0 }
    }],
    default: []
  },
  tags: [{ type: String, trim: true, index: true }],
  seoTitle: String,
  seoDescription: String,
  canonicalUrl: String,
  flashSale: { active: { type: Boolean, default: false }, startsAt: Date, endsAt: Date, price: Number },
  scheduledDiscount: { active: { type: Boolean, default: false }, startsAt: Date, endsAt: Date, price: Number },
  publishAt: Date,
  ratingAverage: { type: Number, default: 0, min: 0, max: 5 },
  ratingCount: { type: Number, default: 0 },
  status: { type: String, enum: productStatuses, default: 'draft' },
  featured: { type: Boolean, default: false },
  soldCount: { type: Number, default: 0 },
  viewCount: { type: Number, default: 0 },
  deletedAt: Date
}, { timestamps: true });
Category.index({ parent: 1, order: 1, title: 1 });
Product.index({ status: 1, deletedAt: 1, publishAt: 1, createdAt: -1 });
Product.index({ status: 1, deletedAt: 1, featured: 1, createdAt: -1 });
Product.index({ status: 1, deletedAt: 1, soldCount: -1 });
Product.index({ category: 1, status: 1, deletedAt: 1 });
Product.index({ categories: 1, status: 1, deletedAt: 1 });

const Cart = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', unique: true, required: true },
  items: [{ product: { type: Schema.Types.ObjectId, ref: 'Product', required: true }, variantSku: String, quantity: { type: Number, min: 1, max: 99, default: 1 } }],
  couponCode: String,
  savedForLater: [{ product: { type: Schema.Types.ObjectId, ref: 'Product' }, variantSku: String, savedAt: { type: Date, default: Date.now } }],
  recovery: {
    stage: { type: Number, default: 0, min: 0, max: 2 },
    topicKey: String,
    cycleStartedAt: Date,
    cycleEndsAt: Date,
    nextAttemptAt: Date,
    lastSentAt: Date,
    recoveredAt: Date,
    stoppedAt: Date
  }
}, { timestamps: true });
Cart.index({ 'recovery.nextAttemptAt': 1, 'items.0': 1 });

const AttachmentSchema = new Schema({
  url: String,
  name: String,
  type: { type: String },
  storageKey: String,
  size: Number
}, { _id: false });

const Address = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  title: String,
  receiverName: { type: String, required: true },
  mobile: { type: String, required: true },
  province: String,
  city: { type: String, required: true },
  postalCode: String,
  line: { type: String, required: true },
  isDefault: { type: Boolean, default: false }
}, { timestamps: true });

const Order = new Schema({
  orderNumber: { type: String, unique: true },
  idempotencyKey: { type: String, index: true },
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  items: [{
    product: { type: Schema.Types.ObjectId, ref: 'Product' },
    variantSku: String,
    volume: String,
    title: String,
    price: Number,
    quantity: Number,
    thumbnail: String,
    boxId: String,
    boxName: String,
    boxImageUrl: String,
    boxUnitPrice: { type: Number, default: 0 },
    boxTotalPrice: { type: Number, default: 0 }
  }],
  address: Object,
  addressSnapshot: Object,
  customerNote: { type: String, maxlength: 1000 },
  adminNotes: [{ note: String, by: { type: Schema.Types.ObjectId, ref: 'User' }, createdAt: { type: Date, default: Date.now } }],
  subtotal: Number,
  discountTotal: { type: Number, default: 0 },
  boxTotal: { type: Number, default: 0 },
  shippingMethod: { type: Schema.Types.ObjectId, ref: 'ShippingMethod' },
  shippingMethodTitle: String,
  shippingCost: { type: Number, default: 0 },
  walletUsed: { type: Number, default: 0 },
  gatewayAmount: { type: Number, default: 0 },
  finalAmount: Number,
  status: { type: String, enum: orderStatuses, default: 'pending' },
  statusLabel: String,
  paymentStatus: { type: String, enum: paymentStatuses, default: 'pending' },
  coupon: { type: Schema.Types.ObjectId, ref: 'DiscountCode' },
  couponReservedAt: Date,
  couponReleasedAt: Date,
  attribution: {
    source: { type: String, default: 'direct', index: true },
    medium: { type: String, default: 'none' },
    campaign: { type: String, default: 'none', index: true },
    term: String,
    content: String,
    utmId: { type: String, index: true },
    clickId: String,
    clickIdType: String,
    attributionMethod: String,
    referrerHost: String,
    landingPath: String,
    capturedAt: Date,
    experimentKey: { type: String, index: true },
    experimentVariant: { type: String, index: true },
    firstTouch: {
      source: String,
      medium: String,
      campaign: String,
      landingPath: String,
      attributionMethod: String,
      referrerHost: String,
      capturedAt: Date
    }
  },
  risk: {
    score: { type: Number, default: 0, min: 0, max: 100 },
    level: { type: String, enum: ['low', 'medium', 'high', 'critical'], default: 'low', index: true },
    // `detail` carries the observed value behind the reason, and `summary` the
    // top few, so the admin list is actionable without opening each order.
    reasons: [{ code: String, label: String, weight: Number, detail: String }],
    summary: { type: String, maxlength: 400 },
    reviewStatus: { type: String, enum: ['clear', 'pending', 'approved', 'rejected'], default: 'clear', index: true },
    fulfillmentHold: { type: Boolean, default: false, index: true },
    evaluatedAt: Date,
    reviewedAt: Date,
    reviewedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    reviewNote: { type: String, maxlength: 500 }
  },
  securityContext: {
    ipHash: String,
    userAgentHash: String
  },
  paidAt: Date,
  stockReservedAt: Date,
  stockReleasedAt: Date,
  stockReservationExpiresAt: { type: Date, index: true },
  // Set once, when a paid order's units are given back to inventory. It is the
  // claim that makes the restock idempotent: the update that sets it is
  // conditional on it being absent, so only one caller can ever do the work.
  stockRestoredAt: Date,
  trackingCode: { type: String, index: true },
  trackingUrl: String,
  // When the parcel actually reached the customer. Set by whichever side
  // records the delivery -- an admin moving the order to «تحویل داده شده», or
  // the customer pressing «دریافت مرسوله» -- and never overwritten, so it is a
  // trustworthy completion date. The archive sweep measures its thirty days
  // from here.
  deliveredAt: Date,
  // When the order reached «لغو شده», by whichever route cancelled it -- an
  // admin status change, an expired stock reservation, or a payment the
  // gateway refused. Stamped once and never overwritten, exactly like
  // deliveredAt above, so the archive sweep measures its thirty days from the
  // cancellation rather than from whatever touched the row most recently.
  canceledAt: Date,
  // Why an order was abandoned, when it was. Set beside canceledAt for the
  // orders the reservation sweep gives up on, so the archive sweep can tell a
  // genuine cancellation from a checkout nobody ever paid for and retire the
  // second kind on its own, much shorter clock.
  abandonedAt: Date,
  // When the order stopped being shown in the customer's own order list. The
  // document itself is untouched and stays available to the admin panel,
  // analytics, exports and accounting; this only hides it from the person who
  // asked not to see year-old orders any more. Nothing is ever deleted.
  archivedAt: Date,
  // Set once, when the "handed to post" SMS has actually been accepted by the
  // gateway. Like stockRestoredAt above it is a claim, not a log line: the
  // update that sets it is conditional on it being absent, so an admin who
  // edits the tracking link again -- or saves the order twice -- cannot text
  // the customer a second time. It is cleared again if the send fails, so a
  // genuine failure can still be retried later.
  shippingSmsSentAt: Date,
  // The scan-to-advance label. `qrBurnedAt` is the terminal flag checked on
  // every request to the public endpoint; `qrAdvancedAt` is the cooldown that
  // stops a page refresh from walking several stages at once; `qrVisitToken` is
  // the single-use token issued to an admin viewer for one advance.
  qrBurnedAt: Date,
  qrAdvancedAt: Date,
  qrVisitToken: String,
  timeline: [{ status: String, note: String, createdAt: { type: Date, default: Date.now } }],
  deletedAt: Date
}, { timestamps: true });
Order.index({ user: 1, idempotencyKey: 1 }, { unique: true, sparse: true });
Order.index({ user: 1, createdAt: -1 });
Order.index({ paymentStatus: 1, status: 1, createdAt: -1 });
Order.index({ status: 1, createdAt: -1 });
Order.index({ 'risk.reviewStatus': 1, 'risk.score': -1, createdAt: -1 });
Order.index({ paymentStatus: 1, stockReservationExpiresAt: 1, stockReleasedAt: 1 });

const Payment = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  order: { type: Schema.Types.ObjectId, ref: 'Order' },
  orderNumber: String,
  type: { type: String, enum: ['order_payment', 'wallet_deposit'], required: true },
  idempotencyKey: String,
  gateway: { type: String, enum: ['zarinpal', 'wallet'], default: 'zarinpal' },
  amount: { type: Number, required: true, min: 0 },
  currency: { type: String, default: 'IRT' },
  authority: String,
  refId: String,
  cardPan: String,
  cardHash: String,
  status: { type: String, enum: paymentStatuses, default: 'pending' },
  gatewayResponse: Object,
  gatewayInquiry: Object,
  verificationAttempts: { type: Number, default: 0, min: 0 },
  lastVerificationAt: Date,
  verificationStartedAt: Date,
  verificationAttemptId: String,
  verifiedAt: Date,
  paidAt: Date,
  // Admin alerts already raised about this payment.
  //
  // Each is a claim, not a log line -- the same shape as Order.shippingSmsSentAt
  // and Order.stockRestoredAt. Verification is retried from several places (the
  // gateway callback, the customer's «پرداخت مجدد» and «بررسی وضعیت», and the
  // reservation sweep every sixty seconds), and each retry re-observes the very
  // same problem. Creating the notification unconditionally therefore produced
  // one admin alert per retry -- dozens for a single failed payment. The write
  // that sets one of these fields is conditional on it being absent, so exactly
  // one caller can ever win it and the alert is raised once per payment per
  // kind of problem.
  adminAlerts: {
    // The gateway's answer disagrees with our record of the amount or the id
    // (verify codes -50, -52, -53).
    amountMismatch: Date,
    // The money was taken but the transaction cannot be verified yet.
    paidNotVerified: Date
  }
}, { timestamps: true });
Payment.index({ user: 1, type: 1, idempotencyKey: 1 }, { unique: true, sparse: true });
Payment.index({ authority: 1 }, { unique: true, partialFilterExpression: { authority: { $type: 'string' } } });
Payment.index({ gateway: 1, refId: 1 }, { unique: true, partialFilterExpression: { refId: { $type: 'string' } } });

const Wallet = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', unique: true, required: true },
  balance: { type: Number, default: 0, min: 0 }
}, { timestamps: true });

const WalletTransaction = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  wallet: { type: Schema.Types.ObjectId, ref: 'Wallet', required: true, immutable: true },
  type: { type: String, enum: ['deposit', 'purchase', 'refund', 'admin_adjustment'], required: true, immutable: true },
  amount: { type: Number, required: true, immutable: true },
  balanceBefore: { type: Number, required: true, immutable: true },
  balanceAfter: { type: Number, required: true, immutable: true },
  status: { type: String, enum: ['pending', 'success', 'failed'], default: 'success' },
  referenceId: { type: String, immutable: true },
  operationKey: { type: String, unique: true, sparse: true, immutable: true },
  initiatedBy: { type: Schema.Types.ObjectId, ref: 'User', immutable: true },
  description: String,
  adminNote: String
}, { timestamps: { createdAt: true, updatedAt: false } });
WalletTransaction.index({ user: 1, createdAt: -1 });
WalletTransaction.index({ wallet: 1, createdAt: -1 });

const DiscountCode = new Schema({
  code: { type: String, unique: true, trim: true, required: true },
  type: { type: String, enum: ['percentage', 'fixed'], required: true },
  amount: { type: Number, required: true, min: 0 },
  expiresAt: Date,
  minOrderAmount: { type: Number, default: 0 },
  usageLimit: Number,
  perUserUsageLimit: { type: Number, default: 1 },
  usedBy: [{ user: { type: Schema.Types.ObjectId, ref: 'User' }, count: { type: Number, default: 0 } }],
  usedCount: { type: Number, default: 0 },
  active: { type: Boolean, default: true }
}, { timestamps: true });

/**
 * One review per person per product: the rating and the optional comment are
 * the same document, written by the same form.
 *
 * There is no `status` any more. A review can only be written by someone with
 * a delivered order for the product, and that gate is what makes it publishable
 * -- a human approval step on top of it delayed honest reviews without
 * stopping anything a verified buyer could not already have written. The
 * automated protection (the write rate limiter and sanitizeObject) stays.
 *
 * scentFit, longevityRating and sillageRating are no longer collected: the
 * separate «ثبت تجربه رایحه» form that asked for them was merged into the one
 * review form. They stay on the schema so the answers people already gave are
 * still readable rather than being dropped on the next write.
 */
const Review = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  product: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
  order: { type: Schema.Types.ObjectId, ref: 'Order' },
  rating: { type: Number, min: 1, max: 5, required: true },
  scentFit: { type: String, enum: ['love', 'good', 'neutral', 'dislike'] },
  longevityRating: { type: Number, min: 1, max: 5 },
  sillageRating: { type: Number, min: 1, max: 5 },
  comment: { type: String, trim: true, maxlength: 1200 },
  adminReply: { type: String, trim: true, maxlength: 1200 }
}, { timestamps: true });
// The upsert in the write route already keys on this pair; the index is what
// makes "one review per person per product" true of the data rather than of one
// code path, so two racing submissions cannot both insert.
Review.index({ user: 1, product: 1 }, { unique: true });
// The product page reads every review for one product, newest first.
Review.index({ product: 1, createdAt: -1 });

const AdminLog = new Schema({
  admin: { type: Schema.Types.ObjectId, ref: 'User' },
  action: { type: String, required: true },
  entity: String,
  entityId: String,
  ip: String,
  userAgent: String,
  metadata: Object
}, { timestamps: { createdAt: true, updatedAt: false } });

const Counter = new Schema({ key: { type: String, unique: true }, sequence: { type: Number, default: 0 } });

const PriceChangeLog = new Schema({
  product: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
  variantSku: String,
  oldPrice: Number,
  newPrice: Number,
  changedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  reason: String
}, { timestamps: { createdAt: true, updatedAt: false } });

const StockNotification = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  product: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
  variantSku: String,
  notifiedAt: Date
}, { timestamps: true });
StockNotification.index({ user: 1, product: 1, variantSku: 1 }, { unique: true });

const SearchTerm = new Schema({
  term: { type: String, required: true, trim: true, index: true },
  count: { type: Number, default: 1 },
  lastResultCount: { type: Number, default: 0 },
  zeroResultCount: { type: Number, default: 0 },
  lastSearchedAt: { type: Date, default: Date.now },
  user: { type: Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

const NewsletterSubscriber = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', index: true },
  email: String,
  mobile: String,
  status: { type: String, enum: ['active', 'unsubscribed'], default: 'active' },
  source: String
}, { timestamps: true });
NewsletterSubscriber.index({ email: 1 }, { unique: true, sparse: true });
NewsletterSubscriber.index({ mobile: 1 }, { unique: true, sparse: true });

const AnnouncementDispatch = new Schema({
  operationKey: { type: String, unique: true, sparse: true },
  channel: { type: String, enum: ['sms', 'email'], required: true },
  subject: String,
  content: { type: String, required: true },
  segment: Schema.Types.Mixed,
  recipientCount: { type: Number, default: 0 },
  deliveredCount: { type: Number, default: 0 },
  failedCount: { type: Number, default: 0 },
  status: { type: String, enum: ['processing', 'sent', 'partial', 'failed'], default: 'processing' },
  providerReference: String,
  providerResponse: String,
  failureSummary: String,
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  completedAt: Date
}, { timestamps: true });

const BroadcastSuppression = new Schema({
  channel: { type: String, enum: ['sms', 'email'], required: true },
  contact: { type: String, required: true, trim: true, lowercase: true },
  reason: { type: String, trim: true, maxlength: 300 },
  disabledBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  disabledAt: { type: Date, default: Date.now }
}, { timestamps: true });
BroadcastSuppression.index({ channel: 1, contact: 1 }, { unique: true });

const Campaign = new Schema({
  poster: { type: String, required: true },
  mobilePoster: { type: String, default: '' },
  ctaLabel: { type: String, default: 'مشاهده کمپین' },
  link: { type: String, default: '/products' },
  utmSource: String,
  utmMedium: String,
  utmCampaign: String,
  utmTerm: String,
  utmContent: String,
  utmId: { type: String, trim: true, lowercase: true, index: true },
  experimentEnabled: { type: Boolean, default: false, index: true },
  experimentKey: { type: String, trim: true, lowercase: true, maxlength: 100, index: true },
  experimentVariant: { type: String, enum: ['A', 'B'], default: 'A' },
  experimentWeight: { type: Number, min: 1, max: 99, default: 50 },
  startsAt: Date,
  endsAt: Date,
  active: { type: Boolean, default: true, index: true },
  order: { type: Number, default: 0 }
}, { timestamps: true });
Campaign.index({ active: 1, order: 1, createdAt: -1 });
Campaign.index({ utmCampaign: 1, createdAt: -1 });
Campaign.index({ experimentEnabled: 1, experimentKey: 1, experimentVariant: 1, active: 1 });

const ContentPage = new Schema({
  key: { type: String, required: true, unique: true },
  title: { type: String, required: true },
  slug: { type: String, required: true, unique: true },
  body: { type: String, required: true },
  seoTitle: String,
  seoDescription: String,
  status: { type: String, enum: ['draft', 'published'], default: 'published' },
  updatedBy: { type: Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

const ContactMessage = new Schema({
  fullName: { type: String, required: true },
  email: String,
  mobile: String,
  subject: { type: String, required: true },
  message: { type: String, required: true, maxlength: 3000 },
  attachments: [AttachmentSchema],
  status: { type: String, enum: ['new', 'read', 'replied', 'archived'], default: 'new' },
  adminReply: String,
  repliedAt: Date
}, { timestamps: true });

const ProductQuestion = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  product: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
  parent: { type: Schema.Types.ObjectId, ref: 'ProductQuestion' },
  root: { type: Schema.Types.ObjectId, ref: 'ProductQuestion' },
  question: { type: String, required: true, maxlength: 1000 },
  isQuestion: { type: Boolean, default: false },
  rating: { type: Number, min: 1, max: 5 },
  answer: String,
  answeredBy: { type: Schema.Types.ObjectId, ref: 'User' },
  status: { type: String, enum: ['pending', 'answered', 'rejected', 'published'], default: 'published' },
  deletedAt: Date,
  deletedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  // True only when moderation removed someone else's comment. The author is then
  // shown a short notice in its place; every other reader gets nothing at all.
  // A self-deletion leaves this false and disappears for everyone.
  removedByAdmin: { type: Boolean, default: false }
}, { timestamps: true });
ProductQuestion.index({ product: 1, parent: 1, createdAt: 1 });
ProductQuestion.index({ root: 1, createdAt: 1 });

const ShippingMethod = new Schema({
  title: { type: String, required: true },
  description: String,
  cost: { type: Number, default: 0 },
  freeShippingMinimum: Number,
  estimatedDays: String,
  active: { type: Boolean, default: true },
  order: { type: Number, default: 0 },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  updatedBy: { type: Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

const ReturnRequest = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  order: { type: Schema.Types.ObjectId, ref: 'Order', required: true },
  items: [{ product: { type: Schema.Types.ObjectId, ref: 'Product' }, quantity: Number, reason: String }],
  status: { type: String, enum: ['pending', 'approved', 'rejected', 'refunded'], default: 'pending' },
  adminNote: String
}, { timestamps: true });
ReturnRequest.index({ user: 1, createdAt: -1 });
ReturnRequest.index({ order: 1, status: 1, createdAt: -1 });

const Notification = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User' },
  audience: { type: String, enum: ['user', 'admin', 'product_manager', 'all'], default: 'user' },
  category: { type: String, enum: notificationCategories, default: 'system', index: true },
  title: { type: String, required: true },
  message: { type: String, required: true },
  actionUrl: { type: String, maxlength: 500 },
  resourceType: { type: String, enum: ['order', 'ticket', 'product', 'user', 'payment', 'system', 'security_ban'] },
  resourceId: String,
  seenAt: Date,
  seenBy: [{ type: Schema.Types.ObjectId, ref: 'User' }],
  readAt: Date,
  readBy: [{ type: Schema.Types.ObjectId, ref: 'User' }],
  dismissedBy: [{ type: Schema.Types.ObjectId, ref: 'User' }]
}, { timestamps: true });
Notification.index({ user: 1, createdAt: -1 });
Notification.index({ audience: 1, createdAt: -1 });

/**
 * Every notification also tries to reach the device.
 *
 * This has to be registered here, against the schema, before the model below is
 * compiled. Mongoose binds middleware at compile time and silently ignores a
 * hook added to the schema afterwards -- so the previous arrangement, where the
 * server attached this during startup, registered a hook that could never fire.
 * Push was fully configured and completely dead, with nothing anywhere saying
 * so, because the send was simply never reached.
 *
 * The service is pulled in lazily rather than at the top of this file: it reads
 * models itself, and requiring it here would close the loop. By the time a
 * notification is actually written, everything is loaded.
 *
 * Notifications addressed to a role rather than a person have no `user` and are
 * skipped -- there is no single device to wake.
 */
function offerPushForNotification(doc) {
  if (!doc?.user) return;
  try {
    require('../services/webPush').pushToUserAsync(doc.user, doc);
  } catch {
    // A push is an extra. It never breaks the write it is attached to.
  }
}
Notification.post('save', function afterNotificationSaved(doc) {
  offerPushForNotification(doc);
});
Notification.post('insertMany', function afterNotificationsInserted(docs) {
  for (const doc of Array.isArray(docs) ? docs : []) offerPushForNotification(doc);
});

/**
 * When a given account last looked at a given panel section.
 *
 * The unread dot is this timestamp compared against the most recent thing that
 * actually happened in that section. Read state is per account, never a global
 * flag, so one admin opening the orders list does not clear the dot for the
 * others, and the same person sees consistent state on a second device.
 */
const PanelSectionView = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  panel: { type: String, enum: ['user', 'admin'], required: true },
  section: { type: String, required: true, maxlength: 40 },
  viewedAt: { type: Date, default: Date.now }
}, { timestamps: true });
PanelSectionView.index({ user: 1, panel: 1, section: 1 }, { unique: true });

/**
 * One browser's push subscription.
 *
 * A person can be signed in on a phone and a laptop, so an account has as many
 * of these as it has devices; the endpoint is what identifies one. A push
 * service telling us a subscription is gone (404/410) is the signal to delete
 * the row -- they expire on their own and are never worth retrying.
 */
const PushSubscription = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  endpoint: { type: String, required: true },
  keys: { p256dh: String, auth: String },
  userAgent: { type: String, maxlength: 300 },
  lastUsedAt: Date
}, { timestamps: true });
PushSubscription.index({ endpoint: 1 }, { unique: true });

const StoreSetting = new Schema({
  key: { type: String, unique: true, required: true },
  value: Schema.Types.Mixed,
  public: { type: Boolean, default: false }
}, { timestamps: true });

const HomepageBanner = new Schema({
  title: { type: String, required: true },
  subtitle: String,
  image: String,
  link: String,
  position: { type: String, default: 'home' },
  active: { type: Boolean, default: true },
  startsAt: Date,
  endsAt: Date,
  order: { type: Number, default: 0 },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  updatedBy: { type: Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

const LoginFailureLog = new Schema({ identity: String, ip: String, userAgent: String, reason: String }, { timestamps: { createdAt: true, updatedAt: false } });
const PaymentLog = new Schema({ payment: { type: Schema.Types.ObjectId, ref: 'Payment' }, authority: String, status: String, event: String, response: Object }, { timestamps: { createdAt: true, updatedAt: false } });
const AnalyticsEvent = new Schema({
  type: { type: String, enum: ['pageview', 'click', 'experiment_exposure'], default: 'pageview', index: true },
  path: { type: String, index: true },
  fullPath: String,
  sessionId: { type: String, index: true },
  user: { type: Schema.Types.ObjectId, ref: 'User', index: true },
  role: String,
  ipHash: String,
  userAgent: String,
  referrer: String,
  source: { type: String, index: true },
  medium: { type: String, index: true },
  campaign: { type: String, index: true },
  term: String,
  content: String,
  utmId: { type: String, index: true },
  experimentKey: { type: String, index: true },
  experimentVariant: { type: String, index: true },
  channel: { type: String, index: true },
  platform: { type: String, index: true },
  placement: String,
  creative: String,
  audience: String,
  clickId: String,
  clickIdType: String,
  attributionMethod: { type: String, index: true },
  referrerHost: { type: String, index: true },
  landingPath: String,
  targetUrl: String,
  targetHost: String,
  direction: { type: String, enum: ['internal', 'outbound', 'download', 'unknown'], default: 'unknown', index: true },
  device: String,
  browser: String,
  os: String,
  hour: Number
}, { timestamps: { createdAt: true, updatedAt: false } });
AnalyticsEvent.index({ createdAt: -1 });
AnalyticsEvent.index({ campaign: 1, createdAt: -1 });
AnalyticsEvent.index({ source: 1, medium: 1, campaign: 1, createdAt: -1 });
AnalyticsEvent.index({ channel: 1, platform: 1, createdAt: -1 });
AnalyticsEvent.index({ experimentKey: 1, experimentVariant: 1, type: 1, createdAt: -1 });

const SupportTicket = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User' },
  guestName: String,
  guestEmail: String,
  guestMobile: String,
  source: { type: String, enum: ['user_panel', 'contact'], default: 'user_panel' },
  guestTokenHash: { type: String, select: false },
  department: { type: String, default: 'پشتیبانی سفارش' },
  priority: { type: String, enum: ['low', 'normal', 'high', 'urgent'], default: 'normal' },
  subject: { type: String, required: true },
  message: { type: String, required: true },
  attachments: [AttachmentSchema],
  status: { type: String, enum: ['open', 'pending_user', 'answered', 'closed'], default: 'open' },
  closedAt: Date,
  closedBy: { type: String, enum: ['user', 'admin'] },
  banContext: {
    banId: { type: Schema.Types.ObjectId, ref: 'SecurityBan' },
    banKey: String,
    deviceHash: String,
    strikeNumber: Number,
    isPermanent: Boolean,
    reason: String
  },
  deletedAt: Date,
  replies: [{ message: String, by: { type: Schema.Types.ObjectId, ref: 'User' }, role: { type: String, enum: ['user', 'admin', 'guest'], default: 'user' }, attachments: [AttachmentSchema], createdAt: { type: Date, default: Date.now } }]
}, { timestamps: true });
SupportTicket.index({ user: 1, status: 1, updatedAt: -1 });
SupportTicket.index({ status: 1, priority: 1, updatedAt: -1 });

const StoredAsset = new Schema({
  filename: { type: String, required: true, maxlength: 180 },
  contentType: { type: String, enum: ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf', 'text/plain'], required: true },
  size: { type: Number, required: true, min: 1, max: 10 * 1024 * 1024 },
  hash: { type: String, required: true, index: true },
  data: { type: Buffer, required: true, select: false },
  visibility: { type: String, enum: ['public', 'private'], default: 'public', index: true },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

const JobLock = new Schema({
  key: { type: String, required: true, unique: true },
  owner: { type: String, required: true },
  lockUntil: { type: Date, required: true, index: true }
}, { timestamps: true });

// Historical device_bans are intentionally NOT deleted by a MongoDB TTL index
// so strike history (banCount escalation to permanent on the 4th ban) and
// forensic audit trails remain accurate indefinitely.
const SecurityBan = new Schema({
  banKey: { type: String, required: true, unique: true },
  status: { type: String, enum: ['active', 'lifted', 'expired', 'reset'], default: 'active', index: true },
  strikeReset: { type: Boolean, default: false, index: true },
  source: { type: String, enum: ['system', 'admin'], default: 'system' },
  ipHash: { type: String, index: true },
  deviceHash: { type: String, index: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
  userSnapshot: {
    fullName: String,
    username: String,
    mobile: String,
    email: String
  },
  reason: { type: String, required: true, maxlength: 200 },
  strikeNumber: { type: Number, default: 1, min: 1 },
  isPermanent: { type: Boolean, default: false },
  expiresAt: { type: Date, default: null },
  riskScore: { type: Number, default: 0 },
  forensics: {
    ips: { type: [String], default: [] },
    userAgent: { type: String, maxlength: 260 },
    secChUa: { type: String, maxlength: 180 },
    acceptLanguage: { type: String, maxlength: 80 },
    endpoints: { type: [String], default: [] },
    payloads: { type: [String], default: [] },
    tamperedHeaders: { type: [String], default: [] },
    rules: { type: [String], default: [] },
    collectedAt: Date
  },
  hits: { type: Number, default: 1, min: 1 },
  lastTriggeredAt: { type: Date, default: Date.now },
  liftedAt: Date,
  liftedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  liftedReason: { type: String, maxlength: 240 }
}, { timestamps: true, collection: 'device_bans' });
SecurityBan.index({ status: 1, deviceHash: 1 });
SecurityBan.index({ status: 1, ipHash: 1 });
SecurityBan.index({ status: 1, userId: 1 });

module.exports = {
  Counter: mongoose.model('Counter', Counter),
  Brand: mongoose.model('Brand', Brand),
  User: mongoose.model('User', User),
  Product: mongoose.model('Product', Product),
  Category: mongoose.model('Category', Category),
  Cart: mongoose.model('Cart', Cart),
  Order: mongoose.model('Order', Order),
  Payment: mongoose.model('Payment', Payment),
  Wallet: mongoose.model('Wallet', Wallet),
  WalletTransaction: mongoose.model('WalletTransaction', WalletTransaction),
  Address: mongoose.model('Address', Address),
  Review: mongoose.model('Review', Review),
  DiscountCode: mongoose.model('DiscountCode', DiscountCode),
  AdminLog: mongoose.model('AdminLog', AdminLog),
  SupportTicket: mongoose.model('SupportTicket', SupportTicket),
  ProductQuestion: mongoose.model('ProductQuestion', ProductQuestion),
  ShippingMethod: mongoose.model('ShippingMethod', ShippingMethod),
  ReturnRequest: mongoose.model('ReturnRequest', ReturnRequest),
  Notification: mongoose.model('Notification', Notification),
  StoreSetting: mongoose.model('StoreSetting', StoreSetting),
  HomepageBanner: mongoose.model('HomepageBanner', HomepageBanner),
  LoginFailureLog: mongoose.model('LoginFailureLog', LoginFailureLog),
  PaymentLog: mongoose.model('PaymentLog', PaymentLog),
  AnalyticsEvent: mongoose.model('AnalyticsEvent', AnalyticsEvent),
  Campaign: mongoose.model('Campaign', Campaign),
  PriceChangeLog: mongoose.model('PriceChangeLog', PriceChangeLog),
  StockNotification: mongoose.model('StockNotification', StockNotification),
  PanelSectionView: mongoose.model('PanelSectionView', PanelSectionView),
  PushSubscription: mongoose.model('PushSubscription', PushSubscription),
  ContactMessage: mongoose.model('ContactMessage', ContactMessage),
  SearchTerm: mongoose.model('SearchTerm', SearchTerm),
  NewsletterSubscriber: mongoose.model('NewsletterSubscriber', NewsletterSubscriber),
  AnnouncementDispatch: mongoose.model('AnnouncementDispatch', AnnouncementDispatch),
  BroadcastSuppression: mongoose.model('BroadcastSuppression', BroadcastSuppression),
  StoredAsset: mongoose.model('StoredAsset', StoredAsset),
  JobLock: mongoose.model('JobLock', JobLock),
  SecurityBan: mongoose.model('SecurityBan', SecurityBan),
  ContentPage: mongoose.model('ContentPage', ContentPage)
};
