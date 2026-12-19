const crypto = require('crypto');
const { csrfSync } = require('csrf-sync');
const env = require('../config/env');

const csrf = csrfSync({
  getTokenFromRequest: (req) => req.get('x-chavil-csrf') || req.get('x-csrf-token') || req.get('csrf-token'),
  skipCsrfProtection: (req) => req.path === '/api/analytics/click'
});

function timingSafeMatch(a, b) {
  const left = Buffer.from(String(a || ''), 'utf8');
  const right = Buffer.from(String(b || ''), 'utf8');
  if (!left.length || left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

/**
 * Combines synchronizer-token verification (session-bound) with double-submit
 * cookie verification (__Host-chavil_csrf) on state-changing HTTP methods.
 */
function csrfSynchronisedProtection(req, res, next) {
  const method = String(req.method || 'GET').toUpperCase();
  const isStateChanging = !['GET', 'HEAD', 'OPTIONS'].includes(method);
  if (isStateChanging && req.path !== '/api/analytics/click') {
    const cookieToken = req.cookies?.[env.csrfCookieName];
    const headerToken = req.get('x-chavil-csrf') || req.get('x-csrf-token') || req.get('csrf-token') || '';
    if (cookieToken && !timingSafeMatch(cookieToken, headerToken)) {
      const err = new Error('invalid csrf double-submit token');
      err.code = 'EBADCSRFTOKEN';
      return next(err);
    }
  }
  return csrf.csrfSynchronisedProtection(req, res, next);
}

module.exports = {
  ...csrf,
  csrfSynchronisedProtection
};
