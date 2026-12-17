const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const zarinpal = require('../src/services/zarinpal');

const api = read('src/routes/api.js');
const checkout = api.slice(api.indexOf("router.post('/checkout'"), api.indexOf("router.post('/wallet/deposit'"));
const verifyFlow = api.slice(api.indexOf('async function verifyAndFinalizePayment('), api.indexOf('let reservationSweepTimer;'));
const callback = api.slice(api.indexOf("router.get('/payment/callback'"), api.indexOf("router.post('/payments/:id/reconcile'"));

/* ---------------------------------------------------------------------------
 * Endpoints and units, checked against the published gateway contract
 * ------------------------------------------------------------------------- */
test('the gateway endpoints match the documented v4 paths', () => {
  const service = read('src/services/zarinpal.js');
  assert.match(service, /'\/pg\/v4\/payment\/request\.json'/);
  assert.match(service, /'\/pg\/v4\/payment\/verify\.json'/);
  assert.match(service, /'\/pg\/v4\/payment\/inquiry\.json'/);
  assert.match(service, /\/pg\/StartPay\/\$\{encodeURIComponent\(safeAuthority\)\}/);
  assert.match(service, /sandbox \? 'https:\/\/sandbox\.zarinpal\.com' : 'https:\/\/payment\.zarinpal\.com'/);
});

test('amounts are sent in the unit the currency declares', () => {
  const env = require('../src/config/env');
  // The storefront prices everything in toman, so the request must say IRT.
  // Declaring IRR here would charge a tenth of the intended amount.
  assert.equal(env.zarinpal.currency, 'IRT');
  assert.match(read('src/services/zarinpal.js'), /currency: env\.zarinpal\.currency/);
});

test('a malformed merchant id is refused before it reaches the gateway', async () => {
  const original = process.env.ZARINPAL_MERCHANT_ID;
  try {
    for (const [value, expected] of [['', /پیکربندی نشده/], ['too-short', /۳۶ کاراکتر/]]) {
      process.env.ZARINPAL_MERCHANT_ID = value;
      delete require.cache[require.resolve('../src/config/env')];
      delete require.cache[require.resolve('../src/services/zarinpal')];
      const fresh = require('../src/services/zarinpal');
      await assert.rejects(
        () => fresh.requestPayment({ amount: 1000, description: 'x', callbackUrl: 'https://example.com/cb' }),
        (error) => error.statusCode === 503 && expected.test(error.message)
      );
    }
  } finally {
    process.env.ZARINPAL_MERCHANT_ID = original;
    delete require.cache[require.resolve('../src/config/env')];
    delete require.cache[require.resolve('../src/services/zarinpal')];
  }
});

/* ---------------------------------------------------------------------------
 * Amount tampering
 * ------------------------------------------------------------------------- */
test('the charged amount is computed server-side and never taken from the client', () => {
  // the total comes from the stored cart, priced by the server
  assert.match(checkout, /const calc = await calculateCart\(cart\.items,/);
  assert.match(checkout, /const walletUsed = useWallet \? Math\.min\(wallet\.balance, calc\.finalAmount\) : 0;/);
  assert.match(checkout, /const gatewayAmount = calc\.finalAmount - walletUsed;/);
  assert.match(checkout, /amount: gatewayAmount,/);
  // nothing in the checkout route reads an amount off the request body
  assert.doesNotMatch(checkout, /req\.body\.(amount|finalAmount|total|price)/);
  // and verification re-checks against what the server stored, not what came back
  assert.match(verifyFlow, /zarinpal\.verifyPayment\(\{ amount: claimed\.amount, authority: claimed\.authority \}\)/);
  assert.doesNotMatch(verifyFlow, /req\.query\.[Aa]mount/);
});

/* ---------------------------------------------------------------------------
 * Replay / double verify
 * ------------------------------------------------------------------------- */
test('verifying twice cannot credit an order or wallet twice', () => {
  // an already-successful payment short-circuits
  assert.match(verifyFlow, /if \(knownPayment\.status === 'success'\) return \{ status: 'success', payment: knownPayment, replay: true \}/);
  // the claim is an atomic state transition, not a read-then-write
  assert.match(verifyFlow, /Payment\.findOneAndUpdate\(/);
  assert.match(verifyFlow, /\$set: \{ status: 'verifying'/);
  assert.match(verifyFlow, /verificationAttemptId: attemptId/);
  // losing the race yields the current state instead of crediting again
  assert.match(verifyFlow, /if \(!claimed\) \{/);
  // and the final write is conditional on still owning the claim
  assert.match(verifyFlow, /\{ _id: lockedPayment\._id, status: 'verifying', verificationAttemptId: attemptId \}/);
  assert.match(verifyFlow, /if \(!finalizedPayment\) throw new AppError/);
});

test('the database refuses a duplicate authority or reference on its own', () => {
  const models = read('src/models/index.js');
  // an if() is not enough under concurrent callbacks; these are the backstop
  assert.match(models, /Payment\.index\(\{ authority: 1 \}, \{ unique: true/);
  assert.match(models, /Payment\.index\(\{ gateway: 1, refId: 1 \}, \{ unique: true/);
  assert.match(models, /Payment\.index\(\{ user: 1, type: 1, idempotencyKey: 1 \}, \{ unique: true/);
});

/* ---------------------------------------------------------------------------
 * Forged / replayed callbacks
 * ------------------------------------------------------------------------- */
test('a forged callback cannot mark an unpaid order as paid', () => {
  // the authority has to look like one, and has to already exist locally
  assert.match(callback, /const authority = zarinpal\.validAuthority\(req\.query\.Authority\)/);
  assert.match(callback, /if \(!authority \|\| !\['OK', 'NOK'\]\.includes\(callbackStatus\)\) return res\.redirect/);
  assert.match(callback, /const knownPayment = await Payment\.findOne\(\{ authority \}\)/);
  assert.match(callback, /if \(!knownPayment\) return res\.redirect\('\/payment-result\?status=failed'\)/);
  // nothing is marked paid by the callback itself: only a server-to-server
  // verify carrying the merchant id and the stored amount can do that
  assert.doesNotMatch(callback, /status: 'success'/);
  assert.match(callback, /verifyAndFinalizePayment\(knownPayment/);

  // Behaviour, not the literal pattern: pinning the pattern is what hid the bug
  // where only an 'A' prefix was accepted and every sandbox authority ('S...')
  // was thrown away after a successful request.
  assert.ok(zarinpal.validAuthority('A00000000000000000000000000000z6on6p'));
  assert.ok(zarinpal.validAuthority('S00000000000000000000000000000z6on6p'));
  for (const junk of ['', '   ', '../../etc/passwd', 'S<script>', 'S' + 'x'.repeat(200), null, undefined, 'S!!!']) {
    assert.equal(zarinpal.validAuthority(junk), '', `accepted junk authority: ${junk}`);
  }
});

test('a gateway business error reaches the caller instead of becoming a 502', () => {
  const service = read('src/services/zarinpal.js');
  // Zarinpal answers a cancelled payment with HTTP 401 carrying code -51. When
  // every non-2xx was rethrown, verify never saw a code, so a cancellation was
  // treated as a transient fault and the payment stayed pending forever.
  assert.match(service, /if \(payload && \(payload\.data \|\| payload\.errors\)\) \{/);
  assert.match(service, /return payload;/);
  assert.match(service, /function gatewayCode\(payload\)/);
  assert.match(service, /payload\?\.data\?\.code \?\? payload\?\.errors\?\.code/);
  // and the verify path reads it from wherever the gateway put it
  assert.match(read('src/routes/api.js'), /const verifyCode = zarinpal\.gatewayCode\(verify\);/);
  assert.equal(zarinpal.gatewayCode({ data: {}, errors: { code: -51 } }), -51);
  assert.equal(zarinpal.gatewayCode({ data: { code: 100 } }), 100);
});

test('gateway failures are logged with the response body, never swallowed', () => {
  const service = read('src/services/zarinpal.js');
  assert.match(service, /logger\.error\('zarinpal request failed'/);
  assert.match(service, /logger\.error\('zarinpal returned an unusable response'/);
  assert.match(service, /body: text\.slice\(0, 1000\)/);
  // the merchant id is never written to a log line
  assert.doesNotMatch(service, /merchantId: env\.zarinpal\.merchantId/);
  assert.match(service, /merchantConfigured: Boolean\(env\.zarinpal\.merchantId\)/);
  // a transport failure is distinguishable from a rejection
  assert.match(service, /throw new AppError\('ارتباط با درگاه پرداخت برقرار نشد[^']*', 504\)/);
});

test('a request that never reached the gateway leaves nothing reserved', () => {
  const api = read('src/routes/api.js');
  const start = api.indexOf('gateway = await zarinpal.requestPayment');
  const checkoutBlock = api.slice(start, start + 1600);
  assert.match(checkoutBlock, /releaseWalletReservation\(order\._id, 'gateway_start_failed'\)/);
  assert.match(checkoutBlock, /event: 'request\.failed'/);
  assert.match(api, /payment\.authority = zarinpal\.readRequestResult\(gateway\)/);
});

test('the reconcile endpoints only ever touch the caller\'s own payment', () => {
  const reconcile = api.slice(api.indexOf("router.post('/payments/:id/reconcile'"), api.indexOf("router.all('/payment/callback-legacy-disabled'"));
  assert.match(reconcile, /Payment\.findOne\(\{ _id: req\.params\.id, user: req\.session\.user\.id/);
  assert.match(reconcile, /Order\.findOne\(\{[\s\S]*?user: req\.session\.user\.id/);
  assert.match(reconcile, /requireAuth/);
});

/* ---------------------------------------------------------------------------
 * Status handling
 * ------------------------------------------------------------------------- */
test('every documented gateway status code has a Persian message', () => {
  const documented = [100, 101, -9, -10, -11, -12, -15, -16, -17, -30, -31, -32,
    -33, -34, -35, -40, -50, -51, -52, -53, -54];
  for (const code of documented) {
    const message = zarinpal.gatewayMessage(code);
    assert.ok(message && message.length > 4, `code ${code} has no message`);
    assert.doesNotMatch(message, /[A-Za-z]{4,}/, `code ${code} message is not Persian: ${message}`);
  }
  // an undocumented code is reported as unknown rather than silently swallowed
  assert.equal(zarinpal.gatewayMessage(-9999), 'وضعیت پرداخت از طرف درگاه مشخص نشد');
  assert.ok(zarinpal.isSuccessCode(100) && zarinpal.isSuccessCode(101));
  assert.ok(!zarinpal.isSuccessCode(-51));
});

test('an inquiry is reduced to whether the money is still in play', () => {
  assert.equal(zarinpal.inquiryOutcome({ data: { status: 'PAID' } }), 'settled');
  assert.equal(zarinpal.inquiryOutcome({ data: { status: 'VERIFIED' } }), 'settled');
  assert.equal(zarinpal.inquiryOutcome({ data: { status: 'IN_BANK' } }), 'in_progress');
  assert.equal(zarinpal.inquiryOutcome({ data: { status: 'FAILED' } }), 'dead');
  assert.equal(zarinpal.inquiryOutcome({ data: { status: 'REVERSED' } }), 'dead');
  // anything unrecognised, errored or absent must not read as "safe to cancel"
  for (const value of [{ data: { status: 'WHAT' } }, { error: 'timeout' }, null, undefined, {}]) {
    assert.notEqual(zarinpal.inquiryOutcome(value), 'dead');
  }
});

test('a payment is only cancelled when the gateway says the transaction is dead', () => {
  // the regression this guards: cancelling whenever the inquiry call merely
  // succeeded released the stock on transactions the gateway reported as PAID
  assert.match(callback, /result\.inquiryOutcome === 'dead'/);
  assert.doesNotMatch(callback, /!result\.inquiry\?\.error/);
  // a paid-but-unverified transaction is kept and escalated instead
  assert.match(callback, /result\.inquiryOutcome === 'settled'/);
  assert.match(callback, /event: 'callback\.paid-not-verified'/);
  assert.match(callback, /audience: 'admin', category: 'payments'/);
});

/* ---------------------------------------------------------------------------
 * Orphaned payments, timeouts, logging
 * ------------------------------------------------------------------------- */
test('a payment abandoned before the callback is still reconcilable', () => {
  // the customer can ask, from the order or the payment
  assert.match(api, /router\.post\('\/payments\/:id\/reconcile'/);
  assert.match(api, /router\.post\('\/orders\/:id\/reconcile-payment'/);
  // a verification left hanging is reclaimed rather than stuck forever
  assert.match(verifyFlow, /const staleBefore = new Date\(Date\.now\(\) - 2 \* 60 \* 1000\)/);
  assert.match(verifyFlow, /\{ status: 'verifying', verificationStartedAt: \{ \$lte: staleBefore \} \}/);
  // and the inquiry endpoint is consulted when verify does not confirm
  assert.match(verifyFlow, /zarinpal\.inquirePayment\(\{ authority: claimed\.authority \}\)/);
});

test('gateway calls time out and never retry forever', () => {
  const service = read('src/services/zarinpal.js');
  assert.match(service, /signal: AbortSignal\.timeout\(\d+\)/);
  // a transport failure returns the payment to pending for a later reconcile,
  // rather than looping or leaving it stuck in 'verifying'
  assert.match(verifyFlow, /temporaryError: true/);
  assert.match(verifyFlow, /\$set: \{ status: 'pending', gatewayResponse: response \}/);
});

test('every step of a payment is written to PaymentLog', () => {
  for (const event of ['verify.temporary-error', 'verify.not-confirmed', 'verify.missing-reference',
    'verify.local-commit-failed', 'callback.paid-not-verified']) {
    assert.ok(api.includes(`event: '${event}'`), `no PaymentLog entry for ${event}`);
  }
  assert.match(verifyFlow, /event: verifyCode === 101 \? 'verify\.reconciled' : 'verify\.success'/);
});

test('wallet and gateway money move together or not at all', () => {
  // the local half of a verified payment happens inside one unit of work
  assert.match(verifyFlow, /await runMongoUnit\(async \(session\) => \{/);
  assert.match(verifyFlow, /await applyWalletDeposit\(lockedPayment, session\)/);
  assert.match(verifyFlow, /await applySuccessfulOrderPayment\(lockedPayment, session\)/);
  assert.match(verifyFlow, /await finalizeWalletPurchase\(lockedPayment\.order, session/);
  // if it throws, the payment goes back to pending instead of half-applied
  assert.match(verifyFlow, /\$set: \{ status: 'pending' \}, \$unset: \{ verificationAttemptId: '', verificationStartedAt: '' \}/);
  // and a failed gateway start releases the wallet hold
  assert.match(checkout, /await releaseWalletReservation\(order\._id, 'gateway_start_failed'\)/);
});

test('stock is reserved on checkout and released when payment does not happen', () => {
  assert.match(checkout, /await reserveOrderStock\(order, writeSession\)/);
  assert.match(callback, /await releaseWalletReservation\(cancelled\.order, 'gateway_cancelled'\)/);
  assert.match(api, /checkout-reservation-sweep/);
  const env = require('../src/config/env');
  assert.ok(Number(env.checkoutReservationMinutes) > 0);
});
