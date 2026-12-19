const AppError = require('../utils/AppError');
const { User } = require('../models');
const env = require('../config/env');
const logger = require('../utils/logger');
const {
  computeDeviceHash,
  verifyAdminToken,
  issueAdminToken,
  clearAdminToken,
  clearCsrfCookie
} = require('../security/deviceBinding');
const { recordAdminProbe, recordFingerprintTamper } = require('../security/deviceBanService');

function currentUser(req) {
  return req.session && req.session.user ? req.session.user : null;
}

function clearAuthCookies(res) {
  res.clearCookie(env.sessionCookieName, {
    httpOnly: true,
    secure: env.isProduction,
    sameSite: env.sessionCookieSameSite,
    path: '/'
  });
  clearAdminToken(res);
  clearCsrfCookie(res);
}

async function revokeAndRejectSession(req, res, next, userId, reason, message, errorCode = 'SESSION_INVALID') {
  const sid = req.sessionID;
  if (userId && sid) {
    await User.updateOne({ _id: userId }, { $pull: { activeSessions: { sessionId: sid } } }).catch(() => {});
  }
  logger.warn('session_security_revoked', {
    reason,
    userId: userId ? String(userId) : undefined,
    path: req.path,
    method: req.method,
    ip: req.ip
  });
  req.session.destroy(() => {
    clearAuthCookies(res);
    next(new AppError(message, 401, { errorCode }));
  });
}

async function requireAuth(req, res, next) {
  const sessionUser = currentUser(req);
  if (!sessionUser) return next(new AppError('برای ادامه وارد حساب کاربری شوید', 401));
  const user = await User.findOne({ _id: sessionUser.id, deletedAt: { $exists: false } })
    .select('role fullName status activeSessions banCount hardwareBanActive hardwareBanPermanent hardwareBanUntil mobileVerifiedAt emailVerifiedAt createdAt twoFactor.enabled twoFactor.method twoFactor.exempt');
  if (!user) {
    req.session.destroy(() => {
      clearAuthCookies(res);
      next(new AppError('حساب کاربری پیدا نشد. دوباره وارد شوید.', 401));
    });
    return;
  }
  const activeHardwareBan = Boolean(
    user.role !== 'admin'
    && (
      user.status === 'hardware_banned'
      || (user.hardwareBanActive && (user.hardwareBanPermanent || (user.hardwareBanUntil && new Date(user.hardwareBanUntil).getTime() > Date.now())))
    )
  );
  if (activeHardwareBan) {
    req.session.destroy(() => {
      clearAuthCookies(res);
      next(new AppError(
        user.hardwareBanPermanent
          ? 'دستگاه و حساب شما به‌صورت دائمی مسدود شده است. برای پیگیری به پشتیبانی پیام دهید.'
          : 'دستگاه شما به‌صورت موقت (۲۴ ساعته) مسدود شده است. برای پیگیری به پشتیبانی پیام دهید.',
        403,
        { errorCode: 'ACCESS_RESTRICTED' }
      ));
    });
    return;
  }
  if (user.status !== 'active') {
    req.session.destroy(() => {
      clearAuthCookies(res);
      const message = user.status === 'blocked'
        ? 'حساب شما مسدود شده است و اجازه دسترسی ندارید.'
        : 'حساب کاربری شما غیرفعال است. برای فعال‌سازی با پشتیبانی تماس بگیرید.';
      next(new AppError(message, 403));
    });
    return;
  }

  const activeSession = (user.activeSessions || []).find((entry) => entry.sessionId === req.sessionID);
  if (!activeSession) {
    req.session.destroy(() => {
      clearAuthCookies(res);
      next(new AppError('نشست شما منقضی یا لغو شده است؛ دوباره وارد شوید.', 401));
    });
    return;
  }

  // Cryptographic Device-Fingerprint Verification (blocks stolen cookie replay on another browser/device)
  const requestDeviceHash = computeDeviceHash(req);
  const expectedDeviceHash = activeSession.deviceHash || req.session.deviceHash || '';
  if (expectedDeviceHash && expectedDeviceHash !== requestDeviceHash) {
    await recordFingerprintTamper(req, 'session_device_mismatch').catch(() => {});
    return revokeAndRejectSession(
      req,
      res,
      next,
      user._id,
      'device_fingerprint_mismatch',
      'نشست شما به دلیل تغییر غیرمجاز دستگاه لغو شد؛ لطفاً دوباره وارد شوید.',
      'SESSION_DEVICE_MISMATCH'
    );
  }

  // Soft IP anomaly logging (does NOT kick out legitimate mobile/VPN switches)
  if (activeSession.ip && req.ip && activeSession.ip !== req.ip) {
    logger.info('session_ip_drift', {
      userId: String(user._id),
      path: req.path,
      previousIp: activeSession.ip,
      currentIp: req.ip
    });
  }

  const mfaExempt = Boolean(user.twoFactor?.exempt);
  const mfaEnabled = Boolean(['admin', 'product_manager'].includes(user.role) && !mfaExempt && user.twoFactor?.enabled && user.twoFactor.method === 'totp');
  if (mfaEnabled && !req.session.mfaVerifiedAt) {
    return revokeAndRejectSession(
      req,
      res,
      next,
      user._id,
      'mfa_not_verified',
      'برای ادامه، دوباره وارد شوید و احراز هویت دومرحله‌ای را انجام دهید.',
      'MFA_REQUIRED'
    );
  }

  const accountAgeDays = user.createdAt ? (Date.now() - new Date(user.createdAt).getTime()) / 86400000 : 0;
  const verified = Boolean(user.mobileVerifiedAt || user.emailVerifiedAt);
  const successfulOrders = Number(sessionUser.successfulOrders || 0);
  const cleanHistory = Number(user.banCount || 0) === 0;
  const isTrustedAccount = cleanHistory && (
    ['admin', 'product_manager'].includes(user.role)
    || accountAgeDays >= 30
    || (verified && (accountAgeDays >= 14 || successfulOrders >= 1))
  );
  req.session.user = {
    ...sessionUser,
    role: user.role,
    fullName: user.fullName,
    createdAt: user.createdAt ? new Date(user.createdAt).toISOString() : (sessionUser.createdAt || null),
    accountAgeDays: Math.floor(accountAgeDays),
    verified,
    successfulOrders,
    mfaEnabled,
    mfaExempt,
    banCount: Number(user.banCount || 0),
    hardwareBanActive: false,
    trusted: isTrustedAccount
  };
  req.session.deviceHash = expectedDeviceHash || requestDeviceHash;

  const sessionSet = {
    'activeSessions.$.lastSeenAt': new Date(),
    'activeSessions.$.ip': req.ip,
    'activeSessions.$.userAgent': req.get('user-agent')
  };
  if (!activeSession.deviceHash) {
    sessionSet['activeSessions.$.deviceHash'] = requestDeviceHash;
  }
  await User.updateOne(
    { _id: user._id, 'activeSessions.sessionId': req.sessionID },
    { $set: sessionSet }
  ).catch(() => {});

  await User.updateOne(
    {
      _id: user._id,
      $or: [{ lastSeenAt: { $exists: false } }, { lastSeenAt: { $lt: new Date(Date.now() - LAST_SEEN_THROTTLE_MS) } }]
    },
    { $currentDate: { lastSeenAt: true } }
  ).catch(() => {});
  next();
}

const LAST_SEEN_THROTTLE_MS = 5 * 60 * 1000;

function requireRole(...roles) {
  return async (req, res, next) => {
    const user = currentUser(req);
    if (!user) {
      if (roles.some((r) => ['admin', 'product_manager'].includes(r))) {
        await recordAdminProbe(req).catch(() => {});
      }
      return next(new AppError('برای ادامه وارد حساب کاربری شوید', 401));
    }
    if (!roles.includes(user.role)) {
      if (roles.some((r) => ['admin', 'product_manager'].includes(r))) {
        await recordAdminProbe(req).catch(() => {});
      }
      return next(new AppError('دسترسی شما مجاز نیست', 403));
    }

    // Secondary Admin Fortress verification: verify rotating SameSite=Strict __Host-chavil_adm token
    const isAdminEndpoint = roles.some((r) => ['admin', 'product_manager'].includes(r));
    if (isAdminEndpoint) {
      const deviceHash = req.session.deviceHash || computeDeviceHash(req);
      const tokenCheck = verifyAdminToken(req, {
        sessionId: req.sessionID,
        userId: user.id,
        deviceHash
      });
      if (!tokenCheck.valid) {
        logger.warn('admin_token_rejected', {
          reason: tokenCheck.reason,
          userId: user.id,
          path: req.path
        });
        await recordAdminProbe(req).catch(() => {});
        return revokeAndRejectSession(
          req,
          res,
          next,
          user.id,
          `admin_token_${tokenCheck.reason}`,
          'نشست مدیریتی نامعتبر یا منقضی شده است؛ لطفاً مجدداً وارد شوید.',
          'ADMIN_TOKEN_INVALID'
        );
      }
      if (tokenCheck.shouldRotate) {
        issueAdminToken(res, { sessionId: req.sessionID, userId: user.id, deviceHash });
      }
    }

    const mfaEnrollmentRoute = /^\/api\/auth\/mfa\/(?:status|setup|confirm)\/?$/.test(String(req.originalUrl || '').split('?')[0]);
    if (user.role === 'admin' && env.enforceAdminMfa && !mfaEnrollmentRoute && !user.mfaExempt && (!user.mfaEnabled || !req.session.mfaVerifiedAt)) {
      return next(new AppError('برای دسترسی مدیریتی، ابتدا احراز هویت دومرحله‌ای را از بخش امنیت حساب فعال کنید', 403));
    }
    next();
  };
}

const requireAdmin = [requireAuth, requireRole('admin')];

module.exports = { currentUser, requireAuth, requireRole, requireAdmin, clearAuthCookies, LAST_SEEN_THROTTLE_MS };
