const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const frontendRenderer = require('../src/services/frontendRenderer');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const api = read('src/routes/api.js');
const panelClient = read('src/client/680f87f2ec7473c2.js');
const models = read('src/models/index.js');

/**
 * Pull a top-level function out of the route file and run it for real.
 *
 * These rules are worth executing rather than pattern-matching: "may this
 * person rate this product" and "what is this product's average" are the whole
 * feature, and a regex over the source proves neither.
 */
function extract(name, source = api) {
  const start = source.indexOf(`async function ${name}(`);
  assert.notEqual(start, -1, `${name} not found`);
  let depth = 0;
  for (let i = source.indexOf('{', start); i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1);
  }
  throw new Error(`${name} is unbalanced`);
}

const oid = (n) => String(n).padStart(24, '0');

// The helpers run inside a vm realm, so the objects they return carry that
// realm's Object.prototype and strict deepEqual refuses them on identity alone.
// Copying into this realm compares the values, which is what is under test.
const plain = (value) => ({ ...value });

/**
 * Just enough of Mongoose for these two helpers: a chainable find that honours
 * the filters they actually use, and an aggregate that understands the one
 * $match/$group pipeline they run.
 */
function makeDatabase({ orders = [], reviews = [] } = {}) {
  const products = new Map();

  const matchesOrder = (order, filter) => {
    if (String(order.user) !== String(filter.user)) return false;
    if (filter.paymentStatus && order.paymentStatus !== filter.paymentStatus) return false;
    if (filter.status && order.status !== filter.status) return false;
    const wanted = filter['items.product'];
    if (wanted && !(order.items || []).some((item) => String(item.product) === String(wanted))) return false;
    if (filter.deletedAt && order.deletedAt) return false;
    return true;
  };

  const chain = (value) => ({
    select: () => chain(value),
    sort: () => chain(value),
    lean: () => Promise.resolve(value),
    then: (resolve) => Promise.resolve(value).then(resolve)
  });

  return {
    products,
    Order: {
      findOne: (filter) => chain(orders.find((order) => matchesOrder(order, filter)) || null),
      find: (filter) => {
        const ids = (filter.user?.$in || []).map(String);
        return chain(orders.filter((order) => ids.includes(String(order.user)) && matchesOrder(order, { ...filter, user: order.user })));
      }
    },
    Review: {
      aggregate: async (pipeline) => {
        const match = pipeline.find((stage) => stage.$match)?.$match || {};
        const kept = reviews.filter((review) => {
          if (String(review.product) !== String(match.product)) return false;
          if (match.status && review.status !== match.status) return false;
          const bounds = match.rating;
          if (bounds) {
            const rating = Number(review.rating);
            if (!Number.isFinite(rating)) return false;
            if (bounds.$gte !== undefined && !(rating >= bounds.$gte)) return false;
            if (bounds.$lte !== undefined && !(rating <= bounds.$lte)) return false;
          }
          return true;
        });
        if (!kept.length) return [];
        return [{ _id: null, count: kept.length, average: kept.reduce((sum, r) => sum + Number(r.rating), 0) / kept.length }];
      }
    },
    Product: {
      updateOne: async (filter, update) => { products.set(String(filter._id), update.$set); return { modifiedCount: 1 }; }
    }
  };
}

function loadHelpers(db) {
  const context = {
    mongoose: {
      isValidObjectId: (value) => /^[0-9a-fA-F]{24}$/.test(String(value)),
      // Called with `new`, so it has to be a real constructor whose instances
      // stringify back to the id -- a function returning a primitive would be
      // discarded by `new` and the $match would compare against an object.
      Types: { ObjectId: class ObjectId { constructor(value) { this.value = String(value); } toString() { return this.value; } } }
    },
    Order: db.Order,
    Review: db.Review,
    Product: db.Product,
    Math,
    Number,
    String,
    Promise
  };
  vm.createContext(context);
  vm.runInContext(`${extract('deliveredOrderForProduct')}\n${extract('recomputeProductRating')}`, context);
  return context;
}

/* ============ 1. who may rate: delivery, not payment ==================== */

const PRODUCT = oid(1);
const OTHER_PRODUCT = oid(2);
const BUYER = oid(10);

test('someone who never bought the product cannot rate it', async () => {
  const db = makeDatabase({
    orders: [
      // A delivered order -- but for a different perfume.
      { _id: oid(90), user: BUYER, paymentStatus: 'success', status: 'delivered', items: [{ product: OTHER_PRODUCT }] }
    ]
  });
  const { deliveredOrderForProduct } = loadHelpers(db);
  assert.equal(await deliveredOrderForProduct(BUYER, PRODUCT), null);
});

test('someone who bought it but has not received it yet cannot rate it', async () => {
  const stages = ['pending', 'paid', 'processing', 'shipped'];
  for (const status of stages) {
    const db = makeDatabase({
      orders: [{ _id: oid(91), user: BUYER, paymentStatus: 'success', status, items: [{ product: PRODUCT }] }]
    });
    const { deliveredOrderForProduct } = loadHelpers(db);
    assert.equal(
      await deliveredOrderForProduct(BUYER, PRODUCT), null,
      `an order at «${status}» must not entitle anyone to rate`
    );
  }
});

test('someone whose order really arrived can rate it', async () => {
  const db = makeDatabase({
    orders: [{ _id: oid(92), user: BUYER, paymentStatus: 'success', status: 'delivered', items: [{ product: PRODUCT }] }]
  });
  const { deliveredOrderForProduct } = loadHelpers(db);
  const order = await deliveredOrderForProduct(BUYER, PRODUCT);
  assert.ok(order, 'a delivered order must entitle the buyer to rate');
  // The order comes back so the review can record which purchase backs it.
  assert.equal(String(order._id), oid(92));
});

test('an unpaid or deleted order never counts, however it is labelled', async () => {
  const unpaid = makeDatabase({
    orders: [{ _id: oid(93), user: BUYER, paymentStatus: 'failed', status: 'delivered', items: [{ product: PRODUCT }] }]
  });
  assert.equal(await loadHelpers(unpaid).deliveredOrderForProduct(BUYER, PRODUCT), null);

  const removed = makeDatabase({
    orders: [{ _id: oid(94), user: BUYER, paymentStatus: 'success', status: 'delivered', deletedAt: new Date(), items: [{ product: PRODUCT }] }]
  });
  assert.equal(await loadHelpers(removed).deliveredOrderForProduct(BUYER, PRODUCT), null);
});

test('another customer delivered order does not entitle this one', async () => {
  const db = makeDatabase({
    orders: [{ _id: oid(95), user: oid(11), paymentStatus: 'success', status: 'delivered', items: [{ product: PRODUCT }] }]
  });
  assert.equal(await loadHelpers(db).deliveredOrderForProduct(BUYER, PRODUCT), null);
});

test('a malformed product id is refused rather than queried', async () => {
  const db = makeDatabase({ orders: [] });
  assert.equal(await loadHelpers(db).deliveredOrderForProduct(BUYER, 'not-an-id'), null);
});

/* ============ both write routes enforce it, through the one helper ====== */

test('one route writes a review, and it checks delivery through the shared helper', () => {
  const productRoute = api.slice(api.indexOf("router.post('/products/:id/reviews'"), api.indexOf("router.post('/products/:id/discussions'"));
  assert.match(productRoute, /const order = await deliveredOrderForProduct\(req\.session\.user\.id, req\.params\.id\)/);
  assert.match(productRoute, /if \(!order\) throw new AppError\(REVIEW_NOT_DELIVERED, 403\)/);
  // The weaker payment-only test this route used to run is gone.
  assert.doesNotMatch(productRoute, /Order\.exists\(\{ user: req\.session\.user\.id, paymentStatus: 'success'/);

  // POST /orders/:id/feedback is gone. It upserted the SAME (user, product)
  // review row as the route above, so whichever form a customer filled in last
  // silently replaced the other one's answers.
  assert.doesNotMatch(api, /router\.post\('\/orders\/:id\/feedback'/);
  assert.equal((api.match(/Review\.findOneAndUpdate\(/g) || []).length, 1, 'exactly one write path into a review');

  // One message, one rule.
  assert.equal((api.match(/const REVIEW_NOT_DELIVERED = /g) || []).length, 1);
  assert.match(api, /ثبت نظر فقط برای کالایی ممکن است که خریده‌اید و آن را تحویل گرفته‌اید/);
});

test('a second purchase updates the existing review instead of adding another', () => {
  // Upsert keyed on (user, product): there is at most one review per account
  // per product, editable rather than duplicable.
  const productRoute = api.slice(api.indexOf("router.post('/products/:id/reviews'"), api.indexOf("router.post('/products/:id/discussions'"));
  assert.match(productRoute, /Review\.findOneAndUpdate\(\s*\{ user: req\.session\.user\.id, product: req\.params\.id \}/);
  assert.match(productRoute, /\{ upsert: true, new: true, runValidators: true \}/);
  // An edit publishes straight away like the first write -- there is no longer
  // a state a review can be in other than published.
  assert.doesNotMatch(productRoute, /status:/);
  // The database enforces the pairing too, so even a race between two requests
  // cannot leave one account with two reviews of the same product.
  assert.match(models, /Review\.index\(\{ user: 1, product: 1 \}, \{ unique: true \}\);/);
});

/* ============ 4. the average ============================================ */

test('every review counts toward the average, to one decimal', async () => {
  const db = makeDatabase({
    reviews: [
      { product: PRODUCT, rating: 5 },
      { product: PRODUCT, rating: 4 },
      { product: PRODUCT, rating: 3 },
      // A different product entirely.
      { product: OTHER_PRODUCT, rating: 1 }
    ]
  });
  const { recomputeProductRating } = loadHelpers(db);
  const result = await recomputeProductRating(PRODUCT);
  assert.deepEqual(plain(result), { ratingAverage: 4, ratingCount: 3 });
  assert.deepEqual(plain(db.products.get(PRODUCT)), { ratingAverage: 4, ratingCount: 3 });
});

test('the average no longer waits on anyone to approve it', async () => {
  // The old pipeline filtered on status: 'approved', so a product's average
  // lagged behind its own reviews for as long as nobody pressed the button.
  // Rows still carrying a legacy status are counted like any other.
  const db = makeDatabase({
    reviews: [
      { product: PRODUCT, rating: 5, status: 'pending' },
      { product: PRODUCT, rating: 3, status: 'approved' }
    ]
  });
  assert.deepEqual(plain(await loadHelpers(db).recomputeProductRating(PRODUCT)), { ratingAverage: 4, ratingCount: 2 });
  // The $match that used to carry it now matches on the product and a sane
  // rating and nothing else. (A bare /status: 'approved'/ over the file would
  // also hit the comment explaining the removal, which is not the thing being
  // asserted.)
  const pipeline = api.slice(api.indexOf('async function recomputeProductRating('), api.indexOf("router.post('/products/:id/reviews'"));
  assert.doesNotMatch(pipeline, /status:/);
  assert.match(pipeline, /\$match: \{\s*product: new mongoose\.Types\.ObjectId\(String\(productId\)\),\s*rating: \{ \$gte: 1, \$lte: 5 \}\s*\}/);
});

test('an average that is not a whole number is rounded to one decimal', async () => {
  const db = makeDatabase({
    reviews: [
      { product: PRODUCT, rating: 5 },
      { product: PRODUCT, rating: 4 }
    ]
  });
  assert.deepEqual(plain(await loadHelpers(db).recomputeProductRating(PRODUCT)), { ratingAverage: 4.5, ratingCount: 2 });

  const thirds = makeDatabase({
    reviews: [
      { product: PRODUCT, rating: 5 },
      { product: PRODUCT, rating: 4 },
      { product: PRODUCT, rating: 4 }
    ]
  });
  // 4.333... stored as 4.3, so the number on the page and the number in the
  // database are the same number.
  assert.deepEqual(plain(await loadHelpers(thirds).recomputeProductRating(PRODUCT)), { ratingAverage: 4.3, ratingCount: 3 });
});

test('a product nobody has reviewed reports zero rather than a stale figure', async () => {
  const db = makeDatabase({ reviews: [{ product: OTHER_PRODUCT, rating: 5 }] });
  assert.deepEqual(plain(await loadHelpers(db).recomputeProductRating(PRODUCT)), { ratingAverage: 0, ratingCount: 0 });
});

test('reviews written before the rating field are skipped, not counted as zero', async () => {
  const db = makeDatabase({
    reviews: [
      { product: PRODUCT, rating: 4 },
      // Rows predating the numeric rating: unrated, and they must not drag the
      // average down or inflate the count.
      { product: PRODUCT },
      { product: PRODUCT, rating: null },
      { product: PRODUCT, rating: 0 }
    ]
  });
  assert.deepEqual(plain(await loadHelpers(db).recomputeProductRating(PRODUCT)), { ratingAverage: 4, ratingCount: 1 });
});

test('there is no approval step left to gate a review on', () => {
  // The route, the schema field, and the filters that read it are all gone.
  assert.doesNotMatch(api, /router\.patch\('\/admin\/reviews\/:id\/approve'/);
  assert.doesNotMatch(api, /review\.approve/);
  assert.doesNotMatch(models, /status: \{ type: String, enum: \['pending', 'approved', 'rejected'\]/);
  assert.match(api, /Review\.find\(\{ product: product\._id \}\)/);

  // Product QUESTIONS are a different workflow on a different model, and keep
  // their moderation: this removal was scoped to reviews only.
  assert.match(models, /status: \{ type: String, enum: \['pending', 'answered', 'rejected', 'published'\], default: 'published' \}/);
  assert.match(models, /removedByAdmin: \{ type: Boolean, default: false \}/);
  assert.match(api, /ProductQuestion\.find\(\{ product: productId, status: \{ \$ne: 'rejected' \} \}\)/);

  // Automated protection is not what was removed: the write still goes through
  // sanitizeObject, and every non-GET route through the write limiter.
  assert.match(api, /comment: String\(sanitizeObject\(req\.body\)\.comment \|\| ''\)\.slice\(0, 1200\)/);
  assert.match(api, /return writeLimiter\(req, res, \(\) => mutationPacingLimiter\(req, res, next\)\)/);
});

test('every path that changes a review recomputes the average', () => {
  // Writing one, editing one from the generic admin form, and deleting one.
  assert.equal((api.match(/await recomputeProductRating\(/g) || []).length, 3, 'one call site is missing');
  assert.match(api, /router\.post\('\/products\/:id\/reviews'[\s\S]{0,1600}?await recomputeProductRating\(req\.params\.id\)/);
  assert.match(api, /if \(name === 'reviews' && item\?\.product\) await recomputeProductRating\(item\.product\)/);
  assert.match(api, /if \(name === 'reviews' && deletedItem\.product\) await recomputeProductRating\(deletedItem\.product\)/);
});

/* ============ 3. the «خریدار» badge ===================================== */

test('the badge is established from orders, not assumed from the review existing', () => {
  const route = api.slice(api.indexOf("router.get('/products/:slug'"), api.indexOf("router.post('/products/:id/reviews'"));
  // One indexed query for the page, resolved against the orders collection.
  assert.match(route, /status: 'delivered',\s*'items\.product': product\._id/);
  assert.match(route, /verifiedBuyer: verifiedBuyers\.has\(String\(row\.user\?\._id \|\| ''\)\)/);
  // It is not simply set true for every row.
  assert.doesNotMatch(route, /verifiedBuyer: true/);
});

test('the badge renders for a verified reviewer and not for an unverified one', () => {
  const html = frontendRenderer.renderProductReviews([
    { _id: 'r1', user: { _id: 'u1', fullName: 'بهداد' }, rating: 5, comment: 'خوب بود', verifiedBuyer: true },
    { _id: 'r2', user: { _id: 'u2', fullName: 'مریم' }, rating: 4, comment: 'خوب', verifiedBuyer: false }
  ], {});
  assert.equal((html.match(/review-verified/g) || []).length, 1);
  assert.match(html, /خریدار/);
  // Small and understated: a tick and one word, no loud wording.
  assert.match(html, /<svg viewBox="0 0 24 24"[^>]*><path d="m5 12\.5 4\.5 4\.5L19 7\.5"/);
});

test('review content is escaped, and the existing protection is not relaxed', () => {
  const html = frontendRenderer.renderProductReviews([{
    _id: 'r1',
    user: { _id: 'u1', fullName: '<img src=x onerror=alert(1)>' },
    rating: 5,
    comment: '<script>alert(2)</script>',
    adminReply: '<b onmouseover=alert(3)>hi</b>',
    verifiedBuyer: true
  }], {});
  // What matters is that no tag is ever formed: the angle brackets are entities,
  // so `onerror=` survives only as visible text inside an escaped string and is
  // never parsed as an attribute. Asserting the substring is absent would be
  // asserting the wrong thing.
  assert.doesNotMatch(html, /<script/);
  assert.doesNotMatch(html, /<img/);
  assert.doesNotMatch(html, /<b onmouseover/);
  assert.match(html, /&lt;script&gt;alert\(2\)&lt;\/script&gt;/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /&lt;b onmouseover=alert\(3\)&gt;/);
  // The server also runs user text through the shared xss() sanitiser on write.
  assert.match(api, /comment: String\(sanitizeObject\(req\.body\)\.comment \|\| ''\)\.slice\(0, 1200\)/);
});

/* ============ 4. the rating is actually shown ========================== */

test('the average appears on the card and on the product page', () => {
  const product = { _id: 'p1', slug: 's', title: 'عطر', price: 100000, stock: 3, variants: [], ratingAverage: 4.5, ratingCount: 12, specifications: [] };
  // The card says it in its shortest form: one star and the bare number.
  const card = frontendRenderer.productCard(product, {});
  assert.match(card, /product-card-rating/);
  assert.match(card, /product-card-star/);
  assert.match(card, /<b>۴٫۵<\/b>/);
  // No unit, no count, no five-star row -- those belong to the page.
  assert.doesNotMatch(card, /از ۵/);
  assert.doesNotMatch(card, /۱۲ نظر/);
  assert.doesNotMatch(card, /rating-stars/);

  const page = frontendRenderer.renderProductDetail({ product, reviews: [], discussions: [], related: [] }, {});
  assert.match(page, /rating-summary/);
  assert.match(page, /۱۲ نظر/);
  assert.match(page, /id="productReviews"/);
});

test('an unrated product says so on the page and shows nothing at all on the card', () => {
  const product = { _id: 'p2', slug: 's2', title: 'عطر', price: 1000, stock: 1, variants: [], specifications: [] };
  // Omitted entirely -- no star, no zero, and no reserved gap either.
  const unrated = frontendRenderer.productCard(product, {});
  assert.doesNotMatch(unrated, /product-card-rating/);
  assert.doesNotMatch(unrated, /product-card-star/);
  assert.match(frontendRenderer.ratingSummary(product), /هنوز امتیازی برای این محصول ثبت نشده است/);
});

test('the card reads its rating from the unified review system and nothing else', () => {
  // recomputeProductRating is the only thing that writes either field, and it
  // reads the Review collection. Everything else named here sorts by them.
  assert.equal((api.match(/\$set: \{ ratingAverage, ratingCount \}/g) || []).length, 1);
  assert.doesNotMatch(read('src/client/93a41de00e82f453.js'), /ratingAverage/);

  // The card draws exactly those two fields: the average as the number it
  // shows, and the count only as the switch deciding whether to show anything.
  const rated = frontendRenderer.productCard(
    { _id: 'p1', slug: 's', title: 'عطر', price: 1000, stock: 2, variants: [], specifications: [], ratingAverage: 4.5, ratingCount: 12 }, {}
  );
  assert.match(rated, /<b>۴٫۵<\/b>/);
  assert.doesNotMatch(rated, /۱۲/);
  const unrated = frontendRenderer.productCard(
    { _id: 'p2', slug: 's2', title: 'عطر', price: 1000, stock: 2, variants: [], specifications: [] }, {}
  );
  assert.doesNotMatch(unrated, /product-card-rating/);
});

test('half a star is drawn as half a star', () => {
  assert.equal((frontendRenderer.starIcons(4.5).match(/is-full/g) || []).length, 4);
  assert.equal((frontendRenderer.starIcons(4.5).match(/is-half/g) || []).length, 1);
  assert.equal((frontendRenderer.starIcons(5).match(/is-full/g) || []).length, 5);
  assert.equal((frontendRenderer.starIcons(0).match(/is-empty/g) || []).length, 5);
  // 4.3 rounds to the nearest half, which is 4.5.
  assert.equal((frontendRenderer.starIcons(4.3).match(/is-half/g) || []).length, 1);
});

/* ============ 2. the form, and the way in to it ======================== */

test('the form is offered only to someone the server says may use it', () => {
  // Absent, not disabled. A greyed-out star row is an invitation the page then
  // refuses, and that refusal would be the first thing a visitor learns about
  // reviewing here.
  const locked = frontendRenderer.renderReviewForm({ product: { _id: 'p1' }, canReview: false });
  assert.doesNotMatch(locked, /data-review-form/);
  assert.doesNotMatch(locked, /name="rating"/);
  assert.doesNotMatch(locked, /<input/);
  assert.doesNotMatch(locked, /disabled/);
  assert.match(locked, /ثبت نظر برای این محصول پس از تحویل سفارش شما فعال می‌شود/);

  const open = frontendRenderer.renderReviewForm({ product: { _id: 'p1' }, canReview: true });
  assert.match(open, /data-review-form/);
  assert.match(open, /name="rating"/);
  assert.match(open, /name="comment"/);
  assert.equal((open.match(/type="radio"/g) || []).length, 5, 'a five-star selector');
  // The comment is optional; only the rating is required.
  assert.doesNotMatch(open, /<textarea[^>]*required/);

  // An existing review comes back pre-filled. It is already public, so it says
  // it will be replaced rather than that it is waiting to be read.
  const mine = frontendRenderer.renderReviewForm({ product: { _id: 'p1' }, canReview: true, myReview: { rating: 4, comment: 'قبلی' } });
  assert.match(mine, /value="4" checked/);
  assert.match(mine, /data-rating="4"/);
  assert.match(mine, /اگر دوباره ثبت کنید، جایگزین می‌شود/);
  assert.match(mine, /به‌روزرسانی نظر/);
  assert.doesNotMatch(mine, /در انتظار بررسی/);
});

test('the rating form and the question thread are one section, not two', () => {
  const page = frontendRenderer.renderProductDetail({
    product: { _id: 'p1', title: 'عطر', price: 1000, ratingAverage: 4.5, ratingCount: 12, specifications: [] },
    reviews: [{ _id: 'r1', rating: 5, comment: 'عالی', user: { fullName: 'سارا' }, verifiedBuyer: true }],
    discussions: [], related: [], canReview: true
  }, {});
  // One card, headed «نظرات و پرسش‌ها», holding the rating form, the reviews
  // and the question thread in that order.
  assert.equal((page.match(/نظرات و پرسش‌ها/g) || []).length, 1);
  assert.doesNotMatch(page, /امتیاز و نظرها/);
  assert.equal((page.match(/id="productReviews"/g) || []).length, 1);
  const section = page.slice(page.indexOf('id="productReviews"'));
  const order = ['review-overview', 'data-review-form', 'review-list', 'qa-layout', 'id="discussionForm"'].map((token) => section.indexOf(token));
  assert.ok(order.every((index) => index > -1), 'every part of the merged section is present');
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'and they appear in that order');

  // The read-only aggregate still sits up beside the price, which is where
  // someone deciding whether to keep reading wants it.
  const head = page.slice(0, page.indexOf('id="productReviews"'));
  assert.match(head, /rating-summary--compact/);
  assert.doesNotMatch(head, /data-review-form/);
});

test('each review shows its own rating beside the «خریدار» badge', () => {
  const html = frontendRenderer.renderProductReviews([
    { _id: 'r1', rating: 4, comment: 'خوب بود', user: { fullName: 'سارا' }, verifiedBuyer: true }
  ], {});
  const credentials = html.slice(html.indexOf('review-credentials'), html.indexOf('</header>'));
  // The badge and the stars are one statement and sit together.
  assert.match(credentials, /review-verified/);
  assert.match(credentials, /خریدار/);
  assert.match(credentials, /class="rating-stars review-stars"/);
  assert.equal((credentials.match(/class="rating-star /g) || []).length, 5);
  assert.equal((credentials.match(/is-full/g) || []).length, 4);
  assert.match(credentials, /<small aria-hidden="true">۴ از ۵<\/small>/);
  assert.match(credentials, /aria-label="۴ از ۵"/);

  // An unverified reviewer still shows their rating, just without the badge.
  const unverified = frontendRenderer.renderProductReviews([
    { _id: 'r2', rating: 2, user: { fullName: 'رضا' }, verifiedBuyer: false }
  ], {});
  assert.doesNotMatch(unverified, /review-verified/);
  assert.match(unverified, /<small aria-hidden="true">۲ از ۵<\/small>/);
});

test('confirming delivery offers the review step, and the order keeps offering it', () => {
  // Offered at the moment the parcel is confirmed...
  const confirm = panelClient.slice(panelClient.indexOf("$$('[data-confirm-delivery]')"), panelClient.indexOf("$$('[data-reorder]')"));
  assert.match(confirm, /openOrderReviewFlow\(delivered, \{ afterDelivery: true \}\)/);
  // ...and still reachable afterwards from the delivered order itself, from
  // ONE button. «ثبت امتیاز» and «ثبت تجربه رایحه» were two buttons onto two
  // forms that wrote the same row.
  assert.match(panelClient, /data-order-review="\$\{order\._id\}">ثبت نظر</);
  assert.doesNotMatch(panelClient, /data-order-feedback="/);
  // The label, not the word: a comment in the file explains why the button and
  // its popup were removed, and that comment names them.
  assert.doesNotMatch(panelClient, />ثبت تجربه رایحه</);
  assert.doesNotMatch(panelClient, /function openOrderFeedback\(/);
  assert.equal((panelClient.match(/data-order-review=/g) || []).length, 1);
  assert.match(panelClient, /\$\$\('\[data-order-review\]'\)\.forEach/);

  const flow = panelClient.slice(panelClient.indexOf('function openOrderReviewFlow('), panelClient.indexOf('async function renderAccountSettingsPanel('));
  // One product goes straight to the stars; several are chosen from first.
  assert.match(flow, /if \(products\.length === 1\) rater\(products\[0\]\);\s*else chooser\(\);/);
  // The same perfume twice in one order is one thing to review.
  assert.match(flow, /if \(seen\.has\(id\)\) continue;/);
  // Rating required, comment optional -- one form, both fields.
  assert.match(flow, /name="rating"/);
  assert.match(flow, /name="comment"/);
  assert.doesNotMatch(flow, /name="scentFit"/);
  assert.doesNotMatch(flow, /name="longevityRating"/);
  // Skippable from every screen, including the confirmation.
  assert.equal((flow.match(/data-review-skip/g) || []).length, 4);
  assert.match(flow, /بعداً/);
  assert.match(flow, /if \(event\.target\.closest\('\[data-review-skip\]'\)\) modal\.closeFlow\(\);/);
  // And it confirms rather than just vanishing.
  assert.match(flow, /نظر شما ثبت شد/);
});

test('the sheet names the rating it is about to submit, and calms down on request', () => {
  const styles = read('src/styles/d4f1c9a7e625308b.css');
  // A word under the stars, because on a phone the thumb covers the stars at
  // the moment of choosing.
  assert.match(panelClient, /const REVIEW_RATING_WORDS = \[/);
  assert.match(panelClient, /عالی بود/);
  assert.match(panelClient, /if \(word\) word\.textContent = REVIEW_RATING_WORDS\[rating\] \|\| REVIEW_RATING_WORDS\[0\];/);
  assert.match(panelClient, /aria-live="polite">ستاره‌ها را لمس کنید/);

  // The lift on a chosen star, and the promise to hold still for anyone who
  // asked their system for less movement.
  assert.match(styles, /\.review-star-row--large\[data-rating="5"\] \.review-star-option:nth-child\(-n\+5\) \.rating-star \{[\s\S]{0,80}?transform: translateY\(-2px\) scale\(1\.14\);/);
  assert.match(styles, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]{0,400}?\.review-star-row--large \.rating-star \{ transition: none; \}/);
  assert.match(styles, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]{0,700}?\.review-star-row--large\[data-rating="5"\] \.review-star-option:nth-child\(-n\+5\) \.rating-star \{ transform: none; \}/);
  // A target big enough to hit without aiming.
  assert.match(styles, /\.review-star-row--large \.review-star-option \{[\s\S]{0,120}?min-height: clamp\(46px, 13vw, 58px\);/);
});

test('the star picker stays in step with the radios that actually submit', () => {
  const stars = panelClient.slice(panelClient.indexOf('function bindReviewStars('), panelClient.indexOf('async function submitProductReview('));
  // Hovering previews, leaving restores what is really selected.
  assert.match(stars, /row\.addEventListener\('pointerover'/);
  assert.match(stars, /row\.addEventListener\('pointerleave', \(\) => paintReviewStars\(row, chosen\(\)\)\)/);
  assert.match(stars, /row\.addEventListener\('change', \(\) => paintReviewStars\(row, chosen\(\)\)\)/);
  // Bound once per row.
  assert.match(stars, /if \(row\.dataset\.starsBound === 'true'\) return;/);

  // The fill is driven by the row's own state rather than a selector trick, so
  // it cannot depend on :has() support.
  const styles = read('src/styles/d4f1c9a7e625308b.css');
  assert.match(styles, /\.review-star-row\[data-rating="3"\] \.review-star-option:nth-child\(-n\+3\) \.rating-star::after/);
  // All five thresholds are covered, not just the one spot-checked above.
  for (const value of [1, 2, 3, 4, 5]) {
    assert.ok(
      styles.includes(`.review-star-row[data-rating="${value}"] .review-star-option:nth-child(-n+${value}) .rating-star::after`),
      `the ${value}-star fill rule is missing`
    );
  }
  assert.doesNotMatch(styles, /\.review-star-option:has\(/);
  // Real radios underneath, merely made invisible.
  assert.match(styles, /\.review-star-option input \{[\s\S]*?opacity: 0;/);
  // And a target big enough for a thumb.
  assert.match(styles, /\.review-star-option \{[\s\S]*?min-height: 42px;/);
});

test('submitting a rating clears the cached average it just changed', () => {
  const submit = panelClient.slice(panelClient.indexOf('async function submitProductReview('), panelClient.indexOf('function openOrderReviewFlow('));
  assert.match(submit, /api\(`\/products\/\$\{encodeURIComponent\(productId\)\}\/reviews`/);
  assert.match(submit, /method: 'POST'/);
  // Both paths that submit a rating clear it: the inline form on the product
  // page and the sheet the order panel opens. (Counted within the review code
  // rather than across the file -- the flash-sale countdown clears the same tag
  // when an offer runs out, which is a different feature doing the same thing.)
  const reviewCode = panelClient.slice(panelClient.indexOf('function bindProductReviewForm('), panelClient.indexOf('async function renderAccountSettingsPanel('));
  assert.equal((reviewCode.match(/invalidateApiCache\(\['catalog'\]\)/g) || []).length, 2);
});
