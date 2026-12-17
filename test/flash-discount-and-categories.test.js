/**
 * The timed «تخفیف ویژه», the homepage section it feeds, and the two category
 * surfaces.
 *
 * The pricing assertions run the real helpers rather than matching on their
 * source: "is this discount still on" is the whole feature, and a regex proves
 * nothing about a clock.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const renderer = require('../src/services/frontendRenderer');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const api = read('src/routes/api.js');
const css = read('src/styles/d4f1c9a7e625308b.css');

/**
 * Lift one function out of a client chunk and run it.
 *
 * The chunks are plain scripts sharing a global scope rather than modules, so
 * there is nothing to require. For a self-contained helper like the clock
 * formatter this beats matching its source: what matters is the string it
 * produces, and a regex over the implementation proves nothing about that.
 */
function clientFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  const end = source.indexOf('\n}\n', start) + 2;
  // eslint-disable-next-line no-new-func
  return new Function(`${source.slice(start, end)}\nreturn ${name};`)();
}

const minutesFromNow = (minutes) => new Date(Date.now() + minutes * 60_000);
const product = (over = {}) => ({ _id: 'p1', slug: 's', title: 'عطر', price: 1_000_000, stock: 5, variants: [], specifications: [], ...over });

/* ============ 2. the timed discount ==================================== */

test('a timed offer prices through the existing calculation, and lapses by itself', () => {
  const live = product({ offer: { active: true, percent: 30, startsAt: minutesFromNow(-5), endsAt: minutesFromNow(30) } });
  assert.equal(renderer.activePrice(live), 700_000);

  // The same product a minute after it ended is simply back to full price.
  // Nothing sweeps it; the expression that priced it stops matching.
  const lapsed = product({ offer: { active: true, percent: 30, startsAt: minutesFromNow(-60), endsAt: minutesFromNow(-1) } });
  assert.equal(renderer.activePrice(lapsed), 1_000_000);

  // ...and one that has not started yet is not priced early either.
  const future = product({ offer: { active: true, percent: 30, startsAt: minutesFromNow(30), endsAt: minutesFromNow(60) } });
  assert.equal(renderer.activePrice(future), 1_000_000);
});

test('the deadline the section counts to is «تخفیف ویژه»’s, and only while it is live', () => {
  const ends = minutesFromNow(45);
  assert.equal(
    renderer.discountEndsAt(product({ specialDiscount: { active: true, percent: 20, expiresAt: ends } }))?.toISOString(),
    ends.toISOString()
  );
  // The general «آفر» makes a product cheaper but is not an event, so it gets
  // no clock -- otherwise every quiet price cut would become one.
  assert.equal(renderer.discountEndsAt(product({ offer: { active: true, percent: 20, endsAt: ends } })), null);
  // Neither an ordinary discount, nor a batch that has already run out, nor
  // one that was switched off.
  assert.equal(renderer.discountEndsAt(product({ discountPrice: 700_000 })), null);
  assert.equal(renderer.discountEndsAt(product({ specialDiscount: { active: true, percent: 20, expiresAt: minutesFromNow(-1) } })), null);
  assert.equal(renderer.discountEndsAt(product({ specialDiscount: { active: false, percent: 20, expiresAt: ends } })), null);
});

test('the section counts to the first card that will leave', () => {
  const soon = minutesFromNow(12);
  const later = minutesFromNow(400);
  const batch = [
    product({ specialDiscount: { active: true, percent: 10, expiresAt: later } }),
    product({ specialDiscount: { active: true, percent: 10, expiresAt: soon } })
  ];
  // Two batches activated at different times end at different moments. The one
  // shared clock counts to the nearest, then picks up the next.
  assert.equal(renderer.flashSectionEndsAt(batch).toISOString(), soon.toISOString());
  assert.equal(renderer.flashSectionEndsAt([product({ discountPrice: 1 })]), null);
  assert.equal(renderer.flashSectionEndsAt([]), null);
});

test('a card ships the instant its discount ends, and no clock of its own', () => {
  const ends = minutesFromNow(134);
  const timed = product({ specialDiscount: { active: true, percent: 20, expiresAt: ends } });
  const card = renderer.productCard(timed, { flashCountdown: true });
  // A cached page must not be able to serve a stale "۰۲:۱۴ باقی‌مانده". What is
  // cached is the moment it ends, which does not go stale.
  assert.match(card, new RegExp(`data-flash-ends="${ends.toISOString()}"`));
  // The section keeps one clock in a box of its own; five cards counting the
  // same second down was four more than it needed.
  assert.doesNotMatch(card, /data-flash-clock|باقی‌مانده/);
  assert.equal(typeof renderer.flashCountdown, 'undefined');
});

test('only the «پیشنهاد ویژه» rail carries deadlines', () => {
  const timed = product({ specialDiscount: { active: true, percent: 25, expiresAt: minutesFromNow(90) } });
  const sections = renderer.renderHomeSections({ featured: [timed], discounted: [timed], flashSale: [timed] }, {});
  assert.match(sections.flashSale, /data-flash-ends=/);
  // The same product in another rail is just a discounted product there.
  assert.doesNotMatch(sections.featured, /data-flash-ends=/);
  assert.doesNotMatch(sections.discounted, /data-flash-ends=/);
  assert.doesNotMatch(renderer.productCard(timed, {}), /data-flash-ends=/);
  // Nothing at all when no batch is running: the section is hidden, so an
  // empty state inside it would only ever be read by the markup.
  assert.equal(renderer.renderHomeSections({ flashSale: [] }, {}).flashSale, '');
});

test('an individual product page never counts anything down', () => {
  const timed = product({ specialDiscount: { active: true, percent: 25, expiresAt: minutesFromNow(90) } });
  const detail = renderer.renderProductDetail({ product: timed, related: [], reviews: [], discussions: [] }, {});
  assert.doesNotMatch(detail, /data-flash-ends|data-flash-clock|باقی‌مانده/);
});

test('the batch route stores when it ends, not how long it lasts', () => {
  const route = api.slice(api.indexOf("router.patch('/admin/products/special-discount'"), api.indexOf('async function hardDeleteProduct'));
  assert.match(route, /const expiresAt = new Date\(startedAt\.getTime\(\) \+ Math\.round\(minutes\) \* 60_000\);/);
  // One expiry for the whole batch, written in one go, so every product in the
  // section counts down to the same millisecond.
  assert.match(route, /Product\.bulkWrite\(/);
  assert.match(route, /specialDiscount: \{ active: true, percent: row\.percent, startedAt, expiresAt \}/);
  // It writes `specialDiscount`, not `offer`: the general site-settings offer
  // discounts a product without putting it in the homepage section.
  assert.doesNotMatch(route, /payload\.offer =/);
  // Every row is validated before anything is written -- a half-applied batch
  // is worse than a refused one.
  assert.match(route, /percent < 1 \|\| percent > 90/);
  assert.match(route, /minutes < 1 \|\| minutes > SPECIAL_DISCOUNT_MAX_MINUTES/);
  assert.ok(route.indexOf('const prepared = items.map') < route.indexOf('Product.bulkWrite'));
  // Nothing is live before activation: this route is the only writer.
  assert.equal((api.match(/specialDiscount: \{ active: true/g) || []).length, 1);
  assert.match(route, /requireRole\('admin', 'product_manager'\)/);
  assert.match(route, /audit\('product\.special-discount', 'Product'\)/);
});

test('the homepage section is fed by «تخفیف ویژه» and by nothing else', () => {
  const home = api.slice(api.indexOf('const activeFlashFilter'), api.indexOf('const [banners, campaigns'));
  assert.match(home, /liveSpecialDiscountQuery\(now\)/);
  // The general «آفر» discounts a product but does not put it in this section.
  assert.doesNotMatch(home, /offer\.active/);

  // ...and "live" means not expired, asked once and shared by every reader.
  const price = read('src/utils/price.js');
  assert.match(price, /'specialDiscount\.expiresAt': \{ \$gt: now \}/);
  assert.match(price, /'specialDiscount\.percent': \{ \$gt: 0 \}/);
});

test('the section leads the homepage, and is not there when there is nothing in it', () => {
  const shell = read('src/services/pageShell.js');
  const home = shell.slice(shell.indexOf("'/': {"), shell.indexOf("'/products': {"));
  // First of the sections, ahead of the category rail.
  assert.ok(home.indexOf('id="flashSaleSection"') < home.indexOf('id="homeCategories"'),
    '«پیشنهاد ویژه» must come before the category rail');
  // Ships hidden: a heading promising an offer above an empty rail is worse
  // than no heading.
  assert.match(home, /<section class="section home-flash-section" id="flashSaleSection" hidden>/);

  const client = read('src/client/680f87f2ec7473c2.js');
  assert.match(client, /section\.hidden = !live;/);
  // The quick-links bar and the finder prompt go after it, not in front of it.
  assert.match(client, /const homeLead = \(\) => document\.querySelector\('#flashSaleSection:not\(\[hidden\]\)'\) \|\| \$\('#hero'\);/);
  assert.match(client, /homeLead\(\)\?\.insertAdjacentHTML\('afterend', '<nav class="home-discovery-bar/);
});

test('a card whose deadline passes leaves, and the last one takes the section', () => {
  const client = read('src/client/680f87f2ec7473c2.js');
  const tick = client.slice(client.indexOf('function tickFlashCountdowns()'), client.indexOf('function stopFlashCountdowns()'));
  // Its price has already reverted on the server; the card is now saying
  // something untrue, so it goes rather than showing zeros.
  assert.match(tick, /card\.remove\(\);/);
  assert.match(tick, /if \(soonest === Infinity\) \{/);
  assert.match(tick, /section\.hidden = true;/);
  assert.match(tick, /invalidateApiCache\(\['catalog'\]\)/);
  // One clock for the section, driven by one timer.
  assert.match(tick, /\[data-flash-clock\]/);
  assert.match(client, /flashCountdownTimer = setInterval\(tickFlashCountdowns, 1000\);/);
  assert.equal((client.match(/setInterval\(tickFlashCountdowns/g) || []).length, 1);
  assert.match(client, /function stopFlashCountdowns\(\) \{\s*\n\s*if \(flashCountdownTimer\) clearInterval\(flashCountdownTimer\);/);
});

test('the clock names days once there is more than a day left', () => {
  const clock = clientFunction(read('src/client/680f87f2ec7473c2.js'), 'flashClockText');
  assert.equal(clock(((3 * 3600) + (14 * 60) + 59) * 1000), '۰۳:۱۴:۵۹');
  // «۵۱:۱۴:۵۹» is a number nobody reads as two days, and a batch can be set to
  // run for a week.
  assert.equal(clock(((2 * 86_400) + (3 * 3600) + (14 * 60) + 59) * 1000), '۲ روز ۰۳:۱۴:۵۹');
  assert.equal(clock(86_400_000), '۱ روز ۰۰:۰۰:۰۰');
  // Hours restart at the day boundary rather than accumulating past 24.
  assert.equal(clock(((1 * 86_400) + (23 * 3600)) * 1000), '۱ روز ۲۳:۰۰:۰۰');
  assert.equal(clock(-5_000), '۰۰:۰۰:۰۰');
});

test('the section is drawn from the palette, at about half its old size', () => {
  const block = css.slice(css.indexOf('   «پیشنهاد ویژه» — the timed-discount section'), css.indexOf('   Homepage category cards'));
  // The label, the clock and the button are a column beside the card of
  // products rather than a header stacked above it -- which is most of where
  // the height went.
  assert.match(block, /\.home-flash-section \{[\s\S]*?grid-template-columns: minmax\(148px, 178px\) minmax\(0, 1fr\);/);
  // No new colour: everything mixes down from the existing tokens.
  const literals = [...block.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map((match) => match[0]);
  assert.deepEqual(literals.filter((hex) => hex !== '#fff'), []);
  // The clock does not jiggle as the seconds tick over.
  assert.match(block, /\.home-flash-clock \{[\s\S]*?font-variant-numeric: tabular-nums;/);
  // The last minute borrows the discount accent rather than inventing one.
  assert.match(block, /\.home-flash-timer\.is-ending \{[\s\S]*?var\(--cv-badge-sale-bg\)/);
  // The old treatment is gone entirely -- the clipped shape, its eyebrow, and
  // the clock that used to sit on every card.
  assert.doesNotMatch(css, /home-flash-shape|home-flash-eyebrow|product-flash-countdown/);
});

test('the label, the clock and the button sit outside the container, on the right', () => {
  const shell = read('src/services/pageShell.js');
  const section = shell.slice(shell.indexOf('id="flashSaleSection"'), shell.indexOf('id="homeCategories"'));
  // RTL: first in the source is rightmost on screen. The aside precedes the
  // card of products and is not nested inside it.
  assert.ok(section.indexOf('home-flash-aside') < section.indexOf('home-flash-rail'));
  assert.match(section, /<\/aside>\s*<div class="card home-flash-rail">/);
  assert.match(section, /<h2 class="home-flash-label">پیشنهاد ویژه<\/h2>/);
  // One clock, in its own box, under the label...
  assert.match(section, /<div class="home-flash-timer" data-flash-timer>[\s\S]*?<time class="home-flash-clock" dir="ltr" data-flash-clock>/);
  // ...and the way through to the rest under that, filtered to the batch.
  assert.match(section, /<a class="btn home-flash-all" href="\/products\?flash=true">مشاهده همه<\/a>/);
  assert.ok(section.indexOf('data-flash-timer') < section.indexOf('home-flash-all'));
  assert.ok(section.indexOf('home-flash-label') < section.indexOf('data-flash-timer'));
});

/* ============ 3. the category card ===================================== */

test('a category card is a plate with artwork, not a title on a rectangle', () => {
  const html = renderer.renderHomeSections({ categories: [{ _id: 'c1', title: 'مردانه' }, { _id: 'c2', title: 'زنانه', image: '/z.jpg' }] }, {}).categories;
  // The model has carried `image` since it was written and the card used none.
  assert.match(html, /<img src="\/z\.jpg"/);
  assert.match(html, /class="card category-card has-image"/);
  // One without a photo gets the site's own botanical mark rather than a gap.
  assert.match(html, /class="category-card-sprig"[^>]*><use href="#cvSprig"/);
  assert.match(html, /<b>مردانه<\/b>/);
  assert.match(html, /category-card-go/);
  // Varied by position, so a row of six is a set rather than six copies.
  assert.match(html, /style="--category-index:0"/);
  assert.match(html, /style="--category-index:1"/);
});

test('the category card stays visibly a different thing from a product card', () => {
  // Landscape: artwork, copy, chevron. The product card is a portrait.
  assert.match(css, /\.category-card \{[\s\S]*?grid-template-columns: auto minmax\(0, 1fr\) auto;/);
  assert.match(css, /\.category-card \{[\s\S]*?min-height: 104px;/);
  // It has no price, no rating and no buttons -- the things that make a product
  // card a product card.
  const html = renderer.renderHomeSections({ categories: [{ _id: 'c1', title: 'مردانه' }] }, {}).categories;
  for (const productOnly of ['product-card-price', 'product-card-rating', 'product-card-actions', 'data-cart-add']) {
    assert.ok(!html.includes(productOnly), `a category card must not carry ${productOnly}`);
  }
  // Subtle hover, and none of it for anyone who asked for less movement.
  assert.match(css, /\.category-card:hover,\s*\n\.category-card:focus-visible \{\s*\n\s*transform: translateY\(-3px\);/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]{0,400}?\.category-card:hover,[\s\S]{0,60}?transform: none;/);
  // The three older definitions of the old card are gone, not left to fight.
  assert.doesNotMatch(css, /#homeCategories > a\.card/);
  assert.doesNotMatch(read('src/styles/c7f2a9e4b1d83650.css'), /#homeCategories>a\.card\{/);
  assert.doesNotMatch(read('src/styles/262df0ac2310163c.css'), /#homeCategories \.card \{/);
});

/* ============ 4. the drill-down ======================================== */

test('opening a branch unfolds, and the logic behind it is untouched', () => {
  assert.match(css, /\.cat-children \{[\s\S]*?animation: cat-branch-open/);
  assert.match(css, /@keyframes cat-branch-open/);
  // The rows inside arrive in sequence rather than all at once.
  assert.match(css, /\.cat-children \.cat-node \{ animation: cat-row-in[\s\S]*?\}/);
  assert.match(css, /\.cat-children \.cat-node:nth-child\(3\) \{ animation-delay: \.06s; \}/);
  // Rows have room, and the hover moves rather than only tinting.
  assert.match(css, /\.cat-row:hover,\s*\n\.cat-row:focus-visible \{ padding-inline-start: 17px; \}/);
  assert.match(css, /\.cat-row--branch\[aria-expanded="true"\] \{/);
  // Nothing moves for anyone who asked it not to.
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\n\s*\.cat-children,\s*\n\s*\.cat-children \.cat-node \{ animation: none; \}/);
  // One definition, not a base rule and a later override.
  assert.equal((css.match(/^\.cat-children \{/gm) || []).length, 1);

  // The behaviour this was asked to leave alone: one branch open at a time,
  // a leaf filters, and the back button closes the drawer's popup.
  const shared = read('src/client/ad1368115c7c3ae4.js');
  assert.match(shared, /data-cat-toggle=/);
  assert.match(shared, /data-cat-select=/);
  assert.match(shared, /aria-expanded="\$\{expanded\}"/);
  assert.match(shared, /closeDrawerCategoryPopup\(\)/);
});
