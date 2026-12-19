const path = require('path');
require('dotenv').config();
const { parseOriginAllowlist } = require('../security/policy');

const isProduction = process.env.NODE_ENV === 'production';
const appUrl = (process.env.APP_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/$/, '');
const host = String(process.env.HOST || '0.0.0.0').trim();
const uploadMaxSizeMb = Number(process.env.UPLOAD_MAX_SIZE_MB);
const safeUploadMaxSizeMb = Number.isFinite(uploadMaxSizeMb) && uploadMaxSizeMb > 0 ? uploadMaxSizeMb : 5;
const trustProxyHops = Number(process.env.TRUST_PROXY_HOPS || (isProduction ? 1 : 0));
const sessionCookieSameSite = String(process.env.SESSION_COOKIE_SAMESITE || 'lax').toLowerCase();
const requireSharedRateLimit = process.env.REQUIRE_SHARED_RATE_LIMIT === 'true';
const mfaEncryptionKeyText = String(process.env.MFA_ENCRYPTION_KEY || '').trim();
const adminPanelPath = String(process.env.ADMIN_PANEL_PATH || '/chavill-control-9x7k').trim();
const maxAdminWalletAdjustmentInput = Number(process.env.MAX_ADMIN_WALLET_ADJUSTMENT || 100000000);
const maxAdminWalletAdjustment = Number.isSafeInteger(maxAdminWalletAdjustmentInput) && maxAdminWalletAdjustmentInput > 0
  ? maxAdminWalletAdjustmentInput
  : 100000000;
// The bounds for a single transaction, in toman. Written out separately in the
// route, the validator, the gateway service and the form once, which is how
// they drifted apart; every one of them now reads these two.
const MIN_TRANSACTION_DEFAULT = 10000;
const MAX_TRANSACTION_DEFAULT = 60000000;
const minWalletDepositInput = Number(process.env.MIN_WALLET_DEPOSIT || MIN_TRANSACTION_DEFAULT);
const minWalletDeposit = Number.isSafeInteger(minWalletDepositInput) && minWalletDepositInput >= 1
  ? minWalletDepositInput
  : MIN_TRANSACTION_DEFAULT;
const maxWalletDepositInput = Number(process.env.MAX_WALLET_DEPOSIT || MAX_TRANSACTION_DEFAULT);
const maxWalletDeposit = Number.isSafeInteger(maxWalletDepositInput) && maxWalletDepositInput >= minWalletDeposit
  ? maxWalletDepositInput
  : MAX_TRANSACTION_DEFAULT;
const smsProvider = String(process.env.SMS_PROVIDER || (isProduction ? 'smsir' : 'mock')).trim().toLowerCase();
const checkoutReservationMinutesInput = Number(process.env.CHECKOUT_RESERVATION_MINUTES || 15);
const checkoutReservationMinutes = Number.isFinite(checkoutReservationMinutesInput)
  ? Math.max(5, Math.min(45, Math.round(checkoutReservationMinutesInput)))
  : 15;
let mfaEncryptionKey = null;

if (!Number.isInteger(trustProxyHops) || trustProxyHops < 0 || trustProxyHops > 10) {
  throw new Error('TRUST_PROXY_HOPS must be an integer between 0 and 10');
}
if (!['lax', 'strict', 'none'].includes(sessionCookieSameSite)) {
  throw new Error('SESSION_COOKIE_SAMESITE must be lax, strict, or none');
}
if (!['smsir', 'mock', 'disabled'].includes(smsProvider)) {
  throw new Error('SMS_PROVIDER must be smsir, mock, or disabled');
}
if (isProduction && String(process.env.SESSION_SECRET || '').length < 32) {
  throw new Error('SESSION_SECRET must contain at least 32 characters in production');
}
if (requireSharedRateLimit && !process.env.REDIS_URL) {
  throw new Error('REDIS_URL is required when REQUIRE_SHARED_RATE_LIMIT=true');
}
if (mfaEncryptionKeyText) {
  mfaEncryptionKey = Buffer.from(mfaEncryptionKeyText, 'base64');
  if (mfaEncryptionKey.length !== 32 || mfaEncryptionKey.toString('base64').replace(/=+$/, '') !== mfaEncryptionKeyText.replace(/=+$/, '')) {
    throw new Error('MFA_ENCRYPTION_KEY must be a canonical base64-encoded 32-byte key');
  }
}
if (!/^\/[a-zA-Z0-9][a-zA-Z0-9_-]{7,80}$/.test(adminPanelPath) || adminPanelPath.startsWith('/api')) {
  throw new Error('ADMIN_PANEL_PATH must be a private-looking absolute path with at least 8 characters');
}

// The QR code is printed on a physical label, so it has to carry the public
// production address even when the process itself is running as localhost.
// Configurable, but it defaults to the real shop rather than to appUrl.
const qrTrackingBaseUrl = (process.env.QR_TRACKING_BASE_URL || 'https://chavilperfume.com').replace(/\/$/, '');

// Web Push (VAPID). The public key is shipped to the browser -- that is what
// it is for. The private key signs the push requests and must never leave the
// server. With either missing, push is simply off; nothing else breaks.
const vapidPublicKey = String(process.env.VAPID_PUBLIC_KEY || '').trim();
const vapidPrivateKey = String(process.env.VAPID_PRIVATE_KEY || '').trim();
const vapidSubject = String(process.env.VAPID_SUBJECT || `mailto:support@chavilperfume.com`).trim();

const corsOrigins = parseOriginAllowlist(process.env.CORS_ORIGIN || appUrl);

module.exports = {
  appName: process.env.APP_NAME || 'Chavill',
  appUrl,
  qrTrackingBaseUrl,
  webPush: {
    publicKey: vapidPublicKey,
    privateKey: vapidPrivateKey,
    subject: vapidSubject,
    enabled: Boolean(vapidPublicKey && vapidPrivateKey)
  },
  host,
  port: Number(process.env.PORT || 3000),
  nodeEnv: process.env.NODE_ENV || 'development',
  isProduction,
  exposeErrorStacks: !isProduction && process.env.EXPOSE_ERROR_STACKS === 'true',
  mongoUri: process.env.MONGODB_URI,
  sessionSecret: process.env.SESSION_SECRET || 'development-only-session-secret-change-me',
  deviceBindingSecret: process.env.DEVICE_BINDING_SECRET || process.env.SESSION_SECRET || 'development-only-device-binding-secret-change-me',
  corsOrigins,
  trustProxyHops,
  sessionCookieSameSite,
  sessionCookieName: isProduction ? '__Host-chavil_sid' : 'chavil_sid',
  adminCookieName: isProduction ? '__Host-chavil_adm' : 'chavil_adm',
  csrfCookieName: isProduction ? '__Host-chavil_csrf' : 'chavil_csrf',
  deviceCookieName: isProduction ? '__Host-chavil_dev' : 'chavil_dev',
  redisUrl: process.env.REDIS_URL || '',
  requireSharedRateLimit,
  mfaEncryptionKey,
  enforceAdminMfa: process.env.ENFORCE_ADMIN_MFA === 'true',
  adminPanelPath,
  mongoTransactionsEnabled: process.env.MONGO_TRANSACTIONS_ENABLED === 'true',
  smsProvider,
  smsIr: {
    apiKey: String(process.env.SMS_IR_API_KEY || '').trim(),
    lineNumber: String(process.env.SMS_IR_LINE_NUMBER || '').trim(),
    verifyTemplateId: String(process.env.SMS_IR_VERIFY_TEMPLATE_ID || '').trim(),
    // Numeric id of the "order handed to post" template created in the SMS.ir
    // panel. Left empty the shipping SMS is skipped and logged, never fatal.
    shippingTemplateId: String(process.env.SMS_IR_SHIPPING_TEMPLATE_ID || '').trim()
  },
  smtp: {
    host: String(process.env.SMTP_HOST || '').trim(),
    port: Number(process.env.SMTP_PORT || 587),
    secure: String(process.env.SMTP_SECURE || '').trim().toLowerCase() === 'true',
    user: String(process.env.SMTP_USER || '').trim(),
    password: process.env.SMTP_PASSWORD || '',
    from: String(process.env.SMTP_FROM || '').trim()
  },
  healthcheckToken: process.env.HEALTHCHECK_TOKEN || '',
  uploadPath: process.env.UPLOAD_PATH || path.join('public', 'uploads'),
  privateUploadPath: process.env.PRIVATE_UPLOAD_PATH || path.join('storage', 'support-attachments'),
  uploadMaxSizeMb: safeUploadMaxSizeMb,
  maxAdminWalletAdjustment,
  minWalletDeposit,
  maxWalletDeposit,
  walletEnabled: process.env.WALLET_ENABLED !== 'false',
  mixedPaymentEnabled: process.env.MIXED_PAYMENT_ENABLED !== 'false',
  checkoutReservationMinutes,
  zarinpal: {
    merchantId: process.env.ZARINPAL_MERCHANT_ID || '',
    sandbox: String(process.env.ZARINPAL_SANDBOX || 'true') === 'true',
    currency: process.env.ZARINPAL_CURRENCY || 'IRT',
    callbackUrl: process.env.ZARINPAL_CALLBACK_URL || `${appUrl}/payment/callback`,
    descriptionPrefix: process.env.ZARINPAL_DESCRIPTION_PREFIX || 'پرداخت در فروشگاه چویل'
  }
};
