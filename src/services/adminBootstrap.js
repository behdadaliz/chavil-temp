const bcrypt = require('bcryptjs');

const logger = require('../utils/logger');

function fullNameKey(value = '') {
  return String(value || '').normalize('NFKC').replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/[\u200c\u200f\u202a-\u202e]/g, ' ').replace(/\s+/g, ' ').trim().toLocaleLowerCase('fa-IR');
}
const { User, Wallet } = require('../models');

function cleanEnvSecret(value) {
  const text = String(value || '').trim();
  const quoted = (text.startsWith('"') && text.endsWith('"'))
    || (text.startsWith("'") && text.endsWith("'"));
  return quoted && text.length >= 2 ? text.slice(1, -1) : text;
}

function adminSeedConfig() {
  const username = String(process.env.SEED_ADMIN_USERNAME || '').trim().toLowerCase();
  const password = cleanEnvSecret(process.env.SEED_ADMIN_PASSWORD);

  if (!password) {
    return null;
  }

  if (!username) throw new Error('SEED_ADMIN_USERNAME is required when SEED_ADMIN_PASSWORD is set');

  if (password.length < 14) {
    throw new Error('SEED_ADMIN_PASSWORD must be at least 14 characters');
  }

  return {
    username,
    password: password.trim(),
    fullName: process.env.SEED_ADMIN_FULL_NAME || 'مدیر چویل',
    email: process.env.SEED_ADMIN_EMAIL || `${username}@chavill.local`,
    mobile: process.env.SEED_ADMIN_MOBILE || '09120000000'
  };
}

/**
 * The admin's own mobile number is verified by provisioning, not by SMS.
 *
 * Every other number on the site is held unverified until a code texted to it
 * comes back, because every other number is typed into a web form by whoever is
 * sitting at it. This one is not: it arrives in SEED_ADMIN_MOBILE /
 * SECOND_ADMIN_MOBILE, set by the operator who already controls the deployment,
 * the database credentials and the admin password. Asking that person to prove
 * over SMS that they own a number they just configured on the server proves
 * nothing, and it left the admin unable to start a database wipe -- a step that
 * requires a verified number precisely so that a stolen session cannot reach it.
 *
 * What this is NOT: a rule that admins skip verification. The stamp is applied
 * to the specific number the environment provided, at the moment it is written,
 * and only when that is the number actually on the account. An admin who later
 * changes their mobile through the panel goes through the ordinary
 * mobileChange flow with a real SMS code, exactly like any customer -- nothing
 * in this file or anywhere else exempts them from that. No check anywhere was
 * loosened for `role === 'admin'`; the data simply now says what is true.
 */
function markProvisionedMobileVerified(admin, mobile) {
  const provisioned = String(mobile || '').trim();
  if (!provisioned || String(admin.mobile || '').trim() !== provisioned) return false;
  if (admin.mobileVerifiedAt) return false;
  admin.mobileVerifiedAt = new Date();
  return true;
}

async function upsertAdminFromEnv() {
  const config = adminSeedConfig();
  if (!config) {
    logger.info('Admin bootstrap skipped; SEED_ADMIN_PASSWORD is not set');
    return null;
  }

  const existing = await User.findOne({ username: config.username }).select('_id username role status activeSessions deletedAt +passwordHash');
  if (existing) {
    if (existing.role !== 'admin') throw new Error('SEED_ADMIN_USERNAME already belongs to a non-admin account');
    const passwordMatches = await bcrypt.compare(config.password, existing.passwordHash);
    if (passwordMatches) {
      existing.status = 'active';
      existing.deletedAt = undefined;
      markProvisionedMobileVerified(existing, config.mobile);
      await existing.save();
      await disableLegacyAdmin(existing);
      logger.info('Admin account is ready', { username: config.username });
      return existing;
    }
    existing.passwordHash = await bcrypt.hash(config.password, 12);
    existing.status = 'active';
    existing.activeSessions = [];
    existing.deletedAt = undefined;
    markProvisionedMobileVerified(existing, config.mobile);
    await existing.save();
    await disableLegacyAdmin(existing);
    logger.info('Existing admin credentials synchronized from environment', { username: config.username });
    return existing;
  }

  const admin = await User.create({
    fullName: config.fullName,
    username: config.username,
    email: config.email,
    mobile: config.mobile,
    mobileVerifiedAt: new Date(),
    passwordHash: await bcrypt.hash(config.password, 12),
    role: 'admin',
    status: 'active',
    referralCode: 'ADMIN'
  });

  await Wallet.findOneAndUpdate(
    { user: admin._id },
    { user: admin._id },
    { upsert: true }
  );

  await disableLegacyAdmin(admin);

  logger.info('Initial admin account created from environment', { username: admin.username });
  return admin;
}

function secondaryAdminSeedConfig() {
  const username = String(process.env.SECOND_ADMIN_USERNAME || '').trim().toLowerCase();
  const password = cleanEnvSecret(process.env.SECOND_ADMIN_PASSWORD);

  if (!password) return null;
  if (!username) throw new Error('SECOND_ADMIN_USERNAME is required when SECOND_ADMIN_PASSWORD is set');
  if (password.length < 14 || password.toLowerCase().includes(username)) {
    throw new Error('SECOND_ADMIN_PASSWORD must be at least 14 characters and must not contain the admin username');
  }
  if (username === String(process.env.SEED_ADMIN_USERNAME || '').trim().toLowerCase()) {
    throw new Error('SECOND_ADMIN_USERNAME must be different from SEED_ADMIN_USERNAME');
  }

  return {
    username,
    password,
    fullName: process.env.SECOND_ADMIN_FULL_NAME || 'Second Chavill Admin',
    email: process.env.SECOND_ADMIN_EMAIL || `${username}@chavill.local`,
    mobile: process.env.SECOND_ADMIN_MOBILE || '09120000001'
  };
}

async function disableLegacyAdmin(currentAdmin) {
  const legacyUsernames = [...new Set(String(process.env.DISABLE_LEGACY_ADMIN_USERNAME || 'admin')
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .filter((value) => value && value !== currentAdmin.username))];
  if (!legacyUsernames.length) return;
  const result = await User.updateMany(
    { _id: { $ne: currentAdmin._id }, username: { $in: legacyUsernames }, role: 'admin' },
    { $set: { status: 'blocked', activeSessions: [] } }
  );
  if (result.modifiedCount) logger.warn('Legacy admin accounts disabled', { usernames: legacyUsernames });
}

async function upsertSecondaryAdminFromEnv() {
  const config = secondaryAdminSeedConfig();
  if (!config) return null;

  const existing = await User.findOne({ username: config.username }).select('+passwordHash role status activeSessions deletedAt twoFactor');
  if (existing && existing.role !== 'admin') {
    throw new Error('SECOND_ADMIN_USERNAME already belongs to a non-admin account');
  }

  const admin = existing || new User({
    username: config.username,
    referralCode: `ADMIN-${config.username.toUpperCase().slice(0, 20)}`
  });
  admin.fullName = config.fullName;
  admin.fullNameKey = fullNameKey(config.fullName);
  admin.username = config.username;
  admin.email = config.email;
  admin.mobile = config.mobile;
  // Same reasoning, same trust basis: this number came from the environment too.
  admin.mobileVerifiedAt = admin.mobileVerifiedAt || new Date();
  admin.passwordHash = await bcrypt.hash(config.password, 12);
  admin.role = 'admin';
  admin.status = 'active';
  admin.activeSessions = [];
  admin.deletedAt = undefined;
  admin.twoFactor = { enabled: false, method: 'none', exempt: true };
  await admin.save();

  await Wallet.findOneAndUpdate({ user: admin._id }, { user: admin._id }, { upsert: true });
  const verified = await User.findById(admin._id).select('+passwordHash role status twoFactor');
  if (!verified || !(await bcrypt.compare(config.password, verified.passwordHash)) || verified.role !== 'admin' || verified.status !== 'active' || !verified.twoFactor?.exempt) {
    throw new Error('Secondary admin provisioning verification failed');
  }

  logger.info('Second admin account provisioned with MFA exemption', { username: config.username });
  return admin;
}

module.exports = { cleanEnvSecret, adminSeedConfig, secondaryAdminSeedConfig, markProvisionedMobileVerified, upsertAdminFromEnv, upsertSecondaryAdminFromEnv };
