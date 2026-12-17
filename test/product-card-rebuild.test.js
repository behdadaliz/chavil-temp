/**
 * The product card, final.
 *
 * Four things and nothing else: a photo, a name, a price, a rating. The card
 * carries no controls at all -- adding to the basket, choosing a volume and
 * saving to the wishlist happen on the product page -- and the whole card is
 * one link to that page.
 *
 * The pricing assertions run the real helpers. "Which price does this card
 * show, and is it the one the customer will be charged" is the whole of the
 * discount rule, and a regex over the source proves neither half.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const renderer = require('../src/services/frontendRenderer');
const { effectivePrice } = require('../src/utils/price');

const CARD_CSS = 'src/styles/d4f1c9a7e625308b.css';

const product = (over = {}) => ({
  _id: 'p1', slug: 'oud-royal', title: 'عطر عود رویال', thumbnail: '/oud.jpg',
  price: 1_000_000, stock: 8, variants: [], specifications: [], ...over
});

/** The card without the currency sprite, so assertions read the numbers. */
const plain = (html) => html
  .replace(/<span class="sr-only"[^>]*>[^<]*<\/span>/g, '')
  .replace(/<svg class="toman-mark"[\s\S]*?<\/svg>/g, '');

const shown = (html) => (plain(html).match(/class="price">([^<]*)</) || [])[1]?.trim();
const struck = (html) => (plain(html).match(/<del>([^<]*)</) || [])[1]?.trim();
const badge = (html) => (plain(html).match(/product-card-off">([^<]*)</) || [])[1]?.trim();

/* ============ the anatomy: four things, no controls ==================== */

test('the card is a photo, a name, a price and a rating, in that order', () => {
  const html = renderer.productCard(product({ ratingAverage: 4.5, ratingCount: 12 }), {});
  const order = ['product-media', '<img', 'product-card-body', '<h3>', 'product-card-price', 'product-card-rating']
    .map((token) => html.indexOf(token));
  assert.ok(order.every((index) => index > -1), 'every part of the card is present');
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'and they appear in that order');
});

test('there is nothing on the card to press', () => {
  // Every state that used to put a control on it: in the basket, in the
  // wishlist, in the compare list, several volumes to choose between.
  const html = renderer.productCard(
    product({ variants: [{ sku: 'a', price: 900_000, stock: 2 }, { sku: 'b', price: 1_400_000, stock: 2 }] }),
    { wishlist: new Set(['p1']), compare: new Set(['p1']), cartQuantities: new Map([['p1', 3]]), catalog: true }
  );
  for (const control of ['<button', 'data-cart-add', 'data-variant-picker', 'data-favorite',
    'data-quick-view', 'data-compare', 'data-product-cart-control', 'product-card-actions',
    'icon-btn', 'product-quantity-stepper']) {
    assert.ok(!html.includes(control), `the card must not carry ${control}`);
  }
  // Nor badges over the photo, nor a category pill.
  const media = html.slice(html.indexOf('product-media'), html.indexOf('product-card-body'));
  assert.doesNotMatch(media, /product-badge/);
  assert.doesNotMatch(html, /product-card-tag/);
  assert.doesNotMatch(html, /product-badges/);
});

test('the whole card is one link to the product page', () => {
  const html = renderer.productCard(product(), {});
  assert.match(html, /^<a class="card product store-product-card home-product-card" href="\/product\?slug=oud-royal" aria-label="عطر عود رویال">/);
  // One link, so one tab stop and one thing announced -- not a link round the
  // photo and another round the title.
  assert.equal((html.match(/<a /g) || []).length, 1);
  assert.equal((html.match(/<\/a>/g) || []).length, 1);
  // <a> takes flow content transparently, so the heading and paragraph inside
  // it are valid; inside a <span> they would not have been.
  assert.doesNotMatch(html, /<span class="product-card-body"/);
  assert.match(html, /<div class="product-card-body">/);
});

/* ============ the discount rule ======================================== */

test('the card is priced by the same function that charges the customer', () => {
  // Not "a function that agrees with it" -- the same one. The card used to run
  // its own arithmetic over variant.discountPrice, which matched the cart by
  // coincidence and drifted from it for anything priced by scheduledDiscount.
  assert.match(read('src/services/frontendRenderer.js'), /const \{ effectivePrice[^}]*\} = require\('\.\.\/utils\/price'\);/);
  const timed = product({
    scheduledDiscount: { active: true, price: 620_000, startsAt: new Date(Date.now() - 1000), endsAt: new Date(Date.now() + 60_000) }
  });
  assert.equal(renderer.cardPricing(timed).price, effectivePrice(timed, null));
  assert.equal(shown(renderer.productCard(timed, {})), '۶۲۰٬۰۰۰');
});

test('a discounted single-variant product shows both prices and the percentage', () => {
  const html = renderer.productCard(product({ discountPrice: 750_000 }), {});
  assert.equal(shown(html), '۷۵۰٬۰۰۰');
  assert.equal(struck(html), '۱٬۰۰۰٬۰۰۰');
  assert.equal(badge(html), '۲۵٪');
  // The percentage sits with the struck price, above the price actually paid.
  assert.match(plain(html), /<del>۱٬۰۰۰٬۰۰۰<\/del>\s*<span class="product-card-off">۲۵٪<\/span>[\s\S]*?<span class="price">۷۵۰٬۰۰۰/);
});

test('an undiscounted product shows one price and no remnant of a discount', () => {
  const html = renderer.productCard(product(), {});
  assert.equal(shown(html), '۱٬۰۰۰٬۰۰۰');
  assert.doesNotMatch(html, /<del>/);
  assert.doesNotMatch(html, /product-card-off/);
  assert.doesNotMatch(html, /product-card-was/);
});

test('the timed «تخفیف ویژه» prices the card like any other discount', () => {
  const html = renderer.productCard(product({
    offer: { active: true, percent: 30, startsAt: new Date(Date.now() - 1000), endsAt: new Date(Date.now() + 600_000) }
  }), {});
  assert.equal(shown(html), '۷۰۰٬۰۰۰');
  assert.equal(struck(html), '۱٬۰۰۰٬۰۰۰');
  assert.equal(badge(html), '۳۰٪');

  // ...and once it has run out the card is back to the full price by itself.
  const lapsed = renderer.productCard(product({
    offer: { active: true, percent: 30, startsAt: new Date(Date.now() - 60_000), endsAt: new Date(Date.now() - 1000) }
  }), {});
  assert.equal(shown(lapsed), '۱٬۰۰۰٬۰۰۰');
  assert.doesNotMatch(lapsed, /product-card-off/);
});

test('a multi-variant card speaks for its cheapest variant, discount and all', () => {
  const build = (variants) => renderer.productCard(product({ price: 0, variants }), {});
  // Every one of these says «از»: the card shows the cheapest volume's price
  // and the others cost more, so a bare number would be a claim about the
  // product that is only true of one of its volumes.

  // Only some discounted, and the cheapest is NOT one of them: the card shows
  // that variant's price with no badge, because that option is not discounted.
  const someDiscounted = build([{ sku: 's', price: 500_000 }, { sku: 'l', price: 900_000, discountPrice: 600_000 }]);
  assert.equal(shown(someDiscounted), 'از ۵۰۰٬۰۰۰');
  assert.equal(struck(someDiscounted), undefined);
  assert.equal(badge(someDiscounted), undefined);

  // The cheapest IS the discounted one: its own former price is struck.
  const cheapestDiscounted = build([{ sku: 's', price: 500_000, discountPrice: 400_000 }, { sku: 'l', price: 900_000 }]);
  assert.equal(shown(cheapestDiscounted), 'از ۴۰۰٬۰۰۰');
  assert.equal(struck(cheapestDiscounted), '۵۰۰٬۰۰۰', 'the variant on display, not the product headline');
  assert.equal(badge(cheapestDiscounted), '۲۰٪');

  // Every variant discounted by the same share.
  const allDiscounted = build([{ sku: 's', price: 500_000, discountPrice: 400_000 }, { sku: 'l', price: 1_000_000, discountPrice: 800_000 }]);
  assert.equal(shown(allDiscounted), 'از ۴۰۰٬۰۰۰');
  assert.equal(badge(allDiscounted), '۲۰٪');

  // None discounted.
  const none = build([{ sku: 's', price: 500_000 }, { sku: 'l', price: 900_000 }]);
  assert.equal(shown(none), 'از ۵۰۰٬۰۰۰');
  assert.doesNotMatch(none, /product-card-off/);
});

test('what a multi-variant card shows is what that variant actually costs', () => {
  const variants = [{ sku: 's', price: 500_000, discountPrice: 400_000 }, { sku: 'l', price: 900_000 }];
  const item = product({ price: 0, variants });
  const resolved = renderer.cardPricing(item);
  // The card picked a variant; the cart charges that same number for it.
  assert.equal(resolved.variant.sku, 's');
  assert.equal(resolved.price, effectivePrice(item, variants[0]));

  // A product-level percentage DOES reach the volumes -- that is the fix. It
  // used to be ignored the moment a product had variants, and because a volume
  // list is required on every product here, that meant no percentage discount
  // was ever applied to anything. 50% off a 500,000 volume is 250,000, and the
  // standing 400,000 on that volume is beaten by it, so 250,000 is charged.
  const withOffer = product({
    price: 1_000_000, variants,
    offer: { active: true, percent: 50, startsAt: new Date(Date.now() - 1000), endsAt: new Date(Date.now() + 60_000) }
  });
  assert.equal(renderer.cardPricing(withOffer).price, effectivePrice(withOffer, variants[0]));
  assert.equal(renderer.cardPricing(withOffer).price, 250_000);
  assert.equal(shown(renderer.productCard(withOffer, {})), 'از ۲۵۰٬۰۰۰');
});

/* ============ the rating ============================================== */

test('the rating is a star and a bare number, with no unit and no padding zero', () => {
  const rated = (average, count) => {
    const html = renderer.productCard(product({ ratingAverage: average, ratingCount: count }), {});
    return (html.match(/product-card-rating[\s\S]*?<b>([^<]*)<\/b>/) || [])[1];
  };
  // A whole average carries no decimal point at all.
  assert.equal(rated(5, 120), '۵');
  assert.equal(rated(4, 31), '۴');
  assert.equal(rated(1, 1), '۱');
  // Otherwise one decimal at most.
  assert.equal(rated(4.666, 9), '۴٫۷');
  assert.equal(rated(3.5, 4), '۳٫۵');
  assert.equal(rated(4.05, 8), '۴٫۱');

  // No "از ۵", no review count, no unit of any kind beside the number.
  const html = renderer.productCard(product({ ratingAverage: 4.5, ratingCount: 12 }), {});
  const block = html.slice(html.indexOf('product-card-rating'));
  assert.doesNotMatch(block, /از ۵/);
  assert.doesNotMatch(block, /نظر/);
  assert.doesNotMatch(block, /\(۱۲\)/);
  // One star drawn, not five.
  assert.equal((html.match(/product-card-star/g) || []).length, 1);
  assert.doesNotMatch(html, /rating-star/);
});

test('a product nobody has rated shows neither star nor number', () => {
  for (const unrated of [{}, { ratingCount: 0, ratingAverage: 0 }, { ratingCount: 12, ratingAverage: 0 }, { ratingCount: 0, ratingAverage: 4.5 }]) {
    const html = renderer.productCard(product(unrated), {});
    assert.doesNotMatch(html, /product-card-rating/, `${JSON.stringify(unrated)} must render no rating at all`);
    assert.doesNotMatch(html, /product-card-star/);
    assert.doesNotMatch(html, />۰</);
  }
  // It is omitted, not emptied: there is no reserved gap to explain.
  assert.doesNotMatch(read(CARD_CSS), /\.product-card-rating\.is-empty/);
});

/* ============ one card, every surface ================================== */

test('every surface renders the same card', () => {
  const renderer_src = read('src/services/frontendRenderer.js');
  assert.equal((renderer_src.match(/function productCardWithVolumes\(/g) || []).length, 1);
  // Home strips, the catalogue grid, related products and the compare page all
  // come through productGrid, which is productCard.
  assert.match(renderer_src, /productGrid\(data\.related/);
  assert.match(read('src/routes/api.js'), /payload\.html = frontendRenderer\.productGrid\(/);
  // No client chunk draws its own.
  for (const chunk of ['src/client/ad1368115c7c3ae4.js', 'src/client/680f87f2ec7473c2.js']) {
    assert.doesNotMatch(read(chunk), /function productCard\(/);
  }

  // The catalogue context only changes the class, not the contents.
  const home = renderer.productCard(product({ ratingAverage: 4, ratingCount: 2 }), {});
  const catalog = renderer.productCard(product({ ratingAverage: 4, ratingCount: 2 }), { catalog: true });
  assert.equal(home.replace('home-product-card', 'X'), catalog.replace('catalog-product-card', 'X'));
});

test('the loading skeleton matches the card it stands in for', () => {
  const shell = read('src/services/pageShell.js');
  const skeleton = shell.slice(shell.indexOf('function skeletonCards('), shell.indexOf('const pageTemplates'));
  // Nothing the real card no longer has, or the page jumps on swap.
  for (const gone of ['product-card-actions', 'product-card-tag', 'icon-btn', 'cv-skeleton-btn']) {
    assert.ok(!skeleton.includes(gone), `the skeleton must not reserve space for ${gone}`);
  }
  assert.match(skeleton, /product-media/);
  assert.match(skeleton, /product-card-price/);
});

/* ============ the size ================================================= */

test('the card is smaller, and every breakpoint says how many fit', () => {
  const css = read(CARD_CSS);
  // Desktop: four across the catalogue and six along a rail, where it was
  // three and five.
  assert.match(css, /@media \(min-width: 1025px\) \{[\s\S]{0,400}?\.catalog-results \.catalog-product-grid \{ grid-template-columns: repeat\(4, minmax\(0, 1fr\)\); \}/);
  assert.match(css, /@media \(min-width: 1025px\) \{[\s\S]{0,400}?\.home-scroll-strip \{ grid-template-columns: repeat\(6, minmax\(0, 1fr\)\); \}/);
  // Tablet: three across, at a size between the two.
  assert.match(css, /@media \(min-width: 561px\) and \(max-width: 1024px\) \{[\s\S]{0,400}?repeat\(3, minmax\(0, 1fr\)\)/);
  // Phones: narrower rail cards, and the catalogue still two per row.
  assert.match(css, /@media \(max-width: 560px\) \{[\s\S]{0,300}?\.home-scroll-strip \{ grid-auto-columns: clamp\(126px, 33vw, 158px\); \}/);
  assert.match(css, /@media \(max-width: 560px\) \{\s*\n\s*\.catalog-results \.catalog-product-grid \{\s*\n\s*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/);
});

test('the card still reacts, and still holds still when asked', () => {
  const css = read(CARD_CSS);
  assert.match(css, /\.store-product-card:hover,\s*\n\.store-product-card:focus-visible \{\s*\n\s*transform: translateY\(-3px\);/);
  // It is a link now, so it needs a focus ring of its own.
  assert.match(css, /\.store-product-card:focus-visible \{ outline:/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]{0,400}?\.store-product-card:hover,[\s\S]{0,80}?transform: none;/);
});

test('every colour on the card is one of the shop\'s own tokens', () => {
  const css = read(CARD_CSS);
  const block = css.slice(css.indexOf('   The product card, final'));
  assert.ok(block.length > 800, 'the card block was found');
  const literals = [...block.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map((match) => match[0]);
  // White, the card line's fallback, and the conventional star gold.
  assert.deepEqual(literals.filter((hex) => !['#fff', '#d7e3de', '#f0a92c'].includes(hex)), []);
  // The discount pill reuses the sale accent rather than inventing one.
  assert.match(block, /\.product-card-off \{[\s\S]*?background: var\(--cv-badge-sale-bg\);/);
});
