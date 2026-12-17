const { normalizeIranMobile } = require('./smsProvider');

/**
 * Verification for the two phone numbers a customer sets in their settings.
 *
 * "موبایل اطلاعیه" is where the shop texts order and campaign messages, and
 * "موبایل گیرنده" under the default address is the number a courier calls. Both
 * used to be saved exactly as typed, so a mistyped digit produced a setting
 * that looked right and silently went nowhere.
 *
 * They are now treated the way the account's own mobile already is: a new
 * number is texted a code and does not take effect until that code comes back.
 * Until then the previously confirmed number stays in use -- changing a number
 * badly cannot take away a number that worked.
 */

/** The fields this covers, and what to call them in a message. */
const VERIFIABLE_CONTACT_FIELDS = Object.freeze({
  newsletterMobile: { label: 'موبایل اطلاعیه', path: 'preferences.newsletter.mobile' },
  checkoutMobile: { label: 'موبایل گیرنده', path: 'preferences.checkout.mobile' }
});

function isVerifiableContactField(field) {
  return Object.prototype.hasOwnProperty.call(VERIFIABLE_CONTACT_FIELDS, String(field));
}

/**
 * What should happen to one of these numbers, given what was submitted and what
 * is already on the account.
 *
 * Removing a number needs no code -- nothing is being claimed. A number that
 * already matches the account's own confirmed mobile needs no code either: the
 * same person answered that phone when they verified the account, and asking
 * again would be a code sent to a number that has already been proven.
 *
 * @returns {{action: 'cleared'|'unchanged'|'accepted'|'verify', value: string, reason?: string}}
 *   `value` is what should be stored as the number in effect.
 */
function resolveContactChange({ requested, currentVerified = '', accountMobile = '', accountMobileVerified = false }) {
  const wanted = normalizeIranMobile(requested);
  const current = normalizeIranMobile(currentVerified);
  const account = normalizeIranMobile(accountMobile);
  const raw = String(requested ?? '').trim();

  if (!raw) return { action: 'cleared', value: '' };
  if (!wanted) return { action: 'invalid', value: current };
  if (wanted === current) return { action: 'unchanged', value: current };
  if (accountMobileVerified && account && wanted === account) {
    return { action: 'accepted', value: wanted, reason: 'account-mobile' };
  }
  // Anything else is a claim on a number nobody has answered yet. The number
  // already in effect is returned unchanged, and the caller holds `wanted` as
  // pending until a code confirms it.
  return { action: 'verify', value: current, reason: 'unverified' };
}

/**
 * Why a pending verification cannot be used, or 'ready' if it can.
 * Same three failure modes, same limits, as every other code in this shop.
 */
function contactChallengeState(record, now = new Date(), maxAttempts = 5) {
  if (!record || !record.codeHash || !record.pending) return 'missing';
  if (!record.expiresAt || new Date(record.expiresAt) < now) return 'expired';
  if (Number(record.attempts || 0) >= maxAttempts) return 'locked';
  return 'ready';
}

/**
 * What the panel needs to show for one of these fields: the number in effect,
 * and whether something else is waiting on a code.
 */
function contactVerificationView(record = {}, valueInEffect = '') {
  const pending = normalizeIranMobile(record.pending);
  const verified = normalizeIranMobile(record.value || valueInEffect);
  return {
    value: verified,
    verified: Boolean(verified && (record.verifiedAt || record.value)),
    pending: pending || '',
    awaitingVerification: Boolean(pending && pending !== verified)
  };
}

module.exports = {
  VERIFIABLE_CONTACT_FIELDS,
  isVerifiableContactField,
  resolveContactChange,
  contactChallengeState,
  contactVerificationView
};
