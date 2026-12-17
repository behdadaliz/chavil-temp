const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const { stockMovement, VARIANT_ID } = require('../src/services/stockMovement');

/* ---------------------------------------------------------------------------
 * A very small stand-in for the parts of MongoDB this code depends on.
 *
 * It exists to test the one property that matters: an update whose filter
 * carries the stock condition is applied as a single indivisible step, so two
 * callers racing for the last unit cannot both succeed. The check and the write
 * happen in one synchronous block here, which is the same guarantee the server
 * gives for a single-document update.
 *
 * It implements only what the movements use: $elemMatch with $gte, top-level
 * $gte, $inc, and arrayFilters identifiers.
 * ------------------------------------------------------------------------- */
class FakeProducts {
  constructor(docs) {
    this.docs = JSON.parse(JSON.stringify(docs));
    this.updates = 0;
  }

  #matches(doc, filter) {
    for (const [key, condition] of Object.entries(filter)) {
      if (key === '_id') { if (doc._id !== condition) return false; continue; }
      if (key === 'variants') {
        const elem = condition.$elemMatch;
        const found = (doc.variants || []).some((variant) => Object.entries(elem).every(([field, want]) => (
          want && typeof want === 'object' && '$gte' in want
            ? Number(variant[field]) >= want.$gte
            : variant[field] === want
        )));
        if (!found) return false;
        continue;
      }
      if (condition && typeof condition === 'object' && '$gte' in condition) {
        if (!(Number(doc[key]) >= condition.$gte)) return false;
        continue;
      }
      if (condition && typeof condition === 'object' && '$exists' in condition) {
        if ((doc[key] !== undefined) !== condition.$exists) return false;
        continue;
      }
      if (doc[key] !== condition) return false;
    }
    return true;
  }

  /** Atomic: the filter is evaluated and the update applied without yielding. */
  updateOne(filter, update, options = {}) {
    const doc = this.docs.find((entry) => this.#matches(entry, filter));
    if (!doc) return { modifiedCount: 0 };
    for (const [field, delta] of Object.entries(update.$inc || {})) {
      const arrayMatch = field.match(/^variants\.\$\[(\w+)\]\.(\w+)$/);
      if (arrayMatch) {
        const [, identifier, prop] = arrayMatch;
        const rule = (options.arrayFilters || []).find((f) => Object.keys(f)[0].startsWith(identifier + '.'));
        assert.ok(rule, `no arrayFilter supplied for identifier ${identifier}`);
        const [ruleKey, ruleValue] = Object.entries(rule)[0];
        const ruleProp = ruleKey.split('.')[1];
        const variant = doc.variants.find((entry) => entry[ruleProp] === ruleValue);
        assert.ok(variant, 'arrayFilter matched no variant');
        variant[prop] = Number(variant[prop]) + delta;
      } else {
        doc[field] = Number(doc[field] || 0) + delta;
      }
    }
    this.updates += 1;
    return { modifiedCount: 1 };
  }

  variant(id, sku) {
    return this.docs.find((d) => d._id === id).variants.find((v) => v.sku === sku);
  }

  product(id) {
    return this.docs.find((d) => d._id === id);
  }
}

const productWithVariants = () => ([{
  _id: 'p1',
  status: 'active',
  stock: 5,
  variants: [
    { sku: 'SOLD-OUT', stock: 0 },
    { sku: 'IN-STOCK', stock: 5 }
  ]
}]);

/* ---------------------------------------------------------------------------
 * The bug this replaces
 * ------------------------------------------------------------------------- */
test('a decrement lands on the variant that was actually checked', () => {
  const db = new FakeProducts(productWithVariants());
  // one unit of the SOLD OUT variant
  const movement = stockMovement({ product: 'p1', variantSku: 'SOLD-OUT', quantity: 1 }, -1);

  // the filter must not be satisfiable by a different variant's stock
  const result = db.updateOne(movement.filter, movement.update, movement.options);
  assert.equal(result.modifiedCount, 0, 'a sold-out variant was allowed to be reserved');
  assert.equal(db.variant('p1', 'SOLD-OUT').stock, 0);
  assert.equal(db.variant('p1', 'IN-STOCK').stock, 5, 'another variant was decremented instead');
});

test('the filter correlates sku and stock instead of testing them separately', () => {
  const movement = stockMovement({ product: 'p1', variantSku: 'A', quantity: 2 }, -1);
  // both conditions live inside one $elemMatch, so one element must satisfy both
  assert.deepEqual(movement.filter.variants, { $elemMatch: { sku: 'A', stock: { $gte: 2 } } });
  // and the update names its target rather than relying on the positional $
  assert.ok(!JSON.stringify(movement.update).includes('variants.$.'), 'still uses the ambiguous positional operator');
  assert.deepEqual(movement.options.arrayFilters, [{ [`${VARIANT_ID}.sku`]: 'A' }]);

  const api = read('src/routes/api.js');
  assert.doesNotMatch(api, /variants\.\$\.stock/, 'an ambiguous positional stock update remains');
});

/* ---------------------------------------------------------------------------
 * Concurrency
 * ------------------------------------------------------------------------- */
test('two shoppers racing for the last unit: exactly one wins', () => {
  const db = new FakeProducts([{ _id: 'p1', status: 'active', stock: 1, variants: [{ sku: 'A', stock: 1 }] }]);
  const line = { product: 'p1', variantSku: 'A', quantity: 1 };

  const first = db.updateOne(...Object.values(stockMovement(line, -1)));
  const second = db.updateOne(...Object.values(stockMovement(line, -1)));

  assert.equal(first.modifiedCount, 1);
  assert.equal(second.modifiedCount, 0, 'the last unit was sold twice');
  assert.equal(db.variant('p1', 'A').stock, 0);
});

test('a burst of shoppers can never take more than exists', () => {
  const STOCK = 3;
  const db = new FakeProducts([{ _id: 'p1', status: 'active', stock: STOCK, variants: [{ sku: 'A', stock: STOCK }] }]);
  const line = { product: 'p1', variantSku: 'A', quantity: 1 };

  let won = 0;
  for (let i = 0; i < 25; i++) {
    const movement = stockMovement(line, -1);
    if (db.updateOne(movement.filter, movement.update, movement.options).modifiedCount) won += 1;
  }
  assert.equal(won, STOCK, 'more units were handed out than existed');
  assert.equal(db.variant('p1', 'A').stock, 0);
  assert.ok(db.variant('p1', 'A').stock >= 0, 'stock went negative');
});

test('a multi-unit line is all-or-nothing', () => {
  const db = new FakeProducts([{ _id: 'p1', status: 'active', stock: 3, variants: [{ sku: 'A', stock: 3 }] }]);
  const tooMany = stockMovement({ product: 'p1', variantSku: 'A', quantity: 4 }, -1);
  assert.equal(db.updateOne(tooMany.filter, tooMany.update, tooMany.options).modifiedCount, 0);
  assert.equal(db.variant('p1', 'A').stock, 3, 'a partial decrement was applied');
});

/* ---------------------------------------------------------------------------
 * Release and conversion
 * ------------------------------------------------------------------------- */
test('a released reservation returns exactly what it took', () => {
  const db = new FakeProducts(productWithVariants());
  const line = { product: 'p1', variantSku: 'IN-STOCK', quantity: 2 };

  const take = stockMovement(line, -1);
  db.updateOne(take.filter, take.update, take.options);
  assert.equal(db.variant('p1', 'IN-STOCK').stock, 3);
  assert.equal(db.product('p1').stock, 3);

  const give = stockMovement(line, 1);
  db.updateOne(give.filter, give.update, give.options);
  assert.equal(db.variant('p1', 'IN-STOCK').stock, 5, 'stock leaked on release');
  assert.equal(db.product('p1').stock, 5);
});

test('a give-back is not blocked by the stock condition', () => {
  // the units are already ours to return, so the guard must not apply
  const give = stockMovement({ product: 'p1', variantSku: 'A', quantity: 2 }, 1);
  assert.deepEqual(give.filter.variants, { $elemMatch: { sku: 'A' } });
  assert.ok(!JSON.stringify(give.filter).includes('$gte'));
});

/* ---------------------------------------------------------------------------
 * The surrounding lifecycle, asserted on the source
 * ------------------------------------------------------------------------- */
const api = read('src/routes/api.js');

test('a live reservation is converted, not decremented a second time', () => {
  const apply = api.slice(api.indexOf('async function applySuccessfulOrderPayment('), api.indexOf('async function reserveOrderStock('));
  // stock already came out at reservation time, so success only records the sale
  assert.match(apply, /const hasLiveReservation = Boolean\(order\.stockReservedAt && !order\.stockReleasedAt\)/);
  assert.match(apply, /if \(hasLiveReservation\) \{[\s\S]*?\$inc: \{ soldCount: item\.quantity \}[\s\S]*?continue;/);
  // and without one it takes the stock, guarded
  assert.match(apply, /const movement = stockMovement\(item, -1\)/);
  assert.match(apply, /if \(!updated\.modifiedCount\) throw new AppError/);
});

test('releasing is an atomic claim, so stock cannot be returned twice', () => {
  const release = api.slice(api.indexOf('async function releaseWalletReservation('), api.indexOf("router.get('/checkout/prefill'"));
  // the order is claimed and marked released in one conditional update; a second
  // caller finds nothing to claim and restores nothing
  assert.match(release, /Order\.findOneAndUpdate\(\s*\{ _id: orderId, paymentStatus: 'pending', stockReservedAt: \{ \$exists: true \}, stockReleasedAt: \{ \$exists: false \} \}/);
  assert.match(release, /\$set: \{ stockReleasedAt: new Date\(\)/);
  assert.match(release, /if \(reservedOrder\) \{\s*await restoreReservedOrderStock/);
});

test('expiry survives a restart and only one worker sweeps', () => {
  // a timer alone would strand inventory across a restart; the sweep is a
  // database query over expiry timestamps, so it recovers whatever it finds
  assert.match(api, /stockReservationExpiresAt: \{ \$lte: new Date\(\) \}/);
  assert.match(api, /paymentStatus: 'pending',\s*stockReservedAt: \{ \$exists: true \},\s*stockReleasedAt: \{ \$exists: false \}/);
  // leased, so several instances do not sweep the same orders at once
  assert.match(api, /JobLock\.findOneAndUpdate\(\s*\{ key: 'checkout-reservation-sweep'/);
  assert.match(api, /lockUntil: \{ \$lte: now \}/);
  // and it runs on boot as well as on the interval
  assert.match(api, /runPaymentReservationSweep\(\)\.catch[\s\S]*?setInterval\(/);
  // the query is indexed
  assert.match(read('src/models/index.js'), /Order\.index\(\{ paymentStatus: 1, stockReservationExpiresAt: 1, stockReleasedAt: 1 \}\)/);
});

test('the sweep never releases stock the gateway says was paid for', () => {
  const sweep = api.slice(api.indexOf('async function runPaymentReservationSweep('), api.indexOf('function startPaymentReservationSweep('));
  // releasing on "the inquiry call did not error" cancelled orders the gateway
  // reported as PAID and gave their units away
  assert.match(sweep, /result\.inquiryOutcome === 'dead'/);
  assert.doesNotMatch(sweep, /!result\.inquiry\?\.error/);
  // a paid-but-unverified reservation is held and escalated instead
  assert.match(sweep, /result\.inquiryOutcome === 'settled'/);
  assert.match(sweep, /event: 'reservation\.paid-not-verified'/);
  // a verified payment is left alone entirely
  assert.match(sweep, /if \(result\.status === 'success'\) continue;/);
});

test('a failed or abandoned payment gives the units back', () => {
  // gateway refused to start
  assert.match(api, /releaseWalletReservation\(order\._id, 'gateway_start_failed'\)/);
  // the customer cancelled at the gateway
  assert.match(api, /releaseWalletReservation\(cancelled\.order, 'gateway_cancelled'\)/);
  // the hold ran out
  assert.match(api, /releaseWalletReservation\(order\._id, 'reservation_expired'\)/);
  // checkout itself blew up after reserving
  assert.match(api, /releaseWalletReservation\(order\._id, 'checkout_failed'\)/);
});

test('the storefront shows stock net of what is held', () => {
  // reservations decrement the real counter rather than living in a side table,
  // so every read of stock is already net of active holds
  const reserve = api.slice(api.indexOf('async function reserveOrderStock('), api.indexOf('async function restoreReservedOrderStock('));
  assert.match(reserve, /stockMovement\(item, -1\)/);
  // The card carries no stock figure any more -- it is a photo, a name, a price
  // and a rating -- so the read that proves this is the product page's, which
  // still sums the variants and says «موجود» or «ناموجود» from the total.
  const renderer = read('src/services/frontendRenderer.js');
  assert.match(renderer, /const totalStock = variants\.length \? variants\.reduce\(\(sum, item\) => sum \+ Number\(item\.stock \|\| 0\), 0\)/);
});
