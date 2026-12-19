const express = require('express');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const slugify = require('slugify');
const { body, query, validationResult } = require('express-validator');
const { rateLimit } = require('express-rate-limit');
const xss = require('xss');
const QRCode = require('qrcode');

const env = require('../config/env');
const AppError = require('../utils/AppError');
const asyncHandler = require('../utils/asyncHandler');
const audit = require('../middlewares/audit');
const { attachmentUpload, imageUpload, validateUploadedFiles, privateUploadRoot } = require('../middlewares/upload');
const { requireAuth, requireRole, clearAuthCookies } = require('../middlewares/auth');
const {
  canManageResource,
  rateLimitKey,
  escapeRegExp,
  safeHttpUrl,
  safeDisplayFilename,
  validIdempotencyKey,
  passwordPolicyError
} = require('../security/policy');
const {
  ensureDeviceKey,
  computeDeviceHash,
  issueAdminToken,
  issueCsrfCookie,
  sanitizeStrictEmail
} = require('../security/deviceBinding');
const {
  recordFailedLogin,
  recordRateLimitHit,
  listActiveBans,
  clearBan,
  findActiveBan,
  adminHardwareBanUser,
  adminHardwareUnbanUser,
  resetUserDeviceBans,
  resolveBanSummaryForUsers,
  resolveBanStatusForTickets,
  getDeviceBanByKey,
  unbanDeviceByKey,
  checkBannedSupportQuota,
  recordBannedSupportTicketCreated,
  formatBanReasonFa
} = require('../security/deviceBanService');
const { rateLimitStore } = require('../security/rateLimitStore');
const { createEnrollment, verifyTotp, hashRecoveryCode } = require('../security/mfa');
const { calculateCart, effectivePrice, liveSpecialDiscountQuery, anyLiveDiscountQuery } = require('../utils/price');
const { generateOrderNumber } = require('../services/orderNumber');
const realtime = require('../services/realtime');
const zarinpal = require('../services/zarinpal');
const { stockMovement } = require('../services/stockMovement');
const {
  QR_TERMINAL_STAGE, QR_ADVANCE_COOLDOWN_MS, nextQrStage,
  isTrackingCodeShape, randomTrackingCode, qrDataUrl, renderQrStatusPage
} = require('../services/orderQr');
const { invoiceBodyHtml, invoiceDocument, packingSlipDocument } = require('../services/orderDocuments');
const frontendRenderer = require('../services/frontendRenderer');
const { serializeDiscussions } = require('../services/discussionVisibility');
const { filterVisibleUserOrders } = require('../services/orderArchive');
const { analyticsSummary, recordClick, recordExperimentExposure } = require('../services/analytics');
const { assessOrderRisk } = require('../services/orderRisk');
const iranLocations = require('../client/iranLocations');
const {
  User, Product, Category, Cart, Order, Payment, Wallet, WalletTransaction,
  Address, Review, DiscountCode, AdminLog, SupportTicket, Brand, ProductQuestion,
  ShippingMethod, ReturnRequest, Notification, StoreSetting, HomepageBanner, LoginFailureLog, PaymentLog,
  PriceChangeLog, StockNotification, ContactMessage, SearchTerm, NewsletterSubscriber,
  ContentPage, AnalyticsEvent, Campaign, AnnouncementDispatch, BroadcastSuppression, StoredAsset, JobLock,
  PanelSectionView, PushSubscription, Counter, SecurityBan
} = require('../models');
const { sendSmsBroadcast, sendEmailBroadcast } = require('../services/broadcast');
const { createDatabaseBackup } = require('../services/databaseBackup');
const {
  VERIFIABLE_CONTACT_FIELDS, isVerifiableContactField, resolveContactChange,
  contactChallengeState, contactVerificationView
} = require('../services/contactVerification');
const {
  DATABASE_WIPE_PHRASE, DATABASE_WIPE_CATEGORIES, isWipePhrase, wipeChallengeState, executeDatabaseWipe
} = require('../services/databaseWipe');
const { sendSiteSms, sendSmsIrShipping, renderSiteSmsTemplate, normalizeIranMobile, normalizeDigits } = require('../services/smsProvider');
const panelUnread = require('../services/panelUnread');
const webPushService = require('../services/webPush');
const { sanitizeEmailTemplate } = require('../services/emailTemplate');
const { sanitizeProductDescription } = require('../services/productDescription');
const { createAvailableCustomerUsername } = require('../services/customerUsername');
const { searchAlternatives, closestProducts, normalizePersian } = require('../services/searchIntelligence');
const {
  finderFilterFields, resolveFinderSelection, rankPerfumes, buildGiftBundle, FINDER_PRIORITIES
} = require('../services/perfumeRecommender');
const {
  categoryId,
  buildCategoryIndex,
  descendantIds,
  expandCategorySelection,
  leafCategorySelection,
  enrichCategories,
  visibleCategoryTree,
  attachCategoryMetadata
} = require('../services/categoryTree');
const { sendCsv } = require('../services/csvExport');
const { sendSpreadsheet } = require('../services/spreadsheetExport');
const logger = require('../utils/logger');

const router = express.Router();
router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

const lightweightPublicCache = new Map();

async function cachedPublicRead(key, ttlMs, loader) {
  const cached = lightweightPublicCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  if (lightweightPublicCache.size >= 200) {
    const oldestKey = lightweightPublicCache.keys().next().value;
    lightweightPublicCache.delete(oldestKey);
  }
  const pending = Promise.resolve().then(loader);
  const entry = { value: pending, expiresAt: Date.now() + ttlMs };
  lightweightPublicCache.set(key, entry);
  try {
    const value = await pending;
    if (lightweightPublicCache.get(key) === entry) entry.value = value;
    return value;
  } catch (error) {
    if (lightweightPublicCache.get(key) === entry) lightweightPublicCache.delete(key);
    throw error;
  }
}

realtime.realtimeEvents.on('message', (event) => {
  if (event?.type === 'content:update' || event?.type === 'admin:update') lightweightPublicCache.clear();
});

function allowPrivateRevalidation(res, maxAgeSeconds = 0) {
  res.set('Cache-Control', `private, max-age=${Math.max(0, Number(maxAgeSeconds) || 0)}, must-revalidate`);
  res.vary('Cookie');
}

function sessionOptions(session, options = {}) {
  return session ? { ...options, session } : options;
}

function sessionQuery(query, session) {
  return session ? query.session(session) : query;
}

async function runMongoUnit(work) {
  if (!env.mongoTransactionsEnabled) return work(undefined);
  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => { result = await work(session); });
    return result;
  } finally {
    await session.endSession().catch(() => {});
  }
}

async function upsertNewsletterSubscription({ userId, email, mobile, source, session }) {
  email = String(email || '').trim().toLowerCase();
  mobile = mobile ? normalizeIranMobile(mobile) : '';
  const contactFilters = [...(email ? [{ email }] : []), ...(mobile ? [{ mobile }] : [])];
  const filters = [...contactFilters, ...(userId ? [{ user: userId }] : [])];
  const matches = filters.length
    ? await sessionQuery(NewsletterSubscriber.find({ $or: filters }), session)
    : [];
  const contactMatches = matches.filter((item) => (email && item.email === email) || (mobile && item.mobile === mobile));
  const distinctContactIds = new Set(contactMatches.map((item) => String(item._id)));
  if (distinctContactIds.size > 1) throw new AppError('ایمیل و موبایل به دو عضویت متفاوت تعلق دارند', 409);

  const contactMatch = contactMatches[0];
  const userMatch = userId ? matches.find((item) => String(item.user || '') === String(userId)) : undefined;
  if (contactMatch?.user && userId && String(contactMatch.user) !== String(userId)) {
    throw new AppError('این ایمیل یا موبایل برای حساب دیگری ثبت شده است', 409);
  }

  const subscriber = contactMatch || userMatch || new NewsletterSubscriber();
  const redundantUserMatch = userMatch && contactMatch && String(userMatch._id) !== String(contactMatch._id) ? userMatch : null;
  if (userId) subscriber.user = userId;
  subscriber.email = email || undefined;
  subscriber.mobile = mobile || undefined;
  subscriber.source = String(source || 'website').slice(0, 40);
  subscriber.status = 'active';
  await subscriber.save(sessionOptions(session));
  if (redundantUserMatch) await NewsletterSubscriber.deleteOne({ _id: redundantUserMatch._id }, sessionOptions(session));
  return subscriber;
}
function limiter({ name, windowMs, limit, message, skipSuccessfulRequests = false }) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skipSuccessfulRequests,
    keyGenerator: rateLimitKey,
    store: rateLimitStore(name),
    message: { message },
    handler: (req, res, _next, options) => {
      recordRateLimitHit(req, name).catch(() => {});
      res.status(options.statusCode || 429).json(options.message || { message });
    }
  });
}
const authLimiter = limiter({ name: 'auth', windowMs: 15 * 60 * 1000, limit: 35, skipSuccessfulRequests: true, message: 'تعداد تلاش‌های ورود/احراز هویت زیاد است؛ کمی بعد دوباره تلاش کنید' });
const authIdentityLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 12,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  store: rateLimitStore('auth-identity'),
  keyGenerator: (req) => {
    const identity = String(req.body?.identity || req.body?.token || '').trim().toLowerCase();
    return `identity:${crypto.createHash('sha256').update(identity || rateLimitKey(req)).digest('hex')}`;
  },
  message: { message: 'تعداد تلاش‌ها برای این حساب زیاد است؛ کمی بعد دوباره تلاش کنید' }
});
const recoveryIdentityLimiter = rateLimit({
  windowMs: 30 * 60 * 1000,
  limit: 6,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  store: rateLimitStore('auth-recovery'),
  keyGenerator: (req) => {
    const identity = String(req.body?.mobile || req.body?.email || req.body?.identity || req.body?.token || '').trim().toLowerCase();
    return `recovery:${crypto.createHash('sha256').update(identity || rateLimitKey(req)).digest('hex')}`;
  },
  message: { message: 'تعداد درخواست‌های بازیابی زیاد است؛ بعداً دوباره تلاش کنید' }
});
const mfaChallengeLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  limit: 8,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  store: rateLimitStore('mfa-challenge'),
  keyGenerator: (req) => `mfa:${req.session?.pendingMfa?.userId || rateLimitKey(req)}`,
  message: { message: 'تعداد تلاش‌های کد دومرحله‌ای زیاد است؛ دوباره با رمز عبور وارد شوید' }
});
const paymentLimiter = limiter({ name: 'payment', windowMs: 10 * 60 * 1000, limit: 12, message: 'تعداد درخواست پرداخت زیاد است؛ چند دقیقه دیگر دوباره تلاش کنید' });
const paymentCallbackLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 8,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  store: rateLimitStore('payment-callback'),
  keyGenerator: (req) => `payment:${crypto.createHash('sha256').update(String(req.query.Authority || '')).digest('hex')}`,
  message: { message: 'تعداد تلاش‌های callback این پرداخت بیش از حد مجاز است' }
});
const supportReadLimiter = limiter({ name: 'support-read', windowMs: 10 * 60 * 1000, limit: 80, message: 'تعداد بررسی گفت‌وگو زیاد است؛ کمی بعد دوباره تلاش کنید' });
const supportWriteLimiter = limiter({ name: 'support-write', windowMs: 10 * 60 * 1000, limit: 18, message: 'تعداد پیام‌های پشتیبانی زیاد است؛ کمی بعد دوباره تلاش کنید' });
const adminLimiter = limiter({ name: 'admin', windowMs: 60 * 1000, limit: 300, message: 'تعداد درخواست مدیریتی زیاد است' });
const authenticatedReadLimiter = limiter({ name: 'user-read', windowMs: 60 * 1000, limit: 50, message: 'تعداد درخواست‌ها زیاد است؛ یک دقیقه بعد دوباره تلاش کنید' });
const recommendationLimiter = limiter({ name: 'recommendation', windowMs: 10 * 60 * 1000, limit: 30, message: 'تعداد درخواست پیشنهاد زیاد است؛ چند دقیقه دیگر دوباره تلاش کنید' });
const writeLimiter = limiter({ name: 'write', windowMs: 60 * 1000, limit: 50, message: 'تعداد درخواست‌ها زیاد است؛ یک دقیقه بعد دوباره تلاش کنید' });
const mutationPacingLimiter = rateLimit({
  windowMs: 1000,
  limit: 1,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  store: rateLimitStore('user-mutation-pacing'),
  skip: (req) => !req.session?.user?.id || req.session.user.role === 'admin',
  keyGenerator: (req) => {
    const normalizedPath = String(req.path || '/')
      .replace(/[a-f\d]{24}/ig, ':id')
      .replace(/\d+/g, ':number');
    return `${rateLimitKey(req)}:${req.method}:${normalizedPath}`;
  },
  message: { message: 'برای تکرار همین عملیات یک ثانیه صبر کنید' }
});
const checkoutLimiter = limiter({ name: 'checkout', windowMs: 3 * 60 * 1000, limit: 3, message: 'تعداد تلاش‌های ثبت سفارش زیاد است؛ کمی بعد دوباره تلاش کنید' });
const analyticsClickLimiter = limiter({ name: 'analytics', windowMs: 60 * 1000, limit: 120, message: 'تعداد رخدادهای آنالیتیکس زیاد است' });
// The label endpoint is unauthenticated by design -- a courier scans it. The
// window is generous enough for a packing station working through a batch and
// tight enough that the code space cannot be probed at speed.
const qrStatusLimiter = limiter({ name: 'qr-status', windowMs: 5 * 60 * 1000, limit: 40, message: 'تعداد درخواست‌ها زیاد است؛ کمی بعد دوباره تلاش کنید' });

function sanitizeObject(input) {
  return JSON.parse(JSON.stringify(input || {}), (key, value) => typeof value === 'string' ? xss(value.trim()) : value);
}

// One definition of what a username may look like. Registration and the admin
// rename both validate against it, so the two cannot drift apart and leave an
// account with a name its owner could not have chosen.
const USERNAME_PATTERN = /^[a-zA-Z0-9_.-]{3,60}$/;

function identityNameKey(value = '') {
  return String(value || '')
    .normalize('NFKC')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[\u200c\u200f\u202a-\u202e]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLocaleLowerCase('fa-IR');
}

// The separator between words is a real zero-width non-joiner, not the string
// "‌". This pattern is handed straight to MongoDB as a query, and its
// regex engine (PCRE) has no \uXXXX escape -- it rejected the whole expression,
// which turned every multi-word name into a 500 on registration, on the user's
// own settings save, and on the admin's user-edit form. A single-word name has
// no separator, so it never hit the broken escape and always worked. The `u`
// flag is dropped for the same reason: it means nothing to the wire regex and
// only the `i` flag survives serialisation anyway.
const NAME_WORD_SEPARATOR = '[\\s‌]+';

function legacyFullNamePattern(value = '') {
  const words = String(value || '').trim().split(/\s+/).filter(Boolean).map((word) => escapeRegExp(word));
  return new RegExp(`^\\s*${words.join(NAME_WORD_SEPARATOR)}\\s*$`, 'i');
}

function orderStageTitle(status, customLabel = '') {
  return customLabel || ({ pending: 'ثبت سفارش', paid: 'تأیید پرداخت', processing: 'آماده‌سازی', shipped: 'تحویل به پست', delivered: 'تحویل داده شده', canceled: 'لغو شده', refunded: 'مرجوع/بازگشت وجه', custom: 'وضعیت دیگر' }[status] || status);
}

const NOTIFICATION_CATEGORIES = ['orders', 'tickets', 'payments', 'inventory', 'products', 'users', 'system'];
const DEFAULT_TOAST_CATEGORIES = [...NOTIFICATION_CATEGORIES];

/**
 * A tracking code no order already carries.
 *
 * 36^12 makes a collision vanishingly unlikely, but "unlikely" is not "checked",
 * and a duplicate would put two orders behind one QR sticker. The retry costs a
 * single indexed lookup on a field that is already indexed.
 */
async function uniqueTrackingCode() {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = randomTrackingCode();
    if (!await Order.exists({ trackingCode: code })) return code;
    logger.warn('tracking code collision, retrying', { attempt });
  }
  throw new AppError('ثبت سفارش انجام نشد؛ لطفاً دوباره تلاش کنید', 503);
}

async function numericStoreSetting(key, fallback) {
  const setting = await StoreSetting.findOne({ key }).select('value').lean();
  const value = Number(setting?.value ?? fallback);
  return Number.isFinite(value) ? value : fallback;
}

/**
 * The company's postal identity as it stands right now.
 *
 * Read on each document render rather than held anywhere: an admin who corrects
 * the company address expects the next invoice or packing slip they generate to
 * carry the corrected one, and a cached copy is exactly how a shop ends up
 * posting parcels with a return address it moved out of.
 */
async function currentCompanyProfile() {
  const setting = await StoreSetting.findOne({ key: 'companyProfile' }).select('value').lean();
  return normalizeCompanyProfile(setting?.value);
}


function ticketTokenHash(token = '') {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function requestTicketToken(req, ticketId = req.params.id) {
  return req.session?.guestTicketTokens?.[String(ticketId)] || req.get('X-Ticket-Token') || req.body?.ticketToken || '';
}

async function rememberGuestTicket(req, ticketId, token) {
  const entries = Object.entries(req.session.guestTicketTokens || {}).slice(-9);
  req.session.guestTicketTokens = Object.fromEntries([...entries, [String(ticketId), token]]);
  await saveSession(req);
}

function publicContactTicket(ticket) {
  if (!ticket) return null;
  const value = typeof ticket.toObject === 'function' ? ticket.toObject() : { ...ticket };
  delete value.guestTokenHash;
  return value;
}

function contactTicketAccessFilter(req, ticketId, { activeOnly = false } = {}) {
  const access = [];
  if (req.session?.user?.id) access.push({ user: req.session.user.id });
  const token = requestTicketToken(req, ticketId);
  if (token) access.push({ guestTokenHash: ticketTokenHash(token) });
  if (!access.length) return null;
  return {
    _id: ticketId,
    source: 'contact',
    ...(activeOnly ? { status: { $ne: 'closed' } } : {}),
    $or: access
  };
}

async function activeContactTicket(req) {
  if (req.session?.user?.id) {
    const ticket = await SupportTicket.findOne({ user: req.session.user.id, source: 'contact', status: { $ne: 'closed' } })
      .sort('-updatedAt')
      .populate('replies.by', 'fullName role');
    if (ticket) return { ticket, ticketToken: req.session?.guestTicketTokens?.[String(ticket._id)] || '' };
  }

  const tokens = req.session?.guestTicketTokens || {};
  const ticketIds = Object.keys(tokens).filter((id) => mongoose.isValidObjectId(id));
  if (!ticketIds.length) return { ticket: null, ticketToken: '' };
  const ticket = await SupportTicket.findOne({ _id: { $in: ticketIds }, source: 'contact', status: { $ne: 'closed' } })
    .sort('-updatedAt')
    .populate('replies.by', 'fullName role');
  return { ticket, ticketToken: ticket ? tokens[String(ticket._id)] || '' : '' };
}

async function uploadedAttachments(files = [], createdBy) {
  if (!files.length) return [];
  const assets = await StoredAsset.insertMany(files.map((file) => ({
    filename: safeDisplayFilename(file.originalname),
    contentType: file.mimetype,
    size: file.size,
    hash: crypto.createHash('sha256').update(file.buffer).digest('hex'),
    data: file.buffer,
    visibility: 'private',
    createdBy
  })));
  return assets.map((asset) => ({
    url: `/api/attachments/${asset._id}`,
    storageKey: String(asset._id),
    name: asset.filename,
    type: asset.contentType,
    size: asset.size
  }));
}

function regenerateSession(req) {
  return new Promise((resolve, reject) => req.session.regenerate((error) => error ? reject(error) : resolve()));
}

function saveSession(req) {
  return new Promise((resolve, reject) => req.session.save((error) => error ? reject(error) : resolve()));
}

const REMEMBER_ME_DURATION_MS = 30 * 24 * 60 * 60 * 1000;

function wantsRememberMe(value) {
  return value === true || value === 'true' || value === 'on' || value === '1';
}

function setSessionPersistence(req, rememberMe) {
  req.session.cookie.maxAge = rememberMe ? REMEMBER_ME_DURATION_MS : null;
}

async function establishSession(req, res, user, { rememberMe = false } = {}) {
  const deviceKey = ensureDeviceKey(req, res);
  const deviceHash = computeDeviceHash(req, deviceKey);
  const accountAgeDays = user.createdAt ? (Date.now() - new Date(user.createdAt).getTime()) / 86400000 : 0;
  const verified = Boolean(user.mobileVerifiedAt || user.emailVerifiedAt);
  let successfulOrders = 0;
  if (accountAgeDays < 30 && mongoose.connection.readyState === 1) {
    const hasCompletedOrder = Boolean(await Order.exists({ user: user._id, paymentStatus: 'success', status: { $nin: ['canceled', 'refunded'] } }).catch(() => null));
    if (hasCompletedOrder) successfulOrders = 1;
  }
  const cleanHistory = Number(user.banCount || 0) === 0 && !user.hardwareBanActive;
  const isTrusted = user.status === 'active'
    && cleanHistory
    && (
      ['admin', 'product_manager'].includes(user.role)
      || accountAgeDays >= 30
      || (verified && (accountAgeDays >= 14 || successfulOrders >= 1))
    );

  await regenerateSession(req);
  setSessionPersistence(req, rememberMe);
  req.session.deviceHash = deviceHash;
  req.session.user = {
    id: String(user._id),
    role: user.role,
    fullName: user.fullName,
    username: user.username,
    mobile: user.mobile,
    email: user.email,
    createdAt: user.createdAt ? new Date(user.createdAt).toISOString() : null,
    accountAgeDays: Math.floor(accountAgeDays),
    verified,
    successfulOrders,
    trusted: isTrusted,
    banCount: Number(user.banCount || 0),
    hardwareBanActive: false,
    mfaEnabled: Boolean(['admin', 'product_manager'].includes(user.role) && !user.twoFactor?.exempt && user.twoFactor?.enabled && user.twoFactor.method === 'totp'),
    mfaExempt: Boolean(user.twoFactor?.exempt),
    appearanceTheme: user.preferences?.appearanceTheme || 'forest',
    toastCategories: Array.isArray(user.preferences?.toastCategories) ? user.preferences.toastCategories : DEFAULT_TOAST_CATEGORIES,
    newsletterEnabled: user.preferences?.newsletter?.enabled !== false
  };
  if (req.session.user.mfaEnabled) req.session.mfaVerifiedAt = new Date().toISOString();
  const knownDevices = [...new Set([...(user.lastKnownDeviceHashes || []), deviceHash])].slice(-5);
  await User.updateOne(
    { _id: user._id },
    {
      $push: { activeSessions: { $each: [{ sessionId: req.sessionID, deviceHash, ip: req.ip, userAgent: req.get('user-agent'), lastSeenAt: new Date() }], $slice: -10 } },
      $set: { lastKnownDeviceHashes: knownDevices }
    }
  );
  await saveSession(req);
  if (['admin', 'product_manager'].includes(user.role)) {
    issueAdminToken(res, { sessionId: req.sessionID, userId: String(user._id), deviceHash });
  }
  if (typeof req.csrfToken === 'function') {
    issueCsrfCookie(res, req.csrfToken());
  }
  return req.session.user;
}

function sessionUserForClient(user) {
  if (!user) return null;
  return user.role === 'admin' ? { ...user, managementPath: env.adminPanelPath } : user;
}

async function productInteractionState(req) {
  const compare = new Set(String(req.query.compare || '').split(',').filter(Boolean));
  if (!req.session?.user?.id) return { cart: new Set(), wishlist: new Set(), compare };
  const [cart, user] = await Promise.all([
    Cart.findOne({ user: req.session.user.id }).select('items.product items.variantSku items.quantity'),
    User.findById(req.session.user.id).select('wishlist')
  ]);
  const cartItems = (cart?.items || []).map((item) => ({
    product: String(item.product),
    variantSku: item.variantSku || '',
    quantity: Number(item.quantity || 1)
  }));
  const cartQuantities = new Map();
  const cartVariants = new Map();
  cartItems.forEach((item) => {
    cartQuantities.set(item.product, Number(cartQuantities.get(item.product) || 0) + item.quantity);
    if (!cartVariants.has(item.product)) cartVariants.set(item.product, item.variantSku);
  });
  return {
    cart: new Set(cartItems.map((item) => item.product)),
    cartItems,
    cartQuantities,
    cartVariants,
    wishlist: new Set((user?.wishlist || []).map(String)),
    compare
  };
}

function ensureValid(req) {
  const result = validationResult(req);
  if (!result.isEmpty()) throw new AppError(result.array().map((item) => item.msg).join('، '), 422);
}
function referralCode() {
  return crypto.randomBytes(5).toString('hex').toUpperCase();
}

function sixDigitCode() {
  return String(crypto.randomInt(100000, 1000000));
}

function accountCodeHash(purpose, userId, code) {
  return crypto.createHmac('sha256', env.sessionSecret).update(`${purpose}:${userId}:${code}`).digest('hex');
}

function sameAccountCodeHash(expected, supplied) {
  const left = Buffer.from(String(expected || ''), 'hex');
  const right = Buffer.from(String(supplied || ''), 'hex');
  return left.length === 32 && right.length === 32 && crypto.timingSafeEqual(left, right);
}

function maskMobile(value = '') {
  const mobile = normalizeIranMobile(value);
  return mobile ? `${mobile.slice(0, 4)}•••${mobile.slice(-4)}` : '';
}

function ensureEmailDeliveryConfigured() {
  if (!env.smtp.host || !env.smtp.user || !env.smtp.password || !env.smtp.from) throw new AppError('ارسال ایمیل هنوز در سرور تنظیم نشده است', 503);
}

function ensureSmsDeliveryConfigured(purpose = 'bulk') {
  if (env.smsProvider === 'disabled') throw new AppError('ارسال پیامک در سرور غیرفعال است', 503);
  if (env.smsProvider === 'smsir' && !env.smsIr.apiKey) {
    throw new AppError('کلید API سرویس SMS.ir در سرور تنظیم نشده است', 503);
  }
  if (env.smsProvider === 'smsir' && purpose === 'verify' && !env.smsIr.verifyTemplateId) {
    throw new AppError('شناسه قالب تأیید SMS.ir در سرور تنظیم نشده است', 503);
  }
  if (env.smsProvider === 'smsir' && purpose === 'bulk' && !env.smsIr.lineNumber) {
    throw new AppError('شماره خط SMS.ir در سرور تنظیم نشده است', 503);
  }
}

function cartRecoveryTopicKey(cart) {
  const parts = (cart.items || [])
    .map((item) => `${String(item.product?._id || item.product)}:${String(item.variantSku || '')}`)
    .filter((item) => !item.startsWith('undefined:'))
    .sort();
  return crypto.createHash('sha256').update(parts.join('|')).digest('hex');
}

function resetCartRecovery(cart) {
  const now = Date.now();
  const topicKey = cartRecoveryTopicKey(cart);
  const previous = cart.recovery || {};
  const isSameOpenTopic = topicKey
    && previous.topicKey === topicKey
    && !previous.recoveredAt
    && Number(previous.stage || 0) >= 0;
  if (isSameOpenTopic) return;
  cart.recovery = {
    stage: 0,
    topicKey,
    cycleStartedAt: new Date(now),
    cycleEndsAt: new Date(now + 14 * 24 * 60 * 60 * 1000),
    nextAttemptAt: new Date(now + 24 * 60 * 60 * 1000)
  };
}

async function normalizeProductCodes() {
  const products = await Product.find({ deletedAt: { $exists: false } }).sort('createdAt _id').select('_id productCode');
  for (const [index, product] of products.entries()) {
    const nextCode = String(index + 1);
    if (product.productCode !== nextCode) await Product.updateOne({ _id: product._id }, { $set: { productCode: nextCode } });
  }
}

async function prepareProductPayload(payload, existingProduct) {
  if (payload.title) payload.title = String(payload.title).trim().slice(0, 180);
  if (!payload.title && !existingProduct) return payload;
  payload.price = Number(payload.price ?? existingProduct?.price ?? 0);
  payload.stock = Number(existingProduct?.stock ?? 0);
  if (!Number.isSafeInteger(payload.price) || payload.price < 0 || payload.price > 1_000_000_000_000) throw new AppError('قیمت محصول معتبر نیست', 422);
  payload.slug = existingProduct?.slug || slugify(`${payload.title}-${crypto.randomBytes(3).toString('hex')}`, { lower: true, strict: true, locale: 'fa' });
  payload.sku = existingProduct?.sku || `SKU-${crypto.randomInt(100000, 999999)}`;
  if (!existingProduct) payload.productCode = '0';
  delete payload.discountPrice;
  if (payload.categories !== undefined || payload.category !== undefined) {
    const requested = [
      ...(Array.isArray(payload.categories) ? payload.categories : [payload.categories]),
      payload.category
    ].map(categoryId).filter(Boolean);
    if (requested.some((id) => !mongoose.isValidObjectId(id))) throw new AppError('دسته‌بندی محصول معتبر نیست', 422);
    const availableCategories = await Category.find({ deletedAt: { $exists: false } }).select('_id parent title order');
    const validIds = new Set(availableCategories.map((row) => String(row._id)));
    if (requested.some((id) => !validIds.has(id))) throw new AppError('یکی از دسته‌بندی‌های انتخاب‌شده پیدا نشد', 422);
    const leaves = leafCategorySelection(availableCategories, requested);
    payload.categories = expandCategorySelection(availableCategories, leaves);
    payload.category = leaves[0] || null;
  }
  // مشخصات محصول از این پس از مسیر دسته‌بندی‌ها ساخته می‌شود. داده‌های قدیمی در پایگاه داده باقی می‌ماند.
  delete payload.specifications;
  /* The general «آفر».
     The form now asks for a duration in minutes rather than a deadline, so the
     expiry instant is computed here, once, at save time -- the same pattern the
     «تخفیف ویژه» batch uses. Left blank, the offer simply has no end, which is
     what an open-ended discount means and what `endsAt: undefined` already did.
     `startsAt` is stamped at save so the offer begins the moment it is saved
     rather than depending on a field the form never had. */
  if (payload.offerPercent !== undefined || payload.offerMinutes !== undefined || payload.offerEndsAt !== undefined || payload.offerActive !== undefined) {
    const offerPercent = Number(payload.offerPercent || 0);
    if (payload.offerActive === true || payload.offerActive === 'true') {
      if (!Number.isFinite(offerPercent) || offerPercent < 1 || offerPercent > 90) {
        throw new AppError('درصد آفر باید عددی بین ۱ تا ۹۰ باشد', 422, { field: 'offerPercent' });
      }
    }
    const offerMinutes = Number(payload.offerMinutes);
    const hasDuration = Number.isFinite(offerMinutes) && offerMinutes > 0;
    if (String(payload.offerMinutes ?? '').trim() !== '' && !hasDuration) {
      throw new AppError('مدت آفر باید یک عدد مثبت به دقیقه باشد', 422, { field: 'offerMinutes' });
    }
    if (hasDuration && offerMinutes > 60 * 24 * 365) {
      throw new AppError('مدت آفر نمی‌تواند بیشتر از یک سال باشد', 422, { field: 'offerMinutes' });
    }
    const startsAt = new Date();
    payload.offer = {
      active: payload.offerActive === true || payload.offerActive === 'true',
      percent: offerPercent,
      startsAt,
      endsAt: hasDuration ? new Date(startsAt.getTime() + Math.round(offerMinutes) * 60_000) : undefined
    };
  }
  delete payload.offerActive; delete payload.offerPercent; delete payload.offerStartsAt; delete payload.offerEndsAt; delete payload.offerMinutes;
  if (payload.volumeOptions !== undefined) {
    const toEnglishDigits = (value) => String(value || '').replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)));
    const lines = String(payload.volumeOptions || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    if (!lines.length) throw new AppError('حداقل یک حجم همراه با قیمت و موجودی وارد کنید', 422);
    if (lines.length > 20) throw new AppError('حداکثر ۲۰ حجم برای هر محصول قابل ثبت است', 422);
    payload.variants = lines.map((line, index) => {
      const [rawVolume, rawPrice, rawStock] = line.split('|').map((value) => toEnglishDigits(value).trim());
      const volume = rawVolume.replace(/\s*(ml|میلی[‌\s-]*لیتر)\s*$/i, '').trim();
      const price = Number(rawPrice);
      const stock = Number(rawStock);
      if (!/^\d{1,4}(?:\.\d{1,2})?$/.test(volume)) throw new AppError(`حجم خط ${index + 1} معتبر نیست`, 422);
      if (!Number.isSafeInteger(price) || price < 0 || price > 1_000_000_000_000) throw new AppError(`قیمت خط ${index + 1} معتبر نیست`, 422);
      if (!Number.isSafeInteger(stock) || stock < 0 || stock > 1_000_000) throw new AppError(`موجودی خط ${index + 1} معتبر نیست`, 422);
      const capacity = `${volume} میلی‌لیتر`;
      const previous = (existingProduct?.variants || []).find((entry) => entry.capacity === capacity || entry.title === capacity);
      return {
        sku: previous?.sku || `${payload.sku}-V${String(index + 1).padStart(2, '0')}`,
        title: capacity,
        capacity,
        price,
        stock,
        image: previous?.image || ''
      };
    });
    if (payload.variants.length) {
      payload.stock = payload.variants.reduce((total, variant) => total + variant.stock, 0);
      payload.price = Math.min(...payload.variants.map((variant) => variant.price));
    }
    delete payload.volumeOptions;
  }
  if (Array.isArray(payload.variants)) {
    if (payload.variants.length > 20) throw new AppError('تعداد حجم‌های محصول بیش از حد مجاز است', 422);
    const seenSkus = new Set();
    payload.variants = payload.variants.map((raw, index) => {
      const variant = sanitizeObject(raw || {});
      const sku = String(variant.sku || `${payload.sku}-V${String(index + 1).padStart(2, '0')}`).trim().toUpperCase().slice(0, 80);
      const title = String(variant.capacity || variant.title || '').trim().slice(0, 80);
      const price = Number(variant.price);
      const discountPrice = variant.discountPrice === '' || variant.discountPrice === undefined ? undefined : Number(variant.discountPrice);
      const stock = Number(variant.stock);
      if (!/^[A-Z0-9._-]{3,80}$/.test(sku) || seenSkus.has(sku)) throw new AppError(`شناسه حجم خط ${index + 1} معتبر یا یکتا نیست`, 422);
      if (!title) throw new AppError(`عنوان حجم خط ${index + 1} الزامی است`, 422);
      if (!Number.isSafeInteger(price) || price < 0 || price > 1_000_000_000_000) throw new AppError(`قیمت حجم خط ${index + 1} معتبر نیست`, 422);
      if (discountPrice !== undefined && (!Number.isSafeInteger(discountPrice) || discountPrice < 0 || discountPrice >= price)) throw new AppError(`قیمت تخفیف حجم خط ${index + 1} معتبر نیست`, 422);
      if (!Number.isSafeInteger(stock) || stock < 0 || stock > 1_000_000) throw new AppError(`موجودی حجم خط ${index + 1} معتبر نیست`, 422);
      if (variant.image && !safeHttpUrl(variant.image)) throw new AppError(`تصویر حجم خط ${index + 1} معتبر نیست`, 422);
      seenSkus.add(sku);
      return { sku, title, capacity: title, price, discountPrice, stock, image: variant.image || '' };
    });
    if (payload.variants.length) {
      payload.stock = payload.variants.reduce((total, variant) => total + variant.stock, 0);
      payload.price = Math.min(...payload.variants.map((variant) => variant.price));
    }
  }
  for (const field of ['thumbnail', 'canonicalUrl']) {
    if (payload[field] && !safeHttpUrl(payload[field])) throw new AppError(`${field} باید آدرس امن HTTP/HTTPS یا مسیر داخلی باشد`, 422);
  }
  if (Array.isArray(payload.gallery)) {
    payload.gallery = payload.gallery.map((entry) => {
      if (!entry?.url || !safeHttpUrl(entry.url)) throw new AppError('آدرس تصویر گالری معتبر نیست', 422);
      return entry;
    });
  }
  if (payload.boxes !== undefined) {
    const rawBoxes = Array.isArray(payload.boxes) ? payload.boxes : [];
    if (rawBoxes.length > 12) throw new AppError('حداکثر ۱۲ باکس برای هر محصول قابل ثبت است', 422, { field: 'boxes' });
    const normalizedBoxes = rawBoxes.map((raw, index) => {
      const box = sanitizeObject(raw || {});
      const imageUrl = String(box.imageUrl || '').trim();
      if (!imageUrl || !safeHttpUrl(imageUrl)) {
        throw new AppError(`تصویر باکس شماره ${(index + 1).toLocaleString('fa-IR')} الزامی است`, 422, { field: 'boxes', errorCode: 'MISSING_REQUIRED_FIELDS' });
      }
      const priceNum = Number(box.price ?? 0);
      if (!Number.isFinite(priceNum) || priceNum < 0 || priceNum > 100_000_000_000) {
        throw new AppError(`قیمت باکس شماره ${(index + 1).toLocaleString('fa-IR')} معتبر نیست`, 422, { field: 'boxes', errorCode: 'MISSING_REQUIRED_FIELDS' });
      }
      const rawId = String(box.id || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
      return {
        id: rawId || `box-${crypto.randomBytes(4).toString('hex')}`,
        name: String(box.name || '').trim().slice(0, 120),
        imageUrl,
        price: Math.round(priceNum),
        chargePrice: box.chargePrice === true || box.chargePrice === 'true',
        isDefault: box.isDefault === true || box.isDefault === 'true',
        sortOrder: Number.isFinite(Number(box.sortOrder)) ? Number(box.sortOrder) : index
      };
    });
    if (normalizedBoxes.length) {
      let defaultFound = false;
      for (const box of normalizedBoxes) {
        if (box.isDefault && !defaultFound) defaultFound = true;
        else box.isDefault = false;
      }
      if (!defaultFound) normalizedBoxes[0].isDefault = true;
    }
    payload.boxes = normalizedBoxes;
  }
  return payload;
}
router.get('/csrf', (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  const deviceKey = ensureDeviceKey(req, res);
  const csrfToken = req.csrfToken();
  issueCsrfCookie(res, csrfToken);
  res.json({ csrfToken, deviceKey });
});
router.get('/security/ban-status', asyncHandler(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  const activeBan = req.activeSecurityBan || await findActiveBan(req);
  if (!activeBan) {
    return res.json({ banned: false });
  }
  return res.json({
    banned: true,
    banKey: activeBan.banKey || '',
    isPermanent: Boolean(activeBan.isPermanent),
    strikeNumber: Number(activeBan.strikeNumber || 1),
    banUntil: activeBan.isPermanent ? null : (activeBan.expiresAt ? new Date(activeBan.expiresAt).toISOString() : null),
    supportPath: '/contact'
  });
}));
router.get('/media/:id', asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new AppError('تصویر پیدا نشد', 404);
  const asset = await StoredAsset.findOne({ _id: req.params.id, visibility: 'public' }).select('+data');
  if (!asset?.data) throw new AppError('تصویر پیدا نشد', 404);
  res.set({
    'Content-Type': asset.contentType,
    'Content-Length': String(asset.size),
    'Cache-Control': 'public, max-age=31536000, immutable',
    ETag: `"${asset.hash}"`,
    'X-Content-Type-Options': 'nosniff'
  });
  res.send(asset.data);
}));
router.post('/analytics/click', analyticsClickLimiter, asyncHandler(async (req, res) => {
  await recordClick(AnalyticsEvent, req);
  res.status(204).end();
}));
router.get('/version', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ version: req.app.locals.version || 'local' });
});
router.get('/me', asyncHandler(async (req, res) => {
  if (!req.session.user?.id) {
    return res.json({ user: null });
  }

  const prevSessionUser = req.session.user;
  const user = await User.findById(prevSessionUser.id)
    .select('fullName username mobile email role status banCount hardwareBanActive hardwareBanPermanent hardwareBanUntil mobileVerifiedAt emailVerifiedAt createdAt activeSessions twoFactor.enabled twoFactor.method twoFactor.exempt preferences.appearanceTheme preferences.toastCategories preferences.newsletter.enabled');
  const activeSession = (user?.activeSessions || []).find((entry) => entry.sessionId === req.sessionID);
  const mfaExempt = Boolean(user?.twoFactor?.exempt);
  const mfaEnabled = Boolean(['admin', 'product_manager'].includes(user?.role) && !mfaExempt && user?.twoFactor?.enabled && user.twoFactor.method === 'totp');
  const requestDeviceHash = computeDeviceHash(req);
  const expectedDeviceHash = activeSession?.deviceHash || req.session.deviceHash || '';
  const deviceMismatch = Boolean(expectedDeviceHash && expectedDeviceHash !== requestDeviceHash);
  const activeHardwareBan = Boolean(
    user && user.role !== 'admin' && (
      user.status === 'hardware_banned'
      || (user.hardwareBanActive && (user.hardwareBanPermanent || (user.hardwareBanUntil && new Date(user.hardwareBanUntil).getTime() > Date.now())))
    )
  );
  if (!user || user.status !== 'active' || activeHardwareBan || !activeSession || deviceMismatch || (mfaEnabled && !req.session.mfaVerifiedAt)) {
    if (deviceMismatch && user?._id) {
      await User.updateOne({ _id: user._id }, { $pull: { activeSessions: { sessionId: req.sessionID } } }).catch(() => {});
    }
    req.session.destroy(() => {});
    clearAuthCookies(res);
    return res.json({ user: null, ...(deviceMismatch ? { securityRevoked: true } : {}) });
  }
  req.session.deviceHash = expectedDeviceHash || requestDeviceHash;
  await User.updateOne(
    { _id: user._id, 'activeSessions.sessionId': req.sessionID },
    { $set: { 'activeSessions.$.lastSeenAt': new Date(), 'activeSessions.$.ip': req.ip, 'activeSessions.$.userAgent': req.get('user-agent'), ...(!activeSession.deviceHash ? { 'activeSessions.$.deviceHash': requestDeviceHash } : {}) } }
  ).catch(() => {});

  const accountAgeDays = user.createdAt ? (Date.now() - new Date(user.createdAt).getTime()) / 86400000 : 0;
  const verified = Boolean(user.mobileVerifiedAt || user.emailVerifiedAt);
  const successfulOrders = Number(prevSessionUser.successfulOrders || 0);
  const cleanHistory = Number(user.banCount || 0) === 0;
  const isTrusted = cleanHistory && (
    ['admin', 'product_manager'].includes(user.role)
    || accountAgeDays >= 30
    || (verified && (accountAgeDays >= 14 || successfulOrders >= 1))
  );

  req.session.user = {
    id: String(user._id),
    role: user.role,
    fullName: user.fullName,
    username: user.username || prevSessionUser.username,
    mobile: user.mobile,
    email: user.email,
    createdAt: user.createdAt ? new Date(user.createdAt).toISOString() : (prevSessionUser.createdAt || null),
    accountAgeDays: Math.floor(accountAgeDays),
    verified,
    successfulOrders,
    trusted: isTrusted,
    banCount: Number(user.banCount || 0),
    hardwareBanActive: false,
    mfaEnabled,
    mfaExempt,
    appearanceTheme: user.preferences?.appearanceTheme || 'forest',
    toastCategories: Array.isArray(user.preferences?.toastCategories) ? user.preferences.toastCategories : DEFAULT_TOAST_CATEGORIES,
    newsletterEnabled: user.preferences?.newsletter?.enabled !== false
  };

  return res.json({ user: sessionUserForClient(req.session.user) });
}));

function activeDateWindowFilter(startField = 'startsAt', endField = 'endsAt', now = new Date()) {
  return {
    $and: [
      { $or: [{ [startField]: { $exists: false } }, { [startField]: null }, { [startField]: { $lte: now } }] },
      { $or: [{ [endField]: { $exists: false } }, { [endField]: null }, { [endField]: { $gte: now } }] }
    ]
  };
}

function activeCampaignFilter(now = new Date()) {
  return { active: true, ...activeDateWindowFilter('startsAt', 'endsAt', now) };
}

function prepareCampaignPayload(payload = {}) {
  for (const legacyField of ['title', 'eyebrow', 'text', 'badge', 'visualTitle', 'visualSubtitle']) delete payload[legacyField];
  ['startsAt', 'endsAt'].forEach((field) => {
    if (payload[field] === '') payload[field] = null;
  });
  payload.order = Number(payload.order || 0);
  payload.experimentEnabled = payload.experimentEnabled === true || payload.experimentEnabled === 'true' || payload.experimentEnabled === 'on';
  payload.experimentKey = String(payload.experimentKey || '').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').slice(0, 100);
  payload.experimentVariant = String(payload.experimentVariant || 'A').toUpperCase() === 'B' ? 'B' : 'A';
  payload.experimentWeight = Math.max(1, Math.min(99, Number(payload.experimentWeight || 50)));
  if (payload.experimentEnabled && !payload.experimentKey) throw new AppError('برای آزمون A/B یک شناسه مشترک وارد کنید', 422);
  for (const field of ['goal', 'budget', 'spent', 'targetRevenue']) delete payload[field];
  if (!payload.poster && payload.mobilePoster) payload.poster = payload.mobilePoster;
  if (!payload.poster) throw new AppError('پوستر کمپین را انتخاب کنید', 422);
  payload.mobilePoster = '';
  if (!payload.utmSource) payload.utmSource = 'homepage';
  if (!payload.utmMedium) payload.utmMedium = 'hero';
  const posterSeed = String(payload.poster || '').split('/').pop()?.split('.')[0] || '';
  if (!payload.utmCampaign) payload.utmCampaign = posterSeed || `hero-${Date.now().toString(36)}`;
  if (!payload.utmId) payload.utmId = `cmp-${payload.utmCampaign}`;
  if (!payload.utmContent) payload.utmContent = payload.experimentEnabled
    ? `variant-${payload.experimentVariant.toLowerCase()}`
    : 'hero-poster';
  for (const field of ['utmSource', 'utmMedium', 'utmCampaign', 'utmTerm', 'utmContent', 'utmId']) {
    if (payload[field]) payload[field] = String(payload[field]).trim().toLowerCase().replace(/[\u200c\s]+/g, '-').replace(/-+/g, '-').slice(0, 120);
  }
  for (const field of ['link', 'poster']) {
    if (payload[field] && !safeHttpUrl(payload[field])) throw new AppError(`${field} باید آدرس امن HTTP/HTTPS یا مسیر داخلی باشد`, 422);
  }
}

function checkoutAttribution(session = {}) {
  const source = session.utm || {};
  const first = session.attribution?.firstTouch || source;
  const pick = (value, max = 160) => String(value || '').trim().replace(/[<>]/g, '').slice(0, max);
  return {
    source: pick(source.source || 'direct', 80),
    medium: pick(source.medium || (source.source ? 'referral' : 'none'), 80),
    campaign: pick(source.campaign || 'none', 120),
    term: pick(source.term, 120),
    content: pick(source.content, 120),
    utmId: pick(source.utmId, 120),
    clickId: pick(source.clickId, 160),
    clickIdType: pick(source.clickIdType, 40),
    attributionMethod: pick(source.attributionMethod || 'direct', 40),
    referrerHost: pick(source.referrerHost, 160),
    landingPath: pick(source.landingPath, 500),
    capturedAt: source.at ? new Date(source.at) : new Date(),
    experimentKey: pick(source.experimentKey, 100).toLowerCase(),
    experimentVariant: pick(source.experimentVariant, 10).toUpperCase(),
    firstTouch: {
      source: pick(first.source || 'direct', 80),
      medium: pick(first.medium || (first.source ? 'referral' : 'none'), 80),
      campaign: pick(first.campaign || 'none', 120),
      landingPath: pick(first.landingPath, 500),
      attributionMethod: pick(first.attributionMethod || 'direct', 40),
      referrerHost: pick(first.referrerHost, 160),
      capturedAt: first.at ? new Date(first.at) : new Date()
    }
  };
}

function stableExperimentBucket(sessionId, key) {
  const digest = crypto.createHmac('sha256', env.sessionSecret).update(`${sessionId}:${key}`).digest();
  return digest.readUInt32BE(0) % 100;
}

function selectCampaignExperiments(campaigns, req) {
  const regular = campaigns.filter((campaign) => !campaign.experimentEnabled || !campaign.experimentKey);
  const groups = new Map();
  for (const campaign of campaigns.filter((item) => item.experimentEnabled && item.experimentKey)) {
    const key = String(campaign.experimentKey).toLowerCase();
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(campaign);
  }
  const selected = [];
  for (const [key, variants] of groups) {
    const a = variants.find((item) => item.experimentVariant === 'A') || variants[0];
    const b = variants.find((item) => item.experimentVariant === 'B');
    if (!b) {
      selected.push(a);
      continue;
    }
    const aWeight = Math.max(1, Math.min(99, Number(a.experimentWeight || 50)));
    selected.push(stableExperimentBucket(req.sessionID, key) < aWeight ? a : b);
  }
  return [...regular, ...selected].sort((a, b) => Number(a.order || 0) - Number(b.order || 0));
}

function completeExperimentKeys(campaigns = []) {
  const variantsByKey = new Map();
  for (const campaign of campaigns.filter((item) => item.experimentEnabled && item.experimentKey)) {
    const key = String(campaign.experimentKey).toLowerCase();
    if (!variantsByKey.has(key)) variantsByKey.set(key, new Set());
    variantsByKey.get(key).add(campaign.experimentVariant);
  }
  return new Set([...variantsByKey.entries()].filter(([, variants]) => variants.has('A') && variants.has('B')).map(([key]) => key));
}

function createBroadcastConfirmation(payload) {
  const encoded = Buffer.from(JSON.stringify({ ...payload, expiresAt: Date.now() + 5 * 60 * 1000 })).toString('base64url');
  const signature = crypto.createHmac('sha256', env.sessionSecret).update(encoded).digest('base64url');
  return `${encoded}.${signature}`;
}

function readBroadcastConfirmation(token) {
  const [encoded, signature] = String(token || '').split('.');
  if (!encoded || !signature) throw new AppError('تأیید ارسال معتبر نیست', 400);
  const expected = crypto.createHmac('sha256', env.sessionSecret).update(encoded).digest('base64url');
  if (signature.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) throw new AppError('تأیید ارسال معتبر نیست', 400);
  const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  if (payload.expiresAt < Date.now()) throw new AppError('مهلت تأیید ارسال تمام شده است؛ دوباره پیش‌نمایش بگیرید', 400);
  return payload;
}

router.get('/home', asyncHandler(async (req, res) => {
  const now = new Date();
  const visibleProductFilter = { status: 'active', deletedAt: { $exists: false }, $or: [{ publishAt: { $exists: false } }, { publishAt: { $lte: now } }] };
  // Every mechanism that makes a product cost less right now, expiry included.
  const activeDiscountFilter = { ...visibleProductFilter, ...anyLiveDiscountQuery(now) };

  /* «پیشنهاد ویژه» is fed by «تخفیف ویژه» and by nothing else.

     The general «آفر» also discounts a product, and it is deliberately NOT
     here: the two mechanisms differ in reach rather than in effect, and this
     section is the reach. A product discounted through the site-settings offer
     shows as discounted everywhere and appears in «تخفیف‌دارها»; only a product
     in an activated «تخفیف ویژه» batch appears in this section. */
  const activeFlashFilter = { ...visibleProductFilter, ...liveSpecialDiscountQuery(now) };

  const [banners, campaigns, categories, newestRows, bestSellingRows, discountedRows, flashSaleRows, categoryTreeRows] = await Promise.all([
    HomepageBanner.find({ active: true }).sort('order').limit(5),
    Campaign.find(activeCampaignFilter(now)).sort({ order: 1, createdAt: -1 }).limit(8),
    Category.find({ visible: true, deletedAt: { $exists: false }, $or: [{ parent: { $exists: false } }, { parent: null }] }).sort('order title').limit(8),
    Product.find(visibleProductFilter).sort('-createdAt').limit(5),
    Product.find(visibleProductFilter).sort('-soldCount').limit(5),
    Product.find(activeDiscountFilter).limit(5),
    Product.find(activeFlashFilter).limit(5),
    Category.find({ deletedAt: { $exists: false } }).select('_id parent title order visible')
  ]);
  const visibleTreeRows = visibleCategoryTree(categoryTreeRows);
  const newest = newestRows.map((product) => attachCategoryMetadata(product, visibleTreeRows));
  const bestSelling = bestSellingRows.map((product) => attachCategoryMetadata(product, visibleTreeRows));
  const discounted = discountedRows.map((product) => attachCategoryMetadata(product, visibleTreeRows));
  const flashSale = flashSaleRows.map((product) => attachCategoryMetadata(product, visibleTreeRows));
  const selectedCampaigns = selectCampaignExperiments(campaigns, req);
  const completeExperiments = completeExperimentKeys(campaigns);
  await recordExperimentExposure(AnalyticsEvent, req, selectedCampaigns.filter((campaign) => completeExperiments.has(String(campaign.experimentKey || '').toLowerCase())));
  const payload = { banners, campaigns: selectedCampaigns, categories, newest, bestSelling, discounted, flashSale };
  if (req.query.render === 'html') payload.html = frontendRenderer.renderHomeSections(payload, await productInteractionState(req));
  res.json(payload);
}));


router.get('/events', asyncHandler(async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  const send = (event) => res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  const listener = (event) => {
    const user = req.session?.user;
    if (user?.role === 'admin') return send(event);
    if (event.payload?.audience === 'admin') return;
    if (user?.id && event.payload?.userId === user.id) return send(event);
    const safeEvent = realtime.publicEvent(event);
    if (safeEvent) send(safeEvent);
  };
  realtime.realtimeEvents.on('message', listener);
  res.write('retry: 5000\n\n');
  send({ type: 'ready', payload: {}, at: new Date().toISOString() });
  const heartbeat = setInterval(() => res.write(': heartbeat\n\n'), 25000);
  req.on('close', () => {
    clearInterval(heartbeat);
    realtime.realtimeEvents.off('message', listener);
  });
}));

router.use((req, res, next) => {
  if (req.method === 'GET' && req.session?.user?.id && !req.path.startsWith('/admin')) return authenticatedReadLimiter(req, res, next);
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && !req.path.startsWith('/admin')) {
    return writeLimiter(req, res, () => mutationPacingLimiter(req, res, next));
  }
  next();
});

router.post('/auth/register', authLimiter, [
  body('fullName').isLength({ min: 2 }).withMessage('نام و نام خانوادگی معتبر نیست'),
  body('password').isLength({ min: 8, max: 128 }).withMessage('رمز عبور باید حداقل ۸ کاراکتر باشد'),
  body('username').trim().notEmpty().withMessage('نام کاربری را وارد کنید').bail().matches(USERNAME_PATTERN).withMessage('نام کاربری معتبر نیست'),
  body('email').optional({ checkFalsy: true }).isEmail().withMessage('ایمیل معتبر نیست'),
  body('mobile').custom((value) => Boolean(normalizeIranMobile(value))).withMessage('شماره موبایل معتبر نیست')
], asyncHandler(async (req, res) => {
  ensureValid(req);
  ensureSmsDeliveryConfigured('verify');
  const data = sanitizeObject(req.body);
  const password = String(req.body.password || '');
  const requestedUsername = String(data.username || '').trim().toLowerCase();
  const fullName = String(data.fullName || '').trim().replace(/\s+/g, ' ');
  const fullNameKey = identityNameKey(fullName);
  const mobile = normalizeIranMobile(data.mobile);
  const email = String(data.email || '').trim().toLowerCase();
  const passwordError = passwordPolicyError(password, [requestedUsername, email, mobile]);
  if (passwordError) throw new AppError(passwordError, 422);
  const contactFilters = [
    { mobile },
    { fullNameKey },
    { fullName: legacyFullNamePattern(fullName) },
    ...(requestedUsername ? [{ username: requestedUsername }] : []),
    ...(email ? [{ email }] : [])
  ];
  let user = await User.findOne({ $or: contactFilters }).select('+mobileVerificationCodeHash +mobileVerificationAttempts');
  const isLegacyEmailPending = Boolean(
    user
    && user.status === 'pending_verification'
    && !user.mobile
    && email
    && user.email === email
  );
  if (user && (user.status !== 'pending_verification' || (user.mobile !== mobile && !isLegacyEmailPending))) {
    throw new AppError('نام، نام کاربری، ایمیل یا شماره موبایل قبلاً برای حساب دیگری ثبت شده است', 409);
  }
  if (user?.mobileVerificationSentAt && Date.now() - new Date(user.mobileVerificationSentAt).getTime() < 60 * 1000) {
    throw new AppError('کد تأیید همین حالا ارسال شده است؛ یک دقیقه بعد دوباره تلاش کنید', 429);
  }
  if (!user) {
    user = new User({ mobile, referralCode: referralCode(), status: 'pending_verification' });
  }
  user.fullName = fullName;
  user.fullNameKey = fullNameKey;
  user.username = requestedUsername || user.username || await createAvailableCustomerUsername(User);
  user.mobile = mobile;
  user.email = email || undefined;
  user.passwordHash = await bcrypt.hash(password, 12);
  user.status = 'pending_verification';
  const code = sixDigitCode();
  user.mobileVerificationCodeHash = accountCodeHash('verify-mobile', user._id, code);
  user.mobileVerificationExpiresAt = new Date(Date.now() + 10 * 60 * 1000);
  user.mobileVerificationAttempts = 0;
  await user.save();
  let delivery;
  try {
    delivery = await sendSiteSms('registerOtp', user.mobile, { code });
  } catch (error) {
    user.mobileVerificationCodeHash = undefined;
    user.mobileVerificationExpiresAt = undefined;
    await user.save().catch(() => {});
    throw error;
  }
  user.mobileVerificationSentAt = new Date();
  await user.save();
  res.status(202).json({
    message: 'کد تأیید به شماره موبایل شما فرستاده شد',
    verificationRequired: true,
    mobile: maskMobile(user.mobile),
    debugCode: !env.isProduction && delivery.mocked ? code : undefined
  });
}));

router.post('/auth/register/verify', authLimiter, recoveryIdentityLimiter, [
  body('mobile').custom((value) => Boolean(normalizeIranMobile(value))).withMessage('شماره موبایل معتبر نیست'),
  body('code').custom((value) => /^\d{6}$/.test(normalizeDigits(value))).withMessage('کد تأیید باید ۶ رقم باشد')
], asyncHandler(async (req, res) => {
  ensureValid(req);
  const mobile = normalizeIranMobile(req.body.mobile);
  const code = normalizeDigits(req.body.code);
  const user = await User.findOne({ mobile, status: 'pending_verification' }).select('+mobileVerificationCodeHash +mobileVerificationAttempts');
  if (!user || !user.mobileVerificationCodeHash || !user.mobileVerificationExpiresAt || user.mobileVerificationExpiresAt < new Date()) {
    throw new AppError('کد تأیید معتبر نیست یا زمان آن تمام شده است', 400);
  }
  if (Number(user.mobileVerificationAttempts || 0) >= 5) throw new AppError('تعداد تلاش‌ها زیاد بود؛ کد تازه‌ای بگیرید', 429);
  const suppliedHash = accountCodeHash('verify-mobile', user._id, code);
  if (!sameAccountCodeHash(user.mobileVerificationCodeHash, suppliedHash)) {
    user.mobileVerificationAttempts = Number(user.mobileVerificationAttempts || 0) + 1;
    await user.save();
    throw new AppError('کد تأیید درست نیست', 422);
  }
  user.status = 'active';
  user.mobileVerifiedAt = new Date();
  user.mobileVerificationCodeHash = undefined;
  user.mobileVerificationExpiresAt = undefined;
  user.mobileVerificationAttempts = 0;
  user.mobileVerificationSentAt = undefined;
  await user.save();
  await Wallet.findOneAndUpdate({ user: user._id }, { user: user._id }, { upsert: true, returnDocument: 'after' });
  const sessionUser = await establishSession(req, res, user);
  res.status(201).json({ message: 'شماره موبایل تأیید شد؛ حساب شما آماده است', user: sessionUserForClient(sessionUser) });
}));

router.post('/auth/register/resend', authLimiter, recoveryIdentityLimiter, [
  body('mobile').custom((value) => Boolean(normalizeIranMobile(value))).withMessage('شماره موبایل معتبر نیست')
], asyncHandler(async (req, res) => {
  ensureValid(req);
  ensureSmsDeliveryConfigured('verify');
  const mobile = normalizeIranMobile(req.body.mobile);
  const user = await User.findOne({ mobile, status: 'pending_verification' }).select('+mobileVerificationCodeHash +mobileVerificationAttempts');
  let debugCode;
  if (user) {
    if (user.mobileVerificationSentAt && Date.now() - new Date(user.mobileVerificationSentAt).getTime() < 60 * 1000) {
      throw new AppError('برای ارسال دوباره، یک دقیقه صبر کنید', 429);
    }
    const code = sixDigitCode();
    user.mobileVerificationCodeHash = accountCodeHash('verify-mobile', user._id, code);
    user.mobileVerificationExpiresAt = new Date(Date.now() + 10 * 60 * 1000);
    user.mobileVerificationAttempts = 0;
    await user.save();
    let delivery;
    try {
      delivery = await sendSiteSms('registerOtp', user.mobile, { code });
    } catch (error) {
      user.mobileVerificationCodeHash = undefined;
      user.mobileVerificationExpiresAt = undefined;
      await user.save().catch(() => {});
      throw error;
    }
    user.mobileVerificationSentAt = new Date();
    await user.save();
    if (!env.isProduction && delivery.mocked) debugCode = code;
  }
  res.json({ message: 'اگر ثبت‌نام شما منتظر تأیید باشد، کد تازه به همان شماره فرستاده می‌شود', debugCode });
}));

router.post('/auth/login', authLimiter, authIdentityLimiter, [body('identity').notEmpty().withMessage('شناسه ورود را وارد کنید')], asyncHandler(async (req, res) => {
  ensureValid(req);
  const data = sanitizeObject(req.body);
  const rememberMe = wantsRememberMe(req.body.rememberMe);
  const identity = String(data.identity || '').trim();
  const normalizedIdentity = identity.toLowerCase();
  // Mobile numbers are stored in the one shape normalizeIranMobile() produces,
  // because that is what registration writes. Matching the raw input against
  // that column only worked for people who happened to type it the same way;
  // +989..., 0098..., or a number with spaces or dashes found nothing and came
  // back as "wrong username or password". Normalize the candidate the same way
  // before querying. It returns '' for anything that is not a mobile number, so
  // the clause is dropped rather than matching accounts with no mobile stored.
  const identityMobile = normalizeIranMobile(identity);
  const user = await User.findOne({
    deletedAt: { $exists: false },
    $or: [
      { email: normalizedIdentity },
      ...(identityMobile ? [{ mobile: identityMobile }] : []),
      { username: normalizedIdentity }
    ]
  }).select('+passwordHash +twoFactor.secretEncrypted +twoFactor.recoveryCodeHashes');
  if (!user || !(await bcrypt.compare(String(req.body.password || ''), user.passwordHash))) {
    await LoginFailureLog.create({ identity, ip: req.ip, userAgent: req.get('user-agent'), reason: 'invalid_credentials' });
    await recordFailedLogin(req).catch(() => {});
    throw new AppError('نام کاربری یا رمز عبور نادرست است', 401);
  }
  if (user.status !== 'active') {
    await LoginFailureLog.create({ identity, ip: req.ip, userAgent: req.get('user-agent'), reason: user.status });
    throw new AppError(user.status === 'blocked' ? 'حساب شما مسدود شده است و امکان ورود ندارید.' : 'حساب شما غیرفعال است. برای فعال‌سازی با پشتیبانی تماس بگیرید.', 403);
  }
  if (['admin', 'product_manager'].includes(user.role) && !user.twoFactor?.exempt && user.twoFactor?.enabled && user.twoFactor.method === 'totp') {
    if (!env.mfaEncryptionKey) throw new AppError('سرویس ورود دومرحله‌ای موقتاً در دسترس نیست', 503);
    await regenerateSession(req);
    setSessionPersistence(req, rememberMe);
    req.session.pendingMfa = { userId: String(user._id), expiresAt: Date.now() + 5 * 60 * 1000, rememberMe };
    await saveSession(req);
    return res.status(202).json({ message: 'کد برنامه احراز هویت یا کد بازیابی را وارد کنید', mfaRequired: true });
  }
  const sessionUser = await establishSession(req, res, user, { rememberMe });
  const mfaSetupRequired = env.enforceAdminMfa
    && sessionUser.role === 'admin'
    && !sessionUser.mfaEnabled
    && !sessionUser.mfaExempt;
  const mfaSetupRecommended = ['admin', 'product_manager'].includes(sessionUser.role) && !sessionUser.mfaEnabled && !sessionUser.mfaExempt;
  return res.json({
    message: mfaSetupRequired ? 'ورود انجام شد؛ برای حفاظت از دسترسی مدیریتی، ورود دومرحله‌ای را فعال کنید' : 'ورود با موفقیت انجام شد',
    user: sessionUserForClient(sessionUser),
    mfaSetupRequired,
    mfaSetupRecommended
  });
}));

router.post('/auth/mfa/verify', authLimiter, mfaChallengeLimiter, asyncHandler(async (req, res) => {
  const pending = req.session?.pendingMfa;
  if (!pending?.userId || pending.expiresAt < Date.now()) throw new AppError('درخواست ورود دومرحله‌ای منقضی شده است؛ دوباره وارد شوید', 401);
  const user = await User.findById(pending.userId)
    .select('+twoFactor.secretEncrypted +twoFactor.recoveryCodeHashes');
  if (!user?.twoFactor?.enabled || !user.twoFactor.secretEncrypted) throw new AppError('ورود دومرحله‌ای برای این حساب قابل تأیید نیست', 401);

  const supplied = String(req.body.code || '').trim();
  const result = await verifyTotp({
    encryptedSecret: user.twoFactor.secretEncrypted,
    token: supplied,
    afterTimeStep: user.twoFactor.lastUsedTimeStep
  });
  let recoveryCodeUsed = false;
  let recoveryHash;
  if (!result.valid) {
    recoveryHash = hashRecoveryCode(supplied);
    recoveryCodeUsed = (user.twoFactor.recoveryCodeHashes || []).includes(recoveryHash);
  }
  if (!result.valid && !recoveryCodeUsed) {
    await LoginFailureLog.create({ identity: String(user._id), ip: req.ip, userAgent: req.get('user-agent'), reason: 'invalid_mfa' });
    await recordFailedLogin(req).catch(() => {});
    throw new AppError('کد احراز هویت معتبر نیست', 401);
  }

  if (result.valid) user.twoFactor.lastUsedTimeStep = result.timeStep;
  if (recoveryCodeUsed) user.twoFactor.recoveryCodeHashes = user.twoFactor.recoveryCodeHashes.filter((hash) => hash !== recoveryHash);
  await user.save();
  const sessionUser = await establishSession(req, res, user, { rememberMe: Boolean(pending.rememberMe) });
  return res.json({
    message: recoveryCodeUsed ? 'ورود انجام شد؛ این کد بازیابی دیگر قابل استفاده نیست' : 'ورود دومرحله‌ای با موفقیت انجام شد',
    user: sessionUserForClient(sessionUser),
    recoveryCodeUsed
  });
}));

router.get('/auth/mfa/status', requireAuth, requireRole('admin', 'product_manager'), asyncHandler(async (req, res) => {
  const user = await User.findById(req.session.user.id).select('twoFactor.enabled twoFactor.method twoFactor.exempt');
  return res.json({ enabled: Boolean(!user?.twoFactor?.exempt && user?.twoFactor?.enabled), method: user?.twoFactor?.method || 'none', exempt: Boolean(user?.twoFactor?.exempt), available: Boolean(env.mfaEncryptionKey) });
}));

router.post('/auth/mfa/setup', requireAuth, requireRole('admin', 'product_manager'), authLimiter, asyncHandler(async (req, res) => {
  if (!env.mfaEncryptionKey) throw new AppError('برای فعال‌سازی MFA ابتدا MFA_ENCRYPTION_KEY را در سرور تنظیم کنید', 503);
  const user = await User.findById(req.session.user.id).select('+passwordHash twoFactor.exempt');
  if (!user || !(await bcrypt.compare(String(req.body.password || ''), user.passwordHash))) throw new AppError('رمز عبور فعلی نادرست است', 401);
  const label = user.email || user.mobile || user.username || String(user._id);
  const enrollment = createEnrollment({ issuer: env.appName, label });
  await User.updateOne({ _id: user._id }, {
    $set: {
      'twoFactor.pendingSecretEncrypted': enrollment.encryptedSecret,
      'twoFactor.pendingRecoveryCodeHashes': enrollment.recoveryCodeHashes,
      'twoFactor.enrollmentExpiresAt': new Date(Date.now() + 10 * 60 * 1000)
    }
  });
  const qrDataUrl = await QRCode.toDataURL(enrollment.uri, {
    type: 'image/png',
    width: 280,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: { dark: '#08241cff', light: '#ffffffff' }
  });
  return res.json({
    message: 'کد را در برنامه احراز هویت اضافه و سپس تأیید کنید',
    secret: enrollment.secret,
    uri: enrollment.uri,
    qrDataUrl,
    recoveryCodes: enrollment.recoveryCodes,
    expiresInSeconds: 600
  });
}));

router.post('/auth/mfa/confirm', requireAuth, requireRole('admin', 'product_manager'), authLimiter, asyncHandler(async (req, res) => {
  const user = await User.findById(req.session.user.id)
    .select('+twoFactor.pendingSecretEncrypted +twoFactor.pendingRecoveryCodeHashes');
  if (!user?.twoFactor?.pendingSecretEncrypted || user.twoFactor.enrollmentExpiresAt < new Date()) throw new AppError('درخواست فعال‌سازی MFA منقضی شده است', 400);
  const result = await verifyTotp({ encryptedSecret: user.twoFactor.pendingSecretEncrypted, token: req.body.code });
  if (!result.valid) throw new AppError('کد برنامه احراز هویت معتبر نیست', 400);
  user.twoFactor.enabled = true;
  user.twoFactor.method = 'totp';
  user.twoFactor.exempt = false;
  user.twoFactor.secretEncrypted = user.twoFactor.pendingSecretEncrypted;
  user.twoFactor.recoveryCodeHashes = user.twoFactor.pendingRecoveryCodeHashes;
  user.twoFactor.lastUsedTimeStep = result.timeStep;
  user.twoFactor.pendingSecretEncrypted = undefined;
  user.twoFactor.pendingRecoveryCodeHashes = undefined;
  user.twoFactor.enrollmentExpiresAt = undefined;
  user.activeSessions = (user.activeSessions || []).filter((entry) => entry.sessionId === req.sessionID);
  await user.save();
  req.session.user.mfaEnabled = true;
  req.session.mfaVerifiedAt = new Date().toISOString();
  await saveSession(req);
  return res.json({ message: 'احراز هویت دومرحله‌ای فعال شد' });
}));

router.post('/auth/mfa/disable', requireAuth, requireRole('admin', 'product_manager'), authLimiter, asyncHandler(async (req, res) => {
  const user = await User.findById(req.session.user.id)
    .select('+passwordHash +twoFactor.secretEncrypted +twoFactor.recoveryCodeHashes');
  if (!user?.twoFactor?.enabled) return res.json({ message: 'احراز هویت دومرحله‌ای از قبل غیرفعال است' });
  if (!(await bcrypt.compare(String(req.body.password || ''), user.passwordHash))) throw new AppError('رمز عبور فعلی نادرست است', 401);
  const supplied = String(req.body.code || '').trim();
  const result = await verifyTotp({ encryptedSecret: user.twoFactor.secretEncrypted, token: supplied, afterTimeStep: user.twoFactor.lastUsedTimeStep });
  const recoveryHash = hashRecoveryCode(supplied);
  if (!result.valid && !(user.twoFactor.recoveryCodeHashes || []).includes(recoveryHash)) throw new AppError('کد احراز هویت معتبر نیست', 401);
  user.twoFactor = { enabled: false, method: 'none' };
  user.activeSessions = (user.activeSessions || []).filter((entry) => entry.sessionId === req.sessionID);
  await user.save();
  req.session.user.mfaEnabled = false;
  delete req.session.mfaVerifiedAt;
  await saveSession(req);
  return res.json({ message: 'احراز هویت دومرحله‌ای غیرفعال شد' });
}));

router.post('/auth/logout', requireAuth, (req, res) => {
  const sessionId = req.sessionID;
  const userId = req.session.user.id;

  User.updateOne(
    { _id: userId },
    { $pull: { activeSessions: { sessionId } } }
  ).catch(() => {});

  req.session.destroy(() => {
    clearAuthCookies(res);
    res.json({ message: 'با موفقیت خارج شدید' });
  });
});
router.post('/auth/forgot-password', authLimiter, recoveryIdentityLimiter, asyncHandler(async (req, res) => {
  ensureSmsDeliveryConfigured('verify');
  const mobile = normalizeIranMobile(sanitizeObject(req.body).mobile);
  if (!mobile) throw new AppError('شماره موبایل معتبر وارد کنید', 422);
  const user = await User.findOne({ mobile, status: 'active', deletedAt: { $exists: false } }).select('+resetPasswordTokenHash +resetPasswordAttempts');
  let debugCode;
  if (user) {
    if (user.resetPasswordSentAt && Date.now() - new Date(user.resetPasswordSentAt).getTime() < 60 * 1000) {
      throw new AppError('کد بازیابی همین حالا ارسال شده است؛ یک دقیقه بعد دوباره تلاش کنید', 429);
    }
    const code = sixDigitCode();
    user.resetPasswordTokenHash = accountCodeHash('reset-password', user._id, code);
    user.resetPasswordExpiresAt = new Date(Date.now() + 10 * 60 * 1000);
    user.resetPasswordAttempts = 0;
    await user.save();
    let delivery;
    try {
      delivery = await sendSiteSms('passwordResetOtp', user.mobile, { code });
    } catch (error) {
      user.resetPasswordTokenHash = undefined;
      user.resetPasswordExpiresAt = undefined;
      await user.save().catch(() => {});
      throw error;
    }
    user.resetPasswordSentAt = new Date();
    await user.save();
    if (!env.isProduction && delivery.mocked) debugCode = code;
  }
  res.json({
    message: 'اگر این شماره در چویل ثبت شده باشد، کد بازیابی برایش فرستاده می‌شود',
    resetRequested: true,
    mobile: maskMobile(mobile),
    debugCode
  });
}));
router.post('/auth/reset-password', authLimiter, recoveryIdentityLimiter, [
  body('mobile').custom((value) => Boolean(normalizeIranMobile(value))).withMessage('شماره موبایل معتبر نیست'),
  body('code').custom((value) => /^\d{6}$/.test(normalizeDigits(value))).withMessage('کد بازیابی باید ۶ رقم باشد'),
  body('password').isLength({ min: 8, max: 128 }).withMessage('رمز عبور باید حداقل ۸ کاراکتر باشد')
], asyncHandler(async (req, res) => {
  ensureValid(req);
  const mobile = normalizeIranMobile(req.body.mobile);
  const code = normalizeDigits(req.body.code);
  const user = await User.findOne({ mobile, status: 'active', resetPasswordExpiresAt: { $gt: new Date() } }).select('+passwordHash +resetPasswordTokenHash +resetPasswordAttempts');
  if (!user?.resetPasswordTokenHash) throw new AppError('کد بازیابی معتبر نیست یا زمان آن تمام شده است', 400);
  if (Number(user.resetPasswordAttempts || 0) >= 5) throw new AppError('تعداد تلاش‌ها زیاد بود؛ کد تازه‌ای بگیرید', 429);
  const hash = accountCodeHash('reset-password', user._id, code);
  if (!sameAccountCodeHash(user.resetPasswordTokenHash, hash)) {
    user.resetPasswordAttempts = Number(user.resetPasswordAttempts || 0) + 1;
    await user.save();
    throw new AppError('کد بازیابی درست نیست', 422);
  }
  const passwordError = passwordPolicyError(req.body.password, [user.username, user.email, user.mobile]);
  if (passwordError) throw new AppError(passwordError, 422);
  user.passwordHash = await bcrypt.hash(req.body.password, 12);
  user.resetPasswordTokenHash = undefined;
  user.resetPasswordExpiresAt = undefined;
  user.resetPasswordAttempts = 0;
  user.resetPasswordSentAt = undefined;
  user.activeSessions = [];
  await user.save();
  res.json({ message: 'رمز عبور تغییر کرد؛ حالا می‌توانید وارد شوید', resetComplete: true });
}));

router.get('/settings/public', asyncHandler(async (req, res) => res.json(await StoreSetting.find({ public: true }).select('key value'))));
router.get('/banners', asyncHandler(async (req, res) => {
  const now = new Date();
  res.json(await HomepageBanner.find({ active: true, $and: [{ $or: [{ startsAt: { $exists: false } }, { startsAt: { $lte: now } }] }, { $or: [{ endsAt: { $exists: false } }, { endsAt: { $gte: now } }] }] }).sort('order'));
}));
router.get('/shipping-methods', asyncHandler(async (req, res) => res.json(await ShippingMethod.find({ active: true }).sort('order'))));
router.get('/pages/:slug', asyncHandler(async (req, res) => {
  const page = await ContentPage.findOne({ slug: req.params.slug, status: 'published' });
  if (!page) throw new AppError('صفحه مورد نظر یافت نشد', 404);
  res.json(page);
}));
router.post('/newsletter', requireAuth, asyncHandler(async (req, res) => {
  const data = sanitizeObject(req.body);
  const user = await User.findOne({ _id: req.session.user.id, status: 'active', deletedAt: { $exists: false } })
    .select('email mobile');
  if (!user) throw new AppError('حساب کاربری فعال پیدا نشد', 404);
  const email = String(user.email || '').trim().toLowerCase();
  const mobile = normalizeIranMobile(user.mobile) || '';
  if (!email && !mobile) throw new AppError('برای عضویت، ابتدا اطلاعات تماس حساب را کامل کنید', 422);
  await runMongoUnit(async (session) => {
    await upsertNewsletterSubscription({ userId: user._id, email, mobile, source: data.source || 'homepage', session });
    await User.updateOne(
      { _id: user._id },
      { $set: { 'preferences.newsletter': { enabled: true, email, mobile } } },
      sessionOptions(session)
    );
  });
  res.status(201).json({ message: 'عضویت شما با موفقیت ثبت شد', subscribed: true });
}));
router.get('/newsletter/status', requireAuth, asyncHandler(async (req, res) => {
  const [subscriber, user] = await Promise.all([
    NewsletterSubscriber.findOne({ user: req.session.user.id, status: 'active' }).select('email mobile'),
    User.findById(req.session.user.id).select('email mobile preferences.newsletter')
  ]);
  const enabled = user?.preferences?.newsletter?.enabled !== false;
  res.json({
    subscribed: Boolean(enabled && (subscriber || user?.email || user?.mobile)),
    email: subscriber?.email || user?.preferences?.newsletter?.email || user?.email || '',
    mobile: subscriber?.mobile || user?.preferences?.newsletter?.mobile || user?.mobile || ''
  });
}));
router.get('/search/suggestions', asyncHandler(async (req, res) => {
  const term = String(req.query.q || '').trim().slice(0, 120);
  allowPrivateRevalidation(res, 30);
  const cacheKey = `suggestions:${normalizePersian(term).toLowerCase()}`;
  const result = await cachedPublicRead(cacheKey, 30_000, async () => {
    if (!term) return { products: [], popular: await SearchTerm.find().sort('-count').limit(6).select('term count').lean() };
    const regex = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const [products, categories] = await Promise.all([
      Product.find({ status: 'active', $or: [{ title: regex }, { sku: regex }, { productCode: regex }, { tags: regex }] }).select('title slug thumbnail price discountPrice offer').limit(8).lean(),
      Category.find({ visible: true, title: regex }).select('title slug').limit(5).lean()
    ]);
    return { products, categories };
  });
  res.json(result);
}));
router.post('/contact', supportWriteLimiter, asyncHandler(async (req, res, next) => {
  const supportSetting = await StoreSetting.findOne({ key: 'supportEnabled' }).select('value');
  if (supportSetting && supportSetting.value === false) throw new AppError('پشتیبانی موقتاً در دسترس نیست', 503);
  const active = await activeContactTicket(req);
  if (!active.ticket) return next();
  return res.json({
    message: 'گفت‌وگوی باز قبلی شما نمایش داده شد؛ ابتدا همان تیکت را ببندید',
    ticket: publicContactTicket(active.ticket),
    ticketToken: active.ticketToken
  });
}), attachmentUpload.array('attachments', 3), validateUploadedFiles, [body('fullName').isLength({ min: 2 }).withMessage('نام معتبر نیست'), body('subject').isLength({ min: 2 }).withMessage('موضوع معتبر نیست'), body('message').isLength({ min: 2, max: 3000 }).withMessage('پیام باید بین ۲ تا ۳۰۰۰ کاراکتر باشد')], asyncHandler(async (req, res) => {
  ensureValid(req);
  const activeBan = req.activeSecurityBan || await findActiveBan(req);
  if (activeBan) {
    const quota = await checkBannedSupportQuota(req, activeBan);
    if (!quota.allowed) {
      throw new AppError(`حداکثر ${quota.limit.toLocaleString('fa-IR')} تیکت پشتیبانی در ۲۴ ساعت برای دستگاه محدودشده مجاز است.`, 429);
    }
  }
  const payload = sanitizeObject(req.body);
  const attachments = await uploadedAttachments(req.files, req.session?.user?.id);
  const contactPayload = {
    fullName: payload.fullName,
    email: payload.email || '',
    mobile: payload.mobile || '',
    subject: payload.subject,
    message: payload.message
  };
  const ticketToken = crypto.randomBytes(24).toString('hex');
  const message = await ContactMessage.create({ ...contactPayload, attachments });
  const banContext = activeBan ? {
    banId: activeBan._id && mongoose.isValidObjectId(activeBan._id) ? activeBan._id : undefined,
    banKey: activeBan.banKey,
    deviceHash: activeBan.deviceHash,
    strikeNumber: Number(activeBan.strikeNumber || 1),
    isPermanent: Boolean(activeBan.isPermanent),
    reason: activeBan.reason
  } : undefined;
  const ticket = await SupportTicket.create({
    user: req.session?.user?.id,
    source: 'contact',
    guestName: contactPayload.fullName,
    guestEmail: contactPayload.email,
    guestMobile: contactPayload.mobile,
    subject: contactPayload.subject,
    message: contactPayload.message,
    attachments,
    guestTokenHash: ticketTokenHash(ticketToken),
    ...(banContext ? { banContext, priority: 'high' } : {}),
    status: 'open'
  });
  if (activeBan) recordBannedSupportTicketCreated(activeBan);
  await Notification.create({
    audience: 'admin',
    category: 'tickets',
    title: activeBan ? 'تیکت اعتراض از دستگاه بن‌شده' : 'پیام تماس جدید',
    message: activeBan
      ? `درخواست بررسی از دستگاه محدودشده (${activeBan.isPermanent ? 'بن دائمی' : `نوبت ${activeBan.strikeNumber}`}) با موضوع «${message.subject}» ثبت شد`
      : `پیام جدید با موضوع ${message.subject} ثبت شد`,
    actionUrl: `${env.adminPanelPath}#tickets`,
    resourceType: 'ticket',
    resourceId: String(ticket._id)
  });
  await rememberGuestTicket(req, ticket._id, ticketToken);
  realtime.publishLiveEvent('ticket:update', {
    ticketId: String(ticket._id),
    ...(ticket.user ? { userId: String(ticket.user) } : { audience: 'admin' })
  });
  res.status(201).json({ message: 'گفت‌وگوی پشتیبانی شروع شد', ticket: publicContactTicket(ticket), ticketToken });
}));
router.get('/contact/tickets/active', supportReadLimiter, asyncHandler(async (req, res) => {
  const active = await activeContactTicket(req);
  res.json({ ticket: publicContactTicket(active.ticket), ticketToken: active.ticketToken });
}));
router.get('/contact/tickets/:id', supportReadLimiter, asyncHandler(async (req, res) => {
  const filter = contactTicketAccessFilter(req, req.params.id);
  if (!filter) throw new AppError('گفت‌وگو پیدا نشد یا دسترسی ندارید', 404);
  const ticket = await SupportTicket.findOne(filter).populate('replies.by', 'fullName role');
  if (!ticket) throw new AppError('گفت‌وگو پیدا نشد یا دسترسی ندارید', 404);
  res.json({ ticket: publicContactTicket(ticket) });
}));
router.post('/contact/tickets/:id/replies', supportWriteLimiter, attachmentUpload.array('attachments', 3), validateUploadedFiles, asyncHandler(async (req, res) => {
  const payload = sanitizeObject(req.body);
  const replyMessage = String(payload.message || '').trim();
  const filter = contactTicketAccessFilter(req, req.params.id, { activeOnly: true });
  if (!filter) throw new AppError('گفت‌وگو بسته شده یا پیدا نشد', 404);
  if (!replyMessage && !req.files?.length) throw new AppError('متن پیام یا یک فایل پیوست را ارسال کنید', 422);
  if (replyMessage.length > 3000) throw new AppError('متن پیام نمی‌تواند بیشتر از ۳۰۰۰ کاراکتر باشد', 422);
  const attachments = await uploadedAttachments(req.files, req.session?.user?.id);
  const ticket = await SupportTicket.findOneAndUpdate(
    filter,
    { $push: { replies: { message: replyMessage, role: 'guest', attachments } }, $set: { status: 'open' } },
    { returnDocument: 'after' }
  ).populate('replies.by', 'fullName role');
  if (!ticket) throw new AppError('گفت‌وگو بسته شده یا پیدا نشد', 404);
  await Notification.create({ audience: 'admin', category: 'tickets', title: 'پیام جدید پشتیبانی', message: `پیام جدید در تیکت ${ticket.subject} ثبت شد`, actionUrl: `${env.adminPanelPath}#tickets`, resourceType: 'ticket', resourceId: String(ticket._id) });
  realtime.publishLiveEvent('ticket:update', {
    ticketId: String(ticket._id),
    ...(ticket.user ? { userId: String(ticket.user) } : { audience: 'admin' })
  });
  res.json({ message: 'پیام ارسال شد', ticket });
}));
router.patch('/contact/tickets/:id/close', supportWriteLimiter, asyncHandler(async (req, res) => {
  const filter = contactTicketAccessFilter(req, req.params.id);
  if (!filter) throw new AppError('گفت‌وگو پیدا نشد یا دسترسی ندارید', 404);
  const ticket = await SupportTicket.findOneAndUpdate(
    filter,
    { $set: { status: 'closed', closedAt: new Date(), closedBy: 'user' } },
    { returnDocument: 'after' }
  );
  if (!ticket) throw new AppError('گفت‌وگو پیدا نشد یا دسترسی ندارید', 404);
  if (req.session?.guestTicketTokens) {
    delete req.session.guestTicketTokens[String(ticket._id)];
    await saveSession(req);
  }
  realtime.publishLiveEvent('ticket:update', {
    ticketId: String(req.params.id),
    closed: true,
    ...(ticket.user ? { userId: String(ticket.user) } : { audience: 'admin' })
  });
  res.json({ message: 'گفت‌وگو بسته و از فهرست شما حذف شد', ticket });
}));

router.get('/attachments/:filename', supportReadLimiter, asyncHandler(async (req, res) => {
  const filename = String(req.params.filename || '');
  const isDatabaseAsset = mongoose.isValidObjectId(filename);
  const isLegacyAsset = /^[a-f0-9]{32}\.(?:jpg|png|webp|gif|pdf|txt)$/.test(filename);
  if (!isDatabaseAsset && !isLegacyAsset) throw new AppError('فایل پیدا نشد', 404);
  const ticket = await SupportTicket.findOne({
    $or: [
      { 'attachments.storageKey': filename },
      { 'replies.attachments.storageKey': filename }
    ]
  }).select('user source +guestTokenHash attachments replies.attachments');
  if (!ticket) throw new AppError('فایل پیدا نشد', 404);

  const role = req.session?.user?.role;
  // Product managers have no support-ticket permission. Keeping attachment
  // authorization aligned with the ticket API prevents a direct-file IDOR.
  const isStaff = role === 'admin';
  const isOwner = req.session?.user?.id && String(ticket.user || '') === String(req.session.user.id);
  const suppliedToken = requestTicketToken(req, ticket._id);
  const isGuest = ticket.source === 'contact' && suppliedToken && ticket.guestTokenHash === ticketTokenHash(suppliedToken);
  if (!isStaff && !isOwner && !isGuest) throw new AppError('فایل پیدا نشد', 404);

  const attachments = [...(ticket.attachments || []), ...(ticket.replies || []).flatMap((reply) => reply.attachments || [])];
  const attachment = attachments.find((item) => item.storageKey === filename);
  if (!attachment) throw new AppError('فایل پیدا نشد', 404);

  res.set({
    'Cache-Control': 'private, no-store',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'X-Content-Type-Options': 'nosniff'
  });
  if (isDatabaseAsset) {
    const asset = await StoredAsset.findOne({ _id: filename, visibility: 'private' }).select('+data');
    if (!asset?.data) throw new AppError('فایل پیدا نشد', 404);
    res.set({
      'Content-Type': asset.contentType,
      'Content-Length': String(asset.size),
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(safeDisplayFilename(attachment.name || asset.filename))}`
    });
    return res.send(asset.data);
  }

  const filePath = path.resolve(privateUploadRoot, filename);
  if (!filePath.startsWith(`${privateUploadRoot}${path.sep}`) || !fs.existsSync(filePath)) throw new AppError('فایل پیدا نشد', 404);
  return res.download(filePath, safeDisplayFilename(attachment.name), { dotfiles: 'deny' });
}));
router.get('/categories', asyncHandler(async (req, res) => {
  allowPrivateRevalidation(res, 30);
  const categories = await cachedPublicRead('categories:visible-tree', 30_000, () => (
    Category.find({ deletedAt: { $exists: false } }).sort('order title').select('_id title slug parent order visible').lean()
  ));
  res.json(enrichCategories(visibleCategoryTree(categories)));
}));
router.get('/products', [
  query('page').optional().isInt({ min: 1 }),
  query('minPrice').optional({ values: 'falsy' }).isFloat({ min: 0 }),
  query('maxPrice').optional({ values: 'falsy' }).isFloat({ min: 0 })
], asyncHandler(async (req, res) => {
  ensureValid(req);
  const minPrice = req.query.minPrice ? Number(req.query.minPrice) : null;
  const maxPrice = req.query.maxPrice ? Number(req.query.maxPrice) : null;
  if (minPrice !== null && maxPrice !== null && minPrice > maxPrice) {
    throw new AppError('حداقل قیمت نمی‌تواند از حداکثر قیمت بیشتر باشد', 422);
  }
  const publishFilter = { $or: [{ publishAt: { $exists: false } }, { publishAt: { $lte: new Date() } }] };
  const filter = {
    status: 'active',
    deletedAt: { $exists: false },
    $and: [publishFilter]
  };
  let searchText = '';
  let searchClause = null;
  if (req.query.search) {
    searchText = String(req.query.search).trim().slice(0, 120);
    const alternatives = searchAlternatives(searchText).map((value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const searchRegex = new RegExp(alternatives.join('|'), 'i');
    searchClause = {
      $or: [
        { title: searchRegex },
        { sku: searchRegex },
        { productCode: searchRegex },
        { brandName: searchRegex },
        { tags: searchRegex }
      ]
    };
    filter.$and.push(searchClause);
  }
  if (req.query.category) {
    const requestedCategories = String(req.query.category).split(',').filter((id) => mongoose.isValidObjectId(id));
    const categoryRows = await Category.find({ deletedAt: { $exists: false } }).select('_id parent visible');
    const categories = descendantIds(visibleCategoryTree(categoryRows), requestedCategories);
    if (categories.length) filter.$and.push({ $or: [{ category: { $in: categories } }, { categories: { $in: categories } }] });
  }
  if (req.query.tag) filter.tags = req.query.tag;
  // «فلش»: only the products in a live «تخفیف ویژه». This is what the
  // homepage section's «مشاهده همه» button links to, so it must return exactly
  // the set that section shows.
  if (req.query.flash === 'true') filter.$and.push(liveSpecialDiscountQuery());
  if (req.query.available === 'true') {
    filter.$and.push({ $or: [{ stock: { $gt: 0 } }, { 'variants.stock': { $gt: 0 } }] });
  }
  /* «تخفیف‌دار»: anything actually discounted right now, from either
     mechanism. This used to list neither `offer` nor `specialDiscount` and to
     check no expiry at all, so it matched lapsed sales and missed every live
     «آفر» -- which is why the filter appeared to return nothing. */
  if (req.query.discounted === 'true') filter.$and.push(anyLiveDiscountQuery());
  if (minPrice !== null || maxPrice !== null) {
    const priceRange = {
      ...(minPrice !== null ? { $gte: minPrice } : {}),
      ...(maxPrice !== null ? { $lte: maxPrice } : {})
    };
    filter.$and.push({
      $or: [
        { price: priceRange },
        { discountPrice: priceRange },
        { 'variants.price': priceRange },
        { 'variants.discountPrice': priceRange }
      ]
    });
  }
  const sortMap = { newest: { createdAt: -1 }, cheapest: { price: 1 }, expensive: { price: -1 }, popular: { ratingAverage: -1 }, bestselling: { soldCount: -1 } };
  const page = Number(req.query.page || 1);
  const limit = 12;
  let [items, total, maxPriceProduct, categories] = await Promise.all([
    Product.find(filter).populate('category', 'title slug').sort(sortMap[req.query.sort] || sortMap.newest).skip((page - 1) * limit).limit(limit),
    Product.countDocuments(filter),
    Product.find({ status: 'active', deletedAt: { $exists: false }, $and: [publishFilter] }).sort({ price: -1 }).select('price').limit(1),
    Category.find({ deletedAt: { $exists: false } }).sort('order title').select('title slug parent order visible')
  ]);
  let typoCorrected = false;
  if (searchText && total === 0 && searchClause) {
    const fallbackFilter = { ...filter, $and: filter.$and.filter((clause) => clause !== searchClause) };
    const candidates = await Product.find(fallbackFilter).sort({ soldCount: -1, ratingAverage: -1 }).limit(150);
    items = closestProducts(candidates, searchText, limit);
    total = items.length;
    typoCorrected = items.length > 0;
  }
  if (searchText) {
    await SearchTerm.findOneAndUpdate(
      { term: searchText },
      { $inc: { count: 1, ...(total ? {} : { zeroResultCount: 1 }) }, $set: { lastSearchedAt: new Date(), lastResultCount: total, user: req.session?.user?.id } },
      { upsert: true }
    );
  }
  const visibleCategories = visibleCategoryTree(categories);
  const categoryMetadata = enrichCategories(visibleCategories);
  const productItems = items.map((item) => attachCategoryMetadata(item, visibleCategories));
  const catalogMaxPrice = Number(maxPriceProduct[0]?.price || 0);
  const payload = { items: productItems, total, page, pages: Math.ceil(total / limit), typoCorrected, filters: { minPrice: 0, maxPrice: catalogMaxPrice, categories: categoryMetadata } };
  if (req.query.render === 'html') payload.html = frontendRenderer.productGrid(productItems, { ...(await productInteractionState(req)), catalog: true });
  res.json(payload);
}));
router.get('/products/compare/list', asyncHandler(async (req, res) => {
  const ids = String(req.query.ids || '').split(',').filter(Boolean).slice(0, 4);
  const [products, categoryRows] = await Promise.all([
    Product.find({ _id: { $in: ids }, status: 'active' }).populate('category', 'title slug parent'),
    Category.find({ deletedAt: { $exists: false } }).select('_id parent title order visible')
  ]);
  const categories = visibleCategoryTree(categoryRows);
  res.json(products.map((product) => attachCategoryMetadata(product, categories)));
}));
// The finder's filter fields, generated from the live category tree. The modal
// asks for these when it opens, so renaming or restructuring categories in the
// admin panel changes the questions with no code change.
router.get('/recommendations/filters', recommendationLimiter, asyncHandler(async (req, res) => {
  const categoryDocuments = await Category.find({ deletedAt: { $exists: false } }).select('_id parent title order visible');
  const categories = visibleCategoryTree(categoryDocuments);
  res.json({
    fields: finderFilterFields(categories),
    priorities: [
      { value: 'value', title: 'قیمت و ارزش خرید' },
      { value: 'quality', title: 'امتیاز خریداران' },
      { value: 'popular', title: 'پرفروش‌تر بودن' }
    ]
  });
}));

router.post('/recommendations/quiz', recommendationLimiter, asyncHandler(async (req, res) => {
  const body = sanitizeObject(req.body || {});
  const categoryDocuments = await Category.find({ deletedAt: { $exists: false } }).select('_id parent title order visible');
  const categories = visibleCategoryTree(categoryDocuments);

  // The selection arrives as { rootCategoryId: [chosenCategoryId, ...] }.
  // resolveFinderSelection drops anything that is not in the tree or is not
  // under the root it was submitted with, so the body cannot widen the search
  // past what the category structure actually allows.
  const rawSelection = body.categories && typeof body.categories === 'object' && !Array.isArray(body.categories)
    ? body.categories
    : {};
  const selectionGroups = resolveFinderSelection(categories, rawSelection);

  const budget = Math.max(0, Math.min(1_000_000_000_000, Number(body.budget || 0)));
  const priority = FINDER_PRIORITIES.includes(String(body.priority)) ? String(body.priority) : 'value';
  const wantsGiftBundle = ['true', true, 'on', '1'].includes(body.giftBundle);

  const filter = {
    status: 'active',
    deletedAt: { $exists: false },
    $and: [
      { $or: [{ publishAt: { $exists: false } }, { publishAt: { $lte: new Date() } }] },
      // The same availability test the catalog uses. A product whose variants
      // carry the stock has a top-level `stock` that does not track them, so
      // testing only that field hides variant products from the finder.
      { $or: [{ stock: { $gt: 0 } }, { 'variants.stock': { $gt: 0 } }] }
    ]
  };

  // One clause per field: a product must sit inside every selected branch (AND
  // across fields), and any of the options within a field satisfies it (OR
  // within a field, which is what the $in does).
  for (const group of selectionGroups) {
    const ids = [...group.allowed];
    filter.$and.push({ $or: [{ category: { $in: ids } }, { categories: { $in: ids } }] });
  }

  const candidateDocuments = await Product.find(filter)
    .populate('category', 'title')
    .sort({ soldCount: -1, ratingAverage: -1 })
    .limit(400);
  const candidates = candidateDocuments.map((product) => attachCategoryMetadata(product, categories));

  // The budget is applied here rather than in the query: activePrice() accounts
  // for an active offer or flash sale, so a product listed above budget can
  // still be inside it once the discount applies.
  const ranked = rankPerfumes(candidates, { budget, priority }, frontendRenderer.activePrice, 12, { selectionGroups });

  let matches = ranked.slice(0, 8);
  let bundleTotal = 0;
  if (wantsGiftBundle) {
    const bundle = buildGiftBundle(ranked, budget, frontendRenderer.activePrice);
    matches = bundle.matches;
    bundleTotal = bundle.total;
  }

  const items = matches.map((item) => item.product);

  // An empty result is reported as empty. Nothing popular or random is
  // substituted -- a customer who asked for a specific branch under a specific
  // budget is not helped by being shown something else without being told.
  let message;
  if (items.length) {
    message = wantsGiftBundle
      ? `پک ${items.length.toLocaleString('fa-IR')} تکه با جمع ${bundleTotal.toLocaleString('fa-IR')} تومان آماده شد.`
      : `${items.length.toLocaleString('fa-IR')} محصول با این معیارها پیدا شد.`;
  } else if (wantsGiftBundle) {
    message = budget > 0
      ? 'با این بودجه و این معیارها نمی‌شود پکی از دو محصول ساخت. بودجه را بیشتر کنید یا معیارها را تغییر دهید.'
      : 'برای ساخت پک هدیه، حداکثر بودجه را وارد کنید.';
  } else {
    message = 'با این معیارها محصولی پیدا نشد. معیارها را تغییر دهید و دوباره امتحان کنید.';
  }

  let savedProfile = false;
  if (req.session?.user?.id) {
    // What the customer picked, kept for next time. The old profile stored the
    // five keyword dimensions; it now stores the category ids they chose plus a
    // readable label built from the same selection.
    const selectedIds = Object.values(rawSelection)
      .flatMap((value) => (Array.isArray(value) ? value : [value]))
      .map((value) => String(value || ''))
      .filter((value) => mongoose.isValidObjectId(value))
      .slice(0, 40);
    const index = buildCategoryIndex(categories);
    const interest = selectedIds
      .map((id) => index.byId.get(id)?.title)
      .filter(Boolean)
      .slice(0, 4)
      .join('، ');
    await User.updateOne({ _id: req.session.user.id }, { $set: {
      'preferences.fragranceProfile.categoryIds': selectedIds,
      'preferences.fragranceProfile.interest': interest,
      'preferences.fragranceProfile.priority': priority,
      'preferences.fragranceProfile.budget': budget,
      'preferences.fragranceProfile.recommendedProducts': items.map((item) => item._id),
      'preferences.fragranceProfile.updatedAt': new Date()
    } });
    savedProfile = true;
  }

  res.json({
    items,
    matches: matches.map(({ product, match }) => ({ productId: product._id, ...match })),
    message,
    savedProfile,
    giftBundle: wantsGiftBundle,
    bundleTotal,
    html: frontendRenderer.renderPerfumeRecommendations(matches, await productInteractionState(req))
  });
}));
router.get('/products/:id/smart-bundle', asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new AppError('محصول پیدا نشد', 404);
  const product = await Product.findOne({ _id: req.params.id, status: 'active', stock: { $gt: 0 }, deletedAt: { $exists: false } }).populate('category', 'title');
  if (!product) throw new AppError('محصول پیدا نشد', 404);
  if (product.variants?.length) return res.json({ items: [], html: '' });
  const categoryIds = [product.category?._id, ...(product.categories || [])].filter(Boolean);
  const relationClauses = [
    ...(categoryIds.length ? [{ category: { $in: categoryIds } }, { categories: { $in: categoryIds } }] : []),
    ...((product.tags || []).length ? [{ tags: { $in: product.tags } }] : [])
  ];
  const bundleFilter = { _id: { $ne: product._id }, status: 'active', stock: { $gt: 0 }, 'variants.0': { $exists: false }, deletedAt: { $exists: false } };
  if (relationClauses.length) bundleFilter.$or = relationClauses;
  const candidates = await Product.find(bundleFilter).sort({ ratingAverage: -1, soldCount: -1 }).limit(20);
  const extras = candidates.slice(0, 2);
  if (!extras.length) return res.json({ items: [], html: '' });
  const items = [product, ...extras];
  const subtotal = items.reduce((sum, item) => sum + Number(frontendRenderer.activePrice(item) || 0), 0);
  res.json({ items, subtotal, finalAmount: subtotal, html: frontendRenderer.renderSmartBundle(items, { subtotal, finalAmount: subtotal }) });
}));
router.get('/products/:id/purchase-options', asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new AppError('محصول پیدا نشد', 404);
  const product = await Product.findOne({
    _id: req.params.id,
    status: 'active',
    deletedAt: { $exists: false },
    $or: [{ publishAt: { $exists: false } }, { publishAt: { $lte: new Date() } }]
  }).select('title slug price thumbnail variants');
  if (!product) throw new AppError('محصول پیدا نشد', 404);
  if (!product.variants?.length) {
    return res.json({
      product: { id: product._id, title: product.title, slug: product.slug, thumbnail: product.thumbnail },
      options: []
    });
  }
  const options = product.variants.map((variant) => ({
    sku: variant.sku,
    title: variant.capacity || variant.title || variant.sku,
    price: effectivePrice(product, variant),
    stock: Number(variant.stock || 0),
    image: variant.image || product.thumbnail || '/img-placeholder.svg'
  }));
  return res.json({
    product: { id: product._id, title: product.title, slug: product.slug, thumbnail: product.thumbnail },
    options,
    defaultSku: options.filter((option) => option.stock > 0).length === 1
      ? options.find((option) => option.stock > 0).sku
      : ''
  });
}));

function discussionDisplayName(user) {
  const fullName = String(user?.fullName || '').trim();
  if (fullName) return fullName;
  const userId = String(user?._id || user || 'chavil');
  const suffix = (parseInt(crypto.createHash('sha1').update(userId).digest('hex').slice(0, 8), 16) % 9000) + 1000;
  return `کاربر چویل ${suffix.toLocaleString('fa-IR', { useGrouping: false })}`;
}

function discussionActionUrl(product, entryId) {
  return `/product/${encodeURIComponent(product.slug)}#discussion-${entryId}`;
}

async function productDiscussionPayload(req, productId, reviewDocuments = null) {
  const rows = await ProductQuestion.find({ product: productId, status: { $ne: 'rejected' } })
    .populate('user', 'fullName role')
    .populate('answeredBy', 'fullName role')
    .sort('createdAt');
  const authorIds = [...new Set(rows.map((row) => String(row.user?._id || row.user || '')).filter(mongoose.isValidObjectId))];
  const [buyerUserIds, productReviews] = await Promise.all([
    authorIds.length ? Order.distinct('user', {
      user: { $in: authorIds },
      paymentStatus: 'success',
      status: { $nin: ['canceled', 'refunded'] },
      deletedAt: { $exists: false },
      'items.product': productId
    }) : Promise.resolve([]),
    Array.isArray(reviewDocuments)
      ? Promise.resolve(reviewDocuments)
      : (authorIds.length ? Review.find({ product: productId, user: { $in: authorIds } }).select('user rating').lean() : Promise.resolve([]))
  ]);
  const buyerIds = new Set(buyerUserIds.map(String));
  const ratingMap = new Map();
  for (const rev of productReviews) {
    const uid = String(rev.user?._id || rev.user || '');
    if (uid && Number(rev.rating) >= 1 && Number(rev.rating) <= 5) ratingMap.set(uid, Number(rev.rating));
  }
  return serializeDiscussions(rows, {
    actorId: String(req.session?.user?.id || ''),
    actorIsAdmin: req.session?.user?.role === 'admin',
    displayName: discussionDisplayName,
    isBuyer: (userId) => buyerIds.has(userId),
    ratingByUser: (userId) => ratingMap.get(userId) || null
  });
}

router.get('/products/:slug', asyncHandler(async (req, res) => {
  const productDocument = await Product.findOne({ slug: req.params.slug, status: 'active', deletedAt: { $exists: false }, $or: [{ publishAt: { $exists: false } }, { publishAt: { $lte: new Date() } }] }).populate('category', 'title slug parent');
  if (!productDocument) throw new AppError('محصول یافت نشد', 404);
  const categoryDocuments = await Category.find({ deletedAt: { $exists: false } }).select('_id parent title order visible');
  const categories = visibleCategoryTree(categoryDocuments);
  const product = attachCategoryMetadata(productDocument, categories);
  const reviewDocuments = await Review.find({ product: product._id }).populate('user', 'fullName').sort('-createdAt').lean();
  // The «خریدار» badge is a claim about a real purchase, so it is established
  // here rather than assumed from the review existing. Every review written
  // from now on is delivery-gated and carries its order, but rows that predate
  // that rule must not be allowed to wear the badge on trust -- so the answer
  // comes from the orders collection either way, in one indexed query for the
  // whole page rather than one per review.
  const reviewerIds = [...new Set(reviewDocuments.map((row) => String(row.user?._id || '')).filter(Boolean))];
  const verifiedBuyers = reviewerIds.length
    ? new Set((await Order.find({
      user: { $in: reviewerIds },
      paymentStatus: 'success',
      status: 'delivered',
      'items.product': product._id,
      deletedAt: { $exists: false }
    }).select('user').lean()).map((row) => String(row.user)))
    : new Set();
  // Projected rather than spread. A review document also carries the order it
  // was written against, and that id has no business on a public product page:
  // every route that takes one is scoped to its own owner's session, so it
  // grants nothing, but publishing one stranger's order id to every visitor is
  // exposure with no purpose. Only what the page draws is sent.
  const reviews = reviewDocuments.map((row) => ({
    _id: row._id,
    rating: row.rating,
    comment: row.comment,
    adminReply: row.adminReply,
    createdAt: row.createdAt,
    user: { fullName: row.user?.fullName || '' },
    verifiedBuyer: verifiedBuyers.has(String(row.user?._id || ''))
  }));

  // What this visitor may do about reviewing, decided on the server. The client
  // uses it only to choose what to offer; the write route checks again.
  const viewerId = req.session?.user?.id;
  const canReview = viewerId ? Boolean(await purchasedOrderForProduct(viewerId, product._id)) : false;
  const myReview = viewerId
    ? await Review.findOne({ user: viewerId, product: product._id }).select('rating comment').lean()
    : null;
  await Product.updateOne({ _id: product._id }, { $inc: { viewCount: 1 } }).catch(() => {});
  const discussions = await productDiscussionPayload(req, product._id, reviewDocuments);
  const relatedCategories = [...new Set((product.categoryPaths || []).flatMap((path) => path.ids.length > 1 ? path.ids.slice(1) : path.ids))];
  const relatedDocuments = relatedCategories.length
    ? await Product.find({ $or: [{ category: { $in: relatedCategories } }, { categories: { $in: relatedCategories } }], _id: { $ne: product._id }, status: 'active', deletedAt: { $exists: false } }).limit(20)
    : [];
  const productCategorySet = new Set(relatedCategories);
  const related = relatedDocuments
    .map((item) => attachCategoryMetadata(item, categories))
    .sort((a, b) => {
      const score = (item) => [...new Set((item.categoryPaths || []).flatMap((path) => path.ids.length > 1 ? path.ids.slice(1) : path.ids))].filter((id) => productCategorySet.has(id)).length;
      return score(b) - score(a) || Number(b.ratingAverage || 0) - Number(a.ratingAverage || 0);
    })
    .slice(0, 4);
  const similarDocuments = await Product.find({ tags: { $in: product.tags || [] }, _id: { $ne: product._id }, status: 'active' }).limit(4);
  const similar = similarDocuments.map((item) => attachCategoryMetadata(item, categories));
  const payload = { product, reviews, discussions, related, similar, canReview, myReview };
  if (req.query.render === 'html') payload.html = frontendRenderer.renderProductDetail(payload, await productInteractionState(req));
  res.json(payload);
}));
/* --------------------------------------------------------------------------
 * Ratings and reviews.
 *
 * One rule decides who may rate a product: they must have an order containing
 * it that actually reached the customer. Paying is not enough -- an order can
 * be paid for and still be sitting in a warehouse, and a rating from someone
 * who has not smelled the thing is worth nothing to the next shopper.
 *
 * "Reached the customer" is the order's `delivered` status, which is set by
 * exactly two routes: an admin moving the order on, and the customer's own
 * «دریافت مرسوله» confirmation. Both funnel through the same status, so this
 * one check covers both without knowing about either.
 *
 * It is deliberately a single helper rather than a condition repeated at each
 * write. There were two review routes once, and only one of them required
 * delivery: POST /products/:id/reviews asked for `paymentStatus: 'success'`
 * alone, so anyone who had paid could rate a product they had not received yet.
 * The two have since been merged into one route, but the helper stays -- it is
 * also what the product page asks to decide whether to draw the form at all,
 * and having the answer come from one place is what keeps what the page offers
 * and what the route accepts in agreement.
 * -------------------------------------------------------------------------- */

/**
 * The delivered order that entitles this person to review this product, or
 * null. Returns the order so the review can record which purchase backs it --
 * that link is what makes the «خریدار» badge on the product page a statement of
 * fact rather than decoration.
 */
async function deliveredOrderForProduct(userId, productId) {
  if (!mongoose.isValidObjectId(productId)) return null;
  return Order.findOne({
    user: userId,
    paymentStatus: 'success',
    status: 'delivered',
    'items.product': productId,
    deletedAt: { $exists: false }
  }).select('_id').sort('-deliveredAt').lean();
}

async function purchasedOrderForProduct(userId, productId) {
  if (!mongoose.isValidObjectId(productId)) return null;
  return Order.findOne({
    user: userId,
    paymentStatus: 'success',
    status: { $nin: ['canceled', 'refunded'] },
    'items.product': productId,
    deletedAt: { $exists: false }
  }).select('_id').sort('-createdAt').lean();
}

const REVIEW_NOT_DELIVERED = 'ثبت نظر فقط برای کالایی ممکن است که خریده‌اید و آن را تحویل گرفته‌اید.';

/**
 * Recompute a product's public rating from its reviews.
 *
 * `ratingAverage` and `ratingCount` existed on the Product model and were read
 * in four places -- catalogue sorting, the recommender, related-product
 * ordering and the SEO structured data -- but nothing ever wrote them, so every
 * real product reported zero forever and the seed data was the only thing that
 * looked rated.
 *
 * Every review counts, because every review is public: the delivery gate is the
 * only thing standing between a person and a published rating, so the number
 * and the list a visitor reads are the same set by construction. This used to
 * filter on `status: 'approved'`, which meant a product's average silently
 * lagged behind its own reviews for as long as nobody pressed the button.
 *
 * The rating filter still skips any review document predating the field, so old
 * rows are simply unrated rather than dragging the average to zero.
 */
async function recomputeProductRating(productId) {
  if (!mongoose.isValidObjectId(productId)) return { ratingAverage: 0, ratingCount: 0 };
  const [summary] = await Review.aggregate([
    {
      $match: {
        product: new mongoose.Types.ObjectId(String(productId)),
        rating: { $gte: 1, $lte: 5 }
      }
    },
    { $group: { _id: null, count: { $sum: 1 }, average: { $avg: '$rating' } } }
  ]);
  const ratingCount = Number(summary?.count || 0);
  // One decimal is what the page shows; storing more would make the stored
  // value and the printed one disagree.
  const ratingAverage = ratingCount ? Math.round(Number(summary.average) * 10) / 10 : 0;
  await Product.updateOne({ _id: productId }, { $set: { ratingAverage, ratingCount } }).catch(() => {});
  return { ratingAverage, ratingCount };
}

router.post('/products/:id/reviews', requireAuth, [body('rating').isInt({ min: 1, max: 5 }).withMessage('امتیاز معتبر نیست'), body('comment').optional({ checkFalsy: true }).isLength({ max: 1200 }).withMessage('متن نظر بیش از حد طولانی است')], asyncHandler(async (req, res) => {
  ensureValid(req);
  if (!mongoose.isValidObjectId(req.params.id)) throw new AppError('محصول معتبر نیست', 422);
  // Delivery, not payment. This used to accept anyone whose order had been paid
  // for, which let a customer rate a bottle still in transit.
  const order = await deliveredOrderForProduct(req.session.user.id, req.params.id);
  if (!order) throw new AppError(REVIEW_NOT_DELIVERED, 403);
  // Upsert on (user, product): a second purchase of the same perfume updates
  // the review the person already left rather than stacking another one, so a
  // product cannot be rated twice by the same account. The unique index on that
  // pair is what enforces it; this is the path that respects it.
  await Review.findOneAndUpdate(
    { user: req.session.user.id, product: req.params.id },
    {
      $set: {
        order: order._id,
        rating: Number(req.body.rating),
        comment: String(sanitizeObject(req.body).comment || '').slice(0, 1200)
      }
    },
    { upsert: true, returnDocument: 'after', runValidators: true }
  );
  // Published immediately, so the average moves with it in the same request.
  const rating = await recomputeProductRating(req.params.id);
  // The admin is told a review landed, not asked to act on one. The link goes
  // to the product page, where the review is already readable.
  await Notification.create({ audience: 'admin', category: 'products', title: 'نظر جدید محصول', message: 'یک خریدار برای محصولی نظر ثبت کرد', actionUrl: `${env.adminPanelPath}#reviews`, resourceType: 'product', resourceId: String(req.params.id) });
  realtime.publishLiveEvent('content:update', { resource: 'products' });
  res.status(201).json({ message: 'نظر شما ثبت شد و روی صفحه محصول نمایش داده می‌شود', ...rating });
}));
router.post('/products/:id/discussions', requireAuth, [
  body('message').isLength({ min: 3, max: 1000 }).withMessage('متن نظر یا پرسش معتبر نیست'),
  body('rating').optional({ checkFalsy: true }).isInt({ min: 1, max: 5 }).withMessage('امتیاز معتبر نیست')
], asyncHandler(async (req, res) => {
  ensureValid(req);
  if (!mongoose.isValidObjectId(req.params.id)) throw new AppError('محصول معتبر نیست', 422);
  const product = await Product.findOne({ _id: req.params.id, status: 'active', deletedAt: { $exists: false } }).select('title slug');
  if (!product) throw new AppError('محصول پیدا نشد', 404);
  const data = sanitizeObject(req.body);
  const isQuestion = data.isQuestion === true || data.isQuestion === 'true' || data.isQuestion === 'on' || data.isQuestion === '1';
  const rawRating = data.rating !== undefined && data.rating !== '' && data.rating !== null ? Number(data.rating) : null;
  let validatedRating;
  let ratingSummaryResult = null;
  if (rawRating !== null) {
    if (!Number.isInteger(rawRating) || rawRating < 1 || rawRating > 5) throw new AppError('امتیاز باید بین ۱ تا ۵ ستاره باشد', 422);
    const purchaseOrder = await purchasedOrderForProduct(req.session.user.id, product._id);
    if (!purchaseOrder) throw new AppError('ثبت امتیاز فقط برای خریداران این محصول امکان‌پذیر است', 403);
    validatedRating = rawRating;
    await Review.findOneAndUpdate(
      { user: req.session.user.id, product: product._id },
      {
        $set: {
          order: purchaseOrder._id,
          rating: validatedRating,
          comment: String(data.message || '').slice(0, 1200)
        }
      },
      { upsert: true, returnDocument: 'after', runValidators: true }
    );
    ratingSummaryResult = await recomputeProductRating(product._id);
  }
  const entry = await ProductQuestion.create({
    user: req.session.user.id,
    product: product._id,
    question: data.message,
    isQuestion,
    ...(validatedRating ? { rating: validatedRating } : {}),
    status: 'published'
  });
  const actionUrl = discussionActionUrl(product, entry._id);
  if (isQuestion) {
    const notification = await Notification.create({
      audience: 'admin',
      category: 'products',
      title: 'پرسش جدید درباره محصول',
      message: `یک پرسش درباره «${product.title}» ثبت شد.`,
      actionUrl,
      resourceType: 'product',
      resourceId: String(product._id)
    });
    realtime.publishLiveEvent('notification:update', { audience: 'admin', notificationId: String(notification._id) });
  }
  realtime.publishLiveEvent('content:update', { resource: 'product-discussions', resourceId: String(product._id) });
  if (ratingSummaryResult) realtime.publishLiveEvent('content:update', { resource: 'products' });
  res.status(201).json({
    message: validatedRating ? 'نظر و امتیاز شما ثبت شد' : (isQuestion ? 'پرسش شما ثبت شد' : 'پیام شما ثبت شد'),
    entryId: String(entry._id),
    actionUrl,
    ...(ratingSummaryResult || {})
  });
}));

router.post('/products/:product/discussions/:parent/replies', requireAuth, [body('message').isLength({ min: 2, max: 1000 }).withMessage('متن پاسخ معتبر نیست')], asyncHandler(async (req, res) => {
  ensureValid(req);
  if (!mongoose.isValidObjectId(req.params.product) || !mongoose.isValidObjectId(req.params.parent)) throw new AppError('پیام معتبر نیست', 422);
  const [product, parent] = await Promise.all([
    Product.findOne({ _id: req.params.product, status: 'active', deletedAt: { $exists: false } }).select('title slug'),
    ProductQuestion.findOne({ _id: req.params.parent, product: req.params.product, deletedAt: { $exists: false }, status: { $ne: 'rejected' } }).populate('user', 'fullName role')
  ]);
  if (!product || !parent) throw new AppError('نظر یا پرسش پیدا نشد', 404);
  const entry = await ProductQuestion.create({
    user: req.session.user.id,
    product: product._id,
    parent: parent._id,
    root: parent.root || parent._id,
    question: sanitizeObject(req.body).message,
    isQuestion: false,
    status: 'published'
  });
  const actionUrl = discussionActionUrl(product, entry._id);
  const parentUserId = String(parent.user?._id || parent.user || '');
  const actorId = String(req.session.user.id);
  if (parentUserId && parentUserId !== actorId && parent.user?.role !== 'admin') {
    const notification = await Notification.create({
      user: parentUserId,
      audience: 'user',
      category: 'products',
      title: 'پاسخ جدید به پیام شما',
      message: `به پیام شما درباره «${product.title}» پاسخ داده شد.`,
      actionUrl,
      resourceType: 'product',
      resourceId: String(product._id)
    });
    realtime.publishLiveEvent('notification:update', { userId: parentUserId, notificationId: String(notification._id) });
  }
  if (req.session.user.role !== 'admin') {
    const notification = await Notification.create({
      audience: 'admin',
      category: 'products',
      title: 'پاسخ جدید در نظرات محصول',
      message: `یک پاسخ جدید درباره «${product.title}» ثبت شد.`,
      actionUrl,
      resourceType: 'product',
      resourceId: String(product._id)
    });
    realtime.publishLiveEvent('notification:update', { audience: 'admin', notificationId: String(notification._id) });
  }
  realtime.publishLiveEvent('content:update', { resource: 'product-discussions', resourceId: String(product._id) });
  res.status(201).json({ message: 'پاسخ ثبت شد', entryId: String(entry._id), actionUrl });
}));

router.delete('/products/:product/discussions/:entry', requireAuth, asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.product) || !mongoose.isValidObjectId(req.params.entry)) throw new AppError('پیام معتبر نیست', 422);
  const entry = await ProductQuestion.findOne({ _id: req.params.entry, product: req.params.product, deletedAt: { $exists: false } });
  if (!entry) throw new AppError('پیام پیدا نشد', 404);
  const isAdmin = req.session.user.role === 'admin';
  const isAuthor = String(entry.user) === String(req.session.user.id);
  if (!isAdmin && !isAuthor) throw new AppError('اجازه حذف این پیام را ندارید', 403);
  entry.deletedAt = new Date();
  entry.deletedBy = req.session.user.id;
  // Only moderation of someone else's comment leaves the author-facing notice.
  entry.removedByAdmin = isAdmin && !isAuthor;
  await entry.save();
  if (entry.removedByAdmin) {
    await AdminLog.create({
      admin: req.session.user.id,
      action: 'discussion.remove',
      entity: 'ProductQuestion',
      entityId: String(entry._id),
      metadata: { product: String(req.params.product), author: String(entry.user) }
    }).catch(() => {});
  }
  realtime.publishLiveEvent('content:update', { resource: 'product-discussions', resourceId: String(req.params.product) });
  res.json({ message: 'پیام حذف شد' });
}));

router.get('/admin/products/:id/preview', requireAuth, requireRole('admin', 'product_manager'), asyncHandler(async (req, res) => {
  const product = await Product.findById(req.params.id).populate('category', 'title slug');
  if (!product) throw new AppError('محصول یافت نشد', 404);
  res.json({ product, preview: true });
}));
router.post('/products/:id/back-in-stock', requireAuth, asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new AppError('محصول معتبر نیست', 422);
  const product = await Product.findOne({ _id: req.params.id, status: 'active', deletedAt: { $exists: false } });
  if (!product) throw new AppError('محصول پیدا نشد', 404);
  const variantSku = String(req.body.variantSku || '').trim();
  const variant = variantSku ? product.variants.find((item) => item.sku === variantSku) : null;
  if (product.variants?.length && !variantSku) throw new AppError('حجم موردنظر را انتخاب کنید', 422);
  if (variantSku && !variant) throw new AppError('حجم انتخاب‌شده معتبر نیست', 422);
  if (Number(variant ? variant.stock : product.stock) > 0) throw new AppError('این گزینه همین حالا موجود است', 409);
  await StockNotification.findOneAndUpdate(
    { user: req.session.user.id, product: req.params.id, variantSku },
    { $set: { user: req.session.user.id, product: req.params.id, variantSku }, $unset: { notifiedAt: '' } },
    { upsert: true, returnDocument: 'after' }
  );
  res.json({ message: 'درخواست اطلاع‌رسانی موجود شدن کالا ثبت شد' });
}));
router.get('/cart', requireAuth, asyncHandler(async (req, res) => {
  const [cart, checkoutSetting] = await Promise.all([
    Cart.findOne({ user: req.session.user.id }).populate('items.product').populate('savedForLater.product'),
    StoreSetting.findOne({ key: 'checkoutEnabled' }).select('value').lean()
  ]);
  const checkoutEnabled = !(checkoutSetting && checkoutSetting.value === false);
  if (!cart) return res.json(req.query.render === 'html' ? { checkoutEnabled, html: frontendRenderer.renderCart({ checkoutEnabled }) } : { checkoutEnabled, items: [], savedForLater: [] });
  let summary = null;
  let summaryError = '';
  if (cart.items?.length) {
    const freeShippingMinimum = await numericStoreSetting('freeShippingMinimum', 1500000);
    try {
      summary = await calculateCart(cart.items, cart.couponCode, { userId: req.session.user.id, freeShippingMinimum });
    } catch (error) {
      const available = (cart.items || []).filter((item) => {
        const product = item.product;
        if (!product) return false;
        const variant = item.variantSku ? (product.variants || []).find((entry) => entry.sku === item.variantSku) : null;
        if (item.variantSku && !variant) return false;
        const stock = Number(variant ? variant.stock : product.stock || 0);
        return stock >= Number(item.quantity || 1);
      });
      if (available.length && available.length < cart.items.length) {
        summary = await calculateCart(available, cart.couponCode, { userId: req.session.user.id, freeShippingMinimum })
          .catch(() => null);
      }
      if (!summary) {
        summaryError = error.isOperational ? error.message : 'محاسبه مبلغ سبد خرید ممکن نشد؛ دوباره تلاش کنید';
      }
    }
  }
  const payload = { ...cart.toObject(), summary, summaryError, checkoutEnabled };
  if (req.query.render === 'html') payload.html = frontendRenderer.renderCart(payload);
  res.json(payload);
}));
router.post('/cart', requireAuth, [body('quantity').optional().isInt({ min: 1, max: 99 }).withMessage('تعداد معتبر نیست')], asyncHandler(async (req, res) => {
  ensureValid(req);
  if (!mongoose.isValidObjectId(req.body.product)) throw new AppError('محصول معتبر نیست', 422);
  const product = await Product.findOne({
    _id: req.body.product,
    status: 'active',
    deletedAt: { $exists: false },
    $or: [{ publishAt: { $exists: false } }, { publishAt: { $lte: new Date() } }]
  });
  if (!product) throw new AppError('محصول یافت نشد', 404);
  const quantity = Number(req.body.quantity || 1);
  if (product.variants?.length && !req.body.variantSku) throw new AppError('ابتدا حجم محصول را انتخاب کنید', 422);
  const variant = req.body.variantSku ? product.variants.find((entry) => entry.sku === req.body.variantSku) : null;
  if (req.body.variantSku && !variant) throw new AppError('حجم انتخاب‌شده معتبر نیست', 422);
  const availableStock = Number(variant ? variant.stock : product.stock);
  const cart = await Cart.findOne({ user: req.session.user.id }) || await Cart.create({ user: req.session.user.id, items: [] });
  const existing = cart.items.find((item) => String(item.product) === String(product._id) && String(item.variantSku || '') === String(req.body.variantSku || ''));
  const nextQuantity = Number(existing?.quantity || 0) + quantity;
  if (availableStock < nextQuantity) throw new AppError(`حداکثر ${availableStock.toLocaleString('fa-IR')} عدد از این گزینه موجود است`, 409);
  if (nextQuantity > 99) throw new AppError('حداکثر تعداد مجاز برای هر گزینه ۹۹ عدد است', 422);
  if (existing) existing.quantity = nextQuantity;
  else cart.items.push({ product: product._id, variantSku: req.body.variantSku, quantity });
  resetCartRecovery(cart);
  await cart.save();
  realtime.publishLiveEvent('cart:update', { userId: req.session.user.id });
  res.json({ message: 'محصول به سبد خرید اضافه شد', cart, quantity: nextQuantity });
}));
router.patch('/cart/:product', requireAuth, [
  body('quantity').isInt({ min: 1, max: 99 }).withMessage('تعداد معتبر نیست')
], asyncHandler(async (req, res) => {
  ensureValid(req);
  if (!mongoose.isValidObjectId(req.params.product)) throw new AppError('محصول معتبر نیست', 422);
  const variantSku = String(req.body.variantSku || '').trim();
  const quantity = Number(req.body.quantity);
  const product = await Product.findOne({
    _id: req.params.product,
    status: 'active',
    deletedAt: { $exists: false },
    $or: [{ publishAt: { $exists: false } }, { publishAt: { $lte: new Date() } }]
  });
  if (!product) throw new AppError('محصول در دسترس نیست', 404);
  if (product.variants?.length && !variantSku) throw new AppError('حجم محصول مشخص نیست', 422);
  const variant = variantSku ? product.variants.find((entry) => entry.sku === variantSku) : null;
  if (variantSku && !variant) throw new AppError('حجم انتخاب‌شده دیگر در دسترس نیست', 409);
  const availableStock = Number(variant ? variant.stock : product.stock);
  if (quantity > availableStock) throw new AppError(`حداکثر ${availableStock.toLocaleString('fa-IR')} عدد از این گزینه موجود است`, 409);
  const cart = await Cart.findOne({ user: req.session.user.id });
  if (!cart) throw new AppError('سبد خرید پیدا نشد', 404);
  const item = cart.items.find((entry) => (
    String(entry.product) === String(product._id)
    && String(entry.variantSku || '') === variantSku
  ));
  if (!item) throw new AppError('این گزینه در سبد خرید وجود ندارد', 404);
  item.quantity = quantity;
  resetCartRecovery(cart);
  await cart.save();
  realtime.publishLiveEvent('cart:update', { userId: req.session.user.id });
  res.json({ message: 'تعداد محصول به‌روزرسانی شد', quantity });
}));
router.post('/cart/bundle', requireAuth, asyncHandler(async (req, res) => {
  const ids = [...new Set((Array.isArray(req.body.productIds) ? req.body.productIds : []).map(String))].slice(0, 4);
  if (ids.length < 2 || ids.some((id) => !mongoose.isValidObjectId(id))) throw new AppError('پک پیشنهادی معتبر نیست', 422);
  const products = await Product.find({ _id: { $in: ids }, status: 'active', stock: { $gt: 0 }, deletedAt: { $exists: false } });
  if (products.length !== ids.length) throw new AppError('موجودی یکی از محصولات پک تغییر کرده است', 409);
  const cart = await Cart.findOne({ user: req.session.user.id }) || new Cart({ user: req.session.user.id, items: [] });
  for (const product of products) {
    const availableVariants = (product.variants || [])
      .filter((variant) => Number(variant.stock || 0) > 0)
      .sort((a, b) => effectivePrice(product, a) - effectivePrice(product, b));
    if (product.variants?.length && !availableVariants.length) throw new AppError('یکی از حجم‌های پک دیگر موجود نیست', 409);
    const variantSku = availableVariants[0]?.sku || '';
    const existing = cart.items.find((item) => String(item.product) === String(product._id) && String(item.variantSku || '') === variantSku);
    const available = Number(availableVariants[0]?.stock ?? product.stock);
    if (existing) existing.quantity = Math.min(available, 99, existing.quantity + 1);
    else cart.items.push({ product: product._id, variantSku, quantity: 1 });
  }
  resetCartRecovery(cart);
  await cart.save();
  realtime.publishLiveEvent('cart:update', { userId: req.session.user.id });
  res.json({ message: 'محصولات پک به سبد خرید اضافه شدند', cart });
}));
router.post('/cart/coupon', requireAuth, asyncHandler(async (req, res) => {
  const couponCode = String(sanitizeObject(req.body).couponCode || '').trim();
  if (!couponCode) throw new AppError('کد تخفیف را وارد کنید', 422);
  if (couponCode.length > 80) throw new AppError('کد تخفیف بیش از حد طولانی است', 422);
  const cart = await Cart.findOneAndUpdate({ user: req.session.user.id }, { couponCode }, { returnDocument: 'after', upsert: true });
  const freeShippingMinimum = await numericStoreSetting('freeShippingMinimum', 1500000);
  const calc = await calculateCart(cart.items, cart.couponCode, { userId: req.session.user.id, freeShippingMinimum });
  const message = calc.couponStatus === 'applied' ? 'کد تخفیف اعمال شد' : (calc.couponMessage || 'کد تخفیف نامعتبر است');
  if (calc.couponStatus !== 'applied') await Cart.updateOne({ user: req.session.user.id }, { $unset: { couponCode: '' } });
  realtime.publishLiveEvent('cart:update', { userId: req.session.user.id });
  res.json({ message, summary: calc });
}));
router.post('/cart/save-for-later', requireAuth, asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.body.product)) throw new AppError('محصول معتبر نیست', 422);
  const variantSku = String(req.body.variantSku || '').trim();
  const cart = await Cart.findOne({ user: req.session.user.id });
  if (!cart) throw new AppError('سبد خرید پیدا نشد', 404);
  const itemIndex = cart.items.findIndex((item) => (
    String(item.product) === String(req.body.product)
    && String(item.variantSku || '') === variantSku
  ));
  if (itemIndex < 0) throw new AppError('این گزینه در سبد خرید وجود ندارد', 404);
  cart.items.splice(itemIndex, 1);
  if (!cart.savedForLater.some((item) => String(item.product) === String(req.body.product) && String(item.variantSku || '') === variantSku)) {
    cart.savedForLater.push({ product: req.body.product, variantSku });
  }
  resetCartRecovery(cart);
  await cart.save();
  realtime.publishLiveEvent('cart:update', { userId: req.session.user.id });
  res.json({ message: 'محصول برای خرید بعدی ذخیره شد' });
}));
router.post('/cart/move-to-cart', requireAuth, asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.body.product)) throw new AppError('محصول معتبر نیست', 422);
  const variantSku = String(req.body.variantSku || '').trim();
  const product = await Product.findOne({
    _id: req.body.product,
    status: 'active',
    deletedAt: { $exists: false },
    $or: [{ publishAt: { $exists: false } }, { publishAt: { $lte: new Date() } }]
  });
  if (!product) throw new AppError('محصول دیگر در دسترس نیست', 404);
  if (product.variants?.length && !variantSku) throw new AppError('حجم محصول مشخص نیست', 422);
  const variant = variantSku ? product.variants.find((item) => item.sku === variantSku) : null;
  if (variantSku && !variant) throw new AppError('حجم انتخاب‌شده دیگر در دسترس نیست', 409);
  if (Number(variant ? variant.stock : product.stock) < 1) throw new AppError('این گزینه فعلاً موجود نیست', 409);
  const cart = await Cart.findOne({ user: req.session.user.id });
  if (!cart) throw new AppError('سبد خرید پیدا نشد', 404);
  const savedIndex = cart.savedForLater.findIndex((item) => (
    String(item.product) === String(product._id)
    && String(item.variantSku || '') === variantSku
  ));
  if (savedIndex < 0) throw new AppError('این گزینه در خریدهای بعدی وجود ندارد', 404);
  cart.savedForLater.splice(savedIndex, 1);
  const existing = cart.items.find((item) => String(item.product) === String(product._id) && String(item.variantSku || '') === variantSku);
  if (existing) existing.quantity = Math.min(Number(variant ? variant.stock : product.stock), 99, Number(existing.quantity || 0) + 1);
  else cart.items.push({ product: product._id, variantSku, quantity: 1 });
  resetCartRecovery(cart);
  await cart.save();
  realtime.publishLiveEvent('cart:update', { userId: req.session.user.id });
  res.json({ message: 'محصول به سبد خرید منتقل شد' });
}));
router.delete('/cart/:product', requireAuth, asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.product)) throw new AppError('محصول معتبر نیست', 422);
  const variantSku = String(req.query.variantSku || '').trim();
  const cart = await Cart.findOne({ user: req.session.user.id });
  let productStillInCart = false;
  if (cart) {
    const beforeCount = cart.items.length;
    cart.items = cart.items.filter((item) => !(
      String(item.product) === String(req.params.product)
      && String(item.variantSku || '') === variantSku
    ));
    if (cart.items.length === beforeCount) throw new AppError('این گزینه در سبد خرید وجود ندارد', 404);
    if (cart.items.length) resetCartRecovery(cart);
    else cart.recovery = { stage: 0, recoveredAt: new Date() };
    productStillInCart = cart.items.some((item) => String(item.product) === String(req.params.product));
    await cart.save();
  }
  realtime.publishLiveEvent('cart:update', { userId: req.session.user.id });
  res.json({ message: 'محصول از سبد خرید حذف شد', productStillInCart });
}));

async function applySuccessfulOrderPayment(payment, session) {
  const order = await sessionQuery(Order.findOne({ _id: payment.order, paymentStatus: { $ne: 'success' } }), session);
  if (!order) return;
  const hasLiveReservation = Boolean(order.stockReservedAt && !order.stockReleasedAt);
  for (const item of order.items) {
    if (hasLiveReservation) {
      await Product.updateOne({ _id: item.product }, { $inc: { soldCount: item.quantity } }, sessionOptions(session));
      continue;
    }
    // No live reservation to consume, so the stock is taken now instead.
    const movement = stockMovement(item, -1);
    const updated = await Product.updateOne(
      movement.filter,
      { ...movement.update, $inc: { ...movement.update.$inc, soldCount: item.quantity } },
      sessionOptions(session, movement.options)
    );
    if (!updated.modifiedCount) throw new AppError(`موجودی ${item.title} کافی نیست`, 409);
  }
  order.paymentStatus = 'success';
  order.status = 'paid';
  order.paidAt = new Date();
  order.stockReservationExpiresAt = undefined;
  await order.save(sessionOptions(session));
  const cart = await sessionQuery(Cart.findOne({ user: order.user }), session);
  if (cart) {
    cart.items = (cart.savedForLater || []).map((item) => ({ product: item.product, variantSku: item.variantSku, quantity: item.quantity || 1 }));
    cart.savedForLater = [];
    cart.couponCode = undefined;
    cart.recovery = { stage: 0, recoveredAt: new Date() };
    await cart.save(sessionOptions(session));
  }
}

async function reserveOrderStock(order, session) {
  const reservedItems = [];
  try {
    for (const item of order.items) {
      // One atomic conditional update per line. The stock condition lives in
      // the filter, so two shoppers racing for the last unit cannot both match:
      // whoever loses gets modifiedCount 0 and is told the stock just went.
      const movement = stockMovement(item, -1);
      const updated = await Product.updateOne(
        { ...movement.filter, status: 'active', deletedAt: { $exists: false } },
        movement.update,
        sessionOptions(session, movement.options)
      );
      if (!updated.modifiedCount) throw new AppError(`موجودی ${item.title} در همین لحظه تمام شد؛ سبد را به‌روز کنید`, 409);
      reservedItems.push(item);
    }
  } catch (error) {
    if (!session && reservedItems.length) await restoreReservedOrderStock({ items: reservedItems }, undefined);
    throw error;
  }
  order.stockReservedAt = new Date();
  order.stockReleasedAt = undefined;
  order.stockReservationExpiresAt = new Date(Date.now() + env.checkoutReservationMinutes * 60 * 1000);
  await order.save(sessionOptions(session));
}

async function restoreReservedOrderStock(order, session) {
  for (const item of order.items || []) {
    const movement = stockMovement(item, 1);
    const restored = await Product.updateOne(movement.filter, movement.update, sessionOptions(session, movement.options));
    if (!restored.modifiedCount) throw new AppError('آزادسازی رزرو موجودی ناموفق بود', 500);
  }
}

async function reserveOrderCoupon(order, couponId, session) {
  if (!couponId) return;
  const coupon = await sessionQuery(DiscountCode.findOne({ _id: couponId, active: true }), session);
  if (!coupon || (coupon.expiresAt && coupon.expiresAt <= new Date())) {
    throw new AppError('ظرفیت کد تخفیف در همین لحظه تکمیل شد؛ مبلغ سفارش را دوباره بررسی کنید', 409);
  }
  const usage = coupon.usedBy?.find((entry) => String(entry.user) === String(order.user));
  const globalLimitFilter = coupon.usageLimit
    ? { usedCount: { $lt: Number(coupon.usageLimit) } }
    : {};
  const perUserLimit = Number(coupon.perUserUsageLimit || 1);
  const commonFilter = {
    _id: coupon._id,
    active: true,
    ...globalLimitFilter,
    $or: [{ expiresAt: { $exists: false } }, { expiresAt: null }, { expiresAt: { $gt: new Date() } }]
  };
  const reserved = usage
    ? await DiscountCode.findOneAndUpdate(
      { ...commonFilter, usedBy: { $elemMatch: { user: order.user, count: { $lt: perUserLimit } } } },
      { $inc: { usedCount: 1, 'usedBy.$.count': 1 } },
      sessionOptions(session, { returnDocument: 'after' })
    )
    : await DiscountCode.findOneAndUpdate(
      { ...commonFilter, usedBy: { $not: { $elemMatch: { user: order.user } } } },
      { $inc: { usedCount: 1 }, $push: { usedBy: { user: order.user, count: 1 } } },
      sessionOptions(session, { returnDocument: 'after' })
    );
  if (!reserved) throw new AppError('ظرفیت کد تخفیف در همین لحظه تکمیل شد؛ مبلغ سفارش را دوباره بررسی کنید', 409);
  order.couponReservedAt = new Date();
  order.couponReleasedAt = undefined;
  await order.save(sessionOptions(session));
}

async function restoreReservedOrderCoupon(order, session) {
  if (!order.coupon || !order.couponReservedAt || order.couponReleasedAt) return;
  const coupon = await DiscountCode.findOneAndUpdate(
    { _id: order.coupon, usedCount: { $gt: 0 }, usedBy: { $elemMatch: { user: order.user, count: { $gt: 0 } } } },
    { $inc: { usedCount: -1, 'usedBy.$.count': -1 } },
    sessionOptions(session, { returnDocument: 'after' })
  );
  if (coupon) {
    await DiscountCode.updateOne(
      { _id: coupon._id },
      { $pull: { usedBy: { user: order.user, count: { $lte: 0 } } } },
      sessionOptions(session)
    );
  }
  order.couponReleasedAt = new Date();
  await order.save(sessionOptions(session));
}

async function reserveWalletFunds({ walletId, userId, amount, orderId }, session) {
  if (amount <= 0) return null;
  const walletBefore = await Wallet.findOneAndUpdate(
    { _id: walletId, user: userId, balance: { $gte: amount } },
    { $inc: { balance: -amount } },
    sessionOptions(session, { new: false })
  );
  if (!walletBefore) throw new AppError('موجودی کیف پول برای این سفارش کافی نیست', 409);
  const [transaction] = await WalletTransaction.create([{
    user: userId,
    wallet: walletId,
    type: 'purchase',
    amount: -amount,
    balanceBefore: walletBefore.balance,
    balanceAfter: walletBefore.balance - amount,
    status: 'pending',
    referenceId: String(orderId),
    operationKey: `wallet:purchase:${orderId}`,
    description: 'رزرو کیف پول برای پرداخت سفارش'
  }], sessionOptions(session));
  return transaction;
}

async function finalizeWalletPurchase(orderId, session, description = 'پرداخت سفارش با کیف پول تکمیل شد') {
  return WalletTransaction.findOneAndUpdate(
    { referenceId: String(orderId), type: 'purchase', status: 'pending' },
    { $set: { status: 'success', description } },
    sessionOptions(session, { returnDocument: 'after' })
  );
}

async function applyWalletDeposit(payment, session) {
  const operationKey = `wallet:deposit:${payment._id}`;
  const existing = await sessionQuery(WalletTransaction.findOne({ operationKey }), session);
  if (existing?.status === 'success') return existing;
  const wallet = await Wallet.findOneAndUpdate(
    { user: payment.user },
    { $setOnInsert: { user: payment.user, balance: 0 } },
    sessionOptions(session, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true })
  );
  const walletBefore = await Wallet.findOneAndUpdate(
    { _id: wallet._id },
    { $inc: { balance: payment.amount } },
    sessionOptions(session, { new: false })
  );
  if (!walletBefore) throw new AppError('کیف پول برای ثبت شارژ پیدا نشد', 500);
  try {
    const [transaction] = await WalletTransaction.create([{
      user: payment.user,
      wallet: wallet._id,
      type: 'deposit',
      amount: payment.amount,
      balanceBefore: walletBefore.balance,
      balanceAfter: walletBefore.balance + payment.amount,
      status: 'success',
      referenceId: String(payment._id),
      operationKey,
      description: 'شارژ کیف پول از زرین‌پال'
    }], sessionOptions(session));
    return transaction;
  } catch (error) {
    if (!session) {
      await Wallet.updateOne(
        { _id: wallet._id, balance: walletBefore.balance + payment.amount },
        { $inc: { balance: -payment.amount } }
      ).catch(() => {});
    }
    throw error;
  }
}

/**
 * Win the right to raise one admin alert about one payment.
 *
 * Returns true exactly once per payment per alert kind, to whichever caller
 * gets there first; every later attempt matches nothing and returns false. The
 * same claim-by-timestamp pattern as the shipping SMS: the condition and the
 * write are a single atomic update, so two concurrent verifications cannot both
 * believe they are the first.
 *
 * This exists because verification is re-run from four places -- the gateway
 * callback, «پرداخت مجدد», the customer's reconcile button, and the reservation
 * sweep on its sixty-second timer -- and each run re-observes the same unhappy
 * state. Without a claim, one failed payment paged the admin once a minute for
 * as long as it stayed unresolved.
 */
async function claimPaymentAdminAlert(paymentId, kind) {
  const field = `adminAlerts.${kind}`;
  const result = await Payment.updateOne(
    { _id: paymentId, [field]: { $exists: false } },
    { $currentDate: { [field]: true } }
  ).catch(() => null);
  return Number(result?.modifiedCount ?? result?.nModified ?? 0) > 0;
}

/**
 * Cancelled by whom, and does it count as a real order?
 *
 * Both stamps go on at the moment of cancellation and are never moved. The
 * archive sweeps read them: `canceledAt` starts the same thirty-day clock a
 * delivered order gets, while `abandonedAt` marks the narrower case of a
 * checkout that expired without anyone ever paying for it -- never completed,
 * never genuinely cancelled by a person -- which is retired on its own, much
 * shorter clock. A reason that is not an expiry leaves `abandonedAt` unset, so
 * an admin cancelling a real order can never have it swept early.
 */
function cancellationStamps(reason) {
  const expired = String(reason || '') === 'reservation_expired';
  return { canceledAt: true, ...(expired ? { abandonedAt: true } : {}) };
}

async function releaseWalletReservation(orderId, reason) {
  const terminalPaymentStatus = String(reason || '').includes('cancelled') ? 'cancelled' : 'failed';
  const stamps = cancellationStamps(reason);
  return runMongoUnit(async (session) => {
    let released = false;
      const reservedOrder = await sessionQuery(Order.findOneAndUpdate(
        { _id: orderId, paymentStatus: 'pending', stockReservedAt: { $exists: true }, stockReleasedAt: { $exists: false } },
        { $currentDate: stamps, $set: { stockReleasedAt: new Date(), status: 'canceled', paymentStatus: terminalPaymentStatus } },
        { returnDocument: 'after' }
      ), session);
      if (reservedOrder) {
        await restoreReservedOrderStock(reservedOrder, session);
        await restoreReservedOrderCoupon(reservedOrder, session);
        released = true;
      }
      const transaction = await sessionQuery(WalletTransaction.findOne({
        referenceId: String(orderId),
        type: 'purchase',
        status: 'pending'
      }), session);
      if (transaction) {
        await Wallet.updateOne({ _id: transaction.wallet }, { $inc: { balance: Math.abs(transaction.amount) } }, sessionOptions(session));
        transaction.status = 'failed';
        transaction.description = `رزرو کیف پول آزاد شد: ${String(reason || 'payment_failed').slice(0, 80)}`;
        await transaction.save(sessionOptions(session));
        released = true;
      }
      // Only reachable when the branch above matched nothing -- it leaves the
      // order non-pending -- so this cannot re-stamp an already cancelled order.
      await Order.updateOne(
        { _id: orderId, paymentStatus: 'pending' },
        { $currentDate: stamps, $set: { status: 'canceled', paymentStatus: terminalPaymentStatus } },
        sessionOptions(session)
      );
    return released;
  });
}


/**
 * Keep the address book in step with what was actually typed at checkout.
 *
 * Someone who types a new address into checkout has told the shop where they
 * live; asking them to type it a second time in their settings to have it
 * remembered is asking twice for the same thing. This puts it in the book so
 * /checkout/prefill offers it next time.
 *
 * What it must not do is fill the book with near-copies. Picking a saved
 * address at checkout sends its own fields straight back, so the common case is
 * a payload that already matches a row exactly -- and that case writes nothing.
 * Comparison is on the fields that identify a place (who, which phone, where),
 * whitespace-folded, because "خیابان  ولیعصر" and "خیابان ولیعصر" are one
 * address typed twice, not two addresses.
 *
 * Never throws: an order that has been paid for must not fail over bookkeeping.
 */
const ADDRESS_IDENTITY_FIELDS = ['receiverName', 'mobile', 'province', 'city', 'postalCode', 'line'];

function addressFingerprint(address = {}) {
  return ADDRESS_IDENTITY_FIELDS
    .map((field) => String(address[field] || '').replace(/\s+/g, ' ').trim().toLowerCase())
    .join('|');
}

async function rememberCheckoutAddress(userId, payload) {
  try {
    const saved = await Address.find({ user: userId }).lean();
    const incoming = addressFingerprint(payload);
    const match = saved.find((row) => addressFingerprint(row) === incoming);
    if (match) {
      // Already known. Touch it so it sorts to the front of the prefill, and
      // leave everything else -- including the title the customer gave it.
      await Address.updateOne({ _id: match._id }, { $set: { updatedAt: new Date() } });
      return { stored: false, reason: 'already-saved' };
    }
    // The book is capped at ten by POST /addresses, and the cap holds here too.
    // A full book is not a reason to fail a checkout, so this simply stops.
    if (saved.length >= 10) return { stored: false, reason: 'book-full' };
    const address = await Address.create({
      user: userId,
      title: String(payload.city || '').trim() || 'نشانی من',
      receiverName: payload.receiverName,
      mobile: payload.mobile,
      province: payload.province,
      city: payload.city,
      postalCode: payload.postalCode,
      line: payload.line,
      // The first address someone saves is the one to offer by default; a later
      // one does not quietly demote the choice they already made.
      isDefault: saved.length === 0
    });
    return { stored: true, addressId: String(address._id) };
  } catch {
    return { stored: false, reason: 'failed' };
  }
}

router.get('/checkout/prefill', requireAuth, asyncHandler(async (req, res) => {
  const [user, address, cart] = await Promise.all([
    User.findById(req.session.user.id).select('fullName mobile email preferences'),
    Address.findOne({ user: req.session.user.id }).sort('-isDefault -updatedAt'),
    Cart.findOne({ user: req.session.user.id }).select('couponCode')
  ]);
  res.json({
    user,
    address: { ...(address?.toObject?.() || {}), ...(user?.preferences?.checkout?.toObject?.() || user?.preferences?.checkout || {}) },
    paymentMethod: user?.preferences?.defaultPaymentMethod || 'zarinpal',
    couponCode: cart?.couponCode || '',
    checkoutEnabled: ((await StoreSetting.findOne({ key: 'checkoutEnabled' }).select('value').lean())?.value) !== false,
    // How long the stock is held once the order is placed, so the confirmation
    // step can tell the customer before they commit.
    reservationMinutes: env.checkoutReservationMinutes
  });
}));

/**
 * Price a prospective order without placing it.
 *
 * The confirmation step used to show the cart's own summary, which knew nothing
 * about the discount code typed on the checkout form or the shipping method
 * picked next to it -- so the customer confirmed one number and was charged
 * another. This recomputes both from the same code path checkout uses, and
 * writes nothing.
 */
router.post('/checkout/quote', requireAuth, asyncHandler(async (req, res) => {
  const checkoutSetting = await StoreSetting.findOne({ key: 'checkoutEnabled' }).select('value').lean();
  if (checkoutSetting && checkoutSetting.value === false) {
    throw new AppError('عملیات ناموفق بود', 503, { errorCode: 'ORDERING_DISABLED' });
  }
  const cart = await Cart.findOne({ user: req.session.user.id });
  if (!cart?.items?.length) throw new AppError('سبد خرید شما خالی است', 422, { errorCode: 'EMPTY_CART' });
  const body = sanitizeObject(req.body);
  const freeShippingSetting = await StoreSetting.findOne({ key: 'freeShippingMinimum' }).select('value');
  const requestedShipping = String(body.shippingMethod || '').trim();
  const shippingMethodId = mongoose.isValidObjectId(requestedShipping) ? requestedShipping : undefined;
  const calc = await calculateCart(cart.items, body.discountCode || cart.couponCode, {
    userId: req.session.user.id,
    shippingMethodId,
    boxSelections: body.boxSelections,
    freeShippingMinimum: Number(freeShippingSetting?.value ?? 1500000)
  });
  res.json({
    subtotal: calc.subtotal,
    discountTotal: calc.discountTotal,
    boxTotal: calc.boxTotal || 0,
    goodsTotal: calc.goodsTotal,
    items: (calc.items || []).map((entry) => ({
      product: String(entry.product),
      variantSku: entry.variantSku || '',
      price: entry.price || 0,
      boxId: entry.boxId || '',
      boxName: entry.boxName || '',
      boxImageUrl: entry.boxImageUrl || '',
      boxUnitPrice: entry.boxUnitPrice || 0,
      boxTotalPrice: entry.boxTotalPrice || 0
    })),
    // Only quote shipping once a method has actually been chosen; otherwise the
    // customer is shown a price for a service they have not selected.
    shippingChosen: Boolean(shippingMethodId),
    shippingCost: shippingMethodId ? calc.shippingCost : null,
    shippingMethodTitle: shippingMethodId ? (calc.shippingMethod?.title || '') : '',
    finalAmount: shippingMethodId ? calc.finalAmount : (calc.goodsTotal + (calc.boxTotal || 0)),
    couponStatus: calc.couponStatus,
    couponMessage: calc.couponMessage
  });
}));

router.post('/checkout', requireAuth, checkoutLimiter, paymentLimiter, asyncHandler(async (req, res) => {
  const [checkoutSetting, freeShippingSetting] = await Promise.all([
    StoreSetting.findOne({ key: 'checkoutEnabled' }).select('value'),
    StoreSetting.findOne({ key: 'freeShippingMinimum' }).select('value')
  ]);
  if (checkoutSetting && checkoutSetting.value === false) {
    throw new AppError('عملیات ناموفق بود', 503, { errorCode: 'ORDERING_DISABLED' });
  }
  const currentUserRecord = await User.findById(req.session.user.id).select('status mobile mobileVerifiedAt createdAt');
  if (!currentUserRecord || currentUserRecord.status !== 'active') {
    throw new AppError('حساب کاربری شما فعال نیست و امکان ثبت سفارش ندارد', 403, { errorCode: 'UNAUTHORIZED' });
  }
  const idempotencyKey = validIdempotencyKey(req.get('Idempotency-Key'));
  if (!idempotencyKey) throw new AppError('پر کردن فیلدهای الزامی اجباری است', 422, { errorCode: 'MISSING_REQUIRED_FIELDS' });
  const existingOrder = await Order.findOne({ user: req.session.user.id, idempotencyKey });
  if (existingOrder) {
    const existingPayment = await Payment.findOne({ order: existingOrder._id });
    if (existingOrder.paymentStatus === 'success') {
      if (existingOrder.walletUsed > 0) {
        await finalizeWalletPurchase(existingOrder._id, undefined);
      }
      return res.json({ message: 'این سفارش قبلاً ثبت شده است', order: existingOrder, idempotentReplay: true });
    }
    if (existingPayment?.status === 'pending' && existingPayment.authority) {
      return res.json({ message: 'ادامه پرداخت سفارش قبلی', redirectUrl: zarinpal.startPayUrl(existingPayment.authority), orderNumber: existingOrder.orderNumber, idempotentReplay: true });
    }
    throw new AppError('این تلاش ثبت سفارش قبلاً ناموفق بوده است؛ با کلید جدید دوباره تلاش کنید', 409, { errorCode: 'PAYMENT_GATEWAY_ERROR', hasAlternativeGateway: false });
  }
  const cart = await Cart.findOne({ user: req.session.user.id });
  if (!cart || !cart.items?.length) throw new AppError('سبد خرید شما خالی است', 400, { errorCode: 'EMPTY_CART' });
  const body = sanitizeObject(req.body);
  const addressPayload = sanitizeObject(body.address);
  // Naming the field that is wrong, rather than saying the form is incomplete.
  // The client validates too, but only this side of it can be trusted, so the
  // rule and the wording both live here and the client reuses them.
  const requiredAddressFields = [
    ['receiverName', 'نام و نام خانوادگی گیرنده را وارد کنید'],
    ['mobile', 'شماره موبایل گیرنده را وارد کنید'],
    ['province', 'استان مقصد را انتخاب کنید'],
    ['city', 'شهر مقصد را انتخاب کنید'],
    ['line', 'نشانی کامل را وارد کنید']
  ];
  for (const [field, message] of requiredAddressFields) {
    if (!String(addressPayload[field] || '').trim()) {
      throw new AppError(message, 422, { field, errorCode: 'MISSING_REQUIRED_FIELDS' });
    }
  }
  const checkoutLocation = iranLocations.validateProvinceCity(addressPayload.province, addressPayload.city, { required: true });
  if (!checkoutLocation.valid) {
    throw new AppError(checkoutLocation.error, 422, { field: checkoutLocation.field || 'city', errorCode: 'MISSING_REQUIRED_FIELDS' });
  }
  if (!/^09\d{9}$/.test(String(addressPayload.mobile || ''))) {
    throw new AppError('شماره موبایل گیرنده باید ۱۱ رقم و به شکل ۰۹۱۲۳۴۵۶۷۸۹ باشد', 422, { field: 'mobile', errorCode: 'MISSING_REQUIRED_FIELDS' });
  }
  addressPayload.receiverName = String(addressPayload.receiverName).slice(0, 120);
  addressPayload.mobile = String(addressPayload.mobile).slice(0, 20);
  addressPayload.province = checkoutLocation.province;
  addressPayload.city = checkoutLocation.city;
  addressPayload.postalCode = String(addressPayload.postalCode || '').slice(0, 20);
  addressPayload.line = String(addressPayload.line).slice(0, 500);
  if (body.shippingMethod && !mongoose.isValidObjectId(body.shippingMethod)) {
    throw new AppError('روش ارسال معتبر نیست', 422, { field: 'shippingMethod', errorCode: 'MISSING_REQUIRED_FIELDS' });
  }
  // A shipping method has to be chosen, not inferred. calculateCart will happily
  // fall back to the first active method, which meant an order could be placed
  // -- and charged -- for a delivery service the customer never picked.
  const requestedShippingMethod = String(body.shippingMethod || '').trim();
  if (!mongoose.isValidObjectId(requestedShippingMethod)) {
    throw new AppError('روش ارسال را انتخاب کنید', 422, { field: 'shippingMethod', errorCode: 'MISSING_REQUIRED_FIELDS' });
  }
  const chosenShippingMethod = await ShippingMethod.findOne({ _id: requestedShippingMethod, active: true });
  if (!chosenShippingMethod) {
    throw new AppError('روش ارسال انتخاب‌شده در دسترس نیست؛ روش دیگری انتخاب کنید', 422, { field: 'shippingMethod', errorCode: 'MISSING_REQUIRED_FIELDS' });
  }
  if (body.termsAccepted === false || body.termsAccepted === 'false') {
    throw new AppError('لطفاً ابتدا شرایط و قوانین را بپذیرید', 422, { errorCode: 'TERMS_NOT_ACCEPTED' });
  }
  const explicitDiscountCode = String(body.discountCode || '').trim();
  const calc = await calculateCart(cart.items, explicitDiscountCode || cart.couponCode, {
    userId: req.session.user.id,
    shippingMethodId: chosenShippingMethod._id,
    boxSelections: body.boxSelections,
    requireExplicitBox: true,
    strictCoupon: Boolean(explicitDiscountCode),
    freeShippingMinimum: Number(freeShippingSetting?.value ?? 1500000)
  });
  const wallet = await Wallet.findOne({ user: req.session.user.id }) || await Wallet.create({ user: req.session.user.id });
  const method = String(body.paymentMethod || 'zarinpal');
  if (!['zarinpal', 'wallet', 'mixed'].includes(method)) {
    throw new AppError('روش پرداخت معتبر نیست', 422, { field: 'paymentMethod', errorCode: 'MISSING_REQUIRED_FIELDS' });
  }
  if (method === 'wallet' && !env.walletEnabled) throw new AppError('پرداخت با کیف پول فعال نیست', 503, { errorCode: 'PAYMENT_GATEWAY_ERROR', hasAlternativeGateway: true });
  if (method === 'mixed' && (!env.walletEnabled || !env.mixedPaymentEnabled)) throw new AppError('پرداخت ترکیبی فعال نیست', 503, { errorCode: 'PAYMENT_GATEWAY_ERROR', hasAlternativeGateway: true });
  const useWallet = ['wallet', 'mixed'].includes(method);
  const walletUsed = useWallet ? Math.min(wallet.balance, calc.finalAmount) : 0;
  const gatewayAmount = calc.finalAmount - walletUsed;
  if (method === 'wallet' && gatewayAmount > 0) throw new AppError('موجودی کیف پول کافی نیست', 400, { errorCode: 'INSUFFICIENT_WALLET' });
  const riskEvaluation = await assessOrderRisk({
    Order,
    Payment,
    ReturnRequest,
    Address,
    user: currentUserRecord,
    amount: calc.finalAmount,
    itemQuantity: (calc.items || []).reduce((sum, item) => sum + Number(item.quantity || 0), 0),
    // Per-line quantities: many units of ONE product is a different signal from
    // many units spread across a basket.
    items: (calc.items || []).map((item) => ({ quantity: Number(item.quantity || 0) })),
    discountTotal: calc.discountTotal,
    address: addressPayload,
    req
  });

  const orderNumber = await generateOrderNumber();
  // Drawn before the transaction opens: its uniqueness check is an ordinary
  // read, and the transaction callback below can be retried by the driver.
  const trackingCode = await uniqueTrackingCode();
  const checkoutSession = env.mongoTransactionsEnabled ? await mongoose.startSession() : null;
  let order;
  let payment;
  const createOrderAndPayment = async () => {
    const sessionOptions = checkoutSession ? { session: checkoutSession } : {};
    const writeSession = checkoutSession || undefined;
    [order] = await Order.create([{
      ...calc,
      user: req.session.user.id,
      orderNumber,
      idempotencyKey,
      address: addressPayload,
      addressSnapshot: addressPayload,
      customerNote: sanitizeObject(req.body).customerNote,
      shippingMethod: calc.shippingMethod?._id,
      shippingMethodTitle: calc.shippingMethod?.title,
      trackingCode,
      timeline: [{ status: 'pending', note: 'سفارش ثبت شد' }],
      coupon: calc.coupon?._id,
      attribution: checkoutAttribution(req.session),
      risk: riskEvaluation.risk,
      securityContext: riskEvaluation.securityContext,
      walletUsed,
      gatewayAmount,
      finalAmount: calc.finalAmount,
      status: 'pending',
      paymentStatus: 'pending'
    }], sessionOptions);

    await reserveWalletFunds({
      walletId: wallet._id,
      userId: req.session.user.id,
      amount: walletUsed,
      orderId: order._id
    }, writeSession);

    await reserveOrderStock(order, writeSession);
    await reserveOrderCoupon(order, calc.coupon?._id, writeSession);

    if (gatewayAmount === 0) {
      await applySuccessfulOrderPayment({ order: order._id }, writeSession);
      await finalizeWalletPurchase(order._id, writeSession);
    } else {
      [payment] = await Payment.create([{
        user: req.session.user.id,
        order: order._id,
        type: 'order_payment',
        orderNumber: order.orderNumber,
        amount: gatewayAmount,
        currency: env.zarinpal.currency
      }], sessionOptions);
    }
  };
  try {
    if (checkoutSession) await checkoutSession.withTransaction(createOrderAndPayment);
    else await createOrderAndPayment();
  } catch (error) {
    if (!checkoutSession && order?._id) {
      const persistedOrder = await Order.findById(order._id).select('paymentStatus walletUsed').lean().catch(() => null);
      if (persistedOrder?.paymentStatus === 'success') {
        await finalizeWalletPurchase(order._id, undefined).catch(() => {});
      } else {
        await releaseWalletReservation(order._id, 'checkout_failed').catch(() => {});
      }
    }
    throw error;
  } finally {
    await checkoutSession?.endSession().catch(() => {});
  }

  // The order exists, so the address it was placed with is worth keeping.
  await rememberCheckoutAddress(req.session.user.id, addressPayload);

  await Notification.create({ audience: 'product_manager', category: 'orders', title: 'سفارش جدید', message: `سفارش ${order.orderNumber} با مبلغ ${calc.finalAmount.toLocaleString('fa-IR')} تومان ثبت شد`, actionUrl: '/user-panel#manager', resourceType: 'order', resourceId: String(order._id) });
  if (riskEvaluation.risk.reviewStatus === 'pending') {
    await Notification.create({
      audience: 'admin',
      category: 'payments',
      title: 'سفارش مشکوک نیازمند بررسی',
      message: `سفارش ${order.orderNumber} با امتیاز ریسک ${riskEvaluation.risk.score} تا زمان بررسی از ارسال متوقف شد`,
      actionUrl: `${env.adminPanelPath}#orders`,
      resourceType: 'order',
      resourceId: String(order._id)
    });
    realtime.publishLiveEvent('notification:update', { audience: 'admin', resourceId: String(order._id) });
  }

  if (gatewayAmount === 0) {
    order = await Order.findById(order._id);
    realtime.publishLiveEvent('order:update', { userId: req.session.user.id });
    return res.json({ message: 'سفارش با موفقیت ثبت شد', order });
  }

  let gateway;
  try {
    gateway = await zarinpal.requestPayment({ amount: gatewayAmount, description: `${env.zarinpal.descriptionPrefix} - ${order.orderNumber}`, callbackUrl: env.zarinpal.callbackUrl, mobile: req.session.user.mobile, email: req.session.user.email });
    // Throws a specific, classified error instead of one generic 502.
    payment.authority = zarinpal.readRequestResult(gateway);
    payment.gatewayResponse = gateway;
    await payment.save();
  } catch (error) {
    await Payment.updateOne({ _id: payment._id }, { $set: { status: 'failed', gatewayResponse: gateway || null } }).catch(() => {});
    // The order must not sit on reserved stock or a wallet hold after a gateway
    // failure; both are released before the error reaches the customer.
    await releaseWalletReservation(order._id, 'gateway_start_failed');
    await PaymentLog.create({
      payment: payment._id, status: 'failed', event: 'request.failed',
      response: { message: String(error?.message || '').slice(0, 300), statusCode: error?.statusCode || 500, gateway: gateway || null }
    }).catch(() => {});
    if (error && error.errorCode === 'PAYMENT_GATEWAY_ERROR' && typeof error.hasAlternativeGateway === 'boolean') {
      error.hasAlternativeGateway = Boolean(env.walletEnabled && method === 'zarinpal' && wallet.balance >= calc.finalAmount);
    }
    throw error;
  }
  realtime.publishLiveEvent('order:update', { userId: req.session.user.id });
  res.json({
    message: 'انتقال به درگاه پرداخت',
    redirectUrl: zarinpal.startPayUrl(payment.authority),
    orderNumber: order.orderNumber,
    reservationExpiresAt: order.stockReservationExpiresAt
  });
}));
router.post('/wallet/deposit', requireAuth, paymentLimiter, [body('amount').isInt({ min: env.minWalletDeposit, max: env.maxWalletDeposit }).withMessage(`حداقل مبلغ شارژ ${env.minWalletDeposit.toLocaleString('fa-IR')} تومان است`)], asyncHandler(async (req, res) => {
  ensureValid(req);
  const user = await User.findById(req.session.user.id).select('status');
  if (!user || user.status !== 'active') throw new AppError('حساب کاربری شما فعال نیست و امکان استفاده از کیف پول ندارد', 403);
  const amount = Number(req.body.amount);
  if (!env.walletEnabled) throw new AppError('کیف پول فعال نیست', 503);
  if (!Number.isSafeInteger(amount) || amount < env.minWalletDeposit || amount > env.maxWalletDeposit) {
    throw new AppError(`مبلغ شارژ باید بین ${env.minWalletDeposit.toLocaleString('fa-IR')} و ${env.maxWalletDeposit.toLocaleString('fa-IR')} تومان باشد`, 422);
  }
  const idempotencyKey = validIdempotencyKey(req.get('Idempotency-Key'));
  if (!idempotencyKey) throw new AppError('هدر Idempotency-Key معتبر برای شارژ کیف پول الزامی است', 422);
  const existingPayment = await Payment.findOne({ user: req.session.user.id, type: 'wallet_deposit', idempotencyKey });
  if (existingPayment) {
    if (existingPayment.status === 'pending' && existingPayment.authority) return res.json({ message: 'ادامه پرداخت قبلی', redirectUrl: zarinpal.startPayUrl(existingPayment.authority), idempotentReplay: true });
    if (existingPayment.status === 'success') return res.json({ message: 'این شارژ قبلاً با موفقیت ثبت شده است', idempotentReplay: true });
    throw new AppError('این تلاش شارژ قبلاً ناموفق بوده است؛ با کلید جدید دوباره تلاش کنید', 409);
  }
  const payment = await Payment.create({ user: req.session.user.id, type: 'wallet_deposit', idempotencyKey, amount, currency: env.zarinpal.currency });
  let gateway;
  try {
    gateway = await zarinpal.requestPayment({ amount, description: `${env.zarinpal.descriptionPrefix} - شارژ کیف پول`, callbackUrl: env.zarinpal.callbackUrl, mobile: req.session.user.mobile, email: req.session.user.email });
    payment.authority = zarinpal.readRequestResult(gateway);
    payment.gatewayResponse = gateway;
    await payment.save();
    return res.json({ message: 'انتقال به درگاه پرداخت', redirectUrl: zarinpal.startPayUrl(payment.authority) });
  } catch (error) {
    // A deposit that never reached the gateway is closed out, not left pending.
    payment.status = 'failed';
    payment.gatewayResponse = gateway || null;
    await payment.save().catch(() => {});
    await PaymentLog.create({
      payment: payment._id, status: 'failed', event: 'request.failed',
      response: { message: String(error?.message || '').slice(0, 300), statusCode: error?.statusCode || 500, gateway: gateway || null }
    }).catch(() => {});
    throw error;
  }
}));

async function verifyAndFinalizePayment(knownPayment, source = 'callback') {
  if (!knownPayment?.authority || !zarinpal.validAuthority(knownPayment.authority)) {
    throw new AppError('شناسه پرداخت ذخیره‌شده معتبر نیست', 409);
  }
  if (knownPayment.status === 'success') return { status: 'success', payment: knownPayment, replay: true };
  const attemptId = crypto.randomUUID();
  const staleBefore = new Date(Date.now() - 2 * 60 * 1000);
  const claimed = await Payment.findOneAndUpdate(
    {
      _id: knownPayment._id,
      $or: [
        { status: { $in: ['pending', 'failed', 'cancelled'] } },
        { status: 'verifying', verificationStartedAt: { $lte: staleBefore } }
      ]
    },
    {
      $set: { status: 'verifying', verificationStartedAt: new Date(), verificationAttemptId: attemptId, lastVerificationAt: new Date() },
      $inc: { verificationAttempts: 1 }
    },
    { returnDocument: 'after' }
  );
  if (!claimed) {
    const current = await Payment.findById(knownPayment._id);
    return current?.status === 'success'
      ? { status: 'success', payment: current, replay: true }
      : { status: 'pending', payment: current || knownPayment };
  }

  let verify;
  try {
    verify = await zarinpal.verifyPayment({ amount: claimed.amount, authority: claimed.authority });
  } catch (error) {
    const response = { temporaryError: true, message: String(error.message || '').slice(0, 300), source };
    await Payment.updateOne(
      { _id: claimed._id, status: 'verifying', verificationAttemptId: attemptId },
      { $set: { status: 'pending', gatewayResponse: response }, $unset: { verificationAttemptId: '', verificationStartedAt: '' } }
    );
    await PaymentLog.create({ payment: claimed._id, authority: claimed.authority, status: 'pending', event: 'verify.temporary-error', response }).catch(() => {});
    return { status: 'pending', payment: claimed, temporaryError: true };
  }
  // The gateway puts a success code in data.code and a failure code in
  // errors.code; reading only the first left every failure as NaN and produced
  // a generic message instead of the documented one.
  const verifyCode = zarinpal.gatewayCode(verify);
  if (![100, 101].includes(verifyCode)) {
    let inquiry = null;
    try {
      inquiry = await zarinpal.inquirePayment({ authority: claimed.authority });
    } catch (error) {
      inquiry = { error: String(error.message || '').slice(0, 300) };
    }
    await Payment.updateOne(
      { _id: claimed._id, status: 'verifying', verificationAttemptId: attemptId },
      {
        $set: { status: 'pending', gatewayResponse: verify, gatewayInquiry: inquiry },
        $unset: { verificationAttemptId: '', verificationStartedAt: '' }
      }
    );
    await PaymentLog.create({ payment: claimed._id, authority: claimed.authority, status: 'pending', event: 'verify.not-confirmed', response: { verify, inquiry, source } }).catch(() => {});
    if ([-50, -52, -53].includes(verifyCode) && await claimPaymentAdminAlert(claimed._id, 'amountMismatch')) {
      await Notification.create({
        audience: 'admin',
        category: 'payments',
        title: 'پرداخت نیازمند بررسی',
        message: `مبلغ یا شناسه پرداخت ${claimed.orderNumber || claimed._id} با پاسخ درگاه سازگار نیست`,
        actionUrl: `${env.adminPanelPath}#orders`,
        resourceType: 'payment',
        resourceId: String(claimed._id)
      }).catch(() => {});
    }
    return {
      status: 'not_verified',
      payment: claimed,
      verifyCode,
      inquiry,
      inquiryOutcome: zarinpal.inquiryOutcome(inquiry),
      message: zarinpal.gatewayMessage(verifyCode)
    };
  }
  const refId = String(verify.data?.ref_id || '').trim();
  if (!refId || refId.length > 128) {
    await Payment.updateOne(
      { _id: claimed._id, status: 'verifying', verificationAttemptId: attemptId },
      { $set: { status: 'pending', gatewayResponse: verify }, $unset: { verificationAttemptId: '', verificationStartedAt: '' } }
    );
    await PaymentLog.create({ payment: claimed._id, authority: claimed.authority, status: 'pending', event: 'verify.missing-reference', response: verify }).catch(() => {});
    return { status: 'pending', payment: claimed };
  }

  try {
    await runMongoUnit(async (session) => {
      const lockedPayment = await sessionQuery(Payment.findOne({
        _id: claimed._id,
        status: 'verifying',
        verificationAttemptId: attemptId
      }), session);
      if (!lockedPayment) return;
      if (lockedPayment.type === 'wallet_deposit') {
        await applyWalletDeposit(lockedPayment, session);
      } else {
        await applySuccessfulOrderPayment(lockedPayment, session);
        await finalizeWalletPurchase(lockedPayment.order, session, 'پرداخت ترکیبی سفارش تکمیل شد');
      }
      const finalizedPayment = await Payment.findOneAndUpdate(
        { _id: lockedPayment._id, status: 'verifying', verificationAttemptId: attemptId },
        { $set: { status: 'success', refId, cardPan: verify.data.card_pan, cardHash: verify.data.card_hash, gatewayResponse: verify, verifiedAt: new Date(), paidAt: new Date() }, $unset: { verificationAttemptId: '', verificationStartedAt: '' } },
        sessionOptions(session, { returnDocument: 'after' })
      );
      if (!finalizedPayment) throw new AppError('نهایی‌سازی پرداخت هم‌زمان انجام نشد', 409);
      await PaymentLog.create([{ payment: finalizedPayment._id, authority: claimed.authority, status: 'success', event: verifyCode === 101 ? 'verify.reconciled' : 'verify.success', response: { ...verify, source } }], sessionOptions(session));
      await AdminLog.create([{ action: 'payment.verify', entity: 'Payment', entityId: String(finalizedPayment._id), metadata: { refId: finalizedPayment.refId, amount: finalizedPayment.amount } }], sessionOptions(session));
    });
  } catch (error) {
    await Payment.updateOne(
      { _id: claimed._id, status: 'verifying', verificationAttemptId: attemptId },
      { $set: { status: 'pending' }, $unset: { verificationAttemptId: '', verificationStartedAt: '' } }
    ).catch(() => {});
    await PaymentLog.create({ payment: claimed._id, authority: claimed.authority, status: 'pending', event: 'verify.local-commit-failed', response: { message: String(error.message || '').slice(0, 300), source } }).catch(() => {});
    return { status: 'pending', payment: claimed, localCommitError: true };
  }
  realtime.publishLiveEvent('order:update', { userId: String(claimed.user) });
  return { status: 'success', payment: await Payment.findById(claimed._id) };
}

let reservationSweepTimer;
let reservationSweepRunning = false;
const reservationWorkerId = `${process.pid}:${crypto.randomUUID()}`;

async function acquireReservationSweepLease() {
  const now = new Date();
  try {
    const lock = await JobLock.findOneAndUpdate(
      { key: 'checkout-reservation-sweep', $or: [{ lockUntil: { $lte: now } }, { owner: reservationWorkerId }] },
      { $set: { owner: reservationWorkerId, lockUntil: new Date(Date.now() + 2 * 60 * 1000) } },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );
    return lock?.owner === reservationWorkerId;
  } catch (error) {
    if (error?.code === 11000) return false;
    throw error;
  }
}

async function runPaymentReservationSweep() {
  if (reservationSweepRunning) return;
  reservationSweepRunning = true;
  let leased = false;
  try {
    leased = await acquireReservationSweepLease();
    if (!leased) return;
    const expiredOrders = await Order.find({
      paymentStatus: 'pending',
      stockReservedAt: { $exists: true },
      stockReleasedAt: { $exists: false },
      stockReservationExpiresAt: { $lte: new Date() }
    }).limit(50);
    for (const order of expiredOrders) {
      const payment = await Payment.findOne({ order: order._id }).sort('-createdAt');
      if (!payment?.authority) {
        if (payment) await Payment.updateOne({ _id: payment._id, status: 'pending' }, { $set: { status: 'failed' } });
        await releaseWalletReservation(order._id, 'reservation_expired');
        continue;
      }
      const result = await verifyAndFinalizePayment(payment, 'reservation.expiry-check');
      if (result.status === 'success') continue;
      // Only give the stock back when the gateway positively says the
      // transaction is dead. Releasing whenever the inquiry call merely
      // succeeded would cancel an order the gateway reports as PAID and hand
      // its units to someone else while the customer's money is gone. This is
      // the same guard the callback uses.
      if (result.status === 'not_verified' && result.inquiryOutcome === 'dead') {
        await Payment.updateOne({ _id: payment._id, status: 'pending' }, { $set: { status: 'failed' } });
        await releaseWalletReservation(order._id, 'reservation_expired');
        await PaymentLog.create({
          payment: payment._id,
          authority: payment.authority,
          status: 'failed',
          event: 'reservation.expired',
          response: { verifyCode: result.verifyCode, inquiry: result.inquiry }
        }).catch(() => {});
        continue;
      }
      if (result.status === 'not_verified' && result.inquiryOutcome === 'settled') {
        // Paid but not verifiable yet: hold the reservation and escalate rather
        // than releasing units the customer has already paid for.
        await PaymentLog.create({
          payment: payment._id, authority: payment.authority, status: 'pending',
          event: 'reservation.paid-not-verified',
          response: { verifyCode: result.verifyCode, inquiry: result.inquiry }
        }).catch(() => {});
        // Same claim, and deliberately the same key as the callback's alert
        // below: "paid but not verifiable" is one problem with this payment,
        // whichever code path happens to notice it first. This loop runs every
        // sixty seconds against the very same orders, so without the claim it
        // was the single loudest source of the repeated alerts.
        if (await claimPaymentAdminAlert(payment._id, 'paidNotVerified')) {
          await Notification.create({
            audience: 'admin', category: 'payments', title: 'رزرو پرداخت‌شده نیازمند بررسی',
            message: `سفارش ${order.orderNumber} پرداخت شده اما تأیید نشده است`,
            actionUrl: `${env.adminPanelPath}#orders`, resourceType: 'order', resourceId: String(order._id)
          }).catch(() => {});
        }
      }
      await Order.updateOne(
        { _id: order._id, paymentStatus: 'pending', stockReleasedAt: { $exists: false } },
        { $set: { stockReservationExpiresAt: new Date(Date.now() + 5 * 60 * 1000) } }
      );
    }
  } finally {
    if (leased) {
      await JobLock.updateOne(
        { key: 'checkout-reservation-sweep', owner: reservationWorkerId },
        { $set: { lockUntil: new Date(0) } }
      ).catch(() => {});
    }
    reservationSweepRunning = false;
  }
}

function startPaymentReservationSweep() {
  if (reservationSweepTimer) return reservationSweepTimer;
  runPaymentReservationSweep().catch((error) => logger.warn('payment reservation sweep failed', { error: error.message }));
  reservationSweepTimer = setInterval(
    () => runPaymentReservationSweep().catch((error) => logger.warn('payment reservation sweep failed', { error: error.message })),
    60 * 1000
  );
  reservationSweepTimer.unref?.();
  return reservationSweepTimer;
}

/**
 * Where a finished payment sends the customer.
 *
 * Derived from the payment record the server created, never from the request:
 * a wallet top-up returns to the wallet, an order returns to the orders list.
 * The payment id travels along so the destination can ask the server what
 * actually happened instead of trusting words in the URL.
 */
function paymentReturnUrl(payment, status) {
  const id = encodeURIComponent(String(payment?._id || ''));
  const isDeposit = payment?.type === 'wallet_deposit';
  if (status === 'success') {
    return isDeposit ? `/user-panel?payment=${id}#wallet` : `/user-panel?payment=${id}#orders`;
  }
  // A payment that did not succeed stays on the result page, which is where the
  // reconcile action lives; the flow only decides which way back it offers.
  return `/payment-result?status=${encodeURIComponent(status)}&payment=${id}&flow=${isDeposit ? 'wallet' : 'order'}`;
}

router.get('/payment/callback', paymentCallbackLimiter, asyncHandler(async (req, res) => {
  const authority = zarinpal.validAuthority(req.query.Authority);
  const callbackStatus = String(req.query.Status || '').toUpperCase();
  if (!authority || !['OK', 'NOK'].includes(callbackStatus)) return res.redirect('/payment-result?status=failed&flow=order');
  const knownPayment = await Payment.findOne({ authority });
  if (!knownPayment) return res.redirect('/payment-result?status=failed');
  const result = await verifyAndFinalizePayment(knownPayment, `callback.${callbackStatus.toLowerCase()}`);
  if (result.status === 'success') return res.redirect(paymentReturnUrl(result.payment || knownPayment, 'success'));
  // A payment is only written off when the gateway positively says the
  // transaction is dead. The old guard cancelled whenever the inquiry call
  // merely succeeded, so a NOK callback for a transaction the gateway reported
  // as PAID released the stock and cancelled the order while the customer's
  // money was already taken. 'settled', 'in_progress' and 'unknown' all leave
  // the payment pending for the reconciler.
  if (callbackStatus === 'NOK' && result.status === 'not_verified' && result.inquiryOutcome === 'dead') {
    const cancelled = await Payment.findOneAndUpdate({ _id: knownPayment._id, status: 'pending' }, { $set: { status: 'cancelled' } }, { returnDocument: 'after' });
    if (cancelled?.order) await releaseWalletReservation(cancelled.order, 'gateway_cancelled');
    if (cancelled) await PaymentLog.create({ payment: cancelled._id, authority, status: 'cancelled', event: 'callback.cancelled-after-provider-check', response: { inquiry: result.inquiry, verifyCode: result.verifyCode } });
    return res.redirect(paymentReturnUrl(knownPayment, 'cancelled'));
  }
  if (result.status === 'not_verified' && result.inquiryOutcome === 'settled') {
    // Money taken but not yet verifiable: leave it pending, flag it, and let the
    // customer reconcile rather than telling them the payment failed.
    await PaymentLog.create({
      payment: knownPayment._id, authority, status: 'pending', event: 'callback.paid-not-verified',
      response: { inquiry: result.inquiry, verifyCode: result.verifyCode }
    }).catch(() => {});
    // The gateway can call this back more than once for one transaction, and
    // the reservation sweep is watching the same payment in parallel. One
    // claim, shared with the sweep, so the admin hears about it once.
    if (await claimPaymentAdminAlert(knownPayment._id, 'paidNotVerified')) {
      await Notification.create({
        audience: 'admin', category: 'payments', title: 'پرداخت انجام شده ولی تأیید نشده',
        message: `تراکنش ${authority} از نظر درگاه انجام شده اما تأیید نشده است`,
        actionUrl: `${env.adminPanelPath}#orders`, resourceType: 'payment', resourceId: String(knownPayment._id)
      }).catch(() => {});
    }
  }
  return res.redirect(paymentReturnUrl(knownPayment, 'pending'));
}));

/**
 * What happened to one of the caller's own payments.
 *
 * The result page and the account panel read their message from here rather
 * than from the query string, so the text a customer sees is the text the
 * server believes. Scoped to the session's own user: a payment id belonging to
 * someone else is a 404, not a peek at their balance.
 */
router.get('/payments/:id/result', requireAuth, asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new AppError('پرداخت معتبر نیست', 422);
  const payment = await Payment.findOne({ _id: req.params.id, user: req.session.user.id })
    .select('type status amount refId order orderNumber paidAt');
  if (!payment) throw new AppError('پرداخت پیدا نشد', 404);

  const isDeposit = payment.type === 'wallet_deposit';
  const succeeded = payment.status === 'success';
  const wallet = isDeposit && succeeded
    ? await Wallet.findOne({ user: req.session.user.id }).select('balance')
    : null;

  const message = succeeded
    ? (isDeposit
      ? `تراکنش موفق؛ ${Number(payment.amount || 0).toLocaleString('fa-IR')} تومان به کیف پول شما اضافه شد`
      : 'تراکنش موفق؛ سفارش شما ثبت شد')
    : payment.status === 'cancelled'
      ? 'پرداخت لغو شد و مبلغی از حساب شما کسر نشده است'
      : payment.status === 'failed'
        ? 'پرداخت انجام نشد؛ اگر مبلغی کسر شده باشد به حساب شما بازمی‌گردد'
        : 'پرداخت هنوز قطعی نشده است؛ چند دقیقه دیگر دوباره بررسی کنید و پرداخت را تکرار نکنید';

  res.json({
    flow: isDeposit ? 'wallet' : 'order',
    status: payment.status,
    succeeded,
    message,
    amount: payment.amount,
    reference: payment.refId || '',
    orderNumber: payment.orderNumber || '',
    order: payment.order || null,
    walletBalance: wallet ? wallet.balance : null
  });
}));

router.post('/payments/:id/reconcile', requireAuth, paymentLimiter, asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new AppError('پرداخت معتبر نیست', 422);
  const payment = await Payment.findOne({ _id: req.params.id, user: req.session.user.id, authority: { $exists: true } });
  if (!payment) throw new AppError('پرداخت پیدا نشد', 404);
  const result = await verifyAndFinalizePayment(payment, 'customer.reconcile');
  res.json({
    status: result.status === 'success' ? 'success' : 'pending',
    reference: result.payment?.refId || '',
    order: result.payment?.order || payment.order || null,
    message: result.status === 'success'
      ? 'تراکنش موفق'
      // The gateway's own reason, when it gave one, is far more useful than a
      // generic "not confirmed yet".
      : result.message || 'پرداخت هنوز از طرف درگاه تأیید قطعی نشده است؛ دوباره پرداخت نکنید'
  });
}));

router.post('/orders/:id/reconcile-payment', requireAuth, paymentLimiter, asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new AppError('سفارش معتبر نیست', 422);
  const order = await Order.findOne({
    _id: req.params.id,
    user: req.session.user.id,
    paymentStatus: { $in: ['pending', 'success'] },
    deletedAt: { $exists: false }
  }).select('_id paymentStatus');
  if (!order) throw new AppError('سفارش یا پرداخت آن پیدا نشد', 404);
  if (order.paymentStatus === 'success') {
    return res.json({ status: 'success', message: 'تراکنش موفق' });
  }
  const payment = await Payment.findOne({
    order: order._id,
    user: req.session.user.id,
    authority: { $exists: true }
  }).sort('-createdAt');
  if (!payment) throw new AppError('شناسه درگاه برای این سفارش ثبت نشده است', 404);
  const result = await verifyAndFinalizePayment(payment, 'customer.order-reconcile');
  res.json({
    status: result.status === 'success' ? 'success' : 'pending',
    reference: result.payment?.refId || '',
    message: result.status === 'success'
      ? 'تراکنش موفق'
      : result.message || 'درگاه هنوز پرداخت را قطعی اعلام نکرده است؛ پرداخت را دوباره انجام ندهید'
  });
}));

// Send a customer back to the gateway for an order they never finished paying.
//
// This is not a second checkout: no cart is read, no price is recalculated and
// nothing is taken from the request body. The amount is the gatewayAmount the
// order already carries, so the customer lands on the gateway owing exactly what
// the order was placed for.
//
// Ordering matters here. Anything already at the gateway is verified first,
// because a customer whose callback was lost has in fact paid and must not be
// sent to pay again. Only once that comes back unpaid is a new attempt started,
// and any earlier pending record is cancelled in the same step so there are
// never two live authorities competing to settle one order.
router.post('/orders/:id/resume-payment', requireAuth, paymentLimiter, asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new AppError('سفارش معتبر نیست', 422);
  const order = await Order.findOne({
    _id: req.params.id,
    user: req.session.user.id,
    paymentStatus: 'pending',
    status: { $nin: ['canceled', 'refunded'] },
    deletedAt: { $exists: false }
  });
  if (!order) throw new AppError('این سفارش در انتظار پرداخت نیست', 404);
  const amount = Number(order.gatewayAmount) || 0;
  if (amount <= 0) throw new AppError('برای این سفارش پرداخت اینترنتی ثبت نشده است', 409);

  // Has the hold on the stock already run out?
  //
  // This is the whole reason «پرداخت مجدد» used to end at a gateway error. The
  // reservation is what the authority was minted against; once it lapses, that
  // authority is dead at Zarinpal's end too, and the sweep is about to give the
  // units back to the shop. The route nevertheless walked on, found a pending
  // payment record with an authority that still looked well-formed, and sent
  // the customer to a payment page the gateway would refuse -- a failure with
  // no explanation, arriving after the redirect, for a reason that was already
  // knowable here. Reading the expiry first is what stops a stale retry from
  // ever reaching the gateway.
  const reservationExpired = Boolean(order.stockReservationExpiresAt)
    && new Date(order.stockReservationExpiresAt).getTime() <= Date.now();

  const latest = await Payment.findOne({
    order: order._id,
    user: req.session.user.id,
    authority: { $exists: true }
  }).sort('-createdAt');

  if (latest && ['pending', 'verifying'].includes(latest.status)) {
    // Same verify the reconcile button runs, with the same replay guards. This
    // runs even on an expired reservation, and deliberately first: a customer
    // whose callback was lost has in fact paid, and must be told that rather
    // than having their order cancelled out from under them.
    const settled = await verifyAndFinalizePayment(latest, 'customer.order-resume').catch(() => null);
    if (settled?.status === 'success') {
      realtime.publishLiveEvent('order:update', { userId: req.session.user.id });
      return res.json({ status: 'success', message: 'این سفارش قبلاً پرداخت شده است' });
    }
    // Still unpaid and the authority is intact: reuse it rather than opening a
    // second one. This is the same replay the checkout route performs -- but
    // only while the reservation behind it is still alive.
    const current = await Payment.findById(latest._id).select('status authority');
    if (!reservationExpired && current?.status === 'pending' && current.authority && zarinpal.validAuthority(current.authority)) {
      return res.json({ status: 'pending', message: 'انتقال به درگاه پرداخت', redirectUrl: zarinpal.startPayUrl(current.authority), orderNumber: order.orderNumber });
    }
  }

  if (reservationExpired) {
    // The gateway has had its say and the payment is not settled, so the hold
    // is genuinely over. Release it here instead of leaving the units stranded
    // until the next sweep tick, then tell the customer plainly what happened
    // and offer the one thing that actually helps: the same basket again, at
    // today's prices and today's stock.
    await Payment.updateMany(
      { order: order._id, user: req.session.user.id, status: { $in: ['pending', 'verifying'] } },
      { $set: { status: 'cancelled' } }
    );
    await releaseWalletReservation(order._id, 'reservation_expired');
    realtime.publishLiveEvent('order:update', { userId: req.session.user.id });
    return res.json({
      status: 'expired',
      message: 'مهلت نگه‌داشتن این سفارش تمام شده و پرداخت آن دیگر ممکن نیست. می‌توانید همین کالاها را دوباره به سبد اضافه کنید.',
      orderId: String(order._id),
      orderNumber: order.orderNumber,
      canReorder: true
    });
  }

  // Re-read the order before opening anything new.
  //
  // Everything above this point can take a while: verifyAndFinalizePayment
  // talks to the gateway over the network. A callback for this same order can
  // land during that call and settle it. Without this check the route would go
  // on to cancel nothing (a successful payment is not pending), mint a second
  // authority and send an already-paid customer back to the gateway to pay
  // again. Re-asserting the state after the slow part is what keeps that from
  // happening; the remaining window is two adjacent database operations rather
  // than a round trip to Zarinpal.
  const stillAwaitingPayment = await Order.findOne({
    _id: order._id,
    user: req.session.user.id,
    paymentStatus: 'pending',
    status: { $nin: ['canceled', 'refunded'] },
    deletedAt: { $exists: false }
  }).select('_id paymentStatus');
  if (!stillAwaitingPayment) {
    realtime.publishLiveEvent('order:update', { userId: req.session.user.id });
    return res.json({ status: 'settled', message: 'وضعیت پرداخت این سفارش تغییر کرده است؛ صفحه را تازه کنید' });
  }

  // Nothing usable is outstanding. Retire whatever is left so the new attempt is
  // the only one that can settle this order.
  await Payment.updateMany(
    { order: order._id, user: req.session.user.id, status: { $in: ['pending', 'verifying'] } },
    { $set: { status: 'cancelled' } }
  );

  const payment = await Payment.create({
    user: req.session.user.id,
    order: order._id,
    type: 'order_payment',
    orderNumber: order.orderNumber,
    amount,
    currency: env.zarinpal.currency
  });

  let gateway;
  try {
    gateway = await zarinpal.requestPayment({
      amount,
      description: `${env.zarinpal.descriptionPrefix} - ${order.orderNumber}`,
      callbackUrl: env.zarinpal.callbackUrl,
      mobile: req.session.user.mobile,
      email: req.session.user.email
    });
    payment.authority = zarinpal.readRequestResult(gateway);
    payment.gatewayResponse = gateway;
    await payment.save();
  } catch (error) {
    await Payment.updateOne({ _id: payment._id }, { $set: { status: 'failed', gatewayResponse: gateway || null } }).catch(() => {});
    await PaymentLog.create({
      payment: payment._id, status: 'failed', event: 'request.failed',
      response: { message: String(error?.message || '').slice(0, 300), statusCode: error?.statusCode || 500, gateway: gateway || null }
    }).catch(() => {});
    throw error;
  }

  realtime.publishLiveEvent('order:update', { userId: req.session.user.id });
  res.json({ status: 'pending', message: 'انتقال به درگاه پرداخت', redirectUrl: zarinpal.startPayUrl(payment.authority), orderNumber: order.orderNumber });
}));

/**
 * A genuine 404, not a decorated one.
 *
 * The same reply for an unknown code, a burned label and a deleted order, so
 * nothing distinguishes "this code never existed" from "this code is finished"
 * to whoever is holding the sticker.
 */
function qrNotFound(req, res) {
  res.status(404);
  if (req.accepts('html')) return res.sendFile('404.html', { root: path.join(__dirname, '..', '..', 'public') });
  return res.json({ message: 'صفحه یا مسیر مورد نظر یافت نشد' });
}

/**
 * Is this request coming from a browser that is currently signed in as an admin?
 *
 * The authority is the very middleware every /admin route is mounted behind --
 * requireAuth (which re-reads the user, checks the account is active, checks the
 * session is still one of that user's live sessions, and enforces admin MFA)
 * followed by requireRole('admin'). Nothing here reads a header, a query
 * parameter or any cookie value the client writes for itself.
 *
 * The role pre-check in front of it can only ever return false, so it cannot
 * grant anything. It is there so that a customer scanning their own parcel does
 * not run requireAuth, which destroys the session when it rejects -- being
 * logged out for scanning your own label would be a nasty surprise.
 */
async function qrAdminViewer(req, res) {
  if (req.session?.user?.role !== 'admin') return false;
  return new Promise((resolve) => {
    requireAuth(req, res, (authError) => {
      if (authError) return resolve(false);
      requireRole('admin')(req, res, (roleError) => resolve(!roleError));
    });
  });
}

// The page a scan lands on. Public on purpose: couriers and customers reach it
// without an account. What it does NOT do for them is mutate anything.
router.get('/status/:code/qr_access', qrStatusLimiter, asyncHandler(async (req, res) => {
  const code = String(req.params.code || '').trim().toUpperCase();
  if (!isTrackingCodeShape(code)) return qrNotFound(req, res);
  const order = await Order.findOne({ trackingCode: code, deletedAt: { $exists: false } })
    .select('orderNumber trackingCode status items createdAt qrBurnedAt qrAdvancedAt user');
  // Burned is checked here, on every request, so a cached or shared URL is
  // worth nothing once the parcel has gone to the post office.
  if (!order || order.qrBurnedAt) return qrNotFound(req, res);

  const isAdmin = await qrAdminViewer(req, res);
  const canAdvance = Boolean(isAdmin && nextQrStage(order.status));

  let visitToken = '';
  let csrfToken = '';
  if (canAdvance) {
    // One token per view, stored server-side and spent by the advance. A reload
    // mints a new one, and the cooldown is what stops reloads from marching the
    // order through several stages.
    visitToken = crypto.randomBytes(24).toString('hex');
    await Order.updateOne({ _id: order._id }, { $set: { qrVisitToken: visitToken } });
    csrfToken = req.csrfToken();
  }

  res.status(200).type('html').send(renderQrStatusPage({
    order,
    canAdvance,
    visitToken,
    csrfToken,
    advanceUrl: `/api/status/${encodeURIComponent(code)}/qr_access/advance`
  }));
}));

// The advance itself. requireAuth + requireRole('admin') are the real gate --
// the page only ever decides whether to *offer* the action.
router.post('/status/:code/qr_access/advance', qrStatusLimiter, requireAuth, requireRole('admin'), asyncHandler(async (req, res) => {
  const code = String(req.params.code || '').trim().toUpperCase();
  if (!isTrackingCodeShape(code)) return qrNotFound(req, res);
  const order = await Order.findOne({ trackingCode: code, deletedAt: { $exists: false } })
    .select('orderNumber status qrBurnedAt qrAdvancedAt qrVisitToken user');
  if (!order || order.qrBurnedAt) return qrNotFound(req, res);

  const visitToken = String(sanitizeObject(req.body).visitToken || '');
  if (!visitToken || !order.qrVisitToken || visitToken !== order.qrVisitToken) {
    throw new AppError('این درخواست معتبر نیست؛ صفحه را دوباره باز کنید', 409);
  }
  if (order.qrAdvancedAt && Date.now() - new Date(order.qrAdvancedAt).getTime() < QR_ADVANCE_COOLDOWN_MS) {
    return res.json({ advanced: false, message: 'وضعیت این سفارش همین حالا جلو رفت؛ چند لحظه بعد دوباره اسکن کنید' });
  }

  const next = nextQrStage(order.status);
  if (!next) return res.json({ advanced: false, message: 'مرحله بعدی برای این سفارش وجود ندارد' });
  const burning = next === QR_TERMINAL_STAGE;

  // One atomic conditional update carries the whole decision: the stage must
  // still be the one this page was rendered for, the token must still be the
  // unspent one, and the label must still be live. Two phones scanning the same
  // sticker at the same moment both send this; exactly one matches, and the
  // token it spends is gone for the other.
  const updated = await Order.findOneAndUpdate(
    { _id: order._id, status: order.status, qrVisitToken: visitToken, qrBurnedAt: { $exists: false } },
    {
      $set: { status: next, qrAdvancedAt: new Date(), ...(burning ? { qrBurnedAt: new Date() } : {}) },
      $unset: { qrVisitToken: '' },
      // The customer reads this timeline on the tracking page, so it says what
      // changed and not how the shop changed it. Which member of staff moved
      // the order, and by what means, is in the admin log instead.
      $push: { timeline: { status: next, note: 'وضعیت سفارش به‌روزرسانی شد' } }
    },
    { returnDocument: 'after' }
  );
  if (!updated) return res.json({ advanced: false, message: 'وضعیت این سفارش هم‌زمان تغییر کرد؛ صفحه را تازه کنید' });

  await AdminLog.create({
    admin: req.session.user.id,
    action: 'order.qr-advance',
    entity: 'Order',
    entityId: String(updated._id),
    ip: req.ip,
    userAgent: req.get('user-agent'),
    metadata: { status: next, burned: burning }
  }).catch(() => {});

  // Reaching تحویل به پست is the moment the customer wants to hear about --
  // but only once there is a courier link to give them. When the parcel is
  // scanned onto the van before the admin has entered one, the message waits
  // for that link rather than going out pointing nowhere.
  if (burning) dispatchShippingSms(updated);

  if (updated.user) {
    await Notification.create({
      user: updated.user,
      audience: 'user',
      category: 'orders',
      title: 'تغییر وضعیت سفارش',
      message: `وضعیت سفارش ${updated.orderNumber} به ${orderStageTitle(next)} تغییر کرد`,
      actionUrl: `/tracking?id=${updated._id}`,
      resourceType: 'order',
      resourceId: String(updated._id)
    }).catch(() => {});
    realtime.publishLiveEvent('order:update', { userId: String(updated.user) });
  }

  res.json({
    advanced: true,
    status: updated.status,
    burned: burning,
    message: burning
      ? 'سفارش تحویل پست شد؛ این برچسب از این پس غیرفعال است'
      : `وضعیت سفارش به ${orderStageTitle(next)} تغییر کرد`
  });
}));

router.all('/payment/callback-legacy-disabled', (req, res) => res.status(410).end());

router.get('/orders/:id/invoice', requireAuth, asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new AppError('فاکتور سفارش یافت نشد', 404);
  const order = await Order.findOne({ _id: req.params.id, user: req.session.user.id, paymentStatus: 'success' })
    .select('-adminNotes -risk -attribution')
    .populate('user', 'fullName mobile email');
  if (!order) throw new AppError('فاکتور سفارش یافت نشد', 404);
  // The page on the site and the sheet that comes out of the printer are the
  // same markup from the same renderer, so they cannot drift apart.
  res.json({ invoice: order, html: invoiceBodyHtml(order.toObject ? order.toObject() : order, await currentCompanyProfile()) });
}));

// The printable invoice, on demand. The customer opens this themselves; nothing
// is generated ahead of time and no admin has to produce it for them.
router.get('/orders/:id/invoice-document', requireAuth, asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new AppError('فاکتور سفارش یافت نشد', 404);
  const order = await Order.findOne({ _id: req.params.id, user: req.session.user.id, paymentStatus: 'success' })
    .populate('user', 'fullName mobile email').lean();
  if (!order) throw new AppError('فاکتور سفارش یافت نشد', 404);
  res.type('html').send(invoiceDocument(order, await currentCompanyProfile()));
}));
// Put an order's items back in the cart.
//
// Two kinds of order can be repeated. A paid one, because the customer liked it
// -- «خرید دوباره». And one whose stock reservation lapsed before it was ever
// paid for, because this is the way out of that dead end: «پرداخت مجدد» on such
// an order can no longer go anywhere (its authority died with the hold), so the
// only honest offer is the same basket, freshly priced and freshly checked
// against stock. Nothing is resurrected here -- the expired order stays
// cancelled -- and every line is re-validated below against today's catalogue,
// so an abandoned order confers no claim on price or availability.
router.post('/orders/:id/reorder', requireAuth, asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new AppError('سفارش معتبر نیست', 422);
  const order = await Order.findOne({
    _id: req.params.id,
    user: req.session.user.id,
    deletedAt: { $exists: false },
    $or: [
      { paymentStatus: 'success' },
      { status: 'canceled', paymentStatus: { $ne: 'success' } }
    ]
  }).select('items orderNumber');
  if (!order) throw new AppError('سفارش قابل خرید دوباره پیدا نشد', 404);

  const ids = [...new Set(order.items.map((item) => String(item.product || '')).filter(mongoose.isValidObjectId))];
  const products = await Product.find({
    _id: { $in: ids },
    status: 'active',
    deletedAt: { $exists: false },
    $or: [{ publishAt: { $exists: false } }, { publishAt: { $lte: new Date() } }]
  });
  const productMap = new Map(products.map((product) => [String(product._id), product]));
  const cart = await Cart.findOne({ user: req.session.user.id }) || new Cart({ user: req.session.user.id, items: [] });
  const skipped = [];
  let addedLines = 0;

  for (const oldItem of order.items) {
    const product = productMap.get(String(oldItem.product || ''));
    if (!product) {
      skipped.push({ title: oldItem.title || 'محصول', reason: 'دیگر برای فروش فعال نیست' });
      continue;
    }
    const variantSku = String(oldItem.variantSku || '').trim();
    const variant = variantSku ? product.variants.find((item) => item.sku === variantSku) : null;
    if ((product.variants?.length && !variantSku) || (variantSku && !variant)) {
      skipped.push({ title: oldItem.title || product.title, reason: 'حجم قبلی دیگر ارائه نمی‌شود' });
      continue;
    }
    const available = Math.max(0, Number(variant ? variant.stock : product.stock));
    const line = cart.items.find((item) => String(item.product) === String(product._id) && String(item.variantSku || '') === variantSku);
    const current = Number(line?.quantity || 0);
    const requested = Math.min(99, Math.max(1, Number(oldItem.quantity || 1)));
    const next = Math.min(99, available, current + requested);
    if (next <= current) {
      skipped.push({ title: oldItem.title || product.title, reason: available ? 'حداکثر موجودی همین حالا در سبد است' : 'فعلاً ناموجود است' });
      continue;
    }
    if (line) line.quantity = next;
    else cart.items.push({ product: product._id, variantSku, quantity: next });
    addedLines += 1;
  }

  if (!addedLines) throw new AppError(skipped[0]?.reason || 'هیچ‌کدام از اقلام این سفارش فعلاً قابل خرید نیست', 409);
  resetCartRecovery(cart);
  await cart.save();
  realtime.publishLiveEvent('cart:update', { userId: req.session.user.id });
  res.json({
    message: skipped.length
      ? `${addedLines.toLocaleString('fa-IR')} قلم به سبد اضافه شد؛ ${skipped.length.toLocaleString('fa-IR')} قلم نیاز به انتخاب دوباره دارد`
      : 'اقلام سفارش با قیمت و موجودی فعلی به سبد اضافه شدند',
    addedLines,
    skipped,
    cartUrl: '/cart'
  });
}));
/* «ثبت تجربه رایحه» is gone, and with it the second review write path.
   It and POST /products/:id/reviews both upserted the SAME (user, product)
   review document, so whichever a customer used last silently overwrote the
   other -- two forms, two sets of questions, one row, and no way for the person
   to tell which of their answers survived. There is one review form now, asking
   for a rating and an optional comment, and POST /products/:id/reviews is the
   one route behind it.

   The scent questions that only this form asked (scentFit, longevity, sillage)
   were written and never read by anything. The fields stay on the schema so the
   answers already given remain readable; nothing collects them any more. */
router.get('/admin/orders/:id/invoice', requireAuth, requireRole('admin', 'product_manager'), asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new AppError('فاکتور سفارش یافت نشد', 404);
  const order = await Order.findOne({ _id: req.params.id, paymentStatus: 'success' }).populate('user', 'fullName mobile email');
  if (!order) throw new AppError('فاکتور سفارش یافت نشد', 404);
  res.json({ invoice: order });
}));
router.get('/orders/track/:trackingCode', requireAuth, asyncHandler(async (req, res) => {
  const code = String(req.params.trackingCode || '').trim();
  if (!code || code.length > 80) throw new AppError('کد پیگیری معتبر نیست', 422);
  const order = await Order.findOne({ user: req.session.user.id, trackingCode: code })
    .select('-adminNotes -risk -attribution');
  if (!order) throw new AppError('سفارشی با این کد پیگیری یافت نشد', 404);
  res.json(order);
}));
router.post('/orders/:id/cancel', requireAuth, asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new AppError('شناسه سفارش معتبر نیست', 422);
  const order = await Order.findOne({ _id: req.params.id, user: req.session.user.id, status: 'pending', paymentStatus: 'pending', deletedAt: { $exists: false } });
  if (!order) throw new AppError('این سفارش دیگر قابل لغو نیست', 409);
  let payment = await Payment.findOne({ order: order._id }).sort('-createdAt');
  if (order.gatewayAmount > 0 && payment?.authority) {
    const reconciliation = await verifyAndFinalizePayment(payment, 'customer.cancel-check');
    if (reconciliation.status === 'success') {
      throw new AppError('پرداخت این سفارش تأیید شده و دیگر قابل لغو به‌عنوان سفارش پرداخت‌نشده نیست', 409);
    }
    // Cancelling is only safe once the gateway positively says the transaction
    // is dead. Accepting "the inquiry call did not error" let a customer who had
    // just paid cancel the order before the callback landed: stock released,
    // order cancelled, money taken. 'settled', 'in_progress' and 'unknown' all
    // mean wait.
    if (reconciliation.status !== 'not_verified' || reconciliation.inquiryOutcome !== 'dead') {
      throw new AppError('وضعیت پرداخت هنوز قطعی نیست؛ برای جلوگیری از لغو اشتباه، کمی بعد دوباره بررسی کنید', 409);
    }
    payment = await Payment.findOneAndUpdate(
      { _id: payment._id, status: 'pending' },
      { $set: { status: 'cancelled' } },
      { returnDocument: 'after' }
    );
  } else if (order.gatewayAmount > 0) {
    throw new AppError('پرداخت سفارش در حال بررسی است؛ چند لحظه بعد دوباره وضعیت را ببینید', 409);
  }
  await releaseWalletReservation(order._id, 'user_cancelled');
  await Notification.create({ audience: 'product_manager', category: 'orders', title: 'لغو سفارش پرداخت‌نشده', message: `کاربر سفارش ${order.orderNumber} را پیش از پرداخت لغو کرد`, actionUrl: '/user-panel#manager', resourceType: 'order', resourceId: String(order._id) });
  realtime.publishLiveEvent('order:update', { userId: req.session.user.id });
  res.json({ message: 'سفارش لغو شد و موجودی رزروشده آزاد شد' });
}));
/**
 * The customer says the parcel arrived.
 *
 * The one status change a customer may make, and only this one: from
 * «تحویل به پست» to «تحویل داده شده», on an order that is their own. Both facts
 * are decided here, in the query itself:
 *
 *   - `user` is taken from the session, never from the request, so an order id
 *     belonging to somebody else simply does not match;
 *   - `status: QR_TERMINAL_STAGE` means an order that has not shipped yet, or
 *     that is already delivered, cannot be moved by this route at all -- and
 *     because the condition is part of the update rather than a check before
 *     it, two taps in quick succession cannot both succeed.
 *
 * Nothing else about the order may be set from here. The completion date is
 * stamped at the same moment, which is what the archive sweep later measures
 * its thirty days from.
 */
router.post('/orders/:id/confirm-delivery', requireAuth, writeLimiter, asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new AppError('سفارش پیدا نشد', 404);
  const order = await Order.findOneAndUpdate(
    {
      _id: req.params.id,
      user: req.session.user.id,
      status: QR_TERMINAL_STAGE,
      deletedAt: { $exists: false }
    },
    {
      $set: { status: 'delivered' },
      $currentDate: { deliveredAt: true },
      $push: { timeline: { status: 'delivered', note: 'دریافت مرسوله توسط مشتری تأیید شد' } }
    },
    { returnDocument: 'after', runValidators: true }
  );
  if (!order) {
    // Deliberately the same answer whether the order belongs to someone else,
    // does not exist, or is simply not at the right stage: a customer has no
    // business learning which.
    throw new AppError('این سفارش در وضعیتی نیست که بتوان دریافت آن را ثبت کرد', 409);
  }
  await Notification.create({
    audience: 'product_manager',
    category: 'orders',
    title: 'تأیید دریافت مرسوله',
    message: `مشتری دریافت سفارش ${order.orderNumber} را تأیید کرد`,
    actionUrl: '/user-panel#manager',
    resourceType: 'order',
    resourceId: String(order._id)
  }).catch(() => {});
  realtime.publishLiveEvent('order:update', { userId: req.session.user.id });
  res.json({ message: 'دریافت مرسوله ثبت شد. از خرید شما ممنونیم.', order });
}));

router.post('/returns', requireAuth, asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.body.order)) throw new AppError('شناسه سفارش معتبر نیست', 422);
  const order = await Order.findOne({ _id: req.body.order, user: req.session.user.id, status: { $in: ['delivered', 'shipped'] } });
  if (!order) throw new AppError('امکان ثبت درخواست مرجوعی برای این سفارش وجود ندارد', 400);
  const requestedItems = sanitizeObject(req.body.items || []);
  if (!Array.isArray(requestedItems) || !requestedItems.length || requestedItems.length > order.items.length) {
    throw new AppError('اقلام مرجوعی معتبر نیست', 422);
  }
  const purchased = new Map();
  for (const item of order.items) purchased.set(String(item.product), (purchased.get(String(item.product)) || 0) + Number(item.quantity || 0));
  const alreadyRequested = new Map();
  const previousReturns = await ReturnRequest.find({ order: order._id, status: { $ne: 'rejected' } }).select('items');
  for (const previous of previousReturns) {
    for (const item of previous.items || []) {
      alreadyRequested.set(String(item.product), (alreadyRequested.get(String(item.product)) || 0) + Number(item.quantity || 0));
    }
  }
  const requested = new Map();
  for (const item of requestedItems) {
    const productId = String(item.product || '');
    const quantity = Number(item.quantity);
    if (!purchased.has(productId) || !Number.isInteger(quantity) || quantity < 1) throw new AppError('یکی از اقلام مرجوعی در سفارش وجود ندارد', 422);
    requested.set(productId, (requested.get(productId) || 0) + quantity);
    if (requested.get(productId) + (alreadyRequested.get(productId) || 0) > purchased.get(productId)) throw new AppError('تعداد مرجوعی بیشتر از تعداد خریداری‌شده است', 422);
  }
  const request = await ReturnRequest.create({ user: req.session.user.id, order: order._id, items: requestedItems });
  await Notification.create({ audience: 'product_manager', category: 'orders', title: 'درخواست مرجوعی جدید', message: `درخواست مرجوعی برای سفارش ${order.orderNumber} ثبت شد`, actionUrl: '/user-panel#manager', resourceType: 'order', resourceId: String(order._id) });
  res.status(201).json({ message: 'درخواست مرجوعی ثبت شد', request });
}));
function notificationFilter(req) {
  const audiences = [{ user: req.session.user.id }, { audience: 'all' }];
  if (req.session.user.role === 'admin') audiences.push({ audience: 'admin' });
  if (req.session.user.role === 'product_manager') audiences.push({ audience: 'product_manager' });
  return { $or: audiences, dismissedBy: { $ne: req.session.user.id } };
}

function notificationForViewer(notification, userId) {
  const item = notification.toObject ? notification.toObject() : notification;
  const isPersonal = String(item.user || '') === String(userId);
  const sharedRead = (item.readBy || []).some((id) => String(id) === String(userId));
  const sharedSeen = (item.seenBy || []).some((id) => String(id) === String(userId));
  return {
    ...item,
    seenAt: isPersonal ? item.seenAt : (sharedSeen ? item.createdAt : undefined),
    readAt: isPersonal ? item.readAt : (sharedRead ? item.createdAt : undefined),
    seenBy: undefined,
    readBy: undefined,
    dismissedBy: undefined
  };
}

async function visibleNotifications(req, limit = 50) {
  const notifications = await Notification.find(notificationFilter(req)).sort('-createdAt').limit(limit);
  return notifications.map((item) => notificationForViewer(item, req.session.user.id));
}

router.get('/notifications', requireAuth, asyncHandler(async (req, res) => res.json(await visibleNotifications(req))));
router.patch('/notifications/visit', requireAuth, asyncHandler(async (req, res) => {
  const userId = req.session.user.id;
  const notifications = await Notification.find(notificationFilter(req)).sort('-createdAt').limit(50);
  const operations = notifications.flatMap((item) => {
    const isPersonal = String(item.user || '') === String(userId);
    if (isPersonal) {
      if (item.readAt) return [];
      return [{
        updateOne: {
          filter: { _id: item._id },
          update: item.seenAt ? { $set: { readAt: new Date() } } : { $set: { seenAt: new Date() } }
        }
      }];
    }
    const read = (item.readBy || []).some((id) => String(id) === String(userId));
    if (read) return [];
    const seen = (item.seenBy || []).some((id) => String(id) === String(userId));
    return [{
      updateOne: {
        filter: { _id: item._id },
        update: { $addToSet: seen ? { readBy: userId } : { seenBy: userId } }
      }
    }];
  });
  if (operations.length) await Notification.bulkWrite(operations, { ordered: false });
  res.json(await visibleNotifications(req));
}));
async function notificationDeliveryBlocks(user) {
  if (!user) return [];
  const contacts = [
    normalizeIranMobile(user.mobile),
    normalizeIranMobile(user.preferences?.newsletter?.mobile)
  ].filter(Boolean).map((contact) => ({ channel: 'sms', contact }));
  contacts.push(...[
    user.email,
    user.preferences?.newsletter?.email
  ].map((value) => String(value || '').trim().toLowerCase()).filter(Boolean).map((contact) => ({ channel: 'email', contact })));
  const uniqueContacts = [...new Map(contacts.map((entry) => [`${entry.channel}:${entry.contact}`, entry])).values()];
  if (!uniqueContacts.length) return [];
  const suppressions = await BroadcastSuppression.find({ $or: uniqueContacts }).select('channel contact reason disabledAt').lean();
  return suppressions.map((entry) => ({
    channel: entry.channel,
    contact: entry.contact,
    reason: entry.reason || '',
    disabledAt: entry.disabledAt
  }));
}

router.get('/account/settings', requireAuth, asyncHandler(async (req, res) => {
  const user = await User.findById(req.session.user.id).select('fullName username email mobile role preferences');
  if (!user) throw new AppError('حساب کاربری پیدا نشد', 404);
  res.json({ user, deliveryBlocks: await notificationDeliveryBlocks(user) });
}));

router.patch('/account/password', requireAuth, authLimiter, [
  body('currentPassword').isLength({ min: 1, max: 128 }).withMessage('رمز عبور فعلی را وارد کنید'),
  body('newPassword').isLength({ min: 8, max: 128 }).withMessage('رمز عبور جدید باید حداقل ۸ کاراکتر باشد'),
  body('passwordConfirm').isLength({ min: 8, max: 128 }).withMessage('تکرار رمز عبور را وارد کنید')
], asyncHandler(async (req, res) => {
  ensureValid(req);
  const currentPassword = String(req.body.currentPassword || '');
  const newPassword = String(req.body.newPassword || '');
  const passwordConfirm = String(req.body.passwordConfirm || '');
  if (newPassword !== passwordConfirm) throw new AppError('تکرار رمز عبور با رمز جدید یکسان نیست', 422);

  const user = await User.findById(req.session.user.id)
    .select('+passwordHash +resetPasswordTokenHash username email mobile activeSessions resetPasswordExpiresAt resetPasswordAttempts resetPasswordSentAt');
  if (!user || !(await bcrypt.compare(currentPassword, user.passwordHash))) {
    throw new AppError('رمز عبور فعلی نادرست است', 401);
  }
  if (await bcrypt.compare(newPassword, user.passwordHash)) {
    throw new AppError('رمز عبور جدید باید با رمز فعلی متفاوت باشد', 422);
  }
  const passwordError = passwordPolicyError(newPassword, [user.username, user.email, user.mobile]);
  if (passwordError) throw new AppError(passwordError, 422);

  user.passwordHash = await bcrypt.hash(newPassword, 12);
  user.resetPasswordTokenHash = undefined;
  user.resetPasswordExpiresAt = undefined;
  user.resetPasswordAttempts = 0;
  user.resetPasswordSentAt = undefined;
  // Rotate session ID on password change and revoke all other device sessions
  const currentSessionUser = { ...req.session.user };
  const hadMfaVerifiedAt = req.session.mfaVerifiedAt;
  const rememberMe = Boolean(req.session.cookie?.maxAge);
  const deviceKey = ensureDeviceKey(req, res);
  const deviceHash = computeDeviceHash(req, deviceKey);
  await regenerateSession(req);
  setSessionPersistence(req, rememberMe);
  req.session.user = currentSessionUser;
  req.session.deviceHash = deviceHash;
  if (hadMfaVerifiedAt) req.session.mfaVerifiedAt = hadMfaVerifiedAt;
  user.activeSessions = [{ sessionId: req.sessionID, deviceHash, ip: req.ip, userAgent: req.get('user-agent'), lastSeenAt: new Date() }];
  await user.save();
  await saveSession(req);
  if (['admin', 'product_manager'].includes(currentSessionUser.role)) {
    issueAdminToken(res, { sessionId: req.sessionID, userId: String(user._id), deviceHash });
  }
  if (typeof req.csrfToken === 'function') issueCsrfCookie(res, req.csrfToken());
  res.json({ message: 'رمز عبور با موفقیت تغییر کرد' });
}));

router.post('/account/mobile-change/request', requireAuth, authLimiter, recoveryIdentityLimiter, [
  body('mobile').custom((value) => Boolean(normalizeIranMobile(value))).withMessage('شماره موبایل جدید معتبر نیست'),
  body('password').isLength({ min: 1, max: 128 }).withMessage('رمز عبور فعلی را وارد کنید')
], asyncHandler(async (req, res) => {
  ensureValid(req);
  ensureSmsDeliveryConfigured('verify');
  const mobile = normalizeIranMobile(req.body.mobile);
  const user = await User.findById(req.session.user.id).select('+passwordHash +mobileChange.codeHash +mobileChange.attempts');
  if (!user || !(await bcrypt.compare(String(req.body.password || ''), user.passwordHash))) {
    throw new AppError('رمز عبور فعلی درست نیست', 401);
  }
  if (user.mobile === mobile) throw new AppError('این شماره همین حالا روی حساب شما ثبت است', 422);
  if (await User.exists({ _id: { $ne: user._id }, mobile })) throw new AppError('این شماره برای حساب دیگری ثبت شده است', 409);
  if (user.mobileChange?.sentAt && Date.now() - new Date(user.mobileChange.sentAt).getTime() < 60 * 1000) {
    throw new AppError('کد تغییر شماره همین حالا ارسال شده است؛ یک دقیقه صبر کنید', 429);
  }
  const code = sixDigitCode();
  user.mobileChange = {
    pendingMobile: mobile,
    codeHash: accountCodeHash(`change-mobile:${mobile}`, user._id, code),
    expiresAt: new Date(Date.now() + 10 * 60 * 1000),
    attempts: 0
  };
  await user.save();
  let delivery;
  try {
    delivery = await sendSiteSms('registerOtp', mobile, { code });
  } catch (error) {
    user.mobileChange = undefined;
    await user.save().catch(() => {});
    throw error;
  }
  user.mobileChange.sentAt = new Date();
  await user.save();
  res.status(202).json({
    message: 'کد تأیید به شماره جدید فرستاده شد',
    mobile: maskMobile(mobile),
    debugCode: !env.isProduction && delivery.mocked ? code : undefined
  });
}));
router.post('/account/mobile-change/confirm', requireAuth, authLimiter, recoveryIdentityLimiter, [
  body('code').custom((value) => /^\d{6}$/.test(normalizeDigits(value))).withMessage('کد تأیید باید ۶ رقم باشد')
], asyncHandler(async (req, res) => {
  ensureValid(req);
  const code = normalizeDigits(req.body.code);
  const user = await User.findById(req.session.user.id).select('+mobileChange.codeHash +mobileChange.attempts');
  const pendingMobile = normalizeIranMobile(user?.mobileChange?.pendingMobile);
  if (!user || !pendingMobile || !user.mobileChange?.codeHash || !user.mobileChange?.expiresAt || user.mobileChange.expiresAt < new Date()) {
    throw new AppError('درخواست تغییر شماره معتبر نیست یا زمان آن تمام شده است', 400);
  }
  if (Number(user.mobileChange.attempts || 0) >= 5) throw new AppError('تعداد تلاش‌ها زیاد بود؛ کد تازه‌ای بگیرید', 429);
  const expectedHash = accountCodeHash(`change-mobile:${pendingMobile}`, user._id, code);
  if (!sameAccountCodeHash(user.mobileChange.codeHash, expectedHash)) {
    user.mobileChange.attempts = Number(user.mobileChange.attempts || 0) + 1;
    await user.save();
    throw new AppError('کد تأیید درست نیست', 422);
  }
  if (await User.exists({ _id: { $ne: user._id }, mobile: pendingMobile })) throw new AppError('این شماره برای حساب دیگری ثبت شده است', 409);
  user.mobile = pendingMobile;
  user.mobileVerifiedAt = new Date();
  user.mobileChange = undefined;
  await user.save();
  req.session.user = { ...req.session.user, mobile: user.mobile };
  await saveSession(req).catch(() => {});
  await Notification.create({
    user: user._id,
    audience: 'user',
    category: 'system',
    title: 'شماره موبایل تغییر کرد',
    message: `شماره اصلی حساب به ${maskMobile(user.mobile)} تغییر کرد.`,
    actionUrl: '/user-panel#settings',
    resourceType: 'user',
    resourceId: String(user._id)
  });
  res.json({ message: 'شماره موبایل با موفقیت تغییر کرد', mobile: user.mobile });
}));
/**
 * Send a code to a number waiting on one of the two verifiable settings.
 *
 * Deliberately the same shape as /account/mobile-change/request: the same code
 * generator, the same ten-minute window, the same one-a-minute limit, the same
 * templated SMS.ir send. A customer who has verified their account mobile
 * already knows exactly what this looks like.
 */
router.post('/account/contact-verification/request', requireAuth, authLimiter, recoveryIdentityLimiter, asyncHandler(async (req, res) => {
  const field = String(req.body?.field || '');
  if (!isVerifiableContactField(field)) throw new AppError('این تنظیم قابل تأیید نیست', 422, { field: 'field' });
  ensureSmsDeliveryConfigured('verify');
  // Only the deselected hash is named. Asking for a parent path *and* a path
  // inside it builds an inclusion projection that overlaps itself, which the
  // server rejects outright ("Path collision at preferences..."), so every send
  // would fail. A bare `+path` deselects the other hidden fields and leaves the
  // rest of the document intact -- the same shape the account-mobile flow uses.
  const user = await User.findById(req.session.user.id).select(`+preferences.contactVerification.${field}.codeHash`);
  if (!user) throw new AppError('حساب کاربری پیدا نشد', 404);
  const record = user.preferences?.contactVerification?.[field] || {};
  // The number to confirm is the one the settings save parked as pending; a
  // caller cannot nominate an arbitrary number here.
  const mobile = normalizeIranMobile(req.body?.mobile ? req.body.mobile : record.pending);
  if (!mobile || (record.pending && normalizeIranMobile(record.pending) !== mobile)) {
    throw new AppError('ابتدا شماره جدید را در تنظیمات ذخیره کنید', 422, { field: 'mobile' });
  }
  if (record.sentAt && Date.now() - new Date(record.sentAt).getTime() < 60 * 1000) {
    throw new AppError('کد تأیید همین حالا ارسال شده است؛ یک دقیقه صبر کنید', 429);
  }
  const code = sixDigitCode();
  const base = `preferences.contactVerification.${field}`;
  await User.updateOne({ _id: user._id }, {
    $set: {
      [`${base}.pending`]: mobile,
      [`${base}.codeHash`]: accountCodeHash(`verify-contact:${field}:${mobile}`, user._id, code),
      [`${base}.expiresAt`]: new Date(Date.now() + 10 * 60 * 1000),
      [`${base}.attempts`]: 0
    }
  });
  let delivery;
  try {
    delivery = await sendSiteSms('registerOtp', mobile, { code });
  } catch (error) {
    await User.updateOne({ _id: user._id }, { $set: { [`${base}.codeHash`]: '', [`${base}.expiresAt`]: undefined } }).catch(() => {});
    throw error;
  }
  await User.updateOne({ _id: user._id }, { $set: { [`${base}.sentAt`]: new Date() } });
  res.status(202).json({
    message: `کد تأیید به ${maskMobile(mobile)} فرستاده شد`,
    field,
    label: VERIFIABLE_CONTACT_FIELDS[field].label,
    mobile: maskMobile(mobile),
    debugCode: !env.isProduction && delivery.mocked ? code : undefined
  });
}));

/** The code came back: the pending number becomes the number in effect. */
router.post('/account/contact-verification/confirm', requireAuth, authLimiter, recoveryIdentityLimiter, asyncHandler(async (req, res) => {
  const field = String(req.body?.field || '');
  if (!isVerifiableContactField(field)) throw new AppError('این تنظیم قابل تأیید نیست', 422, { field: 'field' });
  const user = await User.findById(req.session.user.id).select(`+preferences.contactVerification.${field}.codeHash`);
  if (!user) throw new AppError('حساب کاربری پیدا نشد', 404);
  const record = user.preferences?.contactVerification?.[field] || {};
  const base = `preferences.contactVerification.${field}`;
  const state = contactChallengeState(record);
  if (state === 'locked') {
    await User.updateOne({ _id: user._id }, { $set: { [`${base}.codeHash`]: '', [`${base}.pending`]: '' } });
    throw new AppError('تعداد تلاش‌ها زیاد بود؛ کد تازه‌ای بگیرید', 429);
  }
  if (state !== 'ready') throw new AppError('درخواست تأیید معتبر نیست یا زمان آن تمام شده است', 400);

  const mobile = normalizeIranMobile(record.pending);
  const code = normalizeDigits(String(req.body?.code ?? '')).trim();
  const expected = accountCodeHash(`verify-contact:${field}:${mobile}`, user._id, code);
  if (!/^\d{6}$/.test(code) || !sameAccountCodeHash(record.codeHash, expected)) {
    await User.updateOne({ _id: user._id }, { $inc: { [`${base}.attempts`]: 1 } });
    throw new AppError('کد تأیید درست نیست', 422, { field: 'code' });
  }
  // Confirmed: it becomes the number in effect, and the setting it backs is
  // updated in the same write so the two can never disagree.
  await User.updateOne({ _id: user._id }, {
    $set: {
      [`${base}.value`]: mobile,
      [`${base}.verifiedAt`]: new Date(),
      [`${base}.pending`]: '',
      [`${base}.codeHash`]: '',
      [`${base}.attempts`]: 0,
      [VERIFIABLE_CONTACT_FIELDS[field].path]: mobile
    }
  });
  const updated = await User.findById(user._id).select('fullName email mobile role preferences');
  res.json({
    message: `${VERIFIABLE_CONTACT_FIELDS[field].label} تأیید شد و فعال است`,
    field,
    mobile,
    user: updated
  });
}));

router.patch('/account/settings', requireAuth, asyncHandler(async (req, res) => {
  const input = sanitizeObject(req.body);
  const fullName = String(input.fullName || '').trim().replace(/\s+/g, ' ');
  const fullNameKey = identityNameKey(fullName);
  const email = String(input.email || '').trim().toLowerCase();
  const currentUser = await User.findById(req.session.user.id).select('mobile');
  if (!currentUser) throw new AppError('حساب کاربری پیدا نشد', 404);
  const mobile = normalizeIranMobile(input.mobile || currentUser.mobile);
  const appearanceTheme = ['forest', 'ocean', 'plum'].includes(input.appearanceTheme) ? input.appearanceTheme : 'forest';
  const defaultPaymentMethod = ['zarinpal', 'wallet', 'mixed'].includes(input.defaultPaymentMethod) ? input.defaultPaymentMethod : 'zarinpal';
  const newsletterEnabled = input.newsletterEnabled === true || input.newsletterEnabled === 'true' || input.newsletterEnabled === 'on';
  const newsletterEmail = String(input.newsletterEmail || email).trim().toLowerCase();
  const newsletterMobileInput = String(input.newsletterMobile || mobile).trim();
  const newsletterMobile = newsletterMobileInput ? normalizeIranMobile(newsletterMobileInput) : '';
  if (fullName.length < 2 || fullName.length > 120) throw new AppError('نام و نام خانوادگی معتبر وارد کنید', 422);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AppError('ایمیل معتبر نیست', 422);
  if (!mobile) throw new AppError('شماره موبایل حساب الزامی است', 422);
  if (mobile !== currentUser.mobile) throw new AppError('برای تغییر شماره موبایل از دکمه تأیید شماره جدید استفاده کنید', 422);
  if (newsletterEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newsletterEmail)) throw new AppError('ایمیل اطلاعیه معتبر نیست', 422);
  if (newsletterMobileInput && !newsletterMobile) throw new AppError('شماره موبایل اطلاعیه معتبر نیست', 422);
  const checkout = sanitizeObject(input.checkout || {});

  // The two numbers the shop actually texts and calls. Neither takes effect
  // until a code sent to it comes back, so what is written here is the number
  // already confirmed -- a new one is only held as pending.
  const verificationOwner = await User.findById(req.session.user.id)
    .select('mobile mobileVerifiedAt preferences.newsletter.mobile preferences.checkout.mobile preferences.contactVerification');
  const contactState = verificationOwner?.preferences?.contactVerification || {};
  const accountContext = { accountMobile: verificationOwner?.mobile, accountMobileVerified: Boolean(verificationOwner?.mobileVerifiedAt) };
  const contactDecisions = {
    newsletterMobile: resolveContactChange({
      requested: newsletterMobileInput,
      currentVerified: contactState.newsletterMobile?.value ?? verificationOwner?.preferences?.newsletter?.mobile ?? '',
      ...accountContext
    }),
    checkoutMobile: resolveContactChange({
      requested: String(checkout.mobile ?? '').trim() || mobile,
      currentVerified: contactState.checkoutMobile?.value ?? verificationOwner?.preferences?.checkout?.mobile ?? '',
      ...accountContext
    })
  };
  if (contactDecisions.newsletterMobile.action === 'invalid') throw new AppError('شماره موبایل اطلاعیه معتبر نیست', 422);
  if (contactDecisions.checkoutMobile.action === 'invalid') throw new AppError('شماره موبایل گیرنده معتبر نیست', 422);
  const effectiveNewsletterMobile = contactDecisions.newsletterMobile.value;
  if (newsletterEnabled && !newsletterEmail && !effectiveNewsletterMobile && contactDecisions.newsletterMobile.action !== 'verify') {
    throw new AppError('برای اطلاعیه‌ها ایمیل یا موبایل وارد کنید', 422);
  }
  const settingsProvinceInput = String(checkout.province || '').trim();
  const settingsCityInput = String(checkout.city || '').trim();
  let normalizedCheckoutProvince = '';
  let normalizedCheckoutCity = '';
  if (settingsProvinceInput || settingsCityInput) {
    const settingsLocation = iranLocations.validateProvinceCity(settingsProvinceInput, settingsCityInput, { required: true });
    if (!settingsLocation.valid) {
      throw new AppError(settingsLocation.error, 422, { field: settingsLocation.field === 'province' ? 'checkoutProvince' : 'checkoutCity' });
    }
    normalizedCheckoutProvince = settingsLocation.province;
    normalizedCheckoutCity = settingsLocation.city;
  }
  const update = {
    fullName,
    fullNameKey,
    'preferences.appearanceTheme': appearanceTheme,
    'preferences.defaultPaymentMethod': defaultPaymentMethod,
    'preferences.newsletter': { enabled: newsletterEnabled, email: newsletterEmail, mobile: effectiveNewsletterMobile },
    'preferences.checkout': {
      receiverName: String(checkout.receiverName || fullName).trim().slice(0, 120),
      mobile: contactDecisions.checkoutMobile.value,
      province: normalizedCheckoutProvince,
      city: normalizedCheckoutCity,
      postalCode: String(checkout.postalCode || '').trim().slice(0, 20),
      line: String(checkout.line || '').trim().slice(0, 500)
    }
  };
  const contactFilters = [
    { fullNameKey },
    { fullName: legacyFullNamePattern(fullName) },
    ...(email ? [{ email }] : [])
  ];
  const duplicate = contactFilters.length
    ? await User.findOne({ _id: { $ne: req.session.user.id }, $or: contactFilters }).select('_id')
    : null;
  if (duplicate) throw new AppError('نام یا ایمیل قبلاً برای حساب دیگری ثبت شده است', 409);
  const contactUpdate = { $set: { ...update }, $unset: {} };
  if (email) contactUpdate.$set.email = email; else contactUpdate.$unset.email = '';
  contactUpdate.$set.mobile = mobile;
  // Record where each of the two numbers now stands. A number that was accepted
  // outright (removed, unchanged, or already proven on this account) is marked
  // confirmed; one that still needs a code is parked as pending, leaving the
  // number in effect untouched.
  const awaitingVerification = [];
  for (const [field, decision] of Object.entries(contactDecisions)) {
    const base = `preferences.contactVerification.${field}`;
    if (decision.action === 'verify') {
      const wanted = normalizeIranMobile(field === 'newsletterMobile' ? newsletterMobileInput : (String(checkout.mobile ?? '').trim() || mobile));
      contactUpdate.$set[`${base}.pending`] = wanted;
      awaitingVerification.push({ field, label: VERIFIABLE_CONTACT_FIELDS[field].label, mobile: maskMobile(wanted) });
    } else {
      contactUpdate.$set[`${base}.value`] = decision.value;
      contactUpdate.$set[`${base}.verifiedAt`] = decision.value ? new Date() : undefined;
      contactUpdate.$set[`${base}.pending`] = '';
      contactUpdate.$set[`${base}.codeHash`] = '';
      contactUpdate.$set[`${base}.attempts`] = 0;
    }
  }
  if (!Object.keys(contactUpdate.$unset).length) delete contactUpdate.$unset;
  const user = await User.findByIdAndUpdate(
    req.session.user.id,
    contactUpdate,
    { returnDocument: 'after', runValidators: true }
  ).select('fullName email mobile role preferences');
  if (!user) throw new AppError('حساب کاربری پیدا نشد', 404);
  if (newsletterEnabled) {
    await upsertNewsletterSubscription({ userId: user._id, email: newsletterEmail, mobile: newsletterMobile, source: 'account-settings' });
  } else {
    await NewsletterSubscriber.updateMany({ user: user._id }, { $set: { status: 'unsubscribed' } });
  }
  await Notification.create({ user: user._id, audience: 'user', category: 'system', title: 'تنظیمات حساب به‌روز شد', message: 'اطلاعات حساب و ترجیحات خرید شما ذخیره شد.', actionUrl: '/user-panel#settings', resourceType: 'user', resourceId: String(user._id) });
  req.session.user = { ...req.session.user, fullName: user.fullName, email: user.email, mobile: user.mobile, appearanceTheme };
  await saveSession(req).catch(() => {});
  const deliveryBlocks = await notificationDeliveryBlocks(user);
  res.json({
    message: awaitingVerification.length
      ? `تنظیمات ذخیره شد؛ ${awaitingVerification.map((entry) => entry.label).join(' و ')} تا تأیید شماره فعال نمی‌شود`
      : deliveryBlocks.length && newsletterEnabled
        ? 'تنظیمات ذخیره شد؛ ارسال اطلاعیه برای یکی از راه‌های تماس شما توسط مدیریت غیرفعال است'
        : 'تنظیمات ذخیره شد',
    user,
    deliveryBlocks,
    // Which numbers the panel must now walk through a code for. The values
    // saved above are the previously confirmed ones; these are not in effect.
    awaitingVerification
  });
}));
/**
 * The newest relevant event in each section this account can see.
 *
 * Everything is scoped to the account asking: a customer only ever sees their
 * own orders and wallet, and an admin's "unread" is their own reading history,
 * not a flag shared by the whole team.
 */
async function latestSectionEvents(req) {
  const userId = req.session.user.id;
  const isAdmin = ['admin', 'product_manager'].includes(req.session.user.role);
  const newest = async (query) => {
    const row = await query.sort('-updatedAt').select('updatedAt').lean();
    return row?.updatedAt || null;
  };
  const newestCreated = async (query) => {
    const row = await query.sort('-createdAt').select('createdAt').lean();
    return row?.createdAt || null;
  };

  if (!isAdmin) {
    const [orders, notifications, wallet, saved] = await Promise.all([
      newest(Order.findOne({ user: userId, deletedAt: { $exists: false } })),
      newestCreated(Notification.findOne({ user: userId, readBy: { $ne: userId }, dismissedBy: { $ne: userId } })),
      newestCreated(WalletTransaction.findOne({ user: userId })),
      newestCreated(Notification.findOne({
        user: userId,
        category: { $in: panelUnread.USER_SECTION_CATEGORIES.wishlist },
        readBy: { $ne: userId },
        dismissedBy: { $ne: userId }
      }))
    ]);
    return { orders, notifications, wallet, wishlist: saved };
  }

  const lowStockThreshold = await numericStoreSetting('lowStockThreshold', 5);
  const [orders, notifications, products, users] = await Promise.all([
    newestCreated(Order.findOne({ deletedAt: { $exists: false } })),
    newestCreated(Notification.findOne({
      audience: { $in: ['admin', 'product_manager', 'all'] },
      readBy: { $ne: userId },
      dismissedBy: { $ne: userId }
    })),
    // Only stock that actually needs attention, not every product edit.
    newest(Product.findOne({
      status: 'active',
      deletedAt: { $exists: false },
      stock: { $lte: lowStockThreshold }
    })),
    newestCreated(User.findOne({ role: 'customer', status: 'active', deletedAt: { $exists: false } }))
  ]);
  return { orders, notifications, products, users };
}

// The public half of the VAPID pair, plus whether push is switched on at all.
// The client needs both before it can even offer to subscribe.
router.get('/push/config', asyncHandler(async (req, res) => {
  res.json({ enabled: env.webPush.enabled, publicKey: env.webPush.publicKey || '' });
}));

/**
 * Register this browser for push, against the signed-in account.
 *
 * The endpoint identifies the browser, so re-subscribing on the same device
 * updates the row rather than piling up duplicates, and a device that later
 * belongs to a different account is re-pointed instead of orphaned.
 */
router.post('/push/subscriptions', requireAuth, writeLimiter, asyncHandler(async (req, res) => {
  if (!env.webPush.enabled) throw new AppError('اعلان فوری در این فروشگاه فعال نیست', 503);
  const body = sanitizeObject(req.body || {});
  const endpoint = String(body.endpoint || '').trim();
  const p256dh = String(body.keys?.p256dh || '').trim();
  const auth = String(body.keys?.auth || '').trim();
  if (!/^https:\/\/[^\s]{10,500}$/.test(endpoint) || !p256dh || !auth) {
    throw new AppError('اطلاعات اشتراک اعلان معتبر نیست', 422);
  }
  await PushSubscription.findOneAndUpdate(
    { endpoint },
    {
      $set: {
        user: req.session.user.id,
        endpoint,
        keys: { p256dh, auth },
        userAgent: String(req.get('user-agent') || '').slice(0, 300),
        lastUsedAt: new Date()
      }
    },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  );
  res.json({ message: 'اعلان‌های این دستگاه فعال شد' });
}));

/** Turn this browser's notifications off again. */
router.delete('/push/subscriptions', requireAuth, writeLimiter, asyncHandler(async (req, res) => {
  const endpoint = String(sanitizeObject(req.body || {}).endpoint || '').trim();
  if (!endpoint) throw new AppError('شناسه اشتراک اعلان لازم است', 422);
  // Scoped to the asking account, so one person cannot unsubscribe another's device.
  await PushSubscription.deleteOne({ endpoint, user: req.session.user.id });
  res.json({ message: 'اعلان‌های این دستگاه خاموش شد' });
}));

/** Which sidebar sections carry a dot for whoever is asking. */
router.get('/panel/unread', requireAuth, asyncHandler(async (req, res) => {
  const panel = ['admin', 'product_manager'].includes(req.session.user.role) ? 'admin' : 'user';
  const [latest, views] = await Promise.all([
    latestSectionEvents(req),
    PanelSectionView.find({ user: req.session.user.id, panel }).select('section viewedAt').lean()
  ]);
  res.json({ panel, unread: panelUnread.resolveUnread(latest, panelUnread.viewMap(views)) });
}));

/**
 * Record that this account has just looked at a section.
 *
 * Called when the section is actually rendered, which is also what keeps an
 * open view from badging itself: a message arriving in the ticket the admin is
 * reading re-stamps the same section rather than raising a dot on it.
 */
router.post('/panel/unread/:section/seen', requireAuth, writeLimiter, asyncHandler(async (req, res) => {
  const panel = ['admin', 'product_manager'].includes(req.session.user.role) ? 'admin' : 'user';
  const section = String(req.params.section || '').slice(0, 40);
  if (!panelUnread.sectionsFor(panel).includes(section)) {
    // Sections without a signal are not an error; there is simply nothing to
    // clear, and the client should not have to know which those are.
    return res.json({ panel, section, recorded: false });
  }
  await PanelSectionView.findOneAndUpdate(
    { user: req.session.user.id, panel, section },
    { $set: { viewedAt: new Date() } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  );
  res.json({ panel, section, recorded: true });
}));

router.get('/panel', requireAuth, asyncHandler(async (req, res) => {
  const panelUser = await User.findById(req.session.user.id).select('fullName username email mobile preferences');
  const isProductManager = req.session.user.role === 'product_manager';
  res.json({
    profile: panelUser,
    deliveryBlocks: await notificationDeliveryBlocks(panelUser),
    security: {
      mfaEnabled: Boolean(req.session.user.mfaEnabled),
      mfaRecommended: req.session.user.role === 'product_manager' && !req.session.user.mfaEnabled
    },
    // Soft-hide expired/old orders from the customer's list (7 days for cancelled/
    // completed/unpaid, 30 days for all other orders) without ever deleting DB records.
    orders: filterVisibleUserOrders(
      await Order.find({ user: req.session.user.id, deletedAt: { $exists: false } }).sort('-createdAt'),
      Date.now()
    ),
    wallet: await Wallet.findOne({ user: req.session.user.id }),
    // The top-up form renders its own min/max, so it reads them from here
    // rather than repeating numbers the server may not agree with.
    walletLimits: { min: env.minWalletDeposit, max: env.maxWalletDeposit },
    transactions: await WalletTransaction.find({ user: req.session.user.id }).sort('-createdAt'),
    addresses: await Address.find({ user: req.session.user.id }),
    tickets: await SupportTicket.find({ user: req.session.user.id }),
    returns: await ReturnRequest.find({ user: req.session.user.id }).populate('order', 'orderNumber trackingCode status'),
    notifications: await visibleNotifications(req, 30),
    wishlist: ((await User.findById(req.session.user.id).populate({ path: 'wishlist', match: { status: 'active', deletedAt: { $exists: false } }, select: 'title slug thumbnail price discountPrice stock' }))?.wishlist || []).filter(Boolean),
    managerUi: isProductManager ? frontendRenderer.renderProductManagerUi() : null,
    manager: isProductManager ? {
      products: await Product.find({ deletedAt: { $exists: false } }).sort('-createdAt').limit(20).select('title status stock price productCode'),
      orders: await Order.find({ deletedAt: { $exists: false } }).sort('-createdAt').limit(20).select('orderNumber status statusLabel paymentStatus finalAmount trackingCode')
    } : null
  });
}));
router.post('/addresses', requireAuth, asyncHandler(async (req, res) => {
  const input = sanitizeObject(req.body || {});
  const address = {
    user: req.session.user.id,
    title: String(input.title || '').slice(0, 80),
    receiverName: String(input.receiverName || '').slice(0, 120),
    mobile: String(input.mobile || '').slice(0, 20),
    province: String(input.province || '').slice(0, 100),
    city: String(input.city || '').slice(0, 100),
    postalCode: String(input.postalCode || '').slice(0, 20),
    line: String(input.line || '').slice(0, 500),
    isDefault: input.isDefault === true
  };
  const addressLocation = iranLocations.validateProvinceCity(address.province, address.city, { required: true });
  if (!addressLocation.valid) throw new AppError(addressLocation.error, 422, { field: addressLocation.field || 'city' });
  address.province = addressLocation.province;
  address.city = addressLocation.city;
  if (address.receiverName.length < 2 || !/^09\d{9}$/.test(address.mobile) || address.city.length < 2 || address.line.length < 5) throw new AppError('اطلاعات آدرس معتبر و کامل نیست', 422);
  if (address.postalCode && !/^\d{10}$/.test(address.postalCode)) throw new AppError('کد پستی باید ۱۰ رقم باشد', 422);
  const count = await Address.countDocuments({ user: req.session.user.id });
  if (count >= 10) throw new AppError('حداکثر ۱۰ نشانی قابل ذخیره است', 409);
  if (address.isDefault) await Address.updateMany({ user: req.session.user.id }, { $set: { isDefault: false } });
  res.status(201).json({ message: 'آدرس ذخیره شد', address: await Address.create(address) });
}));
router.post('/tickets', requireAuth, asyncHandler(async (req, res) => {
  const payload = sanitizeObject(req.body);
  const subject = String(payload.subject || '').trim().slice(0, 180);
  const message = String(payload.message || '').trim().slice(0, 4000);
  const allowedCategories = new Set(['general', 'order', 'payment', 'shipping', 'product', 'technical']);
  const category = allowedCategories.has(String(payload.category || '').trim()) ? String(payload.category).trim() : 'general';
  if (!subject || !message) throw new AppError('موضوع و متن تیکت را وارد کنید', 422);
  const ticket = await SupportTicket.create({
    subject,
    message,
    category,
    user: req.session.user.id,
    status: 'open'
  });
  await Notification.create({ audience: 'admin', category: 'tickets', title: 'تیکت جدید', message: `تیکت ${ticket.subject} ثبت شد`, actionUrl: `${env.adminPanelPath}#tickets`, resourceType: 'ticket', resourceId: String(ticket._id) });
  realtime.publishLiveEvent('ticket:update', { ticketId: String(ticket._id), userId: req.session.user.id });
  res.status(201).json({ message: 'تیکت پشتیبانی ثبت شد', ticket });
}));
router.post('/tickets/:id/replies', requireAuth, attachmentUpload.array('attachments', 3), validateUploadedFiles, asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new AppError('تیکت معتبر نیست', 422);
  const payload = sanitizeObject(req.body);
  const replyMessage = String(payload.message || '').trim();
  if (!replyMessage && !req.files?.length) throw new AppError('متن پیام یا یک فایل پیوست را ارسال کنید', 422);
  if (replyMessage.length > 3000) throw new AppError('متن پیام نمی‌تواند بیشتر از ۳۰۰۰ کاراکتر باشد', 422);
  const attachments = await uploadedAttachments(req.files, req.session.user.id);
  const ticket = await SupportTicket.findOneAndUpdate(
    { _id: req.params.id, user: req.session.user.id, status: { $ne: 'closed' } },
    { $push: { replies: { message: replyMessage, by: req.session.user.id, role: 'user', attachments } }, $set: { status: 'open' } },
    { returnDocument: 'after' }
  );
  if (!ticket) throw new AppError('تیکت قابل پاسخ نیست', 404);
  await Notification.create({ audience: 'admin', category: 'tickets', title: 'پاسخ جدید تیکت', message: `کاربر در تیکت ${ticket.subject} پیام جدیدی فرستاد`, actionUrl: `${env.adminPanelPath}#tickets`, resourceType: 'ticket', resourceId: String(ticket._id) });
  realtime.publishLiveEvent('ticket:update', { ticketId: String(ticket._id), userId: req.session.user.id });
  res.json({ message: 'پاسخ شما ثبت شد', ticket });
}));
router.get('/me/product-state', requireAuth, asyncHandler(async (req, res) => {
  const [cart, user] = await Promise.all([
    Cart.findOne({ user: req.session.user.id }).select('items.product items.variantSku items.quantity'),
    User.findById(req.session.user.id).populate({ path: 'wishlist', match: { status: 'active', deletedAt: { $exists: false } }, select: '_id' })
  ]);
  res.json({
    cart: [...new Set((cart?.items || []).map((item) => String(item.product)))],
    cartItems: (cart?.items || []).map((item) => ({
      product: String(item.product),
      variantSku: item.variantSku || '',
      quantity: Number(item.quantity || 1)
    })),
    wishlist: (user?.wishlist || []).filter(Boolean).map((product) => String(product._id || product))
  });
}));

router.post('/wishlist/:product', requireAuth, asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.product)) throw new AppError('محصول یافت نشد', 404);
  const product = await Product.findOne({ _id: req.params.product, status: 'active', deletedAt: { $exists: false } }).select('_id title');
  if (!product) throw new AppError('محصول یافت نشد', 404);
  const user = await User.findById(req.session.user.id).select('wishlist');
  const exists = (user?.wishlist || []).some((item) => String(item) === String(product._id));
  await User.updateOne({ _id: req.session.user.id }, exists ? { $pull: { wishlist: product._id } } : { $addToSet: { wishlist: product._id } });
  res.json({ message: exists ? 'محصول از علاقه‌مندی‌ها حذف شد' : 'محصول به علاقه‌مندی‌ها اضافه شد', action: exists ? 'removed' : 'added' });
}));

router.use('/admin', requireAuth, requireRole('admin', 'product_manager'), adminLimiter);
router.get('/admin/security/bans', requireRole('admin'), asyncHandler(async (req, res) => {
  const items = await listActiveBans();
  res.json({ items });
}));
router.delete('/admin/security/bans/:id', requireRole('admin'), audit('security.unban', 'SecurityBan'), asyncHandler(async (req, res) => {
  const result = await clearBan({ id: req.params.id, adminId: req.session.user.id, resetStrikes: Boolean(req.body?.resetStrikes) });
  realtime.publishLiveEvent('content:update', { resource: 'users' });
  realtime.publishLiveEvent('content:update', { resource: 'tickets' });
  res.json({ message: 'محدودیت دستگاه با موفقیت رفع شد', ...result });
}));
router.post('/admin/security/bans/clear', requireRole('admin'), audit('security.unban_all', 'SecurityBan'), asyncHandler(async (req, res) => {
  const result = await clearBan({ all: true, adminId: req.session.user.id, resetStrikes: Boolean(req.body?.resetStrikes) });
  realtime.publishLiveEvent('content:update', { resource: 'users' });
  realtime.publishLiveEvent('content:update', { resource: 'tickets' });
  res.json({ message: 'تمام محدودیت‌های فعال دستگاه‌ها پاک شد', ...result });
}));
router.get('/admin/device-bans/:banKey', requireRole('admin'), asyncHandler(async (req, res) => {
  const ban = await getDeviceBanByKey(req.params.banKey);
  if (!ban) throw new AppError('رکورد بن دستگاه پیدا نشد', 404);
  res.json({
    ban: {
      id: ban._id ? String(ban._id) : ban.id,
      banKey: ban.banKey,
      status: ban.status,
      source: ban.source || 'system',
      strikeNumber: Number(ban.strikeNumber || 1),
      isPermanent: Boolean(ban.isPermanent),
      expiresAt: ban.expiresAt || null,
      reason: ban.reason,
      reasonLabel: formatBanReasonFa(ban.reason),
      riskScore: Number(ban.riskScore || 0),
      ipHashPrefix: String(ban.ipHash || '').slice(0, 14),
      deviceHashPrefix: String(ban.deviceHash || '').slice(0, 14),
      userId: ban.userId?._id ? String(ban.userId._id) : (ban.userId ? String(ban.userId) : null),
      userSnapshot: ban.userSnapshot || (ban.userId && typeof ban.userId === 'object' ? {
        fullName: ban.userId.fullName,
        username: ban.userId.username,
        mobile: ban.userId.mobile,
        email: ban.userId.email
      } : null),
      forensics: ban.forensics || null,
      createdAt: ban.createdAt,
      liftedAt: ban.liftedAt || null,
      liftedReason: ban.liftedReason || ''
    }
  });
}));
router.post('/admin/device-bans/:banKey/unban', requireRole('admin'), audit('security.device_unban', 'SecurityBan'), asyncHandler(async (req, res) => {
  const lifted = await unbanDeviceByKey({
    banKey: req.params.banKey,
    adminId: req.session.user.id,
    resetStrikes: Boolean(req.body?.resetStrikes)
  });
  if (!lifted) throw new AppError('رکورد بن دستگاه پیدا نشد', 404);
  realtime.publishLiveEvent('content:update', { resource: 'users' });
  realtime.publishLiveEvent('content:update', { resource: 'tickets' });
  res.json({
    message: 'محدودیت این دستگاه با موفقیت برداشته شد و وضعیت به حالت عادی بازگشت.',
    ban: {
      banKey: lifted.banKey,
      status: lifted.status,
      liftedAt: lifted.liftedAt
    }
  });
}));
router.post('/admin/users/:id/hardware-ban', requireRole('admin'), audit('user.hardware_ban', 'User'), asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new AppError('کاربر پیدا نشد', 404);
  if (String(req.params.id) === String(req.session.user.id)) {
    throw new AppError('امکان بن سخت‌افزاری حساب خودتان وجود ندارد', 400);
  }
  const user = await User.findOne({ _id: req.params.id, deletedAt: { $exists: false } })
    .select('fullName username mobile email role status banCount activeSessions lastKnownDeviceHashes hardwareBanActive');
  if (!user) throw new AppError('کاربر پیدا نشد', 404);
  if (user.role === 'admin') {
    throw new AppError('امکان اعمال بن سخت‌افزاری روی حساب مدیر وجود ندارد', 403);
  }
  const reason = String(sanitizeObject(req.body || {}).reason || 'admin_manual_hardware_ban').trim().slice(0, 180) || 'admin_manual_hardware_ban';
  const ban = await adminHardwareBanUser({ user, adminId: req.session.user.id, reason });
  realtime.publishLiveEvent('content:update', { resource: 'users' });
  realtime.publishLiveEvent('content:update', { resource: 'tickets' });
  res.json({
    message: ban.isPermanent
      ? `بن سخت‌افزاری دائمی (نوبت ${ban.strikeNumber.toLocaleString('fa-IR')}) برای کاربر اعمال شد و نشست‌های فعال لغو شدند.`
      : `بن سخت‌افزاری ۲۴ ساعته (نوبت ${ban.strikeNumber.toLocaleString('fa-IR')} از ۳) برای کاربر اعمال شد.`,
    ban: {
      banKey: ban.banKey,
      strikeNumber: ban.strikeNumber,
      isPermanent: ban.isPermanent,
      expiresAt: ban.expiresAt
    }
  });
}));
router.post('/admin/users/:id/hardware-unban', requireRole('admin'), audit('user.hardware_unban', 'User'), asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new AppError('کاربر پیدا نشد', 404);
  const user = await User.findOne({ _id: req.params.id, deletedAt: { $exists: false } }).select('_id fullName');
  if (!user) throw new AppError('کاربر پیدا نشد', 404);
  const resetStrikes = Boolean(req.body?.resetStrikes);
  const result = resetStrikes
    ? await resetUserDeviceBans({ userId: user._id, adminId: req.session.user.id })
    : await adminHardwareUnbanUser({
      userId: user._id,
      adminId: req.session.user.id,
      resetStrikes: false
    });
  realtime.publishLiveEvent('content:update', { resource: 'users' });
  realtime.publishLiveEvent('content:update', { resource: 'tickets' });
  res.json({
    message: resetStrikes
      ? 'بن سخت‌افزاری رفع شد، حساب به حالت عادی بازگشت و شمارنده سابقه بن صفر شد.'
      : 'بن سخت‌افزاری رفع شد و حساب کاربر به حالت عادی (فعال) بازگشت.',
    ...result
  });
}));
router.post('/admin/users/:id/reset-device-bans', requireRole('admin'), audit('user.reset_device_bans', 'User'), asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new AppError('کاربر پیدا نشد', 404);
  const user = await User.findOne({ _id: req.params.id, deletedAt: { $exists: false } })
    .select('_id fullName username email mobile role status banCount hardwareBanActive lastKnownDeviceHashes activeSessions');
  if (!user) throw new AppError('کاربر پیدا نشد', 404);
  const reason = String(sanitizeObject(req.body || {}).reason || 'صفر کردن دیوایس بن‌ها و سابقه توسط مدیر').trim().slice(0, 180);
  const resetResult = await resetUserDeviceBans({
    userId: user._id,
    adminId: req.session.user.id,
    reason
  });
  const refreshedUser = await User.findById(user._id).select('-passwordHash -resetPasswordTokenHash -twoFactor.secret -twoFactor.pendingSecret -twoFactor.recoveryCodes');
  const summaryMap = refreshedUser ? await resolveBanSummaryForUsers([refreshedUser]) : new Map();
  const summary = refreshedUser ? summaryMap.get(String(refreshedUser._id)) : null;
  const safeUser = refreshedUser?.toObject ? (() => {
    const obj = refreshedUser.toObject();
    obj.activeSessions = (obj.activeSessions || []).map(({ _id, lastSeenAt, createdAt }) => ({ _id, lastSeenAt, createdAt }));
    delete obj.lastKnownDeviceHashes;
    return {
      ...obj,
      status: summary?.effectiveStatus || obj.status,
      banCount: Number(summary?.banCount ?? 0),
      hardwareBanActive: Boolean(summary?.hardwareBanActive),
      hardwareBanPermanent: Boolean(summary?.hardwareBanPermanent),
      hardwareBanUntil: summary?.hardwareBanUntil || null,
      activeDeviceBanKey: summary?.activeDeviceBanKey || ''
    };
  })() : null;
  realtime.publishLiveEvent('content:update', { resource: 'users' });
  realtime.publishLiveEvent('content:update', { resource: 'tickets' });
  res.json({
    message: 'سابقه دیوایس بن کاربر صفر شد، تمام بن‌های فعال دستگاه برداشته شد و وضعیت حساب به حالت فعال بازگشت.',
    user: safeUser,
    banSummary: resetResult
  });
}));
router.post('/admin/upload', imageUpload.array('images', 6), validateUploadedFiles, audit('upload.images', 'Upload'), asyncHandler(async (req, res) => {
  if (!req.files?.length) throw new AppError('تصویری برای ذخیره انتخاب نشده است', 422);
  const assets = await StoredAsset.insertMany(req.files.map((file) => ({
    filename: safeDisplayFilename(file.originalname),
    contentType: file.mimetype,
    size: file.size,
    hash: crypto.createHash('sha256').update(file.buffer).digest('hex'),
    data: file.buffer,
    visibility: 'public',
    createdBy: req.session.user.id
  })));
  res.json({ message: 'تصویر در فضای پایدار فروشگاه ذخیره شد', files: assets.map((asset) => `/api/media/${asset._id}`) });
}));

const discountValidation = [
  body('code').isLength({ min: 2, max: 40 }).withMessage('کد تخفیف معتبر نیست'),
  body('type').isIn(['percentage', 'fixed']).withMessage('نوع تخفیف معتبر نیست'),
  body('amount').isFloat({ min: 0 }).withMessage('مقدار تخفیف معتبر نیست'),
  body('minOrderAmount').optional({ checkFalsy: true }).isFloat({ min: 0 }).withMessage('حداقل سفارش معتبر نیست'),
  body('usageLimit').optional({ checkFalsy: true }).isInt({ min: 1 }).withMessage('سقف استفاده معتبر نیست'),
  body('perUserUsageLimit').optional({ checkFalsy: true }).isInt({ min: 1 }).withMessage('سقف استفاده هر کاربر معتبر نیست')
];

function discountPayload(bodyPayload) {
  const payload = sanitizeObject(bodyPayload);
  return {
    code: String(payload.code || '').trim(),
    type: payload.type,
    amount: Number(payload.amount),
    minOrderAmount: Number(payload.minOrderAmount || 0),
    usageLimit: payload.usageLimit ? Number(payload.usageLimit) : undefined,
    perUserUsageLimit: payload.perUserUsageLimit ? Number(payload.perUserUsageLimit) : 1,
    expiresAt: payload.expiresAt ? new Date(payload.expiresAt) : undefined,
    active: payload.active !== false
  };
}

router.post('/admin/discounts', requireRole('admin'), discountValidation, audit('create.discounts', 'DiscountCode'), asyncHandler(async (req, res) => {
  ensureValid(req);
  const item = await DiscountCode.create(discountPayload(req.body));
  realtime.publishLiveEvent('content:update', { resource: 'discounts' });
  res.status(201).json({ message: 'کد تخفیف ذخیره شد', item });
}));

router.put('/admin/discounts/:id', requireRole('admin'), discountValidation, audit('update.discounts', 'DiscountCode'), asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new AppError('کد تخفیف یافت نشد', 404);
  ensureValid(req);
  const item = await DiscountCode.findByIdAndUpdate(req.params.id, discountPayload(req.body), { returnDocument: 'after', runValidators: true });
  if (!item) throw new AppError('کد تخفیف یافت نشد', 404);
  realtime.publishLiveEvent('content:update', { resource: 'discounts' });
  res.json({ message: 'کد تخفیف به‌روزرسانی شد', item });
}));
router.get('/admin/analytics', requireRole('admin'), asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.set('Pragma', 'no-cache');
  res.set('Expires', '0');
  res.json(await analyticsSummary(AnalyticsEvent, req.query.days, { Order, Campaign }));
}));

function tehranDayStart(date = new Date()) {
  const iranOffsetMs = 3.5 * 60 * 60 * 1000;
  const shifted = new Date(date.getTime() + iranOffsetMs);
  shifted.setUTCHours(0, 0, 0, 0);
  return new Date(shifted.getTime() - iranOffsetMs);
}

async function buildAdminStats() {
  const lowStockSetting = await StoreSetting.findOne({ key: 'lowStockThreshold' }).select('value');
  const lowStockThreshold = Math.max(1, Math.min(1000, Number(lowStockSetting?.value || 5)));
  const now = new Date();
  const todayStart = tehranDayStart(now);
  const last30Days = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  const existing = { deletedAt: { $exists: false } };
  const [
    users, activeCustomers, newCustomers30d, products, orders,
    successfulSummary, refundedSummary, todaySummary, monthSummary, soldUnitsSummary,
    orderStatusRows, inventorySummary, pendingOrders, suspiciousOrders, suspiciousOrderList, failedOrders, failedPayments,
    abandonedCarts, lowStockProducts, lowStock, recentOrders, recentUsers, recentTickets, walletSummary,
    blockedUsers, onlineUsers, openTickets, discussionMessages, newsletterSubscribers,
    popularSearches, zeroResultSearches, salesByDay
  ] = await Promise.all([
    User.countDocuments(existing),
    User.countDocuments({ ...existing, role: 'customer', status: 'active' }),
    User.countDocuments({ ...existing, role: 'customer', createdAt: { $gte: last30Days } }),
    Product.countDocuments(existing),
    Order.countDocuments(existing),
    Order.aggregate([
      { $match: { ...existing, paymentStatus: 'success' } },
      { $group: { _id: null, gross: { $sum: '$finalAmount' }, count: { $sum: 1 }, discount: { $sum: '$discountTotal' }, shipping: { $sum: '$shippingCost' }, wallet: { $sum: '$walletUsed' }, gateway: { $sum: '$gatewayAmount' } } }
    ]),
    Order.aggregate([
      { $match: { ...existing, paymentStatus: 'success', status: 'refunded' } },
      { $group: { _id: null, total: { $sum: '$finalAmount' }, count: { $sum: 1 } } }
    ]),
    Order.aggregate([
      { $match: { ...existing, paymentStatus: 'success', status: { $ne: 'refunded' }, createdAt: { $gte: todayStart } } },
      { $group: { _id: null, total: { $sum: '$finalAmount' }, count: { $sum: 1 } } }
    ]),
    Order.aggregate([
      { $match: { ...existing, paymentStatus: 'success', status: { $ne: 'refunded' }, createdAt: { $gte: last30Days } } },
      { $group: { _id: null, total: { $sum: '$finalAmount' }, count: { $sum: 1 } } }
    ]),
    Order.aggregate([
      { $match: { ...existing, paymentStatus: 'success', status: { $ne: 'refunded' } } },
      { $unwind: '$items' },
      { $group: { _id: null, total: { $sum: '$items.quantity' } } }
    ]),
    Order.aggregate([{ $match: existing }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
    Product.aggregate([
      { $match: existing },
      {
        $group: {
          _id: null,
          totalStock: { $sum: { $ifNull: ['$stock', 0] } },
          inventoryValue: { $sum: { $multiply: [{ $ifNull: ['$stock', 0] }, { $ifNull: ['$discountPrice', '$price'] }] } },
          activeProducts: { $sum: { $cond: [{ $eq: ['$status', 'active'] }, 1, 0] } },
          draftProducts: { $sum: { $cond: [{ $eq: ['$status', 'draft'] }, 1, 0] } },
          outOfStockProducts: { $sum: { $cond: [{ $lte: [{ $ifNull: ['$stock', 0] }, 0] }, 1, 0] } },
          variantCount: { $sum: { $size: { $ifNull: ['$variants', []] } } },
          averagePrice: { $avg: '$price' }
        }
      }
    ]),
    Order.countDocuments({ ...existing, status: 'pending' }),
    Order.countDocuments({ ...existing, 'risk.reviewStatus': 'pending' }),
    Order.find({ ...existing, 'risk.reviewStatus': 'pending' })
      .populate('user', 'fullName mobile')
      .sort({ 'risk.score': -1, createdAt: -1 })
      .limit(8)
      .select('orderNumber finalAmount paymentStatus status risk createdAt user'),
    Order.countDocuments({ ...existing, $or: [{ paymentStatus: { $in: ['failed', 'cancelled'] } }, { status: 'canceled' }] }),
    Payment.countDocuments({ status: 'failed' }),
    Cart.countDocuments({ 'items.0': { $exists: true }, updatedAt: { $lte: new Date(now.getTime() - 24 * 60 * 60 * 1000) } }),
    Product.countDocuments({ ...existing, stock: { $lt: lowStockThreshold }, status: 'active' }),
    Product.find({ ...existing, stock: { $lt: lowStockThreshold }, status: 'active' }).sort('stock').limit(10).select('title stock sku productCode'),
    Order.find(existing).populate('user', 'fullName mobile email').sort('-createdAt').limit(8),
    User.find(existing).sort('-createdAt').limit(8).select('fullName mobile email role status createdAt'),
    SupportTicket.find(existing).sort('-createdAt').limit(8).select('subject status priority createdAt'),
    Wallet.aggregate([{ $group: { _id: null, total: { $sum: '$balance' } } }]),
    User.countDocuments({ ...existing, status: 'blocked' }),
    User.countDocuments({ ...existing, 'activeSessions.lastSeenAt': { $gte: new Date(now.getTime() - 2 * 60 * 1000) } }),
    SupportTicket.countDocuments({ ...existing, status: { $ne: 'closed' } }),
    ProductQuestion.countDocuments({ ...existing }),
    NewsletterSubscriber.countDocuments({ status: 'active' }),
    SearchTerm.find().sort('-count').limit(5),
    SearchTerm.find({ zeroResultCount: { $gt: 0 } }).sort('-zeroResultCount -lastSearchedAt').limit(8),
    Order.aggregate([
      { $match: { ...existing, paymentStatus: 'success', status: { $ne: 'refunded' } } },
      { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: '+03:30' } }, total: { $sum: '$finalAmount' }, count: { $sum: 1 } } },
      { $sort: { _id: -1 } },
      { $limit: 14 }
    ])
  ]);
  const grossRevenue = Number(successfulSummary[0]?.gross || 0);
  const refundedRevenue = Number(refundedSummary[0]?.total || 0);
  const revenue = Math.max(0, grossRevenue - refundedRevenue);
  const successfulOrders = Math.max(0, Number(successfulSummary[0]?.count || 0) - Number(refundedSummary[0]?.count || 0));
  const inventory = inventorySummary[0] || {};
  const ordersByStatus = Object.fromEntries(orderStatusRows.map((row) => [row._id || 'unknown', Number(row.count || 0)]));
  return {
    users, activeCustomers, newCustomers30d, products, orders, revenue, grossRevenue, refundedRevenue,
    successfulOrders, failedOrders,
    successRate: orders ? Math.round((successfulOrders / orders) * 1000) / 10 : 0,
    averageOrder: successfulOrders ? Math.round(revenue / successfulOrders) : 0,
    discountTotal: Number(successfulSummary[0]?.discount || 0),
    shippingRevenue: Number(successfulSummary[0]?.shipping || 0),
    walletSales: Number(successfulSummary[0]?.wallet || 0),
    gatewaySales: Number(successfulSummary[0]?.gateway || 0),
    soldUnits: Number(soldUnitsSummary[0]?.total || 0),
    todayRevenue: Number(todaySummary[0]?.total || 0),
    todayOrders: Number(todaySummary[0]?.count || 0),
    monthRevenue: Number(monthSummary[0]?.total || 0),
    monthOrders: Number(monthSummary[0]?.count || 0),
    pendingOrders, suspiciousOrders, suspiciousOrderList,
    pendingFulfillment: Number(ordersByStatus.paid || 0) + Number(ordersByStatus.processing || 0),
    shippedOrders: Number(ordersByStatus.shipped || 0),
    deliveredOrders: Number(ordersByStatus.delivered || 0),
    canceledOrders: Number(ordersByStatus.canceled || 0),
    refundedOrders: Number(ordersByStatus.refunded || 0),
    ordersByStatus,
    failedPayments, abandonedCarts,
    totalStock: Number(inventory.totalStock || 0),
    inventoryValue: Number(inventory.inventoryValue || 0),
    activeProducts: Number(inventory.activeProducts || 0),
    draftProducts: Number(inventory.draftProducts || 0),
    outOfStockProducts: Number(inventory.outOfStockProducts || 0),
    variantCount: Number(inventory.variantCount || 0),
    averageProductPrice: Math.round(Number(inventory.averagePrice || 0)),
    lowStockThreshold, lowStockProducts, lowStock, recentOrders, recentUsers, recentTickets, popularSearches, zeroResultSearches,
    walletTotal: Number(walletSummary[0]?.total || 0),
    blockedUsers, onlineUsers, openTickets, discussionMessages, newsletterSubscribers, salesByDay
  };
}

router.get('/admin/stats', requireRole('admin'), asyncHandler(async (req, res) => {
  res.json(await buildAdminStats());
}));



function paymentStatusTitle(status) {
  return {
    pending: 'در انتظار پرداخت',
    verifying: 'در حال بررسی',
    success: 'موفق',
    failed: 'ناموفق',
    cancelled: 'لغوشده'
  }[status] || status || '';
}

function exportDateSuffix() {
  return new Date().toISOString().slice(0, 10);
}

function sendAdminExport(req, res, basename, columns, rows, title) {
  if (req.path.endsWith('.xls')) return sendSpreadsheet(res, `${basename}-${exportDateSuffix()}.xls`, columns, rows, { title });
  return sendCsv(res, `${basename}-${exportDateSuffix()}.csv`, columns, rows);
}

router.get(['/admin/exports/dashboard.csv', '/admin/exports/dashboard.xls'], requireRole('admin'), audit('export.dashboard', 'Dashboard'), asyncHandler(async (req, res) => {
  const stats = await buildAdminStats();
  const metrics = [
    ['فروش', 'فروش خالص', stats.revenue, 'تومان', 'فروش تأییدشده پس از کسر سفارش‌های بازگشت‌وجه‌شده'],
    ['فروش', 'فروش ناخالص', stats.grossRevenue, 'تومان', 'جمع تمام پرداخت‌های موفق'],
    ['فروش', 'مبلغ بازگشت وجه', stats.refundedRevenue, 'تومان', 'سفارش‌های دارای وضعیت بازگشت وجه'],
    ['فروش', 'میانگین مبلغ سفارش موفق', stats.averageOrder, 'تومان', ''],
    ['فروش', 'فروش امروز', stats.todayRevenue, 'تومان', 'بر اساس ساعت ایران'],
    ['فروش', 'تعداد سفارش امروز', stats.todayOrders, 'سفارش', 'بر اساس ساعت ایران'],
    ['فروش', 'فروش ۳۰ روز اخیر', stats.monthRevenue, 'تومان', ''],
    ['فروش', 'سفارش ۳۰ روز اخیر', stats.monthOrders, 'سفارش', ''],
    ['فروش', 'تخفیف اعطاشده', stats.discountTotal, 'تومان', ''],
    ['فروش', 'درآمد ارسال', stats.shippingRevenue, 'تومان', ''],
    ['فروش', 'پرداخت از کیف پول', stats.walletSales, 'تومان', ''],
    ['فروش', 'پرداخت از درگاه', stats.gatewaySales, 'تومان', ''],
    ['سفارش', 'کل سفارش‌ها', stats.orders, 'سفارش', ''],
    ['سفارش', 'سفارش موفق', stats.successfulOrders, 'سفارش', ''],
    ['سفارش', 'سفارش ناموفق یا لغوشده', stats.failedOrders, 'سفارش', ''],
    ['سفارش', 'نرخ موفقیت', stats.successRate, 'درصد', ''],
    ['سفارش', 'ثبت‌شده و در انتظار', stats.pendingOrders, 'سفارش', ''],
    ['سفارش', 'در حال آماده‌سازی', stats.pendingFulfillment, 'سفارش', ''],
    ['سفارش', 'ارسال‌شده', stats.shippedOrders, 'سفارش', ''],
    ['سفارش', 'تحویل‌شده', stats.deliveredOrders, 'سفارش', ''],
    ['سفارش', 'لغوشده', stats.canceledOrders, 'سفارش', ''],
    ['سفارش', 'بازگشت وجه', stats.refundedOrders, 'سفارش', ''],
    ['سفارش', 'پرداخت ناموفق', stats.failedPayments, 'پرداخت', ''],
    ['سفارش', 'سبد رهاشده', stats.abandonedCarts, 'سبد', 'بیش از ۲۴ ساعت بدون تکمیل خرید'],
    ['محصول و انبار', 'کل محصولات', stats.products, 'محصول', ''],
    ['محصول و انبار', 'محصول فعال', stats.activeProducts, 'محصول', ''],
    ['محصول و انبار', 'محصول پیش‌نویس', stats.draftProducts, 'محصول', ''],
    ['محصول و انبار', 'محصول ناموجود', stats.outOfStockProducts, 'محصول', ''],
    ['محصول و انبار', 'محصول با موجودی کم', stats.lowStockProducts, 'محصول', `آستانه موجودی: ${stats.lowStockThreshold}`],
    ['محصول و انبار', 'کل واحدهای موجود', stats.totalStock, 'واحد', ''],
    ['محصول و انبار', 'ارزش تقریبی انبار', stats.inventoryValue, 'تومان', 'بر اساس قیمت فروش فعلی و موجودی'],
    ['محصول و انبار', 'تعداد حجم و تنوع', stats.variantCount, 'گزینه', ''],
    ['محصول و انبار', 'واحد فروخته‌شده', stats.soldUnits, 'واحد', 'فقط سفارش‌های پرداخت‌شده و بدون بازگشت وجه'],
    ['محصول و انبار', 'میانگین قیمت محصول', stats.averageProductPrice, 'تومان', ''],
    ['مشتری', 'کل حساب‌ها', stats.users, 'حساب', ''],
    ['مشتری', 'مشتری فعال', stats.activeCustomers, 'مشتری', ''],
    ['مشتری', 'مشتری جدید ۳۰ روز اخیر', stats.newCustomers30d, 'مشتری', ''],
    ['مشتری', 'کاربر آنلاین', stats.onlineUsers, 'کاربر', ''],
    ['مشتری', 'کاربر مسدود', stats.blockedUsers, 'کاربر', ''],
    ['مشتری', 'اعضای فعال اطلاعیه', stats.newsletterSubscribers, 'عضو', ''],
    ['عملیات', 'تیکت باز', stats.openTickets, 'تیکت', ''],
    ['عملیات', 'نظرات و پرسش‌های محصول', stats.discussionMessages, 'پیام', ''],
    ['مالی', 'موجودی کل کیف پول‌ها', stats.walletTotal, 'تومان', '']
  ].map(([category, metric, value, unit, note]) => ({ category, metric, value, unit, note }));
  for (const day of [...stats.salesByDay].reverse()) {
    metrics.push({ category: 'روند فروش روزانه', metric: day._id, value: day.total, unit: 'تومان', note: `${day.count} سفارش موفق` });
  }
  for (const product of stats.lowStock) {
    metrics.push({ category: 'هشدار انبار', metric: product.title, value: product.stock, unit: 'واحد', note: `SKU: ${product.sku || '—'} | کد: ${product.productCode || '—'}` });
  }
  for (const search of stats.popularSearches) {
    metrics.push({ category: 'جست‌وجوی کاربران', metric: search.term, value: search.count, unit: 'بار', note: `نتیجه آخر: ${search.lastResultCount || 0} | بدون نتیجه: ${search.zeroResultCount || 0}` });
  }
  sendAdminExport(req, res, 'chavill-dashboard', [
    { key: 'category', label: 'بخش' },
    { key: 'metric', label: 'شاخص' },
    { key: 'value', label: 'مقدار' },
    { key: 'unit', label: 'واحد' },
    { key: 'note', label: 'توضیح' }
  ], metrics, 'گزارش مدیریتی چویل');
}));

router.get(['/admin/exports/orders.csv', '/admin/exports/orders.xls'], requireRole('admin'), audit('export.orders', 'Order'), asyncHandler(async (req, res) => {
  const filter = buildAdminFilter('orders', req.query);
  const orders = await Order.find(filter)
    .populate('user', 'fullName username mobile email role status')
    .populate('adminNotes.by', 'fullName username')
    .sort('-createdAt')
    .lean();
  const payments = await Payment.find({ order: { $in: orders.map((order) => order._id) } })
    .select('_id order orderNumber type gateway amount currency authority refId cardPan status verificationStartedAt verifiedAt paidAt createdAt updatedAt')
    .sort('createdAt')
    .lean();
  const paymentMap = new Map();
  for (const payment of payments) {
    const key = String(payment.order || '');
    if (!paymentMap.has(key)) paymentMap.set(key, []);
    paymentMap.get(key).push(payment);
  }
  const rows = [];
  for (const order of orders) {
    const address = order.addressSnapshot || order.address || {};
    const orderPayments = paymentMap.get(String(order._id)) || [];
    const items = order.items?.length ? order.items : [{}];
    items.forEach((item, index) => rows.push({
      ...order,
      item,
      itemIndex: index + 1,
      itemCount: order.items?.length || 0,
      address,
      payments: orderPayments,
      paymentCount: orderPayments.length
    }));
  }
  const columns = [
    ['_id', 'شناسه داخلی سفارش'], ['orderNumber', 'شماره سفارش'],
    ['createdAt', 'تاریخ ثبت'], ['updatedAt', 'آخرین به‌روزرسانی'],
    ['user._id', 'شناسه مشتری'], ['user.fullName', 'نام مشتری'], ['user.username', 'نام کاربری'],
    ['user.mobile', 'موبایل مشتری'], ['user.email', 'ایمیل مشتری'], ['user.status', 'وضعیت حساب مشتری'],
    ['status', 'کد وضعیت سفارش'], ['statusTitle', 'وضعیت فارسی سفارش'],
    ['statusLabel', 'متن وضعیت سفارشی'], ['paymentStatus', 'کد وضعیت پرداخت'],
    ['paymentStatusTitle', 'وضعیت فارسی پرداخت'], ['subtotal', 'جمع کالاها'],
    ['discountTotal', 'جمع تخفیف'], ['shippingCost', 'هزینه ارسال'],
    ['walletUsed', 'پرداخت از کیف پول'], ['gatewayAmount', 'پرداخت از درگاه'],
    ['finalAmount', 'مبلغ نهایی'], ['shippingMethod', 'شناسه روش ارسال'],
    ['shippingMethodTitle', 'روش ارسال'], ['trackingCode', 'کد رهگیری'],
    ['trackingUrl', 'لینک رهگیری'], ['customerNote', 'یادداشت مشتری'],
    ['address.receiverName', 'نام گیرنده'], ['address.mobile', 'موبایل گیرنده'],
    ['address.province', 'استان'], ['address.city', 'شهر'],
    ['address.postalCode', 'کد پستی'], ['address.line', 'نشانی کامل'], ['address', 'اطلاعات کامل نشانی'],
    ['itemIndex', 'ردیف کالا'], ['itemCount', 'تعداد ردیف‌های سفارش'],
    ['item.product', 'شناسه محصول'], ['item.title', 'نام محصول'],
    ['item.variantSku', 'شناسه حجم یا تنوع'], ['item.volume', 'حجم انتخاب‌شده'],
    ['item.price', 'قیمت واحد'], ['item.quantity', 'تعداد'],
    ['itemTotal', 'مبلغ ردیف'], ['item.thumbnail', 'تصویر محصول'],
    ['attribution.source', 'UTM Source'], ['attribution.medium', 'UTM Medium'],
    ['attribution.campaign', 'UTM Campaign'], ['attribution.term', 'UTM Term'],
    ['attribution.content', 'UTM Content'], ['attribution.utmId', 'UTM ID'],
    ['attribution.clickId', 'Click ID'], ['attribution.landingPath', 'صفحه ورود'],
    ['attribution.capturedAt', 'زمان ثبت UTM'], ['paidAt', 'زمان پرداخت'],
    ['stockReservedAt', 'زمان رزرو موجودی'], ['stockReleasedAt', 'زمان آزادسازی موجودی'],
    ['coupon', 'شناسه کد تخفیف'], ['couponReservedAt', 'زمان رزرو کد تخفیف'],
    ['couponReleasedAt', 'زمان آزادسازی کد تخفیف'], ['paymentCount', 'تعداد تلاش پرداخت'],
    ['payments', 'جزئیات کامل پرداخت‌ها'], ['timeline', 'تاریخچه وضعیت‌ها'],
    ['adminNotes', 'یادداشت‌های مدیر'], ['items', 'همه اقلام سفارش']
  ].map(([key, label]) => ({
    key,
    label,
    value: (row) => {
      if (key === 'statusTitle') return orderStageTitle(row.status, row.statusLabel);
      if (key === 'paymentStatusTitle') return paymentStatusTitle(row.paymentStatus);
      if (key === 'itemTotal') return Number(row.item?.price || 0) * Number(row.item?.quantity || 0);
      return key.split('.').reduce((value, part) => value?.[part], row);
    }
  }));
  sendAdminExport(req, res, 'chavill-orders', columns, rows, 'گزارش کامل سفارش‌های چویل');
}));

router.get(['/admin/exports/products.csv', '/admin/exports/products.xls'], requireRole('admin'), audit('export.products', 'Product'), asyncHandler(async (req, res) => {
  const products = await Product.find(buildAdminFilter('products', req.query))
    .populate('category', 'title slug')
    .populate('categories', 'title slug')
    .populate('brand', 'title slug')
    .sort('-createdAt')
    .lean();
  const rows = [];
  for (const product of products) {
    const variants = product.variants?.length ? product.variants : [null];
    variants.forEach((variant, index) => rows.push({
      ...product,
      variant,
      variantIndex: variant ? index + 1 : '',
      variantCount: product.variants?.length || 0,
      categoryTitles: [product.category, ...(product.categories || [])].filter(Boolean).map((category) => category.title).filter((title, titleIndex, values) => values.indexOf(title) === titleIndex).join(' | '),
      categorySlugs: [product.category, ...(product.categories || [])].filter(Boolean).map((category) => category.slug).filter((slug, slugIndex, values) => values.indexOf(slug) === slugIndex).join(' | ')
    }));
  }
  const columns = [
    ['_id', 'شناسه داخلی محصول'], ['createdAt', 'تاریخ ایجاد'], ['updatedAt', 'آخرین به‌روزرسانی'],
    ['title', 'عنوان'], ['slug', 'نامک'], ['sku', 'SKU اصلی'], ['productCode', 'کد محصول'],
    ['shortDescription', 'توضیح کوتاه'], ['description', 'توضیحات کامل'],
    ['price', 'قیمت اصلی'], ['discountPrice', 'قیمت تخفیف‌خورده'], ['stock', 'موجودی کل'],
    ['status', 'وضعیت'], ['soldCount', 'تعداد فروش'],
    ['viewCount', 'تعداد بازدید'], ['ratingAverage', 'میانگین امتیاز'], ['ratingCount', 'تعداد امتیاز'],
    ['categoryTitles', 'دسته‌بندی‌ها'], ['categorySlugs', 'نامک دسته‌بندی‌ها'],
    ['category', 'دسته‌بندی اصلی کامل'], ['categories', 'همه دسته‌بندی‌ها'],
    ['brand._id', 'شناسه برند'], ['brand.title', 'برند'], ['brand.slug', 'نامک برند'], ['brandName', 'نام برند ثبت‌شده'],
    ['thumbnail', 'تصویر اصلی'], ['imageAlt', 'متن جایگزین تصویر'], ['gallery', 'گالری تصاویر'],
    ['tags', 'برچسب‌ها'], ['specifications', 'مشخصات کامل'],
    ['variantIndex', 'ردیف حجم یا تنوع'], ['variantCount', 'تعداد حجم و تنوع'],
    ['variant.sku', 'SKU حجم یا تنوع'], ['variant.title', 'عنوان حجم یا تنوع'],
    ['variant.capacity', 'حجم'], ['variant.size', 'اندازه'], ['variant.color', 'رنگ'],
    ['variant.model', 'مدل'], ['variant.weight', 'وزن'], ['variant.price', 'قیمت حجم یا تنوع'],
    ['variant.discountPrice', 'قیمت تخفیفی حجم یا تنوع'], ['variant.stock', 'موجودی حجم یا تنوع'],
    ['variant.image', 'تصویر حجم یا تنوع'], ['offer.active', 'آفر فعال'],
    ['offer.percent', 'درصد آفر'], ['offer.startsAt', 'شروع آفر'], ['offer.endsAt', 'پایان آفر'],
    ['flashSale.active', 'فروش ویژه فعال'], ['flashSale.price', 'قیمت فروش ویژه'],
    ['flashSale.startsAt', 'شروع فروش ویژه'], ['flashSale.endsAt', 'پایان فروش ویژه'],
    ['scheduledDiscount.active', 'تخفیف زمان‌بندی‌شده فعال'], ['scheduledDiscount.price', 'قیمت تخفیف زمان‌بندی‌شده'],
    ['scheduledDiscount.startsAt', 'شروع تخفیف زمان‌بندی‌شده'], ['scheduledDiscount.endsAt', 'پایان تخفیف زمان‌بندی‌شده'],
    ['publishAt', 'زمان انتشار'], ['seoTitle', 'عنوان سئو'], ['seoDescription', 'توضیحات سئو'],
    ['canonicalUrl', 'Canonical URL']
  ].map(([key, label]) => ({
    key,
    label,
    value: (row) => key.split('.').reduce((value, part) => value?.[part], row)
  }));
  sendAdminExport(req, res, 'chavill-products', columns, rows, 'گزارش کامل محصولات چویل');
}));

router.patch('/admin/orders/:id/status', requireRole('admin', 'product_manager'), audit('order.status', 'Order'), asyncHandler(async (req, res) => {
  const allowed = ['pending', 'paid', 'processing', 'shipped', 'delivered', 'canceled', 'refunded', 'custom'];
  if (!allowed.includes(req.body.status)) throw new AppError('وضعیت سفارش معتبر نیست', 422);
  const currentOrder = await Order.findOne({ _id: req.params.id, deletedAt: { $exists: false } });
  if (!currentOrder) throw new AppError('سفارش پیدا نشد', 404);
  if (req.body.status === 'refunded') throw new AppError('برچسب بازگشت وجه فقط بعد از عملیات واقعی استرداد پرداخت قابل ثبت است', 409);
  if (req.body.status === 'paid' && currentOrder.paymentStatus !== 'success') throw new AppError('سفارش بدون تأیید پرداخت درگاه نمی‌تواند پرداخت‌شده شود', 409);
  if (['processing', 'shipped', 'delivered'].includes(req.body.status) && currentOrder.risk?.fulfillmentHold) {
    throw new AppError('این سفارش مشکوک است؛ پیش از ادامه ارسال، بررسی امنیتی آن را تأیید کنید', 409);
  }
  if (req.body.status === 'canceled' && currentOrder.paymentStatus === 'success') throw new AppError('سفارش پرداخت‌شده فقط پس از استرداد واقعی وجه قابل لغو است', 409);
  if (req.body.status === 'canceled' && await Payment.exists({ order: currentOrder._id, status: 'verifying' })) throw new AppError('تأیید پرداخت این سفارش در حال انجام است؛ چند لحظه بعد دوباره بررسی کنید', 409);
  const statusChanged = req.body.status !== currentOrder.status;
  if (req.session.user.role === 'product_manager' && statusChanged && ['pending', 'paid', 'canceled', 'refunded'].includes(req.body.status)) throw new AppError('مدیر محصول اجازه تغییر وضعیت مالی یا لغو سفارش را ندارد', 403);
  const label = sanitizeObject(req.body).statusLabel;
  if (req.body.status === 'custom' && !label) throw new AppError('برای وضعیت دیگر، متن وضعیت را وارد کنید', 422);
  // Both tracking fields are left alone when the request does not mention them.
  // Overwriting them unconditionally meant any status change that omitted them
  // -- marking an order delivered, say -- erased the courier link and the
  // tracking code the customer had already been given.
  const editsTrackingUrl = req.body.trackingUrl !== undefined;
  const submittedTrackingUrl = req.body.trackingUrl ? safeHttpUrl(req.body.trackingUrl, { allowRelative: false }) : '';
  if (req.body.trackingUrl && !submittedTrackingUrl) throw new AppError('لینک رهگیری باید HTTP یا HTTPS باشد', 422);
  const trackingUrl = editsTrackingUrl ? submittedTrackingUrl : String(currentOrder.trackingUrl || '');

  // 40 characters holds every code we issue (16 today, 24 in the older format
  // still on historical orders) and any courier's own number an admin types
  // here. The previous 120 was a stale limit no real value came close to.
  const editsTrackingCode = req.body.trackingCode !== undefined;
  const trackingCode = editsTrackingCode
    ? String(req.body.trackingCode || '').trim().slice(0, 40)
    : String(currentOrder.trackingCode || '');
  // The label burns at تحویل به پست however the order gets there. Doing it only
  // in the scan route would leave a live sticker on a parcel an admin shipped
  // from the panel instead.
  const burnsLabel = req.body.status === QR_TERMINAL_STAGE;
  // The completion date is stamped the first time an order reaches «تحویل داده
  // شده» and never moved afterwards, because the archive sweep counts thirty
  // days from it and an admin re-saving an old order must not restart that.
  const marksDelivered = req.body.status === 'delivered' && !currentOrder.deliveredAt;
  // The same rule for the other terminal state. An order cancelled here is a
  // deliberate act by a person, so it starts the ordinary thirty-day archive
  // clock -- `abandonedAt` is deliberately not set, which is what keeps it out
  // of the much faster sweep for checkouts nobody ever paid for.
  const marksCanceled = req.body.status === 'canceled' && !currentOrder.canceledAt;
  let order = await Order.findOneAndUpdate({ _id: req.params.id, status: currentOrder.status }, { ...(burnsLabel || marksDelivered || marksCanceled ? { $currentDate: { ...(burnsLabel ? { qrBurnedAt: true } : {}), ...(marksDelivered ? { deliveredAt: true } : {}), ...(marksCanceled ? { canceledAt: true } : {}) } } : {}), $set: { status: req.body.status, statusLabel: String(label || '').slice(0, 160), shippingMethodTitle: String(sanitizeObject(req.body).shippingMethodTitle || currentOrder.shippingMethodTitle || '').slice(0, 160), trackingCode, trackingUrl }, $push: { timeline: { status: req.body.status, note: String(sanitizeObject(req.body).note || 'وضعیت سفارش به‌روزرسانی شد').slice(0, 500) } } }, { returnDocument: 'after', runValidators: true });
  if (!order) throw new AppError('وضعیت سفارش هم‌زمان تغییر کرده است؛ صفحه را تازه کنید', 409);
  if (req.body.status === 'canceled' && currentOrder.paymentStatus === 'pending') {
    await Payment.updateOne({ order: order._id, status: 'pending' }, { $set: { status: 'cancelled' } });
    await releaseWalletReservation(order._id, 'admin_cancelled');
    order = await Order.findById(order._id);
  }
  // Offered on every save of a shipped order, not only on the status change:
  // the courier link often arrives in a later edit than the one that shipped
  // it. dispatchShippingSms owns the whole decision -- whether there is a link
  // yet, and whether this order has already been texted -- so that a skip is
  // written to the log by the code that decided to skip, rather than being an
  // invisible condition out here.
  if (order.status === QR_TERMINAL_STAGE) dispatchShippingSms(order);
  if (order?.user) await Notification.create({ user: order.user, audience: 'user', category: 'orders', title: 'تغییر وضعیت سفارش', message: `وضعیت سفارش ${order.orderNumber} به ${orderStageTitle(req.body.status, label)} تغییر کرد`, actionUrl: `/tracking?id=${order._id}`, resourceType: 'order', resourceId: String(order._id) });
  res.json({ message: 'وضعیت سفارش به‌روزرسانی شد', order });
}));
// Cancel a paid order and put its units back on the shelf.
//
// A paid order cannot be cancelled through the status route -- that guard is
// deliberate, because the money has already been taken and the label must not
// claim a refund that never happened. The consequence was that a paid order's
// stock could never come back at all: the reservation had already been consumed
// into a permanent decrement at payment, and nothing reversed it.
//
// So this is the one path that reverses it. Money movement stays where it
// already lives (/admin/wallet-adjust, which has its own idempotency and audit
// trail); what this route owns is the inventory and the order's state. The
// admin confirms the refund actually happened, in writing, and that note is
// what the audit log carries.
router.post('/admin/orders/:id/refund-restock', requireRole('admin'), audit('order.refund-restock', 'Order'), asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new AppError('شناسه سفارش معتبر نیست', 422);
  const note = String(sanitizeObject(req.body).adminNote || '').trim();
  if (req.body.refundConfirmed !== true) throw new AppError('پیش از بازگرداندن موجودی، انجام استرداد وجه را تأیید کنید', 422);
  if (note.length < 8 || note.length > 500) throw new AppError('یادداشت مدیر باید بین ۸ تا ۵۰۰ کاراکتر باشد', 422);

  const current = await Order.findOne({ _id: req.params.id, deletedAt: { $exists: false } }).select('paymentStatus status');
  if (!current) throw new AppError('سفارش پیدا نشد', 404);
  if (current.paymentStatus !== 'success') throw new AppError('این مسیر فقط برای سفارش پرداخت‌شده است؛ سفارش پرداخت‌نشده را از تغییر وضعیت لغو کنید', 409);

  return runMongoUnit(async (session) => {
    // The single claim. Whoever wins this update owns the restock; a second
    // call -- a double click, two admins, a retried request -- finds
    // stockRestoredAt already set and does no inventory work at all.
    const claimed = await sessionQuery(Order.findOneAndUpdate(
      { _id: req.params.id, paymentStatus: 'success', stockRestoredAt: { $exists: false } },
      {
        $set: { stockRestoredAt: new Date(), status: 'refunded' },
        // The timeline is customer-facing: it gets the outcome only. The
        // admin's note is internal and goes to adminNotes, which is stripped
        // from every non-admin view of the order.
        $push: {
          timeline: { status: 'refunded', note: 'سفارش مرجوع شد' },
          adminNotes: { note: note.slice(0, 500), by: req.session.user.id }
        }
      },
      { returnDocument: 'after' }
    ), session);
    if (!claimed) {
      const existing = await sessionQuery(Order.findById(req.params.id), session);
      return res.json({ message: 'موجودی این سفارش قبلاً به انبار بازگشته است', order: existing, idempotentReplay: true });
    }

    for (const item of claimed.items) {
      // Giving back is unguarded by design -- these units are already ours.
      const movement = stockMovement(item, 1);
      const restored = await Product.updateOne(
        movement.filter,
        { ...movement.update, $inc: { ...movement.update.$inc, soldCount: -Math.abs(Number(item.quantity) || 0) } },
        sessionOptions(session, movement.options)
      );
      if (!restored.modifiedCount) throw new AppError(`بازگرداندن موجودی ${item.title} ناموفق بود`, 500);
    }

    await restoreReservedOrderCoupon(claimed, session);
    if (claimed.user) {
      await Notification.create({
        user: claimed.user,
        audience: 'user',
        category: 'orders',
        title: 'سفارش شما مرجوع شد',
        message: `سفارش ${claimed.orderNumber} مرجوع شد. مبلغ آن طبق هماهنگی بازگردانده می‌شود.`,
        actionUrl: `/tracking?id=${claimed._id}`,
        resourceType: 'order',
        resourceId: String(claimed._id)
      });
    }
    realtime.publishLiveEvent('order:update', { userId: String(claimed.user || '') });
    return res.json({ message: 'سفارش مرجوع شد و موجودی به انبار بازگشت', order: claimed });
  });
}));
// The label on its own, so the admin can see what is printed on the parcel.
router.get('/admin/orders/:id/label-qr', requireRole('admin', 'product_manager'), asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new AppError('سفارش پیدا نشد', 404);
  const order = await Order.findOne({ _id: req.params.id, deletedAt: { $exists: false } }).select('trackingCode qrBurnedAt').lean();
  if (!order?.trackingCode || order.qrBurnedAt) throw new AppError('برچسب فعالی برای این سفارش وجود ندارد', 404);
  const dataUrl = await qrDataUrl(order.trackingCode);
  res.type('png').send(Buffer.from(dataUrl.split(',')[1], 'base64'));
}));

// Everything needed to put the parcel together and hand it over: no prices,
// the full delivery address, what goes in the box, and the label to scan.
router.get('/admin/orders/:id/packing-slip', requireRole('admin', 'product_manager'), asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new AppError('سفارش پیدا نشد', 404);
  const order = await Order.findOne({ _id: req.params.id, deletedAt: { $exists: false } })
    .populate('user', 'fullName mobile').lean();
  if (!order) throw new AppError('سفارش پیدا نشد', 404);
  // A burned label is not reprinted: the parcel has already gone to the post
  // office, and a second live-looking sticker would only confuse the scan.
  const qrImage = order.trackingCode && !order.qrBurnedAt
    ? await qrDataUrl(order.trackingCode).catch(() => '')
    : '';
  res.type('html').send(packingSlipDocument(order, qrImage, await currentCompanyProfile()));
}));

router.get('/admin/orders/:id/details', requireRole('admin', 'product_manager'), asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new AppError('شناسه سفارش معتبر نیست', 422);
  const order = await Order.findOne({ _id: req.params.id, deletedAt: { $exists: false } }).populate('user', 'fullName mobile email').lean();
  if (!order) throw new AppError('سفارش پیدا نشد', 404);
  const isAdmin = req.session.user.role === 'admin';
  if (!isAdmin) {
    delete order.idempotencyKey;
    delete order.securityContext;
    delete order.attribution;
    delete order.adminNotes;
    delete order.coupon;
    delete order.couponReservedAt;
    delete order.couponReleasedAt;
    order.risk = {
      level: order.risk?.level || 'low',
      reviewStatus: order.risk?.reviewStatus || 'clear',
      fulfillmentHold: Boolean(order.risk?.fulfillmentHold)
    };
  }
  const workflowStatuses = ['pending', 'paid', 'processing', 'shipped', 'delivered', 'canceled', 'refunded', 'custom'];
  const allowedWorkflowStatuses = isAdmin
    ? workflowStatuses
    : [...new Set([order.status, 'processing', 'shipped', 'delivered', 'custom'])];
  res.json({
    order,
    editable: false,
    workflowEditable: true,
    riskReviewEditable: isAdmin,
    allowedWorkflowStatuses
  });
}));
router.patch('/admin/orders/:id/risk-review', requireRole('admin'), audit('order.risk-review', 'Order'), asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new AppError('شناسه سفارش معتبر نیست', 422);
  const decision = String(req.body.decision || '').trim();
  if (!['approved', 'rejected'].includes(decision)) throw new AppError('نتیجه بررسی سفارش معتبر نیست', 422);
  const note = String(sanitizeObject(req.body).note || '').trim().slice(0, 500);
  const order = await Order.findOneAndUpdate(
    { _id: req.params.id, deletedAt: { $exists: false }, 'risk.reviewStatus': { $in: ['pending', 'approved', 'rejected'] } },
    {
      $set: {
        'risk.reviewStatus': decision,
        'risk.fulfillmentHold': decision !== 'approved',
        'risk.reviewedAt': new Date(),
        'risk.reviewedBy': req.session.user.id,
        'risk.reviewNote': note
      }
    },
    { returnDocument: 'after', runValidators: true }
  );
  if (!order) throw new AppError('سفارش مشکوک برای بررسی پیدا نشد', 404);
  await Notification.create({
    audience: 'admin',
    category: 'payments',
    title: decision === 'approved' ? 'بررسی سفارش تأیید شد' : 'ارسال سفارش همچنان متوقف است',
    message: `نتیجه بررسی سفارش ${order.orderNumber} ثبت شد`,
    actionUrl: `${env.adminPanelPath}#orders`,
    resourceType: 'order',
    resourceId: String(order._id)
  });
  res.json({
    message: decision === 'approved' ? 'سفارش تأیید شد و توقف ارسال برداشته شد' : 'سفارش رد شد و توقف ارسال باقی ماند',
    risk: order.risk
  });
}));
router.patch('/admin/orders/:id/details', requireRole('admin'), audit('order.delivery-details', 'Order'), asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new AppError('شناسه سفارش معتبر نیست', 422);
  const exists = await Order.exists({ _id: req.params.id, deletedAt: { $exists: false } });
  if (!exists) throw new AppError('سفارش پیدا نشد', 404);
  throw new AppError('اطلاعات ثبت‌شده خریدار و یادداشت سفارش قابل ویرایش نیست', 403);
}));
/* Review approval is gone. A review can only be written by someone with a
   delivered order for the product, so there was never a class of review the
   approval step could catch that the delivery gate had not already let in --
   it only meant an honest buyer's words sat unread for a day. Reviews are
   still deletable through the ordinary admin resource routes if one does turn
   out to be abusive, and the automated protection (write rate limiting and
   sanitizeObject) is untouched. Product QUESTIONS are a different workflow on
   a different model and keep their own moderation: see the discussion routes,
   which still honour status and deletedAt. */
/* --------------------------------------------------------------------------
 * «تخفیف ویژه»: the batch.
 *
 * The admin types a percentage into as many product rows as they like, then
 * once -- in the toolbar -- a duration in minutes, and presses فعال‌سازی. Nothing
 * is live until that press: this route is the only thing that writes
 * specialDiscount, and it writes the whole batch in one go so every product in
 * it shares an expiry to the millisecond. A per-row save would have left the
 * section counting down to several different moments.
 *
 * What is stored is the instant it ends, not the minutes. Minutes would have to
 * be counted from something, and whatever that something was would drift; an
 * instant is compared to `now` by every reader and needs no sweeping.
 * -------------------------------------------------------------------------- */
const SPECIAL_DISCOUNT_MAX_MINUTES = 60 * 24 * 30;

router.patch('/admin/products/special-discount', requireAuth, requireRole('admin', 'product_manager'), audit('product.special-discount', 'Product'), asyncHandler(async (req, res) => {
  const input = sanitizeObject(req.body || {});

  // Clearing the whole campaign: one press, everything back to full price.
  if (input.clear === true || input.clear === 'true') {
    const result = await Product.updateMany(
      { 'specialDiscount.active': true },
      { $set: { 'specialDiscount.active': false }, $unset: { 'specialDiscount.expiresAt': '' } }
    );
    realtime.publishLiveEvent('content:update', { resource: 'products' });
    return res.json({ message: 'تخفیف ویژه همه محصولات برداشته شد', cleared: result.modifiedCount || 0 });
  }

  const minutes = Number(input.minutes);
  if (!Number.isFinite(minutes) || minutes < 1 || minutes > SPECIAL_DISCOUNT_MAX_MINUTES) {
    throw new AppError('مدت تخفیف ویژه باید بین ۱ دقیقه تا ۳۰ روز باشد', 422, { field: 'minutes' });
  }

  const items = Array.isArray(input.items) ? input.items : [];
  if (!items.length) throw new AppError('هیچ محصولی برای تخفیف ویژه انتخاب نشده است', 422, { field: 'items' });
  if (items.length > 200) throw new AppError('حداکثر ۲۰۰ محصول در یک نوبت قابل انتخاب است', 422, { field: 'items' });

  // Every row is checked before anything is written: a batch that is half
  // applied is worse than one that is refused, because the admin cannot see
  // which half took.
  const prepared = items.map((entry) => {
    const id = String(entry?.product || '');
    const percent = Number(entry?.percent);
    if (!mongoose.isValidObjectId(id)) throw new AppError('یکی از محصولات انتخاب‌شده معتبر نیست', 422);
    if (!Number.isFinite(percent) || percent < 1 || percent > 90) {
      throw new AppError('درصد تخفیف هر محصول باید عددی بین ۱ تا ۹۰ باشد', 422, { field: 'percent' });
    }
    return { id, percent: Math.round(percent) };
  });

  const startedAt = new Date();
  const expiresAt = new Date(startedAt.getTime() + Math.round(minutes) * 60_000);
  const found = await Product.find({ _id: { $in: prepared.map((row) => row.id) }, deletedAt: { $exists: false } }).select('_id').lean();
  const known = new Set(found.map((row) => String(row._id)));
  const missing = prepared.filter((row) => !known.has(row.id));
  if (missing.length) throw new AppError('یکی از محصولات انتخاب‌شده دیگر در دسترس نیست', 404);

  await Product.bulkWrite(prepared.map((row) => ({
    updateOne: {
      filter: { _id: row.id },
      update: { $set: { specialDiscount: { active: true, percent: row.percent, startedAt, expiresAt } } }
    }
  })));

  // The homepage and the catalogue both hold cached copies priced the old way.
  realtime.publishLiveEvent('content:update', { resource: 'products' });
  res.json({
    message: `تخفیف ویژه برای ${prepared.length.toLocaleString('fa-IR')} محصول تا ${expiresAt.toLocaleString('fa-IR')} فعال شد`,
    count: prepared.length,
    expiresAt,
    minutes: Math.round(minutes)
  });
}));

/* The per-product «تخفیف ویژه» route lived here and wrote `offer`. It is gone
   twice over: the button that called it was replaced by the batch flow in the
   product list, and `offer` now means the general site-settings discount, which
   deliberately does NOT feed the homepage section. The batch route above writes
   `specialDiscount` instead. */

async function hardDeleteProduct(productId) {
  const product = await Product.findById(productId);
  if (!product) throw new AppError('محصول یافت نشد', 404);

  await Promise.all([
    Cart.updateMany({}, { $pull: { items: { product: product._id }, savedForLater: { product: product._id } } }),
    User.updateMany({}, { $pull: { wishlist: product._id } }),
    Review.deleteMany({ product: product._id }),
    ProductQuestion.deleteMany({ product: product._id }),
    StockNotification.deleteMany({ product: product._id }),
    PriceChangeLog.deleteMany({ product: product._id })
  ]);

  await Product.findByIdAndDelete(product._id);
}

async function hardDeleteUser(userId, actorId) {
  if (!mongoose.isValidObjectId(userId)) throw new AppError('شناسه کاربر معتبر نیست', 422);
  if (String(userId) === String(actorId)) throw new AppError('حسابی که با آن وارد شده‌اید از این بخش قابل حذف نیست', 409);
  const user = await User.findById(userId).select('role fullName');
  if (!user) throw new AppError('کاربر پیدا نشد یا قبلاً حذف شده است', 404);
  if (user.role === 'admin') {
    const anotherAdminExists = await User.exists({ _id: { $ne: user._id }, role: 'admin', status: 'active', deletedAt: { $exists: false } });
    if (!anotherAdminExists) throw new AppError('آخرین مدیر فعال فروشگاه قابل حذف نیست', 409);
  }

  const [payments, tickets, wallet] = await Promise.all([
    Payment.find({ user: user._id }).select('_id'),
    SupportTicket.find({ user: user._id }).select('attachments replies.attachments'),
    Wallet.findOne({ user: user._id }).select('_id')
  ]);
  const paymentIds = payments.map((payment) => payment._id);
  const attachmentIds = tickets
    .flatMap((ticket) => [...(ticket.attachments || []), ...(ticket.replies || []).flatMap((reply) => reply.attachments || [])])
    .map((attachment) => attachment.storageKey)
    .filter((key) => mongoose.isValidObjectId(key));

  const discountCodes = await DiscountCode.find({ 'usedBy.user': user._id }).select('usedBy usedCount');
  await Promise.all(discountCodes.map((discount) => {
    const usage = (discount.usedBy || []).filter((entry) => String(entry.user) === String(user._id)).reduce((sum, entry) => sum + Number(entry.count || 0), 0);
    return DiscountCode.updateOne(
      { _id: discount._id },
      { $pull: { usedBy: { user: user._id } }, $inc: { usedCount: -Math.min(usage, Number(discount.usedCount || 0)) } }
    );
  }));

  await Promise.all([
    Cart.deleteMany({ user: user._id }),
    Address.deleteMany({ user: user._id }),
    ReturnRequest.deleteMany({ user: user._id }),
    Review.deleteMany({ user: user._id }),
    ProductQuestion.deleteMany({ user: user._id }),
    StockNotification.deleteMany({ user: user._id }),
    SearchTerm.deleteMany({ user: user._id }),
    NewsletterSubscriber.deleteMany({ user: user._id }),
    SupportTicket.deleteMany({ user: user._id }),
    Notification.deleteMany({ user: user._id }),
    AnalyticsEvent.deleteMany({ user: user._id }),
    WalletTransaction.deleteMany({ $or: [{ user: user._id }, { initiatedBy: user._id }] }),
    wallet ? Wallet.deleteOne({ _id: wallet._id }) : Promise.resolve(),
    paymentIds.length ? PaymentLog.deleteMany({ payment: { $in: paymentIds } }) : Promise.resolve(),
    Payment.deleteMany({ user: user._id }),
    Order.deleteMany({ user: user._id }),
    AdminLog.deleteMany({ admin: user._id }),
    AnnouncementDispatch.deleteMany({ createdBy: user._id }),
    PriceChangeLog.deleteMany({ changedBy: user._id }),
    attachmentIds.length ? StoredAsset.deleteMany({ _id: { $in: attachmentIds }, visibility: 'private' }) : Promise.resolve(),
    StoredAsset.deleteMany({ createdBy: user._id, visibility: 'private' }),
    User.updateMany({ invitedBy: user._id }, { $unset: { invitedBy: '' } }),
    User.updateMany({}, { $pull: { adminNotes: { by: user._id } } }),
    Order.updateMany({}, { $pull: { adminNotes: { by: user._id } } }),
    SupportTicket.updateMany({}, { $pull: { replies: { by: user._id } } }),
    Notification.updateMany({}, { $pull: { readBy: user._id, dismissedBy: user._id } }),
    HomepageBanner.updateMany({ createdBy: user._id }, { $unset: { createdBy: '' } }),
    HomepageBanner.updateMany({ updatedBy: user._id }, { $unset: { updatedBy: '' } }),
    ContentPage.updateMany({ updatedBy: user._id }, { $unset: { updatedBy: '' } }),
    StoredAsset.updateMany({ createdBy: user._id, visibility: 'public' }, { $unset: { createdBy: '' } })
  ]);
  await User.deleteOne({ _id: user._id });
}

function buildAdminFilter(name, queryParams) {
  const filter = {};
  if (queryParams.includeDeleted !== 'true') filter.deletedAt = { $exists: false };
  if (queryParams.search) {
    const search = new RegExp(escapeRegExp(String(queryParams.search).slice(0, 120)), 'i');
    if (['products', 'categories', 'banners', 'campaigns'].includes(name)) filter.title = search;
    if (name === 'users') filter.$or = [{ fullName: search }, { mobile: search }, { email: search }, { username: search }];
    if (name === 'orders') filter.$or = [{ orderNumber: search }, { trackingCode: search }];
  }
  if (queryParams.status) {
    if (name === 'orders' && queryParams.status === 'other') filter.status = { $nin: ['pending', 'paid', 'processing', 'shipped', 'delivered', 'canceled', 'refunded'] };
    else filter.status = queryParams.status;
  }
  if (queryParams.role && name === 'users') filter.role = queryParams.role;
  if (queryParams.category && name === 'products') filter.category = queryParams.category;
  if (queryParams.paymentStatus && name === 'orders') filter.paymentStatus = queryParams.paymentStatus;
  if (queryParams.minPrice && name === 'products') filter.price = { ...(filter.price || {}), $gte: Number(queryParams.minPrice) };
  if (queryParams.maxPrice && name === 'products') filter.price = { ...(filter.price || {}), $lte: Number(queryParams.maxPrice) };
  if (queryParams.stockStatus === 'low' && name === 'products') filter.stock = { $lt: 5 };
  if (queryParams.stockStatus === 'out' && name === 'products') filter.stock = { $lte: 0 };
  if (queryParams.from || queryParams.to) filter.createdAt = { ...(queryParams.from ? { $gte: new Date(queryParams.from) } : {}), ...(queryParams.to ? { $lte: new Date(queryParams.to) } : {}) };
  return filter;
}

function requireResourceAccess(resource, action) {
  return (req, res, next) => {
    if (!canManageResource(req.session?.user?.role, resource, action)) {
      return next(new AppError('دسترسی به این منبع مدیریتی مجاز نیست', 403));
    }
    next();
  };
}

function adminResourcePayload(name, bodyPayload) {
  const payload = sanitizeObject(bodyPayload);
  if (name === 'products' && Object.prototype.hasOwnProperty.call(bodyPayload || {}, 'description')) {
    payload.description = sanitizeProductDescription(bodyPayload.description);
  }
  for (const field of ['_id', '__v', 'createdAt', 'updatedAt', 'passwordHash', 'resetPasswordTokenHash', 'twoFactor', 'activeSessions']) delete payload[field];
  const allowlists = {
    // Wallet credit is deliberately absent. It is edited on the same form, but
    // the money itself still moves through POST /admin/wallet-adjust, which
    // owns the Idempotency-Key contract, the balance guard and the
    // WalletTransaction ledger entry. Letting an amount ride along in this
    // generic $set would have been a second, weaker way to change a balance --
    // no ledger row, no replay protection, no audit of the amount. The merge
    // asked for was a UI one, and that is where it belongs.
    users: new Set(['fullName', 'username', 'email', 'mobile', 'role', 'status']),
    orders: new Set(['shippingMethodTitle', 'trackingCode', 'trackingUrl']),
    categories: new Set(['title', 'visible', 'children'])
  };
  const allowlist = allowlists[name];
  if (!allowlist) return payload;
  return Object.fromEntries(Object.entries(payload).filter(([field]) => allowlist.has(field)));
}

/**
 * The identity fields on the admin's user-edit form -- full name and username --
 * validated and conflict-checked together, so an admin sets both in one save.
 *
 * The username rules are the registration rules: the shared USERNAME_PATTERN,
 * and a case-insensitive uniqueness check (the schema lowercases the column, so
 * comparing the lowercased request against it is the whole check). A blank
 * username on the form means "leave it as it is" rather than "clear it" -- an
 * account with no username has no way to sign in.
 *
 * `targetId` is the account being edited, excluded from every conflict lookup so
 * a no-op save of a user's own name never reports a conflict with themselves.
 */
async function applyAdminUserIdentity(payload, targetId) {
  if (payload.fullName !== undefined) {
    payload.fullName = String(payload.fullName).trim().replace(/\s+/g, ' ');
    if (payload.fullName.length < 2 || payload.fullName.length > 120) {
      throw new AppError('نام و نام خانوادگی باید بین ۲ تا ۱۲۰ کاراکتر باشد', 422, { field: 'fullName' });
    }
    payload.fullNameKey = identityNameKey(payload.fullName);
    if (await User.exists({
      ...(targetId ? { _id: { $ne: targetId } } : {}),
      $or: [{ fullNameKey: payload.fullNameKey }, { fullName: legacyFullNamePattern(payload.fullName) }]
    })) {
      throw new AppError('این نام برای حساب دیگری ثبت شده است', 409, { field: 'fullName' });
    }
  }

  // The other two unique columns on the account, held to the same rules as the
  // username above: normalise first, then check the normalised value against
  // every other live account. A blank field means "leave it as it is" rather
  // than "clear it" -- both of these are sign-in identifiers and a wipe is far
  // more likely to be an empty input than an intention.
  if (payload.mobile !== undefined) {
    const raw = String(payload.mobile || '').trim();
    if (!raw) {
      delete payload.mobile;
    } else {
      const mobile = normalizeIranMobile(raw);
      if (!mobile) throw new AppError('شماره موبایل معتبر نیست؛ باید ۱۱ رقم و با ۰۹ شروع شود', 422, { field: 'mobile' });
      if (await User.exists({
        ...(targetId ? { _id: { $ne: targetId } } : {}),
        mobile,
        deletedAt: { $exists: false }
      })) {
        throw new AppError('این شماره موبایل قبلاً برای حساب دیگری ثبت شده است', 409, { field: 'mobile' });
      }
      payload.mobile = mobile;
    }
  }

  if (payload.email !== undefined) {
    const email = String(payload.email || '').trim().toLowerCase();
    if (!email) {
      delete payload.email;
    } else {
      if (email.length > 160 || !/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(email)) {
        throw new AppError('ایمیل معتبر نیست', 422, { field: 'email' });
      }
      if (await User.exists({
        ...(targetId ? { _id: { $ne: targetId } } : {}),
        email,
        deletedAt: { $exists: false }
      })) {
        throw new AppError('این ایمیل قبلاً برای حساب دیگری ثبت شده است', 409, { field: 'email' });
      }
      payload.email = email;
    }
  }

  if (payload.username !== undefined) {
    const username = String(payload.username || '').trim().toLowerCase();
    if (!username) {
      delete payload.username;
    } else {
      if (!USERNAME_PATTERN.test(username)) {
        throw new AppError('نام کاربری معتبر نیست؛ ۳ تا ۶۰ کاراکتر شامل حروف انگلیسی، عدد، نقطه، خط تیره یا زیرخط', 422, { field: 'username' });
      }
      if (await User.exists({
        ...(targetId ? { _id: { $ne: targetId } } : {}),
        username,
        deletedAt: { $exists: false }
      })) {
        throw new AppError('این نام کاربری قبلاً برای حساب دیگری ثبت شده است', 409, { field: 'username' });
      }
      payload.username = username;
    }
  }
}

function normalizeCategoryBranches(value, state = { count: 0 }, depth = 0) {
  if (!Array.isArray(value)) return [];
  if (depth > 30) throw new AppError('عمق زیرمجموعه‌های دسته‌بندی بیش از حد مجاز است', 422);
  return value.map((raw) => {
    state.count += 1;
    if (state.count > 500) throw new AppError('تعداد زیرمجموعه‌های ارسالی بیش از حد مجاز است', 422);
    const title = String(raw?.title || '').trim().replace(/\s+/g, ' ').slice(0, 120);
    if (!title) throw new AppError('عنوان همه زیرمجموعه‌ها الزامی است', 422);
    const id = raw?.id && mongoose.isValidObjectId(raw.id) ? String(raw.id) : '';
    return { id, title, children: normalizeCategoryBranches(raw?.children, state, depth + 1) };
  });
}

function makeCategorySlug(title) {
  const base = slugify(String(title || ''), { lower: true, strict: true, locale: 'fa' }) || 'category';
  return `${base}-${crypto.randomBytes(4).toString('hex')}`;
}

async function createCategoryBranches(branches, parent, createdIds = []) {
  for (const [order, branch] of branches.entries()) {
    const item = await Category.create({
      title: branch.title,
      slug: makeCategorySlug(branch.title),
      parent,
      order,
      visible: true
    });
    createdIds.push(item._id);
    await createCategoryBranches(branch.children, item._id, createdIds);
  }
  return createdIds;
}

async function syncCategoryBranches(branches, parent) {
  for (const [order, branch] of branches.entries()) {
    let item;
    if (branch.id) {
      item = await Category.findOne({ _id: branch.id, parent, deletedAt: { $exists: false } });
      if (!item) throw new AppError('ساختار زیرمجموعه تغییر نامعتبر دارد؛ صفحه را تازه‌سازی کنید', 409);
      item.title = branch.title;
      item.order = order;
      await item.save();
    } else {
      item = await Category.create({ title: branch.title, slug: makeCategorySlug(branch.title), parent, order, visible: true });
    }
    await syncCategoryBranches(branch.children, item._id);
  }
}

async function createCategoryTree(payload) {
  const title = String(payload.title || '').trim().replace(/\s+/g, ' ').slice(0, 120);
  if (!title) throw new AppError('عنوان دسته‌بندی الزامی است', 422);
  const branches = normalizeCategoryBranches(payload.children);
  const createdIds = [];
  try {
    const root = await Category.create({ title, slug: makeCategorySlug(title), order: 0, visible: payload.visible !== false });
    createdIds.push(root._id);
    await createCategoryBranches(branches, root._id, createdIds);
    return root;
  } catch (error) {
    if (createdIds.length) await Category.deleteMany({ _id: { $in: createdIds } }).catch(() => {});
    throw error;
  }
}

async function updateCategoryTree(id, payload) {
  const root = await Category.findById(id);
  if (!root) throw new AppError('دسته‌بندی پیدا نشد', 404);
  if (payload.title !== undefined) {
    const title = String(payload.title || '').trim().replace(/\s+/g, ' ').slice(0, 120);
    if (!title) throw new AppError('عنوان دسته‌بندی الزامی است', 422);
    root.title = title;
  }
  if (payload.visible !== undefined) root.visible = payload.visible === true || payload.visible === 'true';
  await root.save();
  const branches = normalizeCategoryBranches(payload.children);
  await syncCategoryBranches(branches, root._id);
  return root;
}

function productLowestCurrentPrice(product) {
  if (!product) return 0;
  const variants = Array.isArray(product.variants) ? product.variants : [];
  if (variants.length) return Math.min(...variants.map((variant) => Number(effectivePrice(product, variant) || 0)));
  return Number(effectivePrice(product) || 0);
}

async function sendProductChangeNotifications(before, after, changedBy) {
  if (!before || !after) return;
  const oldPrice = productLowestCurrentPrice(before);
  const newPrice = productLowestCurrentPrice(after);
  if (newPrice >= 0 && oldPrice > 0 && newPrice < oldPrice) {
    await PriceChangeLog.create({
      product: after._id,
      oldPrice,
      newPrice,
      changedBy,
      reason: 'کاهش قیمت قابل پرداخت'
    });
    const interestedUsers = await User.find({
      wishlist: after._id,
      status: 'active',
      deletedAt: { $exists: false }
    }).select('_id');
    if (interestedUsers.length) {
      await Notification.insertMany(interestedUsers.map((user) => ({
        user: user._id,
        audience: 'user',
        category: 'products',
        title: 'قیمت یکی از علاقه‌مندی‌ها کم شد',
        message: `${after.title} از ${oldPrice.toLocaleString('fa-IR')} به ${newPrice.toLocaleString('fa-IR')} تومان رسیده است`,
        actionUrl: `/product/${encodeURIComponent(after.slug)}`,
        resourceType: 'product',
        resourceId: String(after._id)
      })), { ordered: false });
    }
  }

  const waits = await StockNotification.find({ product: after._id, notifiedAt: { $exists: false } });
  const ready = waits.filter((wait) => {
    const sku = String(wait.variantSku || '');
    if (!sku) return Number(before.stock || 0) <= 0 && Number(after.stock || 0) > 0;
    const oldVariant = (before.variants || []).find((variant) => variant.sku === sku);
    const newVariant = (after.variants || []).find((variant) => variant.sku === sku);
    return Number(oldVariant?.stock || 0) <= 0 && Number(newVariant?.stock || 0) > 0;
  });
  if (!ready.length) return;
  await Notification.insertMany(ready.map((wait) => {
    const variant = (after.variants || []).find((item) => item.sku === wait.variantSku);
    const volume = variant?.capacity || variant?.title || '';
    return {
      user: wait.user,
      audience: 'user',
      category: 'inventory',
      title: 'محصول دوباره موجود شد',
      message: `${after.title}${volume ? `، حجم ${volume}` : ''} دوباره موجود شده است`,
      actionUrl: `/product/${encodeURIComponent(after.slug)}`,
      resourceType: 'product',
      resourceId: String(after._id)
    };
  }), { ordered: false });
  await StockNotification.updateMany({ _id: { $in: ready.map((wait) => wait._id) } }, { $set: { notifiedAt: new Date() } });

  // The in-app notice is written and the requests are consumed above, so the
  // admin's save is complete and correct before any SMS is attempted. The send
  // is deliberately detached: a slow or failing SMS gateway must not hold up a
  // stock update, and it must never be able to undo one.
  //
  // The requests are marked used before the message goes out rather than after.
  // That trades a lost message on gateway failure -- which is logged, and which
  // the in-app notification already covers -- for the guarantee that a customer
  // is never texted twice because an admin saved the form again.
  dispatchBackInStockSms(after, ready).catch((error) => logger.warn('back-in-stock sms dispatch failed', { error: error.message }));
}

/**
 * Tell the customer their parcel has gone to the post office.
 *
 * Detached on purpose: the order has already moved by the time this runs, and a
 * slow or failing SMS gateway must never hold up or undo that transition. Every
 * outcome is logged, including the skips, so a missing message can be explained
 * later without digging.
 *
 * Only a verified mobile is used. An unverified number has not been shown to
 * belong to the account, so it is not a number this shop may message.
 */
async function dispatchShippingSms(order) {
  const orderId = String(order?._id || '');
  try {
    if (!env.smsIr.shippingTemplateId) {
      logger.info('shipping sms skipped: no template configured', { order: orderId });
      return;
    }
    // The link in this message is the courier's own tracking page, typed in by
    // the admin. There is no sensible substitute: an internal URL would send the
    // customer somewhere that cannot tell them where their parcel is. So until
    // that link exists there is nothing worth texting, and the message waits
    // for the admin to add it rather than going out broken.
    if (!order.trackingUrl) {
      logger.info('shipping sms deferred: no courier tracking url yet', { order: orderId });
      return;
    }
    if (!order.user) {
      logger.info('shipping sms skipped: guest order has no account', { order: orderId });
      return;
    }
    const customer = await User.findOne({
      _id: order.user,
      status: 'active',
      deletedAt: { $exists: false },
      mobileVerifiedAt: { $exists: true, $ne: null }
    }).select('mobile fullName').lean();
    if (!customer?.mobile) {
      logger.info('shipping sms skipped: no verified mobile', { order: orderId, user: String(order.user) });
      return;
    }

    // Claim the send before making it. Two admins saving the same order at once
    // would otherwise both pass the checks above and both text the customer.
    const claimed = await Order.findOneAndUpdate(
      { _id: order._id, shippingSmsSentAt: { $exists: false } },
      { $currentDate: { shippingSmsSentAt: true } }
    );
    if (!claimed) {
      logger.info('shipping sms skipped: already sent for this order', { order: orderId });
      return;
    }

    const address = order.addressSnapshot || order.address || {};
    try {
      await sendSmsIrShipping(customer.mobile, {
        name: String(address.receiverName || customer.fullName || 'مشتری').slice(0, 60),
        trackingCode: String(order.trackingCode || '').slice(0, 40),
        link: String(order.trackingUrl)
      });
    } catch (error) {
      // The claim is given back, or a gateway hiccup would silently cost this
      // customer their message for good.
      await Order.updateOne({ _id: order._id }, { $unset: { shippingSmsSentAt: '' } }).catch(() => {});
      throw error;
    }
    logger.info('shipping sms sent', { order: orderId });
  } catch (error) {
    logger.warn('shipping sms failed', { order: orderId, error: error.message });
  }
}

/**
 * Text everyone who asked to hear about this product coming back.
 *
 * Only verified mobiles are used: an unverified number has not been shown to
 * belong to the account, so it is not a number this shop may message. Recipients
 * are grouped by the variant they asked about, because that is what makes their
 * messages identical -- one gateway call per group instead of one per person.
 */
async function dispatchBackInStockSms(product, waits) {
  const watchers = await User.find({
    _id: { $in: waits.map((wait) => wait.user) },
    status: 'active',
    deletedAt: { $exists: false },
    mobileVerifiedAt: { $exists: true, $ne: null }
  }).select('_id mobile').lean();
  const mobileByUser = new Map(watchers.map((user) => [String(user._id), user.mobile]).filter(([, mobile]) => mobile));

  const groups = new Map();
  for (const wait of waits) {
    const mobile = mobileByUser.get(String(wait.user));
    if (!mobile) continue;
    const sku = String(wait.variantSku || '');
    if (!groups.has(sku)) groups.set(sku, []);
    groups.get(sku).push(mobile);
  }

  for (const [sku, mobiles] of groups) {
    const variant = sku ? (product.variants || []).find((item) => item.sku === sku) : null;
    try {
      const message = renderSiteSmsTemplate('backInStock', {
        title: product.title,
        volume: variant?.capacity || variant?.title || ''
      });
      await sendSmsBroadcast(message, mobiles);
    } catch (error) {
      logger.warn('back-in-stock sms failed', {
        product: String(product._id),
        variantSku: sku,
        recipients: mobiles.length,
        error: error.message
      });
    }
  }
}

const adminModels = {
  users: User,
  products: Product,
  categories: Category,
  orders: Order,
  discounts: DiscountCode,
  payments: Payment,
  paymentLogs: PaymentLog,
  priceLogs: PriceChangeLog,
  stockNotifications: StockNotification,
  contactMessages: ContactMessage,
  newsletter: NewsletterSubscriber,
  pages: ContentPage,
  searches: SearchTerm,
  reviews: Review,
  shippingMethods: ShippingMethod,
  returns: ReturnRequest,
  notifications: Notification,
  settings: StoreSetting,
  banners: HomepageBanner,
  campaigns: Campaign,
  wallets: Wallet,
  tickets: SupportTicket,
  loginFailures: LoginFailureLog,
  logs: AdminLog
};
for (const [name, Model] of Object.entries(adminModels)) {
  router.get(`/admin/${name}`, requireResourceAccess(name, 'read'), asyncHandler(async (req, res) => {
    const filter = buildAdminFilter(name, req.query);
    let query = name === 'categories'
      ? Model.find(filter).sort('order title').limit(1000)
      : Model.find(filter).sort('-createdAt').limit(200);
    if (name === 'orders') query = query.populate('user', 'fullName mobile email');
    if (name === 'tickets') query = query.populate('user', 'fullName mobile email activeSessions.lastSeenAt').populate('replies.by', 'fullName role activeSessions.lastSeenAt');
    const rows = await query;
    if (name === 'categories') return res.json(enrichCategories(rows));
    if (name === 'tickets') {
      const syncedTickets = await resolveBanStatusForTickets(rows);
      return res.json(syncedTickets);
    }
    if (name === 'users') {
      const userIds = rows.map((row) => row._id);
      const [wallets, purchaseRows, banSummaryMap] = await Promise.all([
        Wallet.find({ user: { $in: userIds } }).select('user balance'),
        Order.aggregate([
          { $match: { user: { $in: userIds }, paymentStatus: 'success', status: { $nin: ['canceled', 'refunded'] }, deletedAt: { $exists: false } } },
          { $group: { _id: '$user', successfulOrders: { $sum: 1 }, totalSpent: { $sum: '$finalAmount' }, lastPurchaseAt: { $max: '$paidAt' } } }
        ]),
        resolveBanSummaryForUsers(rows)
      ]);
      const walletMap = new Map(wallets.map((wallet) => [String(wallet.user), wallet.balance]));
      const purchaseMap = new Map(purchaseRows.map((entry) => [String(entry._id), entry]));
      const positiveSpend = purchaseRows.map((entry) => Number(entry.totalSpent || 0)).filter(Boolean).sort((a, b) => a - b);
      const valuableThreshold = positiveSpend.length
        ? positiveSpend[Math.max(0, Math.floor((positiveSpend.length - 1) * 0.8))]
        : Number.POSITIVE_INFINITY;
      return res.json(rows.map((row) => {
        const user = row.toObject();
        const purchase = purchaseMap.get(String(row._id)) || {};
        const banSummary = banSummaryMap.get(String(row._id)) || {
          banCount: Number(user.banCount || 0),
          hardwareBanActive: false,
          hardwareBanPermanent: false,
          hardwareBanUntil: null,
          activeDeviceBanKey: '',
          effectiveStatus: user.status || 'active'
        };
        const successfulOrders = Number(purchase.successfulOrders || 0);
        const totalSpent = Number(purchase.totalSpent || 0);
        const daysSincePurchase = purchase.lastPurchaseAt ? (Date.now() - new Date(purchase.lastPurchaseAt).getTime()) / 86400000 : null;
        const accountAgeDays = (Date.now() - new Date(row.createdAt).getTime()) / 86400000;
        let customerSegment = 'occasional';
        if (successfulOrders && daysSincePurchase > 90) customerSegment = 'at_risk';
        else if (totalSpent > 0 && totalSpent >= valuableThreshold) customerSegment = 'valuable';
        else if (successfulOrders >= 3) customerSegment = 'loyal';
        else if (accountAgeDays <= 30) customerSegment = 'new';
        user.activeSessions = (user.activeSessions || []).map(({ _id, lastSeenAt, createdAt }) => ({ _id, lastSeenAt, createdAt }));
        delete user.lastKnownDeviceHashes;
        return {
          ...user,
          status: banSummary.effectiveStatus,
          banCount: banSummary.banCount,
          hardwareBanActive: banSummary.hardwareBanActive,
          hardwareBanPermanent: banSummary.hardwareBanPermanent,
          hardwareBanUntil: banSummary.hardwareBanUntil,
          activeDeviceBanKey: banSummary.activeDeviceBanKey,
          walletBalance: walletMap.get(String(row._id)) || 0,
          customerSegment,
          successfulOrders,
          totalSpent,
          lastPurchaseAt: purchase.lastPurchaseAt || null
        };
      }));
    }
    res.json(rows);
  }));
  router.post(`/admin/${name}`, requireResourceAccess(name, 'create'), audit(`create.${name}`, name), asyncHandler(async (req, res) => {
    const payload = adminResourcePayload(name, req.body);
    if (name === 'products') await prepareProductPayload(payload);
    if (name === 'campaigns') prepareCampaignPayload(payload);
    if (name === 'users') await applyAdminUserIdentity(payload, null);
    let item = name === 'categories' ? await createCategoryTree(payload) : await Model.create(payload);
    if (name === 'products') {
      await normalizeProductCodes();
      item = await Model.findById(item._id);
    }
    realtime.publishLiveEvent('content:update', { resource: name });
    res.status(201).json({ message: 'با موفقیت ذخیره شد', item });
  }));
  router.put(`/admin/${name}/:id`, requireResourceAccess(name, 'update'), audit(`update.${name}`, name), asyncHandler(async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) throw new AppError('مورد موردنظر پیدا نشد', 404);
    const payload = adminResourcePayload(name, req.body);
    let userBefore = null;
    let shouldTriggerHardwareBan = false;
    let shouldTriggerHardwareUnban = false;
    if (name === 'users') {
      userBefore = await User.findOne({ _id: req.params.id, deletedAt: { $exists: false } })
        .select('role status fullName username email mobile banCount hardwareBanActive hardwareBanPermanent hardwareBanUntil activeSessions lastKnownDeviceHashes');
      if (!userBefore) throw new AppError('کاربر پیدا نشد', 404);
      const isSelfEdit = String(req.params.id) === String(req.session.user.id);
      const effectiveRoleAfter = payload.role || userBefore.role;
      const isTargetAdmin = userBefore.role === 'admin' || effectiveRoleAfter === 'admin';
      if (payload.status === 'hardware_banned') {
        if (isSelfEdit) {
          throw new AppError('امکان بن سخت‌افزاری حساب خودتان وجود ندارد', 403);
        }
        if (isTargetAdmin) {
          throw new AppError('امکان اعمال بن سخت‌افزاری روی حساب مدیر وجود ندارد', 403);
        }
        shouldTriggerHardwareBan = !(userBefore.status === 'hardware_banned' && userBefore.hardwareBanActive);
      } else if (isSelfEdit && ['blocked', 'inactive'].includes(payload.status)) {
        throw new AppError('امکان مسدودسازی یا حذف حساب خودتان وجود ندارد', 403);
      } else if (userBefore.role === 'admin' && ['blocked', 'inactive'].includes(payload.status)) {
        throw new AppError('امکان مسدودسازی یا حذف حساب مدیر از این بخش وجود ندارد', 403);
      }
      if (
        (userBefore.status === 'hardware_banned' || userBefore.hardwareBanActive)
        && payload.status
        && payload.status !== 'hardware_banned'
        && payload.status !== 'inactive'
      ) {
        shouldTriggerHardwareUnban = true;
      }

      await applyAdminUserIdentity(payload, req.params.id);
      const rawPassword = typeof req.body?.password === 'string' ? req.body.password : '';
      if (rawPassword.length > 0) {
        if (req.session?.user?.role !== 'admin') {
          throw new AppError('فقط مدیر اصلی مجاز به تغییر رمز عبور کاربران است', 403);
        }
        const passwordError = passwordPolicyError(rawPassword, [
          payload.username || userBefore.username,
          payload.email || userBefore.email,
          payload.mobile || userBefore.mobile
        ]);
        if (passwordError) throw new AppError(passwordError, 422, { field: 'password' });
        payload.passwordHash = await bcrypt.hash(rawPassword, 12);
      }
    }
    let productBefore = null;
    if (name === 'users' && payload.status === 'inactive') {
      await hardDeleteUser(req.params.id, req.session.user.id);
      realtime.publishLiveEvent('content:update', { resource: name });
      realtime.publishLiveEvent('content:update', { resource: 'tickets' });
      return res.json({ message: 'حساب کاربر و داده‌های وابسته به‌طور کامل حذف شد', deleted: true });
    }
    if (name === 'products') {
      productBefore = await Product.findById(req.params.id);
      await prepareProductPayload(payload, productBefore);
    }
    if (name === 'campaigns') prepareCampaignPayload(payload);
    if (name === 'users' && ['inactive', 'blocked', 'hardware_banned'].includes(payload.status)) payload.activeSessions = [];
    if (name === 'orders') {
      if (payload.status === 'custom' && !payload.statusLabel) throw new AppError('برای وضعیت دیگر، متن وضعیت را وارد کنید', 422);
      if (payload.trackingUrl) {
        const trackingUrl = safeHttpUrl(payload.trackingUrl, { allowRelative: false });
        if (!trackingUrl) throw new AppError('لینک رهگیری باید HTTP یا HTTPS باشد', 422);
        payload.trackingUrl = trackingUrl;
      }
    }
    if (name === 'categories') {
      const item = await updateCategoryTree(req.params.id, payload);
      realtime.publishLiveEvent('content:update', { resource: name });
      return res.json({ message: 'ساختار دسته‌بندی به‌روزرسانی شد', item });
    }
    const updatePayload = name === 'users' && payload.status === 'active'
      ? { $set: payload, $unset: { deletedAt: '' } }
      : payload;
    let item = await Model.findByIdAndUpdate(req.params.id, updatePayload, { returnDocument: 'after', runValidators: true });
    if (!item) throw new AppError('مورد موردنظر پیدا نشد', 404);
    let customSuccessMessage = 'با موفقیت به‌روزرسانی شد';
    if (name === 'users' && shouldTriggerHardwareBan) {
      const reason = String(sanitizeObject(req.body || {}).hardwareBanReason || 'admin_manual_hardware_ban').trim().slice(0, 180) || 'admin_manual_hardware_ban';
      const ban = await adminHardwareBanUser({
        user: {
          _id: userBefore._id,
          role: item.role,
          fullName: item.fullName,
          username: item.username,
          mobile: item.mobile,
          email: item.email,
          banCount: userBefore.banCount,
          activeSessions: userBefore.activeSessions,
          lastKnownDeviceHashes: userBefore.lastKnownDeviceHashes
        },
        adminId: req.session.user.id,
        reason
      });
      item = await User.findById(req.params.id) || item;
      customSuccessMessage = ban.isPermanent
        ? `وضعیت حساب به «بن سخت‌افزاری» تغییر یافت (بن دائمی · نوبت ${ban.strikeNumber.toLocaleString('fa-IR')}) و نشست‌های فعال لغو شدند.`
        : `وضعیت حساب به «بن سخت‌افزاری» تغییر یافت (بن ۲۴ ساعته · نوبت ${ban.strikeNumber.toLocaleString('fa-IR')} از ۳) و نشست‌های فعال لغو شدند.`;
    } else if (name === 'users' && shouldTriggerHardwareUnban) {
      await adminHardwareUnbanUser({
        userId: userBefore._id,
        adminId: req.session.user.id,
        resetStrikes: false
      });
      if (payload.status && payload.status !== 'active') {
        await User.updateOne({ _id: userBefore._id }, { $set: { status: payload.status } });
      }
      item = await User.findById(req.params.id) || item;
      customSuccessMessage = payload.status === 'active'
        ? 'بن سخت‌افزاری رفع شد و وضعیت حساب کاربر به «فعال» بازگشت.'
        : 'بن سخت‌افزاری دستگاه رفع شد و وضعیت جدید حساب ذخیره گردید.';
    }
    // The courier link can also arrive through this generic editor, not only
    // through the status route, and the customer should hear about it either
    // way. The send claims itself, so an order already texted is untouched.
    if (name === 'orders' && item.status === QR_TERMINAL_STAGE) dispatchShippingSms(item);
    // A username change means the customer signs in differently from now on, so
    // they are told -- the same notice the old standalone username route sent,
    // now that the field lives on the edit form.
    if (name === 'users' && userBefore && payload.username && payload.username !== userBefore.username) {
      logger.info('admin changed a username', {
        admin: req.session.user.id,
        user: String(item._id),
        previousUsername: userBefore.username || '',
        username: item.username
      });
      await Notification.create({
        user: item._id,
        audience: 'user',
        category: 'users',
        title: 'نام کاربری شما تغییر کرد',
        message: `نام کاربری حساب شما به ${item.username} تغییر کرد. از این پس با همین نام وارد شوید.`,
        actionUrl: '/user-panel#settings',
        resourceType: 'user',
        resourceId: String(item._id)
      }).catch((error) => logger.warn('username change notice failed', { error: error.message }));
    }
    if (name === 'products') {
      try {
        await sendProductChangeNotifications(productBefore, item, req.session.user.id);
      } catch (error) {
        await AdminLog.create({
          admin: req.session.user.id,
          action: 'product.notification.failed',
          entity: 'Product',
          entityId: String(item._id),
          metadata: { message: String(error.message || '').slice(0, 300) }
        }).catch(() => {});
      }
    }
    // Rejecting or re-approving a review from the generic editor changes what
    // the product's average is computed from, exactly as the dedicated approve
    // route does.
    if (name === 'reviews' && item?.product) await recomputeProductRating(item.product);
    realtime.publishLiveEvent('content:update', { resource: name });
    if (name === 'users' && (shouldTriggerHardwareBan || shouldTriggerHardwareUnban)) {
      realtime.publishLiveEvent('content:update', { resource: 'tickets' });
    }
    let safeItem = item;
    if (name === 'users' && item?.toObject) {
      const summaryMap = await resolveBanSummaryForUsers([item]);
      const summary = summaryMap.get(String(item._id));
      const obj = item.toObject();
      obj.activeSessions = (obj.activeSessions || []).map(({ _id, lastSeenAt, createdAt }) => ({ _id, lastSeenAt, createdAt }));
      delete obj.lastKnownDeviceHashes;
      safeItem = {
        ...obj,
        status: summary?.effectiveStatus || obj.status,
        banCount: Number(summary?.banCount ?? obj.banCount ?? 0),
        hardwareBanActive: Boolean(summary?.hardwareBanActive),
        hardwareBanPermanent: Boolean(summary?.hardwareBanPermanent),
        hardwareBanUntil: summary?.hardwareBanUntil || null,
        activeDeviceBanKey: summary?.activeDeviceBanKey || ''
      };
    }
    res.json({ message: customSuccessMessage, item: safeItem });
  }));
  router.delete(`/admin/${name}/:id`, requireRole('admin'), requireResourceAccess(name, 'delete'), audit(`delete.${name}`, name), asyncHandler(async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) throw new AppError('مورد موردنظر پیدا نشد', 404);
    if (name === 'products') {
      await hardDeleteProduct(req.params.id);
      await normalizeProductCodes();
      return res.json({ message: 'محصول به طور کامل حذف شد' });
    }
    if (name === 'categories') {
      const [hasChildren, usedByProduct] = await Promise.all([
        Category.exists({ parent: req.params.id, deletedAt: { $exists: false } }),
        Product.exists({ deletedAt: { $exists: false }, $or: [{ category: req.params.id }, { categories: req.params.id }] })
      ]);
      if (hasChildren) throw new AppError('ابتدا زیرمجموعه‌های این دسته‌بندی را حذف کنید', 409);
      if (usedByProduct) throw new AppError('این دسته‌بندی در محصول استفاده شده و قابل حذف نیست', 409);
    }
    const deletedItem = await Model.findByIdAndDelete(req.params.id);
    if (!deletedItem) throw new AppError('مورد موردنظر پیدا نشد یا قبلاً حذف شده است', 404);
    // A deleted review must stop counting towards the product's average.
    if (name === 'reviews' && deletedItem.product) await recomputeProductRating(deletedItem.product);
    if (name === 'tickets' && deletedItem) {
      const attachments = [...(deletedItem.attachments || []), ...(deletedItem.replies || []).flatMap((reply) => reply.attachments || [])];
      const databaseAssetIds = attachments.map((attachment) => attachment.storageKey).filter((key) => mongoose.isValidObjectId(key));
      const legacyAssetNames = attachments.map((attachment) => attachment.storageKey).filter((key) => /^[a-f0-9]{32}\.(?:jpg|png|webp|gif|pdf|txt)$/.test(key));
      await Promise.all([
        databaseAssetIds.length ? StoredAsset.deleteMany({ _id: { $in: databaseAssetIds }, visibility: 'private' }) : Promise.resolve(),
        ...legacyAssetNames.map((filename) => fs.promises.unlink(path.resolve(privateUploadRoot, filename)).catch(() => {}))
      ]);
      realtime.publishLiveEvent('ticket:update', { ticketId: String(deletedItem._id), deleted: true, userId: deletedItem.user ? String(deletedItem.user) : undefined });
    }
    realtime.publishLiveEvent('content:update', { resource: name });
    res.json({ message: 'با موفقیت کامل حذف شد' });
  }));
}
router.post('/admin/wallet-adjust', requireRole('admin'), audit('wallet.adjust', 'Wallet'), asyncHandler(async (req, res) => {
  const amount = Number(req.body.amount);
  const note = String(sanitizeObject(req.body).adminNote || '').trim();
  const idempotencyKey = validIdempotencyKey(req.get('Idempotency-Key'));
  if (!idempotencyKey) throw new AppError('هدر Idempotency-Key معتبر برای اصلاح کیف پول الزامی است', 422);
  if (!mongoose.isValidObjectId(req.body.user)) throw new AppError('شناسه کاربر معتبر نیست', 422);
  if (!Number.isSafeInteger(amount) || amount === 0 || Math.abs(amount) > env.maxAdminWalletAdjustment) throw new AppError('مبلغ اصلاح کیف پول معتبر یا در محدوده مجاز نیست', 422);
  if (note.length < 8 || note.length > 500) throw new AppError('یادداشت مدیر باید بین ۸ تا ۵۰۰ کاراکتر باشد', 422);
  const operationKey = `wallet:admin:${idempotencyKey}`;
  const existing = await WalletTransaction.findOne({ operationKey });
  if (existing) return res.json({ message: 'این اصلاح قبلاً ثبت شده است', transaction: existing, idempotentReplay: true });

  let transaction;
  if (!env.mongoTransactionsEnabled) {
    const wallet = await Wallet.findOneAndUpdate(
      { user: req.body.user },
      { $setOnInsert: { user: req.body.user, balance: 0 } },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );
    const before = wallet.balance;
    try {
      transaction = await WalletTransaction.create({
        user: req.body.user,
        wallet: wallet._id,
        type: 'admin_adjustment',
        amount,
        balanceBefore: before,
        balanceAfter: before + amount,
        status: 'pending',
        operationKey,
        initiatedBy: req.session.user.id,
        adminNote: note,
        description: 'اصلاح دستی کیف پول'
      });
    } catch (error) {
      if (error?.code === 11000) {
        const replay = await WalletTransaction.findOne({ operationKey });
        return res.json({ message: 'این اصلاح قبلاً ثبت شده است', transaction: replay, idempotentReplay: true });
      }
      throw error;
    }
    const balanceGuard = amount < 0
      ? { $eq: before, $gte: Math.abs(amount) }
      : before;
    const updated = await Wallet.findOneAndUpdate(
      { _id: wallet._id, balance: balanceGuard },
      { $inc: { balance: amount } },
      { returnDocument: 'after' }
    );
    if (!updated) {
      transaction.status = 'failed';
      transaction.description = 'اصلاح کیف پول به‌دلیل تغییر هم‌زمان موجودی انجام نشد';
      await transaction.save();
      throw new AppError('موجودی کیف پول هم‌زمان تغییر کرد؛ با کلید جدید دوباره تلاش کنید', 409);
    }
    transaction.status = 'success';
    await transaction.save();
    return res.json({ message: 'موجودی کیف پول به‌روزرسانی شد', transaction });
  }
  await runMongoUnit(async (session) => {
      const wallet = await Wallet.findOneAndUpdate(
        { user: req.body.user },
        { $setOnInsert: { user: req.body.user, balance: 0 } },
        sessionOptions(session, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true })
      );
      const before = wallet.balance;
      const updated = await Wallet.findOneAndUpdate(
        { _id: wallet._id, ...(amount < 0 ? { balance: { $gte: Math.abs(amount) } } : {}) },
        { $inc: { balance: amount } },
        sessionOptions(session, { returnDocument: 'after' })
      );
      if (!updated) throw new AppError('موجودی کیف پول برای این کاهش کافی نیست', 409);
      [transaction] = await WalletTransaction.create([{
        user: req.body.user,
        wallet: wallet._id,
        type: 'admin_adjustment',
        amount,
        balanceBefore: before,
        balanceAfter: updated.balance,
        operationKey,
        initiatedBy: req.session.user.id,
        adminNote: note,
        description: 'اصلاح دستی کیف پول'
      }], sessionOptions(session));
  });
  return res.json({ message: 'موجودی کیف پول به‌روزرسانی شد', transaction });
}));

function normalizeAnnouncementBars(input, legacyBar = null, { strict = true } = {}) {
  let rows = Array.isArray(input) ? input : [];
  if (!rows.length && legacyBar?.enabled && legacyBar?.message) {
    rows = [{
      id: `legacy-${String(legacyBar.dismissKey || crypto.createHash('sha256').update(String(legacyBar.message)).digest('hex').slice(0, 12))}`,
      type: 'text',
      enabled: true,
      message: legacyBar.message,
      link: legacyBar.link || '',
      pinned: true
    }];
  }
  if (rows.length > 12) {
    if (strict) throw new AppError('حداکثر ۱۲ نوار اطلاع‌رسانی قابل ثبت است', 422);
    rows = rows.slice(0, 12);
  }
  return rows.map((raw, index) => {
    const row = sanitizeObject(raw || {});
    const type = row.type === 'banner' ? 'banner' : 'text';
    const id = /^[a-zA-Z0-9_-]{6,80}$/.test(String(row.id || '')) ? String(row.id) : `bar-${crypto.randomUUID()}`;
    const message = String(row.message || '').trim().slice(0, 300);
    const alt = String(row.alt || '').trim().slice(0, 160) || 'اطلاع‌رسانی چویل';
    const requestedLink = String(row.link || '').trim();
    const link = requestedLink ? safeHttpUrl(requestedLink) : '';
    const requestedImage = String(row.image || '').trim();
    const image = requestedImage ? safeHttpUrl(requestedImage) : '';
    const invalidMessage = requestedLink && (!link || (!link.startsWith('/') && !link.startsWith('https://')))
      ? `لینک نوار شماره ${index + 1} معتبر نیست`
      : requestedImage && (!image || (!image.startsWith('/') && !image.startsWith('https://')))
        ? `تصویر نوار شماره ${index + 1} معتبر نیست`
        : type === 'text' && !message
          ? `متن نوار شماره ${index + 1} را وارد کنید`
          : type === 'banner' && !image
            ? `تصویر نوار شماره ${index + 1} را بارگذاری کنید`
            : '';
    if (invalidMessage) {
      if (strict) throw new AppError(invalidMessage, 422);
      return null;
    }
    const pinned = true;
    const enabled = row.enabled !== false && row.enabled !== 'false';
    const dismissKey = crypto.createHash('sha256').update(`${id}|${type}|${message}|${image}|${link}`).digest('hex').slice(0, 20);
    return { id, type, enabled, message, alt, image, link, pinned, dismissKey };
  }).filter(Boolean);
}

/* ---------------------------------------------------------------------------
 * Full database wipe.
 *
 * The single most destructive action in this codebase: it empties the shop of
 * everything except the admin who runs it. It exists to reset a demo or test
 * deployment, and it is irreversible from the UI on purpose.
 *
 * Because it is irreversible, reaching it takes three separate steps that must
 * happen in order, in one session, with a human at each one:
 *
 *   1. type the confirmation phrase exactly     -> /database-wipe/request
 *   2. enter the code texted to the admin's own -> /database-wipe/confirm
 *      verified mobile
 *   3. only then does anything get deleted
 *
 * The proof that step 1 happened is written into the session, and step 2 will
 * not look at a code unless it finds it. Neither endpoint can be driven by a
 * single call: /request without the exact phrase issues no code, and /confirm
 * without a session challenge has nothing to verify a code against. A stolen
 * cookie is not enough either, because the code goes to the admin's phone.
 * ------------------------------------------------------------------------- */

/**
 * Every collection the wipe empties, named one by one.
 *
 * Deliberately an explicit list rather than "drop the database": dropping would
 * take the admin's own account and every index and validator with it, leaving
 * nobody able to log in to the shop they just reset. `User` is absent here
 * because it is handled separately -- every user is removed except the one
 * running this.
 */
const DATABASE_WIPE_MODELS = () => [
  ['Product', Product], ['Category', Category], ['Brand', Brand],
  ['Cart', Cart], ['Order', Order], ['Payment', Payment], ['PaymentLog', PaymentLog],
  ['Wallet', Wallet], ['WalletTransaction', WalletTransaction], ['Address', Address],
  ['Review', Review], ['ProductQuestion', ProductQuestion], ['SupportTicket', SupportTicket],
  ['DiscountCode', DiscountCode], ['Campaign', Campaign], ['HomepageBanner', HomepageBanner],
  ['ShippingMethod', ShippingMethod], ['ReturnRequest', ReturnRequest],
  ['Notification', Notification], ['AnnouncementDispatch', AnnouncementDispatch],
  ['BroadcastSuppression', BroadcastSuppression], ['NewsletterSubscriber', NewsletterSubscriber],
  ['StoreSetting', StoreSetting], ['ContentPage', ContentPage],
  ['StockNotification', StockNotification], ['PriceChangeLog', PriceChangeLog],
  ['ContactMessage', ContactMessage], ['SearchTerm', SearchTerm],
  ['AnalyticsEvent', AnalyticsEvent], ['LoginFailureLog', LoginFailureLog],
  ['AdminLog', AdminLog], ['PanelSectionView', PanelSectionView],
  ['PushSubscription', PushSubscription], ['StoredAsset', StoredAsset],
  ['JobLock', JobLock], ['Counter', Counter]
];

/**
 * One line in the admin log for every attempt on this endpoint, whether it
 * succeeded or not.
 *
 * The audit() middleware records successes only -- it returns early on a 4xx --
 * and for this action the refused attempts are the ones worth keeping: a wrong
 * phrase or a wrong code is what an attempt to trigger this without permission
 * looks like.
 */
async function logDatabaseWipeAttempt(req, stage, outcome, detail = {}) {
  const entry = {
    admin: req.session?.user?.id,
    action: `site.database-wipe.${stage}`,
    entity: 'Database',
    ip: req.ip,
    userAgent: req.get('user-agent'),
    metadata: { outcome, requestId: req.id, method: req.method, path: req.path, sessionId: req.sessionID, ...detail }
  };
  logger.warn('database wipe attempt', { ...entry, metadata: undefined, ...entry.metadata });
  try {
    await AdminLog.create(entry);
  } catch (error) {
    logger.error('database wipe audit write failed', { error: error.message, stage, outcome });
  }
}

/** Is this session's admin still an active admin, right now, in the database? */
async function assertLiveAdmin(req) {
  // The id is checked before it is queried with. Mongoose drops an `undefined`
  // value out of a filter rather than matching nothing, so
  // `findOne({ _id: undefined })` asks for *any* user and returns whichever one
  // comes back first. Everywhere else that is a bug; here it would mean the
  // wipe preserving an account nobody asked to preserve and deleting the rest,
  // so this refuses outright instead of querying.
  const adminId = req.session?.user?.id;
  if (!mongoose.isValidObjectId(adminId)) throw new AppError('دسترسی شما مجاز نیست', 403);
  const admin = await User.findOne({ _id: adminId, deletedAt: { $exists: false } })
    .select('role status activeSessions mobile mobileVerifiedAt fullName');
  if (!admin || admin.role !== 'admin' || admin.status !== 'active') {
    throw new AppError('دسترسی شما مجاز نیست', 403);
  }
  if (!(admin.activeSessions || []).some((entry) => entry.sessionId === req.sessionID)) {
    throw new AppError('نشست شما معتبر نیست؛ دوباره وارد شوید', 401);
  }
  return admin;
}

// The settings the admin panel reads and writes as one form. Kept in one place
// so the GET that loads the form and the PUT that saves it cannot drift apart.
const SITE_SETTING_KEYS = [
  'maintenance', 'announcementBars', 'checkoutEnabled', 'supportEnabled',
  'freeShippingMinimum', 'lowStockThreshold', 'companyProfile'
];

/**
 * The company's own postal identity, as printed on the documents an order
 * produces. Stored as one object under a single key -- the same shape the
 * `maintenance` setting already uses -- because the three values are only ever
 * read together, by the invoice and the packing slip.
 *
 * A landline is written as typed apart from digit normalisation: Iranian
 * numbers are quoted in too many shapes (۰۲۱-۱۲۳۴۵۶۷۸, +۹۸ ۲۱ ...) to impose
 * one on an admin, and nothing dials this field programmatically.
 */
function normalizeCompanyProfile(value = {}) {
  const source = value && typeof value === 'object' ? value : {};
  return {
    address: String(source.address || '').trim().slice(0, 300),
    postalCode: normalizeDigits(String(source.postalCode || '')).replace(/\D/g, '').slice(0, 10),
    phone: normalizeDigits(String(source.phone || '')).trim().slice(0, 40)
  };
}

function validateCompanyProfile(input) {
  const profile = normalizeCompanyProfile(input);
  if (profile.postalCode && profile.postalCode.length !== 10) {
    throw new AppError('کد پستی شرکت باید ۱۰ رقم باشد', 422);
  }
  if (profile.phone && !/^[0-9+\-() ]{6,40}$/.test(profile.phone)) {
    throw new AppError('شماره تلفن شرکت معتبر نیست', 422);
  }
  return profile;
}

router.get('/admin/site-settings', requireRole('admin'), asyncHandler(async (req, res) => {
  const [rows, admin] = await Promise.all([
    StoreSetting.find({ key: { $in: [...SITE_SETTING_KEYS, 'announcementBar'] } }),
    User.findById(req.session.user.id).select('fullName email mobile preferences.appearanceTheme preferences.toastCategories')
  ]);
  const settings = Object.fromEntries(rows.map((row) => [row.key, row.value]));
  res.json({
    ...settings,
    companyProfile: normalizeCompanyProfile(settings.companyProfile),
    announcementBars: normalizeAnnouncementBars(settings.announcementBars, settings.announcementBar, { strict: false }),
    adminProfile: {
      fullName: admin?.fullName || '',
      email: admin?.email || '',
      mobile: admin?.mobile || '',
      appearanceTheme: admin?.preferences?.appearanceTheme || 'forest',
      toastCategories: Array.isArray(admin?.preferences?.toastCategories) ? admin.preferences.toastCategories : DEFAULT_TOAST_CATEGORIES
    }
  });
}));
router.put('/admin/site-settings', requireRole('admin'), audit('site.settings', 'StoreSetting'), asyncHandler(async (req, res) => {
  const input = sanitizeObject(req.body);
  const profile = sanitizeObject(input.adminProfile || {});
  const currentAdmin = await User.findById(req.session.user.id).select('fullName email mobile preferences');
  if (!currentAdmin) throw new AppError('حساب مدیر پیدا نشد', 404);
  const fullName = String(profile.fullName ?? currentAdmin.fullName ?? '').trim().replace(/\s+/g, ' ');
  const fullNameKey = identityNameKey(fullName);
  const email = String(profile.email ?? currentAdmin.email ?? '').trim().toLowerCase();
  const mobile = String(profile.mobile ?? currentAdmin.mobile ?? '').trim();
  const requestedTheme = profile.appearanceTheme ?? currentAdmin.preferences?.appearanceTheme;
  const appearanceTheme = ['forest', 'ocean', 'plum'].includes(requestedTheme) ? requestedTheme : 'forest';
  const toastCategories = Array.isArray(profile.toastCategories)
    ? [...new Set(profile.toastCategories.filter((category) => NOTIFICATION_CATEGORIES.includes(category)))]
    : (Array.isArray(currentAdmin.preferences?.toastCategories) ? currentAdmin.preferences.toastCategories : DEFAULT_TOAST_CATEGORIES);
  if (fullName.length < 2 || fullName.length > 120) throw new AppError('نام مدیر معتبر نیست', 422);
  const fullNameChanged = fullName !== String(currentAdmin.fullName || '');
  const emailChanged = email !== String(currentAdmin.email || '').trim().toLowerCase();
  const mobileChanged = mobile !== String(currentAdmin.mobile || '').trim();
  if (fullNameChanged && await User.exists({
    _id: { $ne: req.session.user.id },
    $or: [{ fullNameKey }, { fullName: legacyFullNamePattern(fullName) }]
  })) throw new AppError('این نام برای حساب دیگری ثبت شده است', 409);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AppError('ایمیل مدیر معتبر نیست', 422);
  if (mobile && !/^09\d{9}$/.test(mobile)) throw new AppError('شماره موبایل مدیر معتبر نیست', 422);
  const announcementBars = normalizeAnnouncementBars(input.announcementBars, input.announcementBar);
  const freeShippingMinimum = Number(input.freeShippingMinimum ?? 1500000);
  const lowStockThreshold = Number(input.lowStockThreshold ?? 5);
  if (!Number.isSafeInteger(freeShippingMinimum) || freeShippingMinimum < 0 || freeShippingMinimum > 1_000_000_000_000) throw new AppError('حد خرید برای ارسال رایگان معتبر نیست', 422);
  if (!Number.isSafeInteger(lowStockThreshold) || lowStockThreshold < 1 || lowStockThreshold > 1000) throw new AppError('هشدار موجودی کم معتبر نیست', 422);
  const values = {
    maintenance: { enabled: Boolean(input.maintenance?.enabled), message: String(input.maintenance?.message || '').trim().slice(0, 300) },
    announcementBars,
    checkoutEnabled: input.checkoutEnabled !== false,
    supportEnabled: input.supportEnabled !== false,
    freeShippingMinimum,
    lowStockThreshold,
    companyProfile: validateCompanyProfile(input.companyProfile)
  };
  const contactFilters = [
    ...(emailChanged && email ? [{ email }] : []),
    ...(mobileChanged && mobile ? [{ mobile }] : [])
  ];
  const duplicateAdminContact = contactFilters.length
    ? await User.findOne({
      _id: { $ne: req.session.user.id },
      $or: contactFilters
    }).select('_id')
    : null;
  if (duplicateAdminContact) throw new AppError('ایمیل یا موبایل برای حساب دیگری ثبت شده است', 409);

  const currentToastCategories = Array.isArray(currentAdmin.preferences?.toastCategories)
    ? [...new Set(currentAdmin.preferences.toastCategories.filter((category) => NOTIFICATION_CATEGORIES.includes(category)))]
    : DEFAULT_TOAST_CATEGORIES;
  const themeChanged = appearanceTheme !== String(currentAdmin.preferences?.appearanceTheme || 'forest');
  const toastCategoriesChanged = JSON.stringify([...toastCategories].sort()) !== JSON.stringify([...currentToastCategories].sort());
  const profileChanged = fullNameChanged || emailChanged || mobileChanged || themeChanged || toastCategoriesChanged;

  const adminUpdate = { $set: {}, $unset: {} };
  if (fullNameChanged) Object.assign(adminUpdate.$set, { fullName, fullNameKey });
  if (emailChanged) {
    if (email) adminUpdate.$set.email = email;
    else adminUpdate.$unset.email = '';
  }
  if (mobileChanged) {
    if (mobile) adminUpdate.$set.mobile = mobile;
    else adminUpdate.$unset.mobile = '';
  }
  if (themeChanged || toastCategoriesChanged) {
    const currentPreferences = typeof currentAdmin.preferences?.toObject === 'function'
      ? currentAdmin.preferences.toObject({ depopulate: true })
      : { ...(currentAdmin.preferences || {}) };
    adminUpdate.$set.preferences = { ...currentPreferences, appearanceTheme, toastCategories };
  }
  if (!Object.keys(adminUpdate.$set).length) delete adminUpdate.$set;
  if (!Object.keys(adminUpdate.$unset).length) delete adminUpdate.$unset;

  // Site preferences are non-financial configuration. Keeping this write outside a
  // multi-document transaction also supports standalone MongoDB deployments.
  // Do not rewrite a legacy admin document when only a store-level value changed.
  // This also avoids unrelated validators/indexes turning a valid settings save into a 500.
  await Promise.all(Object.entries(values).map(([key, value]) => StoreSetting.updateOne(
    { key },
    { $set: { value, public: true } },
    { upsert: true, setDefaultsOnInsert: true }
  )));

  const admin = profileChanged
    ? await User.findByIdAndUpdate(
      req.session.user.id,
      adminUpdate,
      // Every changed value is validated above. Avoid re-validating unrelated
      // legacy preference fields when an old admin document is migrated.
      { returnDocument: 'after', runValidators: false }
    ).select('fullName email mobile preferences.appearanceTheme preferences.toastCategories')
    : currentAdmin;
  if (!admin) throw new AppError('حساب مدیر پیدا نشد', 404);
  req.session.user = { ...req.session.user, fullName: admin.fullName, email: admin.email, mobile: admin.mobile, appearanceTheme, toastCategories };
  // The settings are already persisted in MongoDB. A temporary session-store
  // outage must not turn a successful save into a misleading 500 response.
  await saveSession(req).catch(() => {});
  try {
    realtime.publishLiveEvent('content:update', { resource: 'site-settings' });
  } catch (error) {
    logger.warn('site settings realtime notification failed', { error: error.message });
  }
  res.json({ message: 'تنظیمات مدیر و سایت ذخیره شد', settings: values, adminProfile: { fullName: admin.fullName, email: admin.email || '', mobile: admin.mobile || '', appearanceTheme, toastCategories } });
}));

/**
 * Step 1 -- the admin has read the warning and typed the phrase.
 *
 * Sends a one-time code to the admin's own verified mobile through the same
 * SMS.ir verify template every other code in this shop goes through, and
 * records in the session that the phrase was accepted. Nothing is deleted here,
 * and nothing can be deleted until the code that this sends comes back.
 */
router.post('/admin/database-wipe/request', requireRole('admin'), authLimiter, recoveryIdentityLimiter, asyncHandler(async (req, res) => {
  const admin = await assertLiveAdmin(req);
  if (!isWipePhrase(req.body?.confirmPhrase)) {
    await logDatabaseWipeAttempt(req, 'request', 'wrong-phrase');
    throw new AppError(`برای ادامه باید عبارت «${DATABASE_WIPE_PHRASE}» را دقیقاً وارد کنید`, 422, { field: 'confirmPhrase' });
  }
  const mobile = normalizeIranMobile(admin.mobile);
  if (!mobile || !admin.mobileVerifiedAt) {
    await logDatabaseWipeAttempt(req, 'request', 'no-verified-mobile');
    throw new AppError('برای این کار باید شماره موبایل تأییدشده روی حساب مدیر ثبت باشد', 422);
  }
  ensureSmsDeliveryConfigured('verify');
  const pending = req.session.databaseWipe;
  if (pending?.sentAt && Date.now() - new Date(pending.sentAt).getTime() < 60 * 1000) {
    await logDatabaseWipeAttempt(req, 'request', 'cooldown');
    throw new AppError('کد تأیید همین حالا ارسال شده است؛ یک دقیقه صبر کنید', 429);
  }

  const code = sixDigitCode();
  let delivery;
  try {
    delivery = await sendSiteSms('registerOtp', mobile, { code });
  } catch (error) {
    req.session.databaseWipe = undefined;
    await saveSession(req).catch(() => {});
    await logDatabaseWipeAttempt(req, 'request', 'sms-failed', { error: error.message });
    throw error;
  }
  // Held in the session, not on the user document: it is the proof that these
  // steps happened in this session, in this order, which is what stops the
  // deletion being reachable by one call from anywhere else.
  req.session.databaseWipe = {
    codeHash: accountCodeHash('database-wipe', admin._id, code),
    expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    attempts: 0,
    sentAt: new Date().toISOString(),
    phraseConfirmedAt: new Date().toISOString()
  };
  await saveSession(req);
  await logDatabaseWipeAttempt(req, 'request', 'code-sent', { mobile: maskMobile(mobile) });
  res.status(202).json({
    message: 'کد تأیید به شماره موبایل مدیر فرستاده شد',
    mobile: maskMobile(mobile),
    categories: DATABASE_WIPE_CATEGORIES,
    debugCode: !env.isProduction && delivery.mocked ? code : undefined
  });
}));

/**
 * Step 2 -- the code came back. Back up, then empty the shop.
 *
 * The backup runs first and the wipe is abandoned if it fails: an irreversible
 * action with nothing to restore from is not something this should carry out
 * quietly.
 */
router.post('/admin/database-wipe/confirm', requireRole('admin'), authLimiter, recoveryIdentityLimiter, audit('site.database-wipe', 'Database'), asyncHandler(async (req, res) => {
  const admin = await assertLiveAdmin(req);
  const challenge = req.session.databaseWipe;
  const state = wipeChallengeState(challenge);
  if (state === 'locked') {
    req.session.databaseWipe = undefined;
    await saveSession(req).catch(() => {});
    await logDatabaseWipeAttempt(req, 'confirm', 'too-many-attempts');
    throw new AppError('تعداد تلاش‌ها زیاد بود؛ درخواست لغو شد و باید از ابتدا شروع کنید', 429);
  }
  if (state !== 'ready') {
    req.session.databaseWipe = undefined;
    await saveSession(req).catch(() => {});
    await logDatabaseWipeAttempt(req, 'confirm', 'no-challenge');
    throw new AppError('درخواست حذف معتبر نیست یا زمان آن تمام شده است؛ از ابتدا شروع کنید', 400);
  }
  const code = normalizeDigits(String(req.body?.code ?? '')).trim();
  if (!/^\d{6}$/.test(code) || !sameAccountCodeHash(challenge.codeHash, accountCodeHash('database-wipe', admin._id, code))) {
    challenge.attempts = Number(challenge.attempts || 0) + 1;
    req.session.databaseWipe = challenge;
    await saveSession(req).catch(() => {});
    await logDatabaseWipeAttempt(req, 'confirm', 'wrong-code', { attempts: challenge.attempts });
    throw new AppError('کد تأیید درست نیست', 422, { field: 'code' });
  }

  // Single use: the code is spent the moment it matches, so a replay of this
  // request finds no challenge even if the deletion below throws.
  req.session.databaseWipe = undefined;
  await saveSession(req);

  let backup;
  try {
    backup = await createDatabaseBackup({ reason: 'admin-database-wipe', actorId: admin._id });
  } catch (error) {
    await logDatabaseWipeAttempt(req, 'confirm', 'backup-failed', { error: error.message });
    throw new AppError('تهیه نسخه پشتیبان ناموفق بود؛ به همین دلیل هیچ داده‌ای حذف نشد', 500);
  }

  // Everyone except the admin running this. Their own document survives whole,
  // so their password hash and their TOTP secret -- both fields on it -- come
  // through with it and they can log back in exactly as before.
  const removed = await executeDatabaseWipe({
    collections: DATABASE_WIPE_MODELS(),
    User,
    adminId: admin._id
  });

  // Every other session in the shop belonged to a user who no longer exists.
  // The admin's own stays, so they are not signed out of the page they are
  // looking at; it is the only entry left on their account.
  const currentSession = (admin.activeSessions || []).filter((entry) => entry.sessionId === req.sessionID);
  await User.updateOne({ _id: admin._id }, { $set: { activeSessions: currentSession } });
  let clearedSessions = 0;
  try {
    const sessionStore = mongoose.connection.db.collection('sessions');
    const result = await sessionStore.deleteMany({ _id: { $ne: req.sessionID } });
    clearedSessions = result.deletedCount || 0;
  } catch (error) {
    logger.error('database wipe could not clear other sessions', { error: error.message });
  }

  const completedAt = new Date();
  await logDatabaseWipeAttempt(req, 'confirm', 'completed', {
    backupDirectory: backup.directory,
    backupDocuments: backup.documentCount,
    removed,
    clearedSessions,
    preservedAdmin: String(admin._id)
  });

  res.json({
    message: 'دیتابیس سایت پاک شد؛ فقط حساب مدیر فعلی باقی مانده است',
    completedAt,
    categories: DATABASE_WIPE_CATEGORIES,
    removed,
    removedTotal: Object.values(removed).reduce((sum, count) => sum + count, 0),
    clearedSessions,
    preservedAdmin: { id: String(admin._id), fullName: admin.fullName },
    backup: { documents: backup.documentCount, collections: backup.collections.length, createdAt: backup.createdAt }
  });
}));

function broadcastSegment(input = {}) {
  const source = ['all', 'account', 'newsletter'].includes(String(input.source || '')) ? String(input.source) : 'all';
  const purchase = ['all', 'purchased', 'neverPurchased'].includes(String(input.purchase || '')) ? String(input.purchase) : 'all';
  const interests = ['all', 'fresh', 'sweet', 'warm', 'woody', 'floral', 'citrus', 'spicy', 'aquatic', 'leather', 'gourmand'];
  const interest = interests.includes(String(input.interest || '')) ? String(input.interest) : 'all';
  return {
    source,
    purchase,
    interest,
    city: String(input.city || '').trim().slice(0, 80),
    verifiedOnly: input.verifiedOnly === true || input.verifiedOnly === 'true' || input.verifiedOnly === 'on'
  };
}

async function broadcastRecipientDetails(channel, rawSegment = {}) {
  const segment = broadcastSegment(rawSegment);
  const field = channel === 'sms' ? 'mobile' : 'email';
  const valid = channel === 'sms' ? /^09\d{9}$/ : /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const [subscribers, users] = await Promise.all([
    NewsletterSubscriber.find({ status: 'active', [field]: valid })
      .populate('user', `fullName username status deletedAt ${field} mobileVerifiedAt emailVerifiedAt preferences.newsletter preferences.checkout.city preferences.fragranceProfile.family preferences.fragranceProfile.interest`)
      .lean(),
    User.find({
      status: 'active',
      deletedAt: { $exists: false },
      [field]: valid,
      $or: [
        { 'preferences.newsletter.enabled': true },
        { 'preferences.newsletter.enabled': { $exists: false } }
      ]
    }).select(`fullName username ${field} mobileVerifiedAt emailVerifiedAt preferences.checkout.city preferences.fragranceProfile.family preferences.fragranceProfile.interest`).lean()
  ]);
  const recipients = new Map();
  const normalizedContact = (value) => channel === 'sms'
    ? (normalizeIranMobile(value) || '')
    : String(value || '').trim().toLowerCase();
  const entryFor = (contact) => {
    if (!recipients.has(contact)) {
      recipients.set(contact, { contact, channel, sources: new Set(), accounts: new Map(), verified: false });
    }
    return recipients.get(contact);
  };
  for (const user of users) {
    const contact = normalizedContact(user[field]);
    if (!contact) continue;
    const entry = entryFor(contact);
    entry.sources.add('account');
    entry.accounts.set(String(user._id), {
      id: String(user._id),
      label: user.fullName || user.username || 'حساب کاربری',
      city: user.preferences?.checkout?.city || '',
      interest: user.preferences?.fragranceProfile?.interest || user.preferences?.fragranceProfile?.family || 'any'
    });
    entry.verified ||= Boolean(channel === 'sms' ? user.mobileVerifiedAt : user.emailVerifiedAt);
  }
  for (const subscriber of subscribers) {
    const linkedUser = subscriber.user;
    if (linkedUser && (linkedUser.status !== 'active' || linkedUser.deletedAt || linkedUser.preferences?.newsletter?.enabled === false)) continue;
    const contact = normalizedContact(subscriber[field]);
    if (!contact) continue;
    const entry = entryFor(contact);
    entry.sources.add('newsletter');
    if (linkedUser?._id) {
      entry.accounts.set(String(linkedUser._id), {
        id: String(linkedUser._id),
        label: linkedUser.fullName || linkedUser.username || 'حساب کاربری',
        city: linkedUser.preferences?.checkout?.city || '',
        interest: linkedUser.preferences?.fragranceProfile?.interest || linkedUser.preferences?.fragranceProfile?.family || 'any'
      });
      if (normalizedContact(linkedUser[field]) === contact) {
        entry.verified ||= Boolean(channel === 'sms' ? linkedUser.mobileVerifiedAt : linkedUser.emailVerifiedAt);
      }
    }
  }
  const accountIds = [...recipients.values()].flatMap((entry) => [...entry.accounts.keys()]).filter(mongoose.isValidObjectId);
  const [orderStats, suppressions] = await Promise.all([
    accountIds.length ? Order.aggregate([
      { $match: { user: { $in: [...new Set(accountIds)].map((id) => new mongoose.Types.ObjectId(id)) }, paymentStatus: 'success', status: { $nin: ['canceled', 'refunded'] } } },
      { $group: { _id: '$user', count: { $sum: 1 }, total: { $sum: '$finalAmount' } } }
    ]) : [],
    BroadcastSuppression.find({ channel, contact: { $in: [...recipients.keys()] } }).select('contact reason disabledAt').lean()
  ]);
  const orderMap = new Map(orderStats.map((row) => [String(row._id), { count: row.count, total: row.total }]));
  const suppressionMap = new Map(suppressions.map((row) => [row.contact, row]));
  return [...recipients.values()].map((entry) => {
    const sources = [...entry.sources];
    const accounts = [...entry.accounts.values()].map((account) => ({ ...account, orders: orderMap.get(account.id)?.count || 0, totalPurchased: orderMap.get(account.id)?.total || 0 }));
    const suppression = suppressionMap.get(entry.contact);
    return {
      contact: entry.contact,
      channel: entry.channel,
      sources,
      sourceLabel: sources.length > 1 ? 'حساب کاربری و خبرنامه' : sources[0] === 'account' ? 'حساب کاربری' : 'خبرنامه',
      accounts,
      verified: entry.verified,
      active: !suppression,
      disabledReason: suppression?.reason || '',
      disabledAt: suppression?.disabledAt
    };
  }).filter((entry) => {
    if (segment.source !== 'all' && !entry.sources.includes(segment.source)) return false;
    if (segment.verifiedOnly && !entry.verified) return false;
    if (segment.purchase === 'purchased' && !entry.accounts.some((account) => account.orders > 0)) return false;
    if (segment.purchase === 'neverPurchased' && entry.accounts.some((account) => account.orders > 0)) return false;
    if (segment.city && !entry.accounts.some((account) => normalizePersian(account.city).includes(normalizePersian(segment.city)))) return false;
    if (segment.interest !== 'all' && !entry.accounts.some((account) => account.interest === segment.interest)) return false;
    return true;
  }).sort((a, b) => Number(b.active) - Number(a.active) || a.contact.localeCompare(b.contact, 'fa'));
}

async function broadcastRecipients(channel, segment = {}) {
  return (await broadcastRecipientDetails(channel, segment)).filter((recipient) => recipient.active).map((recipient) => recipient.contact);
}

router.get('/admin/broadcasts/recipients', requireRole('admin'), asyncHandler(async (req, res) => {
  const channel = String(req.query.channel || '');
  if (!['sms', 'email'].includes(channel)) throw new AppError('کانال اطلاعیه معتبر نیست', 422);
  const recipients = await broadcastRecipientDetails(channel, req.query);
  res.json({ channel, count: recipients.length, activeCount: recipients.filter((item) => item.active).length, recipients });
}));

router.patch('/admin/broadcasts/recipients/status', requireRole('admin'), audit('broadcast.recipient-status', 'BroadcastSuppression'), asyncHandler(async (req, res) => {
  const channel = String(req.body.channel || '');
  const requestedContact = String(req.body.contact || '').trim().toLowerCase();
  const contact = channel === 'sms' ? (normalizeIranMobile(requestedContact) || '') : requestedContact;
  const active = req.body.active === true || req.body.active === 'true';
  if (!['sms', 'email'].includes(channel)) throw new AppError('کانال اطلاعیه معتبر نیست', 422);
  if ((channel === 'sms' && !/^09\d{9}$/.test(contact)) || (channel === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact))) throw new AppError('اطلاعات تماس معتبر نیست', 422);
  if (active) {
    await BroadcastSuppression.deleteOne({ channel, contact });
    return res.json({ message: 'ارسال اطلاعیه برای این گیرنده دوباره فعال شد', active: true });
  }
  await BroadcastSuppression.findOneAndUpdate(
    { channel, contact },
    { $set: { reason: String(sanitizeObject(req.body).reason || 'غیرفعال‌شده توسط مدیریت').slice(0, 300), disabledBy: req.session.user.id, disabledAt: new Date() } },
    { upsert: true, returnDocument: 'after', runValidators: true }
  );
  res.json({ message: 'ارسال اطلاعیه برای این گیرنده غیرفعال شد', active: false });
}));

router.post('/admin/broadcasts/preview', requireRole('admin'), asyncHandler(async (req, res) => {
  const channel = String(req.body.channel || '');
  if (!['sms', 'email'].includes(channel)) throw new AppError('کانال اطلاعیه معتبر نیست', 422);
  if (channel === 'email') ensureEmailDeliveryConfigured();
  const subject = String(sanitizeObject(req.body).subject || '').trim().slice(0, 160);
  const rawContent = String(req.body.content || '').trim();
  const content = channel === 'email' ? sanitizeEmailTemplate(rawContent) : rawContent.replace(/[<>]/g, '').slice(0, 1000);
  if (!content || (channel === 'email' && !subject)) throw new AppError('عنوان و محتوای اطلاعیه را کامل کنید', 422);
  const segment = broadcastSegment(req.body);
  const recipientCount = (await broadcastRecipients(channel, segment)).length;
  if (!recipientCount) throw new AppError('گیرنده فعالی برای این کانال وجود ندارد', 422);
  const confirmationToken = createBroadcastConfirmation({ channel, subject, content, segment, recipientCount, adminId: req.session.user.id });
  res.json({ channel, subject, content, segment, recipientCount, confirmationToken, expiresInSeconds: 300 });
}));

router.post('/admin/broadcasts/send', requireRole('admin'), audit('broadcast.send', 'AnnouncementDispatch'), asyncHandler(async (req, res) => {
  const confirmation = readBroadcastConfirmation(req.body.confirmationToken);
  if (String(confirmation.adminId) !== String(req.session.user.id)) throw new AppError('این تأیید متعلق به مدیر فعلی نیست', 403);
  const idempotencyKey = validIdempotencyKey(req.get('Idempotency-Key'));
  if (!idempotencyKey) throw new AppError('کلید یکتای ارسال معتبر نیست', 422);
  const operationKey = `broadcast:${idempotencyKey}`;
  const existing = await AnnouncementDispatch.findOne({ operationKey });
  if (existing) return res.json({ message: 'این اطلاعیه قبلاً پردازش شده است', dispatch: existing, idempotentReplay: true });
  const recipients = await broadcastRecipients(confirmation.channel, confirmation.segment);
  const dispatch = await AnnouncementDispatch.create({ operationKey, channel: confirmation.channel, subject: confirmation.subject, content: confirmation.content, segment: confirmation.segment, recipientCount: recipients.length, createdBy: req.session.user.id });
  try {
    const result = confirmation.channel === 'sms'
      ? await sendSmsBroadcast(confirmation.content, recipients)
      : await sendEmailBroadcast(confirmation.subject, confirmation.content, recipients);
    dispatch.deliveredCount = result.deliveredCount || 0;
    dispatch.failedCount = result.failedCount || 0;
    dispatch.providerReference = (result.references || []).join(',').slice(0, 500);
    dispatch.providerResponse = confirmation.channel === 'email'
      ? `${dispatch.deliveredCount} message(s) accepted by SMTP`
      : `${dispatch.deliveredCount} message(s) accepted by SMS.ir`;
    dispatch.failureSummary = String(result.failureSummary || '').slice(0, 1000);
    dispatch.status = dispatch.failedCount ? 'partial' : 'sent';
    dispatch.completedAt = new Date();
    await dispatch.save();
    const acceptedText = dispatch.deliveredCount.toLocaleString('fa-IR');
    const failedText = dispatch.failedCount.toLocaleString('fa-IR');
    const message = confirmation.channel === 'email'
      ? dispatch.failedCount
        ? `سرور ایمیل ${acceptedText} پیام را پذیرفت و ${failedText} پیام ناموفق بود`
        : `سرور ایمیل هر ${acceptedText} پیام را پذیرفت`
      : dispatch.failedCount
        ? `${acceptedText} پیامک پذیرفته شد و ${failedText} پیامک ناموفق بود`
        : `${acceptedText} پیامک برای ارسال پذیرفته شد`;
    res.json({ message, dispatch, deliveryState: confirmation.channel === 'email' ? 'smtp_accepted' : 'provider_accepted' });
  } catch (error) {
    dispatch.status = 'failed';
    dispatch.failedCount = recipients.length;
    dispatch.failureSummary = String(error.message || 'ارسال ناموفق بود').slice(0, 1000);
    dispatch.completedAt = new Date();
    await dispatch.save();
    throw error;
  }
}));

router.post('/admin/tickets/:id/replies', requireRole('admin'), attachmentUpload.array('attachments', 3), validateUploadedFiles, audit('ticket.reply', 'SupportTicket'), asyncHandler(async (req, res) => {
  const payload = sanitizeObject(req.body);
  const replyMessage = String(payload.message || '').trim();
  if (!replyMessage && !req.files?.length) throw new AppError('متن پاسخ یا یک فایل پیوست را ارسال کنید', 422);
  if (replyMessage.length > 3000) throw new AppError('متن پاسخ نمی‌تواند بیشتر از ۳۰۰۰ کاراکتر باشد', 422);
  const attachments = await uploadedAttachments(req.files, req.session.user.id);
  const ticket = await SupportTicket.findOneAndUpdate(
    { _id: req.params.id, status: { $ne: 'closed' } },
    { $push: { replies: { message: replyMessage, by: req.session.user.id, role: 'admin', attachments } }, $set: { status: 'answered' } },
    { returnDocument: 'after' }
  );
  if (!ticket) throw new AppError('تیکت پیدا نشد', 404);
  if (ticket.user) await Notification.create({ user: ticket.user, audience: 'user', category: 'tickets', title: 'پاسخ تیکت', message: `به تیکت ${ticket.subject} پاسخ داده شد: ${replyMessage || 'فایل پیوست شد'}`, actionUrl: '/contact', resourceType: 'ticket', resourceId: String(ticket._id) });
  realtime.publishLiveEvent('ticket:update', { ticketId: String(ticket._id), userId: ticket.user ? String(ticket.user) : undefined });
  res.json({ message: 'پاسخ مدیر ثبت شد', ticket });
}));

router.patch('/admin/tickets/:id/close', requireRole('admin'), audit('ticket.close', 'SupportTicket'), asyncHandler(async (req, res) => {
  const ticket = await SupportTicket.findByIdAndUpdate(req.params.id, { $set: { status: 'closed', closedAt: new Date(), closedBy: 'admin' } }, { returnDocument: 'after' });
  if (!ticket) throw new AppError('تیکت پیدا نشد', 404);
  realtime.publishLiveEvent('ticket:update', { ticketId: String(req.params.id), closed: true, userId: ticket.user ? String(ticket.user) : undefined });
  res.json({ message: 'گفت‌وگو بسته شد' });
}));
router.patch('/notifications/read-all', requireAuth, asyncHandler(async (req, res) => {
  const userId = req.session.user.id;
  const sharedAudiences = ['all'];
  if (req.session.user.role === 'admin') sharedAudiences.push('admin');
  if (req.session.user.role === 'product_manager') sharedAudiences.push('product_manager');
  await Promise.all([
    Notification.updateMany({ user: userId, readAt: { $exists: false } }, { $set: { readAt: new Date() } }),
    Notification.updateMany({ audience: { $in: sharedAudiences }, user: { $ne: userId } }, { $addToSet: { readBy: userId } })
  ]);
  res.json({ message: 'اعلان‌ها خوانده شد' });
}));
router.delete('/notifications', requireAuth, asyncHandler(async (req, res) => {
  const userId = req.session.user.id;
  const sharedAudiences = ['all'];
  if (req.session.user.role === 'admin') sharedAudiences.push('admin');
  if (req.session.user.role === 'product_manager') sharedAudiences.push('product_manager');
  const [personalResult] = await Promise.all([
    Notification.deleteMany({ user: userId }),
    Notification.updateMany(
      { audience: { $in: sharedAudiences }, user: { $ne: userId } },
      { $addToSet: { dismissedBy: userId, readBy: userId } }
    )
  ]);
  res.json({ message: 'اعلان‌های شما حذف شد', deleted: Number(personalResult.deletedCount || 0) });
}));
router.delete('/notifications/:id', requireAuth, asyncHandler(async (req, res) => {
  // notificationFilter() scopes the lookup to this session's own notifications
  // plus the broadcasts addressed to their role, so one account can never reach
  // another account's row -- including by guessing an id.
  const notification = await Notification.findOne({ _id: req.params.id, ...notificationFilter(req) });
  if (!notification) throw new AppError('اعلان پیدا نشد', 404);
  if (String(notification.user || '') === String(req.session.user.id)) {
    await Notification.deleteOne({ _id: notification._id, user: req.session.user.id });
  } else {
    // A shared broadcast belongs to everyone it was sent to, so it is hidden for
    // this viewer rather than deleted out from under the others.
    await Notification.updateOne({ _id: notification._id }, { $addToSet: { dismissedBy: req.session.user.id, readBy: req.session.user.id } });
  }
  res.json({ message: 'اعلان حذف شد' });
}));
router.patch('/notifications/:id/read', requireAuth, asyncHandler(async (req, res) => {
  const notification = await Notification.findOne({ _id: req.params.id, ...notificationFilter(req) });
  if (!notification) throw new AppError('اعلان پیدا نشد', 404);
  if (String(notification.user || '') === String(req.session.user.id)) notification.readAt = new Date();
  else notification.readBy.addToSet(req.session.user.id);
  await notification.save();
  res.json({ message: 'اعلان خوانده شد' });
}));

router.post('/admin/products/:id/offer', requireRole('admin', 'product_manager'), audit('product.offer', 'Product'), asyncHandler(async (req, res) => {
  const payload = sanitizeObject(req.body);
  const product = await Product.findByIdAndUpdate(req.params.id, { offer: { active: payload.active !== false && payload.active !== 'false', percent: Number(payload.percent || 0), startsAt: payload.startsAt || undefined, endsAt: payload.endsAt || undefined } }, { returnDocument: 'after', runValidators: true });
  if (!product) throw new AppError('محصول یافت نشد', 404);
  res.json({ message: 'آفر محصول ذخیره شد', product });
}));

router.get('/admin/products-export.csv', requireRole('admin', 'product_manager'), asyncHandler(async (req, res) => {
  const products = await Product.find({ deletedAt: { $exists: false } }).populate('category', 'title');
  const rows = ['sku,productCode,title,price,discountPrice,stock,status,category'];
  for (const product of products) {
    rows.push([product.sku, product.productCode, product.title, product.price, product.discountPrice || '', product.stock, product.status, product.category?.title || ''].map((value) => `"${String(value).replace(/"/g, '""')}"`).join(','));
  }
  res.header('content-type', 'text/csv; charset=utf-8').send(`\uFEFF${rows.join('\n')}`);
}));
router.post('/admin/products-import', requireRole('admin', 'product_manager'), audit('products.import', 'Product'), asyncHandler(async (req, res) => {
  const csv = String(req.body.csv || '');
  if (!csv.trim()) throw new AppError('فایل یا متن CSV ارسال نشده است', 422);
  const [headerLine, ...lines] = csv.trim().split(/\r?\n/);
  const headers = headerLine.split(',').map((item) => item.trim());
  const errors = [];
  let imported = 0;
  for (const [index, line] of lines.entries()) {
    const values = line.split(',').map((item) => item.trim());
    const row = Object.fromEntries(headers.map((header, i) => [header, values[i]]));
    if (!row.title || !row.price) { errors.push({ row: index + 2, message: 'عنوان و قیمت الزامی است' }); continue; }
    await Product.findOneAndUpdate(
      { sku: row.sku || `SKU-${crypto.randomInt(100000, 999999)}` },
      { title: row.title, slug: row.slug || slugify(row.title, { lower: true, strict: true, locale: 'fa' }), sku: row.sku || `SKU-${crypto.randomInt(100000, 999999)}`, productCode: row.productCode || `P-${crypto.randomInt(100000, 999999)}`, price: Number(row.price), stock: Number(row.stock || 0), status: row.status || 'draft' },
      { upsert: true, runValidators: true }
    );
    imported += 1;
  }
  res.json({ message: 'درون‌ریزی محصولات انجام شد', imported, errors });
}));
router.post('/admin/products/bulk', requireRole('admin', 'product_manager'), audit('products.bulk', 'Product'), asyncHandler(async (req, res) => {
  const ids = Array.isArray(req.body.ids) ? req.body.ids : [];
  if (!ids.length) throw new AppError('هیچ محصولی انتخاب نشده است', 422);
  if (req.body.softDelete === true) {
    if (req.session.user.role !== 'admin') throw new AppError('حذف کامل گروهی فقط برای مدیر اصلی مجاز است', 403);
    for (const id of ids) await hardDeleteProduct(id);
    await normalizeProductCodes();
    return res.json({ message: `${ids.length.toLocaleString('fa-IR')} محصول به‌طور کامل حذف شد` });
  }
  const update = {};
  if (req.body.status) update.status = req.body.status;
  if (req.body.category) update.category = req.body.category;
  if (req.body.discountPrice !== undefined) update.discountPrice = Number(req.body.discountPrice);
  await Product.updateMany({ _id: { $in: ids } }, { $set: update });
  res.json({ message: 'عملیات گروهی محصولات انجام شد' });
}));
router.get('/admin/logs/search', requireRole('admin'), asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.action) filter.action = new RegExp(String(req.query.action), 'i');
  if (req.query.entity) filter.entity = req.query.entity;
  if (req.query.ip) filter.ip = req.query.ip;
  if (req.query.admin) filter.admin = req.query.admin;
  if (req.query.from || req.query.to) filter.createdAt = { ...(req.query.from ? { $gte: new Date(req.query.from) } : {}), ...(req.query.to ? { $lte: new Date(req.query.to) } : {}) };
  res.json(await AdminLog.find(filter).sort('-createdAt').limit(200));
}));
// A user's username is changed by an admin on the user-edit form -- the same
// place their name, role and status are edited -- via PUT /admin/users/:id.
// applyAdminUserIdentity() there runs the registration rules (USERNAME_PATTERN,
// case-insensitive uniqueness) and the customer is notified when it changes.
// There is deliberately no standalone endpoint for it any more.
router.post('/admin/users/:id/notes', requireRole('admin'), audit('user.note', 'User'), asyncHandler(async (req, res) => {
  await User.updateOne({ _id: req.params.id }, { $push: { adminNotes: { note: sanitizeObject(req.body).note, by: req.session.user.id } } });
  res.json({ message: 'یادداشت خصوصی کاربر ثبت شد' });
}));
router.post('/admin/orders/:id/notes', requireRole('admin', 'product_manager'), audit('order.note', 'Order'), asyncHandler(async (req, res) => {
  await Order.updateOne({ _id: req.params.id }, { $push: { adminNotes: { note: sanitizeObject(req.body).note, by: req.session.user.id } } });
  res.json({ message: 'یادداشت خصوصی سفارش ثبت شد' });
}));
router.get('/sessions', requireAuth, asyncHandler(async (req, res) => {
  const user = await User.findById(req.session.user.id).select('activeSessions');
  res.json((user?.activeSessions || []).map((entry) => ({
    id: String(entry._id),
    ip: entry.ip,
    userAgent: entry.userAgent,
    lastSeenAt: entry.lastSeenAt,
    createdAt: entry.createdAt,
    current: entry.sessionId === req.sessionID
  })));
}));
router.post('/admin/users/:id/notification', requireRole('admin'), audit('user.notification', 'User'), asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new AppError('کاربر پیدا نشد', 404);
  const user = await User.findOne({ _id: req.params.id, status: 'active', deletedAt: { $exists: false } }).select('_id fullName');
  if (!user) throw new AppError('کاربر فعال پیدا نشد', 404);
  const input = sanitizeObject(req.body);
  const title = String(input.title || '').trim().slice(0, 120);
  const message = String(input.message || '').trim().slice(0, 1000);
  const requestedActionUrl = String(input.actionUrl || '').trim();
  const actionUrl = requestedActionUrl ? safeHttpUrl(requestedActionUrl) : '';
  if (title.length < 2) throw new AppError('عنوان اعلان را کامل کنید', 422);
  if (message.length < 2) throw new AppError('متن اعلان را کامل کنید', 422);
  if (requestedActionUrl && !actionUrl) throw new AppError('لینک اعلان معتبر نیست', 422);
  const notification = await Notification.create({
    user: user._id,
    audience: 'user',
    category: 'system',
    title,
    message,
    actionUrl: actionUrl || '/user-panel#notifications',
    resourceType: 'user',
    resourceId: String(user._id)
  });
  realtime.publishLiveEvent('notification:update', { userId: String(user._id), notificationId: String(notification._id) });
  res.status(201).json({ message: `اعلان برای ${user.fullName || 'کاربر'} ارسال شد`, notificationId: notification._id });
}));
router.delete('/sessions/:id', requireAuth, asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new AppError('نشست پیدا نشد', 404);
  const user = await User.findOne({ _id: req.session.user.id, 'activeSessions._id': req.params.id }).select('activeSessions');
  if (!user) throw new AppError('نشست پیدا نشد', 404);
  const target = user.activeSessions.id(req.params.id);
  const current = target?.sessionId === req.sessionID;
  await User.updateOne({ _id: user._id }, { $pull: { activeSessions: { _id: req.params.id } } });
  if (current) {
    return req.session.destroy(() => {
      res.clearCookie(env.sessionCookieName, { httpOnly: true, secure: env.isProduction, sameSite: env.sessionCookieSameSite, path: '/' });
      res.json({ message: 'نشست فعلی خاتمه یافت', current: true });
    });
  }
  return res.json({ message: 'نشست انتخاب‌شده خاتمه یافت', current: false });
}));
router.post('/sessions/logout-all', requireAuth, asyncHandler(async (req, res) => {
  await User.updateOne({ _id: req.session.user.id }, { $set: { activeSessions: [] } });
  req.session.destroy(() => {
    res.clearCookie(env.sessionCookieName, { httpOnly: true, secure: env.isProduction, sameSite: env.sessionCookieSameSite, path: '/' });
    res.json({ message: 'همه نشست‌ها خارج شدند' });
  });
}));

router.startPaymentReservationSweep = startPaymentReservationSweep;
router.runPaymentReservationSweep = runPaymentReservationSweep;

/**
 * The campaigns the homepage hero shows, fetched with the same filter and the
 * same ordering /api/home uses. The page shell calls this so it can render the
 * hero into the document it sends, instead of shipping a placeholder for the
 * client to replace a moment later.
 *
 * Returns null -- not an empty array -- when the campaigns cannot be read, so
 * the shell can tell "this shop has no campaigns" (render the default slide)
 * apart from "the database did not answer" (render the skeleton and let the
 * client try).
 */
router.loadHomeHeroCampaigns = async function loadHomeHeroCampaigns() {
  if (mongoose.connection.readyState !== 1) return null;
  const now = new Date();
  try {
    const [campaigns, banners] = await Promise.all([
      Campaign.find(activeCampaignFilter(now)).sort({ order: 1, createdAt: -1 }).limit(8).lean(),
      HomepageBanner.find({ active: true }).sort('order').limit(5).lean()
    ]);
    return frontendRenderer.homeHeroCampaigns({ campaigns, banners });
  } catch (error) {
    logger.warn('homepage hero campaigns unavailable for server render', { error: error.message });
    return null;
  }
};

module.exports = router;
