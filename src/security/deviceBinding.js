const crypto = require('crypto');
const env = require('../config/env');

const ADMIN_TOKEN_TTL_MS = 30 * 60 * 1000;
const ADMIN_TOKEN_ROTATE_AFTER_MS = 10 * 60 * 1000;
const DEVICE_KEY_TTL_MS = 365 * 24 * 60 * 60 * 1000;

function hmacKey(purpose) {
  return crypto
    .createHmac('sha256', String(env.deviceBindingSecret || env.sessionSecret || 'chavil-dev-fallback-key'))
    .update(`chavil:v1:${purpose}`)
    .digest();
}

function hmacHex(purpose, payload) {
  return crypto.createHmac('sha256', hmacKey(purpose)).update(String(payload)).digest('hex');
}

function safeEqualHex(a, b) {
  const left = Buffer.from(String(a || ''), 'utf8');
  const right = Buffer.from(String(b || ''), 'utf8');
  if (!left.length || left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function normalizeUserAgentFamily(rawUa = '') {
  const ua = String(rawUa || '').toLowerCase();
  let browser = 'other';
  if (/edg\/|edga\/|edgios\//.test(ua)) browser = 'edge';
  else if (/opr\/|opera/.test(ua)) browser = 'opera';
  else if (/firefox\/|fxios\//.test(ua)) browser = 'firefox';
  else if (/samsungbrowser\//.test(ua)) browser = 'samsung';
  else if (/chrome\/|crios\//.test(ua)) browser = 'chrome';
  else if (/safari\//.test(ua)) browser = 'safari';
  else if (/curl\/|wget\/|python|go-http|node|undici|axios/.test(ua)) browser = 'cli';

  let os = 'other';
  if (/iphone|ipad|ipod/.test(ua)) os = 'ios';
  else if (/android/.test(ua)) os = 'android';
  else if (/windows/.test(ua)) os = 'windows';
  else if (/mac os x|macintosh/.test(ua)) os = 'macos';
  else if (/linux|x11|ubuntu|debian/.test(ua)) os = 'linux';

  return `${browser}|${os}`;
}

function normalizeClientHints(req) {
  const chUa = String(req.get?.('sec-ch-ua') || req.headers?.['sec-ch-ua'] || '')
    .toLowerCase()
    .replace(/;v="[^"]*"/g, '')
    .replace(/\s+/g, '')
    .slice(0, 120);
  const chMobile = String(req.get?.('sec-ch-ua-mobile') || req.headers?.['sec-ch-ua-mobile'] || '').trim().slice(0, 8);
  const chPlatform = String(req.get?.('sec-ch-ua-platform') || req.headers?.['sec-ch-ua-platform'] || '')
    .toLowerCase()
    .replace(/"/g, '')
    .trim()
    .slice(0, 32);
  const lang = String(req.get?.('accept-language') || req.headers?.['accept-language'] || '')
    .toLowerCase()
    .split(',')[0]
    .split(';')[0]
    .trim()
    .slice(0, 16);
  return `${chUa}|${chMobile}|${chPlatform}|${lang}`;
}

function createSignedDeviceKey() {
  const nonce = crypto.randomBytes(16).toString('base64url');
  const sig = hmacHex('device-key', nonce).slice(0, 32);
  return `${nonce}.${sig}`;
}

function verifySignedDeviceKey(candidate) {
  const raw = String(candidate || '').trim();
  if (!raw || raw.length > 96 || !raw.includes('.')) return '';
  const parts = raw.split('.');
  if (parts.length !== 2) return '';
  const [nonce, sig] = parts;
  if (!/^[A-Za-z0-9_-]{16,40}$/.test(nonce) || !/^[0-9a-f]{32}$/.test(sig)) return '';
  const expected = hmacHex('device-key', nonce).slice(0, 32);
  return safeEqualHex(sig, expected) ? raw : '';
}

function getRequestDeviceKey(req) {
  const headerKey = verifySignedDeviceKey(req.get?.('x-chavil-device') || req.headers?.['x-chavil-device']);
  if (headerKey) return headerKey;
  const cookieKey = verifySignedDeviceKey(req.cookies?.[env.deviceCookieName]);
  if (cookieKey) return cookieKey;
  return '';
}

function ensureDeviceKey(req, res) {
  let key = getRequestDeviceKey(req);
  if (!key) {
    key = createSignedDeviceKey();
  }
  if (res && typeof res.cookie === 'function' && req.cookies?.[env.deviceCookieName] !== key) {
    res.cookie(env.deviceCookieName, key, {
      httpOnly: true,
      secure: env.isProduction,
      sameSite: 'lax',
      path: '/',
      maxAge: DEVICE_KEY_TTL_MS
    });
  }
  return key;
}

/**
 * Cryptographic Device Fingerprint bound to authenticated sessions.
 * Deliberately excludes volatile client IP addresses so mobile/4G handoffs
 * do not kick out legitimate customers, while combining stable browser/OS
 * characteristics with the signed per-device key to block cookie theft/paste.
 */
function computeDeviceHash(req, explicitDeviceKey = '') {
  const uaFamily = normalizeUserAgentFamily(req.get?.('user-agent') || req.headers?.['user-agent'] || '');
  const hints = normalizeClientHints(req);
  const deviceKey = verifySignedDeviceKey(explicitDeviceKey) || getRequestDeviceKey(req) || 'unbound';
  return hmacHex('device-fp', `${uaFamily}::${hints}::${deviceKey}`);
}

function hashClientIp(ip = '') {
  const normalized = String(ip || '').replace(/^::ffff:/, '').trim() || 'unknown';
  return hmacHex('client-ip', normalized);
}

function issueCsrfCookie(res, token) {
  if (!res || typeof res.cookie !== 'function' || !token) return;
  res.cookie(env.csrfCookieName, String(token), {
    httpOnly: false,
    secure: env.isProduction,
    sameSite: 'strict',
    path: '/'
  });
}

function clearCsrfCookie(res) {
  if (!res || typeof res.clearCookie !== 'function') return;
  res.clearCookie(env.csrfCookieName, {
    httpOnly: false,
    secure: env.isProduction,
    sameSite: 'strict',
    path: '/'
  });
}

function signAdminToken({ sessionId, userId, deviceHash, issuedAt = Date.now(), expiresAt = Date.now() + ADMIN_TOKEN_TTL_MS }) {
  const payload = Buffer.from(JSON.stringify({
    sid: String(sessionId || ''),
    uid: String(userId || ''),
    dh: String(deviceHash || ''),
    iat: Number(issuedAt),
    exp: Number(expiresAt),
    jti: crypto.randomBytes(8).toString('hex')
  })).toString('base64url');
  const sig = hmacHex('admin-token', payload);
  return `${payload}.${sig}`;
}

function issueAdminToken(res, { sessionId, userId, deviceHash }) {
  if (!res || typeof res.cookie !== 'function') return '';
  const token = signAdminToken({ sessionId, userId, deviceHash });
  res.cookie(env.adminCookieName, token, {
    httpOnly: true,
    secure: env.isProduction,
    sameSite: 'strict',
    path: '/',
    maxAge: ADMIN_TOKEN_TTL_MS
  });
  return token;
}

function clearAdminToken(res) {
  if (!res || typeof res.clearCookie !== 'function') return;
  res.clearCookie(env.adminCookieName, {
    httpOnly: true,
    secure: env.isProduction,
    sameSite: 'strict',
    path: '/'
  });
}

function verifyAdminToken(req, { sessionId, userId, deviceHash }) {
  const raw = String(req.cookies?.[env.adminCookieName] || '').trim();
  if (!raw || !raw.includes('.')) return { valid: false, reason: 'missing_token' };
  const parts = raw.split('.');
  if (parts.length !== 2) return { valid: false, reason: 'malformed_token' };
  const [payloadB64, sig] = parts;
  const expectedSig = hmacHex('admin-token', payloadB64);
  if (!safeEqualHex(sig, expectedSig)) return { valid: false, reason: 'invalid_signature' };

  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    return { valid: false, reason: 'invalid_payload' };
  }
  const now = Date.now();
  if (!parsed || typeof parsed !== 'object') return { valid: false, reason: 'invalid_payload' };
  if (!Number.isFinite(parsed.exp) || parsed.exp <= now) return { valid: false, reason: 'expired' };
  if (String(parsed.sid) !== String(sessionId)) return { valid: false, reason: 'session_mismatch' };
  if (String(parsed.uid) !== String(userId)) return { valid: false, reason: 'user_mismatch' };
  if (deviceHash && !safeEqualHex(parsed.dh, deviceHash)) return { valid: false, reason: 'device_mismatch' };

  const shouldRotate = Number.isFinite(parsed.iat) && (now - parsed.iat) >= ADMIN_TOKEN_ROTATE_AFTER_MS;
  return { valid: true, shouldRotate, payload: parsed };
}

/**
 * Strict defense-in-depth email validator invoked BEFORE passing any address
 * to nodemailer or persisting user contact addresses. Prevents SMTP header
 * injection, ReDoS nested comments, multi-recipient smuggling, and quotes.
 */
function sanitizeStrictEmail(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 254) return '';
  // Reject CR/LF, control chars, comments (), angle brackets, quotes, commas, semicolons, backslashes, whitespace
  if (/[\x00-\x20\x7f<>(),;:"\\]/.test(trimmed)) return '';
  const atIndex = trimmed.indexOf('@');
  if (atIndex <= 0 || atIndex !== trimmed.lastIndexOf('@')) return '';
  const local = trimmed.slice(0, atIndex);
  const domain = trimmed.slice(atIndex + 1).toLowerCase();
  if (local.length > 64 || domain.length < 3 || domain.length > 253) return '';
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return '';
  if (domain.startsWith('.') || domain.endsWith('.') || domain.includes('..')) return '';
  if (!/^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local)) return '';
  const labels = domain.split('.');
  if (labels.length < 2) return '';
  for (const label of labels) {
    if (!label || label.length > 63 || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) return '';
  }
  const tld = labels[labels.length - 1];
  if (tld.length < 2 || !/^[a-z]{2,24}$/.test(tld)) return '';
  return `${local.toLowerCase()}@${domain}`;
}

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MONGO_OPERATOR_KEYS = new Set([
  '$where', '$ne', '$gt', '$gte', '$lt', '$lte', '$in', '$nin', '$or', '$and', '$nor',
  '$not', '$exists', '$regex', '$expr', '$function', '$accumulator', '$elemMatch', '$set', '$unset', '$push', '$pull'
]);

const XSS_PAYLOAD_PATTERN = /<\s*script\b|javascript\s*:|on(?:error|load|click|mouseover|focus)\s*=\s*["'`]?[a-z0-9_(]/i;
const TRAVERSAL_PATTERN = /(?:^|[\\/])\.\.(?:[\\/]|%2f|%5c)|%2e%2e(?:%2f|%5c|\/|\\)/i;

/**
 * Deeply inspects & sanitizes req.body / req.query / req.params BEFORE any
 * route handler sees them. Detects explicit injection payloads (MongoDB
 * operators, prototype pollution, script injection, path traversal) while
 * leaving normal Persian/English text completely intact.
 */
function inspectAndSanitizeInput(value, { allowHtmlRichText = false, depth = 0 } = {}) {
  const findings = [];

  function walk(node, currentDepth, keyPath) {
    if (currentDepth > 12 || node === null || node === undefined) return node;
    if (typeof node === 'string') {
      if (!allowHtmlRichText && XSS_PAYLOAD_PATTERN.test(node)) {
        findings.push({ type: 'xss_payload', path: keyPath });
      }
      if (TRAVERSAL_PATTERN.test(node) && !/^https?:\/\//i.test(node)) {
        findings.push({ type: 'path_traversal', path: keyPath });
      }
      return node;
    }
    if (Array.isArray(node)) {
      return node.map((item, idx) => walk(item, currentDepth + 1, `${keyPath}[${idx}]`));
    }
    if (typeof node === 'object') {
      const clean = {};
      for (const [rawKey, rawVal] of Object.entries(node)) {
        const key = String(rawKey);
        if (DANGEROUS_KEYS.has(key)) {
          findings.push({ type: 'prototype_pollution', key, path: keyPath });
          continue;
        }
        if (key.startsWith('$') || MONGO_OPERATOR_KEYS.has(key.toLowerCase())) {
          findings.push({ type: 'nosql_operator', key, path: keyPath });
          continue;
        }
        if (key.includes('.')) {
          findings.push({ type: 'nosql_dot_key', key, path: keyPath });
          const safeKey = key.replace(/\./g, '_').replace(/^\$+/, '_');
          if (!DANGEROUS_KEYS.has(safeKey)) {
            clean[safeKey] = walk(rawVal, currentDepth + 1, `${keyPath}.${safeKey}`);
          }
          continue;
        }
        clean[key] = walk(rawVal, currentDepth + 1, keyPath ? `${keyPath}.${key}` : key);
      }
      return clean;
    }
    return node;
  }

  const sanitized = walk(value, depth, '');
  return {
    sanitized,
    findings,
    hasSevereThreat: findings.some((f) => ['nosql_operator', 'prototype_pollution', 'xss_payload', 'path_traversal'].includes(f.type))
  };
}

module.exports = {
  ADMIN_TOKEN_TTL_MS,
  ADMIN_TOKEN_ROTATE_AFTER_MS,
  normalizeUserAgentFamily,
  normalizeClientHints,
  createSignedDeviceKey,
  verifySignedDeviceKey,
  getRequestDeviceKey,
  ensureDeviceKey,
  computeDeviceHash,
  hashClientIp,
  issueCsrfCookie,
  clearCsrfCookie,
  signAdminToken,
  issueAdminToken,
  clearAdminToken,
  verifyAdminToken,
  sanitizeStrictEmail,
  inspectAndSanitizeInput
};
