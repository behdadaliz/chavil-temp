const { URL } = require('url');
const { ipKeyGenerator } = require('express-rate-limit');

/**
 * The passwords a stranger tries first.
 *
 * This list used to hold only entries of ten characters and up, because the
 * minimum length was twelve and nothing shorter could ever be submitted. The
 * minimum is eight now -- easier to live with, and the reason most people were
 * writing their password down -- which puts the whole classic top-of-the-list
 * back in range. Those are what this covers: it is the one thing standing
 * between a shorter minimum and «password».
 *
 * A blocklist, deliberately, rather than a "must contain a digit and a capital"
 * rule. The rule produces Password1! and teaches nothing; this rejects only
 * passwords that are actually guessed, and says so plainly.
 */
const COMMON_PASSWORDS = new Set([
  // Eight to eleven characters: newly reachable, and the most guessed of all.
  '12345678', '123456789', '1234567890', 'password', 'password1', 'password12',
  'qwerty123', 'qwertyuiop', 'iloveyou', 'abc12345', 'a1b2c3d4', '11111111',
  '00000000', '87654321', 'letmein1', 'welcome1', 'admin123', 'adminadmin',
  'iranian1', 'tehran123', 'chavill1', 'chavill123', 'sunshine', 'princess',
  'football', 'baseball', 'superman', 'trustno1', 'starwars', 'whatever',
  'zaq12wsx', '1qaz2wsx', 'qazwsxedc', 'asdfghjkl', 'zxcvbnm1',
  // Twelve and up: what the list held before, kept.
  '123456789012', 'password123', 'password1234', 'qwerty123456',
  'admin123456', 'admin12345', 'letmein123456', 'iloveyou1234', 'chavill123456'
]);

const PRODUCT_MANAGER_READ = new Set([
  'products', 'categories', 'orders'
]);

const PRODUCT_MANAGER_WRITE = new Set([
  'products'
]);

const READ_ONLY_ADMIN_RESOURCES = new Set([
  'payments', 'paymentLogs', 'priceLogs', 'stockNotifications', 'contactMessages',
  'newsletter', 'searches', 'wallets', 'loginFailures', 'logs'
]);

const CREATE_BLOCKED_ADMIN_RESOURCES = new Set([
  'users', 'orders', 'payments', 'paymentLogs', 'priceLogs', 'stockNotifications',
  'contactMessages', 'newsletter', 'searches', 'reviews', 'returns',
  'wallets', 'tickets', 'loginFailures', 'logs'
]);

function canManageResource(role, resource, action) {
  if (role === 'admin') {
    if (action !== 'read' && READ_ONLY_ADMIN_RESOURCES.has(resource)) return false;
    if (action === 'create' && CREATE_BLOCKED_ADMIN_RESOURCES.has(resource)) return false;
    return true;
  }
  if (role !== 'product_manager') return false;
  if (action === 'read') return PRODUCT_MANAGER_READ.has(resource);
  return PRODUCT_MANAGER_WRITE.has(resource);
}

function rateLimitKey(req) {
  if (req.session?.user?.id) return `user:${req.session.user.id}`;
  const address = req.ip || req.socket?.remoteAddress;
  return `ip:${address ? ipKeyGenerator(address, 56) : 'unknown'}`;
}

function validIdempotencyKey(value) {
  const key = String(value || '').trim();
  return /^[a-zA-Z0-9._:-]{8,128}$/.test(key) ? key : '';
}

function passwordPolicyError(value, identities = []) {
  const password = String(value || '');
  // Two messages, because one telling someone their 200-character passphrase is
  // "too short" is the kind of thing that makes people give up on a form.
  if (password.length < 8) return 'رمز عبور باید حداقل ۸ کاراکتر باشد';
  if (password.length > 128) return 'رمز عبور نباید بیشتر از ۱۲۸ کاراکتر باشد';
  const normalized = password.toLowerCase();
  if (COMMON_PASSWORDS.has(normalized)) return 'این رمز عبور بسیار رایج است؛ یک عبارت عبور منحصربه‌فرد انتخاب کنید';
  if (identities.some((identity) => String(identity || '').length >= 3 && normalized.includes(String(identity).toLowerCase()))) {
    return 'رمز عبور نباید شامل نام کاربری، ایمیل یا شماره موبایل باشد';
  }
  return '';
}

function parseOriginAllowlist(value = '') {
  return [...new Set(String(value).split(',').map((item) => item.trim()).filter(Boolean).map((item) => {
    const url = new URL(item);
    if (!['http:', 'https:'].includes(url.protocol) || url.origin !== item.replace(/\/$/, '')) {
      throw new Error(`Invalid CORS origin: ${item}`);
    }
    return url.origin;
  }))];
}

function isAllowedOrigin(origin, allowedOrigins, allowMissing = false) {
  if (!origin) return allowMissing;
  try {
    return allowedOrigins.includes(new URL(origin).origin);
  } catch {
    return false;
  }
}

function firstForwardedValue(value) {
  return String(Array.isArray(value) ? value[0] : value || '').split(',')[0].trim();
}

function isSameOriginRequest(req, trustProxy = false) {
  const origin = firstForwardedValue(req?.headers?.origin);
  if (!origin) return false;
  const host = trustProxy
    ? firstForwardedValue(req?.headers?.['x-forwarded-host']) || firstForwardedValue(req?.headers?.host)
    : firstForwardedValue(req?.headers?.host);
  const forwardedProtocol = trustProxy ? firstForwardedValue(req?.headers?.['x-forwarded-proto']) : '';
  const protocol = forwardedProtocol || (req?.socket?.encrypted ? 'https' : 'http');
  if (!host || !['http', 'https'].includes(protocol)) return false;
  try {
    const requestUrl = new URL(`${protocol}://${host}`);
    return new URL(origin).origin === requestUrl.origin;
  } catch {
    return false;
  }
}

function escapeRegExp(value = '') {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function safeHttpUrl(value, { allowRelative = true } = {}) {
  const text = String(value || '').trim();
  if (!text) return '';
  if (allowRelative && text.startsWith('/') && !text.startsWith('//')) return text;
  try {
    const url = new URL(text);
    return ['http:', 'https:'].includes(url.protocol) ? url.toString() : '';
  } catch {
    return '';
  }
}

function safeDisplayFilename(value = '') {
  return String(value)
    .replace(/[\u0000-\u001f\u007f<>"'&]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180) || 'attachment';
}

module.exports = {
  canManageResource,
  rateLimitKey,
  validIdempotencyKey,
  passwordPolicyError,
  parseOriginAllowlist,
  isAllowedOrigin,
  isSameOriginRequest,
  escapeRegExp,
  safeHttpUrl,
  safeDisplayFilename
};
