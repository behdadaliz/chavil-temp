const AppError = require('../utils/AppError');
const { User } = require('../models');
const env = require('../config/env');

function currentUser(req) {
  return req.session && req.session.user ? req.session.user : null;
}

async function requireAuth(req, res, next) {
  const sessionUser = currentUser(req);
  if (!sessionUser) return next(new AppError('برای ادامه وارد حساب کاربری شوید', 401));
  const user = await User.findOne({ _id: sessionUser.id, deletedAt: { $exists: false } }).select('role fullName status activeSessions twoFactor.enabled twoFactor.method twoFactor.exempt');
  if (!user) {
    req.session.destroy(() => {});
    return next(new AppError('حساب کاربری پیدا نشد. دوباره وارد شوید.', 401));
  }
  if (user.status !== 'active') {
    req.session.destroy(() => {});
    const message = user.status === 'blocked'
      ? 'حساب شما مسدود شده است و اجازه دسترسی ندارید.'
      : 'حساب کاربری شما غیرفعال است. برای فعال‌سازی با پشتیبانی تماس بگیرید.';
    return next(new AppError(message, 403));
  }
  const activeSession = (user.activeSessions || []).some((entry) => entry.sessionId === req.sessionID);
  if (!activeSession) {
    req.session.destroy(() => {});
    return next(new AppError('نشست شما منقضی یا لغو شده است؛ دوباره وارد شوید.', 401));
  }
  const mfaExempt = Boolean(user.twoFactor?.exempt);
  const mfaEnabled = Boolean(['admin', 'product_manager'].includes(user.role) && !mfaExempt && user.twoFactor?.enabled && user.twoFactor.method === 'totp');
  if (mfaEnabled && !req.session.mfaVerifiedAt) {
    req.session.destroy(() => {});
    return next(new AppError('برای ادامه، دوباره وارد شوید و احراز هویت دومرحله‌ای را انجام دهید.', 401));
  }
  req.session.user = { ...sessionUser, role: user.role, fullName: user.fullName, mfaEnabled, mfaExempt };
  await User.updateOne(
    { _id: user._id, 'activeSessions.sessionId': req.sessionID },
    { $set: { 'activeSessions.$.lastSeenAt': new Date(), 'activeSessions.$.ip': req.ip, 'activeSessions.$.userAgent': req.get('user-agent') } }
  ).catch(() => {});
  // "Last seen" for the account as a whole, which is what the admin users list
  // shows. The per-session stamp above cannot answer that question: it lives
  // inside whichever activeSessions entry matches this request, so reading it
  // means scanning every session of every listed user and taking the newest,
  // and it disappears entirely when a session is revoked or the account is
  // blocked. One indexed field on the user is what the list can sort and filter
  // on. The filter makes this a no-op unless the stored value is already stale,
  // so the write happens at most once per user per throttle window however many
  // requests arrive in it.
  await User.updateOne(
    {
      _id: user._id,
      $or: [{ lastSeenAt: { $exists: false } }, { lastSeenAt: { $lt: new Date(Date.now() - LAST_SEEN_THROTTLE_MS) } }]
    },
    { $currentDate: { lastSeenAt: true } }
  ).catch(() => {});
  next();
}

/**
 * How long a `lastSeenAt` stamp is considered fresh.
 *
 * Every authenticated request would otherwise write to the user document, which
 * on a browsing session is dozens of writes a minute per person for a column
 * only the admin list reads. The update below is conditional on the stored
 * value already being older than this, so a burst of requests produces one
 * write and the rest match nothing.
 */
const LAST_SEEN_THROTTLE_MS = 5 * 60 * 1000;

/**
 * Refuse a request, with the code that says *why* it was refused.
 *
 * 401 means "we do not know who you are" -- no session, or one that has gone.
 * The client's answer is to sign in. 403 means "we know exactly who you are and
 * you still may not do this" -- signing in again changes nothing.
 *
 * These used to be the same 403 for both cases, so a logged-out request to an
 * admin endpoint claimed the caller's *role* was the problem. Anything driving
 * this API -- the panel's own fetch layer, a script, a monitoring probe -- had
 * no way to tell "your session expired, log in again" from "this account will
 * never be allowed here".
 */
function requireRole(...roles) {
  return (req, res, next) => {
    const user = currentUser(req);
    if (!user) return next(new AppError('برای ادامه وارد حساب کاربری شوید', 401));
    if (!roles.includes(user.role)) return next(new AppError('دسترسی شما مجاز نیست', 403));
    const mfaEnrollmentRoute = /^\/api\/auth\/mfa\/(?:status|setup|confirm)\/?$/.test(String(req.originalUrl || '').split('?')[0]);
    if (user.role === 'admin' && env.enforceAdminMfa && !mfaEnrollmentRoute && !user.mfaExempt && (!user.mfaEnabled || !req.session.mfaVerifiedAt)) {
      return next(new AppError('برای دسترسی مدیریتی، ابتدا احراز هویت دومرحله‌ای را از بخش امنیت حساب فعال کنید', 403));
    }
    next();
  };
}

module.exports = { currentUser, requireAuth, requireRole, LAST_SEEN_THROTTLE_MS };
