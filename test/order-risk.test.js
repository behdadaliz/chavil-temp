const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const { assessOrderRisk, riskLevel, ramp, perUnit, inverseRamp } = require('../src/services/orderRisk');
const { orderRiskConfig, DEFAULTS, deepMerge } = require('../src/config/orderRisk');

const HOUR = 3600000;
const DAY = 24 * HOUR;

/** Model stubs. Each scenario states only what makes it interesting. */
function models({ successfulOrders = 0, averageAmount = 0, failedPayments = 0, recentOrders = 0,
  networkAccounts = [], deviceAccounts = [], returns = 0, rejections = 0, addresses = [] } = {}) {
  return {
    Order: {
      aggregate: async () => (successfulOrders ? [{ average: averageAmount, count: successfulOrders }] : []),
      countDocuments: async (filter) => (filter['risk.reviewStatus'] === 'rejected' ? rejections : recentOrders),
      distinct: async (_field, filter) => (filter['securityContext.ipHash'] ? networkAccounts : deviceAccounts)
    },
    Payment: { countDocuments: async () => failedPayments },
    ReturnRequest: { countDocuments: async () => returns },
    Address: { find: () => ({ select: () => ({ lean: async () => addresses }) }) }
  };
}

const req = { ip: '1.2.3.4', get: () => 'Mozilla/5.0 test' };

const established = {
  _id: 'u1',
  fullName: 'کاربر نمونه',
  mobile: '09120000000',
  mobileVerifiedAt: new Date(Date.now() - 200 * DAY),
  createdAt: new Date(Date.now() - 400 * DAY)
};

const goodAddress = {
  receiverName: 'کاربر نمونه',
  mobile: '09120000000',
  postalCode: '1234567890',
  line: 'تهران، خیابان نمونه، پلاک ۱۲، واحد ۳'
};

const assess = (over = {}, stubs = {}) => assessOrderRisk({
  ...models(stubs),
  user: established,
  amount: 900_000,
  itemQuantity: 1,
  items: [{ quantity: 1 }],
  discountTotal: 0,
  address: goodAddress,
  req,
  ...over
});

/* ---------------------------------------------------------------------------
 * Representative orders
 * ------------------------------------------------------------------------- */
test('an ordinary repeat customer scores low and is not held', async () => {
  const { risk } = await assess({}, { successfulOrders: 6, averageAmount: 800_000, addresses: [{ line: goodAddress.line, postalCode: '1234567890' }] });
  assert.equal(risk.level, 'low');
  assert.ok(risk.score < orderRiskConfig.levels.medium, `scored ${risk.score}: ${risk.summary}`);
  assert.equal(risk.reviewStatus, 'clear');
  assert.equal(risk.fulfillmentHold, false);
});

test('a plausible-but-unusual order lands in the middle and is still not blocked', async () => {
  // A two-day-old verified account, sending to a different name and number, a
  // sizeable basket and a couple of failed attempts. Every one of these has an
  // innocent explanation; together they are worth a second look but not a hold.
  const { risk } = await assess({
    user: { ...established, createdAt: new Date(Date.now() - 2 * DAY) },
    amount: 4_000_000,
    itemQuantity: 9,
    items: [{ quantity: 6 }, { quantity: 3 }],
    address: { ...goodAddress, receiverName: 'گیرنده دیگر', mobile: '09127777777' }
  }, { successfulOrders: 1, averageAmount: 700_000, failedPayments: 2 });

  assert.ok(risk.score >= orderRiskConfig.levels.medium, `scored ${risk.score}: ${risk.summary}`);
  assert.ok(risk.score < orderRiskConfig.reviewThreshold, `should not be held: ${risk.score} - ${risk.summary}`);
  assert.equal(risk.level, 'medium');
  assert.equal(risk.fulfillmentHold, false);
});

test('a fraud-shaped order scores high and is flagged for review, not rejected', async () => {
  const { risk } = await assess({
    user: { _id: 'u2', fullName: 'حساب تازه', mobile: '09121111111', createdAt: new Date(Date.now() - 2 * HOUR) },
    amount: 25_000_000,
    itemQuantity: 14,
    items: [{ quantity: 14 }],
    address: { receiverName: 'شخص دیگر', mobile: '09129999999', postalCode: '12', line: 'تهران' }
  }, { failedPayments: 5, recentOrders: 4, networkAccounts: ['a', 'b', 'c', 'd'], deviceAccounts: ['a', 'b', 'c'] });

  assert.equal(risk.level, 'critical');
  assert.ok(risk.score >= orderRiskConfig.reviewThreshold);
  assert.equal(risk.reviewStatus, 'pending');
  assert.equal(risk.fulfillmentHold, true);
  // held for a human: there is no rejected state reachable from scoring alone
  assert.notEqual(risk.reviewStatus, 'rejected');
});

/* ---------------------------------------------------------------------------
 * Explainability
 * ------------------------------------------------------------------------- */
test('every reason says what was observed, not just that something was', async () => {
  const { risk } = await assess({
    user: { ...established, createdAt: new Date(Date.now() - 3 * HOUR) },
    itemQuantity: 15,
    items: [{ quantity: 15 }]
  }, { failedPayments: 4, recentOrders: 3, networkAccounts: ['a', 'b', 'c'] });

  assert.ok(risk.reasons.length >= 4);
  for (const reason of risk.reasons) {
    assert.match(reason.code, /^[a-z_]+$/);
    assert.ok(reason.label.length > 5, `reason ${reason.code} has no readable label`);
    assert.ok(!/[A-Za-z]{4,}/.test(reason.label), `reason ${reason.code} label is not Persian: ${reason.label}`);
    assert.ok(reason.weight > 0);
  }
  // the ones that can quote a number do
  const quantified = risk.reasons.filter((r) => r.detail);
  assert.ok(quantified.length >= 3, 'reasons carry no observed values');
  // heaviest first, so the summary is the part that mattered
  const weights = risk.reasons.map((r) => r.weight);
  assert.deepEqual(weights, [...weights].sort((a, b) => b - a));
  assert.ok(risk.summary.length > 10);
  assert.ok(!/[A-Za-z]{4,}/.test(risk.summary), `summary is not Persian: ${risk.summary}`);
});

test('a clean order still explains itself', async () => {
  const { risk } = await assess({}, { successfulOrders: 5, averageAmount: 900_000, addresses: [{ line: goodAddress.line }] });
  assert.equal(risk.summary, 'نشانه پرخطری یافت نشد');
});

/* ---------------------------------------------------------------------------
 * Graduated, not stepped
 * ------------------------------------------------------------------------- */
test('signals ramp instead of tripping at a threshold', async () => {
  const scores = [];
  for (const failed of [1, 2, 3, 5, 9]) {
    const { risk } = await assess({}, { failedPayments: failed, successfulOrders: 3, averageAmount: 900_000 });
    scores.push(risk.score);
  }
  // strictly non-decreasing, and it actually moves between the old 2-vs-3 cliff
  for (let i = 1; i < scores.length; i++) assert.ok(scores[i] >= scores[i - 1], `score fell: ${scores}`);
  assert.ok(scores[2] > scores[0], 'more failed payments did not cost more');
  assert.ok(scores[4] > scores[2], 'the signal stopped growing too early');
});

test('the ramp helpers behave at their edges', () => {
  assert.equal(ramp(0, { from: 5, to: 15, max: 10 }), 0);
  assert.equal(ramp(5, { from: 5, to: 15, max: 10 }), 0);
  assert.equal(ramp(10, { from: 5, to: 15, max: 10 }), 5);
  assert.equal(ramp(15, { from: 5, to: 15, max: 10 }), 10);
  assert.equal(ramp(9999, { from: 5, to: 15, max: 10 }), 10, 'ramp exceeded its cap');
  assert.equal(ramp(NaN, { from: 5, to: 15, max: 10 }), 0);

  assert.equal(perUnit(1, { free: 1, perAccount: 8, max: 24 }), 0);
  assert.equal(perUnit(2, { free: 1, perAccount: 8, max: 24 }), 8);
  assert.equal(perUnit(99, { free: 1, perAccount: 8, max: 24 }), 24, 'perUnit exceeded its cap');

  assert.equal(inverseRamp(0, { from: 0, to: 168, max: 14 }), 14);
  assert.equal(inverseRamp(168, { from: 0, to: 168, max: 14 }), 0);
  assert.equal(inverseRamp(9999, { from: 0, to: 168, max: 14 }), 0);
});

test('the score is bounded and the level bands line up with it', () => {
  assert.equal(riskLevel(0), 'low');
  assert.equal(riskLevel(orderRiskConfig.levels.medium), 'medium');
  assert.equal(riskLevel(orderRiskConfig.levels.high), 'high');
  assert.equal(riskLevel(orderRiskConfig.levels.critical), 'critical');
  assert.equal(riskLevel(100), 'critical');
});

test('no single signal can hold an order on its own', async () => {
  // a lone signal must not reach the review threshold; only a combination does.
  // This is the false-positive guard: one odd thing about a real customer
  // should never stop their order.
  const solo = [
    [{ user: { ...established, mobileVerifiedAt: undefined } }, {}],
    [{}, { failedPayments: 9 }],
    [{}, { networkAccounts: ['a', 'b', 'c', 'd', 'e'] }],
    [{}, { deviceAccounts: ['a', 'b', 'c', 'd'] }],
    [{ itemQuantity: 30, items: [{ quantity: 30 }] }, {}],
    [{}, { returns: 9 }]
  ];
  for (const [over, stubs] of solo) {
    const { risk } = await assess({ ...over }, { successfulOrders: 4, averageAmount: 900_000, ...stubs });
    assert.ok(risk.score < orderRiskConfig.reviewThreshold,
      `a single signal held the order: ${risk.score} - ${risk.summary}`);
  }
});

/* ---------------------------------------------------------------------------
 * Configuration and containment
 * ------------------------------------------------------------------------- */
test('weights live in config and can be retuned without touching the logic', () => {
  const service = read('src/services/orderRisk.js');
  // no bare thresholds left in the scorer
  assert.doesNotMatch(service, /score >= 45/);
  assert.doesNotMatch(service, /weight: 24\b/);
  assert.match(service, /const \{ orderRiskConfig \} = require\('\.\.\/config\/orderRisk'\)/);
  assert.match(service, /config = orderRiskConfig/);
  // every weight the scorer uses is addressed through the config object
  for (const key of ['mobileUnverified', 'accountAgeHours', 'orderVelocity', 'networkAccounts',
    'deviceAccounts', 'failedPayments', 'amountSpike', 'firstOrderValue', 'bulkQuantity',
    'discountRatio', 'returnHistory', 'postalCodeInvalid']) {
    assert.ok(service.includes(`weights.${key}`), `${key} is not read from config`);
    assert.ok(Object.prototype.hasOwnProperty.call(DEFAULTS.weights, key), `${key} missing from defaults`);
  }
});

test('an override retunes the scorer, and a broken one is ignored', async () => {
  const scenario = (config) => assessOrderRisk({
    ...models({ failedPayments: 6, recentOrders: 4, networkAccounts: ['a', 'b', 'c'] }),
    user: { _id: 'u3', createdAt: new Date(Date.now() - HOUR) },
    amount: 20_000_000, itemQuantity: 10, items: [{ quantity: 10 }], discountTotal: 0,
    address: goodAddress, req, config
  });

  const { risk: held } = await scenario(DEFAULTS);
  assert.equal(held.reviewStatus, 'pending', 'this scenario should be held by default');

  // move the line above whatever it scored: the same order must stop being held
  const lenient = deepMerge(DEFAULTS, { reviewThreshold: held.score + 1 });
  const { risk: passed } = await scenario(lenient);
  assert.equal(passed.score, held.score, 'the score should not depend on the threshold');
  assert.equal(passed.reviewStatus, 'clear', 'a raised threshold was not respected');
  assert.equal(passed.fulfillmentHold, false);

  // And a reweighted signal actually changes the score. Measured on an order
  // that is not already at the 100 ceiling, where removing a weight would be
  // invisible.
  const milder = (config) => assessOrderRisk({
    ...models({ failedPayments: 4 }),
    user: established, amount: 900_000, itemQuantity: 1, items: [{ quantity: 1 }],
    discountTotal: 0, address: goodAddress, req, config
  });
  const { risk: before } = await milder(DEFAULTS);
  assert.ok(before.score > 0 && before.score < 100, `expected an uncapped score, got ${before.score}`);
  const cheaper = deepMerge(DEFAULTS, { weights: { failedPayments: { free: 1, perAttempt: 0, max: 0 } } });
  const { risk: after } = await milder(cheaper);
  assert.ok(after.score < before.score, `reweighting did not change the score (${before.score} -> ${after.score})`);

  // a malformed override must never take scoring down
  const original = process.env.ORDER_RISK_WEIGHTS;
  try {
    process.env.ORDER_RISK_WEIGHTS = '{not json';
    delete require.cache[require.resolve('../src/config/orderRisk')];
    const reloaded = require('../src/config/orderRisk');
    assert.equal(reloaded.orderRiskConfig.reviewThreshold, DEFAULTS.reviewThreshold);
  } finally {
    if (original === undefined) delete process.env.ORDER_RISK_WEIGHTS;
    else process.env.ORDER_RISK_WEIGHTS = original;
    delete require.cache[require.resolve('../src/config/orderRisk')];
  }
});

test('a database hiccup degrades the score rather than failing the checkout', async () => {
  const broken = models();
  broken.Payment.countDocuments = async () => { throw new Error('mongo down'); };
  broken.ReturnRequest.countDocuments = async () => { throw new Error('mongo down'); };
  const { risk } = await assessOrderRisk({
    ...broken, user: established, amount: 900_000, itemQuantity: 1, items: [{ quantity: 1 }],
    discountTotal: 0, address: goodAddress, req
  });
  assert.ok(Number.isFinite(risk.score));
  assert.equal(risk.reviewStatus, 'clear');
});

test('scoring never reaches the browser', () => {
  const api = read('src/routes/api.js');
  // the risk block is written onto the order server-side and the storefront
  // order payloads never select it
  assert.match(api, /risk: riskEvaluation\.risk/);
  const clients = ['src/client/ad1368115c7c3ae4.js', 'src/client/680f87f2ec7473c2.js', 'src/client/aefbe585773be8e3.js'];
  for (const file of clients) {
    assert.doesNotMatch(read(file), /risk\.score|riskScore|risk\.reasons/, `${file} exposes risk scoring`);
  }
});
