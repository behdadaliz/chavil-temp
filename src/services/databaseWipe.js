/**
 * The mechanics of the full database wipe, kept apart from the route that
 * guards it.
 *
 * The route's job is to prove a human admin asked for this -- the phrase, the
 * texted code, the live session. This module's job is to carry it out exactly
 * as described: an enumerated list of collections, every one of them emptied,
 * and one account left standing.
 *
 * It takes the collections to empty as an argument rather than importing them,
 * so the deletion can be run against real models in the app and against
 * in-memory stand-ins in the tests -- the property worth testing here is
 * whether everything really is emptied and whether the admin really does
 * survive, and that is only worth asserting if the same code answers both.
 */

/** Typed by the admin, character for character, before any code is sent. */
const DATABASE_WIPE_PHRASE = 'حذف کامل دیتابیس';

/**
 * What the wipe removes, named for the warning dialog so the admin reads the
 * actual list rather than the word "everything".
 */
const DATABASE_WIPE_CATEGORIES = Object.freeze([
  'کاربران و حساب‌ها (به‌جز حساب مدیر فعلی)',
  'محصولات، دسته‌بندی‌ها و برندها',
  'سفارش‌ها، پرداخت‌ها و مرجوعی‌ها',
  'سبدهای خرید و آدرس‌ها',
  'کیف پول‌ها و تراکنش‌ها',
  'نظرها، پرسش‌ها و تیکت‌های پشتیبانی',
  'اعلان‌ها و اطلاعیه‌ها',
  'کدهای تخفیف و کمپین‌ها',
  'تنظیمات سایت و روش‌های ارسال',
  'گزارش‌ها، آمار و لاگ‌های مدیریتی',
  'خبرنامه، جست‌وجوها و فایل‌های ذخیره‌شده'
]);

/**
 * Does this input match the confirmation phrase?
 *
 * Runs of whitespace are collapsed and the ends trimmed, because that is
 * typing, not a different answer. Nothing else is forgiven: a different phrase,
 * or the phrase with a word missing, is not a confirmation.
 */
function isWipePhrase(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ') === DATABASE_WIPE_PHRASE;
}

/**
 * Why a stored challenge cannot be used, or 'ready' if it can.
 *
 * Separated out so the three ways a challenge dies -- never issued, timed out,
 * guessed at too many times -- are decided in one place and can be tested
 * without a database or a clock.
 */
function wipeChallengeState(challenge, now = new Date(), maxAttempts = 5) {
  if (!challenge || !challenge.codeHash || !challenge.phraseConfirmedAt) return 'missing';
  if (!challenge.expiresAt || new Date(challenge.expiresAt) < now) return 'expired';
  if (Number(challenge.attempts || 0) >= maxAttempts) return 'locked';
  return 'ready';
}

/**
 * Empty every listed collection, then every user except the one running this.
 *
 * Not a database drop. Dropping would take the admin's own account, and every
 * index and validator defined on the schemas, with it -- leaving a shop nobody
 * could log in to and a database the app would have to rebuild. Each collection
 * is named and emptied on its own, and the one document that must survive is
 * excluded by id.
 *
 * @param {Array<[string, {deleteMany: Function}]>} collections named models to empty
 * @param {{deleteMany: Function}} User the user model
 * @param {*} adminId the id of the account to keep
 * @returns {Promise<Object>} how many documents each collection lost
 */
async function executeDatabaseWipe({ collections, User, adminId }) {
  if (!adminId) throw new Error('refusing to wipe without an admin account to preserve');
  const removed = {};
  for (const [name, model] of collections) {
    const result = await model.deleteMany({});
    removed[name] = Number(result?.deletedCount || 0);
  }
  const users = await User.deleteMany({ _id: { $ne: adminId } });
  removed.User = Number(users?.deletedCount || 0);
  return removed;
}

module.exports = {
  DATABASE_WIPE_PHRASE,
  DATABASE_WIPE_CATEGORIES,
  isWipePhrase,
  wipeChallengeState,
  executeDatabaseWipe
};
