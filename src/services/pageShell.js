const { cssChunkLinks, jsPreloadLinks, criticalCssStyle } = require('./assetPipeline');
const { fontPreloadLinks } = require('./fonts');
const { currencySprite } = require('./currencyMark');
const env = require('../config/env');
const { buildSeo, renderSeoHead } = require('./seo');
const frontendRenderer = require('./frontendRenderer');


// The header used to be injected by the client at boot, which meant the page had
// no chrome until the JS chunks ran and then everything below it jumped down by
// the header's height. It is static markup with no per-request data, so the
// server is the right place for it; the client only marks the current link and
// swaps #accountActions once the session is known.
function navShell() {
  return `  <nav class="nav" aria-label="ناوبری اصلی">
    <div class="container nav-inner">
      <a class="brand" href="/" aria-label="چویل، صفحه اصلی">چویل</a>

      <button class="mobile-menu-toggle" type="button" aria-expanded="false" aria-controls="mobileMenu" aria-label="باز کردن منو" title="منو">
        <span></span>
        <span></span>
        <span></span>
      </button>

      <!-- On a phone the header used to carry only the logo, the menu button and
           the search box: the cart and the way in to an account were both behind
           the hamburger, where a first-time visitor never looked. These two are
           always on screen. -->
      <div class="nav-quick-actions">
        <a class="nav-quick-action" href="/cart" aria-label="سبد خرید">
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M7 18a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm10 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM3 3h2.2l2.5 11.2A2 2 0 0 0 9.65 16H18.4a2 2 0 0 0 1.95-1.55L22 8H6.4"></path></svg>
          <span class="nav-cart-count" data-cart-count hidden aria-hidden="true"></span>
        </a>
        <a class="nav-quick-action" href="/user-panel" data-account-entry aria-label="حساب کاربری">
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9Zm0 2c-4.4 0-8 2.4-8 5.3V21h16v-1.7c0-2.9-3.6-5.3-8-5.3Z"></path></svg>
        </a>
      </div>

      <div class="links desktop-links">
        <a href="/">خانه</a>
        <a href="/products">محصولات</a>
        <!-- The panel itself is built by the client once the category tree has
             been fetched; only the trigger ships with the document, so the
             header needs no per-request category query to render. -->
        <div class="nav-cat" data-nav-categories>
          <button class="nav-cat-trigger" type="button" aria-expanded="false" aria-haspopup="true">
            <span>دسته‌بندی</span>
            <svg class="nav-cat-caret" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m6 9 6 6 6-6"></path></svg>
          </button>
        </div>
        <a href="/products?flash=true">تخفیف ویژه</a>
        <a href="/compare">مقایسه</a>
        <a href="/contact" data-support-link>پشتیبانی</a>
      </div>

      <form id="navSearchForm" class="nav-search" role="search">
        <input id="navSearch" placeholder="جست‌وجوی محصول" autocomplete="off" aria-label="جست‌وجوی محصول"
          role="combobox" aria-expanded="false" aria-controls="searchSuggestions" aria-autocomplete="list" aria-haspopup="listbox">
        <span id="navSearchIcon" class="nav-search-icon is-disabled" aria-label="جست‌وجو" title="جست‌وجو" tabindex="0"><svg class="search-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M10.5 4a6.5 6.5 0 0 1 5.18 10.43l3.44 3.44a.88.88 0 0 1-1.24 1.24l-3.44-3.44A6.5 6.5 0 1 1 10.5 4Zm0 1.75a4.75 4.75 0 1 0 0 9.5 4.75 4.75 0 0 0 0-9.5Z"></path></svg></span>
        <!-- A real panel rather than a <datalist>. The native list is drawn by
             the browser: it cannot be styled, sized, given thumbnails or an
             empty state, and it renders differently on every platform. This is
             the same markup everywhere, and the client fills it. -->
        <div id="searchSuggestions" class="search-suggest" role="listbox" aria-label="پیشنهادهای جست‌وجو" hidden></div>
      </form>

      <div id="accountActions" class="account-actions" aria-live="polite">
        <a class="btn ghost nav-cart-link" href="/cart">سبد خرید<span class="nav-cart-count" data-cart-count hidden aria-hidden="true"></span></a>
        <a class="btn secondary" href="/login">ورود</a>
        <a class="btn" href="/register">ثبت‌نام</a>
      </div>
    </div>

  </nav>

  <!-- Outside the <nav> on purpose. The bar carries backdrop-filter, which makes
       it the containing block for any fixed-position descendant: the drawer's
       inset:0 resolved against the 72px-tall header instead of the viewport,
       so the panel had nowhere to draw its list. As a sibling it fills the
       screen the way a drawer should. It keeps its id and classes, so the
       toggle, the renderer and aria-controls all still find it. -->
  <div id="mobileMenu" class="mobile-menu" hidden></div>`;
}

// The strips and the catalog grid ship empty and are filled from the API, so the
// page grew by a few hundred pixels the moment that response landed. These
// placeholders reuse the real card classes, so the space they reserve is
// computed by the same rules that size the real cards at every breakpoint.
function skeletonCategories(count) {
  // An anchor, matching the real category card, so the same padding rules apply;
  // with no href it is neither focusable nor announced.
  return Array.from({ length: count }, () => `<a class="card cv-skeleton-card cv-skeleton-category" aria-hidden="true">
      <h3><span class="cv-skeleton-line cv-skeleton-line--short"></span></h3>
      <p class="muted"><span class="cv-skeleton-row"><span class="cv-skeleton-line"></span></span><span class="cv-skeleton-row"><span class="cv-skeleton-line cv-skeleton-line--meta"></span></span></p>
    </a>`).join('');
}

function skeletonCards(count, context = 'home-product-card') {
  // The same shape as the real card, so nothing shifts when the payload lands:
  // a square photo frame, two lines of title, one price. Nothing more, because
  // the card itself has nothing more.
  return Array.from({ length: count }, () => `<article class="card product store-product-card ${context} cv-skeleton-card" aria-hidden="true">
      <div class="product-media"></div>
      <div class="product-card-body">
        <h3><span class="cv-skeleton-row"><span class="cv-skeleton-line"></span></span><span class="cv-skeleton-row"><span class="cv-skeleton-line cv-skeleton-line--short"></span></span></h3>
        <div class="product-card-price"><span class="price"><span class="cv-skeleton-line cv-skeleton-line--price"></span></span></div>
      </div>
    </article>`).join('');
}

const pageTemplates = {
  '/': {
    title: 'خرید عطر و ادکلن اورجینال | فروشگاه اینترنتی چویل',
    description: 'خرید آنلاین عطر و ادکلن اورجینال مردانه و زنانه با قیمت روز، ضمانت اصالت کالا، ارسال به سراسر ایران و پرداخت امن در فروشگاه اینترنتی چویل.',
    api: '/api/home',
    body: `
      <main id="app-root" class="container section" data-page="home" data-hydrate-api="/api/home">
        ${botanicalSprite()}
        <!--HOME_HERO-->
        <!-- First on the page, and hidden until there is something in it. A
             section headed «پیشنهاد ویژه» that is empty is worse than no
             section: it promises an offer and then shows a placeholder. The
             client reveals it only once the payload has cards, and hides it
             again when the last countdown runs out. -->
        <section class="section home-flash-section" id="flashSaleSection" hidden>
          <!-- The label, the clock and the button sit OUTSIDE the card that
               holds the products -- first in the source, so in an RTL page they
               land on the right of it. They describe the container; putting
               them inside would make them look like part of its contents. -->
          <aside class="home-flash-aside">
            <h2 class="home-flash-label">پیشنهاد ویژه</h2>
            <div class="home-flash-timer" data-flash-timer>
              <span>تا پایان</span>
              <time class="home-flash-clock" dir="ltr" data-flash-clock>--:--:--</time>
            </div>
            <a class="btn home-flash-all" href="/products?flash=true">مشاهده همه</a>
          </aside>
          <div class="card home-flash-rail">
            <div id="flashSale" class="grid home-scroll-strip">${skeletonCards(4, 'home-product-card')}</div>
          </div>
        </section>
        <section class="section home-strip-section">${botanicalHeading('دسته‌بندی‌ها')}<div id="homeCategories" class="grid home-scroll-strip">${skeletonCategories(6)}</div></section>
        <section class="section home-strip-section">${botanicalHeading('محصولات منتخب')}<div id="featured" class="grid home-scroll-strip">${skeletonCards(5, 'home-product-card')}</div></section>
        <section class="section home-strip-section">${botanicalHeading('جدیدترین محصولات')}<div id="newest" class="grid home-scroll-strip">${skeletonCards(5, 'home-product-card')}</div></section>
        <section class="section home-strip-section">${botanicalHeading('پرفروش‌ترین‌ها')}<div id="bestSelling" class="grid home-scroll-strip">${skeletonCards(5, 'home-product-card')}</div></section>
        <section class="section home-strip-section">${botanicalHeading('تخفیف‌دارها')}<div id="discounted" class="grid home-scroll-strip">${skeletonCards(5, 'home-product-card')}</div></section>
        <section id="newsletter" class="card home-newsletter" hidden>
          <div><h2>از تخفیف‌ها و محصولات جدید باخبر شوید</h2><p class="muted">با عضویت در خبرنامه، محصولات جدید و تخفیف‌های چویل را دریافت کنید.</p></div>
          <button class="btn" id="newsletterJoinButton" type="button">عضویت در خبرنامه</button>
        </section>
      </main>`
  },
  '/products': {
    title: 'خرید عطر و ادکلن مردانه و زنانه | لیست قیمت چویل',
    description: 'لیست قیمت و خرید انواع عطر و ادکلن اورجینال مردانه و زنانه. فیلتر بر اساس دسته‌بندی، برند، قیمت و موجودی، مقایسه محصولات و ارسال به سراسر ایران.',
    api: '/api/products',
    body: `
      <main id="app-root" class="container section catalog-page" data-page="products" data-hydrate-api="/api/products">
        <header class="catalog-heading">
          <div><h1>محصولات</h1><p>نام، برند یا کد کالا را جست‌وجو کنید و نتیجه‌ها را با فیلترها مرتب کنید.</p></div>
        </header>
        <div class="catalog-layout">
        <aside class="catalog-sidebar" aria-label="فیلتر محصولات"><section class="catalog-filter-drawer" data-catalog-filter-drawer>
          <button class="catalog-filter-toggle" type="button" data-catalog-filter-toggle aria-expanded="false" aria-controls="catalogFilterBody">
            <span><b>فیلترهای انتخاب‌شده</b><span id="catalogActiveFilters" class="catalog-filter-chips">همه محصولات فروشگاه</span></span>
            <i aria-hidden="true"></i>
          </button>
          <div class="catalog-filter-body" id="catalogFilterBody" inert aria-hidden="true"><form id="filterForm" class="card list product-filters">
            <div class="filter-heading"><b>فیلتر محصولات</b><a href="/products">حذف فیلترها</a></div>
            <label class="catalog-search"><span>جست‌وجو</span><input name="search" class="input" placeholder="نام محصول، برند یا کد کالا"></label>
            <details class="filter-panel" open><summary>محدوده قیمت</summary><div class="price-range" data-price-range><div class="price-values"><label><span>از</span><output data-min-label>۰ تومان</output></label><label><span>تا</span><output data-max-label>۰ تومان</output></label></div><div class="range-slider"><input name="minPrice" data-min-range type="range" min="0" value="0" step="1000" aria-label="حداقل قیمت"><input name="maxPrice" data-max-range type="range" min="0" value="0" step="1000" aria-label="حداکثر قیمت"></div></div></details>
            <details class="filter-panel" open><summary>دسته‌بندی</summary><div id="categoryFilters" class="check-list"></div></details>
            <label class="catalog-sort"><span>مرتب‌سازی</span><select name="sort"><option value="newest">جدیدترین</option><option value="cheapest">ارزان‌ترین</option><option value="expensive">گران‌ترین</option><option value="popular">محبوب‌ترین</option><option value="bestselling">پرفروش‌ترین</option></select></label>
            <div class="catalog-switches"><label class="check-row"><input type="checkbox" name="available" value="true"><span>فقط محصولات موجود</span></label><label class="check-row"><input type="checkbox" name="discounted" value="true"><span>تخفیف‌دار</span></label><label class="check-row"><input type="checkbox" name="flash" value="true"><span>تخفیف ویژه</span></label></div>
            <button class="btn catalog-filter-submit">نمایش نتیجه‌ها</button>
          </form></div>
        </section></aside>
          <section class="catalog-results" aria-label="فهرست محصولات">
            <div class="catalog-toolbar"><div><b id="catalogResultCount">در حال دریافت محصولات</b><span id="catalogActiveFiltersDesktop">همه محصولات فروشگاه</span></div><a href="/compare">مقایسه</a></div>
            <div id="products" class="grid catalog-product-grid" aria-live="polite">${skeletonCards(6, 'catalog-product-card')}</div>
            <nav id="catalogPager" class="catalog-pager" aria-label="صفحه‌بندی محصولات" hidden></nav>
          </section>
        </div>
      </main>`
  },
  '/product': { title: 'مشخصات و قیمت محصول | چویل', description: 'مشاهده مشخصات، تصاویر، قیمت، موجودی و حجم‌های قابل سفارش محصولات چویل.', api: '/api/products/:slug', body: '<main id="app-root" class="container section product-page" data-page="product"><div id="detail"></div></main>' },
  '/cart': { title: 'سبد خرید | چویل', description: 'مدیریت سبد خرید فعلی و بعدی در چویل.', api: '/api/cart', body: '<main id="app-root" class="container section commerce-page" data-page="cart" data-hydrate-api="/api/cart"><header class="page-heading compact"><div><span class="panel-eyebrow">خرید شما</span><h1>سبد خرید</h1></div><a class="page-heading-link" href="/products">ادامه خرید</a></header><div id="cart" class="list" aria-live="polite"></div></main>' },
  '/checkout': { title: 'تسویه حساب | چویل', description: 'ثبت و تأیید نهایی سفارش در چویل.', api: '/api/checkout/prefill', body: `<main id="app-root" class="container section commerce-page checkout-page-shell" data-page="checkout" data-hydrate-api="/api/checkout/prefill">
      <header class="checkout-page-head"><div><span class="panel-eyebrow">مرحله پایانی خرید</span><h1>تکمیل خرید</h1><p>نشانی تحویل، روش ارسال و روش پرداخت را بررسی کنید و سفارش را ثبت کنید.</p></div><a class="page-heading-link" href="/cart">بازگشت به سبد</a></header>
      <!-- Where you are, and what is left. The sections below were already
           numbered, but nothing told someone part-way down how much of the
           checkout was still ahead of them. -->
      <ol class="checkout-progress" id="checkoutProgress" aria-label="مراحل تکمیل خرید">
        <li class="checkout-progress-step" data-progress-step="address"><span class="checkout-progress-mark" aria-hidden="true">۱</span><b>نشانی</b></li>
        <li class="checkout-progress-step" data-progress-step="shipping"><span class="checkout-progress-mark" aria-hidden="true">۲</span><b>ارسال</b></li>
        <li class="checkout-progress-step" data-progress-step="payment"><span class="checkout-progress-mark" aria-hidden="true">۳</span><b>پرداخت</b></li>
      </ol>
      <form id="checkoutForm" class="checkout-experience" novalidate>
        <ol class="checkout-steps">
          <li class="checkout-step"><header class="checkout-step-head"><span class="checkout-step-number" aria-hidden="true">۱</span><div><span class="checkout-step-eyebrow">گیرنده</span><h2>نشانی تحویل</h2><p>سفارش به این نشانی ارسال می‌شود.</p></div></header><div class="checkout-fields form-row"><label class="checkout-field"><span class="form-cap">نام گیرنده</span><input name="receiverName" class="input" autocomplete="name" required></label><label class="checkout-field"><span class="form-cap">شماره موبایل گیرنده</span><input name="mobile" class="input" inputmode="tel" dir="ltr" autocomplete="tel" required></label><label class="checkout-field"><span class="form-cap">استان</span><input name="province" class="input" autocomplete="address-level1"></label><label class="checkout-field"><span class="form-cap">شهر</span><input name="city" class="input" autocomplete="address-level2" required></label><label class="checkout-field"><span class="form-cap">کد پستی</span><input name="postalCode" class="input" inputmode="numeric" dir="ltr" autocomplete="postal-code"></label><label class="checkout-field checkout-field-wide"><span class="form-cap">نشانی کامل</span><textarea name="line" class="input" required></textarea></label><label class="checkout-field checkout-field-wide"><span class="form-cap">یادداشت برای بخش ارسال</span><textarea name="customerNote" class="input"></textarea><small class="form-under">اختیاری؛ مثلاً ساعت مناسب تحویل</small></label></div></li>
          <li class="checkout-step"><header class="checkout-step-head"><span class="checkout-step-number" aria-hidden="true">۲</span><div><span class="checkout-step-eyebrow">ارسال</span><h2>روش ارسال</h2><p>هزینه ارسال پس از انتخاب روش محاسبه می‌شود.</p></div></header><div class="checkout-fields form-row"><label class="checkout-field checkout-field-wide"><span class="form-cap">روش ارسال</span><select name="shippingMethod" class="input" required><option value="">انتخاب روش ارسال</option></select></label></div></li>
          <li class="checkout-step"><header class="checkout-step-head"><span class="checkout-step-number" aria-hidden="true">۳</span><div><span class="checkout-step-eyebrow">تخفیف</span><h2>کد تخفیف</h2></div></header><div class="checkout-fields form-row"><label class="checkout-field"><span class="form-cap">کد تخفیف</span><input name="couponCode" class="input"><small class="form-under">اگر کد ندارید این بخش را خالی بگذارید</small></label></div></li>
          <li class="checkout-step"><header class="checkout-step-head"><span class="checkout-step-number" aria-hidden="true">۴</span><div><span class="checkout-step-eyebrow">پرداخت</span><h2>روش پرداخت</h2></div></header><div class="checkout-fields form-row"><label class="checkout-field checkout-field-wide"><span class="form-cap">روش پرداخت</span><select name="paymentMethod" class="input"><option value="zarinpal">پرداخت مستقیم زرین‌پال</option><option value="wallet">پرداخت با کیف پول</option><option value="mixed">پرداخت ترکیبی؛ ابتدا کیف پول سپس درگاه</option></select></label></div></li>
        </ol>
        <aside class="checkout-aside">
          <section class="card checkout-summary" id="checkoutSummary" aria-live="polite">
            <h2>خلاصه سفارش</h2>
            <div class="checkout-summary-body" data-checkout-summary><p class="muted">در حال محاسبه مبلغ سفارش…</p></div>
          </section>
          <button class="btn checkout-continue" type="submit">بازبینی و ادامه پرداخت</button>
          <!-- Only things that are actually true of this shop: the gateway is
               Zarinpal, and a return can be requested once an order has
               shipped or been delivered (src/routes/api.js, POST /returns). No
               delivery window is claimed unless the chosen shipping method
               carries one, which is why that line is filled in from the data
               rather than written here. -->
          <ul class="checkout-assurances">
            <li class="checkout-secure-note">پرداخت از طریق درگاه امن زرین‌پال انجام می‌شود.</li>
            <li data-delivery-estimate hidden></li>
            <li>پس از تحویل سفارش، امکان ثبت درخواست مرجوعی از حساب کاربری وجود دارد.</li>
          </ul>
        </aside>
      </form>
    </main>` },
  '/contact': { title: 'پشتیبانی | چویل', description: 'شروع گفت‌وگوی پشتیبانی و ارسال فایل برای تیم چویل.', api: '/api/contact/tickets', body: `<main id="app-root" class="container section support-page" data-page="contact"><div class="support-page-shell"><section id="supportStart" class="card support-start"><header class="support-start-head"><div><span class="panel-eyebrow">پشتیبانی چویل</span><h1>چه مشکلی پیش آمده؟</h1><p class="muted">موضوع و توضیحات را بنویسید؛ ادامه گفت‌وگو در همین صفحه نمایش داده می‌شود.</p></div><span class="support-availability"><i></i> پاسخ‌گویی فعال</span></header><form id="contactForm" class="support-start-form"><div class="support-contact-grid"><label><span>نام و نام خانوادگی</span><input class="input" name="fullName" placeholder="نام شما" required></label><label><span>شماره موبایل</span><input class="input" name="mobile" placeholder="مثلاً ۰۹۱۲۱۲۳۴۵۶۷"></label><label><span>ایمیل</span><input class="input" name="email" type="email" placeholder="name@example.com"></label><label><span>موضوع تیکت</span><input class="input" name="subject" placeholder="خلاصه مشکل" required></label></div><label class="contact-message-field"><span>توضیحات</span><textarea class="input contact-message" name="message" placeholder="مشکل یا درخواست خود را کامل توضیح دهید" rows="7" maxlength="3000" required></textarea></label><div class="support-form-footer"><div class="support-file-picker"><span class="support-file-label">پیوست اختیاری</span><label class="support-file-control"><input type="file" name="attachments" multiple data-file-input><span class="support-file-button">انتخاب فایل</span><span class="support-file-status" data-file-status>فایلی انتخاب نشده</span></label></div><button class="btn" type="submit">شروع گفت‌وگو</button></div></form></section><div id="supportChat" aria-live="polite"></div></div></main>` },
  '/login': { title: 'ورود | چویل', description: 'ورود امن به حساب کاربری چویل.', body: `<main id="app-root" class="container section auth-page" data-page="login"><section class="auth-shell"><header class="auth-head"><span class="panel-eyebrow">حساب چویل</span><h1>ورود</h1><p>برای دیدن سفارش‌ها و ادامه خرید وارد حساب شوید.</p></header><form id="loginForm" class="card list auth-card" method="post" action="/api/auth/login" autocomplete="on"><label class="field-label"><span>موبایل، ایمیل یا نام کاربری</span><input name="identity" class="input" placeholder="اطلاعات ورود" autocomplete="username" required></label><label class="field-label"><span>رمز عبور</span><input name="password" type="password" class="input" placeholder="رمز عبور" autocomplete="current-password" required></label><label class="check-row login-remember"><input name="rememberMe" type="checkbox" value="true"> مرا به خاطر بسپار</label><button class="btn auth-submit" type="submit">ورود به حساب</button><div class="auth-links"><a href="/register">ساخت حساب جدید</a><button class="auth-text-button" type="button" data-forgot-password>فراموشی رمز عبور</button></div></form></section></main>` },
  '/security': { title: 'امنیت حساب | چویل', description: 'مدیریت ورود دومرحله‌ای برای مدیران فروشگاه.', body: '<main id="app-root" class="container section auth-page security-page" data-page="security"><section class="auth-shell security-shell"><header class="auth-head"><span class="panel-eyebrow">تنظیمات ورود</span><h1>امنیت حساب</h1><p>ورود دومرحله‌ای مدیران و مدیران محصول از این بخش مدیریت می‌شود.</p></header><section id="securityPanel" class="list" aria-live="polite"><div class="card security-loading" role="status">در حال بارگذاری تنظیمات امنیتی...</div></section></section></main>' },
  '/register': { title: 'ثبت‌نام | چویل', description: 'ایجاد حساب کاربری در چویل با تأیید شماره موبایل.', body: `<main id="app-root" class="container section auth-page" data-page="register"><section class="auth-shell register-shell"><header class="auth-head"><span class="panel-eyebrow">حساب جدید</span><h1>ثبت‌نام</h1><p>اطلاعات اصلی را وارد کنید؛ شماره موبایل در مرحله بعد تأیید می‌شود.</p></header><form id="registerForm" class="card list auth-card" method="post" action="/api/auth/register" autocomplete="on"><label class="field-label"><span>نام و نام خانوادگی</span><input name="fullName" class="input" placeholder="نام کامل" autocomplete="name" required></label><label class="field-label"><span>نام کاربری</span><input name="username" class="input" placeholder="نام کاربری" autocomplete="username" minlength="3" maxlength="60" required></label><label class="field-label"><span>شماره موبایل</span><input name="mobile" class="input" inputmode="tel" dir="ltr" placeholder="09xxxxxxxxx" autocomplete="tel" required></label><label class="field-label"><span>ایمیل (اختیاری)</span><input name="email" type="email" class="input" dir="ltr" placeholder="name@example.com" autocomplete="email"></label><label class="field-label"><span>رمز عبور</span><input name="password" type="password" class="input" placeholder="رمز عبور" autocomplete="new-password" minlength="8" maxlength="128" required aria-describedby="passwordHint"><small class="field-hint" id="passwordHint">حداقل ۸ نویسه. ترکیب حروف و عدد یا یک عبارت که فقط خودتان به یادش دارید.</small></label><button class="btn auth-submit" type="submit">ادامه و تأیید شماره</button><div class="auth-links"><a href="/login">قبلاً ثبت‌نام کرده‌اید؟ ورود</a></div></form></section></main>` },
  '/user-panel': { title: 'حساب کاربری | چویل', description: 'داشبورد حساب کاربری، سفارش‌ها، کیف پول و اعلان‌ها در چویل.', api: '/api/panel', body: '<main id="app-root" class="container section account-shell-page" data-page="user-panel" data-hydrate-api="/api/panel"><header class="panel-page-head"><div><span class="panel-eyebrow">حساب من</span><h1>حساب کاربری</h1></div><a class="btn panel-shop-action" href="/products">ادامه خرید</a></header><div class="panel premium-panel"><nav class="card side" aria-label="بخش‌های حساب کاربری"><div class="side-identity"><span class="side-avatar">چ</span><div><b>حساب چویل</b><small>سفارش‌ها و حساب</small></div></div><span class="side-label">مرور سریع</span><a class="active" href="#dashboard">نمای کلی</a><a href="#orders">سفارش‌ها</a><a class="notify-link" href="#notifications">اعلان‌ها<span class="unread-dot" hidden></span></a><span class="side-label">حساب و ارتباط</span><a href="#wallet">کیف پول</a><a href="#wishlist">علاقه‌مندی‌ها</a><span data-manager-nav></span><a href="#settings">تنظیمات</a><button class="logout-button" type="button" data-action="logout">خروج</button></nav><section id="panel" class="list" aria-live="polite"></section></div></main>' },
  '/admin': { title: 'پنل مدیریت | چویل', description: 'مدیریت محصولات، سفارش‌ها، کاربران و تنظیمات فروشگاه چویل.', api: '/api/admin/summary', body: '<main id="app-root" class="container section account-shell-page admin-shell-page" data-page="admin"><header class="panel-page-head"><div><span class="panel-eyebrow">مدیریت فروشگاه</span><h1>پنل مدیریت چویل</h1></div><div class="panel-head-actions"><a class="btn ghost" href="/" target="_blank" rel="noopener">مشاهده فروشگاه</a><a class="btn" href="/analytics.html">گزارش فروش</a></div></header><div class="panel premium-panel"><nav class="card side" aria-label="بخش‌های مدیریت فروشگاه"><div class="side-identity"><span class="side-avatar">چ</span><div><b>مدیریت چویل</b><small>پنل عملیات فروشگاه</small></div></div><span class="side-label">امروز</span><a class="active" href="#dashboard">نمای کلی</a><a href="#orders">سفارش‌ها</a><a href="#notifications">اعلان‌ها</a><span class="side-label">فروشگاه</span><a href="#products">محصولات</a><a href="#categories">دسته‌بندی‌ها</a><a href="#shippingMethods">روش‌های ارسال</a><span class="side-label">رشد و مشتری</span><a href="#users">کاربران</a><a href="#discounts">کدهای تخفیف</a><a href="#campaigns">کمپین‌ها</a><span class="side-label">محتوا و تنظیمات</span><a href="#broadcasts">اطلاعیه‌ها</a><a href="#settings">تنظیمات سایت</a><a href="/security">امنیت حساب</a></nav><section id="admin" class="list" aria-live="polite"></section></div></main>' },
  '/compare': { title: 'مقایسه محصولات | چویل', description: 'مقایسه محصولات انتخاب‌شده در فروشگاه چویل.', body: '<main id="app-root" class="container section commerce-page" data-page="compare"><header class="page-heading compact"><div><span class="panel-eyebrow">انتخاب دقیق‌تر</span><h1>مقایسه محصولات</h1></div><a class="page-heading-link" href="/products">افزودن محصول</a></header><section id="compare" aria-live="polite"></section></main>' },
  '/invoice': { title: 'فاکتور سفارش | چویل', description: 'نمایش و چاپ فاکتور سفارش‌های چویل.', body: '<main id="app-root" class="container section commerce-page" data-page="invoice"><header class="page-heading compact no-print"><div><span class="panel-eyebrow">جزئیات خرید</span><h1>فاکتور سفارش</h1></div><a class="page-heading-link" href="/user-panel#orders">سفارش‌ها</a></header><section id="invoice" class="card"></section></main>' },
  '/tracking': { title: 'رهگیری سفارش | چویل', description: 'رهگیری زنده و کامل سفارش در چویل.', body: '<main id="app-root" class="container section tracking-page" data-page="tracking"><section id="tracking" class="tracking-shell card" aria-live="polite"></section></main>' },
  '/payment-result': { title: 'نتیجه پرداخت | چویل', description: 'نمایش نتیجه پرداخت آنلاین سفارش یا کیف پول در چویل.', body: '<main id="app-root" class="container section commerce-page" data-page="payment-result"><header class="page-heading compact"><div><span class="panel-eyebrow">وضعیت تراکنش</span><h1>نتیجه پرداخت</h1></div></header><section id="result" aria-live="polite"></section></main>' },
  '/terms': { title: 'قوانین و مقررات | چویل', description: 'شرایط خرید، پرداخت، ارسال، بازگشت کالا و نحوه نگهداری اطلاعات مشتریان در فروشگاه اینترنتی چویل.', body: `<main id="app-root" class="container section legal-page" data-page="terms"><article class="card legal-card">
    <header class="legal-head">
      <span class="panel-eyebrow">قوانین و مقررات</span>
      <h1>قوانین و مقررات فروشگاه چویل</h1>
      <p class="legal-lead">این صفحه شرایط خرید، پرداخت، ارسال، بازگشت کالا و نحوه نگهداری اطلاعات شما را روشن می‌کند. با ثبت سفارش در چویل، این شرایط را می‌پذیرید. آخرین بازبینی: شهریور ۱۴۰۵.</p>
    </header>

    <section class="legal-section">
      <h2>۱. ثبت سفارش و قیمت‌ها</h2>
      <p>برای ثبت سفارش باید حساب کاربری بسازید و شماره موبایل خود را با کد پیامکی تأیید کنید.</p>
      <p>قیمت و موجودی هر کالا هنگام ثبت سفارش نهایی می‌شود. اگر قیمت یا موجودی کالایی پیش از پرداخت تغییر کند، در سبد خرید به شما نشان داده می‌شود تا دوباره تصمیم بگیرید.</p>
      <p>تا وقتی پرداخت کامل نشده، سفارش قطعی نیست و موجودی رزروشده پس از مدتی کوتاه آزاد می‌شود. سفارش پرداخت‌نشده را می‌توانید پیش از پرداخت لغو کنید؛ پس از پرداخت، لغو یا بازگشت فقط از راه فرایند مرجوعی (بخش ۴) انجام می‌شود.</p>
    </section>

    <section class="legal-section">
      <h2>۲. پرداخت</h2>
      <p>پرداخت از سه راه ممکن است: درگاه اینترنتی زرین‌پال، کیف پول چویل، یا ترکیبی از این دو. شارژ کیف پول هم از همین درگاه انجام می‌شود. همه مبالغ به تومان است.</p>
      <p>اگر پرداختی نیمه‌کاره بماند یا ناموفق شود، وضعیت آن به‌صورت خودکار با درگاه بررسی می‌شود. چنانچه مبلغی از حساب شما کم شده باشد ولی سفارش ثبت نشده باشد، آن مبلغ به کیف پول شما در چویل بازگردانده می‌شود.</p>
    </section>

    <section class="legal-section">
      <h2>۳. ارسال و تحویل</h2>
      <p>ارسال به سراسر ایران انجام می‌شود. روش‌های ارسال، هزینه هر روش و زمان تقریبی تحویل، هنگام تسویه‌حساب نمایش داده می‌شود و شما یکی را انتخاب می‌کنید. زمان دقیق تحویل به روش انتخابی و مقصد بستگی دارد و برعهده شرکت پست یا پیک است.</p>
      <p>برای سفارش‌های بالاتر از حد مشخصی که در سبد خرید اعلام می‌شود، هزینه ارسال رایگان است.</p>
      <p>پس از تحویل مرسوله به پست، کد رهگیری برای سفارش شما ثبت می‌شود و می‌توانید سفارش را پیگیری کنید. با دریافت بسته، لطفاً وضعیت سفارش را در حساب کاربری «تحویل داده شده» ثبت کنید.</p>
      <p>درستی نشانی و شماره تماس گیرنده برعهده شماست؛ نشانی نادرست می‌تواند تحویل را به تأخیر بیندازد یا ناممکن کند.</p>
    </section>

    <section class="legal-section">
      <h2>۴. بازگشت و تعویض کالا</h2>
      <p>برای کالایی که ارسال شده یا به دست شما رسیده، می‌توانید از بخش سفارش‌ها در حساب کاربری، درخواست مرجوعی ثبت کنید و قلم‌ها، تعداد و دلیل را مشخص کنید.</p>
      <p>درخواست شما بررسی می‌شود و نتیجه آن — تأیید، رد، یا بازگرداندن وجه — از راه اعلان به شما گفته می‌شود. در صورت تأیید، مبلغ کالای برگشتی به شما بازگردانده می‌شود.</p>
      <p>کالای مرجوعی باید سالم باشد و بیش از تعدادی که خریده‌اید قابل برگرداندن نیست. چون عطر و ادکلن کالای بهداشتی است، باز شدن مهر و بسته‌بندی اصلی می‌تواند در تصمیم درباره مرجوعی اثر بگذارد؛ اگر در اصل بودن یا سالم بودن کالا تردید دارید، پیش از باز کردن کامل بسته با پشتیبانی تماس بگیرید.</p>
    </section>

    <section class="legal-section">
      <h2>۵. اصالت کالا</h2>
      <p>همه محصولات چویل اورجینال است. فروشگاه دارای نماد اعتماد الکترونیکی است و نشان آن در پایین همه صفحه‌ها دیده می‌شود.</p>
      <p>اگر پس از دریافت کالا در اصل بودن آن تردید جدی دارید، موضوع را از راه پشتیبانی و فرایند مرجوعی (بخش ۴) پیگیری کنید تا بررسی شود.</p>
    </section>

    <section class="legal-section">
      <h2>۶. حریم خصوصی و اطلاعات شما</h2>
      <p>برای ساخت حساب و ارسال سفارش این اطلاعات را از شما می‌گیریم: نام، شماره موبایل (که با کد پیامکی تأیید می‌شود)، ایمیل در صورت تمایل، و نشانی‌های ارسال. رمز عبور به‌صورت رمزنگاری‌شده نگهداری می‌شود و برای کارکنان فروشگاه قابل دیدن نیست.</p>
      <p>برای فرستادن کد تأیید و اطلاع‌رسانی‌ها از سرویس پیامک و برای پرداخت از درگاه زرین‌پال استفاده می‌کنیم؛ فقط اطلاعات لازم برای همین کارها با این سرویس‌ها رد و بدل می‌شود.</p>
      <p>آمار بازدید سایت را برای بهبود فروشگاه نگه می‌داریم. در این آمار نشانی IP شما به‌صورت درهم‌ریخته ذخیره می‌شود، نه به‌صورت خام. کوکی‌های فنی و آماری برای کارکرد سایت لازم‌اند و کوکی شخصی‌سازی فقط با تأیید شما فعال می‌شود؛ این انتخاب را هر زمان می‌توانید تغییر دهید.</p>
      <p>اطلاعات شما فروخته نمی‌شود و جز برای انجام سفارش و الزامات قانونی در اختیار کسی قرار نمی‌گیرد. دریافت پیامک و ایمیل تبلیغاتی اختیاری است و از تنظیمات حساب قابل خاموش کردن است.</p>
    </section>

    <section class="legal-section">
      <h2>۷. کد تخفیف</h2>
      <p>کد تخفیف را در سبد خرید وارد کنید. هر کد ممکن است تاریخ انقضا، حداقل مبلغ سفارش یا محدودیت در تعداد دفعات استفاده داشته باشد. کد نامعتبر یا منقضی اعمال نمی‌شود و پیام آن در سبد خرید نمایش داده می‌شود.</p>
    </section>

    <section class="legal-section">
      <h2>۸. مسئولیت‌های کاربر</h2>
      <p>اطلاعات حساب و به‌ویژه رمز عبور را نزد خود نگه دارید؛ مسئولیت کارهایی که با حساب شما انجام می‌شود با خودتان است. اطلاعات تماس و نشانی را درست و به‌روز وارد کنید.</p>
      <p>سفارش ساختگی، سوءاستفاده از کد تخفیف، یا هر رفتاری که به فروشگاه یا کاربران دیگر آسیب بزند مجاز نیست و می‌تواند به محدود شدن حساب منجر شود.</p>
    </section>

    <section class="legal-section">
      <h2>۹. تغییر قوانین</h2>
      <p>این قوانین ممکن است به‌مرور به‌روز شود. نسخه معتبر همان است که در این صفحه می‌بینید و تاریخ آخرین بازبینی در بالای صفحه آمده است.</p>
    </section>

    <p class="legal-support-note">برای هر پرسش یا مشکل، از بخش پشتیبانی حساب کاربری تیکت ثبت کنید تا در همان‌جا پاسخ بگیرید.</p>

    <div class="legal-actions"><a class="btn ghost" href="/contact">پرسش از پشتیبانی</a><a class="btn" href="/products">مشاهده محصولات</a></div>
  </article></main>` }

};

// The admin sidebar deliberately carries only the operational sections. Product
// questions are answered in context on each product page, and support tickets
// are reached from the header support link or from a ticket notification --
// both are covered by the "only active operational sections" test in
// test/basic.test.js, so neither gets a sidebar entry here.

const shellRoutes = new Set(Object.keys(pageTemplates).filter((route) => route !== '/admin'));

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]));
}

// `beforeinstallprompt` can fire before the JS chunks execute: the app loader
// appends them dynamically, so they run after the document is interactive. This
// inline snippet is the earliest attachment point available and simply parks the
// event for the bootstrap chunk to pick up. Helmet's response filter stamps the
// CSP nonce onto it automatically.
function installPromptCapture() {
  return `<script>(function(){
  window.__chavillBip=null;window.__chavillInstalled=false;
  window.addEventListener('beforeinstallprompt',function(e){e.preventDefault();window.__chavillBip=e;window.dispatchEvent(new Event('chavill:bip'));});
  window.addEventListener('appinstalled',function(){window.__chavillInstalled=true;window.__chavillBip=null;window.dispatchEvent(new Event('chavill:installed'));});
})();</script>`;
}

// A single reusable botanical sprig, defined once per page and referenced by every
// section heading via <use>, so six headings cost one copy of the path data.
function botanicalSprite() {
  return `<svg class="cv-sprite" width="0" height="0" aria-hidden="true" focusable="false"><defs><g id="cvSprig" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
    <path d="M8 58C28 55 43 46 57 37 74 27 93 24 113 27" stroke-width="1.1" opacity=".55"/>
    <path d="M39 47C43 37 53 31 63 33 58 43 48 49 39 47Z" stroke-width=".95" opacity=".8"/>
    <path d="M67 33C72 24 82 19 91 21 86 31 76 36 67 33Z" stroke-width=".95" opacity=".8"/>
    <path d="M27 54C26 46 31 39 38 36 40 45 35 52 27 54Z" stroke-width=".95" opacity=".55"/>
    <path d="M77 30C80 38 77 46 71 50 68 42 71 34 77 30Z" stroke-width=".95" opacity=".5"/>
    <circle cx="113" cy="27" r="2.1" fill="currentColor" stroke="none" opacity=".5"/>
  </g></defs></svg>`;
}

// Section heading: the title is real HTML text so the browser applies Arabic-script
// shaping and bidi reordering to it. The SVG carries decoration only - iOS Safari does
// not shape or reorder Persian inside SVG <text>, which scrambled the old wordmarks.
function botanicalHeading(title) {
  const leaf = (side) => `<svg class="strip-title-leaf strip-title-leaf--${side}" viewBox="6 17 112 43" aria-hidden="true" focusable="false"><use href="#cvSprig"/></svg>`;
  return `<h2 class="strip-title">${leaf('start')}<span class="strip-title-text">${escapeHtml(title)}</span>${leaf('end')}</h2>`;
}

/**
 * The phone's bottom bar.
 *
 * Four destinations, always reachable, because the usability test showed people
 * could not find the catalogue or their account without being told where to
 * look. It is hidden above the mobile breakpoint, where the full header nav is
 * already visible, so nothing is said twice on a desktop.
 */
function bottomNav() {
  const item = (href, label, icon, extra = '') => `<a class="bottom-nav-item" href="${href}" data-bottom-nav="${href}"${extra}>${icon}<span>${label}</span></a>`;
  return `<nav class="bottom-nav" aria-label="ناوبری سریع">
    ${item('/', 'خانه', '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 3 3 10.2V21h6v-6h6v6h6V10.2Z"></path></svg>')}
    ${item('/products', 'محصولات', '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 4h7v7H4Zm9 0h7v7h-7ZM4 13h7v7H4Zm9 0h7v7h-7Z"></path></svg>')}
    ${item('/cart', 'سبد خرید', '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M7 18a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm10 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM3 3h2.2l2.5 11.2A2 2 0 0 0 9.65 16H18.4a2 2 0 0 0 1.95-1.55L22 8H6.4"></path></svg><span class="nav-cart-count bottom-nav-count" data-cart-count hidden aria-hidden="true"></span>')}
    ${item('/user-panel', 'حساب کاربری', '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9Zm0 2c-4.4 0-8 2.4-8 5.3V21h16v-1.7c0-2.9-3.6-5.3-8-5.3Z"></path></svg>', ' data-account-entry')}
  </nav>`;
}

function footer() {
  const instagramIcon = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4.1"/><circle cx="17.4" cy="6.6" r="1.15" fill="currentColor" stroke="none"/></svg>';
  return `<div class="footer-back-top-wrap"><button class="footer-back-top" type="button" data-back-to-top>برو به اول صفحه <span aria-hidden="true">↑</span></button></div><footer class="footer"><div class="container footer-grid"><div class="footer-brand"><h2>چویل</h2><p class="footer-tagline"><strong>فروشگاه اینترنتی عطر و ادکلن چویل</strong><span>خرید عطر و ادکلن اورجینال با ضمانت اصالت کالا و ارسال به سراسر ایران.</span></p><a class="footer-social footer-social--brand" href="https://instagram.com/Chavil.perfume" target="_blank" rel="noopener noreferrer" aria-label="صفحه اینستاگرام چویل">${instagramIcon}</a></div><nav class="footer-links" aria-label="دسترسی سریع پایین صفحه"><h3>دسترسی سریع</h3><a href="/products">محصولات</a><a href="/cart">سبد خرید</a><a href="/user-panel" data-account-entry aria-label="حساب کاربری"><span>حساب کاربری</span></a></nav><nav class="footer-links" aria-label="خدمات فروشگاه"><h3>خدمات</h3><a href="/contact">پشتیبانی</a><a href="/terms">قوانین</a></nav><div class="footer-trust-row"><a class="footer-social" href="https://instagram.com/Chavil.perfume" target="_blank" rel="noopener noreferrer" aria-label="صفحه اینستاگرام چویل">${instagramIcon}<span>اینستاگرام چویل</span></a><div class="footer-trust"><a referrerpolicy='origin' target='_blank' rel='noopener noreferrer' aria-label='نماد اعتماد الکترونیکی' href='https://trustseal.enamad.ir/?id=765422&Code=1vrirUsfFNRveHl1dFqk8aTC4uRjerT3'><img referrerpolicy='origin' src='https://trustseal.enamad.ir/logo.aspx?id=765422&Code=1vrirUsfFNRveHl1dFqk8aTC4uRjerT3' alt='' loading='lazy' decoding='async' width='90' height='90' style='cursor:pointer' code='1vrirUsfFNRveHl1dFqk8aTC4uRjerT3'></a><a class="footer-trust-zarinpal" href="https://www.zarinpal.com/trustPage/chavilperfume.com" target="_blank" rel="noopener noreferrer" aria-label="نماد اعتماد زرین‌پال"><img src="/badges/zarinpal.svg" alt="نماد اعتماد زرین‌پال" loading="lazy" decoding="async" width="64" height="90"></a></div></div></div></footer>`;
}

/**
 * The homepage hero, in the document the server sends.
 *
 * It used to ship a plain green card with a generic headline, which the client
 * then replaced with the real campaign slider once /api/home answered. That
 * swap was visible on every visit: a placeholder hero, then a different hero.
 * The campaigns are a cheap query the home route already has to run, so the
 * real hero is rendered here instead and the first paint is the final one.
 *
 * When the campaigns cannot be read at request time the fallback is a skeleton
 * at the slider's own dimensions -- not a differently-shaped hero -- so the
 * client filling it in changes the contents of a box that was already the right
 * size, and nothing below it moves.
 */
function homeHeroSection(campaigns) {
  const openTag = '<section id="hero" class="hero hero-grid home-hero-premium" aria-label="معرفی چویل"';
  // The page's one h1. It used to sit inside the placeholder card, so the
  // client destroyed it the moment it swapped the campaign hero in -- once
  // hydrated, the homepage had no h1 at all. It sits outside #hero now, which
  // is the element the client replaces, so no render can take it away again.
  // Not part of the visual design (the campaigns are the artwork), but present
  // for search engines and for anyone navigating by heading.
  const heading = '<h1 class="sr-only">خرید آنلاین عطر و ادکلن اورجینال</h1>';
  const hero = Array.isArray(campaigns)
    ? `${openTag} data-hero-rendered="server">${frontendRenderer.renderHomeHero({ campaigns })}</section>`
    : `${openTag}>
          <div class="campaign-hero-skeleton" aria-hidden="true"></div>
        </section>`;
  return `${heading}\n        ${hero}`;
}

function renderProductPreview(product) {
  if (!product) return '<div id="detail"></div>';
  const detail = frontendRenderer.renderProductDetail({
    product,
    discussions: [],
    related: []
  }, { cart: new Set(), wishlist: new Set() });
  return `<div id="detail">${detail}</div>`;
}

function renderPageShell(path, version = 'local', options = {}) {
  const normalizedPath = path.replace(/\/$/, '') || '/';
  const templatePath = normalizedPath === env.adminPanelPath ? '/admin' : normalizedPath;
  const sourcePage = pageTemplates[templatePath];
  const page = sourcePage && templatePath === '/admin'
    ? { ...sourcePage, body: sourcePage.body.replace('Chavill Commerce OS', 'مدیریت فروشگاه').replace('Commerce Workspace', 'دسترسی‌های مدیریتی') }
    : sourcePage && templatePath === '/user-panel'
      ? { ...sourcePage, body: sourcePage.body.replace('سلام، اینجا همه‌چیز دم دست شماست', 'حساب کاربری شما').replace('سفارش‌ها، آدرس‌ها، اعلان‌ها و پشتیبانی را بدون پیچیدگی مدیریت کنید.', 'سفارش‌ها، آدرس‌ها و پیام‌های پشتیبانی را از اینجا مدیریت کنید.') }
      : sourcePage;
  if (!page) return '';
  const seo = buildSeo({ normalizedPath, templatePath, page, product: options.product || null });
  const pageBody = templatePath === '/product' && options.product
    ? page.body.replace('<div id="detail"></div>', renderProductPreview(options.product))
    : templatePath === '/'
      ? page.body.replace('<!--HOME_HERO-->', homeHeroSection(options.campaigns))
      : page.body;
  const pageState = { page: normalizedPath, hydrateApi: page.api || null, version };
  // The private management path is only embedded in the already-authorized admin page.
  // Authenticated admins receive it from /api/me on ordinary storefront pages.
  if (templatePath === '/admin') pageState.adminPanelPath = env.adminPanelPath;
  const state = JSON.stringify(pageState).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="fa" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
  <meta name="theme-color" content="#0a8062">
  ${renderSeoHead(seo)}
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <link rel="manifest" href="/manifest.webmanifest">
  <link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-status-bar-style" content="default">
  <meta name="apple-mobile-web-app-title" content="چویل">
  <meta name="application-name" content="چویل">
  ${fontPreloadLinks()}
  ${installPromptCapture()}
  ${criticalCssStyle()}
  ${jsPreloadLinks(version)}
  ${cssChunkLinks(version)}
  <noscript><style>.shell-loader{display:none}</style></noscript>
  <title>${escapeHtml(seo.title)}</title>
</head>
<body data-shell="express" data-page="${escapeHtml(normalizedPath)}">
  <div class="shell-loader" aria-label="در حال آماده‌سازی صفحه" role="status"><span></span><span></span><span></span></div>
${navShell()}
  ${currencySprite()}
  ${pageBody}
  ${footer()}
  ${bottomNav()}
  <script id="chavill-page-state" type="application/json">${state}</script>
  <script src="/assets/app-loader.js?page=${escapeHtml(normalizedPath)}" defer></script>
</body>
</html>`;
}

module.exports = { shellRoutes, renderPageShell };
