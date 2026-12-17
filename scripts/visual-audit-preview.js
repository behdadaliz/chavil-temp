const http = require('http');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const port = Number(process.env.VISUAL_AUDIT_PORT || 4177);
const cssFiles = [
  '0cfadccd963c6d0ad.css',
  '1d343337e164aeb2.css',
  '1f64ff1451024178.css',
  '5f0a6dcee4e56afcb.css',
  '29e0d55049cdd7d4.css',
  '93a41de00e82f453.css',
  '262df0ac2310163c.css',
  'aefbe585773be8e3.css',
  'c7f2a9e4b1d83650.css',
  'd4f1c9a7e625308b.css'
];

const cssLinks = cssFiles.map((file) => `<link rel="stylesheet" href="/assets/css/${file}">`).join('');
const placeholder = '/img-placeholder.svg';

function nav() {
  return `<nav class="nav" aria-label="ناوبری اصلی"><div class="container nav-inner">
    <a class="brand" href="/">چویل</a>
    <button class="mobile-menu-toggle" type="button" aria-label="باز کردن منو"><span></span><span></span><span></span></button>
    <div class="links desktop-links"><a href="/">خانه</a><a href="/products">محصولات</a><a href="/products">فروش ویژه</a><a href="/compare">مقایسه</a><a href="/contact">پشتیبانی</a></div>
    <form class="nav-search"><input placeholder="جست‌وجوی محصول" aria-label="جست‌وجوی محصول"></form>
    <div class="account-actions"><a class="btn ghost" href="/cart">سبد خرید</a><a class="btn secondary" href="/login">ورود</a></div>
  </div></nav>`;
}

function footer() {
  return `<footer class="footer"><div class="container footer-grid"><div class="footer-brand"><h2>چویل</h2><p class="footer-tagline"><strong>چویل؛ هر رایحه، آغاز یک داستان</strong><span>عطرهایی خاص برای سلیقه‌هایی که متفاوت انتخاب می‌کنند.</span></p></div><nav><h3>دسترسی سریع</h3><a href="/products">محصولات</a><a href="/cart">سبد خرید</a><a href="/user-panel">حساب کاربری</a></nav><nav><h3>خدمات</h3><a href="/contact">پشتیبانی</a><a href="/terms">قوانین</a></nav></div></footer>`;
}

const products = [
  { title: 'عطر زمستانی با نام بسیار طولانی برای بررسی شکستن صحیح متن در کارت محصول', price: '۱۲٬۸۵۰٬۰۰۰ تومان', stock: '۲ حجم موجود' },
  { title: 'ادوپرفیوم چویل مدل سپیدار', price: '۹۸۰٬۰۰۰ تومان', stock: '۱ حجم موجود' },
  { title: 'عطر ناموجود نمونه', price: '۴٬۲۰۰٬۰۰۰ تومان', stock: 'ناموجود' },
  { title: 'رایحه بهاری', price: '۱٬۰۰۰ تومان', stock: '۱ حجم موجود' }
];

function productCard(product, context = 'home') {
  const contextClass = context === 'catalog' ? 'catalog-product-card' : 'home-product-card';
  return `<article class="card product store-product-card ${contextClass}"><div class="product-media"><a class="product-image-link" href="/product"><img src="${placeholder}" alt="${product.title}"></a><span class="product-card-category">عطر</span><div class="product-icon-actions"><button class="icon-btn product-cart-trigger" type="button" aria-label="افزودن به سبد">＋</button><button class="icon-btn product-favorite-trigger" type="button" aria-label="افزودن به علاقه‌مندی‌ها">♡</button></div></div><div class="product-card-body"><h3><a href="/product">${product.title}</a></h3><p class="product-card-meta">${product.stock}</p><div class="product-card-price"><div><span class="price">${product.price}</span></div></div><div class="product-card-actions"><a class="btn ghost product-view-action" href="/product">مشاهده محصول</a><button class="btn ghost compare-strip">مقایسه</button></div></div></article>`;
}

function home() {
  return `<main class="container section" data-page="home">
    <section class="hero hero-grid home-hero-premium"><div class="campaign-hero-slider"><div class="campaign-hero-controls"><button type="button">‹</button><button type="button">›</button></div><article class="campaign-hero-slide is-active" style="--campaign-poster:url('${placeholder}')"><a class="campaign-hero-visual" href="/products" aria-label="مشاهده کمپین نمونه"></a><a class="btn campaign-hero-cta" href="/products">مشاهده محصولات</a></article></div></section>
    <section class="section home-strip-section"><div class="section-title"><h2>دسترسی سریع</h2></div><div class="row quick-access-row"><a class="btn ghost">پرفروش‌ها</a><a class="btn ghost">تخفیف‌دارها</a><a class="btn ghost">محصولات موجود</a><a class="btn ghost">مقایسه</a></div></section>
    <section class="section home-strip-section"><h2>انتخاب‌های چویل</h2><div class="grid home-scroll-strip">${products.map(productCard).join('')}</div></section>
  </main>`;
}

function catalog() {
  return `<main class="container section catalog-page" data-page="products"><header class="catalog-heading"><div><h1>محصولات</h1><p>نام، برند یا کد کالا را جست‌وجو کنید.</p></div></header><div class="catalog-layout">
    <aside class="catalog-sidebar"><form class="card list product-filters"><div class="filter-heading"><b>فیلتر محصولات</b><a href="/products">حذف فیلترها</a></div><label class="catalog-search"><span>جست‌وجو</span><input class="input" placeholder="نام محصول، برند یا کد کالا"></label><details class="filter-panel" open><summary>محدوده قیمت</summary><div class="price-range"><div class="price-values"><label><span>از</span><output>۰ تومان</output></label><label><span>تا</span><output>۱۲٬۸۵۰٬۰۰۰ تومان</output></label></div><div class="range-slider"><input type="range" min="0" max="100" value="0"><input type="range" min="0" max="100" value="100"></div></div></details><label class="catalog-sort"><span>مرتب‌سازی</span><select><option>جدیدترین</option></select></label></form></aside>
    <section class="catalog-results"><div class="catalog-toolbar"><div><b>۴ محصول پیدا شد</b><span>همه محصولات فروشگاه</span></div><a href="/compare">مقایسه</a></div><div class="grid catalog-product-grid">${products.map((product) => productCard(product, 'catalog')).join('')}</div></section>
  </div></main>`;
}

function product() {
  return `<main class="container section product-page" data-page="product"><nav class="breadcrumbs"><a href="/">خانه</a><span>/</span><a href="/products">محصولات</a><span>/</span><span>عطر زمستانی</span></nav>
    <div class="product-detail-grid"><div class="card product-media-specs"><div class="product-main-image"><img class="thumb" src="${placeholder}" alt="عطر زمستانی"></div><div class="product-specs-under-image"><h3>مشخصات محصول</h3><table class="table"><tbody><tr><th>گروه بویایی</th><td>چوبی و گرم</td></tr><tr><th>کشور سازنده</th><td>ایران</td></tr></tbody></table></div></div>
    <div class="card product-detail-main"><span class="product-category-label">عطر</span><h1>عطر زمستانی با عنوان بلند برای سنجش چیدمان صفحه محصول</h1><p class="product-short-description">نمونه توضیح کوتاه و کاربردی محصول برای بررسی خوانایی در اندازه‌های مختلف.</p><div class="product-price-row"><div><small>شروع قیمت از</small><h2 class="price">۱٬۲۵۰٬۰۰۰ تومان</h2></div><span class="product-stock-pill is-available">موجود</span></div><p class="product-code">کد کالا <b dir="ltr">CHV-TEST-001</b></p><div class="volume-purchase-box"><label><span>حجم محصول</span></label><select class="input volume-select"><option>۵۰ میلی‌لیتر · ۱٬۲۵۰٬۰۰۰ تومان</option><option>۱۰۰ میلی‌لیتر · ۲٬۱۰۰٬۰۰۰ تومان</option></select></div><div class="product-purchase-actions"><button class="btn">افزودن به سبد خرید</button><button class="btn secondary">افزودن به علاقه‌مندی‌ها</button></div></div></div>
    <section class="card product-description product-section-card"><header class="product-section-head"><span>معرفی محصول</span><h2>توضیحات محصول</h2></header><div class="product-description-copy"><p><span class="rt-weight-900">رایحه‌ای گرم و ماندگار</span> برای استفاده روزانه.</p><p><mark class="rt-highlight-green">انتخاب مناسب فصل‌های سرد</mark> با پخش بوی متعادل و <a href="/products">مشاهده محصولات مرتبط</a>.</p></div></section>
    <section class="related-products-section"><div class="section-title"><h2>محصولات مرتبط</h2><a href="/products">مشاهده همه محصولات</a></div><div class="grid related-grid">${products.slice(0, 3).map(productCard).join('')}</div></section>
    <section class="card qa-section product-section-card"><header class="product-section-head"><span>گفت‌وگوی محصول</span><h2>نظرات و پرسش‌ها</h2></header><div class="qa-layout"><div class="discussion-list"><div class="discussion-node"><article class="discussion-card"><header class="discussion-card-head"><div class="discussion-author-row"><b class="discussion-author">سمیرا احمدی</b><span class="discussion-badge is-question">پرسش</span><span class="discussion-badge is-buyer">خریدار محصول</span></div><time>۱۸ مرداد ۱۴۰۵</time></header><div class="discussion-message">ماندگاری این محصول چقدر است؟</div><div class="discussion-actions"><button class="discussion-action discussion-thread-toggle" aria-expanded="false">مشاهده پاسخ‌ها (۱)</button><button class="discussion-action">پاسخ</button></div></article><div class="discussion-children discussion-thread-replies" hidden><div class="discussion-node"><article class="discussion-card"><header class="discussion-card-head"><div class="discussion-author-row"><b class="discussion-author">مدیریت چویل</b><span class="discussion-badge is-admin">مدیریت چویل</span></div><time>۱۸ مرداد ۱۴۰۵</time></header><div class="discussion-message">ماندگاری با توجه به شرایط استفاده متفاوت است.</div></article></div></div></div></div><form class="list discussion-form"><label>نظر یا پرسش شما</label><textarea class="input" placeholder="متن خود را بنویسید"></textarea><label class="discussion-question-check"><input type="checkbox"><span>سوالی در مورد محصول نوشتید؟</span></label><button class="btn">ثبت پیام</button></form></div></section>
  </main>`;
}

function cart() {
  return `<main class="container section" data-page="cart"><h1>سبد خرید</h1><div class="cart-stage"><section class="list cart-panel">${products.slice(0, 2).map((p, index) => `<article class="card cart-item cart-line"><a class="cart-line-media"><img class="thumb" src="${placeholder}" alt="${p.title}"></a><div class="cart-line-info"><h3>${p.title}</h3><p class="cart-volume"><span>حجم انتخاب‌شده</span><b>${index ? '۵۰ میلی‌لیتر' : '۱۰۰ میلی‌لیتر'}</b></p><p class="cart-stock">۵ عدد موجود</p></div><div class="cart-line-unit"><small>قیمت واحد</small><b>${p.price}</b></div><div class="cart-quantity"><button>−</button><output>۱</output><button>+</button></div><div class="cart-line-total"><small>جمع این کالا</small><b>${p.price}</b></div><div class="cart-line-actions"><button class="btn ghost">خرید بعدی</button><button class="cart-remove-btn">حذف</button></div></article>`).join('')}<div class="card cart-summary"><p><span>جمع کالاها</span><b>۱۳٬۸۳۰٬۰۰۰ تومان</b></p><h3><span>قابل پرداخت</span><b>۱۳٬۸۳۰٬۰۰۰ تومان</b></h3></div></section></div></main>`;
}

function checkout() {
  return `<main class="container section" data-page="checkout"><header class="checkout-page-head"><h1>تکمیل خرید</h1><p>اطلاعات ارسال و روش پرداخت را بررسی کنید.</p></header><form id="checkoutForm" class="card list checkout-experience">
    <section class="checkout-form-block checkout-receiver-block"><header><span>گیرنده</span><h2>اطلاعات تحویل سفارش</h2></header><div class="checkout-fields"><label class="checkout-field"><span>نام گیرنده</span><input class="input" value="کاربر چویل"></label><label class="checkout-field"><span>شماره موبایل گیرنده</span><input class="input" value="09120000000"></label></div></section>
    <section class="checkout-form-block checkout-delivery-block"><header><span>ارسال</span><h2>نشانی و روش ارسال</h2></header><div class="checkout-fields"><label class="checkout-field"><span>استان</span><input class="input" value="تهران"></label><label class="checkout-field"><span>شهر</span><input class="input" value="تهران"></label><label class="checkout-field checkout-field-wide"><span>نشانی کامل</span><textarea class="input">خیابان نمونه، پلاک ۱۲</textarea></label><label class="checkout-field checkout-field-wide"><span>روش ارسال</span><select><option>پست پیشتاز</option></select></label></div></section>
    <section class="checkout-form-block checkout-payment-block"><header><span>پرداخت</span><h2>تخفیف و روش پرداخت</h2></header><div class="checkout-fields"><label class="checkout-field"><span>کد تخفیف</span><input class="input"></label><label class="checkout-field"><span>روش پرداخت</span><select><option>پرداخت مستقیم زرین‌پال</option></select></label></div></section>
    <button class="btn checkout-continue">بازبینی و ادامه پرداخت</button>
  </form></main>`;
}

function contact() {
  return `<main class="container section support-page" data-page="contact"><div class="support-page-shell"><section class="card support-start"><header class="support-start-head"><div><span class="panel-eyebrow">پشتیبانی چویل</span><h1>چه مشکلی پیش آمده؟</h1><p class="muted">موضوع و توضیحات را بنویسید؛ ادامه گفت‌وگو در همین صفحه نمایش داده می‌شود.</p></div><span class="support-availability"><i></i> پاسخ‌گویی فعال</span></header><form class="support-start-form"><div class="support-contact-grid"><label><span>نام و نام خانوادگی</span><input class="input"></label><label><span>شماره موبایل</span><input class="input"></label><label><span>ایمیل</span><input class="input"></label><label><span>موضوع تیکت</span><input class="input"></label></div><label class="contact-message-field"><span>توضیحات</span><textarea class="input contact-message" rows="7"></textarea></label><div class="support-form-footer"><label class="support-file-picker"><span>پیوست اختیاری</span><input class="input" type="file"></label><button class="btn">ارسال و شروع گفت‌وگو</button></div></form></section></div></main>`;
}

function ticketChat() {
  const messages = Array.from({ length: 12 }, (_, index) => `<article class="chat-message ${index % 2 ? 'from-admin' : 'from-user'}"><small>${index % 2 ? 'پشتیبان چویل' : 'کاربر'}</small><p>${index % 2 ? 'پیام شما بررسی شد؛ نتیجه را همین‌جا اطلاع می‌دهیم.' : 'این یک پیام نمونه برای بررسی ارتفاع و اسکرول گفت‌وگو است.'}</p>${index === 2 ? '<button class="chat-attachment" type="button"><span>📎 تصویر-محصول.png</span><small>۴۸۰ کیلوبایت</small></button>' : ''}<time>۱۴۰۵/۰۵/۱۳، ۱۲:۳۰</time></article>`).join('');
  return `<main class="container section support-page" data-page="contact"><div class="support-page-shell"><div id="supportChat"><section class="support-chat card customer-support-chat"><header class="support-chat-header"><div><div class="support-chat-heading"><span class="support-orb"></span><b>پیگیری سفارش نمونه</b></div><p class="muted">شروع گفت‌وگو: امروز</p></div><div class="support-header-actions"><span class="ticket-status ticket-status-open">باز</span><button class="btn ghost" type="button">بستن تیکت</button></div></header><div class="support-chat-body">${messages}</div><form class="support-reply-form"><label class="chat-file"><input type="file"><span><svg class="ticket-icon-paperclip" viewBox="0 0 24 24" aria-hidden="true"><path d="m21.4 11.1-9.1 9.1a6 6 0 0 1-8.5-8.5L13 2.6a4 4 0 0 1 5.7 5.6l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5"></path></svg><b>پیوست</b></span></label><textarea class="input chat-textarea" rows="1" placeholder="پیام خود را بنویسید..."></textarea><button class="chat-send" type="button"><svg class="ticket-icon-send" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5"></path><path d="m6.5 10.5 5.5-5.5 5.5 5.5"></path></svg><b>ارسال</b></button></form></section></div></div></main>`;
}

function productEditor() {
  return `<main class="container section account-shell-page admin-shell-page" data-page="admin">
    <header class="panel-page-head"><div><span class="panel-eyebrow">محصولات</span><h1>افزودن محصول</h1></div></header>
    <form class="card list admin-resource-form" style="max-width:920px;margin-inline:auto">
      <input class="input" value="عطر نمونه چویل" aria-label="عنوان محصول">
      <div class="admin-upload-field admin-upload-field-fancy" data-upload-field="thumbnail">
        <input type="hidden" name="thumbnail" value="${placeholder}">
        <label class="admin-file-picker"><input type="file" accept="image/jpeg,image/png,image/webp,image/gif"><span class="file-icon">تصویر</span><b>تغییر تصویر</b><small>تصویر فعلی محصول؛ برای تغییر، فایل جدید انتخاب کنید</small></label>
        <div class="admin-upload-preview"><img src="${placeholder}" alt="پیش‌نمایش تصویر اصلی محصول"><a class="upload-preview-link">نمایش اندازه اصلی</a></div>
      </div>
      <input class="input" value="تصویر عطر نمونه چویل" aria-label="متن جایگزین تصویر">
      <div class="admin-editor-field" data-rich-editor-field><label>توضیحات کامل</label><div class="editor-toolbar" role="toolbar"><div class="editor-tool"><button type="button">بولد ⌄</button><div class="editor-popover editor-weight-options"><button><span class="rt-weight-700">نیمه‌بولد</span><small>۷۰۰</small></button><button><span class="rt-weight-800">بولد</span><small>۸۰۰</small></button><button><span class="rt-weight-900">خیلی بولد</span><small>۹۰۰</small></button></div></div><div class="editor-tool"><button type="button">هایلایت ⌄</button><div class="editor-popover editor-highlight-options"><button><i class="rt-highlight-yellow"></i><span>زرد</span></button><button><i class="rt-highlight-green"></i><span>سبز</span></button><button><i class="rt-highlight-rose"></i><span>صورتی</span></button></div></div><button type="button">لینک</button></div><div class="rich-editor" contenteditable="true"><p><span class="rt-weight-900">توضیحات محصول</span> را انتخاب و همان‌جا قالب‌بندی کنید.</p><p><mark class="rt-highlight-yellow">پیش‌نمایش واقعی هایلایت</mark> در ویرایشگر نمایش داده می‌شود.</p></div></div>
      <div class="admin-check-picker admin-category-tree-picker"><b>دسته‌بندی و مشخصات محصول</b><div class="admin-check-list admin-category-tree">
        <section class="admin-category-tree-group"><h4>گروه بویایی</h4><div class="admin-category-tree-option" style="--category-depth:0"><label class="check-row"><input type="checkbox" checked> <span>چوبی</span></label><div class="admin-category-tree-children"><div class="admin-category-tree-option" style="--category-depth:1"><label class="check-row"><input type="checkbox"> <span>صندل</span></label></div></div></div><div class="admin-category-tree-option" style="--category-depth:0"><label class="check-row"><input type="checkbox"> <span>مرکباتی</span></label></div></section>
        <section class="admin-category-tree-group"><h4>فصل مناسب</h4><div class="admin-category-tree-option" style="--category-depth:0"><label class="check-row"><input type="checkbox" checked> <span>زمستان</span></label></div><div class="admin-category-tree-option" style="--category-depth:0"><label class="check-row"><input type="checkbox"> <span>تابستان</span></label></div></section>
      </div></div>
      <button class="btn" type="button">ذخیره محصول</button>
    </form>
  </main>`;
}

function categoryEditor() {
  return `<main class="container section account-shell-page admin-shell-page" data-page="admin"><header class="panel-page-head"><div><span class="panel-eyebrow">دسته‌بندی‌ها</span><h1>افزودن دسته‌بندی</h1></div></header><form class="card list" style="max-width:980px;margin-inline:auto"><input class="input" value="گروه بویایی" aria-label="عنوان دسته‌بندی"><section class="admin-category-branch-editor"><header><div><b>زیرمجموعه</b><small>هر زیرمجموعه می‌تواند زیرمجموعه‌های بعدی خودش را داشته باشد.</small></div><button class="btn secondary" type="button">افزودن</button></header><div class="admin-category-branch-list"><article class="admin-category-branch-node" style="--category-depth:0"><div class="admin-category-branch-row"><label><span>عنوان زیرمجموعه</span><input class="input" value="چوبی"></label><button class="btn ghost" type="button">افزودن زیرمجموعه</button><span class="admin-category-existing">ثبت‌شده</span></div><div class="admin-category-branch-list is-nested"><article class="admin-category-branch-node" style="--category-depth:1"><div class="admin-category-branch-row"><label><span>عنوان زیرمجموعه</span><input class="input" value="صندل"></label><button class="btn ghost" type="button">افزودن زیرمجموعه</button><span class="admin-category-existing">ثبت‌شده</span></div></article></div></article><article class="admin-category-branch-node" style="--category-depth:0"><div class="admin-category-branch-row"><label><span>عنوان زیرمجموعه</span><input class="input" value="مرکباتی"></label><button class="btn ghost" type="button">افزودن زیرمجموعه</button><button class="admin-category-remove" type="button">حذف</button></div></article></div></section><label><input type="checkbox" checked> نمایش داده شود</label><button class="btn" type="button">ذخیره</button></form></main>`;
}

function auth(title) {
  const register = title === 'ثبت‌نام';
  return `<main class="container section auth-page" data-page="${register ? 'register' : 'login'}"><section class="auth-shell ${register ? 'register-shell' : ''}"><header class="auth-head"><span class="panel-eyebrow">${register ? 'حساب جدید' : 'حساب چویل'}</span><h1>${title}</h1><p>${register ? 'اطلاعات اصلی را وارد کنید؛ شماره موبایل در مرحله بعد تأیید می‌شود.' : 'برای دیدن سفارش‌ها و ادامه خرید وارد حساب شوید.'}</p></header><form class="card list auth-card"><label class="field-label"><span>${register ? 'نام و نام خانوادگی' : 'موبایل، ایمیل یا نام کاربری'}</span><input class="input"></label>${register ? '<label class="field-label"><span>شماره موبایل</span><input class="input" dir="ltr"></label><label class="field-label"><span>ایمیل <small>اختیاری</small></span><input class="input" dir="ltr"></label>' : ''}<label class="field-label"><span>رمز عبور</span><input class="input" type="password"></label>${register ? '' : '<label class="check-row"><input type="checkbox"> مرا به خاطر بسپار</label>'}<button class="btn auth-submit">${register ? 'ادامه و تأیید شماره' : 'ورود به حساب'}</button></form></section></main>`;
}

function userPasswordSettings() {
  return `<main class="container section account-shell-page" data-page="user-panel"><header class="panel-page-head"><div><span class="panel-eyebrow">حساب من</span><h1>حساب کاربری</h1></div></header><div class="panel premium-panel"><aside class="card side"><div class="side-identity"><span class="side-avatar">چ</span><div><b>حساب چویل</b><small>دسترسی‌های اصلی</small></div></div><a>نمای کلی</a><a class="active">تنظیمات</a></aside><div id="panel"><section id="settings" class="card panel-section settings-panel"><div class="panel-section-intro"><div><span class="panel-eyebrow">تنظیمات حساب</span><h2>اطلاعات و ترجیحات حساب</h2><p class="muted">اطلاعات تماس، نشانی پیش‌فرض و شیوه نمایش حساب را مدیریت کنید.</p></div></div><form class="settings-form list"><section class="settings-block"><div class="settings-block-head"><h3>اطلاعات حساب</h3></div><div class="settings-grid"><label>نام و نام خانوادگی<input class="input" value="کاربر چویل"></label><label>ایمیل<input class="input" value="user@example.com" dir="ltr"></label><label>شماره موبایل<div class="account-mobile-control"><input class="input" value="09120000000" readonly><button class="btn ghost" type="button">تغییر و تأیید شماره</button></div></label><label>تم حساب<select class="input"><option>سبز چویل</option></select></label></div></section><section class="settings-block"><div class="settings-block-head"><h3>اطلاعیه‌های فروشگاه</h3></div><label class="check-row"><input type="checkbox" checked> دریافت اطلاعیه‌ها فعال باشد</label><div class="settings-grid"><label>ایمیل اطلاعیه<input class="input" value="user@example.com"></label><label>موبایل اطلاعیه<input class="input" value="09120000000"></label></div></section><section class="settings-block"><div class="settings-block-head"><h3>نشانی پیش‌فرض خرید</h3></div><div class="settings-grid"><label>استان<input class="input" value="تهران"></label><label>شهر<input class="input" value="تهران"></label></div><label>نشانی کامل<textarea class="input">خیابان نمونه، پلاک ۱۲</textarea></label></section><div class="settings-save-row"><button class="btn" type="button">ذخیره تنظیمات حساب</button></div></form><form class="settings-form list account-password-form"><section class="settings-block password-settings-block"><div class="settings-block-head"><h3>تغییر رمز عبور</h3></div><div class="settings-grid"><label>رمز عبور فعلی<input class="input" type="password"></label><label>رمز عبور جدید<input class="input" type="password"></label><label>تکرار رمز عبور جدید<input class="input" type="password"></label></div></section><div class="settings-save-row"><button class="btn" type="button">تغییر رمز عبور</button></div></form></section></div></div></main>`;
}

function comparePage() {
  return `<main class="container section commerce-page" data-page="compare"><header class="page-heading compact"><div><span class="panel-eyebrow">انتخاب دقیق‌تر</span><h1>مقایسه محصولات</h1></div><a class="page-heading-link">افزودن محصول</a></header><section class="card"><div class="scroll-box"><table class="table" style="min-width:720px"><thead><tr><th>ویژگی</th><th>عطر زمستانی</th><th>رایحه بهاری</th></tr></thead><tbody><tr><th>حجم</th><td>۵۰ میلی‌لیتر</td><td>۱۰۰ میلی‌لیتر</td></tr><tr><th>قیمت</th><td>۱,۲۵۰,۰۰۰ تومان</td><td>۹۸۰,۰۰۰ تومان</td></tr></tbody></table></div></section></main>`;
}

function invoicePage() {
  return `<main class="container section commerce-page" data-page="invoice"><header class="page-heading compact"><div><span class="panel-eyebrow">جزئیات خرید</span><h1>فاکتور سفارش</h1></div><a class="page-heading-link">سفارش‌ها</a></header><section class="card invoice-premium"><div class="section-title"><div><small>شماره سفارش</small><h2>CHV-2026-000002</h2></div><b>پرداخت‌شده</b></div><div class="scroll-box"><table class="table"><thead><tr><th>محصول</th><th>حجم</th><th>تعداد</th><th>مبلغ</th></tr></thead><tbody><tr><td>عطر زمستانی</td><td>۵۰ میلی‌لیتر</td><td>۱</td><td>۱,۲۵۰,۰۰۰ تومان</td></tr></tbody></table></div></section></main>`;
}

function trackingPage() {
  return `<main class="container section tracking-page" data-page="tracking"><article class="tracking-premium"><header class="tracking-premium-hero"><div><span>سفارش CHV-2026-000002</span><h1>آماده‌سازی</h1><p>سفارش در حال بسته‌بندی و آماده‌سازی است.</p></div><div class="tracking-progress-ring" style="--progress:60"><b>۶۰٪</b><small>پیشرفت</small></div></header><section class="tracking-main-card"><div class="tracking-stepper">${['ثبت سفارش','تأیید پرداخت','آماده‌سازی','تحویل به پست','تحویل سفارش'].map((x,i)=>`<article class="${i<3?'done':''} ${i===2?'current':''}"><i>${i<2?'✓':i+1}</i><div><b>${x}</b><small>وضعیت سفارش</small></div></article>`).join('')}</div></section></article></main>`;
}

function statusPage(type) {
  if (type === 'security') return `<main class="container section auth-page security-page" data-page="security"><section class="auth-shell security-shell"><header class="auth-head"><span class="panel-eyebrow">تنظیمات ورود</span><h1>امنیت حساب</h1><p>ورود دومرحله‌ای مدیران و مدیران محصول از این بخش مدیریت می‌شود.</p></header><section id="securityPanel" class="list"><section class="card mfa-wizard-card"><div class="mfa-wizard-head"><div><span class="panel-eyebrow">امنیت حساب</span><h2>ورود دومرحله‌ای</h2><p class="muted">با برنامه Authenticator یک لایه محافظتی دیگر به ورود حساب اضافه کنید.</p></div></div><div class="mfa-status"><span></span><div><b>ورود دومرحله‌ای غیرفعال است</b><p>فعال‌سازی آن اختیاری است و هر زمان بخواهید می‌توانید غیرفعالش کنید.</p></div></div><ol class="mfa-steps"><li class="is-active"><b>۱</b><span>تأیید رمز عبور</span></li><li><b>۲</b><span>اسکن QR یا ورود کلید</span></li><li><b>۳</b><span>تأیید کد ۶ رقمی</span></li></ol><form class="list mfa-action-form"><label>رمز عبور فعلی<input class="input" type="password"></label><button class="btn" type="button">شروع فعال‌سازی</button></form><div style="height:260px" aria-hidden="true"></div><p class="muted">ادامه محتوای آزمایشی برای سنجش اسکرول صفحه</p></section></section></section></main>`;
  if (type === 'terms') return `<main class="container section legal-page" data-page="terms"><article class="card legal-card"><header class="legal-head"><span class="panel-eyebrow">قوانین فروشگاه</span><h1>قوانین</h1></header><p>استفاده از چویل به معنی پذیرش قوانین خرید، پرداخت، ارسال و پشتیبانی فروشگاه است.</p><div class="legal-actions"><a class="btn ghost">پرسش از پشتیبانی</a><a class="btn">مشاهده محصولات</a></div></article></main>`;
  return `<main class="container section commerce-page" data-page="payment-result"><header class="page-heading compact"><div><span class="panel-eyebrow">وضعیت تراکنش</span><h1>نتیجه پرداخت</h1></div></header><article class="payment-result-card success"><span class="payment-result-icon">✓</span><h1>پرداخت با موفقیت تأیید شد</h1><p>سفارش ثبت شده و برای آماده‌سازی ارسال شد.</p><div class="row"><a class="btn">مشاهده سفارش‌ها</a><a class="btn ghost">پشتیبانی پرداخت</a></div></article></main>`;
}

function panel(admin = false) {
  return `<main class="container section account-shell-page ${admin ? 'admin-shell-page' : ''}"><header class="panel-page-head"><div><span class="panel-eyebrow">${admin ? 'مدیریت فروشگاه' : 'حساب من'}</span><h1>${admin ? 'پنل مدیریت چویل' : 'حساب کاربری'}</h1></div><a class="btn">ادامه خرید</a></header><div class="panel premium-panel"><aside class="card side"><div class="side-identity"><span class="side-avatar">چ</span><div><b>${admin ? 'مدیریت چویل' : 'حساب چویل'}</b><small>دسترسی‌های اصلی</small></div></div>${['نمای کلی', 'سفارش‌ها', 'کیف پول', 'اعلان‌ها', 'تنظیمات'].map((x, i) => `<a class="${i === 0 ? 'active' : ''}">${x}</a>`).join('')}</aside><section class="list"><div class="grid three"><article class="card"><span class="muted">سفارش‌ها</span><h2>۱۲</h2></article><article class="card"><span class="muted">اعلان‌های خوانده‌نشده</span><h2>۳</h2></article><article class="card"><span class="muted">اعتبار کیف پول</span><h2>۲٬۰۰۰٬۰۰۰ تومان</h2></article></div><section class="card"><h2>آخرین فعالیت‌ها</h2><div class="table-wrap"><table class="table"><thead><tr><th>عنوان</th><th>وضعیت</th><th>تاریخ</th><th>عملیات</th></tr></thead><tbody><tr><td>سفارش نمونه با عنوان طولانی</td><td>آماده‌سازی</td><td>۱۴۰۵/۰۵/۰۵</td><td><button class="btn ghost">مشاهده</button></td></tr></tbody></table></div></section></section></div></main>`;
}

function bodyFor(urlPath) {
  if (urlPath === '/') return home();
  if (urlPath === '/products') return catalog();
  if (urlPath === '/product') return product();
  if (urlPath === '/cart') return cart();
  if (urlPath === '/contact') return contact();
  if (urlPath === '/audit-ticket') return ticketChat();
  if (urlPath === '/audit-product-editor') return productEditor();
  if (urlPath === '/audit-category-editor') return categoryEditor();
  if (urlPath === '/user-panel') return panel(false);
  if (urlPath === '/audit-user-settings') return userPasswordSettings();
  if (urlPath === '/audit-admin') return panel(true);
  if (urlPath === '/register') return auth('ثبت‌نام');
  if (urlPath === '/checkout') return checkout();
  if (urlPath === '/compare') return comparePage();
  if (urlPath === '/invoice') return invoicePage();
  if (urlPath === '/tracking') return trackingPage();
  if (urlPath === '/payment-result') return statusPage('payment');
  if (urlPath === '/security') return statusPage('security');
  if (urlPath === '/terms') return statusPage('terms');
  return auth('ورود');
}

function announcementPreview(urlPath) {
  if (urlPath !== '/') return { before: '', after: '' };
  return {
    before: '<aside class="site-message announcement is-text is-pinned" data-site-message><span class="site-message-content"><span>ارسال رایگان برای سفارش‌های منتخب امروز</span></span></aside>',
    after: `<aside class="site-message announcement is-banner is-dismissible" data-site-message><a class="site-message-content" href="/products"><img class="site-message-banner" src="${placeholder}" alt="بنر فروش ویژه چویل"></a><button type="button" aria-label="بستن پیام">×</button></aside>`
  };
}

function documentFor(urlPath) {
  const messages = announcementPreview(urlPath);
  return `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>پیش‌نمایش ممیزی چویل</title>${cssLinks}<style>body{margin:0}.audit-note{position:fixed;inset:auto .5rem .5rem auto;z-index:1000;background:#17251f;color:#fff;padding:.35rem .6rem;border-radius:.5rem;font:12px sans-serif;opacity:.72}</style></head><body class="is-ready">${messages.before}${nav()}${messages.after}${bodyFor(urlPath)}${footer()}<small class="audit-note">داده‌های ساختگی؛ بدون اتصال خارجی</small></body></html>`;
}

const server = http.createServer((req, res) => {
  const urlPath = new URL(req.url, `http://${req.headers.host}`).pathname;
  if (urlPath.startsWith('/assets/css/')) {
    const file = path.basename(urlPath);
    if (!cssFiles.includes(file)) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': 'text/css; charset=utf-8', 'cache-control': 'no-store' });
    fs.createReadStream(path.join(root, 'src', 'styles', file)).pipe(res);
    return;
  }
  if (urlPath === placeholder) {
    res.writeHead(200, { 'content-type': 'image/svg+xml', 'cache-control': 'no-store' });
    fs.createReadStream(path.join(root, 'public', 'img-placeholder.svg')).pipe(res);
    return;
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(documentFor(urlPath));
});

server.listen(port, '127.0.0.1', () => {
  process.stdout.write(`Visual audit preview: http://127.0.0.1:${port}\n`);
});
