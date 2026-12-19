const { safeHttpUrl } = require('../security/policy');
const { sanitizeProductDescription } = require('./productDescription');
const { tomanMark } = require('./currencyMark');
// The same function calculateCart() charges with. The card used to do its own
// arithmetic over variant.discountPrice and agreed with it only by luck.
const { effectivePrice, currentSpecialDiscount } = require('../utils/price');

// Same guard as the client: a formatted price that ends up somewhere it will be
// escaped degrades to readable text rather than being shown as markup.
const PRICE_MARKUP = /<span class="sr-only"[^>]*>\s*(تومان)\s*<\/span>\s*<svg class="toman-mark"[\s\S]*?<\/svg>/g;

function stripPriceMarkup(value) {
  return String(value).replace(PRICE_MARKUP, ' $1');
}

function escapeHtml(value = '') {
  return stripPriceMarkup(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

// PLAIN TEXT, and the default. Never contains markup: safe for textContent,
// <option> labels, attributes, exports, emails, SMS and anything persisted.
// The markup variant is fmtHtml() and is only for innerHTML templates.
function fmt(number) {
  return `${Number(number || 0).toLocaleString('fa-IR')} تومان`;
}

// HTML: amount plus the drawn تومان mark. The visually hidden span keeps the
// price readable to screen readers and intact when copied; the SVG references
// the sprite emitted once by the page shell.
function fmtHtml(number) {
  // The hidden text is aria-hidden: the mark itself is what gets announced, and
  // this exists only so the price copies as "۱٬۲۵۰٬۰۰۰ تومان".
  return `${Number(number || 0).toLocaleString('fa-IR')}<span class="sr-only" aria-hidden="true"> تومان</span>${tomanMark()}`;
}

/**
 * What one unit of this product costs right now, with no volume chosen.
 *
 * It used to reimplement the pricing rules here -- and being a second copy, it
 * had drifted: it knew about `offer` and `flashSale` but not about
 * `scheduledDiscount` or «تخفیف ویژه», so a product on a live batch discount
 * was still quoted at full price in the bundle, the basket rows and the saved
 * list. There is one function that answers this question and this now asks it.
 */
function activePrice(product) {
  return Number(effectivePrice(product || {}, null) || 0);
}

/**
 * When this product's «تخفیف ویژه» ends, or null if it is not on one.
 *
 * Only «تخفیف ویژه» has a deadline the shop counts down. The general «آفر» has
 * an end too, but it is not what «پیشنهاد ویژه» is about and a clock next to it
 * would turn every quiet price cut into an event. A deadline already past is
 * not a deadline: the price has reverted on its own by then.
 */
function discountEndsAt(product = {}) {
  const special = currentSpecialDiscount(product);
  return special ? new Date(special.expiresAt) : null;
}

/**
 * The instant «پیشنهاد ویژه» next loses a product -- the soonest deadline in
 * the set, or null if none of them is on a live batch.
 *
 * One clock for the section, counting to the first card that will go. Batches
 * activated at different times end at different moments; when the earliest
 * passes, those cards leave and the clock picks up the next one.
 */
function flashSectionEndsAt(products = []) {
  const deadlines = products.map((product) => discountEndsAt(product)).filter(Boolean);
  return deadlines.length ? new Date(Math.min(...deadlines.map((date) => date.getTime()))) : null;
}

function cartIcon() {
  return '<svg class="action-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h2l2.3 10.2a2 2 0 0 0 2 1.6h7.8a2 2 0 0 0 1.9-1.4L21 8H7"/><circle cx="10" cy="20" r="1.4"/><circle cx="17" cy="20" r="1.4"/></svg>';
}

function heartIcon() {
  return '<svg class="action-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7-4.4-9.2-9A4.7 4.7 0 0 1 12 6.2 4.7 4.7 0 0 1 21.2 11C19 15.6 12 20 12 20Z"/></svg>';
}

function eyeIcon() {
  return '<svg class="action-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M2.2 12S5.8 5.8 12 5.8 21.8 12 21.8 12 18.2 18.2 12 18.2 2.2 12 2.2 12Z"/><circle cx="12" cy="12" r="3.1"/></svg>';
}

function productGrid(products = [], state = {}, empty = 'محصولی یافت نشد') {
  return products.length
    ? products.map((product) => productCardWithVolumes(product, state)).join('')
    : `<div class="card home-empty-state" role="status"><b>${escapeHtml(empty)}</b><p>کالاهای این بخش پس از موجودشدن همین‌جا نمایش داده می‌شوند.</p></div>`;
}

function displayedProductSpecifications(product) {
  const categoryRows = Array.isArray(product.categorySpecifications) ? product.categorySpecifications : [];
  const legacyRows = Array.isArray(product.specifications) ? product.specifications : [];
  if (!categoryRows.length) return legacyRows;
  const categoryKeys = new Set(categoryRows.map((row) => String(row.key || '').trim()));
  return [...categoryRows, ...legacyRows.filter((row) => !categoryKeys.has(String(row.key || '').trim()))];
}

/**
 * The add-to-cart control, in one of two shapes.
 *
 *   icon      - the round button over the card image (pointer widths only)
 *   labelled  - a full-width button in the card's action row, which is the only
 *               one a touch visitor ever sees
 *
 * Both render the same stepper, carry the same data attributes and are driven by
 * the same handlers, so the quantity shown is the same object of truth either
 * way. `stock` travels with the control so the client can stop at the ceiling
 * without waiting for the server to refuse.
 */
function productCartControl({ id, title, variants, stock, state, variant = 'icon' }) {
  const quantity = Number(state.cartQuantities?.get(id) || 0);
  const variantSku = String(state.cartVariants?.get(id) || '');
  const needsVariantChoice = variants.length > 1;
  // On the product page the volume is chosen from the select beside the button,
  // so the trigger reads from it rather than opening the card's picker dialog.
  const triggerAttributes = variant === 'page'
    ? `data-cart-add="${id}"${variants.length ? ` data-variant-source="#variantSku"${needsVariantChoice ? ' data-volume-required="true"' : ''}` : ''}`
    : needsVariantChoice
      ? `data-variant-picker="${id}" data-product-title="${title}" aria-haspopup="dialog" aria-controls="variantPickerDialog"`
      : `data-cart-add="${id}"${variants.length === 1 ? ` data-variant-sku="${escapeHtml(variants[0].sku || '')}"` : ''}`;
  const label = stock > 0
    ? (variant === 'page' ? 'خرید محصول' : (needsVariantChoice ? 'انتخاب حجم و افزودن به سبد خرید' : 'افزودن به سبد خرید'))
    : 'ناموجود';
  const shortLabel = stock > 0
    ? (variant === 'page' ? 'خرید محصول' : (needsVariantChoice ? 'انتخاب حجم' : 'افزودن به سبد'))
    : 'ناموجود';
  const labelled = variant === 'labelled' || variant === 'page';
  // The out-of-stock trigger is marked rather than styled off [disabled], so the
  // "ناموجود" treatment cannot leak onto buttons that are disabled for some
  // other reason (a busy save, a pending request).
  const soldOut = !(stock > 0);
  const trigger = labelled
    // The icon is decoration beside a label that already says the same thing,
    // so it is hidden from assistive tech rather than read out twice.
    ? `<button class="btn product-cart-trigger product-cart-trigger-labelled${soldOut ? ' is-unavailable' : ''}" type="button" ${triggerAttributes} aria-label="${label}" title="${label}" ${soldOut ? 'disabled' : ''}>${soldOut ? '' : cartIcon()}<span>${shortLabel}</span></button>`
    : `<button class="icon-btn product-cart-trigger${soldOut ? ' is-unavailable' : ''}" type="button" ${triggerAttributes} aria-label="${label}" title="${label}" ${soldOut ? 'disabled' : ''}>${cartIcon()}</button>`;
  return `<div class="product-cart-control ${labelled ? 'product-cart-control-labelled' : ''} ${quantity > 0 ? 'has-items' : ''}" data-product-cart-control data-product-id="${id}" data-variant-sku="${escapeHtml(variantSku)}" data-stock="${Number(stock) || 0}">
    ${trigger}
    <div class="product-quantity-stepper" role="group" aria-label="تعداد «${title}» در سبد خرید">
      <button type="button" data-product-cart-step="1" data-variant-sku="${escapeHtml(variantSku)}" aria-label="افزودن یکی به تعداد «${title}»">+</button>
      <output data-product-cart-count aria-live="polite" aria-atomic="true">${quantity.toLocaleString('fa-IR')}</output>
      <button type="button" data-product-cart-step="-1" data-variant-sku="${escapeHtml(variantSku)}" aria-label="کم کردن یکی از تعداد «${title}»">−</button>
    </div>
  </div>`;
}

/**
 * The price a card should show, and what it should say about it.
 *
 * Which variant the card speaks for has not changed: the cheapest one, by what
 * it would actually cost. What has changed is that the number now comes from
 * effectivePrice() in utils/price.js -- the same function calculateCart() uses
 * to charge people. The card used to run its own arithmetic over
 * `variant.discountPrice`, which agreed with the cart by coincidence and drifted
 * from it for anything priced by `scheduledDiscount`.
 *
 * `was` is the price that discount came off, so the strikethrough is the real
 * former price of the variant on display rather than the product's headline.
 * For a variant the cart prices off `variant.price`, and a product-level
 * «تخفیف ویژه» does not apply to variants -- so neither does it here. The card
 * and the checkout say the same thing because they ask the same question.
 */
function cardPricing(product = {}) {
  const variants = Array.isArray(product.variants) ? product.variants : [];
  if (!variants.length) {
    const now = Number(effectivePrice(product, null) || 0);
    return { price: now, was: Number(product.price || 0), variant: null };
  }
  const priced = variants
    .map((variant) => ({
      variant,
      price: Number(effectivePrice(product, variant) || 0),
      was: Number(variant.price || product.price || 0)
    }))
    .sort((a, b) => a.price - b.price);
  return priced[0] || { price: 0, was: 0, variant: null };
}

/**
 * The rating, as a star and a bare number.
 *
 * One decimal at most, and none at all when the average is whole: "۵", not
 * "۵٫۰". A product nobody has rated shows nothing -- no star, no zero. The
 * numerals are Persian, like every other number on the site.
 */
function cardRating(product = {}) {
  const count = Number(product.ratingCount || 0);
  const average = Number(product.ratingAverage || 0);
  if (!count || !average) return '';
  // maximumFractionDigits drops a trailing zero on its own, which is exactly
  // the rule: 5 -> "۵", 4.666 -> "۴٫۷", 3.5 -> "۳٫۵".
  const shown = average.toLocaleString('fa-IR', { maximumFractionDigits: 1 });
  return `<p class="product-card-rating">
    <svg class="product-card-star" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m12 3.6 2.6 5.3 5.9.9-4.25 4.15 1 5.85L12 17.05 6.75 19.8l1-5.85L3.5 9.8l5.9-.9Z"/></svg>
    <b>${escapeHtml(shown)}</b>
  </p>`;
}

function productCardWithVolumes(product, state = {}) {
  const id = String(product._id || '');
  const { price, was } = cardPricing(product);
  // «از» on a product with several volumes. The card shows the cheapest one's
  // price, and without this it would be claiming that price for a product where
  // most of the volumes cost more. The prefix goes on the paid price only --
  // the struck price and the percentage describe that same cheapest volume.
  const pricePrefix = (Array.isArray(product.variants) ? product.variants : []).length > 1 ? 'از ' : '';
  // A discount is a price lower than the one it came off. Nothing else.
  const hasDiscount = was > 0 && price > 0 && price < was;
  const discountPercent = hasDiscount ? Math.round(((was - price) / was) * 100) : 0;
  const title = escapeHtml(product.title || 'محصول');
  const slug = escapeHtml(product.slug || id);
  const cardContext = state.catalog ? 'catalog-product-card' : 'home-product-card';

  /* The whole card is the link.
     There are no controls on it any more -- adding to the basket, choosing a
     volume and saving to the wishlist all live on the product page -- so there
     is nothing for a nested <a> or a button to compete with, and one link means
     one tab stop and one thing a screen reader announces. */
  /* In «پیشنهاد ویژه» the card carries the instant its discount ends, but no
     clock of its own: the section has one shared clock in its own box, and five
     cards each counting the same second down was the noisiest thing on the
     page. The attribute is what lets the client drop a card the moment its
     price reverts. */
  const flashEnds = state.flashCountdown ? discountEndsAt(product) : null;

  return `<a class="card product store-product-card ${cardContext}" href="/product/${slug}" aria-label="${title}"${flashEnds ? ` data-flash-ends="${escapeHtml(flashEnds.toISOString())}"` : ''}>
    <div class="product-media">
      <img src="${escapeHtml(product.thumbnail || '/img-placeholder.svg')}" alt="${escapeHtml(product.imageAlt || product.title || 'محصول')}" loading="lazy" decoding="async" data-image-fallback="/img-placeholder.svg">
    </div>
    <div class="product-card-body">
      <h3>${title}</h3>
      <div class="product-card-price">
        ${hasDiscount ? `<span class="product-card-was">
          <del>${fmtHtml(was)}</del>
          <span class="product-card-off">${discountPercent.toLocaleString('fa-IR')}٪</span>
        </span>` : ''}
        <span class="price">${pricePrefix}${fmtHtml(price)}</span>
      </div>
      ${cardRating(product)}
    </div>
  </a>`;
}

function renderPerfumeRecommendations(matches = [], state = {}) {
  if (!matches.length) return '<div class="finder-empty"><b>محصولی پیدا نشد</b><p>با این معیارها محصولی پیدا نشد. معیارها را تغییر دهید و دوباره امتحان کنید.</p></div>';
  return matches.map(({ product, match }) => `<div class="perfume-match-unified">
    <div class="perfume-match-summary"><div>${(match.reasons || []).slice(0, 3).map((reason) => `<span>${escapeHtml(reason)}</span>`).join('') || '<span>محصول موجود فروشگاه</span>'}</div></div>
    ${productCardWithVolumes(product, state)}
  </div>`).join('');
}

function campaignLink(campaign = {}) {
  const link = safeHttpUrl(campaign.link || '/products') || '/products';
  const baseOrigin = 'https://chavill.invalid';
  const url = new URL(link, baseOrigin);
  if (campaign.utmSource) url.searchParams.set('utm_source', campaign.utmSource);
  if (campaign.utmMedium) url.searchParams.set('utm_medium', campaign.utmMedium);
  if (campaign.utmCampaign) url.searchParams.set('utm_campaign', campaign.utmCampaign);
  if (campaign.utmTerm) url.searchParams.set('utm_term', campaign.utmTerm);
  if (campaign.utmContent) url.searchParams.set('utm_content', campaign.utmContent);
  if (campaign.utmId) url.searchParams.set('utm_id', campaign.utmId);
  if (campaign.experimentEnabled && campaign.experimentKey) {
    url.searchParams.set('ab_experiment', campaign.experimentKey);
    url.searchParams.set('ab_variant', campaign.experimentVariant || 'A');
  }
  return url.origin === baseOrigin ? `${url.pathname}${url.search}${url.hash}` : url.toString();
}

function campaignStyle(campaign = {}, index) {
  const declarations = [];
  if (Number.isInteger(index)) {
    declarations.push(`--campaign-delay:${index * 2.4}s`, `--campaign-index:${index}`);
  } else {
    declarations.push(`--slide-index:${Number(index) || 0}`);
  }
  const poster = safeHttpUrl(campaign.poster || campaign.mobilePoster || '');
  if (poster) declarations.push(`--campaign-poster:url(${JSON.stringify(poster)})`);
  return escapeHtml(`${declarations.join(';')};`);
}


function renderCampaignHeroSlides(campaigns = []) {
  const list = campaigns.length ? campaigns.slice(0, 5) : [{ link: '/products', ctaLabel: 'مشاهده محصولات', utmSource: 'homepage', utmMedium: 'hero', utmCampaign: 'default' }];
  return `<div class="campaign-hero-slider" style="--slide-count:${list.length}"><div class="campaign-hero-controls" aria-label="تعویض کمپین"><button type="button" data-campaign-prev aria-label="کمپین قبلی"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></button><button type="button" data-campaign-next aria-label="کمپین بعدی"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg></button></div>${list.map((campaign, index) => {
    const style = campaignStyle(campaign, String(index));
    const poster = safeHttpUrl(campaign.poster || campaign.mobilePoster || '');
    const campaignName = campaign.utmCampaign || campaign.utmId || `hero-${index + 1}`;
    const imgMarkup = poster
      ? `<img class="campaign-hero-img" src="${escapeHtml(poster)}" alt="پوستر کمپین ${escapeHtml(campaignName)}" loading="${index === 0 ? 'eager' : 'lazy'}" decoding="async" data-image-fallback="/img-placeholder.svg">`
      : '';
    return `<article class="campaign-hero-slide${index === 0 ? ' is-active' : ''}" style="${style}" aria-label="پوستر کمپین ${escapeHtml(campaignName)}"><a class="campaign-hero-visual${poster ? ' has-poster-img' : ''}" href="${escapeHtml(campaignLink(campaign))}" data-campaign="${escapeHtml(campaignName)}" aria-label="مشاهده کمپین ${escapeHtml(campaignName)}">${imgMarkup}</a></article>`;
  }).join('')}</div>`;
}

function renderCampaignCards(campaigns = []) {
  return campaigns.map((campaign, index) => {
    const style = campaignStyle(campaign, index);
    const campaignName = campaign.utmCampaign || campaign.utmId || `campaign-${index + 1}`;
    return `<a class="campaign-orbit-card" style="${style}" href="${escapeHtml(campaignLink(campaign))}" data-campaign="${escapeHtml(campaignName)}" data-utm-source="${escapeHtml(campaign.utmSource || 'homepage')}" data-utm-medium="${escapeHtml(campaign.utmMedium || 'hero')}" data-utm-term="${escapeHtml(campaign.utmTerm || '')}" data-utm-content="${escapeHtml(campaign.utmContent || 'campaign-poster')}" aria-label="مشاهده کمپین ${escapeHtml(campaignName)}"><b>${escapeHtml(campaign.ctaLabel || 'مشاهده کمپین')}</b></a>`;
  }).join('');
}

/**
 * The campaigns the hero shows, from whichever of the two sources the shop has
 * filled in. Shared so the server-rendered hero in the page shell and the hero
 * this module returns to the client are built from the same rule -- if they
 * disagreed, the homepage would swap one hero for a different one on load,
 * which is the flash this is here to prevent.
 */
function homeHeroCampaigns(data = {}) {
  if (data.campaigns?.length) return data.campaigns;
  return (data.banners || []).map((banner) => ({ title: banner.title, eyebrow: 'این هفته در چویل', link: banner.link || '/products', ctaLabel: 'مشاهده محصولات', utmSource: 'homepage', utmMedium: 'hero', utmCampaign: banner.title }));
}

/** The hero's inner markup, from raw home data. One renderer, both paths. */
function renderHomeHero(data = {}) {
  return renderCampaignHeroSlides(homeHeroCampaigns(data));
}

/**
 * A homepage category card.
 *
 * Deliberately not a small product card. A product card is a portrait: photo on
 * top, then name, rating, price, buttons. This is a landscape plate -- artwork
 * on one side, a name and a way in on the other -- so a shopper can tell at a
 * glance which of the two rails they are looking at without reading either.
 *
 * The Category model has carried `image` and `icon` since it was written and
 * the card ignored both, which is why every one of these was a title on a plain
 * white rectangle. A category with a photo gets the photo; one without gets the
 * botanical sprig the rest of the site is drawn with, tinted from the palette
 * and varied by position so a row of them is not six identical marks.
 */
function categoryCard(category = {}, index = 0) {
  const title = escapeHtml(category.title || 'دسته‌بندی');
  const image = category.image || category.icon || '';
  const art = image
    ? `<img src="${escapeHtml(image)}" alt="" loading="lazy" decoding="async" data-image-fallback="/img-placeholder.svg">`
    : `<svg class="category-card-sprig" viewBox="0 0 120 70" aria-hidden="true" focusable="false"><use href="#cvSprig"/></svg>`;
  return `<a class="card category-card${image ? ' has-image' : ''}" href="/products?category=${escapeHtml(String(category._id || ''))}" style="--category-index:${index % 6}">
    <span class="category-card-art">${art}</span>
    <span class="category-card-copy">
      <b>${title}</b>
      <small>مشاهده محصولات</small>
    </span>
    <svg class="category-card-go" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m14 6-6 6 6 6"/></svg>
  </a>`;
}

function viewAllProductsCard(href = '/products') {
  return `<a class="card store-product-card home-product-card view-all-products-card" href="${escapeHtml(href)}" aria-label="مشاهده همه محصولات">
    <span class="view-all-products-icon" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" focusable="false"><path d="M19 12H5"></path><path d="m11 6-6 6 6 6"></path></svg>
    </span>
    <span class="view-all-products-title">مشاهده همه محصولات</span>
  </a>`;
}

function renderHomeStrip(items = [], state = {}, emptyText = '', viewAllHref = '/products') {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) return emptyText ? `<div class="card home-empty-state" role="status"><p>${escapeHtml(emptyText)}</p></div>` : '';
  return `${productGrid(list, state, emptyText)}${viewAllProductsCard(viewAllHref)}`;
}

function renderHomeSections(data, state = {}) {
  const campaigns = homeHeroCampaigns(data);
  const discountedList = Array.isArray(data.discounted) ? data.discounted : [];
  const flashList = Array.isArray(data.flashSale) ? data.flashSale : [];
  return {
    hero: renderCampaignHeroSlides(campaigns),
    categories: (data.categories || []).map((category, index) => categoryCard(category, index)).join('') || '<div class="card home-empty-state" role="status"><b>دسته‌بندی فعالی وجود ندارد</b><p>دسته‌بندی‌ها پس از تعریف در پنل مدیریت همین‌جا نمایش داده می‌شوند.</p></div>',
    discounted: discountedList.length ? renderHomeStrip(discountedList, state, '', '/products?discounted=true') : '',
    newest: renderHomeStrip(data.newest, state, 'محصول جدیدی ثبت نشده است', '/products?sort=newest'),
    bestSelling: renderHomeStrip(data.bestSelling, state, 'هنوز محصول پرفروشی ثبت نشده است', '/products?sort=bestselling'),
    flashSale: flashList.length ? renderHomeStrip(flashList, { ...state, flashCountdown: true }, '', '/products?flash=true') : ''
  };
}

function renderSmartBundle(items = [], totals = {}) {
  if (items.length < 2) return '';
  return `<section class="card smart-bundle" data-bundle-ids="${items.map((item) => String(item._id)).join(',')}">
    <div class="bundle-heading"><div><span>خرید همراه</span><h2>محصولات مرتبط</h2><p class="muted">این کالاها با محصول فعلی مرتبط‌اند. موجودی و قیمت هنگام افزودن دوباره بررسی می‌شود.</p></div></div>
    <div class="bundle-products">${items.map((item, index) => `<article><img src="${escapeHtml(item.thumbnail || '/img-placeholder.svg')}" alt="${escapeHtml(item.title || 'محصول')}"><div><small>${index ? 'محصول پیشنهادی' : 'انتخاب شما'}</small><b>${escapeHtml(item.title)}</b><span>${fmtHtml(activePrice(item))}</span></div></article>`).join('<i>+</i>')}</div>
    <div class="bundle-total"><div><small>جمع محصولات</small><strong>${fmtHtml(totals.finalAmount || 0)}</strong></div><button class="btn" type="button" data-bundle-add>افزودن پک به سبد</button></div>
  </section>`;
}

function renderProductManagerUi() {
  return {
    navHtml: '<a href="#manager">مدیریت</a>',
    sectionHtml: '<section id="manager" class="card panel-section"><div class="panel-section-intro"><div><span class="panel-eyebrow">دسترسی مدیر محصول</span><h2>محصولات و سفارش‌ها</h2><p class="muted">محصولات فروشگاه و روند آماده‌سازی سفارش‌ها را از همین بخش مدیریت کنید.</p></div></div><div class="manager-tabs row"><button class="btn" type="button" data-manager-resource="products">محصولات</button><button class="btn secondary" type="button" data-manager-resource="orders">سفارش‌ها</button></div><div id="managerWorkspace" class="manager-workspace"></div></section>'
  };
}



function richText(value = '') {
  return escapeHtml(value || '').replace(/\r?\n/g, '<br>');
}

function richProductText(value = '') {
  return sanitizeProductDescription(value || '') || 'توضیحی ثبت نشده است.';
}

function discussionDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function renderProductDiscussions(entries = [], productId = '') {
  const rows = Array.isArray(entries) ? entries : [];
  const byParent = new Map();
  rows.forEach((entry) => {
    const key = entry.parentId || '';
    if (!byParent.has(key)) byParent.set(key, []);
    byParent.get(key).push(entry);
  });
  const roots = [...(byParent.get('') || [])].reverse();
  const renderEntry = (entry, ancestry = new Set()) => {
    const id = String(entry._id || '');
    if (!id || ancestry.has(id)) return '';
    const nextAncestry = new Set(ancestry);
    nextAncestry.add(id);
    const author = entry.author || {};
    const ratingValue = Number(entry.rating || 0);
    const hasRating = !entry.deleted && author.isBuyer && ratingValue >= 1 && ratingValue <= 5;
    const ratingLabel = hasRating ? `${ratingValue.toLocaleString('fa-IR')} از ۵` : '';
    const badges = [
      entry.isQuestion ? '<span class="discussion-badge is-question">پرسش</span>' : '',
      author.isBuyer ? verifiedBuyerBadge() : '',
      author.isAdmin ? '<span class="discussion-badge is-admin">مدیریت چویل</span>' : ''
    ].filter(Boolean).join('');
    const buyerRatingHtml = hasRating
      ? `<div class="discussion-buyer-rating" role="img" aria-label="امتیاز خریدار: ${escapeHtml(ratingLabel)}"><span class="rating-stars" aria-hidden="true">${starIcons(ratingValue)}</span><b>${escapeHtml(ratingLabel)}</b></div>`
      : '';
    const childEntries = byParent.get(id) || [];
    const legacyReplyCount = entry.legacyAnswer ? 1 : 0;
    const replyCount = childEntries.length + legacyReplyCount;
    const threadToggle = replyCount ? `<button type="button" class="discussion-action discussion-thread-toggle" data-discussion-thread-toggle="${id}" aria-expanded="false">مشاهده پاسخ‌ها (${replyCount.toLocaleString('fa-IR')})</button>` : '';
    const actions = entry.deleted && !threadToggle ? '' : `<div class="discussion-actions">${threadToggle}${!entry.deleted && entry.canReply ? `<button type="button" class="discussion-action" data-discussion-reply="${id}" aria-expanded="false">پاسخ</button>` : ''}${!entry.deleted && entry.canDelete ? `<button type="button" class="discussion-action is-danger" data-discussion-delete="${id}" data-product-id="${escapeHtml(productId)}">حذف</button>` : ''}</div>`;
    const replyForm = entry.canReply && !entry.deleted ? `<form class="discussion-reply-form" data-discussion-reply-form="${id}" hidden><label class="sr-only" for="discussionReply-${id}">پاسخ شما</label><textarea class="input" id="discussionReply-${id}" name="message" placeholder="پاسخ خود را بنویسید" minlength="2" maxlength="1000" required></textarea><div class="discussion-reply-controls"><button class="btn" type="submit">ثبت پاسخ</button><button class="btn ghost" type="button" data-discussion-reply-cancel="${id}">انصراف</button></div></form>` : '';
    const legacyAnswer = entry.legacyAnswer ? `<div class="discussion-node is-legacy"><article class="discussion-card"><header class="discussion-card-head"><div><b class="discussion-author">${escapeHtml(entry.legacyAnswer.displayName || 'مدیریت چویل')}</b><span class="discussion-badge is-admin">مدیریت چویل</span></div></header><div class="discussion-message">${richText(entry.legacyAnswer.message || '')}</div></article></div>` : '';
    const children = childEntries.map((child) => renderEntry(child, nextAncestry)).join('');
    const replies = replyCount ? `<div class="discussion-children discussion-thread-replies" data-discussion-children="${id}" hidden>${legacyAnswer}${children}</div>` : '';
    return `<div class="discussion-node" id="discussion-${id}"><article class="discussion-card${entry.deleted ? ' is-deleted' : ''}${hasRating ? ' has-buyer-rating' : ''}"><header class="discussion-card-head"><div class="discussion-author-row"><b class="discussion-author">${escapeHtml(author.displayName || 'کاربر چویل')}</b>${badges}</div><div class="discussion-head-meta">${buyerRatingHtml}<time datetime="${escapeHtml(entry.createdAt || '')}">${escapeHtml(discussionDate(entry.createdAt))}</time></div></header><div class="discussion-message">${entry.deleted ? `<span class="discussion-deleted">${escapeHtml(entry.removedNotice || 'این پیام حذف شده است.')}</span>` : richText(entry.message || '')}</div>${actions}${replyForm}</article>${replies}</div>`;
  };
  return roots.length ? roots.map((entry) => renderEntry(entry)).join('') : '<div class="discussion-empty"><b>هنوز پیامی ثبت نشده است</b><span>اولین نظر یا پرسش این محصول را شما بنویسید.</span></div>';
}

/* The first product-detail renderer lived here. It was superseded by
   renderProductDetailWithVolumes, which is what the module exports under the
   name `renderProductDetail` -- so this one had been shadowed by its own
   replacement and called by nothing for some time. It still carried the old
   two-card layout with «نظرات و پرسش‌ها» as a section separate from the
   ratings, which is the split this round merged, so leaving it would have left
   a second, stale answer to the question this round just settled. */

function renderCart(cart = {}) {
  const currentItems = (cart.items || []).filter((item) => item.product);
  const laterItems = (cart.savedForLater || []).filter((item) => item.product);
  const summary = cart.summary;
  const couponValue = escapeHtml(cart.couponCode || '');
  const summaryCard = summary ? `<div class="card cart-summary"><p><span>جمع کالاها</span><b>${fmtHtml(summary.subtotal)}</b></p><p><span>تخفیف</span><b class="discount-amount">${fmtHtml(summary.discountTotal)}</b></p>${summary.couponMessage ? `<p class="coupon-state">${escapeHtml(summary.couponMessage)}</p>` : ''}<h3><span>قابل پرداخت</span><b>${fmtHtml(summary.finalAmount)}</b></h3></div>` : '';
  const cartRows = currentItems.map((item) => `<div class="card cart-item"><a href="/product/${escapeHtml(item.product.slug)}"><img class="thumb" src="${escapeHtml(item.product.thumbnail || '/img-placeholder.svg')}"></a><div><h3><a href="/product/${escapeHtml(item.product.slug)}">${escapeHtml(item.product.title)}</a></h3><p class="price">${fmtHtml(activePrice(item.product))}</p><p>${escapeHtml(item.variantSku || '')}</p></div><button class="btn ghost" data-save-later="${item.product._id}" data-variant-sku="${escapeHtml(item.variantSku || '')}">خرید بعدی</button><button class="btn ghost" data-cart-remove="${item.product._id}">حذف</button></div>`).join('');
  const laterRows = laterItems.map((item) => `<div class="card cart-item"><a href="/product/${escapeHtml(item.product.slug)}"><img class="thumb" src="${escapeHtml(item.product.thumbnail || '/img-placeholder.svg')}"></a><div><h3><a href="/product/${escapeHtml(item.product.slug)}">${escapeHtml(item.product.title)}</a></h3><p>${escapeHtml(item.variantSku || '')}</p></div><button class="btn" data-move-cart="${item.product._id}" data-variant-sku="${escapeHtml(item.variantSku || '')}">انتقال به سبد فعلی</button></div>`).join('');
  return `<div class="cart-tabs"><a class="btn" href="#currentCart">سبد خرید فعلی</a><a class="btn secondary" href="#nextCart">سبد خرید بعدی</a></div><div class="cart-stage"><section id="currentCart" class="list cart-panel">${currentItems.length ? `<form id="couponForm" class="card row"><input class="input" name="couponCode" placeholder="کد تخفیف" value="${couponValue}"><button class="btn">اعمال کد</button></form>${cartRows}${summaryCard}<a class="btn" href="/checkout">ثبت سفارش</a>` : '<div class="card">سبد خرید فعلی شما خالی است</div>'}</section><section id="nextCart" class="list cart-panel">${laterItems.length ? laterRows : '<div class="card">سبد خرید بعدی خالی است</div>'}</section></div>`;
}

function renderCartWithVolumes(cart = {}) {
  const currentItems = (cart.items || []).filter((item) => item.product);
  const laterItems = (cart.savedForLater || []).filter((item) => item.product);
  const summary = cart.summary;
  const summaryError = escapeHtml(cart.summaryError || '');
  const couponValue = escapeHtml(cart.couponCode || '');
  const itemMeta = (item) => {
    const variant = (item.product?.variants || []).find((entry) => entry.sku === item.variantSku);
    const volume = variant?.capacity || variant?.title || (item.product?.specifications || []).find((row) => /حجم|ظرفیت/i.test(String(row.key || '')))?.value || 'حجم استاندارد';
    // The same function the basket is totalled with, so the line and the sum
    // cannot disagree about what a campaign did to this item.
    const price = Number(effectivePrice(item.product || {}, variant || null) || 0);
    const stock = Number(variant ? variant.stock : item.product?.stock || 0);
    const quantity = Math.max(1, Number(item.quantity || 1));
    const image = variant?.image || item.product?.thumbnail || '/img-placeholder.svg';
    // Stock comes from the product document the server just loaded, so it is
    // live rather than whatever the browser last cached. At the variant level:
    // one volume can be gone while the others are fine.
    const outOfStock = stock <= 0;
    const overStock = !outOfStock && quantity > stock;
    return { volume, price, stock, quantity, image, outOfStock, overStock };
  };
  // A line that cannot be bought must not be counted, and must not let the
  // customer walk into a checkout that will refuse them.
  const blockedItems = currentItems.filter((item) => itemMeta(item).outOfStock || itemMeta(item).overStock);
  const hasBlockingItems = blockedItems.length > 0;
  // The cart shows what the goods cost. Shipping depends on a method the
  // customer has not chosen yet, so it is added at checkout; quoting a total
  // here that the checkout then changes is worse than not quoting one.
  const goodsTotal = summary ? Math.max(0, Number(summary.goodsTotal ?? (Number(summary.subtotal || 0) - Number(summary.discountTotal || 0)))) : 0;
  const summaryCard = summary ? `<div class="card cart-summary"><p><span>جمع کالاها</span><b>${fmtHtml(summary.subtotal)}</b></p><p><span>تخفیف</span><b class="discount-amount">${fmtHtml(summary.discountTotal)}</b></p><h3><span>مجموع سبد خرید</span><b>${fmtHtml(goodsTotal)}</b></h3><p class="cart-summary-note">هزینه ارسال در مرحله تسویه حساب و پس از انتخاب روش ارسال محاسبه می‌شود.</p></div>` : '';
  const cartRows = currentItems.map((item) => {
    const meta = itemMeta(item);
    const id = String(item.product._id);
    const sku = escapeHtml(item.variantSku || '');
    const blocked = meta.outOfStock || meta.overStock;
    return `<article class="card cart-item cart-line${blocked ? ' is-unavailable' : ''}"${blocked ? ' aria-describedby="cartUnavailable-' + id + '"' : ''} data-cart-line="${id}" data-variant-sku="${sku}">
      ${meta.outOfStock ? `<p class="cart-line-unavailable" id="cartUnavailable-${id}" role="alert">موجودی این محصول به اتمام رسیده</p>` : ''}
      ${meta.overStock ? `<p class="cart-line-unavailable" id="cartUnavailable-${id}" role="alert">تنها ${meta.stock.toLocaleString('fa-IR')} عدد از این محصول موجود است</p>` : ''}
      <a class="cart-line-media" href="/product/${escapeHtml(item.product.slug)}"><img class="thumb" src="${escapeHtml(meta.image)}" alt="${escapeHtml(item.product.title || 'محصول')}" loading="lazy" decoding="async" data-image-fallback="/img-placeholder.svg"></a>
      <div class="cart-line-info"><h3><a href="/product/${escapeHtml(item.product.slug)}">${escapeHtml(item.product.title)}</a></h3><p class="cart-volume"><span>حجم انتخاب‌شده</span><b>${escapeHtml(meta.volume)}</b></p><p class="cart-stock">${meta.stock > 0 ? `${meta.stock.toLocaleString('fa-IR')} عدد موجود` : 'ناموجود'}</p></div>
      <div class="cart-line-unit"><small>قیمت واحد</small><b>${fmtHtml(meta.price)}</b></div>
      <!-- The same coalescing stepper the product cards use, so a burst of taps
           here is one request too. data-variant-fixed is what keeps this line
           showing its own size when the same perfume is in the basket twice,
           and data-min-quantity keeps the floor at one: removing a line is the
           حذف button's job, not an accident of tapping the minus once too often. -->
      <div class="cart-quantity" role="group" aria-label="تعداد ${escapeHtml(item.product.title)}"
        data-product-cart-control data-product-id="${id}" data-variant-sku="${sku}"
        data-variant-fixed="true" data-min-quantity="1" data-stock="${Number(meta.stock) || 0}">
        <button type="button" data-product-cart-step="-1" data-variant-sku="${sku}" aria-label="کاهش تعداد" ${meta.quantity <= 1 || meta.outOfStock ? 'disabled' : ''}>−</button>
        <output data-product-cart-count aria-live="polite" aria-atomic="true">${meta.quantity.toLocaleString('fa-IR')}</output>
        <button type="button" data-product-cart-step="1" data-variant-sku="${sku}" aria-label="افزایش تعداد" ${meta.quantity >= meta.stock || meta.outOfStock ? 'disabled' : ''}>+</button>
      </div>
      <div class="cart-line-total"><small>جمع این کالا</small><b>${fmtHtml(meta.price * meta.quantity)}</b></div>
      <div class="cart-line-actions"><button class="btn ghost" type="button" data-save-later="${id}" data-variant-sku="${sku}">خرید بعدی</button><button class="cart-remove-btn" type="button" data-cart-remove="${id}" data-variant-sku="${sku}" aria-label="حذف ${escapeHtml(item.product.title)} از سبد">حذف</button></div>
    </article>`;
  }).join('');
  const laterRows = laterItems.map((item) => {
    const meta = itemMeta(item);
    return `<article class="card cart-item saved-cart-line${meta.outOfStock ? ' is-unavailable' : ''}"><a class="cart-line-media" href="/product/${escapeHtml(item.product.slug)}"><img class="thumb" src="${escapeHtml(meta.image)}" alt="${escapeHtml(item.product.title || 'محصول')}" loading="lazy" decoding="async" data-image-fallback="/img-placeholder.svg"></a>${meta.outOfStock ? '<p class="cart-line-unavailable" role="status">موجودی این محصول به اتمام رسیده</p>' : ''}<div class="cart-line-info"><h3>${escapeHtml(item.product.title)}</h3><p class="cart-volume"><span>حجم</span><b>${escapeHtml(meta.volume)}</b></p></div><button class="btn" type="button" data-move-cart="${item.product._id}" data-variant-sku="${escapeHtml(item.variantSku || '')}"${meta.outOfStock ? ' disabled' : ''}>انتقال به سبد فعلی</button></article>`;
  }).join('');
  // Discount codes are entered during checkout now, so the cart has no coupon
  // box. The code itself still lives on the cart server-side and is still
  // honoured by checkout; only this entry point moved.
  const blockingNotice = hasBlockingItems
    ? `<div class="card cart-blocking-notice" role="alert"><b>یکی از کالاهای سبد شما موجود نیست</b><p>برای ادامه خرید، کالاهای ناموجود را حذف کنید یا به «خریدهای بعدی» منتقل کنید.</p></div>`
    : '';
  const checkoutEnabled = cart.checkoutEnabled !== false;
  const checkoutAction = summary
    ? (hasBlockingItems
      ? '<button class="btn cart-checkout-action" type="button" disabled aria-describedby="cartBlockingHint">ادامه و ثبت سفارش</button><p class="cart-checkout-hint" id="cartBlockingHint">تا زمانی که کالای ناموجود در سبد باشد، امکان ثبت سفارش نیست.</p>'
      : (checkoutEnabled
        ? '<a class="btn cart-checkout-action" href="/checkout">ادامه و ثبت سفارش</a>'
        : '<button class="btn cart-checkout-action" type="button" data-checkout-disabled="true">ادامه و ثبت سفارش</button>'))
    : '';
  return `<div class="cart-tabs" aria-label="بخش‌های سبد خرید"><a class="btn" href="#currentCart">سبد خرید فعلی</a><a class="btn secondary" href="#nextCart">خریدهای بعدی</a></div><div class="cart-stage"><section id="currentCart" class="list cart-panel">${currentItems.length ? `${summaryError ? `<div class="card cart-summary-error" role="alert">${summaryError}</div>` : ''}${blockingNotice}${cartRows}${summaryCard}${checkoutAction}` : '<div class="card cart-empty-state" role="status"><b>سبد خرید شما خالی است</b><a class="btn" href="/products">مشاهده محصولات</a></div>'}</section><section id="nextCart" class="list cart-panel">${laterItems.length ? laterRows : '<div class="card cart-empty-state" role="status">محصولی برای خرید بعدی ذخیره نشده است</div>'}</section></div>`;
}

/* --------------------------------------------------------------------------
 * Ratings, as they appear on the storefront.
 *
 * One star renderer for the card, the product page and each individual review,
 * so a four-and-a-half anywhere is drawn the same way. The stars are one
 * decorative element to a screen reader -- the number beside them is the real
 * content, and repeating five glyphs as text would only get in the way.
 * -------------------------------------------------------------------------- */

function starIcons(value) {
  const rounded = Math.round(Number(value || 0) * 2) / 2;
  return Array.from({ length: 5 }, (unused, index) => {
    const position = index + 1;
    const state = rounded >= position ? 'is-full' : (rounded >= position - 0.5 ? 'is-half' : 'is-empty');
    return `<span class="rating-star ${state}"></span>`;
  }).join('');
}

/**
 * The average and how many people it is built from.
 *
 * A product nobody has rated says so rather than showing an empty five stars,
 * which reads as five zeroes and is worse than silence.
 */
function ratingSummary(product = {}, { compact = false } = {}) {
  const count = Number(product.ratingCount || 0);
  const average = Number(product.ratingAverage || 0);
  if (!count || !average) {
    return compact ? '' : '<p class="rating-empty">هنوز امتیازی برای این محصول ثبت نشده است.</p>';
  }
  const label = `${average.toLocaleString('fa-IR')} از ۵، بر پایه ${count.toLocaleString('fa-IR')} نظر`;
  return `<div class="rating-summary${compact ? ' rating-summary--compact' : ''}" role="img" aria-label="${escapeHtml(label)}">
    <span class="rating-stars" aria-hidden="true">${starIcons(average)}</span>
    <b>${average.toLocaleString('fa-IR')}</b>
    <small>(${count.toLocaleString('fa-IR')} نظر)</small>
  </div>`;
}

/** The small, understated mark that a reviewer actually bought the thing. */
function verifiedBuyerBadge() {
  return `<span class="review-verified" title="این نظر از خریدار تأییدشده این محصول است">
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m5 12.5 4.5 4.5L19 7.5"></path></svg>خریدار
  </span>`;
}

function renderProductReviews(reviews = [], product = {}) {
  const list = Array.isArray(reviews) ? reviews : [];
  if (!list.length) {
    return `<div class="review-empty"><b>هنوز نظری ثبت نشده است</b><p>اولین نفری باشید که تجربه‌اش را می‌نویسد؛ ثبت نظر پس از تحویل سفارش ممکن است.</p></div>`;
  }
  const rows = list.map((review, index) => {
    const name = escapeHtml(review.user?.fullName || 'خریدار چویل');
    const rating = Number(review.rating || 0);
    const label = `${rating.toLocaleString('fa-IR')} از ۵`;
    // The stars sit with the badge rather than across the row from it: the two
    // together are one statement -- this person bought it, and this is what
    // they thought of it -- and reading them as a pair is the point.
    return `<article class="review-item"${index >= 10 ? ' hidden data-review-extra' : ''}>
      <header class="review-head">
        <div class="review-author"><b>${name}</b></div>
        <div class="review-credentials">
          ${review.verifiedBuyer ? verifiedBuyerBadge() : ''}
          <span class="rating-stars review-stars" role="img" aria-label="${escapeHtml(label)}">${starIcons(rating)}<small aria-hidden="true">${escapeHtml(label)}</small></span>
        </div>
      </header>
      ${review.comment ? `<p class="review-comment">${escapeHtml(review.comment)}</p>` : ''}
      ${review.adminReply ? `<p class="review-reply"><b>پاسخ چویل:</b> ${escapeHtml(review.adminReply)}</p>` : ''}
    </article>`;
  }).join('');
  return `<div class="review-list" data-review-list data-visible-count="10">${rows}</div>${list.length > 10 ? `<div class="review-pagination"><button class="btn ghost" type="button" data-review-less hidden>نمایش کمتر</button><button class="btn secondary" type="button" data-review-more>نمایش ۱۰ نظر دیگر</button></div>` : ''}`;
}

/**
 * The rating form, drawn only for someone the server has said may use it.
 *
 * Not disabled for everyone else -- absent. A greyed-out star row is an
 * invitation the page then refuses, and the refusal is the first thing a
 * visitor learns about reviewing here. What they get instead is one line saying
 * when it opens up, and the reviews themselves, which is what they came for.
 *
 * `canReview` is computed from a delivered order; the write route checks the
 * same thing again, so this is what to show rather than the control itself.
 */
function renderReviewForm(data = {}) {
  const product = data.product || {};
  const id = escapeHtml(String(product._id || ''));
  if (!data.canReview) {
    return `<p class="review-locked">ثبت نظر برای این محصول پس از تحویل سفارش شما فعال می‌شود.</p>`;
  }
  const mine = data.myReview || null;
  const current = Number(mine?.rating || 0);
  return `<form class="review-form" data-review-form data-product-id="${id}">
    <span class="review-form-title">${mine ? 'نظر شما درباره این محصول' : 'نظرتان را درباره این محصول بنویسید'}</span>
    ${mine ? '<p class="review-mine-note">نظر قبلی شما اینجاست. اگر دوباره ثبت کنید، جایگزین می‌شود.</p>' : ''}
    <label class="review-comment-field">توضیح شما <small>اختیاری</small>
      <textarea class="input" name="comment" rows="3" maxlength="1200" placeholder="اگر دوست داشتید، تجربه‌تان را بنویسید">${escapeHtml(mine?.comment || '')}</textarea>
    </label>
    <fieldset class="review-stars-input">
      <legend>امتیاز شما</legend>
      <div class="review-star-row" data-review-stars data-rating="${current || 0}">
        ${[1, 2, 3, 4, 5].map((value) => `<label class="review-star-option">
          <input type="radio" name="rating" value="${value}" ${current === value ? 'checked' : ''} required>
          <span class="rating-star" aria-hidden="true"></span>
          <span class="sr-only">${value.toLocaleString('fa-IR')} ستاره</span>
        </label>`).join('')}
      </div>
    </fieldset>
    <button class="btn" type="submit">${mine ? 'به‌روزرسانی نظر' : 'ثبت نظر'}</button>
  </form>`;
}

function renderProductDetailWithVolumes(data, state = {}) {
  const product = data.product || {};
  const id = String(product._id || '');
  const isInCart = state.cart?.has(id);
  const isFavorite = state.wishlist?.has(id);
  // The client sends its compare list up as a query param, so the button can be
  // rendered in the right state instead of flipping after hydration.
  const inCompare = state.compare?.has(id);
  const variants = Array.isArray(product.variants) ? product.variants : [];
  const totalStock = variants.length ? variants.reduce((sum, item) => sum + Number(item.stock || 0), 0) : Number(product.stock || 0);
  const volumeSpec = (product.specifications || []).find((row) => /حجم|ظرفیت/i.test(String(row.key || '')))?.value || 'حجم استاندارد محصول';
  const volumeOptions = variants.map((variant) => {
    // effectivePrice, not variant.discountPrice: the number in this list is the
    // one the shopper is quoted when they pick a volume, so it has to include
    // whatever campaign is running. Reading the raw field is what kept every
    // percentage discount off this page.
    const price = Number(effectivePrice(product, variant) || 0);
    // What the discount came off, so switching volume moves the struck price
    // with the paid one instead of leaving the cheapest volume's behind.
    const was = Number(variant.price || product.price || 0);
    const label = variant.capacity || variant.title || variant.sku;
    return `<option value="${escapeHtml(variant.sku)}" data-price="${price}" data-was="${was}" ${Number(variant.stock || 0) < 1 ? 'disabled' : ''}>${escapeHtml(label)} · ${Number(variant.stock || 0) > 0 ? `${fmt(price)} · موجود` : 'ناموجود'}</option>`;
  }).join('');
  const singleVariant = variants.length === 1 ? variants[0] : null;
  const purchaseSelector = variants.length > 1
    ? `<div class="volume-purchase-box cv-volume-anchor" data-volume-anchor>
        <label for="variantSku"><span>حجم محصول</span></label>
        <button type="button" class="input cv-volume-trigger" data-volume-trigger aria-haspopup="listbox" aria-expanded="false">
          <span class="cv-volume-trigger-text" data-volume-trigger-text>یک حجم را انتخاب کنید</span>
          <svg class="cv-volume-chevron" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"></path></svg>
        </button>
        <select class="input volume-select cv-volume-native" id="variantSku" tabindex="-1" aria-hidden="true" required><option value="">یک حجم را انتخاب کنید</option>${volumeOptions}</select>
      </div>`
    : singleVariant
      ? `<div class="volume-purchase-box volume-single"><span>حجم محصول</span><b>${escapeHtml(singleVariant.capacity || singleVariant.title || singleVariant.sku)}</b><input id="variantSku" type="hidden" value="${escapeHtml(singleVariant.sku || '')}"></div>`
      : `<div class="volume-purchase-box volume-single"><span>حجم محصول</span><b>${escapeHtml(volumeSpec)}</b></div>`;
  const unavailableVariants = variants.filter((variant) => Number(variant.stock || 0) < 1);
  const stockNotice = unavailableVariants.length
    ? `<div class="stock-notice-box"><label>وقتی این حجم موجود شد خبر بده<select class="input" data-stock-notice-variant>${unavailableVariants.map((variant) => `<option value="${escapeHtml(variant.sku)}">${escapeHtml(variant.capacity || variant.title || variant.sku)}</option>`).join('')}</select></label><button class="btn ghost" type="button" data-stock-notice="${id}">ثبت اطلاع‌رسانی</button></div>`
    : (!variants.length && totalStock < 1
      ? `<div class="stock-notice-box"><span>این محصول فعلاً ناموجود است.</span><button class="btn ghost" type="button" data-stock-notice="${id}">وقتی موجود شد خبر بده</button></div>`
      : '');
  /* The headline price, and what it came off.
     cardPricing() answers both for the cheapest volume, which is exactly what
     this row shows -- so the product page and the card that led here quote the
     same number and mark the same discount, instead of one of them quietly
     ignoring the campaign. */
  const { price: displayPrice, was: displayWas } = cardPricing(product);
  const hasDiscount = displayWas > 0 && displayPrice > 0 && displayPrice < displayWas;
  const discountPercent = hasDiscount ? Math.round(((displayWas - displayPrice) / displayWas) * 100) : 0;
  // Always in the markup, hidden when there is nothing to strike: picking a
  // volume that is on discount has to be able to reveal it without rebuilding
  // the row.
  const priceWas = `<span class="product-price-was" data-product-price-was${hasDiscount ? '' : ' hidden'}><del data-product-was-amount>${hasDiscount ? fmtHtml(displayWas) : ''}</del><span class="product-price-off" data-product-off>${hasDiscount ? `${discountPercent.toLocaleString('fa-IR')}٪` : ''}</span></span>`;
  const productSpecifications = displayedProductSpecifications(product);
  const specEntries = Array.isArray(productSpecifications) ? productSpecifications.map((row) => [row.key, row.value]) : Object.entries(productSpecifications || {});
  const specTable = specEntries.length ? `<div class="product-specs-under-image"><h3>مشخصات محصول</h3><table class="table"><tbody>${specEntries.map(([key, value]) => `<tr><th>${escapeHtml(key)}</th><td>${escapeHtml(value)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="product-specs-under-image"><p class="muted">مشخصاتی ثبت نشده است.</p></div>';
  const discussionRows = renderProductDiscussions(data.discussions, id);
  return `<nav class="breadcrumbs" aria-label="مسیر صفحه"><a href="/">خانه</a><span aria-hidden="true">/</span><a href="/products">محصولات</a><span aria-hidden="true">/</span><span>${escapeHtml(product.title || '')}</span></nav>
    <div class="product-detail-grid">
      <div class="card product-media-specs"><div class="product-main-image"><img class="thumb" src="${escapeHtml(product.thumbnail || '/img-placeholder.svg')}" alt="${escapeHtml(product.imageAlt || product.title || 'محصول')}" decoding="async" data-image-fallback="/img-placeholder.svg"></div>${specTable}</div>
      <div class="card product-detail-main"><span class="product-category-label">${escapeHtml(product.categoryLabel || product.category?.title || 'محصول چویل')}</span><h1>${escapeHtml(product.title || '')}</h1>${product.shortDescription ? `<p class="product-short-description">${escapeHtml(product.shortDescription)}</p>` : ''}<div class="product-price-row"><div><small>${variants.length > 1 ? 'شروع قیمت از' : 'قیمت محصول'}</small>${priceWas}<h2 class="price" data-product-volume-price>${fmtHtml(displayPrice)}</h2></div><span class="product-stock-pill ${totalStock > 0 ? 'is-available' : 'is-unavailable'}">${totalStock > 0 ? 'موجود' : 'ناموجود'}</span></div>${ratingSummary(product, { compact: true })}<p class="product-code">کد کالا <b dir="ltr">${escapeHtml(product.productCode || '—')}</b></p>${purchaseSelector}<div class="product-purchase-actions">${productCartControl({ id, title: product.title || 'محصول', variants, stock: totalStock, state, variant: 'page' })}<button class="btn secondary" data-favorite="${id}" aria-pressed="${Boolean(isFavorite)}">${isFavorite ? 'حذف از علاقه‌مندی‌ها' : 'افزودن به علاقه‌مندی‌ها'}</button><button class="btn ghost product-compare-action" type="button" data-compare="${id}" data-compare-add="افزودن به مقایسه" data-compare-remove="حذف از مقایسه" aria-pressed="${Boolean(inCompare)}">${inCompare ? 'حذف از مقایسه' : 'افزودن به مقایسه'}</button></div>${stockNotice}</div>
    </div>
    <div id="smartBundle" data-product-id="${id}"></div>
    <section class="card product-description product-section-card"><header class="product-section-head"><span>معرفی محصول</span><h2>توضیحات محصول</h2></header><div class="product-description-copy">${richProductText(product.description)}</div></section>
    <section class="related-products-section"><div class="section-title"><h2>محصولات مرتبط</h2><a href="/products">مشاهده همه محصولات</a></div><div class="grid related-grid">${productGrid(data.related || [], state, 'محصول مرتبطی وجود ندارد')}</div></section>
    <section class="card product-reviews-section product-section-card" id="productReviews">
      <header class="product-section-head"><span>نظرات خریداران و پرسش‌ها</span><h2>پرسش و گفت‌وگو</h2></header>
      <div class="qa-layout qa-layout--unified" id="productDiscussions">
        <div class="discussion-head">
          <p class="muted">تجربه خرید، دیدگاه یا پرسش خود را درباره این محصول بنویسید.${data.canReview ? ' به‌عنوان خریدار این محصول می‌توانید امتیاز ستاره‌ای نیز ثبت کنید.' : ''}</p>
        </div>
        <div class="discussion-list">${discussionRows}</div>
        <form id="discussionForm" class="list discussion-form">
          <label for="productDiscussion">نظر یا پرسش شما</label>
          <textarea class="input" id="productDiscussion" name="message" placeholder="متن نظر یا پرسش خود را بنویسید" required minlength="3" maxlength="1000"></textarea>
          ${data.canReview ? `<fieldset class="review-stars-input discussion-rating-field">
            <legend>امتیاز شما به این محصول <small>(ویژه خریداران — اختیاری)</small></legend>
            <div class="review-star-row" data-review-stars data-rating="${Number(data.myReview?.rating || 0)}">
              ${[1, 2, 3, 4, 5].map((value) => `<label class="review-star-option">
                <input type="radio" name="rating" value="${value}" ${Number(data.myReview?.rating || 0) === value ? 'checked' : ''}>
                <span class="rating-star" aria-hidden="true"></span>
                <span class="sr-only">${value.toLocaleString('fa-IR')} ستاره</span>
              </label>`).join('')}
            </div>
            <small class="discussion-rating-word" data-review-word>${Number(data.myReview?.rating || 0) ? `${Number(data.myReview.rating).toLocaleString('fa-IR')} از ۵ ستاره` : 'برای ثبت امتیاز، ستاره‌ها را انتخاب کنید'}</small>
          </fieldset>` : ''}
          <label class="discussion-question-check"><input type="checkbox" name="isQuestion"><span>سوالی در مورد محصول نوشتید؟</span></label>
          <button class="btn" type="submit">ثبت پیام</button>
        </form>
      </div>
    </section>`;
}

module.exports = { activePrice, cardPricing, cardRating, discountEndsAt, flashSectionEndsAt, starIcons, ratingSummary, renderProductReviews, renderReviewForm, productCard: productCardWithVolumes, productGrid, renderPerfumeRecommendations, renderHomeSections, renderHomeHero, homeHeroCampaigns, renderProductDetail: renderProductDetailWithVolumes, renderSmartBundle, renderCart: renderCartWithVolumes, renderProductManagerUi };
