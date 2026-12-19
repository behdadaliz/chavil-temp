/* Chavill JS chunk: catalog, cart, checkout, user panel hydration. */
const NEWSLETTER_FLAG = 'chavillNewsletterSubscribed';
// The last /checkout/prefill payload, so the confirmation step can quote the
// stock hold duration the server actually uses.
let checkoutPrefill = null;

function newsletterAlreadySubscribed() {
  try {
    return localStorage.getItem(NEWSLETTER_FLAG) === 'true';
  } catch {
    return false;
  }
}

// The shell ships the section with `hidden`, so it never flashes in. It is only
// revealed once we know the visitor is NOT subscribed - the server payload is
// authoritative for a signed-in user, and the local flag covers signed-out
// visits and reloads on the same browser.
function syncNewsletterVisibility(show, hide) {
  const user = currentAuth.user;
  if (user) {
    if (user.newsletterEnabled !== false) {
      try { localStorage.setItem(NEWSLETTER_FLAG, 'true'); } catch { /* private mode */ }
      hide();
      return;
    }
    // Explicitly opted out on the server: clear a stale local flag and re-offer.
    try { localStorage.removeItem(NEWSLETTER_FLAG); } catch { /* private mode */ }
    show();
    return;
  }
  // Signed out: keep the existing prompt-to-log-in behaviour unless this browser
  // has already completed a subscription.
  if (newsletterAlreadySubscribed()) hide();
  else show();
}

/* --------------------------------------------------------------------------
 * «پیشنهاد ویژه»: the clock.
 *
 * One clock, in the section's own box, counting to the first card that will
 * leave. Each card carries the instant its discount ends, as an ISO string the
 * server wrote; nothing here decides when an offer is over, it only reads those
 * instants and redraws. A card whose moment has passed goes, because the price
 * printed on it is no longer the price, and when the last one goes the section
 * goes with it -- a label promising an offer above an empty rail is worse than
 * no label at all. None of it needs a reload.
 *
 * Cards used to carry a clock each. Five of them counted the same second down
 * in five places, which is four more than the section needs.
 * -------------------------------------------------------------------------- */
let flashCountdownTimer = null;

/**
 * «۰۳:۱۴:۵۹», or «۲ روز ۰۳:۱۴:۵۹» once there is more than a day left.
 *
 * Days are named rather than counted into the hours: «۵۱:۱۴:۵۹» is a number
 * nobody reads as two days, and a batch can be set to run for a week.
 */
function flashClockText(remainingMs) {
  const total = Math.max(0, Math.floor(remainingMs / 1000));
  const faDigits = (value) => String(value).replace(/[0-9]/g, (digit) => '۰۱۲۳۴۵۶۷۸۹'[Number(digit)]);
  const pad = (value) => faDigits(String(value).padStart(2, '0'));
  const days = Math.floor(total / 86_400);
  const clock = `${pad(Math.floor(total / 3600) % 24)}:${pad(Math.floor(total / 60) % 60)}:${pad(total % 60)}`;
  return days ? `${faDigits(days)} روز ${clock}` : clock;
}

function tickFlashCountdowns() {
  const section = document.getElementById('flashSaleSection');
  const strip = document.getElementById('flashSale');
  if (!strip) { stopFlashCountdowns(); return; }
  const now = Date.now();
  let soonest = Infinity;
  strip.querySelectorAll('[data-flash-ends]').forEach((card) => {
    const remaining = new Date(card.dataset.flashEnds).getTime() - now;
    if (!Number.isFinite(remaining) || remaining <= 0) {
      // Its price has already reverted on the server; the card is now telling
      // the customer something untrue, so it goes rather than showing zeros.
      card.remove();
      return;
    }
    if (remaining < soonest) soonest = remaining;
  });

  if (soonest === Infinity) {
    if (section) section.hidden = true;
    stopFlashCountdowns();
    // The catalogue's copy of these products still carries the old price.
    invalidateApiCache(['catalog']);
    return;
  }

  // Batches activated at different times end at different moments, so the clock
  // counts to the nearest one and moves on to the next when that passes.
  const box = section?.querySelector('[data-flash-timer]');
  const clock = section?.querySelector('[data-flash-clock]');
  const text = flashClockText(soonest);
  if (clock && clock.textContent !== text) clock.textContent = text;
  // The last minute is worth noticing without being shouted at.
  box?.classList.toggle('is-ending', soonest < 60_000);
}

function stopFlashCountdowns() {
  if (flashCountdownTimer) clearInterval(flashCountdownTimer);
  flashCountdownTimer = null;
}

/**
 * Show the section if it has live cards, hide it if it does not, and keep the
 * clock running while it is on screen.
 */
function setupFlashCountdowns() {
  stopFlashCountdowns();
  const section = document.getElementById('flashSaleSection');
  const strip = document.getElementById('flashSale');
  if (!section || !strip) return;
  const live = strip.querySelectorAll('[data-flash-ends]').length;
  section.hidden = !live;
  if (!live) return;
  tickFlashCountdowns();
  flashCountdownTimer = setInterval(tickFlashCountdowns, 1000);
}

async function loadHome() {
  const compare = encodeURIComponent(readStoredIdList('compare', 4).join(','));
  const sections = ['hero', 'homeCategories', 'discounted', 'newest', 'bestSelling', 'flashSale'];
  sections.forEach((id) => {
    const section = document.getElementById(id);
    if (section) section.setAttribute('aria-busy', 'true');
  });
  try {
    const isCurrent = claimRender('home');
    const data = await api('/home?render=html&compare=' + compare, {
      cacheTtl: 12_000,
      cacheTags: ['catalog', 'content']
    });
    if (!data?.html || typeof data.html !== 'object') throw new Error('پاسخ صفحه اصلی کامل نیست');
    if (!isCurrent()) return;
    const hero = $('#hero');
    if (hero && hero.dataset.heroRendered === 'server') delete hero.dataset.heroRendered;
    else if (hero) hero.innerHTML = data.html.hero || '';
    const hasDiscounted = Array.isArray(data.discounted) && data.discounted.length > 0 && Boolean(data.html.discounted);
    const discountedSection = $('#discountedSection');
    if (discountedSection) discountedSection.hidden = !hasDiscounted;
    if ($('#discounted')) $('#discounted').innerHTML = hasDiscounted ? data.html.discounted : '';
    if ($('#homeCategories')) $('#homeCategories').innerHTML = data.html.categories || '';
    if ($('#newest')) $('#newest').innerHTML = data.html.newest || '';
    if ($('#bestSelling')) $('#bestSelling').innerHTML = data.html.bestSelling || '';
    if ($('#flashSale')) $('#flashSale').innerHTML = data.html.flashSale || '';
    setupFlashCountdowns();
    setupCampaignHeroSlider();
    const homeLead = () => $('#hero');
    if (!document.querySelector('.home-discovery-bar')) homeLead()?.insertAdjacentHTML('afterend', '<nav class="home-discovery-bar" aria-label="دسترسی سریع فروشگاه"><div class="home-discovery-links"><a href="/products?sort=bestselling">پرفروش‌ها</a><a href="/products?discounted=true">تخفیف‌دارها</a><a href="/products?available=true">محصولات موجود</a><a href="/compare">مقایسه</a></div></nav>');
    document.querySelector('.home-shop-intro')?.remove();
    if (!document.querySelector('.product-finder-entry')) document.querySelector('.home-discovery-bar')?.insertAdjacentHTML('afterend', '<section class="product-finder-entry"><div><h2>راهنمای انتخاب محصول</h2><p>چند مورد را انتخاب کنید تا محصول مناسب خودتان را پیدا کنید.</p></div><button class="btn" type="button" data-product-finder>شروع</button></section>');
    $('[data-product-finder]')?.addEventListener('click', openProductFinder);
  } catch (error) {
    const hero = $('#hero');
    if (hero) hero.innerHTML = `<div class="card home-load-error" role="alert"><b>نمایش پیشنهادها ممکن نشد</b><p>${escapeHtml(error.message)}</p><button class="btn" type="button" data-home-retry>تلاش دوباره</button></div>`;
    ['homeCategories', 'discounted', 'newest', 'bestSelling', 'flashSale'].forEach((id) => {
      const section = document.getElementById(id);
      if (section) section.innerHTML = '';
    });
    stopFlashCountdowns();
    const discountedSection = document.getElementById('discountedSection');
    if (discountedSection) discountedSection.hidden = true;
    const flashSection = document.getElementById('flashSaleSection');
    if (flashSection) flashSection.hidden = true;
    return;
  } finally {
    sections.forEach((id) => {
      const section = document.getElementById(id);
      if (section) section.removeAttribute('aria-busy');
    });
  }
  const newsletterSection = $('#newsletter');
  const hideNewsletter = () => { if (newsletterSection) newsletterSection.hidden = true; };
  const showNewsletter = () => { if (newsletterSection) newsletterSection.hidden = false; };
  syncNewsletterVisibility(showNewsletter, hideNewsletter);
  const newsletterButton = $('#newsletterJoinButton');
  if (newsletterButton && newsletterButton.dataset.bound !== 'true') newsletterButton.addEventListener('click', async () => {
    if (!currentAuth.user) {
      toast('برای عضویت باید وارد سایت شوید');
      setTimeout(() => { location.href = '/login'; }, 1500);
      return;
    }
    setButtonBusy(newsletterButton, true, 'در حال ثبت…');
    try {
      const response = await api('/newsletter', { method: 'POST', body: { source: 'homepage' } });
      toast(response.message);
      if (response.subscribed) {
        try { localStorage.setItem(NEWSLETTER_FLAG, 'true'); } catch { /* private mode */ }
        if (currentAuth.user) currentAuth.user.newsletterEnabled = true;
        hideNewsletter();
      }
    } catch (error) {
      toast(error.message);
    } finally {
      setButtonBusy(newsletterButton, false);
    }
  });
  if (newsletterButton) newsletterButton.dataset.bound = 'true';
}

/**
 * Render one filter field per root category the server sent back.
 *
 * The options are checkboxes rather than a select: several options inside one
 * field are allowed (they widen that field), and a chip row reads better on a
 * phone than a multi-select. Fields the store does not have simply do not
 * appear -- there is no placeholder question.
 */
function finderFieldsMarkup(fields = []) {
  if (!fields.length) return '';
  return `<div class="finder-category-fields">${fields.map((field) => `
    <fieldset class="finder-field finder-wide finder-group" data-finder-group="${escapeHtml(field.id)}">
      <legend>${escapeHtml(field.title)}</legend>
      <div class="finder-chips">${field.options.map((option) => `
        <label class="finder-chip"><input type="checkbox" data-finder-option value="${escapeHtml(option.id)}"><span>${escapeHtml(option.label || option.title)}</span></label>
      `).join('')}</div>
    </fieldset>
  `).join('')}</div>`;
}

async function openProductFinder() {
  const modal = authFlowModal(`<div class="finder-modal-head"><div><h2>راهنمای انتخاب محصول</h2><p class="muted">چند مورد را انتخاب کنید تا محصول‌های مناسب را ببینید.</p></div></div><div class="finder-loading" data-finder-boot><i></i><div><b>در حال آماده‌سازی</b><span>دسته‌بندی‌های فروشگاه خوانده می‌شوند.</span></div></div>`);
  modal.classList.add('product-finder-overlay');
  modal.querySelector('.auth-flow-card')?.classList.add('product-finder-modal');

  // The questions come from the live category tree, so the modal cannot be
  // built until they arrive.
  let filters;
  try {
    filters = await api('/recommendations/filters', { cacheTtl: 60_000, cacheTags: ['finder'] });
  } catch (error) {
    modal.querySelector('[data-finder-boot]')?.replaceWith(Object.assign(document.createElement('p'), {
      className: 'finder-note',
      textContent: error.message
    }));
    return;
  }

  const fields = Array.isArray(filters?.fields) ? filters.fields : [];
  const priorities = Array.isArray(filters?.priorities) && filters.priorities.length
    ? filters.priorities
    : [{ value: 'value', title: 'قیمت و ارزش خرید' }];

  const body = modal.querySelector('[data-finder-boot]');
  if (!body) return;
  body.outerHTML = `<form class="perfume-finder-form" data-product-finder-form>
    ${finderFieldsMarkup(fields)}
    <div class="finder-field"><label for="finderPriority">اولویت اصلی</label><select id="finderPriority" name="priority">${priorities.map((item) => `<option value="${escapeHtml(item.value)}">${escapeHtml(item.title)}</option>`).join('')}</select></div>
    <div class="finder-field"><label for="finderBudget">حداکثر بودجه (تومان)</label><input id="finderBudget" class="input" type="number" name="budget" min="0" inputmode="numeric" placeholder="مثلاً ۵۰۰۰۰۰۰"></div>
    <div class="finder-field finder-wide"><label class="check-row"><input type="checkbox" name="giftBundle" value="true"> ساخت پک هدیه در همین بودجه</label></div>
    <button class="btn finder-submit" type="submit"><span>دیدن نتیجه</span><small>فقط از بین محصول‌های موجود</small></button>
  </form><div class="finder-results" data-finder-results aria-live="polite"></div>`;

  const form = modal.querySelector('[data-product-finder-form]');
  form?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const resultBox = modal.querySelector('[data-finder-results]');
    const submit = form.querySelector('button[type="submit"]');
    submit.disabled = true;
    resultBox.innerHTML = '<div class="finder-loading"><i></i><div><b>در حال بررسی محصول‌های موجود</b><span>انتخاب‌های شما با دسته‌بندی محصول‌ها تطبیق داده می‌شود.</span></div></div>';
    try {
      // One entry per field that has something ticked. An untouched field is
      // left out entirely rather than sent empty, so it does not narrow.
      const categories = {};
      form.querySelectorAll('[data-finder-group]').forEach((group) => {
        const chosen = [...group.querySelectorAll('[data-finder-option]:checked')].map((input) => input.value);
        if (chosen.length) categories[group.dataset.finderGroup] = chosen;
      });
      const result = await api('/recommendations/quiz', {
        method: 'POST',
        body: {
          categories,
          budget: form.elements.budget?.value || '',
          priority: form.elements.priority?.value || 'value',
          giftBundle: form.elements.giftBundle?.checked ? 'true' : ''
        }
      });

      const reopen = '<button class="btn ghost" type="button" data-finder-edit>تغییر معیارها</button>';
      if (!result.items?.length) {
        // Nothing matched. It is said plainly, with a way back to the filters --
        // no popular or random products are shown instead.
        resultBox.innerHTML = `<div class="finder-empty"><b>محصولی پیدا نشد</b><p>${escapeHtml(result.message)}</p><div class="row">${reopen}</div></div>`;
      } else {
        resultBox.innerHTML = `<div class="finder-result-head"><div><span>راهنمای انتخاب محصول</span><h3>${result.giftBundle ? 'پک هدیه پیشنهادی' : 'محصول‌های مناسب شما'}</h3><p class="muted">${escapeHtml(result.message)}${result.savedProfile ? ' انتخاب‌های شما برای دفعه بعد ذخیره شد.' : ''}</p></div><div class="row">${result.giftBundle ? '<button class="btn" type="button" data-gift-bundle-add>افزودن پک به سبد</button>' : ''}${reopen}</div></div><div class="perfume-match-list">${result.html}</div>`;
      }
      form.classList.add('is-collapsed');
      resultBox.querySelector('[data-finder-edit]')?.addEventListener('click', () => {
        form.classList.remove('is-collapsed');
        form.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      resultBox.querySelector('[data-gift-bundle-add]')?.addEventListener('click', async (clickEvent) => {
        const button = clickEvent.currentTarget;
        setButtonBusy(button, true, 'در حال بررسی موجودی…');
        try {
          const added = await api('/cart/bundle', { method: 'POST', body: { productIds: result.items.map((item) => item._id) } });
          toast(added.message);
          button.textContent = 'پک داخل سبد خرید است';
          button.disabled = true;
        } catch (error) {
          toast(error.message);
          setButtonBusy(button, false);
        }
      });
      resultBox.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (error) { resultBox.innerHTML = `<p class="finder-note">${escapeHtml(error.message)}</p>`; }
    finally { submit.disabled = false; }
  });
}


function setupCampaignHeroSlider() {
  const slider = document.querySelector('.campaign-hero-slider');
  if (!slider || slider.dataset.sliderBound) return;
  const slides = [...slider.querySelectorAll('.campaign-hero-slide')];
  if (!slides.length) return;
  slider.dataset.sliderBound = 'true';
  let index = 0;
  const show = (next) => {
    slides.forEach((slide, slideIndex) => {
      const active = slideIndex === next;
      slide.classList.toggle('is-active', active);
      slide.toggleAttribute('aria-hidden', !active);
    });
    slider.style.setProperty('--active-slide', next);
  };
  const go = (step) => {
    index = (index + step + slides.length) % slides.length;
    show(index);
  };
  slider.querySelector('[data-campaign-prev]')?.addEventListener('click', () => go(-1));
  slider.querySelector('[data-campaign-next]')?.addEventListener('click', () => go(1));
  show(0);
  if (slides.length < 2 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (window.campaignHeroTimer) clearInterval(window.campaignHeroTimer);
  const stop = () => {
    if (!window.campaignHeroTimer) return;
    clearInterval(window.campaignHeroTimer);
    window.campaignHeroTimer = null;
  };
  const start = () => {
    stop();
    if (!document.hidden) window.campaignHeroTimer = setInterval(() => go(1), 6500);
  };
  slider.addEventListener('pointerenter', stop);
  slider.addEventListener('pointerleave', start);
  slider.addEventListener('focusin', stop);
  slider.addEventListener('focusout', (event) => { if (!slider.contains(event.relatedTarget)) start(); });
  if (window.campaignVisibilityHandler) document.removeEventListener('visibilitychange', window.campaignVisibilityHandler);
  window.campaignVisibilityHandler = () => document.hidden ? stop() : start();
  document.addEventListener('visibilitychange', window.campaignVisibilityHandler);
  start();
}

async function loadProducts(target = '#products', params = '') {
  const pageQuery = new URLSearchParams(String(params || '').replace(/^\?/, ''));
  const search = new URLSearchParams(pageQuery);
  search.set('render', 'html');
  search.set('compare', readStoredIdList('compare', 4).join(','));
  const isCurrent = claimRender('products:' + target);
  const data = await api('/products?' + search.toString(), {
    cacheTtl: 15_000,
    cacheTags: ['catalog'],
    cancelKey: 'catalog-load'
  });
  document.querySelector('.search-correction-note')?.remove();
  if (!isCurrent()) return;
  // `render=html` is always requested above, so the server's markup is the only
  // thing that ever draws a card here. The fallback used to be a second card
  // implementation; an honest empty state is better than a divergent one.
  $(target).innerHTML = data.html || '<div class="card">با این عبارت محصولی پیدا نشد. نام یا دسته محصول را کوتاه‌تر بنویسید.</div>';
  if (data.typoCorrected) $(target)?.insertAdjacentHTML('beforebegin', '<div class="search-correction-note">نتیجه دقیقی پیدا نشد؛ نزدیک‌ترین محصولات به عبارت شما نمایش داده شده‌اند.</div>');
  setupProductFilters(data.filters || {});
  updateCatalogSummary(data, pageQuery);
  if (!data.items?.length) offerCatalogSuggestions(target);
}

/**
 * Never leave someone at a dead end.
 *
 * An empty result used to be a single sentence and nothing else, which on a
 * search that missed by one letter reads as "this shop has nothing". A few of
 * the shop's best sellers underneath give the person somewhere to go without
 * having to work out a better search first.
 *
 * Failure here is silent on purpose: the message above it is already correct,
 * and a suggestion strip that could not load is not worth an error.
 */
async function offerCatalogSuggestions(target) {
  const container = $(target);
  if (!container || container.querySelector('[data-catalog-suggestions]')) return;
  // Server-rendered, like every other grid on the site. This was the one place
  // still drawing cards from a second, client-side copy of the card markup --
  // which had drifted badly: no discount badge, no rating, a different action
  // row. Asking for render=html means there is now exactly one card.
  const data = await api('/products?sort=bestselling&limit=4&render=html').catch(() => null);
  if (!data?.html || !(data.items || []).length) return;
  container.insertAdjacentHTML('beforeend', `<section class="catalog-suggestions" data-catalog-suggestions>
    <h2>شاید این‌ها به کارتان بیاید</h2>
    <div class="grid catalog-product-grid catalog-suggestions-grid">${data.html}</div>
  </section>`);
}

function updateCatalogSummary(data = {}, query = new URLSearchParams()) {
  const total = Math.max(0, Number(data.total || 0));
  const page = Math.max(1, Number(data.page || 1));
  const pages = Math.max(0, Number(data.pages || 0));
  const count = $('#catalogResultCount');
  const activeTargets = [$('#catalogActiveFilters'), $('#catalogActiveFiltersDesktop')].filter(Boolean);
  if (count) count.textContent = total ? `${total.toLocaleString('fa-IR')} محصول پیدا شد` : 'محصولی پیدا نشد';
  const labels = [];
  if (query.get('search')) labels.push(`جست‌وجوی «${query.get('search').slice(0, 45)}»`);
  const categoryNames = new Map((data.filters?.categories || []).map((category) => [String(category._id), category.title]));
  String(query.get('category') || '').split(',').filter(Boolean).forEach((id) => labels.push(categoryNames.get(id) || 'دسته‌بندی انتخاب‌شده'));
  if (Number(query.get('minPrice') || 0) > 0) labels.push(`از ${fmtHtml(Number(query.get('minPrice')))}`);
  if (query.get('maxPrice')) labels.push(`تا ${fmtHtml(Number(query.get('maxPrice')))}`);
  if (query.get('available') === 'true') labels.push('فقط موجودها');
  if (query.get('discounted') === 'true') labels.push('تخفیف‌دارها');
  if (query.get('flash') === 'true') labels.push('تخفیف ویژه');
  const sortLabels = { cheapest: 'ارزان‌ترین', expensive: 'گران‌ترین', popular: 'محبوب‌ترین', bestselling: 'پرفروش‌ترین' };
  if (sortLabels[query.get('sort')]) labels.push(sortLabels[query.get('sort')]);
  for (const active of activeTargets) {
    const interactive = active.id === 'catalogActiveFilters';
    active.innerHTML = labels.length
      ? labels.map((label) => interactive ? `<button type="button" data-filter-chip>${escapeHtml(label)}</button>` : `<span>${escapeHtml(label)}</span>`).join('')
      : '<span>همه محصولات فروشگاه</span>';
    if (interactive) active.querySelectorAll('[data-filter-chip]').forEach((chip) => chip.addEventListener('click', () => setCatalogFiltersOpen(true)));
  }
  const pager = $('#catalogPager');
  if (!pager) return;
  if (pages <= 1) {
    pager.hidden = true;
    pager.replaceChildren();
    return;
  }
  const pageHref = (number) => {
    const next = new URLSearchParams(query);
    next.set('page', String(number));
    return `/products?${next.toString()}`;
  };
  pager.hidden = false;
  pager.innerHTML = `${page > 1 ? `<a href="${escapeHtml(pageHref(page - 1))}" rel="prev">صفحه قبل</a>` : '<span aria-hidden="true"></span>'}<b>صفحه ${page.toLocaleString('fa-IR')} از ${pages.toLocaleString('fa-IR')}</b>${page < pages ? `<a href="${escapeHtml(pageHref(page + 1))}" rel="next">صفحه بعد</a>` : '<span aria-hidden="true"></span>'}`;
}

function setCatalogFiltersOpen(open) {
  const drawer = $('[data-catalog-filter-drawer]');
  const toggle = $('[data-catalog-filter-toggle]');
  if (!drawer || !toggle) return;
  const body = drawer.querySelector('.catalog-filter-body');
  const mobile = isMobileLayout();
  const expanded = mobile ? Boolean(open) : true;
  drawer.classList.toggle('is-open', expanded);
  toggle.setAttribute('aria-expanded', String(expanded));
  if (body) {
    body.toggleAttribute('inert', !expanded);
    body.setAttribute('aria-hidden', String(!expanded));
  }
}

function setupProductFilters(filters = {}) {
  const form = $('#filterForm');
  if (!form) return;
  setCatalogFiltersOpen(false);
  if (!window.catalogBreakpointBound) {
    window.catalogBreakpointBound = true;
    mobileLayoutMedia().addEventListener('change', (event) => setCatalogFiltersOpen(!event.matches));
  }
  const toggle = $('[data-catalog-filter-toggle]');
  if (toggle && !toggle.dataset.bound) {
    toggle.dataset.bound = 'true';
    toggle.addEventListener('click', () => setCatalogFiltersOpen(!toggle.closest('[data-catalog-filter-drawer]')?.classList.contains('is-open')));
  }
  const query = new URLSearchParams(location.search);
  const supportedFields = new Set(['search', 'sort', 'available', 'discounted', 'flash', 'minPrice', 'maxPrice', 'category']);
  for (const [key, value] of query.entries()) {
    if (!supportedFields.has(key)) continue;
    const fields = $$(`[name="${key}"]`);
    for (const field of fields) {
      if (field.type === 'checkbox') field.checked = value === field.value || value === 'true';
      else field.value = value;
    }
  }

  const selectedCategories = new Set(String(query.get('category') || '').split(',').filter(Boolean));
  const categoryWrap = $('#categoryFilters');
  if (categoryWrap && filters.categories) {
    const rows = filters.categories;
    const ids = new Set(rows.map((category) => String(category._id)));
    const children = new Map();
    rows.forEach((category) => {
      const parent = String(category.parentId || category.parent?._id || category.parent || '');
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent).push(category);
    });
    const renderChildren = (parentId, depth = 0) => (children.get(parentId) || []).map((category) => {
      const id = String(category._id);
      return `<div class="catalog-category-option" style="--category-depth:${depth}"><label class="check-row"><input type="checkbox" name="category" value="${escapeHtml(id)}" ${selectedCategories.has(id) ? 'checked' : ''}><span>${escapeHtml(category.title)}</span></label>${renderChildren(id, depth + 1)}</div>`;
    }).join('');
    const roots = rows.filter((category) => {
      const parent = String(category.parentId || category.parent?._id || category.parent || '');
      return !parent || !ids.has(parent);
    });
    // Every root gets its own "همه محصولات" box, including the ones that have
    // children. Without it a root could be filtered by -- the header's category
    // menu links straight to one, and the server expands it to its subtree --
    // but not represented here, so the next filter change rebuilt the query
    // from the boxes and silently dropped the category again.
    categoryWrap.innerHTML = roots.map((root) => {
      const id = String(root._id);
      const selfBox = `<label class="check-row"><input type="checkbox" name="category" value="${escapeHtml(id)}" ${selectedCategories.has(id) ? 'checked' : ''}><span>همه محصولات</span></label>`;
      return `<section class="catalog-category-group"><b>${escapeHtml(root.title)}</b>${selfBox}${renderChildren(id)}</section>`;
    }).join('') || '<p class="muted">دسته‌بندی فعالی وجود ندارد</p>';
  }

  const max = Math.max(0, Number(filters.maxPrice || 0));
  const minRange = $('[data-min-range]');
  const maxRange = $('[data-max-range]');
  if (minRange && maxRange) {
    const step = max > 1000000 ? 10000 : 1000;
    minRange.max = maxRange.max = String(max);
    minRange.step = maxRange.step = String(step);
    minRange.value = String(Math.min(Number(query.get('minPrice') || 0), max));
    maxRange.value = String(Math.min(Number(query.get('maxPrice') || max), max));
    /**
     * Keep the two handles in order.
     *
     * This used to swap the values when they crossed:
     *   if (min > selectedMax) [min, selectedMax] = [selectedMax, min];
     * which handed the dragged handle's value to the *other* input. Dragging one
     * handle past the middle therefore moved the other one and left the numbers
     * reading backwards -- the reported "handles cross and mirror".
     *
     * The handle being dragged is now clamped against its neighbour and the one
     * not being touched is left exactly where it is.
     */
    const sync = (dragged) => {
      let min = Number(minRange.value || 0);
      let selectedMax = Number(maxRange.value || max);
      if (min > selectedMax) {
        if (dragged === 'max') selectedMax = min;
        else min = selectedMax;
      }
      minRange.value = String(min);
      maxRange.value = String(selectedMax);
      $('[data-min-label]').textContent = fmt(min);
      $('[data-max-label]').textContent = fmt(selectedMax);
      const end = max || selectedMax || 1;
      minRange.parentElement.style.setProperty('--range-min', `${(min / end) * 100}%`);
      minRange.parentElement.style.setProperty('--range-max', `${(selectedMax / end) * 100}%`);
    };
    minRange.oninput = () => sync('min');
    maxRange.oninput = () => sync('max');
    sync();
  }
}

function productFilterSearch(form) {
  const params = new URLSearchParams();
  const formData = new FormData(form);
  const categories = formData.getAll('category').filter(Boolean);
  for (const [key, value] of formData.entries()) {
    if (!value || key === 'category') continue;
    params.set(key, value);
  }
  if (categories.length) params.set('category', categories.join(','));
  return params.toString();
}

const COMPARE_LIMIT = 4;

// Product cards use short labels; the product page uses a fuller one. Each
// button carries its own wording so a single sync pass can drive both.
function compareButtonLabels(button) {
  return {
    add: button.dataset.compareAdd || 'مقایسه',
    remove: button.dataset.compareRemove || 'حذف از مقایسه'
  };
}

// One product can have a compare button on the card and on the detail page at
// the same time; keep every one of them showing the same state.
function syncCompareButtons(ids = readStoredIdList('compare', COMPARE_LIMIT)) {
  const selected = new Set(ids.map(String));
  $$('[data-compare]').forEach((button) => {
    const active = selected.has(String(button.dataset.compare));
    const labels = compareButtonLabels(button);
    button.textContent = active ? labels.remove : labels.add;
    button.setAttribute('aria-pressed', String(active));
    button.classList.toggle('is-active', active);
  });
}

function toggleCompare(id, button) {
  const key = String(id);
  const list = readStoredIdList('compare', COMPARE_LIMIT);
  const exists = list.includes(key);
  if (!exists && list.length >= COMPARE_LIMIT) {
    // Previously the oldest entry was dropped silently, which looked like the
    // click had failed on whichever product had quietly fallen out.
    toast(`حداکثر ${COMPARE_LIMIT.toLocaleString('fa-IR')} محصول را می‌توانید مقایسه کنید؛ ابتدا یکی را حذف کنید.`);
    return;
  }
  const next = exists ? list.filter((item) => item !== key) : [...list, key];
  localStorage.setItem('compare', JSON.stringify(next));
  syncCompareButtons(next);
  if (button) button.setAttribute('aria-pressed', String(!exists));
  toast(exists ? 'از مقایسه حذف شد' : 'به مقایسه اضافه شد');
}

async function addCart(id, variantSku, button) {
  setButtonBusy(button, true, 'در حال افزودن…');
  try {
    await api('/cart', { method: 'POST', body: { product: id, variantSku, quantity: 1 } });
    productState.cart.add(String(id));
    markIconButton(button);
    await refreshProductCardControls(id);
    toast('محصول به سبد خرید اضافه شد');
    return true;
  } catch (error) {
    // Being refused for want of an account is not the same as a failure, and
    // must not be reported as one: it is a step the person can take, so it is
    // offered as one instead of a dead-end message.
    if (isSignInRequired(error)) {
      promptSignIn({ intent: { action: 'cart-add', product: String(id), variantSku: variantSku || '' } });
      return false;
    }
    toast(error.message);
    return false;
  } finally {
    setButtonBusy(button, false);
  }
}

function canonicalProductQuery(value = '') {
  const params = new URLSearchParams(String(value || '').replace(/^\?/, ''));
  params.sort();
  return params.toString();
}

/**
 * Quick view: the card's eye button.
 *
 * A look at the product without leaving the grid -- photo, category, name,
 * rating, price and the short description, with the two things someone is
 * likely to want next: put it in the basket, or open the full page. It is
 * deliberately not a second product page; anything beyond a glance belongs
 * there, and the link is one tap away.
 *
 * Built on the same bones as the variant picker above: an overlay element with
 * its own close control, Escape, a focus trap, a backdrop click and focus
 * returned to the button that opened it. It is registered in
 * MODAL_NODE_SELECTOR / MODAL_CLOSE_CONTROLS too, so the shared history guard
 * closes it on a back press like every other popup on the site.
 */
async function openQuickView(slug, trigger) {
  document.querySelector('.quick-view-overlay')?.remove();
  const overlay = document.createElement('div');
  overlay.className = 'cv-modal quick-view-overlay';
  const title = trigger?.dataset.productTitle || 'محصول';
  overlay.innerHTML = `<section class="cv-modal-panel quick-view-dialog" role="dialog" aria-modal="true" aria-labelledby="quickViewTitle">
    <header class="quick-view-head">
      <div><span class="panel-eyebrow">نگاه سریع</span><h2 id="quickViewTitle">${escapeHtml(title)}</h2></div>
      <button class="cv-modal-close cv-modal-close--inline quick-view-close" type="button" data-quick-view-close aria-label="بستن نگاه سریع">×</button>
    </header>
    <div class="quick-view-body" aria-live="polite"><p class="quick-view-loading">در حال دریافت اطلاعات محصول…</p></div>
  </section>`;
  document.body.appendChild(overlay);
  document.body.classList.add('has-modal');
  window.__chavillOverlaySync?.();

  const dialog = overlay.querySelector('.quick-view-dialog');
  const body = overlay.querySelector('.quick-view-body');
  const closeButton = overlay.querySelector('[data-quick-view-close]');
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKeydown);
    overlay.remove();
    document.body.classList.remove('has-modal');
    window.__chavillOverlaySync?.();
    trigger?.focus();
  };
  const focusable = () => [...dialog.querySelectorAll('button:not([disabled]), a[href], input:not([disabled])')];
  const onKeydown = (event) => {
    if (event.key === 'Escape') { event.preventDefault(); close(); return; }
    if (event.key !== 'Tab') return;
    const items = focusable();
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  };
  closeButton.addEventListener('click', close);
  overlay.addEventListener('click', (event) => { if (event.target === overlay) close(); });
  document.addEventListener('keydown', onKeydown);
  closeButton.focus();

  try {
    const data = await api('/products/' + encodeURIComponent(slug), { cacheTtl: 15_000, cacheTags: ['catalog'] });
    const product = data?.product;
    if (!product) throw new Error('اطلاعات این محصول در دسترس نیست');
    const variants = Array.isArray(product.variants) ? product.variants : [];
    const stock = variants.length ? variants.reduce((sum, v) => sum + Number(v.stock || 0), 0) : Number(product.stock || 0);
    const price = variants.length
      ? Math.min(...variants.map((v) => Number(v.discountPrice > 0 && v.discountPrice < v.price ? v.discountPrice : v.price || product.price || 0)))
      : productPrice(product);
    const hasDiscount = !variants.length && price < Number(product.price || 0);
    const category = product.categoryPaths?.[0]?.titles?.slice(-1)[0] || product.category?.title || '';
    const count = Number(product.ratingCount || 0);
    const average = Number(product.ratingAverage || 0);
    const id = String(product._id || '');
    const inCompare = readStoredIdList('compare', 4).includes(id);
    // Exactly the choice the card makes: several sizes open the picker, one or
    // none go straight into the basket. Both attributes are already handled by
    // the shared click delegate, so no second add-to-cart path exists here.
    const buyAttributes = variants.length > 1
      ? `data-variant-picker="${escapeHtml(id)}" data-product-title="${escapeHtml(product.title || '')}" aria-haspopup="dialog"`
      : `data-cart-add="${escapeHtml(id)}"${variants.length === 1 ? ` data-variant-sku="${escapeHtml(variants[0].sku || '')}"` : ''}`;

    body.innerHTML = `<div class="quick-view-layout">
      <div class="quick-view-media"><img src="${safeHref(product.thumbnail || '/img-placeholder.svg', '/img-placeholder.svg')}" alt="${escapeHtml(product.imageAlt || product.title || 'محصول')}" loading="lazy" decoding="async" data-image-fallback="/img-placeholder.svg"></div>
      <div class="quick-view-copy">
        ${category ? `<span class="product-card-tag">${escapeHtml(category)}</span>` : ''}
        <h3>${escapeHtml(product.title || '')}</h3>
        ${count && average ? `<div class="product-card-rating"><span class="rating-stars" aria-hidden="true">${quickViewStars(average)}</span><small>(${count.toLocaleString('fa-IR')})</small></div>` : ''}
        ${product.shortDescription ? `<p class="quick-view-summary">${escapeHtml(product.shortDescription)}</p>` : ''}
        <div class="quick-view-price"><span class="price">${variants.length > 1 ? 'از ' : ''}${fmtHtml(price)}</span>${hasDiscount ? `<span class="old">${fmtHtml(product.price)}</span>` : ''}</div>
        <p class="quick-view-stock ${stock > 0 ? 'is-available' : 'is-unavailable'}">${stock > 0 ? 'موجود در انبار' : 'فعلاً ناموجود'}</p>
        <div class="quick-view-actions">
          <button class="btn" type="button" ${buyAttributes} ${stock > 0 ? '' : 'disabled'}>${stock > 0 ? (variants.length > 1 ? 'انتخاب حجم' : 'افزودن به سبد') : 'ناموجود'}</button>
          <a class="btn ghost" href="/product/${encodeURIComponent(product.slug || '')}">مشاهده صفحه محصول</a>
          <!-- Compare used to sit on the card itself. The card's action row is
               three elements now, so rather than drop the feature it moved in
               here, one tap behind the same eye button. Same data-compare
               attribute, so the shared delegate handles it unchanged. -->
          <button class="btn ghost product-compare-action" type="button" data-compare="${escapeHtml(id)}" data-compare-add="افزودن به مقایسه" data-compare-remove="حذف از مقایسه" aria-pressed="${Boolean(inCompare)}">${inCompare ? 'حذف از مقایسه' : 'افزودن به مقایسه'}</button>
        </div>
      </div>
    </div>`;
    dialog.querySelector('#quickViewTitle').textContent = product.title || title;
  } catch (error) {
    body.innerHTML = `<p class="quick-view-error">${escapeHtml(error.message || 'اطلاعات این محصول در دسترس نیست')}</p>`;
  }
}

/** The card's star markup, drawn client-side for the quick view. */
function quickViewStars(value) {
  const rounded = Math.round(Number(value || 0) * 2) / 2;
  return Array.from({ length: 5 }, (unused, index) => {
    const position = index + 1;
    const state = rounded >= position ? 'is-full' : (rounded >= position - 0.5 ? 'is-half' : 'is-empty');
    return `<span class="rating-star ${state}"></span>`;
  }).join('');
}

async function openVariantPicker(productId, trigger) {
  document.querySelector('.variant-picker-overlay')?.remove();
  const overlay = document.createElement('div');
  overlay.className = 'cv-modal variant-picker-overlay';
  overlay.innerHTML = `<section class="cv-modal-panel variant-picker-dialog" id="variantPickerDialog" role="dialog" aria-modal="true" aria-labelledby="variantPickerTitle">
    <header><div><span>انتخاب گزینه خرید</span><h2 id="variantPickerTitle">${escapeHtml(trigger?.dataset.productTitle || 'انتخاب حجم')}</h2></div><button class="cv-modal-close cv-modal-close--inline variant-picker-close" type="button" aria-label="بستن پنجره انتخاب حجم">×</button></header>
    <div class="variant-picker-body" aria-live="polite"><div class="variant-picker-loading"><span></span><p>در حال دریافت حجم‌های موجود…</p></div></div>
  </section>`;
  document.body.appendChild(overlay);
  document.body.classList.add('has-modal');
  const dialog = overlay.querySelector('.variant-picker-dialog');
  const body = overlay.querySelector('.variant-picker-body');
  const closeButton = overlay.querySelector('.variant-picker-close');
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKeydown);
    overlay.remove();
    document.body.classList.remove('has-modal');
    trigger?.focus();
  };
  const focusable = () => [...dialog.querySelectorAll('button:not([disabled]), input:not([disabled]), a[href]')];
  const onKeydown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    if (event.key !== 'Tab') return;
    const items = focusable();
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  };
  closeButton.addEventListener('click', close);
  overlay.addEventListener('click', (event) => { if (event.target === overlay) close(); });
  document.addEventListener('keydown', onKeydown);
  closeButton.focus();
  try {
    const result = await api(`/products/${encodeURIComponent(productId)}/purchase-options`);
    if (!Array.isArray(result?.options)) throw new Error('اطلاعات حجم‌های محصول کامل نیست');
    const options = result.options.filter((option) => option && typeof option.sku === 'string' && Number.isFinite(Number(option.price)));
    if (!options.length) throw new Error('برای این محصول حجم قابل‌فروشی ثبت نشده است');
    body.innerHTML = `<form class="variant-picker-form">
      <fieldset><legend>حجم موردنظر را انتخاب کنید</legend><div class="variant-option-list">${options.map((option) => {
        const available = Number(option.stock) > 0;
        const checked = result.defaultSku === option.sku && available;
        return `<label class="variant-option ${available ? '' : 'is-unavailable'}"><input type="radio" name="variantSku" value="${escapeHtml(option.sku)}" ${checked ? 'checked' : ''} ${available ? '' : 'disabled'}><span><b>${escapeHtml(option.title || option.sku)}</b><small>${available ? `${fmtHtml(Number(option.price))} · ${Number(option.stock).toLocaleString('fa-IR')} عدد موجود` : 'ناموجود'}</small></span></label>`;
      }).join('')}</div></fieldset>
      <p class="variant-picker-message" role="alert" hidden></p>
      <button class="btn variant-picker-submit" type="submit">تأیید و افزودن به سبد خرید</button>
    </form>`;
    const form = body.querySelector('form');
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const selected = form.elements.variantSku.value;
      const message = form.querySelector('.variant-picker-message');
      if (!selected) {
        message.textContent = 'یکی از حجم‌های موجود را انتخاب کنید.';
        message.hidden = false;
        form.querySelector('input:not([disabled])')?.focus();
        return;
      }
      message.hidden = true;
      const submit = form.querySelector('button[type="submit"]');
      const added = await addCart(productId, selected, submit);
      if (added) close();
    });
    form.querySelector('input:checked, input:not([disabled])')?.focus();
  } catch (error) {
    body.innerHTML = `<div class="variant-picker-error" role="alert"><b>دریافت حجم‌ها ممکن نشد</b><p>${escapeHtml(error.message)}</p><button class="btn" type="button" data-variant-retry>تلاش دوباره</button></div>`;
    body.querySelector('[data-variant-retry]')?.addEventListener('click', () => { close(); openVariantPicker(productId, trigger); });
  }
}

function rememberProduct(product) {
  const list = JSON.parse(localStorage.getItem('recentProducts') || '[]').filter((item) => item._id !== product._id);
  list.unshift({ _id: product._id, title: product.title, slug: product.slug, thumbnail: product.thumbnail });
  localStorage.setItem('recentProducts', JSON.stringify(list.slice(0, 8)));
}

async function route() {
  const path = location.pathname.replace(/\/$/, '') || '/';
  const page = path.replace(/\.html$/, '');
  if (page === '/' || page === '/index') await loadHome();
  if (page === '/products') {
    await loadProducts('#products', location.search);
    if (sessionStorage.getItem('scrollProductsAfterFilter') === 'true') {
      sessionStorage.removeItem('scrollProductsAfterFilter');
      if (isMobileLayout()) $('#products')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    $('#filterForm')?.addEventListener('submit', (event) => {
      event.preventDefault();
      const query = productFilterSearch(event.target);
      if (canonicalProductQuery(query) === canonicalProductQuery(location.search)) {
        setCatalogFiltersOpen(false);
        toast('فیلترها تغییری نکرده‌اند');
        return;
      }
      if (!isMobileLayout()) {
        location.href = query ? `/products?${query}` : '/products';
        return;
      }
      setCatalogFiltersOpen(false);
      history.pushState(null, '', query ? `/products?${query}` : '/products');
      loadProducts('#products', query).then(() => {
        $('#products')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }).catch((error) => { if (!error?.silent) toast(error.message); });
    });
    if (!window.catalogPopstateBound) {
      window.catalogPopstateBound = true;
      window.addEventListener('popstate', () => {
        if (location.pathname === '/products') loadProducts('#products', location.search).catch((error) => { if (!error?.silent) toast(error.message); });
      });
    }
  }
  if (page === '/product' || page.startsWith('/product/')) await loadProductDetail();
  if (page === '/cart') await loadCart();
  if (page === '/checkout') await checkout();
  if (page === '/login' || page === '/register') authForms();
  if (page === '/security') await securityPanel();
  if (page === '/user-panel') {
    const heading = document.querySelector('.account-shell-page .panel-page-head h1');
    const intro = document.querySelector('.account-shell-page .panel-page-head p');
    if (heading) heading.textContent = 'حساب کاربری شما';
    if (intro) intro.textContent = 'سفارش‌ها، آدرس‌ها و پیام‌های پشتیبانی را از اینجا مدیریت کنید.';
    document.querySelector('.account-shell-page .side a[href="#addresses"]')?.remove();
    document.querySelector('.account-shell-page .side a[href="/contact"]')?.remove();
    const securityLink = document.querySelector('.account-shell-page .side a[href="/security"]');
    if (securityLink && !document.querySelector('.account-shell-page .side a[href="#settings"]')) securityLink.insertAdjacentHTML('beforebegin', '<a href="#settings">تنظیمات</a>');
    await panel();
  }
  if (page === ADMIN_PANEL_PATH) {
    const eyebrow = document.querySelector('.admin-shell-page .panel-eyebrow');
    const workspace = document.querySelector('.admin-shell-page .side-identity small');
    if (eyebrow) eyebrow.textContent = 'مدیریت فروشگاه';
    if (workspace) workspace.textContent = 'دسترسی‌های مدیریتی';
    const securityLink = document.querySelector('.admin-shell-page .side a[href="/security"]');
    if (securityLink && !document.querySelector('.admin-shell-page .side a[href="#settings"]')) securityLink.insertAdjacentHTML('beforebegin', '<a href="#notifications">اعلان‌ها</a><a href="#broadcasts">اطلاعیه‌ها</a><a href="#settings">تنظیمات سایت</a>');
    await admin();
  }
  if (page === '/payment-result') payResultPremium();
  if (page === '/compare') compare();
  if (page === '/invoice') invoice();
  if (page === '/tracking') trackingPremium();
  if (page === '/contact') contactForm();
}

function closeAllVolumePopovers() {
  document.querySelectorAll('.cv-volume-popover').forEach((el) => el.remove());
  document.querySelectorAll('[data-volume-trigger]').forEach((btn) => btn.setAttribute('aria-expanded', 'false'));
  document.querySelectorAll('.cv-volume-anchor.is-open').forEach((el) => el.classList.remove('is-open'));
}

function syncVolumeTriggerLabel(selectEl, triggerEl) {
  if (!selectEl || !triggerEl) return;
  const textEl = triggerEl.querySelector('[data-volume-trigger-text]') || triggerEl;
  const chosen = selectEl.selectedOptions?.[0];
  textEl.textContent = (chosen && chosen.value) ? (chosen.textContent || chosen.value) : 'یک حجم را انتخاب کنید';
  triggerEl.classList.toggle('has-value', Boolean(chosen && chosen.value));
}

function openProductVolumePrompt(productId, select, triggerButton, options = {}) {
  const mainSelect = $('#variantSku');
  const stickySelect = $('#variantSkuSticky');
  const targetSelect = select || mainSelect;
  if (!targetSelect || targetSelect.tagName !== 'SELECT') return;
  const listOptions = [...targetSelect.options].filter((opt) => opt.value);
  if (!listOptions.length) {
    toast('حجم موجودی برای این محصول یافت نشد');
    return;
  }
  const anchor = targetSelect.closest('.cv-volume-anchor') || targetSelect.closest('.volume-purchase-box') || targetSelect.parentElement;
  if (!anchor) return;

  const alreadyOpen = anchor.querySelector('.cv-volume-popover');
  const shouldAutoAdd = Boolean(options.autoAdd ?? Boolean(productId));
  closeAllVolumePopovers();
  if (alreadyOpen && !shouldAutoAdd) return;

  if (targetSelect === mainSelect && shouldAutoAdd) {
    const rect = anchor.getBoundingClientRect();
    if (rect.top < 76 || rect.bottom > window.innerHeight - 80) {
      anchor.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  const triggerEl = anchor.querySelector('[data-volume-trigger]');
  if (triggerEl) {
    triggerEl.setAttribute('aria-expanded', 'true');
    triggerEl.classList.add('is-volume-attention');
    setTimeout(() => triggerEl.classList.remove('is-volume-attention'), 1200);
  }
  anchor.classList.add('is-open');

  const menu = document.createElement('div');
  menu.className = 'cv-volume-popover';
  menu.setAttribute('role', 'listbox');
  menu.setAttribute('aria-label', 'انتخاب حجم محصول');
  menu.innerHTML = `<div class="cv-volume-popover-list">${listOptions.map((opt) => {
    const selected = opt.value === targetSelect.value;
    const disabled = opt.disabled;
    return `<button type="button" class="cv-volume-option${selected ? ' is-selected' : ''}" role="option" aria-selected="${selected}" ${disabled ? 'disabled' : ''} data-pick-volume="${escapeHtml(opt.value)}"><span>${escapeHtml(opt.textContent || opt.value)}</span>${selected ? '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"></path></svg>' : ''}</button>`;
  }).join('')}</div>`;

  // Auto upward flip if near bottom or inside bottom floating bar
  const anchorRect = anchor.getBoundingClientRect();
  const estimatedHeight = Math.min(260, listOptions.length * 46 + 16);
  const spaceBelow = window.innerHeight - anchorRect.bottom;
  if (targetSelect.id === 'variantSkuSticky' || (spaceBelow < estimatedHeight && anchorRect.top > estimatedHeight)) {
    menu.classList.add('is-upward');
  }

  const closeMenu = () => {
    document.removeEventListener('click', onOutsideClick, true);
    document.removeEventListener('keydown', onEscape);
    menu.remove();
    anchor.classList.remove('is-open');
    triggerEl?.setAttribute('aria-expanded', 'false');
  };
  const onOutsideClick = (evt) => {
    if (!menu.contains(evt.target) && (!triggerEl || !triggerEl.contains(evt.target)) && evt.target !== triggerButton && evt.target !== targetSelect) {
      closeMenu();
    }
  };
  const onEscape = (evt) => {
    if (evt.key === 'Escape') {
      closeMenu();
      triggerEl?.focus();
    }
  };

  menu.addEventListener('click', async (evt) => {
    const pick = evt.target.closest('[data-pick-volume]');
    if (!pick || pick.disabled) return;
    const sku = pick.dataset.pickVolume;
    closeMenu();
    if (mainSelect) {
      delete mainSelect.dataset.autoAddPending;
      mainSelect.value = sku;
      mainSelect.dispatchEvent(new Event('change', { bubbles: true }));
    }
    if (stickySelect) {
      stickySelect.value = sku;
      syncVolumeTriggerLabel(stickySelect, stickySelect.closest('.cv-volume-anchor')?.querySelector('[data-volume-trigger]'));
    }
    if (shouldAutoAdd && productId) {
      await addCart(productId, sku, triggerButton);
    }
  });

  anchor.append(menu);
  setTimeout(() => document.addEventListener('click', onOutsideClick, true), 0);
  document.addEventListener('keydown', onEscape);
  menu.querySelector('.cv-volume-option.is-selected, .cv-volume-option:not(:disabled)')?.focus();
}

function readProductSlugFromLocation() {
  const match = location.pathname.match(/^\/product\/([^/?#]+)\/?$/i);
  if (match && match[1]) {
    try { return decodeURIComponent(match[1]); } catch { return match[1]; }
  }
  return new URLSearchParams(location.search).get('slug') || '';
}

async function loadProductDetail() {
  const slug = readProductSlugFromLocation();
  if (!slug) {
    $('#detail').innerHTML = '<div class="card">محصول موردنظر مشخص نشده است.</div>';
    return;
  }
  const compare = encodeURIComponent(readStoredIdList('compare', 4).join(','));
  const isCurrent = claimRender('product-detail');
  const data = await api('/products/' + encodeURIComponent(slug) + '?render=html&compare=' + compare, {
    cacheTtl: 15_000,
    cacheTags: ['catalog']
  });
  rememberProduct(data.product);
  if (!isCurrent()) return;
  $('#detail').innerHTML = data.html || `<div class="card">جزئیات محصول آماده نیست.</div>`;
  syncCompareButtons();

  const detail = $('#detail');
  const productId = String(data.product?._id || '');
  const mainVariantSelect = $('#variantSku');
  const mainTrigger = detail?.querySelector('.cv-volume-anchor [data-volume-trigger]');
  const updateSelectedVolumePricing = (selectEl) => {
    const option = selectEl?.selectedOptions?.[0];
    const price = Number(option?.dataset.price || 0);
    if (price > 0 && $('[data-product-volume-price]')) $('[data-product-volume-price]').textContent = fmt(price);
    const was = Number(option?.dataset.was || 0);
    const strip = $('[data-product-price-was]');
    if (!strip) return;
    const discounted = price > 0 && was > price;
    strip.hidden = !discounted;
    if (!discounted) return;
    $('[data-product-was-amount]').textContent = fmt(was);
    $('[data-product-off]').textContent = `${Math.round(((was - price) / was) * 100).toLocaleString('fa-IR')}٪`;
  };

  if (mainVariantSelect && mainTrigger) {
    syncVolumeTriggerLabel(mainVariantSelect, mainTrigger);
    mainTrigger.addEventListener('click', (event) => {
      event.preventDefault();
      openProductVolumePrompt(productId, mainVariantSelect, mainTrigger, { autoAdd: false });
    });
  }

  mainVariantSelect?.addEventListener('change', async (event) => {
    const selectEl = event.target;
    syncVolumeTriggerLabel(selectEl, mainTrigger);
    updateSelectedVolumePricing(selectEl);
    const pendingProductId = selectEl.dataset.autoAddPending;
    if (pendingProductId && selectEl.value) {
      delete selectEl.dataset.autoAddPending;
      closeAllVolumePopovers();
      const trigger = detail?.querySelector('.product-purchase-actions [data-cart-add]');
      await addCart(pendingProductId, selectEl.value, trigger);
    }
  });

  // Clean up any previous floating purchase bar & listeners
  document.querySelectorAll('.product-mobile-purchase').forEach((el) => el.remove());
  window.productPurchaseObserver?.disconnect();
  window.productFooterObserver?.disconnect();
  if (window.__chavillPurchaseScrollCleanup) {
    window.__chavillPurchaseScrollCleanup();
    window.__chavillPurchaseScrollCleanup = null;
  }

  const purchaseActions = detail?.querySelector('.product-purchase-actions');
  const mainBuySection = detail?.querySelector('.product-detail-main') || purchaseActions;
  if (purchaseActions && mainBuySection) {
    const sticky = document.createElement('aside');
    sticky.className = 'product-mobile-purchase';
    sticky.setAttribute('aria-label', 'خرید سریع محصول');
    if (mainVariantSelect) {
      if (mainVariantSelect.tagName === 'SELECT') {
        const anchor = document.createElement('div');
        anchor.className = 'cv-volume-anchor cv-volume-anchor--sticky';
        anchor.setAttribute('data-volume-anchor', '');
        const triggerCopy = document.createElement('button');
        triggerCopy.type = 'button';
        triggerCopy.className = 'input cv-volume-trigger';
        triggerCopy.setAttribute('data-volume-trigger', '');
        triggerCopy.setAttribute('aria-haspopup', 'listbox');
        triggerCopy.setAttribute('aria-expanded', 'false');
        triggerCopy.innerHTML = `<span class="cv-volume-trigger-text" data-volume-trigger-text>یک حجم را انتخاب کنید</span><svg class="cv-volume-chevron" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"></path></svg>`;
        const copy = mainVariantSelect.cloneNode(true);
        copy.id = 'variantSkuSticky';
        copy.removeAttribute('required');
        anchor.append(triggerCopy, copy);
        sticky.append(anchor);
        syncVolumeTriggerLabel(copy, triggerCopy);
        triggerCopy.addEventListener('click', (event) => {
          event.preventDefault();
          openProductVolumePrompt(productId, copy, triggerCopy, { autoAdd: false });
        });
        mainVariantSelect.addEventListener('change', () => {
          copy.value = mainVariantSelect.value;
          syncVolumeTriggerLabel(copy, triggerCopy);
        });
      } else {
        const copy = mainVariantSelect.cloneNode(true);
        copy.id = 'variantSkuSticky';
        sticky.append(copy);
      }
    }
    const cart = purchaseActions.querySelector('[data-product-cart-control]');
    if (cart) {
      const cartCopy = cart.cloneNode(true);
      cartCopy.querySelectorAll('[data-variant-source]').forEach((button) => {
        button.dataset.variantSource = '#variantSkuSticky';
      });
      sticky.append(cartCopy);
    }
    const secondaryActions = document.createElement('div');
    secondaryActions.className = 'product-mobile-purchase-secondary';
    purchaseActions.querySelectorAll('[data-favorite], [data-compare]').forEach((button) => secondaryActions.append(button.cloneNode(true)));
    if (secondaryActions.childElementCount) sticky.append(secondaryActions);
    document.body.append(sticky);

    // Strict 3-State Machine:
    // State 1: Initial load / above or inside mainBuySection -> HIDDEN
    // State 2: Scrolled completely past mainBuySection AND footer NOT visible -> VISIBLE
    // State 3: Footer intersects viewport -> HIDDEN
    let footerVisible = false;
    const footerEl = document.querySelector('footer');
    const syncStickyBar = () => {
      if (!document.body.contains(purchaseActions)) {
        sticky.classList.remove('is-visible');
        return;
      }
      const navRect = document.querySelector('.nav')?.getBoundingClientRect();
      const navIsStuck = Boolean(navRect && navRect.bottom > 0 && navRect.top >= -2 && navRect.top <= 4);
      const headerOffset = (navIsStuck ? navRect.bottom : 0) + 8;
      const buyRect = purchaseActions.getBoundingClientRect();
      const passedMainBuy = buyRect.bottom <= headerOffset;
      const footerRect = footerEl?.getBoundingClientRect();
      const isFooterInView = footerVisible || Boolean(footerRect && footerRect.top < window.innerHeight && footerRect.bottom > 0);
      const shouldShow = passedMainBuy && !isFooterInView;
      sticky.classList.toggle('is-visible', shouldShow);
      if (!shouldShow) {
        sticky.querySelectorAll('.cv-volume-popover').forEach((el) => el.remove());
        sticky.querySelectorAll('.cv-volume-anchor.is-open').forEach((el) => {
          el.classList.remove('is-open');
          el.querySelector('.cv-volume-trigger')?.setAttribute('aria-expanded', 'false');
        });
      }
    };

    if ('IntersectionObserver' in window) {
      window.productPurchaseObserver = new IntersectionObserver(() => syncStickyBar(), { threshold: [0, 0.01, 1] });
      window.productPurchaseObserver.observe(purchaseActions);
      if (footerEl) {
        window.productFooterObserver = new IntersectionObserver((entries) => {
          footerVisible = entries.some((entry) => entry.isIntersecting);
          syncStickyBar();
        }, { threshold: 0.01 });
        window.productFooterObserver.observe(footerEl);
      }
    }
    window.addEventListener('scroll', syncStickyBar, { passive: true });
    window.addEventListener('resize', syncStickyBar, { passive: true });
    window.__chavillPurchaseScrollCleanup = () => {
      window.removeEventListener('scroll', syncStickyBar);
      window.removeEventListener('resize', syncStickyBar);
      window.productFooterObserver?.disconnect();
    };
    // Always start hidden on initial paint until scrolled past mainBuySection
    sticky.classList.remove('is-visible');
  }

  $('[data-stock-notice]')?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    const variantSku = $('[data-stock-notice-variant]')?.value || '';
    setButtonBusy(button, true, 'در حال ثبت…');
    try {
      const result = await api(`/products/${button.dataset.stockNotice}/back-in-stock`, { method: 'POST', body: { variantSku } });
      toast(result.message);
      button.textContent = 'اطلاع‌رسانی ثبت شد';
      button.disabled = true;
    } catch (error) {
      toast(error.message);
      setButtonBusy(button, false);
    }
  });
  const bundleTarget = $('#smartBundle');
  if (bundleTarget) {
    whenVisible(bundleTarget, async () => {
      const bundle = await api(`/products/${data.product._id}/smart-bundle`, {
        cacheTtl: 30_000,
        cacheTags: ['catalog']
      }).catch(() => null);
      if (!bundle?.html) {
        bundleTarget.remove();
        return;
      }
      bundleTarget.innerHTML = bundle.html;
      bundleTarget.querySelector('[data-bundle-add]')?.addEventListener('click', async (event) => {
        const ids = event.target.closest('[data-bundle-ids]')?.dataset.bundleIds.split(',').filter(Boolean) || [];
        try {
          const result = await api('/cart/bundle', { method: 'POST', body: { productIds: ids } });
          ids.forEach((id) => productState.cart.add(String(id)));
          toast(result.message);
          event.target.textContent = 'پک داخل سبد خرید است';
        } catch (error) { toast(error.message); }
      });
    });
  }
  bindReviewStars(detail || document);
  $('#discussionForm')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = event.target.querySelector('button[type="submit"], button');
    setButtonBusy(submit, true, 'در حال ثبت…');
    try {
      const formData = new FormData(event.target);
      const ratingValue = formData.get('rating');
      const bodyPayload = {
        message: formData.get('message'),
        isQuestion: formData.get('isQuestion') === 'on'
      };
      if (ratingValue) bodyPayload.rating = Number(ratingValue);
      const result = await api('/products/' + data.product._id + '/discussions', {
        method: 'POST',
        body: bodyPayload
      });
      toast(result.message);
      event.target.reset();
      invalidateApiCache(['catalog']);
      if (result.entryId) history.replaceState(null, '', `${location.pathname}${location.search}#discussion-${result.entryId}`);
      await loadProductDetail();
    } catch (error) {
      toast(error.message);
      setButtonBusy(submit, false);
    }
  });
  $$('[data-discussion-reply]').forEach((button) => button.addEventListener('click', () => {
    const form = document.querySelector(`[data-discussion-reply-form="${CSS.escape(button.dataset.discussionReply)}"]`);
    if (!form) return;
    const willOpen = form.hidden;
    $$('.discussion-reply-form:not([hidden])').forEach((openForm) => { if (openForm !== form) openForm.hidden = true; });
    form.hidden = !willOpen;
    button.setAttribute('aria-expanded', String(willOpen));
    if (willOpen) form.querySelector('textarea')?.focus();
  }));
  $$('[data-discussion-thread-toggle]').forEach((button) => button.addEventListener('click', () => {
    const replies = document.querySelector(`[data-discussion-children="${CSS.escape(button.dataset.discussionThreadToggle)}"]`);
    if (!replies) return;
    const willOpen = replies.hidden;
    replies.hidden = !willOpen;
    button.setAttribute('aria-expanded', String(willOpen));
    const count = replies.querySelectorAll(':scope > .discussion-node').length;
    button.textContent = willOpen ? 'بستن پاسخ‌ها' : `مشاهده پاسخ‌ها (${count.toLocaleString('fa-IR')})`;
  }));
  $$('[data-discussion-reply-cancel]').forEach((button) => button.addEventListener('click', () => {
    const form = button.closest('.discussion-reply-form');
    if (form) form.hidden = true;
  }));
  $$('.discussion-reply-form').forEach((form) => form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = form.querySelector('button[type="submit"]');
    const parentId = form.dataset.discussionReplyForm;
    setButtonBusy(submit, true, 'در حال ثبت…');
    try {
      const result = await api(`/products/${data.product._id}/discussions/${parentId}/replies`, {
        method: 'POST',
        body: { message: new FormData(form).get('message') }
      });
      toast(result.message);
      if (result.entryId) history.replaceState(null, '', `${location.pathname}${location.search}#discussion-${result.entryId}`);
      await loadProductDetail();
    } catch (error) {
      toast(error.message);
      setButtonBusy(submit, false);
    }
  }));
  const highlightedDiscussion = location.hash.startsWith('#discussion-') ? document.querySelector(location.hash) : null;
  if (highlightedDiscussion) {
    let parent = highlightedDiscussion.parentElement;
    while (parent) {
      if (parent.matches?.('[data-discussion-children]')) {
        parent.hidden = false;
        const toggle = document.querySelector(`[data-discussion-thread-toggle="${CSS.escape(parent.dataset.discussionChildren)}"]`);
        if (toggle) { toggle.setAttribute('aria-expanded', 'true'); toggle.textContent = 'بستن پاسخ‌ها'; }
      }
      parent = parent.parentElement;
    }
    highlightedDiscussion.classList.add('is-highlighted');
    requestAnimationFrame(() => highlightedDiscussion.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  }
}

async function deleteProductDiscussion(productId, entryId, button) {
  try {
    const result = await api(`/products/${productId}/discussions/${entryId}`, { method: 'DELETE' });
    toast(result.message || 'پیام حذف شد');
    await loadProductDetail();
  } catch (error) {
    toast(error.message);
  }
}

async function favorite(id, button) {
  await api('/wishlist/' + id, { method: 'POST' })
    .then((result) => {
      const added = result.action !== 'removed';
      if (added) productState.wishlist.add(String(id));
      else productState.wishlist.delete(String(id));
      if (button) {
        button.classList.toggle('is-active', added);
        button.setAttribute('aria-pressed', String(added));
        if (button.classList.contains('icon-btn')) {
          button.title = added ? 'حذف از علاقه‌مندی‌ها' : 'افزودن به علاقه‌مندی‌ها';
          button.setAttribute('aria-label', button.title);
        } else {
          button.textContent = added ? 'حذف از علاقه‌مندی‌ها' : 'افزودن به علاقه‌مندی‌ها';
        }
      }
      toast(added ? 'اضافه شد' : 'حذف شد');
    })
    .catch((error) => toast(error.message));
}

async function loadCart() {
  const container = $('#cart');
  if (!container) return;
  container.setAttribute('aria-busy', 'true');
  if (!container.children.length) container.innerHTML = '<div class="card cart-loading-state" role="status">در حال دریافت سبد خرید…</div>';
  try {
    const isCurrent = claimRender('cart');
    const cart = await api('/cart?render=html');
    if (!isCurrent()) return;
    if (typeof cart?.checkoutEnabled === 'boolean') window.chavillCheckoutEnabled = cart.checkoutEnabled;
    if (typeof cart?.html !== 'string') throw new Error('پاسخ سبد خرید کامل نیست');
    container.innerHTML = cart.html;
    bindCartTabs();
    $('#couponForm')?.addEventListener('submit', applyCoupon);
  } catch (error) {
    container.innerHTML = `<div class="card cart-load-error" role="alert"><b>سبد خرید نمایش داده نشد</b><p>${escapeHtml(error.message)}</p><button class="btn" type="button" data-cart-retry>تلاش دوباره</button></div>`;
  } finally {
    container.removeAttribute('aria-busy');
  }
}

function bindCartTabs() {
  const show = (target = location.hash || '#currentCart') => {
    ['#currentCart', '#nextCart'].forEach((selector) => {
      const section = $(selector);
      if (section) {
        const active = selector === target;
        section.hidden = !active;
        section.classList.toggle('is-circle-in', active);
      }
    });
    $$('.cart-tabs a').forEach((link) => link.classList.toggle('secondary', link.getAttribute('href') !== target));
  };
  show(location.hash === '#nextCart' ? '#nextCart' : '#currentCart');
  $$('.cart-tabs a').forEach((link) => link.addEventListener('click', (event) => {
    event.preventDefault();
    history.replaceState(null, '', link.getAttribute('href'));
    show(link.getAttribute('href'));
  }));
}

async function applyCoupon(event) {
  event.preventDefault();
  const codeInput = event.target.elements.couponCode;
  const couponCode = String(codeInput?.value || '').trim();
  if (!couponCode) {
    toast('کد تخفیف را وارد کنید');
    codeInput?.focus();
    return;
  }
  if (couponCode.length > 80) {
    toast('کد تخفیف بیش از حد طولانی است');
    codeInput?.focus();
    return;
  }
  const submit = event.target.querySelector('button[type="submit"]');
  setButtonBusy(submit, true, 'در حال بررسی…');
  try {
    const result = await api('/cart/coupon', { method: 'POST', timeoutMs: 12000, body: { couponCode } });
    toast(result.summary?.couponMessage || result.message);
    await loadCart();
  } catch (error) {
    toast(error.message);
  } finally {
    setButtonBusy(submit, false);
  }
}

async function saveForLater(product, variantSku, button) {
  setButtonBusy(button, true, 'در حال انتقال…');
  try {
    const result = await api('/cart/save-for-later', { method: 'POST', body: { product, variantSku } });
    toast(result.message);
    await loadCart();
  } catch (error) {
    toast(error.message);
  } finally {
    setButtonBusy(button, false);
  }
}

async function moveToCart(product, variantSku, button) {
  setButtonBusy(button, true, 'در حال انتقال…');
  try {
    const result = await api('/cart/move-to-cart', { method: 'POST', body: { product, variantSku } });
    toast(result.message);
    await loadCart();
  } catch (error) {
    toast(error.message);
  } finally {
    setButtonBusy(button, false);
  }
}

// updateCartQuantity() lived here: one PATCH per tap, with the next quantity
// baked into the markup. Holding «+» fired a request per tap, each carrying the
// same stale target, until the server refused the burst and the number snapped
// back with no explanation. The cart line now uses the shared coalescing
// stepper (queueQuantityChange in the core chunk), which moves the number at
// once and sends a single request for the settled total.

async function removeCart(id, variantSku = '', button) {
  const line = button?.closest('.cart-line');
  line?.setAttribute('aria-busy', 'true');
  setButtonBusy(button, true, 'در حال حذف…');
  try {
    const query = variantSku ? `?variantSku=${encodeURIComponent(variantSku)}` : '';
    const result = await api('/cart/' + encodeURIComponent(id) + query, { method: 'DELETE' });
    if (result.productStillInCart) productState.cart.add(String(id));
    else productState.cart.delete(String(id));
    toast(result.message);
    await loadCart();
  } catch (error) {
    toast(error.message);
  } finally {
    line?.removeAttribute('aria-busy');
    setButtonBusy(button, false);
  }
}


/**
 * The checkout layout used to be assembled here: blocks created, labels built,
 * fields moved into them, the submit button relocated. All of that now ships
 * with the document, so the page is correct before any script runs and cannot
 * be left flat if one fails.
 *
 * What remains is the one thing the server cannot know: whether an older cached
 * shell is being displayed. If the step markup is missing, the form is left as
 * it is rather than half-rearranged.
 */
function decorateCheckoutForm(form) {
  if (!form || form.dataset.decorated) return;
  form.dataset.decorated = 'true';
  form.classList.add('checkout-experience');
}

async function hydrateCheckoutForm() {
  const form = $('#checkoutForm');
  if (!form || form.dataset.hydrated) return;
  decorateCheckoutForm(form);
  window.ChavilIranLocations?.mountAll(form);
  const data = await api('/checkout/prefill').catch(() => null);
  if (!data?.user) return;
  // Kept for the confirmation step, which tells the customer how long their
  // items will be held once they commit.
  checkoutPrefill = data;
  const user = data.user;
  const address = data.address || {};
  const suggested = { receiverName: data.address?.receiverName || user.fullName, fullName: user.fullName, mobile: data.address?.mobile || user.mobile, email: user.email };
  for (const [name, value] of Object.entries(suggested)) {
    const field = form.elements[name] || form.querySelector(`[name="${name}"]`);
    if (field && value && !field.value) field.value = value;
  }
  if (data.couponCode && form.elements.couponCode && !form.elements.couponCode.value) form.elements.couponCode.value = data.couponCode;
  for (const [name, value] of Object.entries(address)) {
    if (name === 'province' || name === 'city') continue;
    const field = form.elements[name] || form.querySelector(`[name="${name}"]`);
    if (field && value && !field.value) field.value = value;
  }
  if (address.province || address.city) {
    window.ChavilIranLocations?.setValues(form, { province: address.province || '', city: address.city || '' });
  }
  form.dataset.hydrated = 'true';
}

var checkoutState = {
  stage: 'shipping',
  cartItems: [],
  boxSelections: {},
  lastQuote: null,
  refreshSummary: null
};

function checkoutLineKey(item) {
  return `${String(item?.product?._id || item?.product || '')}:${String(item?.variantSku || '')}`;
}

function productAvailableBoxes(product) {
  return (Array.isArray(product?.boxes) ? product.boxes : [])
    .filter((entry) => entry && entry.imageUrl)
    .slice()
    .sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0));
}

function ensureDefaultBoxSelections(items = []) {
  for (const item of items) {
    const boxes = productAvailableBoxes(item.product);
    if (!boxes.length) continue;
    const key = checkoutLineKey(item);
    const currentId = checkoutState.boxSelections[key];
    const exists = currentId && boxes.some((b) => String(b.id || b._id || '') === String(currentId));
    if (!exists) {
      const def = boxes.find((b) => Boolean(b.isDefault)) || boxes[0];
      checkoutState.boxSelections[key] = String(def.id || def._id || '');
    }
  }
}

function buildBoxSelectionsPayload() {
  return checkoutState.cartItems
    .filter((item) => productAvailableBoxes(item.product).length > 0)
    .map((item) => ({
      productId: String(item.product?._id || item.product || ''),
      variantSku: String(item.variantSku || ''),
      boxId: String(checkoutState.boxSelections[checkoutLineKey(item)] || '')
    }))
    .filter((entry) => entry.boxId);
}

function setCheckoutStage(stage, options = {}) {
  checkoutState.stage = stage;
  const form = $('#checkoutForm');
  const boxStep = $('#checkoutBoxStep');
  const confirmBox = $('#checkoutConfirm');
  const primaryCta = $('[data-checkout-primary-cta]');

  if (form) form.hidden = stage !== 'shipping';
  if (boxStep) boxStep.hidden = stage !== 'boxes';
  if (confirmBox) confirmBox.hidden = stage !== 'payment';

  if (primaryCta) {
    primaryCta.hidden = false;
    setButtonBusy(primaryCta, false);
    primaryCta.dataset.stage = stage;
    if (stage === 'shipping') {
      primaryCta.setAttribute('type', 'submit');
      primaryCta.setAttribute('form', 'checkoutForm');
      primaryCta.textContent = 'انتخاب باکس';
    } else if (stage === 'boxes') {
      primaryCta.setAttribute('type', 'button');
      primaryCta.removeAttribute('form');
      primaryCta.textContent = 'ادامه به پرداخت';
    } else if (stage === 'payment') {
      primaryCta.setAttribute('type', 'button');
      primaryCta.removeAttribute('form');
      primaryCta.textContent = 'تأیید نهایی و پرداخت';
    }
  }

  const progress = document.getElementById('checkoutProgress');
  const order = ['shipping', 'boxes', 'payment'];
  const currentIndex = order.indexOf(stage);
  progress?.querySelectorAll('[data-progress-step]').forEach((step) => {
    const key = step.dataset.progressStep;
    const idx = order.indexOf(key);
    step.classList.toggle('is-done', idx < currentIndex);
    step.classList.toggle('is-current', idx === currentIndex);
    if (idx === currentIndex) step.setAttribute('aria-current', 'step');
    else step.removeAttribute('aria-current');
  });

  if (options && options.scroll) {
    const topAnchor = progress || $('.checkout-page-shell') || $('#app-root');
    topAnchor?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function updateCheckoutProgress() {
  setCheckoutStage(checkoutState.stage || 'shipping');
}

function updateDeliveryEstimate(form) {
  const line = document.querySelector('[data-delivery-estimate]');
  if (!line || !form) return;
  const select = form.querySelector('[name="shippingMethod"]');
  const chosen = select?.selectedOptions?.[0];
  const estimate = String(chosen?.dataset.estimatedDays || '').trim();
  if (!estimate) {
    line.hidden = true;
    line.textContent = '';
    return;
  }
  line.hidden = false;
  const title = String(chosen.dataset.methodTitle || '').trim();
  line.textContent = title ? `زمان تقریبی تحویل با ${title}: ${estimate}` : `زمان تقریبی تحویل: ${estimate}`;
}

async function loadCheckoutCartState() {
  const cart = await api('/cart').catch(() => null);
  checkoutState.cartItems = (cart?.items || []).filter((item) => item.product);
  ensureDefaultBoxSelections(checkoutState.cartItems);
  return cart;
}

function bindCheckoutPrimaryCta() {
  const primaryCta = $('[data-checkout-primary-cta]');
  if (!primaryCta || primaryCta.dataset.stageBound) return;
  primaryCta.dataset.stageBound = 'true';
  primaryCta.addEventListener('click', async () => {
    const form = $('#checkoutForm');
    if (!form) return;
    if (checkoutState.stage === 'boxes') {
      ensureDefaultBoxSelections(checkoutState.cartItems);
      const missingBox = checkoutState.cartItems.some((item) => {
        const boxes = productAvailableBoxes(item.product);
        if (!boxes.length) return false;
        return !checkoutState.boxSelections[checkoutLineKey(item)];
      });
      if (missingBox) {
        toast('لطفاً برای همه محصولات دارای باکس، یک باکس انتخاب کنید');
        return;
      }
      setButtonBusy(primaryCta, true, 'در حال آماده‌سازی پرداخت…');
      try {
        await showCheckoutConfirmation(form);
      } finally {
        if (checkoutState.stage === 'boxes') setButtonBusy(primaryCta, false);
      }
      return;
    }
    if (checkoutState.stage === 'payment') {
      const values = Object.fromEntries(new FormData(form));
      await submitCheckout(values, primaryCta);
    }
  });
}

async function checkout(refreshOnly = false) {
  const shippingSelect = $('[name="shippingMethod"]');
  if (shippingSelect && !shippingSelect.dataset.loaded) {
    const methods = await api('/shipping-methods').catch(() => []);
    shippingSelect.innerHTML += methods.map((method) => `<option value="${escapeHtml(String(method._id || ''))}" data-estimated-days="${escapeHtml(String(method.estimatedDays || ''))}" data-method-title="${escapeHtml(String(method.title || ''))}">${escapeHtml(String(method.title || ''))} - ${fmt(method.cost)}</option>`).join('');
    shippingSelect.dataset.loaded = 'true';
    if (isMobileLayout() && !shippingSelect.value) {
      const firstMethod = [...shippingSelect.options].find((option) => option.value);
      if (firstMethod) shippingSelect.value = firstMethod.value;
    }
  }
  window.ChavilIranLocations?.mountAll($('#checkoutForm'));
  await hydrateCheckoutForm();
  await loadCheckoutCartState();
  bindShippingRequirement(shippingSelect);
  bindCheckoutSummary();
  bindCheckoutPrimaryCta();
  setCheckoutStage(refreshOnly ? checkoutState.stage : 'shipping');
  if (refreshOnly) return;

  const form = $('#checkoutForm');
  if (!form || form.dataset.submitBound) return;
  form.dataset.submitBound = 'true';
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!validateCheckoutShipping(event.target)) return;
    await showCheckoutBoxStep(event.target);
  });
}

function bindShippingRequirement(shippingSelect) {
  const form = $('#checkoutForm');
  if (!form || !shippingSelect || form.dataset.shippingGate) return;
  form.dataset.shippingGate = 'true';

  let hint = $('#shippingRequiredHint');
  if (!hint) {
    shippingSelect.insertAdjacentHTML('afterend', '<p class="field-hint" id="shippingRequiredHint" role="status" hidden>برای ادامه، روش ارسال را انتخاب کنید.</p>');
    hint = $('#shippingRequiredHint');
  }
  shippingSelect.setAttribute('aria-describedby', 'shippingRequiredHint');

  const sync = () => {
    const required = !isMobileLayout();
    const chosen = Boolean(shippingSelect.value);
    hint.hidden = !(required && !chosen);
    shippingSelect.setAttribute('aria-invalid', required && !chosen ? 'true' : 'false');
  };
  shippingSelect.addEventListener('change', sync);
  mobileLayoutMedia().addEventListener('change', sync);
  sync();
}

function bindCheckoutSummary() {
  const form = $('#checkoutForm');
  const target = $('[data-checkout-summary]');
  if (!form || !target || form.dataset.summaryBound) return;
  form.dataset.summaryBound = 'true';

  let timer = null;
  let inFlight = false;
  let pendingRefresh = false;
  const refresh = async () => {
    if (inFlight) {
      pendingRefresh = true;
      return;
    }
    inFlight = true;
    pendingRefresh = false;
    const values = Object.fromEntries(new FormData(form));
    const isCurrent = claimRender('checkout-summary');
    try {
      const quote = await api('/checkout/quote', {
        method: 'POST',
        body: {
          discountCode: values.couponCode || '',
          shippingMethod: values.shippingMethod || '',
          boxSelections: buildBoxSelectionsPayload()
        }
      });
      if (!isCurrent()) return;
      checkoutState.lastQuote = quote;
      target.innerHTML = `<dl class="checkout-summary-lines">
        <div><dt>جمع کالاها</dt><dd>${fmtHtml(quote.subtotal)}</dd></div>
        ${Number(quote.discountTotal) > 0 ? `<div><dt>تخفیف</dt><dd class="discount-amount">${fmtHtml(quote.discountTotal)}</dd></div>` : ''}
        ${Number(quote.boxTotal) > 0 ? `<div><dt>هزینه باکس</dt><dd>${fmtHtml(quote.boxTotal)}</dd></div>` : ''}
        <div><dt>هزینه ارسال${quote.shippingMethodTitle ? ` (${escapeHtml(quote.shippingMethodTitle)})` : ''}</dt><dd>${quote.shippingChosen ? fmtHtml(quote.shippingCost) : '<span class="muted">پس از انتخاب روش ارسال</span>'}</dd></div>
      </dl>
      <div class="checkout-summary-total"><span>قابل پرداخت</span><b>${fmtHtml(quote.finalAmount)}</b></div>
      ${quote.couponMessage ? `<p class="checkout-summary-note">${escapeHtml(quote.couponMessage)}</p>` : ''}`;
    } catch (error) {
      if (!isCurrent()) return;
      target.innerHTML = `<p class="checkout-summary-error" role="alert">${escapeHtml(friendlyCheckoutError(error))}</p>`;
    } finally {
      inFlight = false;
      if (pendingRefresh) {
        pendingRefresh = false;
        refresh();
      }
    }
  };

  checkoutState.refreshSummary = refresh;
  const schedule = () => { clearTimeout(timer); timer = setTimeout(refresh, 250); };
  form.addEventListener('change', (event) => {
    if (['shippingMethod', 'couponCode'].includes(event.target.name)) schedule();
    if (event.target.hasAttribute('aria-invalid') || event.target.closest('.has-field-error')) {
      setFieldError(event.target, '');
    }
    updateDeliveryEstimate(form);
  });
  form.addEventListener('input', (event) => {
    if (event.target.name === 'couponCode') schedule();
    if (event.target.hasAttribute('aria-invalid')) setFieldError(event.target, '');
  });
  updateDeliveryEstimate(form);
  refresh();
}

const REQUIRED_SHIPPING_FIELDS = [
  ['receiverName', 'نام و نام خانوادگی گیرنده را وارد کنید'],
  ['mobile', 'شماره موبایل گیرنده را وارد کنید'],
  ['province', 'استان مقصد را انتخاب کنید'],
  ['city', 'شهر مقصد را انتخاب کنید'],
  ['line', 'نشانی کامل را وارد کنید'],
  ['shippingMethod', 'روش ارسال را انتخاب کنید']
];

function focusCheckoutField(input) {
  if (!input) return;
  const target = (input.type === 'hidden' && input.closest('.cv-loc-anchor')?.querySelector('.cv-loc-trigger')) || input;
  target.scrollIntoView({ block: 'center', behavior: 'smooth' });
  if (typeof target.focus === 'function') target.focus({ preventScroll: true });
}

function setFieldError(input, message) {
  if (!input) return;
  const holder = input.closest('.checkout-field, label, .settings-location-field') || input.parentElement;
  if (!holder) return;
  const trigger = holder.querySelector('.cv-loc-trigger');
  let note = holder.querySelector('[data-field-error]');
  if (!message) {
    note?.remove();
    input.removeAttribute('aria-invalid');
    trigger?.removeAttribute('aria-invalid');
    holder.classList.remove('has-field-error');
    return;
  }
  if (!note) {
    note = document.createElement('small');
    note.className = 'field-error';
    note.setAttribute('data-field-error', '');
    note.setAttribute('role', 'alert');
    holder.appendChild(note);
  }
  note.textContent = message;
  input.setAttribute('aria-invalid', 'true');
  trigger?.setAttribute('aria-invalid', 'true');
  holder.classList.add('has-field-error');
}

function validateCheckoutShipping(form) {
  if (!form) return true;
  let firstBad = null;
  for (const [name, message] of REQUIRED_SHIPPING_FIELDS) {
    const input = form.elements[name] || form.querySelector(`[name="${name}"]`);
    if (!input) continue;
    const value = String(input.value || '').trim();
    let problem = value ? '' : message;
    if (!problem && name === 'mobile' && !/^09\d{9}$/.test(latinDigits(value))) {
      problem = 'شماره موبایل گیرنده باید ۱۱ رقم و به شکل ۰۹۱۲۳۴۵۶۷۸۹ باشد';
    }
    setFieldError(input, problem);
    if (problem && !firstBad) firstBad = input;
  }
  if (!firstBad && window.ChavilIranLocations) {
    const provinceInput = form.elements.province || form.querySelector('[name="province"]');
    const cityInput = form.elements.city || form.querySelector('[name="city"]');
    const locCheck = window.ChavilIranLocations.validateProvinceCity(provinceInput?.value || '', cityInput?.value || '', { required: true });
    if (!locCheck.valid) {
      const badInput = locCheck.field === 'province' ? provinceInput : cityInput;
      setFieldError(badInput, locCheck.error);
      firstBad = badInput;
    }
  }
  if (firstBad) {
    toast('پر کردن فیلدهای الزامی اجباری است');
    focusCheckoutField(firstBad);
    return false;
  }
  return true;
}

function openBoxLightbox(item, onSelect) {
  const boxes = productAvailableBoxes(item.product);
  if (!boxes.length) return;
  const lineKey = checkoutLineKey(item);
  const currentId = String(checkoutState.boxSelections[lineKey] || '');
  let index = Math.max(0, boxes.findIndex((b) => String(b.id || b._id || '') === currentId));

  document.querySelector('[data-box-lightbox]')?.remove();
  const prevOverflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';

  const modal = document.createElement('div');
  modal.className = 'cv-box-lightbox';
  modal.setAttribute('data-box-lightbox', '');
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-label', 'انتخاب باکس بسته‌بندی');
  modal.innerHTML = `<div class="cv-box-lightbox-card">
    <button type="button" class="cv-box-lightbox-close" data-box-close aria-label="بستن">×</button>
    <div class="cv-box-lightbox-media">
      ${boxes.length > 1 ? `<button type="button" class="cv-box-nav cv-box-nav--next" data-box-prev aria-label="باکس قبلی"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"></path></svg></button>` : ''}
      <img src="" alt="" data-box-img data-image-fallback="/img-placeholder.svg">
      ${boxes.length > 1 ? `<button type="button" class="cv-box-nav cv-box-nav--prev" data-box-next aria-label="باکس بعدی"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"></path></svg></button>` : ''}
    </div>
    <div class="cv-box-lightbox-info">
      <div class="cv-box-lightbox-meta">
        <span class="cv-box-counter" data-box-counter></span>
        ${boxes.length > 1 ? `<div class="cv-box-dots" data-box-dots>${boxes.map((_, i) => `<button type="button" data-box-dot="${i}" aria-label="باکس ${(i + 1).toLocaleString('fa-IR')}"></button>`).join('')}</div>` : ''}
      </div>
      <div class="cv-box-lightbox-title-row">
        <h3 data-box-title></h3>
        <span class="cv-box-price-pill" data-box-price hidden></span>
      </div>
      <button type="button" class="btn cv-box-select-btn" data-box-confirm>انتخاب این باکس</button>
    </div>
  </div>`;

  document.body.appendChild(modal);
  requestAnimationFrame(() => modal.classList.add('is-open'));

  const imgEl = modal.querySelector('[data-box-img]');
  const titleEl = modal.querySelector('[data-box-title]');
  const priceEl = modal.querySelector('[data-box-price]');
  const counterEl = modal.querySelector('[data-box-counter]');
  const dots = [...modal.querySelectorAll('[data-box-dot]')];

  let slideTimer = null;
  const renderSlide = (animate = false) => {
    const box = boxes[index];
    if (!box) return;
    const applyContent = () => {
      imgEl.src = box.imageUrl;
      imgEl.alt = box.name || 'باکس بسته‌بندی';
      titleEl.textContent = box.name || `باکس شماره ${(index + 1).toLocaleString('fa-IR')}`;
      const hasPrice = Boolean(box.chargePrice && Number(box.price) > 0);
      priceEl.hidden = !hasPrice;
      if (hasPrice) priceEl.textContent = fmt(Number(box.price));
      counterEl.textContent = `${(index + 1).toLocaleString('fa-IR')} از ${boxes.length.toLocaleString('fa-IR')}`;
      dots.forEach((dot, i) => dot.classList.toggle('is-active', i === index));
    };
    if (!animate) {
      applyContent();
      return;
    }
    clearTimeout(slideTimer);
    imgEl.classList.add('is-switching');
    slideTimer = setTimeout(() => {
      applyContent();
      requestAnimationFrame(() => imgEl.classList.remove('is-switching'));
    }, 110);
  };

  const close = () => {
    document.removeEventListener('keydown', onKey);
    document.body.style.overflow = prevOverflow;
    modal.classList.remove('is-open');
    setTimeout(() => modal.remove(), 220);
  };

  const step = (delta) => {
    index = (index + delta + boxes.length) % boxes.length;
    renderSlide(true);
  };

  const onKey = (evt) => {
    if (evt.key === 'Escape') close();
    else if (evt.key === 'ArrowLeft') step(1);
    else if (evt.key === 'ArrowRight') step(-1);
  };

  let touchStartX = null;
  const media = modal.querySelector('.cv-box-lightbox-media');
  media?.addEventListener('touchstart', (e) => { touchStartX = e.touches?.[0]?.clientX ?? null; }, { passive: true });
  media?.addEventListener('touchend', (e) => {
    if (touchStartX === null || boxes.length < 2) return;
    const endX = e.changedTouches?.[0]?.clientX ?? touchStartX;
    const diff = endX - touchStartX;
    touchStartX = null;
    if (Math.abs(diff) > 36) step(diff > 0 ? -1 : 1);
  }, { passive: true });

  modal.addEventListener('click', (evt) => {
    if (evt.target === modal || evt.target.closest('[data-box-close]')) return close();
    if (evt.target.closest('[data-box-prev]')) return step(-1);
    if (evt.target.closest('[data-box-next]')) return step(1);
    const dot = evt.target.closest('[data-box-dot]');
    if (dot) {
      index = Number(dot.dataset.boxDot || 0);
      renderSlide(true);
      return;
    }
    if (evt.target.closest('[data-box-confirm]')) {
      const chosen = boxes[index];
      if (chosen) {
        checkoutState.boxSelections[lineKey] = String(chosen.id || chosen._id || '');
        onSelect?.(chosen);
      }
      close();
    }
  });
  document.addEventListener('keydown', onKey);
  renderSlide();
}

async function showCheckoutBoxStep(formElement) {
  await loadCheckoutCartState();
  const items = checkoutState.cartItems;
  if (!items.length) {
    toast('سبد خرید شما خالی است');
    return;
  }
  const boxStep = $('#checkoutBoxStep');
  if (!boxStep) return;

  const anyProductHasBoxes = items.some((item) => productAvailableBoxes(item.product).length > 0);
  const renderStep = () => {
    const cardsHtml = items.map((item, idx) => {
      const product = item.product || {};
      const variant = (product.variants || []).find((entry) => entry.sku === item.variantSku);
      const volume = variant?.capacity || variant?.title || 'استاندارد';
      const qty = Math.max(1, Number(item.quantity || 1));
      const thumb = variant?.image || product.thumbnail || '/img-placeholder.svg';
      const boxes = productAvailableBoxes(product);
      const lineKey = checkoutLineKey(item);
      const selectedBox = boxes.find((b) => String(b.id || b._id || '') === String(checkoutState.boxSelections[lineKey] || '')) || boxes[0] || null;
      const showPrice = selectedBox && selectedBox.chargePrice && Number(selectedBox.price) > 0;
      return `<article class="checkout-box-card" data-box-item-index="${idx}">
        <div class="checkout-box-product">
          <img src="${escapeHtml(thumb)}" alt="${escapeHtml(product.title || 'محصول')}" loading="lazy" data-image-fallback="/img-placeholder.svg">
          <div>
            <h3>${escapeHtml(product.title || 'محصول')}</h3>
            <p class="muted">${escapeHtml(volume)} · ${qty.toLocaleString('fa-IR')} عدد</p>
          </div>
        </div>
        ${selectedBox ? `<div class="checkout-box-choice">
          <button type="button" class="checkout-box-preview" data-open-box-lightbox="${idx}" aria-label="بزرگ‌نمایی و تغییر باکس">
            <img src="${escapeHtml(selectedBox.imageUrl)}" alt="${escapeHtml(selectedBox.name || 'باکس')}" data-image-fallback="/img-placeholder.svg">
            <span class="checkout-box-zoom" aria-hidden="true"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"></circle><path d="m21 21-4.3-4.3"></path></svg></span>
          </button>
          <div class="checkout-box-choice-copy">
            <b>${escapeHtml(selectedBox.name || 'باکس اختصاصی چویل')}</b>
            ${showPrice ? `<span class="cv-box-price-pill">${fmtHtml(selectedBox.price)}</span>` : ''}
            <button type="button" class="btn ghost checkout-box-change-btn" data-open-box-lightbox="${idx}">تغییر باکس</button>
          </div>
        </div>` : `<div class="checkout-box-standard">بسته‌بندی استاندارد چویل</div>`}
      </article>`;
    }).join('');

    boxStep.innerHTML = `<header class="checkout-step-head">
        <span class="checkout-step-number" aria-hidden="true">۲</span>
        <div>
          <span class="checkout-step-eyebrow">بسته‌بندی</span>
          <h2>انتخاب باکس</h2>
          <p>${anyProductHasBoxes ? 'برای هر محصول باکس دلخواه خود را بررسی و انتخاب کنید.' : 'بسته‌بندی استاندارد برای سفارش شما در نظر گرفته شده است.'}</p>
        </div>
      </header>
      <div class="checkout-box-list">${cardsHtml}</div>
      <div class="row checkout-step-actions">
        <button class="btn ghost" type="button" data-box-back>بازگشت به اطلاعات ارسال</button>
      </div>`;

    boxStep.querySelectorAll('[data-open-box-lightbox]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = items[Number(btn.dataset.openBoxLightbox)];
        if (!item) return;
        openBoxLightbox(item, () => {
          renderStep();
          checkoutState.refreshSummary?.();
        });
      });
    });
    boxStep.querySelector('[data-box-back]')?.addEventListener('click', () => {
      setCheckoutStage('shipping', { scroll: true });
    });
  };

  renderStep();
  setCheckoutStage('boxes', { scroll: true });
  checkoutState.refreshSummary?.();
}

async function showCheckoutConfirmation(formElement) {
  const form = Object.fromEntries(new FormData(formElement));
  const items = checkoutState.cartItems.length ? checkoutState.cartItems : ((await api('/cart').catch(() => null))?.items || []).filter((item) => item.product);
  const summary = await api('/checkout/quote', {
    method: 'POST',
    body: {
      discountCode: form.couponCode || '',
      shippingMethod: form.shippingMethod || '',
      boxSelections: buildBoxSelectionsPayload()
    }
  }).catch((error) => {
    toast(friendlyCheckoutError(error));
    return null;
  });
  if (!summary) return;
  const paymentLabel = { zarinpal: 'پرداخت مستقیم زرین‌پال', wallet: 'پرداخت با کیف پول', mixed: 'پرداخت ترکیبی' }[form.paymentMethod] || form.paymentMethod;
  const summaryItemMap = new Map((summary.items || []).map((entry) => [`${entry.product}:${entry.variantSku || ''}`, entry]));
  const box = $('#checkoutConfirm');
  if (!box) return;

  box.innerHTML = `<header class="checkout-confirm-head"><span class="panel-eyebrow">مرحله پایانی</span><h2>پرداخت و تأیید نهایی</h2><p class="muted">پیش از پرداخت، این اطلاعات را یک بار مرور کنید.</p></header>

    <section class="checkout-confirm-block">
      <h3>کالاهای سفارش</h3>
      <div class="checkout-summary-list">${items.map((item) => {
        const variant = (item.product?.variants || []).find((entry) => entry.sku === item.variantSku);
        const volume = variant?.capacity || variant?.title || 'حجم استاندارد';
        const boxMeta = summaryItemMap.get(checkoutLineKey(item));
        const fallbackPrice = variant ? Number(variant.discountPrice > 0 && variant.discountPrice < variant.price ? variant.discountPrice : variant.price || item.product.price || 0) : productPrice(item.product);
        const price = Number.isFinite(Number(boxMeta?.price)) && Number(boxMeta?.price) > 0 ? Number(boxMeta.price) : fallbackPrice;
        const boxChip = boxMeta?.boxName ? `<span class="checkout-confirm-box-note">${boxMeta.boxImageUrl ? `<img src="${escapeHtml(boxMeta.boxImageUrl)}" alt="${escapeHtml(boxMeta.boxName)}" data-image-fallback="/img-placeholder.svg">` : ''}<span>باکس: ${escapeHtml(boxMeta.boxName)}${Number(boxMeta.boxTotalPrice) > 0 ? ` · ${fmtHtml(boxMeta.boxTotalPrice)}` : ''}</span></span>` : '';
        return `<article class="checkout-confirm-item">
          <img src="${escapeHtml(variant?.image || item.product?.thumbnail || '/img-placeholder.svg')}" alt="${escapeHtml(item.product?.title || 'محصول')}" loading="lazy" decoding="async" data-image-fallback="/img-placeholder.svg">
          <div><b>${escapeHtml(item.product?.title || 'محصول')}</b><span>${escapeHtml(volume)} · ${fmt(price)}</span>${boxChip}</div>
          <strong>${fmtHtml(price * Number(item.quantity || 1))}</strong>
          <em>${Number(item.quantity || 1).toLocaleString('fa-IR')} عدد</em>
        </article>`;
      }).join('')}</div>
    </section>

    <div class="checkout-confirm-columns">
      <section class="checkout-confirm-block">
        <h3>گیرنده و نشانی</h3>
        <dl class="checkout-confirm-facts">
          <div><dt>گیرنده</dt><dd>${escapeHtml(form.receiverName || '—')}</dd></div>
          <div><dt>موبایل</dt><dd dir="ltr">${escapeHtml(form.mobile || '—')}</dd></div>
          <div><dt>نشانی</dt><dd>${escapeHtml([form.province, form.city, form.line].filter(Boolean).join('، ') || '—')}</dd></div>
          ${form.postalCode ? `<div><dt>کد پستی</dt><dd dir="ltr">${escapeHtml(form.postalCode)}</dd></div>` : ''}
        </dl>
      </section>

      <section class="checkout-confirm-block">
        <h3>پرداخت و تخفیف</h3>
        <dl class="checkout-confirm-facts">
          <div><dt>روش پرداخت</dt><dd>${escapeHtml(paymentLabel)}</dd></div>
          <div><dt>روش ارسال</dt><dd>${escapeHtml(summary?.shippingMethodTitle || 'انتخاب نشده')}</dd></div>
          <div><dt>کد تخفیف</dt><dd>${escapeHtml(form.couponCode || 'بدون کد')}</dd></div>
        </dl>
      </section>
    </div>

    <section class="checkout-confirm-block checkout-confirm-totals">
      <h3>صورتحساب</h3>
      <dl class="checkout-totals">
        <div><dt>جمع کالاها</dt><dd>${fmtHtml(summary.subtotal)}</dd></div>
        ${Number(summary.discountTotal) > 0 ? `<div><dt>تخفیف</dt><dd class="discount-amount">${fmtHtml(summary.discountTotal)}</dd></div>` : ''}
        ${Number(summary.boxTotal) > 0 ? `<div><dt>هزینه باکس</dt><dd>${fmtHtml(summary.boxTotal)}</dd></div>` : ''}
        <div><dt>هزینه ارسال${summary.shippingMethodTitle ? ` (${escapeHtml(summary.shippingMethodTitle)})` : ''}</dt><dd>${summary.shippingChosen ? fmtHtml(summary.shippingCost) : 'انتخاب نشده'}</dd></div>
      </dl>
      ${summary.couponMessage ? `<p class="checkout-confirm-note">${escapeHtml(summary.couponMessage)}</p>` : ''}
      <div class="checkout-confirm-payable"><span>مبلغ قابل پرداخت</span><b>${fmtHtml(summary.finalAmount)}</b></div>
    </section>

    <label class="check-row checkout-terms-confirm"><input type="checkbox" data-terms-confirm><span><a href="/terms" target="_blank" rel="noopener noreferrer">شرایط و ضوابط</a> را خوانده‌ام و با آنها موافقت دارم</span></label>
    <div class="row checkout-confirm-actions">
      <button class="btn ghost" type="button" data-checkout-edit>بازگشت به انتخاب باکس</button>
    </div>`;

  setCheckoutStage('payment', { scroll: true });
  box.querySelector('[data-checkout-edit]')?.addEventListener('click', () => {
    setCheckoutStage('boxes', { scroll: true });
  });
}

async function submitCheckout(form, button) {
  if (!$('#checkoutConfirm [data-terms-confirm]')?.checked) {
    toast('لطفاً ابتدا شرایط و قوانین را بپذیرید');
    $('#checkoutConfirm [data-terms-confirm]')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    return;
  }
  try {
    setButtonBusy(button, true, 'در حال ثبت سفارش…');
    const idempotencyKey = sessionStorage.getItem('checkoutIdempotencyKey') || crypto.randomUUID?.() || String(Date.now());
    sessionStorage.setItem('checkoutIdempotencyKey', idempotencyKey);
    const result = await api('/checkout', {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: {
        paymentMethod: form.paymentMethod,
        discountCode: form.couponCode,
        shippingMethod: form.shippingMethod,
        customerNote: form.customerNote,
        address: form,
        boxSelections: buildBoxSelectionsPayload(),
        termsAccepted: true
      }
    });
    sessionStorage.removeItem('checkoutIdempotencyKey');
    toast(result.message);
    if (result.redirectUrl) location.href = result.redirectUrl;
    else location.href = '/user-panel#orders';
  } catch (error) {
    if (error.status) sessionStorage.removeItem('checkoutIdempotencyKey');
    const friendly = friendlyCheckoutError(error);
    const field = error.payload?.field;
    if (field === 'boxSelections') {
      setCheckoutStage('boxes', { scroll: true });
    } else if (field) {
      const formEl = $('#checkoutForm');
      const input = formEl?.elements?.[field] || formEl?.querySelector(`[name="${field}"]`);
      if (input) {
        setCheckoutStage('shipping', { scroll: true });
        setFieldError(input, friendly);
        focusCheckoutField(input);
      }
    }
    toast(friendly);
    setButtonBusy(button, false);
  }
}

function authFlowModal(content) {
  document.querySelector('[data-auth-flow-modal]')?.remove();
  const previousFocus = document.activeElement;
  const modal = document.createElement('div');
  modal.className = 'cv-modal auth-flow-overlay';
  modal.dataset.authFlowModal = 'true';
  modal.innerHTML = `<section class="cv-modal-panel auth-flow-card card"><button class="cv-modal-close pretty-confirm-x" type="button" data-auth-flow-close aria-label="بستن">×</button>${content}</section>`;
  document.body.appendChild(modal);
  document.body.classList.add('auth-flow-open');
  modal.closeFlow = () => {
    document.removeEventListener('keydown', onKeydown);
    modal.remove();
    if (!document.querySelector('[data-auth-flow-modal]')) document.body.classList.remove('auth-flow-open');
    // The back-button guard watches document.body for removals; telling it
    // directly means it does not have to wait for the observer to notice.
    window.__chavillOverlaySync?.();
    previousFocus?.focus?.();
  };
  // Escape. Every other popup on the site closed on it and this one did not --
  // which covered the auth flows, the product finder and the review sheet,
  // since all three are built on this. The focus trap is here for the same
  // reason: Tab used to walk out of the dialog and onto the page behind it.
  const onKeydown = (event) => {
    if (event.key === 'Escape') { event.preventDefault(); modal.closeFlow(); return; }
    if (event.key !== 'Tab') return;
    const items = [...modal.querySelectorAll('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])')]
      .filter((node) => node.offsetParent !== null);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  };
  document.addEventListener('keydown', onKeydown);
  modal.querySelector('[data-auth-flow-close]')?.addEventListener('click', modal.closeFlow);
  modal.addEventListener('click', (event) => { if (event.target === modal) modal.closeFlow(); });
  window.__chavillOverlaySync?.();
  return modal;
}

function openMobileVerification(mobile, maskedMobile = mobile, debugCode = '') {
  const debugHint = debugCode ? `<p class="auth-debug-code">کد محیط آزمایشی: <b dir="ltr">${escapeHtml(debugCode)}</b></p>` : '';
  const modal = authFlowModal(`<span class="panel-eyebrow">مرحله دوم ثبت‌نام</span><h2>شماره موبایل را تأیید کنید</h2><p class="muted">کد ۶ رقمی فرستاده‌شده به <b dir="ltr">${escapeHtml(maskedMobile)}</b> را وارد کنید.</p>${debugHint}<form class="list" data-register-verify><input class="input auth-code-input" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9۰-۹٠-٩]{6}" placeholder="کد ۶ رقمی" required><button class="btn" type="submit">تأیید و ساخت حساب</button></form><button class="auth-text-button" type="button" data-register-resend>ارسال دوباره کد</button>`);
  modal.querySelector('[data-register-verify]')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = event.target.querySelector('button[type="submit"]');
    try {
      button.disabled = true;
      const result = await api('/auth/register/verify', { method: 'POST', body: { mobile, code: event.target.elements.code.value } });
      currentAuth = { user: result.user, loaded: true };
      toast(result.message);
      location.href = '/user-panel';
    } catch (error) { button.disabled = false; toast(error.message); }
  });
  modal.querySelector('[data-register-resend]')?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    try {
      button.disabled = true;
      const result = await api('/auth/register/resend', { method: 'POST', body: { mobile } });
      toast(result.debugCode ? `${result.message} — کد آزمایشی: ${result.debugCode}` : result.message);
      setTimeout(() => { if (button.isConnected) button.disabled = false; }, 60000);
    } catch (error) { button.disabled = false; toast(error.message); }
  });
  modal.querySelector('[name="code"]')?.focus();
}

function openPasswordRecovery() {
  const modal = authFlowModal(`<span class="panel-eyebrow">بازیابی حساب</span><h2>دریافت کد بازیابی</h2><p class="muted">شماره موبایلی را وارد کنید که با آن در چویل ثبت‌نام کرده‌اید.</p><form class="list" data-recovery-request><input class="input" name="mobile" inputmode="tel" dir="ltr" autocomplete="tel" placeholder="شماره موبایل" required><button class="btn" type="submit">ارسال کد</button></form>`);
  modal.querySelector('[data-recovery-request]')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const mobile = event.target.elements.mobile.value.trim();
    const button = event.target.querySelector('button[type="submit"]');
    try {
      button.disabled = true;
      const result = await api('/auth/forgot-password', { method: 'POST', body: { mobile } });
      toast(result.message);
      const debugHint = result.debugCode ? `<p class="auth-debug-code">کد محیط آزمایشی: <b dir="ltr">${escapeHtml(result.debugCode)}</b></p>` : '';
      modal.querySelector('.auth-flow-card').innerHTML = `<button class="cv-modal-close pretty-confirm-x" type="button" data-auth-flow-close aria-label="بستن">×</button><span class="panel-eyebrow">کد ارسال شد</span><h2>رمز تازه انتخاب کنید</h2><p class="muted">کد ۶ رقمی پیامک‌شده و رمز عبور جدید را وارد کنید.</p>${debugHint}<form class="list" data-recovery-complete><input class="input auth-code-input" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9۰-۹٠-٩]{6}" placeholder="کد ۶ رقمی" required><input class="input" name="password" type="password" minlength="8" maxlength="128" autocomplete="new-password" placeholder="رمز عبور جدید" required><input class="input" name="passwordConfirm" type="password" minlength="8" maxlength="128" autocomplete="new-password" placeholder="تکرار رمز عبور" required><button class="btn" type="submit">تغییر رمز عبور</button></form><button class="auth-text-button" type="button" data-recovery-back>اصلاح شماره موبایل</button>`;
      modal.querySelector('[data-auth-flow-close]')?.addEventListener('click', modal.closeFlow);
      modal.querySelector('[data-recovery-back]')?.addEventListener('click', openPasswordRecovery);
      modal.querySelector('[data-recovery-complete]')?.addEventListener('submit', async (resetEvent) => {
        resetEvent.preventDefault();
        const fields = resetEvent.target.elements;
        if (fields.password.value !== fields.passwordConfirm.value) return toast('تکرار رمز عبور یکسان نیست');
        const submit = resetEvent.target.querySelector('button[type="submit"]');
        try {
          submit.disabled = true;
          const reset = await api('/auth/reset-password', { method: 'POST', body: { mobile, code: fields.code.value, password: fields.password.value } });
          toast(reset.message);
          modal.closeFlow();
          $('#loginForm')?.querySelector('[name="identity"]')?.focus();
        } catch (error) { submit.disabled = false; toast(error.message); }
      });
      modal.querySelector('[name="code"]')?.focus();
    } catch (error) { button.disabled = false; toast(error.message); }
  });
  modal.querySelector('[name="mobile"]')?.focus();
}

function authForms() {
  const form = $('#loginForm') || $('#registerForm');
  if (!form) return;

  $('[data-forgot-password]')?.addEventListener('click', openPasswordRecovery);

  form.querySelector('[name="message"]')?.addEventListener('keydown', submitOnEnter);
    form.addEventListener('submit', async (event) => {
    event.preventDefault();

    const path = form.dataset.mfa === 'true' ? '/auth/mfa/verify' : (form.id === 'registerForm' ? '/auth/register' : '/auth/login');
    const submitButton = form.querySelector('button[type="submit"]');

    // Registration needs a username now. The server is what enforces it; this
    // only saves the customer a round trip and names the field that is wrong,
    // which a rejected request cannot do as clearly.
    if (path === '/auth/register') {
      const usernameField = form.querySelector('[name="username"]');
      const username = String(usernameField?.value || '').trim();
      const problem = !username
        ? 'نام کاربری را وارد کنید'
        : (/^[a-zA-Z0-9_.-]{3,60}$/.test(username) ? '' : 'نام کاربری باید ۳ تا ۶۰ کاراکتر و فقط شامل حروف انگلیسی، عدد، نقطه، خط تیره یا زیرخط باشد');
      if (problem) {
        toast(problem);
        usernameField?.focus();
        return;
      }
    }

    try {
      if (submitButton) submitButton.disabled = true;
      const values = Object.fromEntries(new FormData(form));
      const result = await api(path, { method: 'POST', body: values });
      toast(result.message);
      if (result.verificationRequired) {
        openMobileVerification(String(values.mobile || '').trim(), result.mobile, result.debugCode);
        if (submitButton) submitButton.disabled = false;
        return;
      }
      if (result.mfaRequired) {
        await refreshCsrfToken();
        form.dataset.mfa = 'true';
        form.innerHTML = '<p class="muted">کد ۶ رقمی برنامه احراز هویت یا یکی از کدهای بازیابی را وارد کنید.</p><input name="code" class="input" inputmode="numeric" autocomplete="one-time-code" placeholder="کد احراز هویت" required><button class="btn" type="submit">تأیید و ورود</button><a href="/login">شروع دوباره</a>';
        form.querySelector('[name="code"]')?.focus();
        return;
      }
      if (result.user?.role === 'admin' && /^\/[a-zA-Z0-9][a-zA-Z0-9_-]{7,80}$/.test(result.user.managementPath || '')) {
        ADMIN_PANEL_PATH = result.user.managementPath;
      }
      currentAuth = { user: result.user, loaded: true };
      renderAccountActions(result.user);
      renderAccountEntries(result.user);
      renderMobileMenu(result.user);
      if (result.mfaSetupRequired) {
        const next = result.user?.role === 'admin' && ADMIN_PANEL_PATH ? ADMIN_PANEL_PATH : '/user-panel#manager';
        location.href = '/security?setup=required&next=' + encodeURIComponent(next);
      } else if (result.user?.role !== 'admin' && pendingIntentReturnUrl()) {
        // Someone who was stopped mid-purchase goes back to the product they
        // were looking at, not to a panel that has forgotten what they wanted.
        // An admin still lands in the admin panel, as before.
        location.href = pendingIntentReturnUrl();
      } else {
        location.href = result.user?.role === 'admin' && ADMIN_PANEL_PATH ? ADMIN_PANEL_PATH : '/user-panel';
      }
    } catch (error) {
      toast(error.message);
      if (submitButton) submitButton.disabled = false;
    }
  });
}

async function securityPanel() {
  const panel = $('#securityPanel');
  if (!panel) return;
  panel.setAttribute('aria-busy', 'true');
  panel.innerHTML = '<div class="card security-loading-state" role="status"><span></span><p>در حال بارگذاری تنظیمات امنیتی…</p></div>';
  try {
    if (!currentAuth.loaded) await refreshAuthNavigation();
    if (!['admin', 'product_manager'].includes(currentAuth.user?.role)) {
      location.replace('/user-panel');
      return;
    }
    const securityParams = new URLSearchParams(location.search);
    const setupMode = securityParams.get('setup');
    const setupRequired = setupMode === 'required';
    const setupRecommended = ['required', 'recommended'].includes(setupMode);
    const requestedNext = securityParams.get('next') || '/user-panel';
    const safeNext = requestedNext.startsWith('/') && !requestedNext.startsWith('//') ? requestedNext : '/user-panel';
    const status = await api('/auth/mfa/status');
    if (!status || typeof status.enabled !== 'boolean' || typeof status.available !== 'boolean') throw new Error('پاسخ تنظیمات امنیتی کامل نیست');
    panel.classList.remove('mfa-wizard-overlay');
    panel.innerHTML = `
      <section class="card mfa-wizard-card">
        <div class="mfa-wizard-head"><div><span class="panel-eyebrow">امنیت حساب</span><h2>ورود دومرحله‌ای</h2><p class="muted">با برنامه Authenticator یک لایه محافظتی دیگر به ورود حساب اضافه کنید.</p></div><div class="mfa-wizard-actions">${setupRecommended && !status.enabled ? `<span class="security-recommended-badge">${setupRequired ? 'برای ورود به پنل الزامی است' : 'اختیاری و پیشنهادی'}</span>` : ''}${setupRecommended && !setupRequired ? `<a class="mfa-wizard-close" href="${escapeHtml(safeNext)}" aria-label="بستن">×</a>` : ''}</div></div>
        <div class="mfa-status ${status.enabled ? 'is-enabled' : ''}" role="status"><span></span><div><b>${status.enabled ? 'ورود دومرحله‌ای فعال است' : 'ورود دومرحله‌ای غیرفعال است'}</b><p>${status.enabled ? 'در ورودهای بعدی، کد برنامه یا یکی از کدهای بازیابی لازم است.' : (setupRequired ? 'برای ادامه و ورود به پنل مدیریت، فعال‌سازی این مرحله الزامی است.' : 'فعال‌سازی آن اختیاری است و هر زمان بخواهید می‌توانید غیرفعالش کنید.')}</p></div></div>
        ${!status.enabled ? '<ol class="mfa-steps"><li class="is-active"><b>۱</b><span>تأیید رمز عبور</span></li><li><b>۲</b><span>اسکن QR یا ورود کلید</span></li><li><b>۳</b><span>تأیید کد ۶ رقمی</span></li></ol>' : ''}
        ${!status.available ? '<p class="security-inline-error" role="alert">کلید رمزنگاری MFA هنوز در سرور تنظیم نشده است.</p>' : ''}
        ${status.enabled
          ? '<form id="mfaDisableForm" class="list mfa-action-form"><label>رمز عبور فعلی<input class="input" name="password" type="password" autocomplete="current-password" required></label><label>کد برنامه یا بازیابی<input class="input" name="code" autocomplete="one-time-code" inputmode="numeric" required></label><button class="btn ghost" type="submit">غیرفعال‌کردن ورود دومرحله‌ای</button></form>'
          : '<form id="mfaSetupForm" class="list mfa-action-form"><label>رمز عبور فعلی<input class="input" name="password" type="password" autocomplete="current-password" required></label><button class="btn" type="submit" ' + (!status.available ? 'disabled' : '') + '>شروع فعال‌سازی</button></form>'}
        <div id="mfaEnrollment" aria-live="polite"></div>
      </section>`;

    $('#mfaSetupForm')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const submit = event.target.querySelector('button[type="submit"]');
      setButtonBusy(submit, true, 'در حال ساخت کد…');
      try {
        const result = await api('/auth/mfa/setup', { method: 'POST', body: Object.fromEntries(new FormData(event.target)) });
        if (!result?.secret || !result?.uri || !Array.isArray(result.recoveryCodes) || !String(result.qrDataUrl || '').startsWith('data:image/png;base64,')) {
          throw new Error('اطلاعات راه‌اندازی MFA کامل دریافت نشد');
        }
        $$('.mfa-steps li').forEach((step, index) => step.classList.toggle('is-active', index === 1));
        event.target.hidden = true;
        const enrollment = $('#mfaEnrollment');
        enrollment.innerHTML = `<section class="mfa-enrollment-card">
          <div class="mfa-enrollment-grid"><div class="mfa-qr-wrap"><img src="${escapeHtml(result.qrDataUrl)}" alt="کد QR فعال‌سازی ورود دومرحله‌ای" width="280" height="280"><small>این تصویر را با برنامه Authenticator اسکن کنید.</small></div><div class="mfa-manual-key"><h3>راه‌اندازی برنامه</h3><p>اگر اسکن QR ممکن نبود، این کلید را دستی وارد کنید:</p><code dir="ltr">${escapeHtml(result.secret)}</code><a class="btn ghost" href="${escapeHtml(result.uri)}">بازکردن در Authenticator</a></div></div>
          <div class="mfa-recovery"><h3>کدهای بازیابی</h3><p>این کدها فقط همین یک‌بار نمایش داده می‌شوند. آن‌ها را در جای امن نگه دارید.</p><pre dir="ltr">${result.recoveryCodes.map(escapeHtml).join('\n')}</pre></div>
          <form id="mfaConfirmForm" class="mfa-confirm-form"><label for="mfaConfirmCode">کد ۶ رقمی برنامه</label><input class="input" id="mfaConfirmCode" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9۰-۹]{6}" maxlength="6" required><button class="btn" type="submit">تأیید و فعال‌سازی</button></form>
        </section>`;
        $$('.mfa-steps li').forEach((step, index) => step.classList.toggle('is-active', index === 2));
        const confirmForm = $('#mfaConfirmForm');
        confirmForm?.addEventListener('submit', async (confirmEvent) => {
          confirmEvent.preventDefault();
          const confirmButton = confirmEvent.target.querySelector('button[type="submit"]');
          setButtonBusy(confirmButton, true, 'در حال تأیید…');
          try {
            const confirmed = await api('/auth/mfa/confirm', { method: 'POST', body: Object.fromEntries(new FormData(confirmEvent.target)) });
            toast(confirmed.message);
            location.href = safeNext;
          } catch (error) {
            toast(error.message);
            confirmEvent.target.elements.code.focus();
          } finally {
            setButtonBusy(confirmButton, false);
          }
        });
        confirmForm?.elements.code.focus();
      } catch (error) {
        toast(error.message);
      } finally {
        setButtonBusy(submit, false);
      }
    });
    $('#mfaDisableForm')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const submit = event.target.querySelector('button[type="submit"]');
      setButtonBusy(submit, true, 'در حال غیرفعال‌سازی…');
      try {
        const result = await api('/auth/mfa/disable', { method: 'POST', body: Object.fromEntries(new FormData(event.target)) });
        toast(result.message);
        await securityPanel();
      } catch (error) {
        toast(error.message);
      } finally {
        setButtonBusy(submit, false);
      }
    });
  } catch (error) {
    // "Back to my account" goes wherever this account's panel actually is, from
    // the one helper every other account control reads.
    const account = accountEntryDestination();
    panel.innerHTML = `<div class="card security-load-error" role="alert"><b>تنظیمات امنیتی بارگذاری نشد</b><p>${escapeHtml(error.message)}</p><div class="row"><button class="btn" type="button" data-security-retry>تلاش دوباره</button><a class="btn ghost" href="${escapeHtml(account.href)}">بازگشت به حساب</a></div></div>`;
  } finally {
    panel.removeAttribute('aria-busy');
  }
}

function walletTransactionLabel(type) {
  return { deposit: 'شارژ کیف پول', purchase: 'خرید', refund: 'بازگشت وجه', admin_adjustment: 'تراکنش ادمین' }[type] || type;
}

async function panel() {
  const container = $('#panel');
  if (!container) return;
  container.setAttribute('aria-busy', 'true');
  try {
    const data = await api('/panel');
    if (!data || typeof data !== 'object') throw new Error('اطلاعات حساب کامل دریافت نشد');
    renderUserPanel(data);
    bindUserPanelActions(data);
    container.dataset.loaded = 'true';
    activatePanelSection(location.hash || '#dashboard');
    await announcePaymentReturn();
  } catch (error) {
    container.innerHTML = `<div class="card panel-load-error" role="alert"><b>نمای کلی حساب نمایش داده نشد</b><p>${escapeHtml(error.message)}</p><div class="row"><button class="btn" type="button" data-panel-retry>تلاش دوباره</button><a class="btn ghost" href="/login">ورود دوباره</a></div></div>`;
  } finally {
    container.removeAttribute('aria-busy');
  }
}

/**
 * A customer coming back from the gateway lands here with ?payment=<id>.
 *
 * What happened is read back from the server rather than taken from the URL, so
 * a hand-made link cannot announce a top-up that never happened. The id is
 * dropped from the address afterwards to stop the message reappearing on a
 * refresh or a shared link.
 */
async function announcePaymentReturn() {
  const params = new URLSearchParams(location.search);
  const paymentId = params.get('payment') || '';
  if (!/^[a-f\d]{24}$/i.test(paymentId)) return;

  params.delete('payment');
  const cleanedQuery = params.toString();
  history.replaceState(null, '', location.pathname + (cleanedQuery ? `?${cleanedQuery}` : '') + location.hash);

  const result = await api(`/payments/${encodeURIComponent(paymentId)}/result`).catch(() => null);
  if (!result) return;
  toast(result.message);
  if (!result.succeeded) return;

  if (result.flow === 'wallet') {
    // Show the balance the server just confirmed rather than the stale one the
    // panel was rendered with.
    if (Number.isFinite(Number(result.walletBalance))) {
      const balance = $('.wallet-balance-card strong');
      if (balance) balance.innerHTML = fmtHtml(result.walletBalance);
    }
    activatePanelSection('#wallet');
    return;
  }
  activatePanelSection('#orders');
}

function orderProgressStages() {
  return [
    ['pending', 'ثبت سفارش', 'سفارش شما در سیستم ثبت شده است.'],
    ['paid', 'تأیید پرداخت', 'پرداخت بررسی و تأیید شده است.'],
    ['processing', 'آماده‌سازی', 'سفارش در حال بسته‌بندی و آماده‌سازی است.'],
    ['shipped', 'تحویل به پست', 'مرسوله به شرکت حمل تحویل داده شده است.'],
    ['delivered', 'تحویل داده شده', 'سفارش به گیرنده تحویل شده است.']
  ];
}

function orderStatusLabel(status, customLabel = '') {
  const progressLabel = orderProgressStages().find(([key]) => key === status)?.[1];
  return customLabel || progressLabel || ({ canceled: 'لغو شده', refunded: 'مرجوع/بازگشت وجه', custom: 'وضعیت سفارشی' }[status] || status || '—');
}

/**
 * Which of the five shop colours an order state belongs to.
 *
 * The vocabulary was already defined in the stylesheet -- green settled, amber
 * waiting on someone, blue in progress, red stopped, grey inactive -- but the
 * customer panel never applied it, so every order state was rendered in the
 * same neutral grey and told the reader nothing until they read the words.
 */
function orderStatusTone(status, paymentStatus = '') {
  if (paymentStatus === 'pending' || status === 'pending') return 'is-wait';
  if (status === 'canceled' || status === 'refunded') return 'is-stop';
  if (status === 'delivered') return 'is-ok';
  if (['paid', 'processing', 'shipped'].includes(status)) return 'is-info';
  return 'is-idle';
}

function paymentStatusLabel(status) {
  return ({ pending: 'در انتظار', success: 'موفق', failed: 'ناموفق', cancelled: 'لغو شده' }[status] || status || '—');
}

function isClientOrderVisible(order, now = Date.now()) {
  if (!order || typeof order !== 'object' || order.deletedAt) return false;
  const status = String(order.status || '').toLowerCase();
  const paymentStatus = String(order.paymentStatus || '').toLowerCase();
  const isShort = status === 'canceled'
    || status === 'delivered'
    || ['failed', 'cancelled'].includes(paymentStatus)
    || Boolean(order.abandonedAt)
    || (status === 'pending' && paymentStatus !== 'success' && (!order.stockReservationExpiresAt || new Date(order.stockReservationExpiresAt).getTime() <= now));
  const rawDate = isShort
    ? (order.abandonedAt || order.canceledAt || order.deliveredAt || order.createdAt || order.updatedAt)
    : (order.createdAt || order.updatedAt);
  const refMs = rawDate ? new Date(rawDate).getTime() : NaN;
  if (!Number.isFinite(refMs)) return true;
  const limitMs = (isShort ? 7 : 30) * 24 * 60 * 60 * 1000;
  return (now - refMs) < limitMs;
}

function renderUserPanel(data) {
  const managerNav = document.querySelector('[data-manager-nav]');
  if (managerNav) managerNav.innerHTML = data.managerUi?.navHtml || '';
  const orders = (Array.isArray(data.orders) ? data.orders : []).filter((order) => isClientOrderVisible(order));
  data.orders = orders;
  const transactions = data.transactions || [];
  const walletMin = Number(data.walletLimits?.min) > 0 ? Number(data.walletLimits.min) : null;
  const walletMax = Number(data.walletLimits?.max) > 0 ? Number(data.walletLimits.max) : null;
  const walletLimitHint = [
    walletMin ? `حداقل ${walletMin.toLocaleString('fa-IR')}` : '',
    walletMax ? `حداکثر ${walletMax.toLocaleString('fa-IR')}` : ''
  ].filter(Boolean).join(' و ');
  const notifications = data.notifications || [];
  refreshNotificationIndicator(currentAuth.user, { announce: true, items: notifications });
  const hasUnreadNotifications = notifications.some((notification) => !notification.readAt);
  document.querySelector('.notify-link .unread-dot')?.toggleAttribute('hidden', !hasUnreadNotifications);
  refreshPanelUnread();
  const latestOrder = orders.length > 0 ? orders[0] : null;
  const unreadCount = notifications.filter((notification) => !notification.readAt).length;

  // Support tickets and return requests were being fetched on every panel load
  // and then never shown anywhere. They are the two things a customer is most
  // likely to be waiting on, so the open ones are listed where they will be
  // seen; the closed ones stay out of the way.
  const openFollowUps = [
    ...(data.tickets || [])
      .filter((ticket) => ticket.status !== 'closed')
      .map((ticket) => ({
        title: ticket.subject || 'گفت‌وگو با پشتیبانی',
        state: ticket.status === 'answered' ? 'پاسخ داده شد' : 'در انتظار پاسخ',
        tone: ticket.status === 'answered' ? 'is-ok' : 'is-wait',
        at: ticket.createdAt,
        href: '/contact'
      })),
    ...(data.returns || [])
      .filter((request) => !['completed', 'rejected'].includes(request.status))
      .map((request) => ({
        title: `درخواست مرجوعی ${request.order?.orderNumber || ''}`.trim(),
        state: 'در حال بررسی',
        tone: 'is-wait',
        at: request.createdAt,
        href: '/contact'
      }))
  ];

  $('#panel').innerHTML = `
    ${data.security?.mfaRecommended ? `<aside class="security-notice" role="status" data-mfa-recommendation><div class="security-notice-icon">⌁</div><div><b>یک لایه امنیت بیشتر برای مدیریت محصولات</b><p>اختیاری است؛ اگر فعالش کنید ورودهای بعدی با کد Authenticator هم تأیید می‌شوند.</p></div><div class="security-notice-actions"><a class="btn" href="/security?setup=recommended&next=${encodeURIComponent('/user-panel#manager')}">فعال‌سازی</a><button type="button" data-dismiss-mfa-recommendation aria-label="بستن پیشنهاد">×</button></div></aside>` : ''}
    ${accountSettingsMarkup(data.profile, data.deliveryBlocks || [])}
    <section id="dashboard" class="card panel-section">
      <div class="panel-section-intro"><div><span class="panel-eyebrow">حساب کاربری</span><h2>${escapeHtml(currentAuth.user?.fullName || 'کاربر چویل')}، خوش آمدید</h2><p class="muted">سفارش‌ها، موجودی کیف پول و اعلان‌های تازه اینجا دیده می‌شوند.</p></div><a class="btn ghost" href="/products">مشاهده محصولات</a></div>
      <div class="panel-summary-grid">
        <a class="panel-summary-card primary" href="#wallet"><small>موجودی کیف پول</small><b>${fmtHtml(data.wallet?.balance)}</b><span class="panel-summary-go">شارژ کیف پول</span></a>
        <a class="panel-summary-card" href="#orders"><small>سفارش‌ها</small><b>${orders.length.toLocaleString('fa-IR')}</b><span class="panel-summary-go">پیگیری سفارش‌ها</span></a>
        <a class="panel-summary-card${unreadCount ? ' has-unread' : ''}" href="#notifications"><small>اعلان خوانده‌نشده</small><b>${unreadCount.toLocaleString('fa-IR')}</b><span class="panel-summary-go">خواندن اعلان‌ها</span></a>
        <a class="panel-summary-card" href="#wishlist"><small>علاقه‌مندی‌ها</small><b>${Number((data.wishlist || []).length).toLocaleString('fa-IR')}</b><span class="panel-summary-go">دیدن فهرست</span></a>
      </div>
      ${latestOrder ? `<article class="panel-latest-order">
        <div class="panel-latest-head"><div><small class="muted">آخرین سفارش · ${faDate(latestOrder.createdAt || Date.now())}</small><h3>${escapeHtml(latestOrder.orderNumber)}</h3></div><span class="order-status-chip ${orderStatusTone(latestOrder.status, latestOrder.paymentStatus)}">${escapeHtml(orderStatusLabel(latestOrder.status, latestOrder.statusLabel))}</span></div>
        <div class="panel-latest-body"><dl class="panel-latest-facts"><div><dt>مبلغ</dt><dd>${fmtHtml(latestOrder.finalAmount)}</dd></div>${latestOrder.trackingCode ? `<div><dt>کد رهگیری</dt><dd dir="ltr">${escapeHtml(latestOrder.trackingCode)}</dd></div>` : ''}</dl>
        <div class="panel-latest-actions"><a class="btn" href="/tracking?id=${latestOrder._id}">مشاهده وضعیت</a>${latestOrder.paymentStatus === 'success' ? `<a class="btn ghost" href="/invoice?id=${latestOrder._id}">فاکتور رسمی</a>` : `<button class="btn secondary" type="button" data-order-resume-payment="${latestOrder._id}">پرداخت سفارش</button>`}</div></div>
      </article>` : '<div class="empty-state panel-empty-state"><p class="muted">هنوز سفارشی ثبت نکرده‌اید. اولین خریدتان را از فهرست محصولات شروع کنید.</p><a class="btn" href="/products">دیدن محصولات</a></div>'}
      ${openFollowUps.length ? `<div class="panel-followups">
        <div class="panel-subheading"><h3>در جریان</h3><small>${openFollowUps.length.toLocaleString('fa-IR')} مورد باز</small></div>
        ${openFollowUps.map((item) => `<a class="panel-followup-row" href="${item.href}"><span class="status-pill ${item.tone}">${escapeHtml(item.state)}</span><b>${escapeHtml(item.title)}</b><small>${faDate(item.at)}</small></a>`).join('')}
      </div>` : ''}
      <p class="panel-support-line">سوالی درباره سفارشتان دارید؟ <a href="/contact">با پشتیبانی گفت‌وگو کنید</a></p>
    </section>



    <section id="wallet" class="card panel-section wallet-panel-section">
      <div class="panel-section-intro"><div><span class="panel-eyebrow">اعتبار حساب</span><h2>کیف پول</h2></div></div>
      <div class="wallet-balance-card"><small>موجودی قابل استفاده</small><strong>${fmtHtml(data.wallet?.balance)}</strong></div>
      <form id="walletDepositForm" class="wallet-deposit-form form-row">
        <label class="field-label"><span class="form-cap">مبلغ شارژ</span><input class="input" name="amount" type="number"${walletMin ? ` min="${walletMin}"` : ''}${walletMax ? ` max="${walletMax}"` : ''} step="1" inputmode="numeric" placeholder="مبلغ به تومان" required${walletLimitHint ? ' aria-describedby="walletDepositHint"' : ''}>${walletLimitHint ? `<small class="form-under" id="walletDepositHint">${walletLimitHint} تومان</small>` : ''}</label>
        <div class="wallet-deposit-action"><span class="form-cap" aria-hidden="true"></span><button class="btn">شارژ کیف پول</button></div>
      </form>
      <div class="panel-subheading"><h3>تراکنش‌ها</h3><small>${transactions.length.toLocaleString('fa-IR')} مورد</small></div>
      <div class="scroll-box">${transactions.length ? `<table class="table wallet-table"><thead><tr><th>شرح</th><th>مبلغ</th><th>تاریخ</th></tr></thead><tbody>${transactions.map((tx) => `<tr><td>${escapeHtml(tx.adminNote || tx.description || walletTransactionLabel(tx.type))}</td><td>${fmtHtml(tx.amount)}</td><td>${faDate(tx.createdAt)}</td></tr>`).join('')}</tbody></table>` : '<div class="empty-state"><p class="muted">تراکنشی برای کیف پول ثبت نشده است.</p></div>'}</div>
    </section>

    <section id="orders" class="card panel-section">
      <div class="panel-section-intro"><div><span class="panel-eyebrow">خریدهای شما</span><h2>سفارش‌ها <small class="orders-count-badge">(${orders.length.toLocaleString('fa-IR')})</small></h2></div><a class="btn ghost" href="/products">خرید جدید</a></div>
      <div class="scroll-box order-scroll">${orders.length ? orders.map((order) => `<article class="order-card pretty-order"><div class="order-card-copy"><small>${faDate(order.createdAt || order.updatedAt || Date.now())}</small><h3>${escapeHtml(order.orderNumber)}</h3><p><span class="order-status-chip ${orderStatusTone(order.status, order.paymentStatus)}">${escapeHtml(orderStatusLabel(order.status, order.statusLabel))}</span>${order.paymentStatus === 'pending' ? '<span class="order-status-chip is-awaiting-payment">در انتظار پرداخت</span>' : ''}</p><p><b>مبلغ:</b> ${fmtHtml(order.finalAmount)}${Number(order.boxTotal) > 0 ? ` · <b>هزینه باکس:</b> ${fmtHtml(order.boxTotal)}` : ''} · <b>کد پیگیری:</b> ${escapeHtml(order.trackingCode || '—')}</p>${Array.isArray(order.items) && order.items.length ? `<div class="user-order-items">${order.items.map((item) => `<div class="user-order-item-row"><span class="user-order-item-name">${escapeHtml(item.title || 'محصول')}${item.variantTitle ? ` (${escapeHtml(item.variantTitle)})` : ''} × ${Number(item.quantity || 1).toLocaleString('fa-IR')}</span>${item.boxName ? `<span class="order-item-box-chip">${item.boxImageUrl ? `<img src="${escapeHtml(item.boxImageUrl)}" alt="${escapeHtml(item.boxName)}" data-image-fallback="/img-placeholder.svg">` : ''}<span>باکس: ${escapeHtml(item.boxName)}${Number(item.boxTotalPrice) > 0 ? ` · ${fmtHtml(item.boxTotalPrice)}` : ''}</span></span>` : ''}</div>`).join('')}</div>` : ''}</div><div class="row"><a class="btn" href="/tracking?id=${order._id}" target="_blank" rel="noopener">وضعیت سفارش</a>${order.status === 'shipped' ? `<button class="btn secondary" type="button" data-confirm-delivery="${order._id}">دریافت مرسوله</button>` : ''}${order.paymentStatus === 'pending' ? `<button class="btn secondary" type="button" data-order-resume-payment="${order._id}">پرداخت مجدد</button>` : ''}${order.status === 'canceled' && order.paymentStatus !== 'success' ? `<button class="btn secondary" type="button" data-reorder="${order._id}">خرید دوباره</button>` : ''}${order.paymentStatus === 'success' ? `<a class="btn ghost" href="/invoice?id=${order._id}">فاکتور رسمی</a><button class="btn ghost" type="button" data-reorder="${order._id}">خرید دوباره</button>${order.status === 'delivered' ? `<button class="btn secondary" type="button" data-order-review="${order._id}">ثبت نظر</button>` : ''}` : ''}</div></article>`).join('') : '<div class="empty-state panel-empty-state"><p class="muted">هنوز سفارشی ثبت نکرده‌اید.</p><a class="btn" href="/products">مشاهده محصولات</a></div>'}</div>
    </section>

    <section id="wishlist" class="card panel-section">
      <div class="panel-section-intro"><div><span class="panel-eyebrow">برای بعد</span><h2>علاقه‌مندی‌ها</h2></div><a class="btn ghost" href="/products">دیدن محصولات</a></div>
      <div class="scroll-box wishlist-list">${(data.wishlist || []).map((product) => `<a class="wishlist-row" href="/product/${encodeURIComponent(product.slug)}"><span>${escapeHtml(product.title)}</span><b>مشاهده</b></a>`).join('') || '<div class="empty-state"><p class="muted">هنوز محصولی به علاقه‌مندی‌ها اضافه نشده است.</p></div>'}</div>
    </section>


    ${data.managerUi?.sectionHtml || ''}

    <section id="notifications" class="card panel-section">
      <div class="panel-section-intro"><div><span class="panel-eyebrow">پیام‌های حساب</span><h2>اعلان‌ها</h2></div><div class="notification-actions"><button class="btn danger ghost" type="button" data-user-notifications-delete ${notifications.length ? '' : 'disabled'}>حذف اعلان‌ها</button><button class="btn ghost" type="button" data-user-notifications-read ${notifications.length ? '' : 'disabled'}>خواندن همه</button></div></div>
      <div class="scroll-box notification-stack">${notifications.map((notification) => `<div class="notification-row"><button type="button" class="notification-card notification-card-action ${notification.readAt ? '' : 'is-unread'}" data-user-notification-id="${escapeHtml(notification._id)}" data-user-notification-url="${escapeHtml(notification.actionUrl || '')}"><b>${escapeHtml(notification.title)}</b><p>${escapeHtml(notification.message)}</p><small>${faDate(notification.createdAt)}</small></button><div class="notification-row-controls">${notification.actionUrl ? '<span class="notification-open-label" aria-hidden="true">مشاهده</span>' : ''}<button type="button" class="notification-remove" data-user-notification-remove="${escapeHtml(notification._id)}" aria-label="حذف این اعلان" title="حذف این اعلان">×</button></div><button type="button" class="notification-expand" data-notification-expand hidden>نمایش کامل</button></div>`).join('') || '<div class="empty-state"><p class="muted">اعلانی وجود ندارد.</p></div>'}</div>
    </section>

  `;
  if (data.manager) bindManagerWorkspace();
}

function bindUserPanelActions(data) {
  bindAccountSettingsForm($('#accountSettingsForm'));
  $$('[data-user-notification-id]').forEach((button) => button.addEventListener('click', async () => {
    await api(`/notifications/${encodeURIComponent(button.dataset.userNotificationId)}/read`, { method: 'PATCH' }).catch(() => null);
    button.classList.remove('is-unread');
    const target = clientNavigationTarget(button.dataset.userNotificationUrl);
    if (target) window.location.assign(target);
  }));
  $$('[data-order-resume-payment]').forEach((button) => button.addEventListener('click', async () => {
    if (button.disabled) return;
    setButtonBusy(button, true, 'در حال انتقال…');
    try {
      // The server decides whether this order still needs paying, what it owes
      // and which gateway record settles it. If it turns out to have been paid
      // all along, the panel is redrawn instead of a redirect.
      const result = await api(`/orders/${button.dataset.orderResumePayment}/resume-payment`, { method: 'POST' });
      toast(result.message);
      if (result.redirectUrl) {
        location.href = result.redirectUrl;
        return;
      }
      // The hold ran out before this was paid, so there is no gateway page left
      // to send anyone to. The server has just said so and released the units.
      // Redrawing the list is what makes the offer: the order now reads «لغو
      // شده» and carries a «خرید دوباره» button, which is a standing offer the
      // customer can take whenever they like -- unlike a modal, it is still
      // there after a reload, and it does not touch their cart until they ask.
      if (result.status === 'expired') {
        const panelData = await api('/panel');
        renderUserPanel(panelData);
        bindUserPanelActions(panelData);
        activatePanelSection('#orders');
        return;
      }
      if (result.status === 'success') {
        const panelData = await api('/panel');
        renderUserPanel(panelData);
        bindUserPanelActions(panelData);
        activatePanelSection('#orders');
        return;
      }
    } catch (error) {
      toast(error.message);
    } finally {
      if (document.body.contains(button)) setButtonBusy(button, false);
    }
  }));
  // Confirming receipt is a one-way change the customer makes themselves, so it
  // is asked about first. The server decides whether it is allowed; this only
  // makes the question explicit and keeps the button from being pressed twice.
  $$('[data-confirm-delivery]').forEach((button) => button.addEventListener('click', async () => {
    if (button.disabled) return;
    const accepted = await prettyConfirm(
      'دریافت مرسوله',
      'مطمئن هستید مرسوله را دریافت کرده‌اید؟ پس از تأیید، وضعیت سفارش به «تحویل داده شده» تغییر می‌کند.',
      'بله، دریافت کردم'
    );
    if (!accepted) return;
    setButtonBusy(button, true, 'در حال ثبت…');
    try {
      const orderId = button.dataset.confirmDelivery;
      const result = await api(`/orders/${orderId}/confirm-delivery`, { method: 'POST' });
      toast(result.message);
      // Redrawn rather than patched. Reaching «تحویل داده شده» does not just
      // change the chip: it retires the confirm button and brings out the
      // actions only a delivered order has, «ثبت امتیاز» among them. Editing
      // the chip in place left the card claiming to be delivered while still
      // offering none of them until the next reload -- which is exactly the way
      // back that someone who skips the rating step needs.
      const panelData = await api('/panel', { forceRefresh: true }).catch(() => null);
      if (panelData) {
        renderUserPanel(panelData);
        bindUserPanelActions(panelData);
        activatePanelSection('#orders');
      }
      // Now that the parcel really has arrived, the customer is entitled to
      // rate what was in it -- offered here, at the one moment they are
      // certainly thinking about it, and skippable.
      const delivered = (panelData?.orders || data.orders || []).find((entry) => String(entry._id) === String(orderId)) || result.order;
      if (delivered) openOrderReviewFlow(delivered, { afterDelivery: true });
    } catch (error) {
      toast(error.message);
      setButtonBusy(button, false);
    }
  }));

  $$('[data-reorder]').forEach((button) => button.addEventListener('click', async () => {
    if (button.disabled) return;
    setButtonBusy(button, true, 'در حال بررسی موجودی…');
    try {
      const result = await api(`/orders/${button.dataset.reorder}/reorder`, { method: 'POST' });
      toast(result.message);
      location.href = result.cartUrl || '/cart';
    } catch (error) {
      toast(error.message);
      setButtonBusy(button, false);
    }
  }));
  $$('[data-order-review]').forEach((button) => button.addEventListener('click', () => {
    const order = (data.orders || []).find((item) => String(item._id) === String(button.dataset.orderReview));
    if (order) openOrderReviewFlow(order);
  }));
  const mfaRecommendation = $('[data-mfa-recommendation]');
  const mfaDismissedAt = Number(localStorage.getItem('chavillMfaRecommendationDismissedAt') || 0);
  if (mfaRecommendation && Date.now() - mfaDismissedAt < 30 * 24 * 60 * 60 * 1000) mfaRecommendation.remove();
  $('[data-dismiss-mfa-recommendation]')?.addEventListener('click', () => {
    localStorage.setItem('chavillMfaRecommendationDismissedAt', String(Date.now()));
    $('[data-mfa-recommendation]')?.remove();
  });
  $('[data-user-notifications-read]')?.addEventListener('click', async () => {
    const result = await api('/notifications/read-all', { method: 'PATCH' }).catch((error) => ({ error: error.message }));
    toast(result.error || result.message);
    if (!result.error) {
      $$('.notification-card.is-unread').forEach((card) => card.classList.remove('is-unread'));
      refreshNotificationIndicator(currentAuth.user);
    }
  });
  bindNotificationExpanders();
  $$('[data-user-notification-remove]').forEach((button) => {
    button.addEventListener('click', async (event) => {
      event.preventDefault();
      event.stopPropagation();
      const id = button.dataset.userNotificationRemove;
      setButtonBusy(button, true, '…');
      const result = await api(`/notifications/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch((error) => ({ error: error.message }));
      setButtonBusy(button, false);
      toast(result.error || result.message);
      if (result.error) return;
      button.closest('.notification-row')?.remove();
      await refreshNotificationIndicator(currentAuth.user);
      if (!$$('.notification-row').length) {
        const stack = $('.notification-stack');
        if (stack) stack.innerHTML = '<div class="empty-state"><p class="muted">اعلانی وجود ندارد.</p></div>';
        $$('[data-user-notifications-delete], [data-user-notifications-read]').forEach((action) => { action.disabled = true; });
      }
    });
  });
  $('[data-user-notifications-delete]')?.addEventListener('click', async (event) => {
    if (!await prettyConfirm('حذف اعلان‌ها', 'همه اعلان‌های این حساب حذف شوند؟', 'حذف اعلان‌ها')) return;
    setButtonBusy(event.currentTarget, true, 'در حال حذف…');
    const result = await api('/notifications', { method: 'DELETE' }).catch((error) => ({ error: error.message }));
    toast(result.error || result.message);
    if (!result.error) {
      await refreshNotificationIndicator(currentAuth.user);
      const panelData = await api('/panel').catch(() => null);
      if (panelData) {
        renderUserPanel(panelData);
        bindUserPanelActions(panelData);
        activatePanelSection('#notifications');
      }
    }
  });
  $('#walletDepositForm')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      const idempotencyKey = sessionStorage.getItem('walletDepositIdempotencyKey') || crypto.randomUUID?.() || String(Date.now());
      sessionStorage.setItem('walletDepositIdempotencyKey', idempotencyKey);
      const result = await api('/wallet/deposit', { method: 'POST', headers: { 'Idempotency-Key': idempotencyKey }, body: Object.fromEntries(new FormData(event.target)) });
      sessionStorage.removeItem('walletDepositIdempotencyKey');
      toast(result.message);
      if (result.redirectUrl) location.href = result.redirectUrl;
    } catch (error) {
      if (error.status) sessionStorage.removeItem('walletDepositIdempotencyKey');
      toast(error.message);
    }
  });
}

/**
 * The line under a verifiable phone field.
 *
 * Says which number is actually in effect, and -- when something else has been
 * typed but not confirmed yet -- that the new one is waiting on a code, with
 * the way to finish it. Without this the field simply appeared to have saved a
 * number that the shop was not going to use.
 */
function contactVerificationHint(field, label, record = {}) {
  const pending = String(record.pending || '').trim();
  const value = String(record.value || '').trim();
  if (pending && pending !== value) {
    return `<small class="contact-verify-state is-pending" data-contact-verify-state="${field}">`
      + `<b>در انتظار تأیید:</b> <span dir="ltr">${escapeHtml(pending)}</span>`
      + (value ? ` — تا تأیید، <span dir="ltr">${escapeHtml(value)}</span> فعال است.` : ' — تا تأیید، این شماره فعال نیست.')
      + ` <button class="link-button" type="button" data-verify-contact="${field}" data-verify-label="${escapeHtml(label)}">تأیید شماره</button></small>`;
  }
  if (value) return `<small class="contact-verify-state is-verified" data-contact-verify-state="${field}">شماره تأییدشده است.</small>`;
  return `<small class="contact-verify-state" data-contact-verify-state="${field}">پس از ذخیره، این شماره با کد پیامکی تأیید می‌شود.</small>`;
}

function accountSettingsMarkup(profile = {}, deliveryBlocks = []) {
  const preferences = profile.preferences || {};
  const newsletter = preferences.newsletter || {};
  const checkout = preferences.checkout || {};
  const verification = preferences.contactVerification || {};
  const selected = (value, expected) => value === expected ? 'selected' : '';
  const blockedContacts = Array.isArray(deliveryBlocks) && deliveryBlocks.length
    ? `<div class="account-delivery-warning" role="status"><b>ارسال به بعضی راه‌های تماس غیرفعال است</b><p>${deliveryBlocks.map((entry) => escapeHtml(entry.contact || '')).filter(Boolean).join('، ')}</p></div>`
    : '';
  const icon = (path) => `<span class="settings-card-icon" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false">${path}</svg></span>`;
  return `<section id="settings" class="card panel-section settings-panel settings-overhaul">
    <div class="panel-section-intro settings-compact-head">
      <div><span class="panel-eyebrow">تنظیمات حساب</span><h2>اطلاعات و ترجیحات کاربری</h2><p class="muted">پروفایل، اعلان‌ها، نشانی ارسال و امنیت رمز عبور در یک نمای فشرده و منظم.</p></div>
    </div>
    <form id="accountSettingsForm" class="settings-form settings-compact-form">
      <div class="settings-bento-grid">
        <section class="settings-block settings-compact-card">
          <div class="settings-block-head">${icon('<path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8a7 7 0 0 1 14 0"/>')}<div><h3>اطلاعات حساب</h3><p class="muted">هویت و راه‌های ارتباطی اصلی</p></div></div>
          <div class="settings-grid settings-grid--compact">
            <label>نام و نام خانوادگی<input class="input" name="fullName" maxlength="120" autocomplete="name" value="${escapeHtml(profile.fullName || '')}" required></label>
            <label>نام کاربری<input class="input" value="${escapeHtml(profile.username || '')}" disabled aria-describedby="accountUsernameHint"><small id="accountUsernameHint">تغییر نام کاربری از طریق پشتیبانی</small></label>
            <label>ایمیل<input class="input" name="email" type="email" dir="ltr" autocomplete="email" value="${escapeHtml(profile.email || '')}"></label>
            <label>شماره موبایل<div class="account-mobile-control"><input class="input" name="mobile" inputmode="tel" dir="ltr" autocomplete="tel" value="${escapeHtml(profile.mobile || '')}" readonly><button class="btn ghost" type="button" data-change-account-mobile>تغییر شماره</button></div></label>
          </div>
        </section>

        <section class="settings-block settings-compact-card">
          <div class="settings-block-head">${icon('<path d="M12 3v3m0 12v3M4.93 4.93l2.12 2.12m9.9 9.9 2.12 2.12M3 12h3m12 0h3M4.93 19.07l2.12-2.12m9.9-9.9 2.12-2.12"/><circle cx="12" cy="12" r="3.5"/>')}<div><h3>نمایش، پرداخت و اعلان‌ها</h3><p class="muted">ظاهر پنل، شیوه پرداخت و کانال‌های اطلاع‌رسانی</p></div></div>
          <div class="settings-grid settings-grid--compact">
            <label>تم حساب<select class="input" name="appearanceTheme"><option value="forest" ${selected(preferences.appearanceTheme || 'forest', 'forest')}>سبز چویل</option><option value="ocean" ${selected(preferences.appearanceTheme, 'ocean')}>آبی</option><option value="plum" ${selected(preferences.appearanceTheme, 'plum')}>ارغوانی</option></select></label>
            <label>روش پرداخت پیش‌فرض<select class="input" name="defaultPaymentMethod"><option value="zarinpal" ${selected(preferences.defaultPaymentMethod || 'zarinpal', 'zarinpal')}>پرداخت مستقیم</option><option value="wallet" ${selected(preferences.defaultPaymentMethod, 'wallet')}>کیف پول</option><option value="mixed" ${selected(preferences.defaultPaymentMethod, 'mixed')}>پرداخت ترکیبی</option></select></label>
            <label>ایمیل اطلاعیه<input class="input" name="newsletterEmail" type="email" dir="ltr" value="${escapeHtml(newsletter.email || profile.email || '')}"></label>
            <label>موبایل اطلاعیه<input class="input" name="newsletterMobile" inputmode="tel" dir="ltr" value="${escapeHtml(newsletter.mobile || profile.mobile || '')}">${contactVerificationHint('newsletterMobile', 'موبایل اطلاعیه', verification.newsletterMobile)}</label>
          </div>
          <div class="settings-toggle-strip">
            <label class="check-row"><input type="checkbox" name="newsletterEnabled" ${newsletter.enabled !== false ? 'checked' : ''}><span>دریافت اطلاعیه‌ها و خبرنامه فعال باشد</span></label>
          </div>
          ${blockedContacts}
          <div class="push-device-row" data-push-device>
            <div><b>اعلان مرورگر روی این دستگاه</b><p class="muted" data-push-status>در حال بررسی…</p></div>
            <button class="btn ghost" type="button" data-push-toggle hidden></button>
          </div>
        </section>

        <section class="settings-block settings-compact-card settings-compact-card--wide">
          <div class="settings-block-head">${icon('<path d="M12 21s-6.5-5.3-6.5-10.5a6.5 6.5 0 1 1 13 0C18.5 15.7 12 21 12 21Z"/><circle cx="12" cy="10.5" r="2.2"/>')}<div><h3>نشانی پیش‌فرض خرید</h3><p class="muted">در مرحله تسویه‌حساب به‌صورت خودکار پر می‌شود</p></div></div>
          <div class="settings-grid settings-grid--3" data-iran-location-group>
            <label>نام گیرنده<input class="input" name="checkoutReceiverName" value="${escapeHtml(checkout.receiverName || profile.fullName || '')}" autocomplete="name"></label>
            <label>موبایل گیرنده<input class="input" name="checkoutMobile" inputmode="tel" dir="ltr" value="${escapeHtml(checkout.mobile || profile.mobile || '')}" autocomplete="tel">${contactVerificationHint('checkoutMobile', 'موبایل گیرنده', verification.checkoutMobile)}</label>
            <div class="settings-location-field"><span class="settings-field-cap">استان</span><div data-iran-province-slot data-field-name="checkoutProvince" data-initial-value="${escapeHtml(checkout.province || '')}"></div></div>
            <div class="settings-location-field"><span class="settings-field-cap">شهر</span><div data-iran-city-slot data-field-name="checkoutCity" data-initial-value="${escapeHtml(checkout.city || '')}"></div></div>
            <label>کد پستی<input class="input" name="checkoutPostalCode" inputmode="numeric" dir="ltr" value="${escapeHtml(checkout.postalCode || '')}" autocomplete="postal-code"></label>
            <label class="settings-field-full">نشانی کامل<textarea class="input" name="checkoutLine" rows="2" maxlength="500" autocomplete="street-address">${escapeHtml(checkout.line || '')}</textarea></label>
          </div>
        </section>
      </div>
      <div class="settings-save-row settings-save-row--compact">
        <span class="muted">تغییرات اطلاعات و نشانی با یک کلیک ذخیره می‌شوند</span>
        <button class="btn" type="submit">ذخیره تنظیمات حساب</button>
      </div>
    </form>
    <div class="settings-footer-split">
      <form id="accountPasswordForm" class="settings-form account-password-form">
        <section class="settings-block settings-compact-card password-settings-block">
          <div class="settings-block-head">${icon('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 1 1 8 0v4"/>')}<div><h3>تغییر رمز عبور</h3><p class="muted">حداقل ۸ کاراکتر؛ نیاز به رمز فعلی دارد</p></div></div>
          <div class="settings-grid settings-grid--3">
            <label>رمز عبور فعلی<input class="input" name="currentPassword" type="password" maxlength="128" autocomplete="current-password" required></label>
            <label>رمز عبور جدید<input class="input" name="newPassword" type="password" minlength="8" maxlength="128" autocomplete="new-password" required></label>
            <label>تکرار رمز جدید<input class="input" name="passwordConfirm" type="password" minlength="8" maxlength="128" autocomplete="new-password" required></label>
          </div>
          <div class="settings-inline-action"><button class="btn secondary" type="submit">به‌روزرسانی رمز عبور</button></div>
        </section>
      </form>
      ${panelInstallButtonMarkup()}
    </div>
  </section>`;
}

function openMobileChangeFlow(form) {
  const modal = authFlowModal(`<span class="panel-eyebrow">تغییر شماره حساب</span><h2>شماره جدید را تأیید کنید</h2><p class="muted">برای محافظت از حساب، ابتدا رمز فعلی را وارد کنید. سپس یک کد به شماره جدید می‌فرستیم.</p><form class="list" data-mobile-change-request><input class="input" name="mobile" inputmode="tel" dir="ltr" autocomplete="tel" placeholder="شماره موبایل جدید" required><input class="input" name="password" type="password" autocomplete="current-password" placeholder="رمز عبور فعلی" required><button class="btn" type="submit">ارسال کد به شماره جدید</button></form>`);
  modal.querySelector('[data-mobile-change-request]')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = event.target.querySelector('button[type="submit"]');
    const values = Object.fromEntries(new FormData(event.target));
    try {
      submit.disabled = true;
      submit.textContent = 'در حال ارسال...';
      const result = await api('/account/mobile-change/request', { method: 'POST', body: values });
      const debugHint = result.debugCode ? `<p class="auth-debug-code">کد محیط آزمایشی: <b dir="ltr">${escapeHtml(result.debugCode)}</b></p>` : '';
      modal.querySelector('.auth-flow-card').innerHTML = `<button class="cv-modal-close pretty-confirm-x" type="button" data-auth-flow-close aria-label="بستن">×</button><span class="panel-eyebrow">تأیید شماره جدید</span><h2>کد پیامک‌شده را وارد کنید</h2><p class="muted">کد ۶ رقمی فرستاده‌شده به <b dir="ltr">${escapeHtml(result.mobile)}</b> ده دقیقه اعتبار دارد.</p>${debugHint}<form class="list" data-mobile-change-confirm><input class="input auth-code-input" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9۰-۹٠-٩]{6}" placeholder="کد ۶ رقمی" required><button class="btn" type="submit">تأیید و تغییر شماره</button></form>`;
      modal.querySelector('[data-auth-flow-close]')?.addEventListener('click', modal.closeFlow);
      modal.querySelector('[data-mobile-change-confirm]')?.addEventListener('submit', async (confirmEvent) => {
        confirmEvent.preventDefault();
        const confirmButton = confirmEvent.target.querySelector('button[type="submit"]');
        try {
          confirmButton.disabled = true;
          const confirmed = await api('/account/mobile-change/confirm', {
            method: 'POST',
            body: { code: confirmEvent.target.elements.code.value }
          });
          form.elements.mobile.value = confirmed.mobile;
          currentAuth.user = { ...currentAuth.user, mobile: confirmed.mobile };
          toast(confirmed.message);
          modal.closeFlow();
        } catch (error) {
          confirmButton.disabled = false;
          toast(error.message);
        }
      });
      modal.querySelector('[name="code"]')?.focus();
    } catch (error) {
      submit.disabled = false;
      submit.textContent = 'ارسال کد به شماره جدید';
      toast(error.message);
    }
  });
  modal.querySelector('[name="mobile"]')?.focus();
}

/**
 * Confirm one of the two phone numbers held in settings.
 *
 * Deliberately the same two screens, in the same words, as the account-mobile
 * change above: a code goes to the number, the number is entered, the setting
 * turns on. The only difference is that there is no password step -- this is
 * not a change to how the account is signed into, it is a claim on a number the
 * shop will text.
 */
function openContactVerificationFlow(field, label) {
  const modal = authFlowModal(`<span class="panel-eyebrow">تأیید ${escapeHtml(label)}</span><h2>شماره را تأیید کنید</h2><p class="muted">یک کد ۶ رقمی به این شماره می‌فرستیم. تا وارد نشدن کد، شماره قبلی فعال می‌ماند.</p><form class="list" data-contact-verify-request><button class="btn" type="submit">ارسال کد تأیید</button></form>`);
  modal.querySelector('[data-contact-verify-request]')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = event.target.querySelector('button[type="submit"]');
    try {
      submit.disabled = true;
      submit.textContent = 'در حال ارسال...';
      const result = await api('/account/contact-verification/request', { method: 'POST', body: { field } });
      const debugHint = result.debugCode ? `<p class="auth-debug-code">کد محیط آزمایشی: <b dir="ltr">${escapeHtml(result.debugCode)}</b></p>` : '';
      modal.querySelector('.auth-flow-card').innerHTML = `<button class="cv-modal-close pretty-confirm-x" type="button" data-auth-flow-close aria-label="بستن">×</button><span class="panel-eyebrow">تأیید ${escapeHtml(label)}</span><h2>کد پیامک‌شده را وارد کنید</h2><p class="muted">کد ۶ رقمی فرستاده‌شده به <b dir="ltr">${escapeHtml(result.mobile)}</b> ده دقیقه اعتبار دارد.</p>${debugHint}<form class="list" data-contact-verify-confirm><input class="input auth-code-input" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9۰-۹٠-٩]{6}" placeholder="کد ۶ رقمی" required><button class="btn" type="submit">تأیید شماره</button></form>`;
      modal.querySelector('[data-auth-flow-close]')?.addEventListener('click', modal.closeFlow);
      modal.querySelector('[data-contact-verify-confirm]')?.addEventListener('submit', async (confirmEvent) => {
        confirmEvent.preventDefault();
        const confirmButton = confirmEvent.target.querySelector('button[type="submit"]');
        try {
          confirmButton.disabled = true;
          const confirmed = await api('/account/contact-verification/confirm', {
            method: 'POST',
            body: { field, code: confirmEvent.target.elements.code.value }
          });
          toast(confirmed.message);
          modal.closeFlow();
          renderAccountSettings();
        } catch (error) {
          confirmButton.disabled = false;
          toast(error.message);
        }
      });
      modal.querySelector('[name="code"]')?.focus();
    } catch (error) {
      submit.disabled = false;
      submit.textContent = 'ارسال کد تأیید';
      toast(error.message);
    }
  });
}

/**
 * Offer "نمایش کامل" only where the text is actually cut off.
 *
 * The message is clamped to three lines so that a long notification cannot
 * stretch its row to three times the height of its neighbours -- which is what
 * made the controls beside it look as though they were resizing with the text.
 * Whether a given message is clipped can only be known after layout, so the
 * expander stays hidden until measured, and a short message never grows a
 * control it does not need.
 */
function bindNotificationExpanders() {
  for (const row of $$('.notification-row')) {
    const text = row.querySelector('.notification-card p');
    const expand = row.querySelector('[data-notification-expand]');
    if (!text || !expand || expand.dataset.bound) continue;
    expand.dataset.bound = 'true';
    if (text.scrollHeight - text.clientHeight < 4) continue;
    expand.hidden = false;
    expand.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const open = row.classList.toggle('is-expanded');
      expand.textContent = open ? 'بستن' : 'نمایش کامل';
    });
  }
}

/**
 * The notification switch for this browser.
 *
 * Push permission is per-device, not per-account, so this row describes the
 * device in front of the person rather than a saved preference -- and when it
 * cannot be turned on it says which of the several possible reasons applies,
 * because "nothing happened" is what made this feature look broken.
 */
async function bindPushDeviceRow(row) {
  if (!row || row.dataset.bound) return;
  row.dataset.bound = 'true';
  const status = row.querySelector('[data-push-status]');
  const button = row.querySelector('[data-push-toggle]');

  const render = (result) => {
    status.textContent = result.message;
    // Only two states are something the person can act on from here.
    const actionable = result.state === 'on' || result.state === 'available';
    button.hidden = !actionable;
    button.textContent = result.state === 'on' ? 'خاموش کردن' : 'فعال کردن';
    row.dataset.pushState = result.state;
  };

  render(await pushDeviceState());

  button.addEventListener('click', async () => {
    const wasOn = row.dataset.pushState === 'on';
    setButtonBusy(button, true);
    let result;
    try { result = wasOn ? await disablePushOnThisDevice() : await enablePushOnThisDevice(); }
    // setButtonBusy restores the label the button had before the click, so the
    // new one has to be painted after it, not inside the try.
    finally { setButtonBusy(button, false); }
    render(result);
  });
}

function bindAccountSettingsForm(form) {
  if (!form || form.dataset.bound) return;
  form.dataset.bound = 'true';
  window.ChavilIranLocations?.mountAll(form);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = form.querySelector('button[type="submit"]');
    const values = Object.fromEntries(new FormData(form));
    if ((values.checkoutProvince || values.checkoutCity) && window.ChavilIranLocations) {
      const loc = window.ChavilIranLocations.validateProvinceCity(values.checkoutProvince || '', values.checkoutCity || '', { required: true });
      if (!loc.valid) {
        toast(loc.error);
        const badName = loc.field === 'province' ? 'checkoutProvince' : 'checkoutCity';
        const badInput = form.querySelector(`[name="${badName}"]`);
        focusCheckoutField(badInput);
        return;
      }
      values.checkoutProvince = loc.province;
      values.checkoutCity = loc.city;
    }
    const payload = {
      fullName: values.fullName,
      email: values.email,
      mobile: values.mobile,
      appearanceTheme: values.appearanceTheme,
      defaultPaymentMethod: values.defaultPaymentMethod,
      newsletterEnabled: form.elements.newsletterEnabled?.checked,
      newsletterEmail: values.newsletterEmail,
      newsletterMobile: values.newsletterMobile,
      checkout: {
        receiverName: values.checkoutReceiverName,
        mobile: values.checkoutMobile,
        province: values.checkoutProvince,
        city: values.checkoutCity,
        postalCode: values.checkoutPostalCode,
        line: values.checkoutLine
      }
    };
    setButtonBusy(submit, true, 'در حال ذخیره…');
    try {
      const result = await api('/account/settings', { method: 'PATCH', body: payload });
      currentAuth.user = { ...currentAuth.user, fullName: result.user?.fullName, email: result.user?.email, mobile: result.user?.mobile, appearanceTheme: result.user?.preferences?.appearanceTheme };
      applyAppearanceTheme(result.user?.preferences?.appearanceTheme || payload.appearanceTheme);
      toast(result.message);
      // A number that changed has been parked, not applied. Redraw so the field
      // shows «در انتظار تأیید», then take them straight into the code step --
      // the same two screens the account mobile already uses.
      const awaiting = Array.isArray(result.awaitingVerification) ? result.awaitingVerification : [];
      if (awaiting.length) {
        const panel = document.querySelector('#settings')?.parentElement;
        if (panel) await renderAccountSettingsPanel(panel);
        openContactVerificationFlow(awaiting[0].field, awaiting[0].label);
      }
    } catch (error) { toast(error.message); }
    finally { setButtonBusy(submit, false); }
  });
  form.querySelector('[data-change-account-mobile]')?.addEventListener('click', () => openMobileChangeFlow(form));
  // "تأیید شماره" beside a number that is waiting on a code.
  form.addEventListener('click', (event) => {
    const trigger = event.target.closest('[data-verify-contact]');
    if (!trigger) return;
    event.preventDefault();
    openContactVerificationFlow(trigger.dataset.verifyContact, trigger.dataset.verifyLabel || 'شماره');
  });
  // The same install path as the floating button, somewhere people look for it.
  bindPanelInstallButton(document.querySelector('#settings') || document);
  bindPushDeviceRow(form.querySelector('[data-push-device]'));
  const passwordForm = form.parentElement?.querySelector('#accountPasswordForm');
  if (passwordForm && !passwordForm.dataset.bound) {
    passwordForm.dataset.bound = 'true';
    passwordForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const submit = passwordForm.querySelector('button[type="submit"]');
      const payload = Object.fromEntries(new FormData(passwordForm));
      if (payload.newPassword !== payload.passwordConfirm) {
        toast('تکرار رمز عبور با رمز جدید یکسان نیست');
        passwordForm.elements.passwordConfirm?.focus();
        return;
      }
      setButtonBusy(submit, true, 'در حال تغییر…');
      try {
        const result = await api('/account/password', { method: 'PATCH', body: payload });
        passwordForm.reset();
        toast(result.message);
      } catch (error) { toast(error.message); }
      finally { setButtonBusy(submit, false); }
    });
  }
}

/* --------------------------------------------------------------------------
 * Rating a product.
 *
 * Two ways in, one form. The product page shows it to anyone the server says
 * has taken delivery, and the order list offers it the moment «دریافت مرسوله»
 * is confirmed -- and keeps offering it afterwards, so someone who skipped can
 * come back to it.
 * -------------------------------------------------------------------------- */

/** What each rating is actually called, so the number is not the only feedback. */
const REVIEW_RATING_WORDS = ['ستاره‌ها را لمس کنید', 'اصلاً راضی نبودم', 'راضی نبودم', 'متوسط بود', 'راضی بودم', 'عالی بود'];

/** Light the stars up to `value` on a picker row, and name the choice under it. */
function paintReviewStars(row, value) {
  if (!row) return;
  const rating = Math.max(0, Math.min(5, Number(value) || 0));
  row.dataset.rating = String(rating);
  // The sheet carries a word under the stars; the product page's inline form
  // does not, so this is looked up rather than assumed.
  const word = row.closest('.review-stars-input')?.querySelector('[data-review-word]');
  if (word) word.textContent = REVIEW_RATING_WORDS[rating] || REVIEW_RATING_WORDS[0];
}

/**
 * Make one star row interactive.
 *
 * The radios do the actual work -- they are what the form submits and what a
 * keyboard and a screen reader operate. This only keeps the drawn stars in step
 * with them, including on hover, where there is nothing to submit yet.
 */
function bindReviewStars(scope = document) {
  scope.querySelectorAll('[data-review-stars]').forEach((row) => {
    if (row.dataset.starsBound === 'true') return;
    row.dataset.starsBound = 'true';
    const chosen = () => Number(row.querySelector('input:checked')?.value || 0);
    row.addEventListener('change', () => paintReviewStars(row, chosen()));
    row.addEventListener('pointerover', (event) => {
      const option = event.target.closest('.review-star-option');
      if (option) paintReviewStars(row, Number(option.querySelector('input')?.value || 0));
    });
    // Leaving without choosing puts the row back to whatever is actually
    // selected, so a hover never leaves a rating the visitor did not pick.
    row.addEventListener('pointerleave', () => paintReviewStars(row, chosen()));
    row.addEventListener('focusin', () => paintReviewStars(row, chosen()));
  });
}

/** Submit a rating. Shared by the product page form and the order flow. */
async function submitProductReview(productId, { rating, comment }) {
  return api(`/products/${encodeURIComponent(productId)}/reviews`, {
    method: 'POST',
    body: { rating: Number(rating), comment: String(comment || '') }
  });
}

function bindProductReviewForm(reload) {
  bindReviewStars(document);
  const form = document.querySelector('[data-review-form]');
  if (!form || form.dataset.bound === 'true') return;
  form.dataset.bound = 'true';
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = form.querySelector('button[type="submit"]');
    const values = Object.fromEntries(new FormData(form));
    if (!values.rating) {
      toast('برای ثبت نظر، امتیاز خود را انتخاب کنید');
      return;
    }
    setButtonBusy(submit, true, 'در حال ثبت…');
    try {
      const result = await submitProductReview(form.dataset.productId, values);
      toast(result.message);
      // The catalogue cache holds the old average and the old review list.
      invalidateApiCache(['catalog']);
      if (typeof reload === 'function') await reload();
    } catch (error) {
      toast(error.message);
      setButtonBusy(submit, false);
    }
  });
}

/**
 * The review sheet: one rating, one optional comment, one button.
 *
 * Two ways in, and they are the same sheet. «دریافت مرسوله» opens it the moment
 * a delivery is confirmed, and «ثبت نظر» on the order opens it again afterwards
 * for anyone who skipped -- nothing is lost by closing it.
 *
 * One product goes straight to the stars. Several show the list first, because
 * guessing which one they meant would be worse than one extra tap.
 */
function openOrderReviewFlow(order, { afterDelivery = false } = {}) {
  const items = (order?.items || []).filter((item) => item.product);
  if (!items.length) {
    toast('کالایی برای ثبت نظر در این سفارش پیدا نشد');
    return;
  }
  // The same perfume twice in one order is still one thing to review.
  const products = [];
  const seen = new Set();
  for (const item of items) {
    const id = String(item.product);
    if (seen.has(id)) continue;
    seen.add(id);
    products.push({ id, title: item.title || 'محصول', thumbnail: item.thumbnail || '/img-placeholder.svg' });
  }

  const modal = authFlowModal('<div class="review-sheet" data-review-flow></div>');
  const body = modal.querySelector('[data-review-flow]');
  const eyebrow = afterDelivery ? 'سفارش شما تحویل شد' : 'ثبت نظر';
  // What has already been written in this sitting. An order of three is three
  // separate reviews, and someone who has done one of them should be able to
  // see that rather than wonder whether it went through.
  const done = new Set();

  const chooser = () => {
    const left = products.filter((product) => !done.has(product.id));
    body.innerHTML = `<span class="panel-eyebrow">${eyebrow}</span>
      <h2>${done.size ? 'کالای بعدی را هم می‌نویسید؟' : 'درباره کدام کالا می‌نویسید؟'}</h2>
      <p class="muted">${done.size
        ? `${done.size.toLocaleString('fa-IR')} نظر ثبت شد و روی صفحه محصول نمایش داده می‌شود. ${left.length.toLocaleString('fa-IR')} کالای دیگر از این سفارش مانده است.`
        : afterDelivery ? 'از خرید شما ممنونیم. اگر دوست دارید، تجربه‌تان را با بقیه در میان بگذارید.' : 'یکی از کالاهای این سفارش را انتخاب کنید.'}</p>
      <div class="review-pick-list">${products.map((product) => `<button class="review-pick${done.has(product.id) ? ' is-done' : ''}" type="button" data-review-pick="${escapeHtml(product.id)}">
        <img src="${escapeHtml(product.thumbnail)}" alt="" loading="lazy" decoding="async" data-image-fallback="/img-placeholder.svg">
        <span>${escapeHtml(product.title)}</span>
        ${done.has(product.id) ? '<b class="review-pick-done">ثبت شد</b>' : ''}
      </button>`).join('')}</div>
      <button class="btn ghost review-skip" type="button" data-review-skip>${done.size ? 'بستن' : 'بعداً'}</button>`;
    body.querySelectorAll('[data-review-pick]').forEach((button) => {
      button.addEventListener('click', () => rater(products.find((product) => product.id === button.dataset.reviewPick)));
    });
  };

  const rater = (product) => {
    body.innerHTML = `<span class="panel-eyebrow">${eyebrow}</span>
      <h2>${escapeHtml(product.title)}</h2>
      <p class="muted">این محصول را چند ستاره می‌دهید؟</p>
      <form class="review-form review-sheet-form" data-order-review-form data-product-id="${escapeHtml(product.id)}">
        <fieldset class="review-stars-input review-stars-input--large">
          <legend class="sr-only">امتیاز شما</legend>
          <div class="review-star-row review-star-row--large" data-review-stars data-rating="0">
            ${[1, 2, 3, 4, 5].map((value) => `<label class="review-star-option">
              <input type="radio" name="rating" value="${value}" required>
              <span class="rating-star" aria-hidden="true"></span>
              <span class="sr-only">${value.toLocaleString('fa-IR')} ستاره</span>
            </label>`).join('')}
          </div>
          <!-- The word under the stars is the confirmation that the tap landed:
               on a phone the thumb covers the stars at the moment of choosing,
               so the visible feedback has to be somewhere the thumb is not. -->
          <p class="review-rating-word" data-review-word aria-live="polite">ستاره‌ها را لمس کنید</p>
        </fieldset>
        <label class="review-comment-field">توضیح شما <small>اختیاری</small>
          <textarea class="input" name="comment" rows="4" maxlength="1200" placeholder="اگر دوست داشتید، بنویسید رایحه چطور بود و چقدر ماند"></textarea>
        </label>
        <button class="btn review-sheet-submit" type="submit">ثبت نظر</button>
      </form>
      <div class="review-flow-actions">
        ${products.length > 1 ? '<button class="btn ghost" type="button" data-review-back>کالای دیگر</button>' : ''}
        <button class="btn ghost review-skip" type="button" data-review-skip>بعداً</button>
      </div>`;
    bindReviewStars(body);
    body.querySelector('[data-review-back]')?.addEventListener('click', chooser);
    body.querySelector('[data-order-review-form]')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const submit = form.querySelector('button[type="submit"]');
      const values = Object.fromEntries(new FormData(form));
      if (!values.rating) {
        toast('برای ثبت نظر، امتیاز خود را انتخاب کنید');
        return;
      }
      setButtonBusy(submit, true, 'در حال ثبت…');
      try {
        const result = await submitProductReview(product.id, values);
        toast(result.message);
        invalidateApiCache(['catalog']);
        done.add(product.id);
        // Still something unreviewed in this order? Offer it, with what is
        // already written marked as done. Otherwise say so plainly and stop.
        if (products.some((item) => !done.has(item.id))) chooser();
        else reviewThanks(product);
      } catch (error) {
        toast(error.message);
        setButtonBusy(submit, false);
      }
    });
  };

  /**
   * The confirmation. It says the thing people actually want to know after
   * pressing submit: that it is already published, not sitting in a queue
   * waiting for someone to approve it.
   *
   * No link to the product from here -- an order line carries the product's id
   * and title but not its slug, and the product page is addressed by slug, so
   * the only link this screen could build is one that 404s.
   */
  const reviewThanks = (product) => {
    body.innerHTML = `<div class="review-thanks">
      <span class="review-thanks-mark" aria-hidden="true">
        <svg viewBox="0 0 24 24" focusable="false"><path d="m5 12.5 4.5 4.5L19 7.5"></path></svg>
      </span>
      <h2>${done.size > 1 ? 'نظرهای شما ثبت شد' : 'نظر شما ثبت شد'}</h2>
      <p class="muted">${done.size > 1
        ? `${done.size.toLocaleString('fa-IR')} نظر شما روی صفحه همان محصول‌ها نمایش داده می‌شود.`
        : `نظر شما درباره «${escapeHtml(product.title)}» روی صفحه این محصول نمایش داده می‌شود.`}</p>
      <div class="review-flow-actions">
        <button class="btn" type="button" data-review-skip>بستن</button>
      </div>
    </div>`;
  };

  body.addEventListener('click', (event) => {
    if (event.target.closest('[data-review-skip]')) modal.closeFlow();
  });

  if (products.length === 1) rater(products[0]);
  else chooser();
}

/* «ثبت تجربه رایحه» and its openOrderFeedback popup are gone. It asked for a
   scent verdict, longevity and sillage in three dropdowns and wrote the SAME
   review row as the star form, so whichever a customer filled in last quietly
   replaced the other. One button, one popup, one row -- see openOrderReviewFlow
   above. */

async function renderAccountSettingsPanel(target) {
  const data = await api('/account/settings').catch((error) => ({ error: error.message }));
  if (data.error) { target.innerHTML = `<section class="card panel-section"><p>${escapeHtml(data.error)}</p></section>`; return; }
  target.innerHTML = accountSettingsMarkup(data.user, data.deliveryBlocks || []);
  bindAccountSettingsForm(target.querySelector('#accountSettingsForm'));
}

function managerResourceConfig(key) {
  const base = adminResources[key];
  if (!base) return null;
  return { ...base, deleteDisabled: true };
}

function bindManagerWorkspace() {
  $$('[data-manager-resource]').forEach((button) => {
    button.addEventListener('click', () => renderManagerResource(button.dataset.managerResource));
  });
  renderManagerResource('products');
}

async function renderManagerResource(key, search = '') {
  const resource = managerResourceConfig(key);
  const workspace = $('#managerWorkspace');
  if (!resource || !workspace) return;
  workspace.innerHTML = '<div class="card">در حال بارگذاری...</div>';
  const params = search.trim() ? '?search=' + encodeURIComponent(search.trim()) : '';
  const rows = await api(resource.endpoint + params).catch((error) => ({ error: error.message }));
  if (rows.error) {
    workspace.innerHTML = `<div class="card">${escapeHtml(rows.error)}</div>`;
    return;
  }
  const hasLiveSpecial = key === 'products' && Array.isArray(rows) && typeof specialDiscountMinutesLeft === 'function'
    && rows.some((item) => specialDiscountMinutesLeft(item) > 0);
  workspace.innerHTML = `
    <div class="card manager-toolbar">
      <div class="section-title">
        <h3>${resource.title}</h3>
        ${resource.createDisabled ? '' : `<button class="btn" type="button" data-manager-create="${key}">افزودن</button>`}
      </div>
      ${key === 'products' && typeof specialDiscountToolbox === 'function' ? specialDiscountToolbox(hasLiveSpecial) : ''}
      <form class="row" data-manager-search="${key}">
        <input class="input" name="search" placeholder="جست‌وجو در ${resource.title}">
        <button class="btn ghost">جست‌وجو</button>
        <button class="btn ghost" type="button" data-manager-refresh="${key}">بازنشانی</button>
      </form>
    </div>
    <div class="card table-wrap">${renderAdminTable(key, resource, rows)}</div>
    <div id="adminEditor"></div>
  `;
  bindManagerResourceActions(key, resource);
}

function bindManagerResourceActions(key, resource) {
  $(`[data-manager-create="${key}"]`)?.addEventListener('click', () => {
    renderAdminEditor(key, resource);
    $('#adminEditForm')?.setAttribute('data-manager-resource', key);
    scrollToNewContent($('#adminEditor'));
  });
  $(`[data-manager-refresh="${key}"]`)?.addEventListener('click', () => renderManagerResource(key));
  $(`[data-manager-search="${key}"]`)?.addEventListener('submit', (event) => {
    event.preventDefault();
    renderManagerResource(key, new FormData(event.target).get('search') || '');
  });
  // The product manager's workspace renders the same table, so it gets the same
  // «تخفیف ویژه» batch -- the row inputs and the toolbar that activates them.
  // The code for it lives in the admin chunk, which is not loaded on every
  // route, hence the guard rather than a bare call.
  if (key === 'products' && typeof bindSpecialDiscountBatch === 'function') bindSpecialDiscountBatch();
  $$(`[data-admin-edit="${key}"]`).forEach((button) => {
    button.addEventListener('click', () => {
      const item = adminData(key).find((entry) => entry._id === button.dataset.id);
      renderAdminEditor(key, resource, item);
      $('#adminEditForm')?.setAttribute('data-manager-resource', key);
      scrollToNewContent($('#adminEditor'));
    });
  });
  if (key === 'orders') {
    $$('[data-order-details]').forEach((button) => {
      button.addEventListener('click', () => openAdminOrderDetails(button.dataset.orderDetails));
    });
  }
}

function activatePanelSection(hash) {
  const requested = String(hash || '').replace('#', '') || 'dashboard';
  const sections = $$('.panel-section');
  const target = requested === 'all' || sections.some((section) => section.id === requested) ? requested : 'dashboard';
  sections.forEach((section) => {
    section.hidden = section.id !== target && target !== 'all';
  });
  document.body.classList.remove('admin-locked');

  // Opening a section is what marks it read; the dot clears on the same tick.
  markPanelSectionSeen(target);

  $$('.side a').forEach((link) => {
    link.classList.toggle('active', link.getAttribute('href') === '#' + target);
  });
  if (target === 'notifications') markNotificationsRead();
}

async function markNotificationsRead() {
  if (!$('.notification-card.is-unread')) return;
  await api('/notifications/read-all', { method: 'PATCH' }).catch(() => null);
  $$('.notification-card.is-unread').forEach((card) => card.classList.remove('is-unread'));
  document.querySelector('.notify-link .unread-dot')?.setAttribute('hidden', '');
  refreshNotificationIndicator(currentAuth.user);
  markPanelSectionSeen('notifications');
}


