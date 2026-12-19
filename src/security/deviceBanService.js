const crypto = require('crypto');
const mongoose = require('mongoose');
const logger = require('../utils/logger');
const env = require('../config/env');
const { computeDeviceHash, hashClientIp, verifyAdminToken } = require('./deviceBinding');

const BAN_DURATION_MS = 24 * 60 * 60 * 1000;
const PERMANENT_STRIKE_THRESHOLD = 4; // Strikes 1-3 = 24h; Strike 4+ = permanent/infinite

const WINDOW_10M_MS = 10 * 60 * 1000;
const WINDOW_1M_MS = 60 * 1000;
const WATCHLIST_TTL_MS = 30 * 60 * 1000;
const RISK_DECAY_HALF_LIFE_MS = 15 * 60 * 1000;

// Progressive Zoom-In Scope Thresholds:
// Scope 0 = Normal (untracked, zero RAM)
// Scope 1 = Elevated Watch (>= 30)
// Scope 2 = High Scrutiny (>= 65, compact forensic collection)
// Scope 3 = Confirmed System Device Ban (>= 100)
const SCOPE_WATCH_THRESHOLD = 30;
const SCOPE_SCRUTINY_THRESHOLD = 65;
const BAN_CONFIDENCE_THRESHOLD = 100;

const FAILED_LOGIN_GRACE = 4; // Benign typos (1-4 failed attempts) add 0 risk
const RATE_LIMIT_GRACE = 1;   // A single accidental 429 adds 0 risk; repeated hits enter Zoom-In
const RATE_FLOOD_THRESHOLD = 360;
const BANNED_SUPPORT_TICKET_LIMIT_24H = 3;

const ESTABLISHED_ACCOUNT_AGE_DAYS = 30;
const VERIFIED_ESTABLISHED_AGE_DAYS = 14;

const EXPLOIT_PROBE_PATTERNS = [
  /^\/\.env(?:\.|$|\/)/i,
  /^\/\.git(?:\/|$)/i,
  /^\/wp-admin(?:\/|$)/i,
  /^\/wp-login\.php$/i,
  /^\/wp-content(?:\/|$)/i,
  /^\/xmlrpc\.php$/i,
  /^\/phpmyadmin(?:\/|$)/i,
  /^\/pma(?:\/|$)/i,
  /^\/adminer(?:\.php)?$/i,
  /^\/cgi-bin(?:\/|$)/i,
  /^\/etc\/passwd$/i,
  /^\/actuator(?:\/|$)/i,
  /^\/vendor\/phpunit(?:\/|$)/i,
  /^\/config\.php$/i,
  /^\/server-status$/i
];

const RULE_WEIGHTS = {
  failed_login_burst: 30,
  rate_limit_repeat: 35,
  unauthorized_admin_probe: 35,
  idor_probe: 40,
  suspicious_request_burst: 40,
  exploit_path_probe: 55,
  storage_ban_tamper: 55,
  payload_xss_payload: 55,
  payload_path_traversal: 55,
  payload_injection: 60,
  cookie_fingerprint_tamper: 60,
  payload_price_tamper: 65,
  payload_nosql_operator: 100,
  payload_prototype_pollution: 100,
  extreme_api_flood: 100
};

/**
 * Strictly bounded LRU + TTL Map so server RAM can never grow unbounded.
 */
class BoundedTtlMap {
  constructor(maxEntries = 2000) {
    this.maxEntries = maxEntries;
    this.store = new Map();
  }

  get(key) {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt && entry.expiresAt <= Date.now()) {
      this.store.delete(key);
      return undefined;
    }
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key, value, ttlMs = 0) {
    if (this.store.has(key)) this.store.delete(key);
    else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) this.store.delete(oldestKey);
    }
    this.store.set(key, {
      value,
      expiresAt: ttlMs > 0 ? Date.now() + ttlMs : 0
    });
    return value;
  }

  delete(key) {
    return this.store.delete(key);
  }

  clear() {
    this.store.clear();
  }

  sweep(now = Date.now()) {
    for (const [key, entry] of this.store.entries()) {
      if (entry.expiresAt && entry.expiresAt <= now) {
        this.store.delete(key);
      }
    }
  }

  values() {
    this.sweep();
    return [...this.store.values()].map((entry) => entry.value);
  }

  entries() {
    this.sweep();
    return [...this.store.entries()].map(([key, entry]) => [key, entry.value]);
  }

  get size() {
    return this.store.size;
  }
}

// Strictly bounded L1 caches (tiny fixed RAM ceiling — a few MB max)
const memoryBansByKey = new BoundedTtlMap(3000);
const memoryBanKeyByIp = new BoundedTtlMap(3000);
const memoryBanKeyByDevice = new BoundedTtlMap(3000);
const memoryBanKeyByUser = new BoundedTtlMap(3000);
const memoryStrikeCounts = new BoundedTtlMap(4000);
const watchlistRecords = new BoundedTtlMap(2500);
const baselineCounters = new BoundedTtlMap(4000);
const bannedSupportQuota = new BoundedTtlMap(2000);

const sweepTimer = setInterval(() => {
  const now = Date.now();
  memoryBansByKey.sweep(now);
  memoryBanKeyByIp.sweep(now);
  memoryBanKeyByDevice.sweep(now);
  memoryBanKeyByUser.sweep(now);
  watchlistRecords.sweep(now);
  baselineCounters.sweep(now);
  bannedSupportQuota.sweep(now);
}, 3 * 60 * 1000);
if (typeof sweepTimer.unref === 'function') sweepTimer.unref();

function getModels() {
  if (mongoose.connection.readyState !== 1) return {};
  try {
    const models = require('../models');
    return {
      SecurityBan: models.SecurityBan,
      User: models.User,
      Notification: models.Notification,
      SupportTicket: models.SupportTicket
    };
  } catch {
    return {};
  }
}

function generateBanKey() {
  return crypto.randomBytes(24).toString('base64url');
}

function identifiersForRequest(req) {
  const rawIp = String(req?.ip || req?.socket?.remoteAddress || '').replace(/^::ffff:/, '').trim() || 'unknown';
  const ipHash = hashClientIp(rawIp);
  const deviceHash = computeDeviceHash(req || {});
  return { rawIp, ipHash, deviceHash };
}

function incrementBoundedCounter(bucket, key, windowMs) {
  const fullKey = `${bucket}:${key}`;
  const current = baselineCounters.get(fullKey);
  if (!current) {
    baselineCounters.set(fullKey, { count: 1 }, windowMs);
    return 1;
  }
  current.count += 1;
  return current.count;
}

function clearBaselineCountersFor({ deviceHash = '', ipHash = '', userId = '' } = {}) {
  const needles = [deviceHash, ipHash, userId].filter(Boolean);
  if (!needles.length) return;
  for (const [key] of baselineCounters.entries()) {
    if (needles.some((needle) => key.endsWith(`:${needle}`))) {
      baselineCounters.delete(key);
    }
  }
}

function isExploitProbePath(rawPath = '') {
  const normalized = String(rawPath || '').split('?')[0].trim();
  if (!normalized) return false;
  if (/(?:\.\.\/|\.\.\\|%2e%2e)/i.test(normalized)) return true;
  return EXPLOIT_PROBE_PATTERNS.some((pattern) => pattern.test(normalized));
}

function isVerifiedActiveAdmin(req) {
  const sessionUser = req?.session?.user;
  if (!sessionUser?.id || sessionUser.role !== 'admin') return false;
  const deviceHash = computeDeviceHash(req);
  if (req.session.deviceHash && req.session.deviceHash !== deviceHash) return false;
  const adminToken = verifyAdminToken(req, {
    sessionId: req.sessionID,
    userId: sessionUser.id,
    deviceHash
  });
  return adminToken.valid;
}

function isVerifiedActiveProductManager(req) {
  const sessionUser = req?.session?.user;
  if (!sessionUser?.id || sessionUser.role !== 'product_manager') return false;
  const deviceHash = computeDeviceHash(req);
  if (req.session.deviceHash && req.session.deviceHash !== deviceHash) return false;
  const adminToken = verifyAdminToken(req, {
    sessionId: req.sessionID,
    userId: sessionUser.id,
    deviceHash
  });
  return adminToken.valid || Boolean(req.session.deviceHash && req.session.deviceHash === deviceHash);
}

function computeDecayedScore(record, now = Date.now()) {
  if (!record || !record.score) return 0;
  const elapsed = Math.max(0, now - Number(record.updatedAt || now));
  const decayFactor = Math.pow(0.5, elapsed / RISK_DECAY_HALF_LIFE_MS);
  return Math.round(record.score * decayFactor);
}

function scoreToScopeLevel(score) {
  if (score >= BAN_CONFIDENCE_THRESHOLD) return 3;
  if (score >= SCOPE_SCRUTINY_THRESHOLD) return 2;
  if (score >= SCOPE_WATCH_THRESHOLD) return 1;
  return 0;
}

/**
 * Task 4 — Refined 3-Tier Trust Classification (O(1), Zero DB Queries):
 * - Tier 0 (Complete Exemption — NEVER Scoped / NEVER Tracked):
 *   1. Verified Admins (`admin`)
 *   2. Verified Product Managers (`product_manager`)
 *   3. Established / Old Accounts (`accountAgeDays >= 30`, active, clean history)
 *   4. Long-Standing Verified Accounts (`verified`, age >= 14d or >= 1 paid order, clean history)
 * - Tier 1 (Normal Scope — Focus Group):
 *   Newly registered accounts, 0-purchase accounts, and unauthenticated guest devices.
 * - Tier 2 (Zoomed-In Scope):
 *   A Tier 1 device/account elevated by genuine suspicious activity (Scope 1 -> 2 -> 3).
 */
function classifyTrustTier(req) {
  if (isVerifiedActiveAdmin(req)) {
    return { tier: 0, scopeLevel: 0, kind: 'admin' };
  }
  if (isVerifiedActiveProductManager(req)) {
    return { tier: 0, scopeLevel: 0, kind: 'product_manager' };
  }
  const sessionUser = req?.session?.user;
  if (sessionUser?.id && Number(sessionUser.banCount || 0) === 0 && !sessionUser.hardwareBanActive) {
    const ageDays = Number(
      sessionUser.accountAgeDays !== undefined
        ? sessionUser.accountAgeDays
        : (sessionUser.createdAt ? (Date.now() - new Date(sessionUser.createdAt).getTime()) / 86400000 : 0)
    );
    const verified = Boolean(sessionUser.verified);
    const successfulOrders = Number(sessionUser.successfulOrders || 0);

    if (ageDays >= ESTABLISHED_ACCOUNT_AGE_DAYS) {
      return { tier: 0, scopeLevel: 0, kind: 'established_account' };
    }
    if (verified && (ageDays >= VERIFIED_ESTABLISHED_AGE_DAYS || successfulOrders >= 1)) {
      return { tier: 0, scopeLevel: 0, kind: 'verified_established' };
    }
    if (sessionUser.trusted === true) {
      return { tier: 0, scopeLevel: 0, kind: 'trusted_user' };
    }
  }

  const { deviceHash } = identifiersForRequest(req);
  const watched = watchlistRecords.get(deviceHash);
  if (watched) {
    const decayed = computeDecayedScore(watched);
    const scopeLevel = scoreToScopeLevel(decayed);
    if (scopeLevel >= 1) {
      return { tier: 2, scopeLevel, kind: 'zoomed_in', score: decayed, record: watched };
    }
    // Smooth decay back to Scope 0 -> immediately evict from RAM!
    watchlistRecords.delete(deviceHash);
  }

  return {
    tier: 1,
    scopeLevel: 0,
    kind: sessionUser?.id ? 'new_or_unpurchased_account' : 'guest'
  };
}

function sanitizeSample(value, maxLen = 140) {
  try {
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    return String(text || '')
      .replace(/[\x00-\x1f\x7f]/g, ' ')
      .replace(/(?:password|token|secret|cookie|authorization)\s*["':=]\s*[^,\s}\]]+/gi, '[REDACTED]')
      .slice(0, maxLen);
  } catch {
    return '';
  }
}

function pushUniqueBounded(arr, item, maxItems) {
  if (!item) return arr;
  const list = Array.isArray(arr) ? arr : [];
  if (!list.includes(item)) {
    list.push(item);
    if (list.length > maxItems) list.shift();
  }
  return list;
}

function collectForensicSnapshot(req, existing = null, { rule = '', samplePayload = '', tamperedHeader = '' } = {}) {
  const { rawIp } = identifiersForRequest(req);
  const base = existing || {
    ips: [],
    userAgent: '',
    secChUa: '',
    acceptLanguage: '',
    endpoints: [],
    payloads: [],
    tamperedHeaders: [],
    rules: [],
    collectedAt: new Date()
  };

  if (rawIp && rawIp !== 'unknown') pushUniqueBounded(base.ips, rawIp.slice(0, 64), 5);
  base.userAgent = String(req?.headers?.['user-agent'] || base.userAgent || '').slice(0, 220);
  base.secChUa = String(req?.headers?.['sec-ch-ua'] || base.secChUa || '').slice(0, 140);
  base.acceptLanguage = String(req?.headers?.['accept-language'] || base.acceptLanguage || '').slice(0, 80);
  const endpointLabel = `${String(req?.method || 'GET').toUpperCase()} ${String(req?.originalUrl || req?.path || '/').slice(0, 120)}`;
  pushUniqueBounded(base.endpoints, endpointLabel, 8);
  if (samplePayload) pushUniqueBounded(base.payloads, sanitizeSample(samplePayload, 140), 6);
  if (tamperedHeader) pushUniqueBounded(base.tamperedHeaders, sanitizeSample(tamperedHeader, 80), 6);
  if (rule) pushUniqueBounded(base.rules, String(rule).slice(0, 60), 8);
  base.collectedAt = new Date();
  return base;
}

function calculateStrikePlan(priorBanCount = 0) {
  const strikeNumber = Math.max(1, Number(priorBanCount || 0) + 1);
  const isPermanent = strikeNumber >= PERMANENT_STRIKE_THRESHOLD;
  const expiresAt = isPermanent ? null : new Date(Date.now() + BAN_DURATION_MS);
  return { strikeNumber, isPermanent, expiresAt };
}

function isBanCurrentlyActive(ban, nowMs = Date.now()) {
  if (!ban || ban.status !== 'active') return false;
  if (ban.isPermanent) return true;
  if (!ban.expiresAt) return false;
  return new Date(ban.expiresAt).getTime() > nowMs;
}

function normalizeMemoryBan(record) {
  return {
    id: record._id ? String(record._id) : (record.id || record.banKey),
    _id: record._id || undefined,
    banKey: record.banKey,
    status: record.status || 'active',
    strikeReset: Boolean(record.strikeReset),
    source: record.source || 'system',
    ipHash: record.ipHash || '',
    deviceHash: record.deviceHash || '',
    userId: record.userId?._id ? String(record.userId._id) : (record.userId ? String(record.userId) : undefined),
    userSnapshot: record.userSnapshot || null,
    reason: record.reason || 'suspicious_activity',
    strikeNumber: Number(record.strikeNumber || 1),
    isPermanent: Boolean(record.isPermanent),
    expiresAt: record.isPermanent ? null : (record.expiresAt ? new Date(record.expiresAt) : new Date(Date.now() + BAN_DURATION_MS)),
    riskScore: Number(record.riskScore || 0),
    forensics: record.forensics || null,
    hits: Number(record.hits || 1),
    createdAt: record.createdAt ? new Date(record.createdAt) : new Date(),
    lastTriggeredAt: record.lastTriggeredAt ? new Date(record.lastTriggeredAt) : new Date(),
    liftedAt: record.liftedAt ? new Date(record.liftedAt) : null,
    liftedBy: record.liftedBy ? String(record.liftedBy) : null,
    liftedReason: record.liftedReason || ''
  };
}

function cacheActiveBan(record, extraDeviceHashes = []) {
  const ban = normalizeMemoryBan(record);
  const ttlMs = ban.isPermanent
    ? 0
    : Math.max(60_000, ban.expiresAt.getTime() - Date.now());
  memoryBansByKey.set(ban.banKey, ban, ttlMs);
  if (ban.status === 'active') {
    if (ban.ipHash) memoryBanKeyByIp.set(ban.ipHash, ban.banKey, ttlMs);
    if (ban.deviceHash) memoryBanKeyByDevice.set(ban.deviceHash, ban.banKey, ttlMs);
    for (const dh of extraDeviceHashes) {
      if (dh) memoryBanKeyByDevice.set(dh, ban.banKey, ttlMs);
    }
    if (ban.userId) memoryBanKeyByUser.set(ban.userId, ban.banKey, ttlMs);
  }
  return ban;
}

/**
 * Task 1 & Task 2 — Centralized Cache Invalidation across ALL index maps.
 */
function invalidateAllCachesFor({
  banKeys = [],
  userIds = [],
  deviceHashes = [],
  ipHashes = [],
  newStatus = 'lifted',
  clearStrikes = false
} = {}) {
  const keySet = new Set(banKeys.filter(Boolean));
  const uidSet = new Set(userIds.filter(Boolean).map(String));
  const devSet = new Set(deviceHashes.filter(Boolean));
  const ipSet = new Set(ipHashes.filter(Boolean));

  // Discover any cross-referenced ban keys in memory
  for (const [k, ban] of memoryBansByKey.entries()) {
    if (
      keySet.has(k)
      || (ban.userId && uidSet.has(String(ban.userId)))
      || (ban.deviceHash && devSet.has(ban.deviceHash))
      || (ban.ipHash && ipSet.has(ban.ipHash))
    ) {
      keySet.add(k);
      if (ban.userId) uidSet.add(String(ban.userId));
      if (ban.deviceHash) devSet.add(ban.deviceHash);
      if (ban.ipHash) ipSet.add(ban.ipHash);
      if (ban.status === 'active' || clearStrikes) {
        ban.status = newStatus;
        ban.liftedAt = new Date();
        if (clearStrikes) {
          ban.strikeReset = true;
          ban.isPermanent = false;
        }
      }
    }
  }

  for (const [ip, k] of memoryBanKeyByIp.entries()) {
    if (ipSet.has(ip) || keySet.has(k)) memoryBanKeyByIp.delete(ip);
  }
  for (const [dev, k] of memoryBanKeyByDevice.entries()) {
    if (devSet.has(dev) || keySet.has(k)) memoryBanKeyByDevice.delete(dev);
  }
  for (const [uid, k] of memoryBanKeyByUser.entries()) {
    if (uidSet.has(uid) || keySet.has(k)) memoryBanKeyByUser.delete(uid);
  }

  for (const dev of devSet) {
    watchlistRecords.delete(dev);
    bannedSupportQuota.delete(dev);
    clearBaselineCountersFor({ deviceHash: dev });
    if (clearStrikes) memoryStrikeCounts.delete(`dev:${dev}`);
  }
  for (const ip of ipSet) {
    bannedSupportQuota.delete(ip);
    clearBaselineCountersFor({ ipHash: ip });
  }
  for (const uid of uidSet) {
    clearBaselineCountersFor({ userId: uid });
    if (clearStrikes) memoryStrikeCounts.delete(`usr:${uid}`);
  }
  for (const key of keySet) {
    bannedSupportQuota.delete(key);
  }
}

/**
 * Task 2 Fix: Count ONLY non-reset historical bans so resetting strikes cleanly zeroes history!
 */
async function resolvePriorBanCount({ deviceHash = '', userId = null } = {}) {
  const { SecurityBan, User } = getModels();
  let prior = 0;
  if (deviceHash) prior = Math.max(prior, Number(memoryStrikeCounts.get(`dev:${deviceHash}`) || 0));
  if (userId) prior = Math.max(prior, Number(memoryStrikeCounts.get(`usr:${userId}`) || 0));

  if (SecurityBan) {
    try {
      const clauses = [];
      if (deviceHash) clauses.push({ deviceHash });
      if (userId && mongoose.isValidObjectId(userId)) clauses.push({ userId });
      if (clauses.length) {
        const dbCount = await SecurityBan.countDocuments({
          $or: clauses,
          strikeReset: { $ne: true },
          status: { $ne: 'reset' }
        });
        prior = Math.max(prior, dbCount);
      }
    } catch {}
  }
  if (User && userId && mongoose.isValidObjectId(userId)) {
    try {
      const userDoc = await User.findById(userId).select('banCount').lean();
      if (userDoc) prior = Math.max(prior, Number(userDoc.banCount || 0));
    } catch {}
  }
  return prior;
}

function recordStrikeMemory({ deviceHash = '', userId = null, strikeNumber = 1 }) {
  if (deviceHash) memoryStrikeCounts.set(`dev:${deviceHash}`, strikeNumber, 0);
  if (userId) memoryStrikeCounts.set(`usr:${userId}`, strikeNumber, 0);
}

function formatBanReasonFa(reason = '') {
  const map = {
    excessive_failed_logins: 'تلاش‌های مکرر ناموفق برای ورود (Brute-force)',
    failed_login_burst: 'تلاش‌های مکرر ناموفق برای ورود',
    rate_limit_repeat: 'عبور مکرر از محدودیت نرخ درخواست (Rate Limit)',
    unauthorized_admin_probe: 'تلاش مکرر غیرمجاز برای دسترسی به پنل مدیریت',
    idor_probe: 'تلاش غیرمجاز برای دسترسی به منابع سایر کاربران',
    suspicious_request_burst: 'الگوی غیرعادی و تکراری درخواست‌ها',
    exploit_path_probe: 'اسکن مسیرهای حساس و آسیب‌پذیری سرور',
    storage_ban_tamper: 'دستکاری کلیدهای امنیتی مرورگر',
    payload_nosql_operator: 'تلاش برای تزریق کوئری پایگاه داده (NoSQL Injection)',
    payload_prototype_pollution: 'تلاش برای دستکاری Prototype سرور',
    payload_xss_payload: 'ارسال مکرر کدهای مخرب XSS',
    payload_path_traversal: 'تلاش برای پیمایش مسیر فایل‌های سرور (Path Traversal)',
    payload_price_tamper: 'تلاش برای دستکاری مبلغ یا تعداد سفارش',
    payload_injection: 'ارسال پیلود مشکوک و مخرب',
    cookie_fingerprint_tamper: 'دستکاری نشست، کوکی یا اثرانگشت دستگاه',
    extreme_api_flood: 'ارسال درخواست‌های انبوه خودکار (Scraping / Flood)',
    admin_manual_hardware_ban: 'بن سخت‌افزاری توسط مدیر فروشگاه',
    client_ban_sync_rebind: 'تطبیق خودکار محدودیت دستگاه از نشست قبلی'
  };
  return map[reason] || String(reason || 'فعالیت غیرعادی و مشکوک');
}

async function notifyAdminsOfSystemBan(ban) {
  const { Notification } = getModels();
  if (!Notification || !ban?.banKey) return;
  try {
    const strikeLabel = ban.isPermanent
      ? `بار ${ban.strikeNumber.toLocaleString('fa-IR')} (دائمی)`
      : `بار ${ban.strikeNumber.toLocaleString('fa-IR')} از ۳ (۲۴ ساعته)`;
    const reasonFa = formatBanReasonFa(ban.reason);
    const uaSummary = String(ban.forensics?.userAgent || 'نامشخص').slice(0, 90);
    const ipSummary = (ban.forensics?.ips || []).slice(0, 2).join('، ') || ban.ipHash.slice(0, 12);
    const unbanUrl = `${env.adminPanelPath}/device-bans/${ban.banKey}/unban`;

    const isLoggedInUser = Boolean(ban.userId && (ban.userSnapshot?.fullName || ban.userSnapshot?.username || ban.userSnapshot?.mobile));
    const title = isLoggedInUser
      ? `بن سخت‌افزاری خودکار کاربر (${strikeLabel})`
      : `بن سخت‌افزاری خودکار کاربر مهمان (${strikeLabel})`;

    const actorLine = isLoggedInUser
      ? `کاربر: ${ban.userSnapshot.fullName || '—'} (${ban.userSnapshot.username || ban.userSnapshot.mobile || ban.userId})`
      : `کاربر مهمان (بدون لاگین) · شناسه دستگاه: ${ban.deviceHash.slice(0, 12)}`;

    const message = `${actorLine} | علت: ${reasonFa} | آی‌پی: ${ipSummary} | مرورگر: ${uaSummary} | برای بررسی جزئیات و رفع بن همین دستگاه کلیک کنید.`;

    await Notification.create({
      audience: 'admin',
      category: 'system',
      title,
      message,
      actionUrl: unbanUrl,
      resourceType: 'security_ban',
      resourceId: ban.banKey
    });
  } catch (error) {
    logger.warn('admin security ban notification failed', { error: error.message });
  }
}

async function createConfirmedBan({
  req = null,
  ipHash: explicitIpHash = '',
  deviceHash: explicitDeviceHash = '',
  extraDeviceHashes = [],
  userId = null,
  userSnapshot = null,
  reason = 'suspicious_activity',
  source = 'system',
  riskScore = 100,
  forensics = null
}) {
  const derived = req ? identifiersForRequest(req) : { rawIp: '', ipHash: '', deviceHash: '' };
  const ipHash = explicitIpHash || derived.ipHash || '';
  const deviceHash = explicitDeviceHash || derived.deviceHash || '';
  const effectiveUserId = userId || req?.session?.user?.id || null;

  const priorCount = await resolvePriorBanCount({ deviceHash, userId: effectiveUserId });
  const { strikeNumber, isPermanent, expiresAt } = calculateStrikePlan(priorCount);
  const banKey = generateBanKey();
  const now = new Date();

  let resolvedSnapshot = userSnapshot;
  const { SecurityBan, User } = getModels();
  if (!resolvedSnapshot && effectiveUserId && User && mongoose.isValidObjectId(effectiveUserId)) {
    try {
      const u = await User.findById(effectiveUserId).select('fullName username mobile email role').lean();
      if (u) {
        if (u.role === 'admin' || (source === 'system' && u.role === 'product_manager')) {
          return null;
        }
        resolvedSnapshot = { fullName: u.fullName || '', username: u.username || '', mobile: u.mobile || '', email: u.email || '' };
      }
    } catch {}
  } else if (!resolvedSnapshot && req?.session?.user?.id) {
    resolvedSnapshot = {
      fullName: req.session.user.fullName || '',
      username: req.session.user.username || '',
      mobile: req.session.user.mobile || '',
      email: req.session.user.email || ''
    };
  }

  const finalForensics = forensics || (req ? collectForensicSnapshot(req, null, { rule: reason }) : {
    ips: [],
    userAgent: '',
    secChUa: '',
    acceptLanguage: '',
    endpoints: [],
    payloads: [],
    tamperedHeaders: [],
    rules: [reason],
    collectedAt: now
  });

  const payload = {
    banKey,
    status: 'active',
    strikeReset: false,
    source,
    ipHash,
    deviceHash,
    userId: effectiveUserId && mongoose.isValidObjectId(effectiveUserId) ? effectiveUserId : undefined,
    userSnapshot: resolvedSnapshot || undefined,
    reason: String(reason || 'suspicious_activity').slice(0, 180),
    strikeNumber,
    isPermanent,
    expiresAt,
    riskScore: Number(riskScore || 0),
    forensics: finalForensics,
    hits: 1,
    lastTriggeredAt: now
  };

  let storedRecord = { ...payload, createdAt: now };
  if (SecurityBan) {
    try {
      const created = await SecurityBan.create(payload);
      storedRecord = created.toObject();
    } catch (error) {
      logger.warn('security ban db persist failed; active in memory cache', { error: error.message });
    }
  }

  recordStrikeMemory({ deviceHash, userId: effectiveUserId, strikeNumber });

  if (User && effectiveUserId && mongoose.isValidObjectId(effectiveUserId)) {
    await User.updateOne(
      { _id: effectiveUserId, role: { $ne: 'admin' } },
      {
        $set: {
          status: 'hardware_banned',
          banCount: strikeNumber,
          hardwareBanActive: true,
          hardwareBanPermanent: isPermanent,
          hardwareBanUntil: expiresAt,
          activeSessions: []
        }
      }
    ).catch(() => {});
  }

  if (deviceHash) watchlistRecords.delete(deviceHash);

  const cached = cacheActiveBan(storedRecord, extraDeviceHashes);
  logger.warn('security_device_ban_confirmed', {
    source,
    reason: cached.reason,
    strikeNumber: cached.strikeNumber,
    isPermanent: cached.isPermanent,
    banKeyPrefix: cached.banKey.slice(0, 8),
    userId: cached.userId,
    ipHash: ipHash.slice(0, 12),
    deviceHash: deviceHash.slice(0, 12)
  });

  if (source === 'system') {
    await notifyAdminsOfSystemBan(cached);
  }
  return cached;
}

/**
 * Task 4 — Progressive Zoom-In Risk Accumulator:
 * - Tier 0 (`admin`, `product_manager`, established/old accounts, long-standing verified accounts)
 *   take an immediate O(1) fast-path bypass with ZERO memory allocation and ZERO telemetry.
 * - Tier 1 (new accounts, 0-purchase accounts, guest devices) stay untracked until a genuine
 *   suspicious signal elevates them to Scope 1 (Watch) -> Scope 2 (Scrutiny + forensics) -> Scope 3 (Ban).
 */
async function evaluateRiskSignal(req, { rule, weight = null, samplePayload = '', tamperedHeader = '', forceSystemBan = false } = {}) {
  const trust = classifyTrustTier(req);
  if (trust.tier === 0) {
    return { banned: false, watched: false, scopeLevel: 0, score: 0, exempt: true };
  }

  const { deviceHash } = identifiersForRequest(req);
  const delta = (weight !== null && weight !== undefined && Number.isFinite(Number(weight)))
    ? Number(weight)
    : Number(RULE_WEIGHTS[rule] || 25);

  const now = Date.now();
  const existing = watchlistRecords.get(deviceHash);
  const decayed = existing ? computeDecayedScore(existing, now) : 0;
  const nextScore = decayed + delta;
  const nextScope = scoreToScopeLevel(nextScore);

  // Collect compact bounded forensics ONLY when entering Zoom-In (Scope >= 1) or immediate ban
  const forensics = (forceSystemBan || nextScope >= 1)
    ? collectForensicSnapshot(req, existing?.forensics || null, {
      rule,
      samplePayload: nextScope >= 2 || forceSystemBan ? samplePayload : '',
      tamperedHeader
    })
    : null;

  if (forceSystemBan || nextScope >= 3) {
    const ban = await createConfirmedBan({
      req,
      reason: rule || 'suspicious_activity',
      source: 'system',
      riskScore: nextScore,
      forensics
    });
    if (!ban) return { banned: false, watched: false, scopeLevel: 0, score: 0 };
    return { banned: true, watched: true, scopeLevel: 3, score: nextScore, ban };
  }

  if (nextScope >= 1) {
    watchlistRecords.set(deviceHash, {
      score: nextScore,
      scopeLevel: nextScope,
      updatedAt: now,
      forensics
    }, WATCHLIST_TTL_MS);

    logger.info('security_zoom_in_elevated', {
      rule,
      score: nextScore,
      scopeLevel: nextScope,
      deviceHash: deviceHash.slice(0, 12),
      path: req?.path
    });
  } else {
    // Below Scope 1 -> keep lightweight decaying score without forensic metadata
    watchlistRecords.set(deviceHash, {
      score: nextScore,
      scopeLevel: 0,
      updatedAt: now,
      forensics: null
    }, Math.min(WATCHLIST_TTL_MS, WINDOW_10M_MS));
  }

  return { banned: false, watched: nextScope >= 1, scopeLevel: nextScope, score: nextScore };
}

function getMemoryBanForIdentifiers({ ipHash = '', deviceHash = '', userId = null, banKey = '' } = {}) {
  const keys = [
    banKey || null,
    deviceHash ? memoryBanKeyByDevice.get(deviceHash) : null,
    ipHash ? memoryBanKeyByIp.get(ipHash) : null,
    userId ? memoryBanKeyByUser.get(String(userId)) : null
  ].filter(Boolean);

  const nowMs = Date.now();
  for (const key of keys) {
    const ban = memoryBansByKey.get(key);
    if (isBanCurrentlyActive(ban, nowMs)) return ban;
    if (ban && ban.status === 'active' && !ban.isPermanent && ban.expiresAt && ban.expiresAt.getTime() <= nowMs) {
      ban.status = 'expired';
      invalidateAllCachesFor({ banKeys: [ban.banKey], newStatus: 'expired' });
    }
  }
  return null;
}

/**
 * Task 1 — Single Source of Truth `isBanned` check for Middleware, Ban Status, & Services.
 */
async function isBanned({ req = null, userId = null, deviceHash = '', ipHash = '', banKey = '' } = {}) {
  if (req && (isVerifiedActiveAdmin(req) || isVerifiedActiveProductManager(req))) {
    return null;
  }

  const derived = req ? identifiersForRequest(req) : { ipHash: '', deviceHash: '' };
  const effectiveIpHash = ipHash || derived.ipHash || '';
  const effectiveDeviceHash = deviceHash || derived.deviceHash || '';
  const effectiveUserId = userId || req?.session?.user?.id || null;
  const effectiveBanKey = banKey || String(req?.headers?.['x-chavil-ban-key'] || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);

  const mem = getMemoryBanForIdentifiers({
    ipHash: effectiveIpHash,
    deviceHash: effectiveDeviceHash,
    userId: effectiveUserId,
    banKey: effectiveBanKey
  });
  if (mem) return mem;

  const { SecurityBan, User } = getModels();
  if (!SecurityBan) return null;
  try {
    const now = new Date();
    const matchClauses = [];
    if (effectiveBanKey) matchClauses.push({ banKey: effectiveBanKey });
    if (effectiveDeviceHash) matchClauses.push({ deviceHash: effectiveDeviceHash });
    if (effectiveIpHash) matchClauses.push({ ipHash: effectiveIpHash });
    if (effectiveUserId && mongoose.isValidObjectId(effectiveUserId)) matchClauses.push({ userId: effectiveUserId });
    if (!matchClauses.length) return null;

    const doc = await SecurityBan.findOne({
      status: 'active',
      $and: [
        { $or: matchClauses },
        { $or: [{ isPermanent: true }, { expiresAt: { $gt: now } }] }
      ]
    }).sort('-createdAt').lean();

    if (!doc) {
      const expired = await SecurityBan.updateMany(
        { status: 'active', isPermanent: false, expiresAt: { $lte: now }, $or: matchClauses },
        { $set: { status: 'expired' } }
      ).catch(() => null);
      if (expired?.modifiedCount && effectiveUserId && User && mongoose.isValidObjectId(effectiveUserId)) {
        await User.updateOne(
          { _id: effectiveUserId, hardwareBanActive: true, hardwareBanPermanent: false, hardwareBanUntil: { $lte: now } },
          { $set: { status: 'active', hardwareBanActive: false, hardwareBanUntil: null } }
        ).catch(() => {});
      }
      return null;
    }
    return cacheActiveBan(doc);
  } catch (error) {
    logger.warn('security ban db lookup failed', { error: error.message });
    return null;
  }
}

async function findActiveBan(req) {
  return isBanned({ req });
}

async function recordFailedLogin(req) {
  const trust = classifyTrustTier(req);
  if (trust.tier === 0) return null;
  const { ipHash, deviceHash } = identifiersForRequest(req);
  const count = Math.max(
    incrementBoundedCounter('login_fail_ip', ipHash, WINDOW_10M_MS),
    incrementBoundedCounter('login_fail_dev', deviceHash, WINDOW_10M_MS)
  );
  if (count <= FAILED_LOGIN_GRACE) return null;
  const result = await evaluateRiskSignal(req, {
    rule: 'failed_login_burst',
    samplePayload: `failed_login_attempt:${count}`
  });
  return result.ban || null;
}

async function recordRateLimitHit(req, limiterName = 'api') {
  const trust = classifyTrustTier(req);
  if (trust.tier === 0) return { banned: false, watched: false, scopeLevel: 0 };
  const { ipHash, deviceHash } = identifiersForRequest(req);
  const count = Math.max(
    incrementBoundedCounter('rl_hit_ip', ipHash, WINDOW_10M_MS),
    incrementBoundedCounter('rl_hit_dev', deviceHash, WINDOW_10M_MS)
  );
  // Single accidental rate-limit hit adds 0 risk; repeated hits enter Zoom-In
  if (count <= RATE_LIMIT_GRACE) {
    return { banned: false, watched: false, scopeLevel: 0 };
  }
  return evaluateRiskSignal(req, {
    rule: 'rate_limit_repeat',
    samplePayload: `limiter:${limiterName}:hits:${count}`
  });
}

async function recordAdminProbe(req) {
  const trust = classifyTrustTier(req);
  if (trust.tier === 0) return null;
  const result = await evaluateRiskSignal(req, {
    rule: 'unauthorized_admin_probe',
    samplePayload: req?.originalUrl || req?.path
  });
  return result.ban || null;
}

async function recordThreatPayload(req, reason = 'payload_injection', samplePayload = '') {
  const trust = classifyTrustTier(req);
  if (trust.tier === 0) return { banned: false, watched: false, scopeLevel: 0 };
  return evaluateRiskSignal(req, {
    rule: reason,
    samplePayload
  });
}

async function recordFingerprintTamper(req, detail = '') {
  const trust = classifyTrustTier(req);
  if (trust.tier === 0) return { banned: false, watched: false, scopeLevel: 0 };
  return evaluateRiskSignal(req, {
    rule: 'cookie_fingerprint_tamper',
    tamperedHeader: detail || 'session_device_mismatch'
  });
}

async function recordStorageTamper(req, detail = '') {
  const trust = classifyTrustTier(req);
  if (trust.tier === 0) return { banned: false, watched: false, scopeLevel: 0 };
  return evaluateRiskSignal(req, {
    rule: 'storage_ban_tamper',
    tamperedHeader: detail || 'client_storage_tamper'
  });
}

/**
 * Task 3 — Admin manually hardware-bans a non-admin user via Edit User `وضعیت حساب`.
 * Strictly refuses admin accounts, applies strike escalation (1-3 = 24h, 4+ = permanent),
 * revokes active sessions, and syncs all caches.
 */
async function adminHardwareBanUser({ user, adminId, reason = 'admin_manual_hardware_ban' }) {
  if (!user) throw new Error('User is required');
  if (user.role === 'admin') {
    const err = new Error('امکان اعمال بن سخت‌افزاری روی حساب مدیر وجود ندارد');
    err.statusCode = 403;
    throw err;
  }

  const { User } = getModels();
  const userId = String(user._id || user.id);
  const sessionHashes = (user.activeSessions || []).map((s) => s.deviceHash).filter(Boolean);
  const storedHashes = Array.isArray(user.lastKnownDeviceHashes) ? user.lastKnownDeviceHashes.filter(Boolean) : [];
  const deviceHashes = [...new Set([...storedHashes, ...sessionHashes])];
  const primaryDeviceHash = deviceHashes[0] || `user:${userId}`;
  const lastIp = (user.activeSessions || []).slice(-1)[0]?.ip || '';
  const ipHash = lastIp ? hashClientIp(lastIp) : '';

  // Avoid stacking duplicate active bans if already actively hardware-banned
  const existingActive = await isBanned({ userId, deviceHash: primaryDeviceHash });
  if (existingActive && existingActive.status === 'active') {
    if (User && mongoose.isValidObjectId(userId)) {
      await User.updateOne(
        { _id: userId, role: { $ne: 'admin' } },
        {
          $set: {
            status: 'hardware_banned',
            hardwareBanActive: true,
            hardwareBanPermanent: existingActive.isPermanent,
            hardwareBanUntil: existingActive.expiresAt,
            banCount: Math.max(Number(user.banCount || 0), Number(existingActive.strikeNumber || 1)),
            activeSessions: []
          }
        }
      ).catch(() => {});
    }
    return existingActive;
  }

  const ban = await createConfirmedBan({
    ipHash,
    deviceHash: primaryDeviceHash,
    extraDeviceHashes: deviceHashes.slice(1),
    userId,
    userSnapshot: {
      fullName: user.fullName || '',
      username: user.username || '',
      mobile: user.mobile || '',
      email: user.email || ''
    },
    reason,
    source: 'admin',
    riskScore: 100,
    forensics: {
      ips: lastIp ? [String(lastIp).replace(/^::ffff:/, '')] : [],
      userAgent: (user.activeSessions || []).slice(-1)[0]?.userAgent || 'ثبت توسط مدیر',
      secChUa: '',
      acceptLanguage: '',
      endpoints: ['ADMIN /users/edit (وضعیت حساب: بن سخت‌افزاری)'],
      payloads: [],
      tamperedHeaders: [],
      rules: ['admin_manual_hardware_ban'],
      collectedAt: new Date()
    }
  });

  logger.info('admin_hardware_ban_applied', { adminId, userId, strikeNumber: ban.strikeNumber, isPermanent: ban.isPermanent });
  return ban;
}

/**
 * Task 2 — Atomic Reset of ALL Device Bans & Strike Counters (`صفر کردن دیوایس بن‌ها`):
 * 1. Zeroes User.banCount = 0, clears hardwareBanActive/Permanent/Until, restores status -> 'active' if hardware_banned.
 * 2. Marks ALL matching SecurityBan records (by userId AND/OR deviceHashes) as status: 'reset', strikeReset: true, isPermanent: false.
 * 3. Immediately flushes ALL in-memory caches (bans, strikes, watchlist, counters, support quota).
 * 4. Marks related Admin security_ban notifications resolved.
 */
async function resetUserDeviceBans({ userId = null, deviceHash = '', adminId = null, reason = 'صفر کردن دیوایس بن‌ها و سابقه توسط مدیر' } = {}) {
  const { SecurityBan, User, Notification } = getModels();
  const uid = userId ? String(userId) : '';
  const now = new Date();
  const allDeviceHashes = new Set(deviceHash ? [deviceHash] : []);
  const allIpHashes = new Set();
  const affectedBanKeys = new Set();

  let userDoc = null;
  if (User && uid && mongoose.isValidObjectId(uid)) {
    userDoc = await User.findById(uid).select('status role banCount lastKnownDeviceHashes activeSessions').lean().catch(() => null);
    if (userDoc) {
      for (const dh of (userDoc.lastKnownDeviceHashes || [])) if (dh) allDeviceHashes.add(dh);
      for (const s of (userDoc.activeSessions || [])) if (s?.deviceHash) allDeviceHashes.add(s.deviceHash);
    }
  }

  // Gather matching in-memory bans first
  for (const ban of memoryBansByKey.values()) {
    if ((uid && ban.userId === uid) || (ban.deviceHash && allDeviceHashes.has(ban.deviceHash))) {
      affectedBanKeys.add(ban.banKey);
      if (ban.deviceHash) allDeviceHashes.add(ban.deviceHash);
      if (ban.ipHash) allIpHashes.add(ban.ipHash);
    }
  }

  let dbModifiedCount = 0;
  if (SecurityBan) {
    const clauses = [];
    if (uid && mongoose.isValidObjectId(uid)) clauses.push({ userId: uid });
    if (allDeviceHashes.size) clauses.push({ deviceHash: { $in: [...allDeviceHashes] } });

    if (clauses.length) {
      const matchedDocs = await SecurityBan.find({ $or: clauses }).select('banKey deviceHash ipHash').lean().catch(() => []);
      for (const doc of matchedDocs) {
        if (doc.banKey) affectedBanKeys.add(doc.banKey);
        if (doc.deviceHash) allDeviceHashes.add(doc.deviceHash);
        if (doc.ipHash) allIpHashes.add(doc.ipHash);
      }

      const updateRes = await SecurityBan.updateMany(
        { $or: clauses },
        {
          $set: {
            status: 'reset',
            strikeReset: true,
            isPermanent: false,
            expiresAt: null,
            liftedAt: now,
            liftedBy: adminId && mongoose.isValidObjectId(adminId) ? adminId : undefined,
            liftedReason: reason
          }
        }
      ).catch(() => null);
      dbModifiedCount = Number(updateRes?.modifiedCount || matchedDocs.length || 0);
    }
  }

  // Atomically flush ALL in-memory caches & strike counters
  invalidateAllCachesFor({
    banKeys: [...affectedBanKeys],
    userIds: uid ? [uid] : [],
    deviceHashes: [...allDeviceHashes],
    ipHashes: [...allIpHashes],
    newStatus: 'reset',
    clearStrikes: true
  });

  let nextStatus = userDoc?.status || 'active';
  if (User && uid && mongoose.isValidObjectId(uid)) {
    const userSet = {
      banCount: 0,
      hardwareBanActive: false,
      hardwareBanPermanent: false,
      hardwareBanUntil: null
    };
    if (!userDoc || userDoc.status === 'hardware_banned') {
      userSet.status = 'active';
      nextStatus = 'active';
    }
    await User.updateOne({ _id: uid }, { $set: userSet }).catch(() => {});
  }

  if (Notification && affectedBanKeys.size) {
    await markSecurityNotificationsResolved(Notification, [...affectedBanKeys], now, 'رفع بن و صفر شده');
  }

  logger.info('admin_device_bans_reset', {
    adminId,
    userId: uid || undefined,
    resetCount: Math.max(dbModifiedCount, affectedBanKeys.size)
  });

  return {
    resetCount: Math.max(dbModifiedCount, affectedBanKeys.size),
    banCount: 0,
    status: nextStatus,
    hardwareBanActive: false,
    hardwareBanPermanent: false,
    hardwareBanUntil: null,
    activeDeviceBanKey: ''
  };
}

async function markSecurityNotificationsResolved(Notification, banKeys, now = new Date(), tag = 'رفع بن شده توسط ادمین') {
  if (!Notification || !banKeys?.length) return;
  const uniqueKeys = [...new Set(banKeys.filter(Boolean))];
  if (!uniqueKeys.length) return;
  try {
    const notes = await Notification.find({
      resourceType: 'security_ban',
      resourceId: { $in: uniqueKeys }
    }).select('_id title');
    for (const note of notes) {
      if (!String(note.title || '').includes('رفع بن')) {
        note.title = `${note.title} — [${tag}]`;
      }
      note.readAt = now;
      await note.save().catch(() => {});
    }
  } catch {}
}

/**
 * Task 1 & Task 3 — Admin lifts ALL active hardware/device bans for a user (including permanent bans)
 * and restores the account to normal active state.
 */
async function adminHardwareUnbanUser({ userId, adminId, resetStrikes = false, liftedReason = 'رفع بن توسط مدیر از بخش کاربران' }) {
  if (resetStrikes) {
    const res = await resetUserDeviceBans({ userId, adminId, reason: liftedReason });
    return { liftedCount: res.resetCount, resetStrikes: true, ...res };
  }

  const { SecurityBan, User, Notification } = getModels();
  const uid = String(userId);
  const now = new Date();
  const liftedKeys = new Set();
  const deviceHashes = new Set();
  const ipHashes = new Set();

  if (User && mongoose.isValidObjectId(uid)) {
    const userDoc = await User.findById(uid).select('lastKnownDeviceHashes activeSessions').lean().catch(() => null);
    if (userDoc) {
      for (const dh of (userDoc.lastKnownDeviceHashes || [])) if (dh) deviceHashes.add(dh);
      for (const s of (userDoc.activeSessions || [])) if (s?.deviceHash) deviceHashes.add(s.deviceHash);
    }
  }

  for (const ban of memoryBansByKey.values()) {
    if ((ban.userId === uid || (ban.deviceHash && deviceHashes.has(ban.deviceHash))) && ban.status === 'active') {
      liftedKeys.add(ban.banKey);
      if (ban.deviceHash) deviceHashes.add(ban.deviceHash);
      if (ban.ipHash) ipHashes.add(ban.ipHash);
    }
  }

  if (SecurityBan && mongoose.isValidObjectId(uid)) {
    const clauses = [{ userId: uid }];
    if (deviceHashes.size) clauses.push({ deviceHash: { $in: [...deviceHashes] } });

    const activeDocs = await SecurityBan.find({ status: 'active', $or: clauses }).select('banKey deviceHash ipHash').lean().catch(() => []);
    for (const doc of activeDocs) {
      if (doc.banKey) liftedKeys.add(doc.banKey);
      if (doc.deviceHash) deviceHashes.add(doc.deviceHash);
      if (doc.ipHash) ipHashes.add(doc.ipHash);
    }
    await SecurityBan.updateMany(
      { status: 'active', $or: clauses },
      {
        $set: {
          status: 'lifted',
          liftedAt: now,
          liftedBy: adminId && mongoose.isValidObjectId(adminId) ? adminId : undefined,
          liftedReason
        }
      }
    ).catch(() => {});
  }

  invalidateAllCachesFor({
    banKeys: [...liftedKeys],
    userIds: [uid],
    deviceHashes: [...deviceHashes],
    ipHashes: [...ipHashes],
    newStatus: 'lifted',
    clearStrikes: false
  });

  if (User && mongoose.isValidObjectId(uid)) {
    await User.updateOne(
      { _id: uid },
      {
        $set: {
          status: 'active',
          hardwareBanActive: false,
          hardwareBanPermanent: false,
          hardwareBanUntil: null
        }
      }
    ).catch(() => {});
  }

  if (Notification && liftedKeys.size) {
    await markSecurityNotificationsResolved(Notification, [...liftedKeys], now);
  }

  return { liftedCount: liftedKeys.size, resetStrikes: false, hardwareBanActive: false };
}

async function getDeviceBanByKey(banKey) {
  const cleanKey = String(banKey || '').trim();
  if (!cleanKey || cleanKey.length > 96) return null;
  const { SecurityBan } = getModels();
  if (SecurityBan) {
    try {
      const doc = await SecurityBan.findOne({ banKey: cleanKey })
        .populate('userId', 'fullName username mobile email status banCount')
        .populate('liftedBy', 'fullName username')
        .lean();
      if (doc) return doc;
    } catch {}
  }
  return memoryBansByKey.get(cleanKey) || null;
}

/**
 * Dedicated per-device Admin-Only unban.
 * Lifts ONLY the specific device ban matching banKey (plus updates linked user if no other active ban remains).
 */
async function unbanDeviceByKey({ banKey, adminId, resetStrikes = false, liftedReason = 'رفع بن اختصاصی دستگاه توسط ادمین' }) {
  const cleanKey = String(banKey || '').trim();
  if (!cleanKey || cleanKey.length > 96) return null;
  const { SecurityBan, User, Notification } = getModels();
  const now = new Date();

  let target = memoryBansByKey.get(cleanKey) || null;
  if (SecurityBan) {
    const doc = await SecurityBan.findOne({ banKey: cleanKey }).lean().catch(() => null);
    if (doc) target = doc;
  }
  if (!target) return null;

  const targetUserId = target.userId?._id ? String(target.userId._id) : (target.userId ? String(target.userId) : '');
  const nextStatus = resetStrikes ? 'reset' : 'lifted';

  if (resetStrikes) {
    await resetUserDeviceBans({
      userId: targetUserId || null,
      deviceHash: target.deviceHash || '',
      adminId,
      reason: liftedReason
    });
    const refreshed = normalizeMemoryBan({
      ...target,
      status: 'reset',
      strikeReset: true,
      isPermanent: false,
      liftedAt: now,
      liftedBy: adminId,
      liftedReason
    });
    memoryBansByKey.set(cleanKey, refreshed, 30 * 60 * 1000);
    return refreshed;
  }

  if (SecurityBan && target._id) {
    await SecurityBan.updateOne(
      { _id: target._id },
      {
        $set: {
          status: nextStatus,
          liftedAt: now,
          liftedBy: adminId && mongoose.isValidObjectId(adminId) ? adminId : undefined,
          liftedReason
        }
      }
    ).catch(() => {});
  }

  const normalized = normalizeMemoryBan({ ...target, status: nextStatus, liftedAt: now, liftedBy: adminId, liftedReason });
  invalidateAllCachesFor({
    banKeys: [cleanKey],
    userIds: targetUserId ? [targetUserId] : [],
    deviceHashes: normalized.deviceHash ? [normalized.deviceHash] : [],
    ipHashes: normalized.ipHash ? [normalized.ipHash] : [],
    newStatus: nextStatus,
    clearStrikes: false
  });
  memoryBansByKey.set(cleanKey, normalized, 30 * 60 * 1000);

  if (User && targetUserId && mongoose.isValidObjectId(targetUserId)) {
    const remainingActive = SecurityBan
      ? await SecurityBan.exists({
        userId: targetUserId,
        status: 'active',
        $or: [{ isPermanent: true }, { expiresAt: { $gt: now } }]
      }).catch(() => null)
      : null;
    if (!remainingActive) {
      await User.updateOne(
        { _id: targetUserId },
        {
          $set: {
            status: 'active',
            hardwareBanActive: false,
            hardwareBanPermanent: false,
            hardwareBanUntil: null
          }
        }
      ).catch(() => {});
    }
  }

  if (Notification) {
    await markSecurityNotificationsResolved(Notification, [cleanKey], now);
  }

  return normalized;
}

/**
 * Task 1 — Single Source of Truth Batch Resolver for Admin Users list & single User.
 */
async function resolveBanSummaryForUsers(users = []) {
  const resultMap = new Map();
  if (!Array.isArray(users) || !users.length) return resultMap;

  const now = new Date();
  const nowMs = now.getTime();
  const userIds = users.map((u) => u._id || u.id).filter(Boolean);
  const { SecurityBan } = getModels();

  const activeByUser = new Map();
  const strikeCountByUser = new Map();

  // Check L1 memory first
  for (const ban of memoryBansByKey.values()) {
    if (ban.userId && isBanCurrentlyActive(ban, nowMs)) {
      const uid = String(ban.userId);
      if (!activeByUser.has(uid)) activeByUser.set(uid, ban);
    }
  }

  if (SecurityBan && userIds.length) {
    const validIds = userIds.filter((id) => mongoose.isValidObjectId(id));
    if (validIds.length) {
      const [activeDocs, strikeAgg] = await Promise.all([
        SecurityBan.find({
          userId: { $in: validIds },
          status: 'active',
          $or: [{ isPermanent: true }, { expiresAt: { $gt: now } }]
        }).select('userId banKey strikeNumber isPermanent expiresAt reason createdAt').sort('-createdAt').lean().catch(() => []),
        SecurityBan.aggregate([
          { $match: { userId: { $in: validIds }, strikeReset: { $ne: true }, status: { $ne: 'reset' } } },
          { $group: { _id: '$userId', count: { $sum: 1 } } }
        ]).catch(() => [])
      ]);

      for (const doc of activeDocs) {
        const uid = String(doc.userId);
        if (!activeByUser.has(uid)) activeByUser.set(uid, doc);
      }
      for (const row of strikeAgg) {
        strikeCountByUser.set(String(row._id), Number(row.count || 0));
      }
    }
  }

  for (const user of users) {
    const uid = String(user._id || user.id || '');
    const activeBan = activeByUser.get(uid) || null;
    const isAdmin = user.role === 'admin';
    const flagStillValid = Boolean(
      !isAdmin
      && user.hardwareBanActive
      && (user.hardwareBanPermanent || (user.hardwareBanUntil && new Date(user.hardwareBanUntil).getTime() > nowMs))
    );
    const hardwareBanActive = !isAdmin && Boolean(activeBan || flagStillValid);
    const hardwareBanPermanent = hardwareBanActive && Boolean(activeBan ? activeBan.isPermanent : user.hardwareBanPermanent);
    const hardwareBanUntil = hardwareBanActive ? (activeBan ? activeBan.expiresAt : user.hardwareBanUntil) : null;
    const banCount = Math.max(
      Number(user.banCount || 0),
      Number(strikeCountByUser.get(uid) || 0),
      Number(memoryStrikeCounts.get(`usr:${uid}`) || 0)
    );
    const effectiveStatus = hardwareBanActive
      ? 'hardware_banned'
      : (user.status === 'hardware_banned' ? 'active' : user.status);

    resultMap.set(uid, {
      banCount,
      hardwareBanActive,
      hardwareBanPermanent,
      hardwareBanUntil,
      activeDeviceBanKey: activeBan?.banKey || '',
      effectiveStatus
    });
  }
  return resultMap;
}

/**
 * Task 1 — Single Source of Truth Dynamic Resolver for Admin Support Tickets (`تیکت‌ها`).
 * NEVER trusts the stale static snapshot stored on the ticket at creation time!
 * Dynamically resolves live status from SecurityBan + L1 cache by banKey, deviceHash, and userId.
 */
async function resolveBanStatusForTickets(tickets = []) {
  if (!Array.isArray(tickets) || !tickets.length) return [];

  const now = new Date();
  const nowMs = now.getTime();
  const banKeys = new Set();
  const deviceHashes = new Set();
  const userIds = new Set();

  for (const t of tickets) {
    const bc = t?.banContext;
    if (bc?.banKey) banKeys.add(String(bc.banKey));
    if (bc?.deviceHash) deviceHashes.add(String(bc.deviceHash));
    const uid = t?.user?._id ? String(t.user._id) : (t?.user ? String(t.user) : '');
    if (uid && mongoose.isValidObjectId(uid)) userIds.add(uid);
  }

  const byKey = new Map();
  const activeByDevice = new Map();
  const activeByUser = new Map();

  // Seed from L1 cache
  for (const key of banKeys) {
    const mem = memoryBansByKey.get(key);
    if (mem) byKey.set(key, mem);
  }
  for (const ban of memoryBansByKey.values()) {
    if (isBanCurrentlyActive(ban, nowMs)) {
      if (ban.deviceHash && deviceHashes.has(ban.deviceHash) && !activeByDevice.has(ban.deviceHash)) {
        activeByDevice.set(ban.deviceHash, ban);
      }
      if (ban.userId && userIds.has(String(ban.userId)) && !activeByUser.has(String(ban.userId))) {
        activeByUser.set(String(ban.userId), ban);
      }
    }
  }

  const { SecurityBan } = getModels();
  if (SecurityBan && (banKeys.size || deviceHashes.size || userIds.size)) {
    const clauses = [];
    if (banKeys.size) clauses.push({ banKey: { $in: [...banKeys] } });
    if (deviceHashes.size) clauses.push({ deviceHash: { $in: [...deviceHashes] }, status: 'active' });
    if (userIds.size) clauses.push({ userId: { $in: [...userIds] }, status: 'active' });

    const docs = await SecurityBan.find({ $or: clauses })
      .select('banKey status strikeReset deviceHash userId strikeNumber isPermanent expiresAt reason liftedAt liftedReason createdAt')
      .sort('-createdAt')
      .lean()
      .catch(() => []);

    for (const doc of docs) {
      if (doc.banKey) byKey.set(doc.banKey, doc);
      if (isBanCurrentlyActive(doc, nowMs)) {
        if (doc.deviceHash && !activeByDevice.has(doc.deviceHash)) activeByDevice.set(doc.deviceHash, doc);
        if (doc.userId && !activeByUser.has(String(doc.userId))) activeByUser.set(String(doc.userId), doc);
      }
    }
  }

  return tickets.map((ticket) => {
    const obj = typeof ticket.toObject === 'function' ? ticket.toObject() : { ...ticket };
    const bc = obj.banContext && (obj.banContext.banKey || obj.banContext.deviceHash) ? { ...obj.banContext } : null;
    const uid = obj.user?._id ? String(obj.user._id) : (obj.user ? String(obj.user) : '');

    const activeForDevice = bc?.deviceHash ? activeByDevice.get(bc.deviceHash) : null;
    const activeForUser = uid ? activeByUser.get(uid) : null;
    const exactRecord = bc?.banKey ? byKey.get(bc.banKey) : null;

    if (!bc && !activeForUser) {
      return obj;
    }

    const activeMatch = (exactRecord && isBanCurrentlyActive(exactRecord, nowMs) ? exactRecord : null)
      || activeForDevice
      || activeForUser
      || null;

    if (activeMatch) {
      obj.banContext = {
        ...(bc || {}),
        banId: activeMatch._id ? String(activeMatch._id) : (bc?.banId || undefined),
        banKey: activeMatch.banKey,
        deviceHash: activeMatch.deviceHash || bc?.deviceHash || '',
        strikeNumber: Number(activeMatch.strikeNumber || bc?.strikeNumber || 1),
        isPermanent: Boolean(activeMatch.isPermanent),
        reason: activeMatch.reason || bc?.reason || '',
        liveStatus: 'active',
        isCurrentlyBanned: true,
        liveExpiresAt: activeMatch.expiresAt || null,
        liftedAt: null
      };
      return obj;
    }

    // Ticket originally came from a banned device, but the ban is NO LONGER active!
    let liveStatus = 'expired';
    if (exactRecord) {
      if (exactRecord.status === 'reset' || exactRecord.strikeReset) liveStatus = 'reset';
      else if (exactRecord.status === 'lifted') liveStatus = 'lifted';
      else if (exactRecord.status === 'expired' || (!exactRecord.isPermanent && exactRecord.expiresAt && new Date(exactRecord.expiresAt).getTime() <= nowMs)) liveStatus = 'expired';
      else liveStatus = 'lifted';
    } else {
      liveStatus = 'lifted';
    }

    obj.banContext = {
      ...bc,
      liveStatus,
      isCurrentlyBanned: false,
      liveExpiresAt: null,
      liftedAt: exactRecord?.liftedAt || null,
      liftedReason: exactRecord?.liftedReason || ''
    };
    return obj;
  });
}

async function checkBannedSupportQuota(req, ban) {
  if (!ban) return { allowed: true, remaining: BANNED_SUPPORT_TICKET_LIMIT_24H };
  const key = ban.deviceHash || ban.ipHash || ban.banKey;
  const memEntry = bannedSupportQuota.get(key) || { count: 0 };
  let count = memEntry.count;

  const { SupportTicket } = getModels();
  if (SupportTicket && ban.deviceHash) {
    try {
      const since = new Date(Date.now() - BAN_DURATION_MS);
      const dbCount = await SupportTicket.countDocuments({
        'banContext.deviceHash': ban.deviceHash,
        createdAt: { $gte: since }
      });
      count = Math.max(count, dbCount);
    } catch {}
  }

  if (count >= BANNED_SUPPORT_TICKET_LIMIT_24H) {
    return { allowed: false, remaining: 0, limit: BANNED_SUPPORT_TICKET_LIMIT_24H };
  }
  return { allowed: true, remaining: BANNED_SUPPORT_TICKET_LIMIT_24H - count, limit: BANNED_SUPPORT_TICKET_LIMIT_24H };
}

function recordBannedSupportTicketCreated(ban) {
  if (!ban) return;
  const key = ban.deviceHash || ban.ipHash || ban.banKey;
  const current = bannedSupportQuota.get(key);
  bannedSupportQuota.set(key, { count: (current?.count || 0) + 1 }, BAN_DURATION_MS);
}

/**
 * Strict Support-Only Allowlist for Banned Devices.
 */
function isAllowedWhileBanned(req) {
  const reqPath = String(req?.path || '');
  const method = String(req?.method || 'GET').toUpperCase();

  if (
    reqPath === '/health'
    || reqPath === '/ready'
    || reqPath === '/robots.txt'
    || reqPath === '/sitemap.xml'
    || reqPath === '/favicon.ico'
    || reqPath === '/favicon.svg'
    || reqPath === '/img-placeholder.svg'
    || reqPath === '/manifest.webmanifest'
    || reqPath === '/sw.js'
    || reqPath.startsWith('/assets/')
    || reqPath.startsWith('/badges/')
    || reqPath.startsWith('/fonts/')
    || reqPath.startsWith('/css/')
    || reqPath.startsWith('/js/')
  ) {
    return true;
  }

  if (method === 'GET' && (reqPath === '/contact' || reqPath === '/contact/')) return true;
  if (method === 'GET' && reqPath === '/api/security/ban-status') return true;
  if (method === 'GET' && reqPath === '/api/csrf') return true;

  if (
    (method === 'POST' && reqPath === '/api/contact')
    || (method === 'GET' && reqPath === '/api/contact/tickets/active')
    || (method === 'GET' && /^\/api\/contact\/tickets\/[a-f0-9]{24}$/i.test(reqPath))
    || (method === 'POST' && /^\/api\/contact\/tickets\/[a-f0-9]{24}\/replies$/i.test(reqPath))
    || (method === 'PATCH' && /^\/api\/contact\/tickets\/[a-f0-9]{24}\/close$/i.test(reqPath))
  ) {
    return true;
  }

  return false;
}

function renderBlockedPage(ban) {
  const isPermanent = Boolean(ban?.isPermanent);
  const untilIso = !isPermanent && ban?.expiresAt
    ? new Date(ban.expiresAt).toISOString()
    : '';
  const strikeNumber = Number(ban?.strikeNumber || 1);
  const banKey = String(ban?.banKey || '').replace(/[^a-zA-Z0-9_-]/g, '');

  const primaryVal = isPermanent ? 'permanent' : 'true';
  const shadowObj = JSON.stringify({
    a: 1,
    p: isPermanent ? 1 : 0,
    u: isPermanent ? null : untilIso,
    s: strikeNumber,
    k: banKey,
    v: 3
  });

  const badgeText = isPermanent
    ? 'محدودیت دائمی دستگاه'
    : `محدودیت ۲۴ ساعته · نوبت ${strikeNumber.toLocaleString('fa-IR')} از ۳`;
  const heading = isPermanent
    ? 'دسترسی این دستگاه به‌طور دائمی محدود شده است'
    : 'دسترسی این دستگاه محدود شده است';
  const body = isPermanent
    ? 'به دلیل تکرار فعالیت غیرعادی یا تصمیم مدیر، دسترسی این دستگاه به‌صورت دائمی مسدود شده است. تنها با بررسی و تأیید مدیر امکان بازگشت دسترسی وجود دارد.'
    : 'به دلیل شناسایی فعالیت غیرعادی یا مشکوک، دسترسی این دستگاه به مدت ۲۴ ساعت محدود شده است.';

  return `<!doctype html>
<html lang="fa" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="robots" content="noindex,nofollow">
  <title>محدودیت دسترسی دستگاه | چویل</title>
  <style>
    ${require('../services/fonts').fontFaceCss()}
    body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:#f8faf9;color:#0f172a;font-family:Vazirmatn,Tahoma,sans-serif}
    button,input,select,textarea{font-family:inherit}
    .box{width:min(520px,100%);background:#fff;border:1px solid #e2e8f0;border-radius:20px;padding:34px 26px;text-align:center;box-shadow:0 18px 44px rgba(15,23,42,.07)}
    .badge{display:inline-block;padding:6px 14px;border-radius:999px;background:#fef2f2;color:#b91c1c;font-size:.8rem;font-weight:700;margin-bottom:14px}
    h1{margin:0 0 12px;font-size:1.3rem;line-height:1.6;color:#0f172a}
    p{margin:0 0 12px;color:#475569;font-size:.93rem;line-height:1.9}
    .timer{margin:16px 0 20px;padding:12px 14px;border-radius:12px;background:#f8fafc;border:1px solid #e2e8f0;font-size:.92rem;font-weight:700;color:#0f172a;font-variant-numeric:tabular-nums}
    .actions{display:flex;justify-content:center;gap:10px;flex-wrap:wrap;margin-top:18px}
    .support-btn{display:inline-flex;align-items:center;justify-content:center;padding:11px 22px;border-radius:10px;background:#047857;color:#fff;text-decoration:none;font-weight:700;font-size:.9rem;border:1px solid #047857}
    .support-btn:hover{background:#065f46}
    .hint{margin-top:14px;font-size:.82rem;color:#64748b;line-height:1.8}
  </style>
</head>
<body>
  <main class="box">
    <div class="badge">${badgeText}</div>
    <h1>${heading}</h1>
    <p>${body}</p>
    <div class="timer" id="banCountdown">${isPermanent ? 'وضعیت: محدودیت دائمی (نیازمند رفع بن توسط مدیر)' : 'در حال محاسبه زمان باقی‌مانده...'}</div>
    <div class="actions">
      <a class="support-btn" href="/contact">پیام به پشتیبانی</a>
    </div>
    <p class="hint">در صورتی که تصور می‌کنید این محدودیت به اشتباه اعمال شده است، از طریق دکمه بالا برای تیم پشتیبانی چویل تیکت ثبت کنید.</p>
  </main>
  <script>
    (function(){
      var isPermanent = ${isPermanent ? 'true' : 'false'};
      var untilIso = ${JSON.stringify(untilIso)};
      try {
        localStorage.setItem('device_ban', ${JSON.stringify(primaryVal)});
        localStorage.setItem('device_ban_until', isPermanent ? 'permanent' : untilIso);
        localStorage.setItem('_cv_ui_cal_9x4f', ${JSON.stringify(shadowObj)});
      } catch (e) {}
      if (!isPermanent && untilIso) {
        var target = Date.parse(untilIso);
        var el = document.getElementById('banCountdown');
        function tick() {
          var diff = Math.max(0, target - Date.now());
          if (diff <= 0) {
            if (el) el.textContent = 'زمان محدودیت به پایان رسید؛ صفحه را تازه‌سازی کنید.';
            try {
              localStorage.removeItem('device_ban');
              localStorage.removeItem('device_ban_until');
              localStorage.removeItem('_cv_ui_cal_9x4f');
            } catch (e) {}
            return;
          }
          var h = Math.floor(diff / 3600000);
          var m = Math.floor((diff % 3600000) / 60000);
          var s = Math.floor((diff % 60000) / 1000);
          if (el) el.textContent = 'زمان باقی‌مانده: ' + h + ' ساعت و ' + m + ' دقیقه و ' + s + ' ثانیه';
        }
        tick();
        setInterval(tick, 1000);
      }
      fetch('/api/security/ban-status', { credentials: 'same-origin', cache: 'no-store' })
        .then(function(r){ return r.ok ? r.json() : null; })
        .then(function(data){
          if (data && data.banned === false) {
            try {
              localStorage.removeItem('device_ban');
              localStorage.removeItem('device_ban_until');
              localStorage.removeItem('_cv_ui_cal_9x4f');
            } catch (e) {}
            location.replace('/');
          }
        }).catch(function(){});
    })();
  </script>
</body>
</html>`;
}

function sendBanResponse(req, res, ban) {
  const isPermanent = Boolean(ban?.isPermanent);
  const untilIso = !isPermanent && ban?.expiresAt
    ? new Date(ban.expiresAt).toISOString()
    : null;
  const strikeNumber = Number(ban?.strikeNumber || 1);

  if (req.path.startsWith('/api/') || String(req.headers.accept || '').includes('application/json')) {
    return res.status(403).json({
      message: isPermanent
        ? 'دسترسی این دستگاه به‌طور دائمی محدود شده است. می‌توانید از صفحه پشتیبانی درخواست بررسی ثبت کنید.'
        : 'دسترسی این دستگاه به مدت ۲۴ ساعت محدود شده است. می‌توانید از صفحه پشتیبانی درخواست بررسی ثبت کنید.',
      blocked: true,
      errorCode: 'ACCESS_RESTRICTED',
      isPermanent,
      strikeNumber,
      banKey: ban?.banKey || '',
      banUntil: untilIso,
      supportPath: '/contact'
    });
  }
  return res.status(403).type('html').send(renderBlockedPage(ban));
}

async function listActiveBans() {
  const now = new Date();
  const nowMs = now.getTime();
  const { SecurityBan } = getModels();
  if (SecurityBan) {
    try {
      const docs = await SecurityBan.find({
        status: 'active',
        $or: [{ isPermanent: true }, { expiresAt: { $gt: now } }]
      })
        .populate('userId', 'fullName username mobile email')
        .sort('-createdAt')
        .limit(200)
        .lean();
      return docs.map((doc) => ({
        id: String(doc._id),
        banKey: doc.banKey,
        status: doc.status,
        source: doc.source || 'system',
        strikeNumber: Number(doc.strikeNumber || 1),
        isPermanent: Boolean(doc.isPermanent),
        expiresAt: doc.expiresAt,
        reason: doc.reason,
        reasonLabel: formatBanReasonFa(doc.reason),
        riskScore: Number(doc.riskScore || 0),
        ipHashPrefix: String(doc.ipHash || '').slice(0, 12),
        deviceHashPrefix: String(doc.deviceHash || '').slice(0, 12),
        user: doc.userSnapshot || (doc.userId ? {
          fullName: doc.userId.fullName,
          username: doc.userId.username,
          mobile: doc.userId.mobile
        } : null),
        forensics: doc.forensics || null,
        createdAt: doc.createdAt
      }));
    } catch {}
  }

  return memoryBansByKey.values()
    .filter((b) => isBanCurrentlyActive(b, nowMs))
    .map((b) => ({
      id: b.id,
      banKey: b.banKey,
      status: b.status,
      source: b.source,
      strikeNumber: b.strikeNumber,
      isPermanent: b.isPermanent,
      expiresAt: b.expiresAt,
      reason: b.reason,
      reasonLabel: formatBanReasonFa(b.reason),
      riskScore: b.riskScore,
      ipHashPrefix: b.ipHash.slice(0, 12),
      deviceHashPrefix: b.deviceHash.slice(0, 12),
      user: b.userSnapshot || null,
      forensics: b.forensics || null,
      createdAt: b.createdAt
    }));
}

async function clearBan({ id = '', all = false, resetStrikes = false, adminId = null } = {}) {
  const { SecurityBan, User } = getModels();
  const now = new Date();
  if (all) {
    memoryBansByKey.clear();
    memoryBanKeyByIp.clear();
    memoryBanKeyByDevice.clear();
    memoryBanKeyByUser.clear();
    watchlistRecords.clear();
    baselineCounters.clear();
    bannedSupportQuota.clear();
    if (resetStrikes) memoryStrikeCounts.clear();
    if (SecurityBan) {
      const updateSet = {
        status: resetStrikes ? 'reset' : 'lifted',
        liftedAt: now,
        liftedReason: 'پاک‌سازی گروهی توسط مدیر'
      };
      if (resetStrikes) {
        updateSet.strikeReset = true;
        updateSet.isPermanent = false;
        updateSet.expiresAt = null;
      }
      await SecurityBan.updateMany(resetStrikes ? {} : { status: 'active' }, { $set: updateSet }).catch(() => {});
    }
    if (User) {
      const userSet = {
        hardwareBanActive: false,
        hardwareBanPermanent: false,
        hardwareBanUntil: null
      };
      if (resetStrikes) userSet.banCount = 0;
      await User.updateMany(
        { $or: [{ hardwareBanActive: true }, { status: 'hardware_banned' }, ...(resetStrikes ? [{ banCount: { $gt: 0 } }] : [])] },
        { $set: userSet }
      ).catch(() => {});
      await User.updateMany({ status: 'hardware_banned' }, { $set: { status: 'active' } }).catch(() => {});
    }
    return { cleared: 'all', resetStrikes: Boolean(resetStrikes) };
  }

  if (id) {
    const ban = memoryBansByKey.get(id) || memoryBansByKey.values().find((b) => String(b.id) === String(id));
    if (ban) {
      await unbanDeviceByKey({ banKey: ban.banKey, adminId, resetStrikes });
      return { cleared: id, resetStrikes: Boolean(resetStrikes) };
    }
    if (SecurityBan && mongoose.isValidObjectId(id)) {
      const doc = await SecurityBan.findById(id).select('banKey').lean().catch(() => null);
      if (doc?.banKey) {
        await unbanDeviceByKey({ banKey: doc.banKey, adminId, resetStrikes });
        return { cleared: id, resetStrikes: Boolean(resetStrikes) };
      }
    }
  }
  return { cleared: null };
}

/**
 * Global Security Ban & Scoped Risk Middleware (E-Commerce First: ultra-lightweight O(1) fast-path).
 */
function securityBanMiddleware() {
  return async (req, res, next) => {
    try {
      const reqPath = String(req.path || '');

      if (
        reqPath === '/health'
        || reqPath === '/ready'
        || reqPath === '/robots.txt'
        || reqPath === '/sitemap.xml'
        || reqPath === '/favicon.ico'
        || reqPath === '/favicon.svg'
        || reqPath === '/img-placeholder.svg'
        || reqPath === '/manifest.webmanifest'
        || reqPath === '/sw.js'
        || reqPath.startsWith('/assets/')
        || reqPath.startsWith('/badges/')
        || reqPath.startsWith('/fonts/')
        || reqPath.startsWith('/css/')
        || reqPath.startsWith('/js/')
      ) {
        return next();
      }

      // Tier 0 Privileged Staff (Admin & Product Manager) instant bypass
      const trust = classifyTrustTier(req);
      if (trust.kind === 'admin' || trust.kind === 'product_manager') {
        return next();
      }

      // 1. Check active device/user ban via Single Source of Truth
      const activeBan = await isBanned({ req });
      if (activeBan) {
        if (isAllowedWhileBanned(req)) {
          req.activeSecurityBan = activeBan;
          req.activeDeviceBan = activeBan;
          return next();
        }
        return sendBanResponse(req, res, activeBan);
      }

      // 2. Remaining Tier 0 (established/old accounts & long-standing verified accounts):
      //    ZERO behavioral memory allocation, ZERO tracking!
      if (trust.tier === 0) {
        return next();
      }

      // 3. Tier 1 & Tier 2 — lightweight O(1) anomaly checks (zero DB writes!)
      if (isExploitProbePath(req.originalUrl || reqPath)) {
        const evalRes = await evaluateRiskSignal(req, {
          rule: 'exploit_path_probe',
          samplePayload: String(req.originalUrl || reqPath).slice(0, 140)
        });
        if (evalRes.banned && evalRes.ban) {
          return sendBanResponse(req, res, evalRes.ban);
        }
        return res.status(404).type('text/plain').send('Not Found');
      }

      // Extreme automated scraping/flood protection ONLY for Tier 1 / Tier 2
      if (reqPath.startsWith('/api/')) {
        const { deviceHash } = identifiersForRequest(req);
        const hits1m = incrementBoundedCounter('api_flood_1m', deviceHash, WINDOW_1M_MS);
        if (hits1m > RATE_FLOOD_THRESHOLD) {
          const evalRes = await evaluateRiskSignal(req, {
            rule: 'extreme_api_flood',
            samplePayload: `requests_1m:${hits1m}`,
            forceSystemBan: true
          });
          if (evalRes.banned && evalRes.ban) {
            return sendBanResponse(req, res, evalRes.ban);
          }
        }
      }

      return next();
    } catch (error) {
      logger.warn('security ban middleware skipped due to error', { error: error.message });
      return next();
    }
  };
}

const DeviceBanService = {
  BAN_DURATION_MS,
  PERMANENT_STRIKE_THRESHOLD,
  SCOPE_WATCH_THRESHOLD,
  SCOPE_SCRUTINY_THRESHOLD,
  BAN_CONFIDENCE_THRESHOLD,
  ESTABLISHED_ACCOUNT_AGE_DAYS,
  VERIFIED_ESTABLISHED_AGE_DAYS,
  BoundedTtlMap,
  classifyTrustTier,
  computeDecayedScore,
  scoreToScopeLevel,
  evaluateRiskSignal,
  calculateStrikePlan,
  isBanned,
  findActiveBan,
  issueBan: createConfirmedBan,
  createConfirmedBan,
  hardwareBanUser: adminHardwareBanUser,
  adminHardwareBanUser,
  unbanUser: adminHardwareUnbanUser,
  adminHardwareUnbanUser,
  resetUserDeviceBans,
  getDeviceBanByKey,
  unbanDeviceByKey,
  resolveBanSummaryForUsers,
  resolveBanStatusForTickets,
  invalidateAllCachesFor,
  recordFailedLogin,
  recordRateLimitHit,
  recordAdminProbe,
  recordThreatPayload,
  recordFingerprintTamper,
  recordStorageTamper,
  checkBannedSupportQuota,
  recordBannedSupportTicketCreated,
  isAllowedWhileBanned,
  formatBanReasonFa,
  sendBanResponse,
  listActiveBans,
  clearBan,
  securityBanMiddleware
};

module.exports = DeviceBanService;
