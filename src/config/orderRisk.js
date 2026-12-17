/**
 * Order risk configuration.
 *
 * Every weight and threshold the scorer uses lives here so it can be tuned
 * without touching the logic, and so the reasoning behind a score is readable
 * in one place. Anything here can be overridden with a JSON blob in
 * ORDER_RISK_WEIGHTS, which is how a running store can be retuned without a
 * deploy.
 *
 * A note on the philosophy: this scorer flags for review, it never rejects.
 * A false positive costs a legitimate customer their order, so signals that are
 * merely unusual carry small weights and only a combination of them reaches the
 * review threshold. The only heavy weights are on things that are close to
 * definitionally suspicious.
 */

const DEFAULTS = {
  // Score at which an order is held for a human to look at. Nothing above this
  // is auto-rejected; it waits.
  reviewThreshold: 45,

  // Band boundaries used for the label an admin sees.
  levels: { medium: 20, high: 45, critical: 70 },

  weights: {
    // --- identity ------------------------------------------------------
    // An unverified mobile is the single strongest signal available: it is the
    // one identity check the store actually performs.
    mobileUnverified: 24,
    // Account age. Ramped: brand new is worse than merely recent.
    accountAgeHours: { from: 0, to: 168, max: 14 },
    // The person receiving it is not the person who verified the account.
    recipientMobileMismatch: 8,
    recipientNameMismatch: 5,

    // --- velocity ------------------------------------------------------
    // Orders from one account in a short window.
    orderVelocity: { window: 10 * 60 * 1000, free: 1, perOrder: 7, max: 21 },
    // Distinct accounts ordering from one network in a day.
    networkAccounts: { free: 2, perAccount: 8, max: 24 },
    // Distinct accounts sharing one device fingerprint in a day. A shared IP is
    // common (offices, mobile carriers, CGNAT); a shared device is not, so this
    // counts for more per account.
    deviceAccounts: { free: 1, perAccount: 10, max: 26 },
    // Failed or cancelled payment attempts in a day. Ramped from the second.
    failedPayments: { free: 1, perAttempt: 6, max: 24 },

    // --- value ---------------------------------------------------------
    // This order against what this account normally spends.
    amountSpike: { minHistory: 2, ratio: 3, minDelta: 2_000_000, max: 22 },
    // A first order that is large in absolute terms.
    firstOrderValue: { from: 8_000_000, to: 40_000_000, max: 20 },
    // Value bought per hour of account age: a day-old account spending heavily
    // is a different proposition from a year-old one doing the same.
    valuePerAccountHour: { from: 200_000, to: 2_000_000, max: 16 },

    // --- basket --------------------------------------------------------
    // Total units. Perfume is rarely bought by the dozen.
    bulkQuantity: { from: 6, to: 20, max: 14 },
    // Many units of one line specifically, which is the resale pattern.
    singleLineQuantity: { from: 4, to: 12, max: 12 },
    // Share of the basket that is discount.
    discountRatio: { from: 0.35, to: 0.7, max: 14 },

    // --- history -------------------------------------------------------
    // Prior returns. Returning things is legitimate; returning a lot is a
    // pattern, so this ramps slowly and caps low.
    returnHistory: { free: 1, perReturn: 5, max: 15 },
    // A prior order that was reviewed and rejected.
    priorRejection: 20,

    // --- address -------------------------------------------------------
    // Iranian postal codes are ten digits. Anything else is either a typo or
    // deliberate, and both are worth a look on a high-value order.
    postalCodeInvalid: 8,
    // The address bears no resemblance to any this account has used before.
    unfamiliarAddress: 6,
    // Too little to deliver to.
    addressTooShort: 7
  }
};

function deepMerge(base, override) {
  if (!override || typeof override !== 'object') return base;
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const [key, value] of Object.entries(override)) {
    out[key] = value && typeof value === 'object' && !Array.isArray(value)
      ? deepMerge(base?.[key] ?? {}, value)
      : value;
  }
  return out;
}

function loadConfig() {
  if (!process.env.ORDER_RISK_WEIGHTS) return DEFAULTS;
  try {
    return deepMerge(DEFAULTS, JSON.parse(process.env.ORDER_RISK_WEIGHTS));
  } catch {
    // A malformed override must never take the scorer down; the defaults are
    // always a safe configuration.
    return DEFAULTS;
  }
}

module.exports = { orderRiskConfig: loadConfig(), DEFAULTS, deepMerge };
