/* Chavill JS chunk: admin resources and admin ticket interactions. */
var adminTicketRefreshTimer = null;
var adminTicketMutationInFlight = false;
var adminResources = {
  products: {
    title: 'محصولات',
    endpoint: '/admin/products',
    columns: ['title', 'sku', 'productCode', 'price', 'stock', 'status'],
    fields: [
      { name: 'title', label: 'عنوان محصول', required: true },
      { name: 'thumbnail', label: 'تصویر اصلی محصول', type: 'upload' },
      { name: 'imageAlt', label: 'متن جایگزین تصویر؛ برای دسترس‌پذیری و سئو' },
      { name: 'shortDescription', label: 'توضیح کوتاه' },
      { name: 'description', label: 'توضیحات کامل', type: 'richtext', required: true },
      { name: 'volumeOptions', label: 'حجم‌های محصول', type: 'volume-list', required: true },
      { name: 'boxes', label: 'باکس‌های ارسال محصول (اختیاری)', type: 'box-list' },
      { name: 'tagsText', label: 'برچسب‌ها؛ با ویرگول جدا کنید' },
      { name: 'categories', label: 'دسته‌بندی و مشخصات محصول', type: 'category-tree-picker', source: 'categories', optional: true, multiple: true },
      { name: 'offerActive', label: 'آفر فعال باشد', type: 'checkbox' },
      { name: 'offerPercent', label: 'درصد آفر (۱ تا ۹۰)', type: 'number' },
      // Minutes, not a deadline. Picking a date meant working out "what time is
      // it now, plus six hours" in the admin's head and typing the answer; the
      // server does that arithmetic instead and stores the instant it lands on.
      { name: 'offerMinutes', label: 'مدت آفر به دقیقه؛ خالی یعنی بدون پایان', type: 'number' },
      { name: 'status', label: 'وضعیت', type: 'select', options: [['active', 'فعال'], ['draft', 'پیش‌نویس'], ['inactive', 'غیرفعال']] }
    ],
    beforeSave(payload) {
      if (payload.offerPercent) payload.offerPercent = Number(payload.offerPercent);
      if (payload.tagsText) {
        payload.tags = payload.tagsText.split(',').map((tag) => tag.trim()).filter(Boolean);
      }
      delete payload.tagsText;
      return payload;
    }
  },
  categories: {
    title: 'دسته‌بندی‌ها',
    endpoint: '/admin/categories',
    columns: ['title', 'childCount', 'visible'],
    /**
     * The list shows roots; subcategories live inside their root's edit view.
     *
     * The endpoint still returns every category at every depth -- the branch
     * editor needs the whole tree to draw, and the search below still reaches
     * into it -- but a flat list of all of them was showing the same «مسیر
     * دسته‌بندی» prefix over and over and gave no sense of the shape. A root
     * per row, with a count of what is under it, is the shape; «ویرایش» is
     * where that subtree is managed, at any depth.
     */
    listRows(rows = []) {
      // The count is worked out here, from the whole tree, and attached to the
      // root it belongs to. The cell renderer cannot do it: it runs while the
      // table markup is still being built, before the full list has been
      // written into the page, so it would be counting the previous render.
      const descendants = new Map();
      for (const row of rows) {
        for (const ancestor of (row.pathIds || []).slice(0, -1)) {
          descendants.set(String(ancestor), (descendants.get(String(ancestor)) || 0) + 1);
        }
      }
      return rows
        .filter((row) => !row.parentId)
        .map((row) => ({ ...row, childCount: descendants.get(String(row._id)) || 0 }));
    },
    fields: [
      { name: 'title', label: 'عنوان دسته‌بندی', required: true },
      { name: 'children', label: 'زیرمجموعه', type: 'category-branch-editor' },
      { name: 'visible', label: 'نمایش داده شود', type: 'checkbox' }
    ]
  },
  users: {
    title: 'کاربران',
    endpoint: '/admin/users',
    columns: ['fullName', 'username', 'customerSegment', 'successfulOrders', 'totalSpent', 'role', 'status', 'walletBalance', 'lastSeenAt'],
    // Every field on the account an admin may legitimately change, in one form.
    // The rest of the User document is deliberately not here: the password and
    // the two-factor secrets are write-only credentials with their own reset
    // flows, the referral code is a permanent identifier other records point
    // at, active sessions are revoked by changing the status rather than by
    // hand, and preferences belong to the customer. The server keeps its own
    // allowlist -- adding a field here alone would not be enough to save it.
    fields: [
      { name: 'fullName', label: 'نام و نام خانوادگی', hint: 'همان‌طور که در سفارش‌ها و فاکتورها نمایش داده می‌شود.' },
      { name: 'username', label: 'نام کاربری', dir: 'ltr', maxLength: 60, hint: '۳ تا ۶۰ کاراکتر، فقط حروف انگلیسی، عدد، نقطه، خط تیره یا زیرخط. کاربر با همین نام وارد حسابش می‌شود.' },
      { name: 'mobile', label: 'شماره موبایل', dir: 'ltr', maxLength: 20, hint: 'با ۰۹ شروع شود؛ خالی گذاشتن یعنی شماره فعلی دست‌نخورده بماند.' },
      { name: 'email', label: 'ایمیل', dir: 'ltr', maxLength: 160, hint: 'خالی گذاشتن یعنی ایمیل فعلی دست‌نخورده بماند.' },
      { name: 'role', label: 'نقش', type: 'select', captioned: true, options: [['customer', 'مشتری'], ['product_manager', 'مدیر محصول'], ['admin', 'مدیر']] },
      { name: 'status', label: 'وضعیت حساب', type: 'select', captioned: true, hint: '«بن سخت‌افزاری» نشست‌ها را فوراً لغو و دستگاه را مسدود می‌کند (نوبت ۱ تا ۳: ۲۴ ساعته، نوبت ۴: دائمی). «حذف کامل حساب» غیرقابل بازگشت است.', options: [['active', 'فعال'], ['blocked', 'بن اکانت (مسدود موقت)'], ['hardware_banned', 'بن سخت‌افزاری'], ['inactive', 'حذف کامل حساب']] },
      { name: 'password', label: 'تغییر رمز عبور', type: 'password-optional', dir: 'ltr', maxLength: 128, placeholder: 'رمز عبور جدید (اختیاری)', hint: 'در صورت عدم نیاز به تغییر رمز، خالی بگذارید (حداقل ۸ کاراکتر).' },
      { name: 'walletAdjustment', label: 'افزودن اعتبار کیف پول', type: 'number', wallet: true, hint: 'مبلغ به تومان. برای کم کردن اعتبار، عدد منفی وارد کنید. خالی بگذارید تا موجودی تغییر نکند.' },
      { name: 'walletAdjustmentNote', label: 'دلیل تغییر اعتبار', type: 'textarea', wallet: true, hint: 'بین ۸ تا ۵۰۰ کاراکتر. در سوابق مالی کاربر ثبت و برای حسابرسی نگهداری می‌شود.' }
    ],
    createDisabled: true,
    deleteDisabled: true,
    beforeSave(payload) {
      if (typeof payload.username === 'string') payload.username = payload.username.trim().toLowerCase();
      if (typeof payload.email === 'string') payload.email = payload.email.trim().toLowerCase();
      if (typeof payload.mobile === 'string') payload.mobile = payload.mobile.trim();
      if (typeof payload.password === 'string') {
        const raw = payload.password;
        if (!raw.trim()) delete payload.password;
      }
      return payload;
    }
  },
  orders: {
    title: 'سفارش‌ها',
    endpoint: '/admin/orders',
    columns: ['orderNumber', 'user', 'createdAt', 'status', 'statusLabel', 'paymentStatus', 'shippingCost', 'finalAmount'],
    fields: [
      { name: 'status', label: 'مرحله سفارش', type: 'select', options: [['pending', 'ثبت سفارش'], ['paid', 'تأیید پرداخت'], ['processing', 'آماده‌سازی'], ['shipped', 'تحویل به پست'], ['delivered', 'تحویل داده شده'], ['canceled', 'لغو شده'], ['refunded', 'مرجوع/بازگشت وجه'], ['custom', 'وضعیت دیگر']] },
      { name: 'statusLabel', label: 'متن وضعیت دیگر' },
      { name: 'shippingMethodTitle', label: 'عنوان روش ارسال' },
      { name: 'trackingCode', label: 'کد رهگیری' },
      { name: 'trackingUrl', label: 'لینک رهگیری' },
      { name: 'note', label: 'یادداشت این تغییر وضعیت', type: 'textarea' }
    ],
    createDisabled: true,
    deleteDisabled: false
  },
  shippingMethods: {
    title: 'روش‌های ارسال',
    endpoint: '/admin/shippingMethods',
    columns: ['title', 'cost', 'active'],
    fields: [
      { name: 'title', label: 'عنوان روش ارسال', required: true },
      { name: 'cost', label: 'قیمت ارسال', type: 'number', required: true },
      { name: 'description', label: 'توضیحات', type: 'textarea' },
      { name: 'active', label: 'فعال باشد', type: 'checkbox' }
    ]
  },
  campaigns: {
    title: 'کمپین‌ها',
    endpoint: '/admin/campaigns',
    columns: ['utmCampaign', 'utmId', 'active', 'order'],
    fields: [
      { name: 'poster', label: 'تصویر بنر کمپین (موبایل و دسکتاپ)', type: 'upload', required: true, hint: 'ابعاد پیشنهادی: ۱۶۰۰×۶۴۰ پیکسل (افقی - نسبت ۵ به ۲) — سازگار با نمایش کامل در موبایل و دسکتاپ' },
      { name: 'link', label: 'لینک مقصد' },
      { name: 'startsAt', label: 'شروع نمایش', type: 'datetime-local' },
      { name: 'endsAt', label: 'پایان نمایش', type: 'datetime-local' },
      { name: 'order', label: 'ترتیب نمایش', type: 'number' },
      { name: 'active', label: 'فعال باشد', type: 'checkbox' },
      { name: 'experimentEnabled', label: 'این پوستر در تست A/B باشد', type: 'checkbox', experiment: true },
      { name: 'experimentKey', label: 'نام مشترک تست', experiment: true },
      { name: 'experimentVariant', label: 'نسخه این پوستر', type: 'select', options: [['A', 'نسخه A'], ['B', 'نسخه B']], experiment: true },
      { name: 'experimentWeight', label: 'درصد نمایش نسخه A', type: 'number', experiment: true },
      { name: 'utmSource', label: 'منبع ورود', utm: true },
      { name: 'utmMedium', label: 'نوع جایگاه', utm: true },
      { name: 'utmCampaign', label: 'نام گزارش کمپین', utm: true },
      { name: 'utmTerm', label: 'گروه مخاطب (اختیاری)', utm: true },
      { name: 'utmContent', label: 'نسخه محتوا', utm: true },
      { name: 'utmId', label: 'شناسه ثابت کمپین', utm: true }
    ]
  },
  discounts: {
    title: 'کدهای تخفیف',
    endpoint: '/admin/discounts',
    columns: ['code', 'type', 'amount', 'expiresAt', 'active'],
    fields: [
      { name: 'code', label: 'کد تخفیف', required: true },
      { name: 'type', label: 'نوع تخفیف', type: 'select', options: [['percentage', 'درصدی'], ['fixed', 'مبلغ ثابت']] },
      { name: 'amount', label: 'مقدار تخفیف', type: 'number', required: true },
      { name: 'minOrderAmount', label: 'حداقل مبلغ سفارش', type: 'number' },
      { name: 'usageLimit', label: 'سقف استفاده کلی', type: 'number' },
      { name: 'perUserUsageLimit', label: 'سقف استفاده هر کاربر', type: 'number' },
      { name: 'expiresAt', label: 'تاریخ پایان', type: 'datetime-local' },
      { name: 'active', label: 'فعال باشد', type: 'checkbox' }
    ]
  },
  tickets: {
    title: 'پشتیبانی',
    endpoint: '/admin/tickets',
    columns: ['subject', 'user', 'status', 'priority'],
    fields: [
      { name: 'status', label: 'وضعیت', type: 'select', options: [['open', 'باز'], ['pending_user', 'در انتظار کاربر'], ['answered', 'پاسخ داده شده'], ['closed', 'بسته']] }
    ],
    createDisabled: true,
    deleteDisabled: false
  }
};

async function admin() {
  if (!currentAuth.loaded) {
    await refreshAuthNavigation();
  }

  if (currentAuth.user?.role !== 'admin') {
    location.replace('/');
    return;
  }

  document.body.classList.remove('admin-locked');
  document.body.classList.add('is-admin-page');

  const syncAdminMobileHeaderOffset = () => {
    const nav = document.querySelector('.nav');
    if (!nav) return;
    const height = Math.ceil(nav.getBoundingClientRect().height || 0);
    if (height > 0) {
      document.documentElement.style.setProperty('--admin-mobile-nav-height', `${height}px`);
    }
  };
  syncAdminMobileHeaderOffset();
  window.addEventListener('resize', syncAdminMobileHeaderOffset, { passive: true });
  if (typeof ResizeObserver === 'function') {
    const navEl = document.querySelector('.nav');
    if (navEl) new ResizeObserver(syncAdminMobileHeaderOffset).observe(navEl);
  }

  $$('.side a[href^="#"]').forEach((link) => {
    link.addEventListener('click', (event) => {
      event.preventDefault();
      const target = link.getAttribute('href');
      if (location.hash !== target) location.hash = target;
    });
  });
  $$('[data-admin-section]').forEach((button) => button.addEventListener('click', () => {
    const target = '#' + button.dataset.adminSection;
    if (location.hash !== target) location.hash = target;
  }));

  await renderAdminSection();
}

async function renderAdminSection() {
  const section = (location.hash || '#dashboard').replace('#', '');
  if (section !== 'tickets') {
    clearTimeout(adminTicketRefreshTimer);
    adminTicketRefreshTimer = null;
    disconnectTicketRealtime();
  }
  $$('.side a').forEach((link) => link.classList.toggle('active', link.getAttribute('href') === '#' + section));
  // Rendering a section counts as reading it, which is also what keeps an
  // already-open section from badging itself when something lands in it.
  markPanelSectionSeen(section);

  if (section === 'dashboard') {
    await renderAdminDashboard();
    return;
  }

  if (section === 'settings') {
    await renderSiteSettings();
    return;
  }

  if (section === 'notifications') {
    await renderAdminNotifications();
    return;
  }

  if (section === 'broadcasts') {
    renderBroadcastCenter();
    return;
  }

  const resource = adminResources[section];
  if (!resource) {
    $('#admin').innerHTML = '<div class="card">این بخش در پنل فعلی فعال نیست.</div>';
    return;
  }

  await renderAdminResource(section, resource);
}

async function renderAdminDashboardLegacy() {
  const stats = await api('/admin/stats').catch((error) => ({ error: error.message }));
  if (stats.error) {
    $('#admin').innerHTML = `<div class="card">${escapeHtml(stats.error)}</div>`;
    return;
  }

  const averageOrder = stats.orders ? Math.round(Number(stats.revenue || 0) / Number(stats.orders)) : 0;
  const actionCount = Number(stats.pendingOrders || 0) + Number(stats.failedPayments || 0) + Number(stats.lowStock?.length || 0);
  $('#admin').innerHTML = `
    <section class="card admin-dashboard-hero">
      <div class="admin-dashboard-copy"><span class="hero-kicker">امروز در فروشگاه</span><h2>فروش و سفارش‌ها</h2><p>${actionCount ? `${actionCount.toLocaleString('fa-IR')} مورد برای بررسی دارید.` : 'در حال حاضر مورد فوری برای پیگیری ندارید.'}</p><div class="panel-quick-actions"><a class="btn" href="#orders">سفارش‌ها</a><a class="btn secondary" href="#products">محصولات</a><a class="btn ghost" href="/analytics.html">گزارش فروش</a></div></div>
      <div class="admin-revenue-card"><small>فروش ثبت‌شده</small><b>${fmtHtml(stats.revenue)}</b><span>میانگین هر سفارش: ${fmtHtml(averageOrder)}</span></div>
    </section>
    <div class="admin-stat-grid">
      <article class="card stat-card"><span>کل سفارش‌ها</span><b>${Number(stats.orders || 0).toLocaleString('fa-IR')}</b><small>${Number(stats.pendingOrders || 0).toLocaleString('fa-IR')} سفارش در انتظار</small></article>
      <article class="card stat-card"><span>مشتریان</span><b>${Number(stats.users || 0).toLocaleString('fa-IR')}</b><small>${Number(stats.onlineUsers || 0).toLocaleString('fa-IR')} نفر آنلاین</small></article>
      <article class="card stat-card"><span>کاتالوگ</span><b>${Number(stats.products || 0).toLocaleString('fa-IR')}</b><small>${Number(stats.lowStock?.length || 0).toLocaleString('fa-IR')} محصول با موجودی کم</small></article>
      <article class="card stat-card ${stats.failedPayments ? 'has-warning' : ''}"><span>سلامت پرداخت</span><b>${Number(stats.failedPayments || 0).toLocaleString('fa-IR')}</b><small>پرداخت ناموفق ثبت‌شده</small></article>
    </div>
    <div class="admin-dashboard-columns">
      <section class="card admin-focus-card">
        <div class="section-title"><div><small>اولویت‌ها</small><h2>نیازمند بررسی</h2></div><span class="admin-health-dot ${actionCount ? 'needs-attention' : ''}">${actionCount ? 'پیگیری شود' : 'وضعیت خوب'}</span></div>
        <div class="admin-alert-list">
          <a class="admin-alert ${stats.pendingOrders ? 'attention' : ''}" href="#orders"><span>سفارش‌های در انتظار</span><b>${Number(stats.pendingOrders || 0).toLocaleString('fa-IR')}</b></a>
          <a class="admin-alert ${stats.failedPayments ? 'attention' : ''}" href="#orders"><span>پرداخت‌های ناموفق</span><b>${Number(stats.failedPayments || 0).toLocaleString('fa-IR')}</b></a>
          <a class="admin-alert ${stats.abandonedCarts ? 'attention' : ''}" href="/analytics.html"><span>سبدهای رهاشده</span><b>${Number(stats.abandonedCarts || 0).toLocaleString('fa-IR')}</b></a>
        </div>
      </section>
      <section class="card admin-inventory-card">
        <div class="section-title"><div><small>انبار</small><h2>موجودی کم</h2></div><a href="#products">مدیریت محصولات</a></div>
        <div class="admin-alert-list">${(stats.lowStock || []).slice(0, 5).map((product) => `<a class="admin-alert attention" href="#products"><span>${escapeHtml(product.title)}</span><b>${Number(product.stock || 0).toLocaleString('fa-IR')}</b></a>`).join('') || '<p class="admin-empty-state">موجودی همه محصولات مناسب است.</p>'}</div>
      </section>
    </div>
    <section class="card">
      <div class="section-title"><h2>آخرین سفارش‌ها</h2><a class="btn ghost" href="#orders">مشاهده همه</a></div>
      <div class="table-wrap"><table class="table"><thead><tr><th>شماره سفارش</th><th>مشتری</th><th>وضعیت</th><th>مبلغ</th></tr></thead><tbody>${(stats.recentOrders || []).map((order) => `<tr><td>${escapeHtml(order.orderNumber || '—')}</td><td>${escapeHtml(order.user?.fullName || 'کاربر')}</td><td>${escapeHtml(orderStatusLabel(order.status, order.statusLabel))}</td><td>${fmtHtml(order.finalAmount)}</td></tr>`).join('') || '<tr><td colspan="4">سفارشی ثبت نشده است.</td></tr>'}</tbody></table></div>
    </section>
  `;
}

async function renderAdminDashboard() {
  const stats = await api('/admin/stats').catch((error) => ({ error: error.message }));
  if (stats.error) {
    $('#admin').innerHTML = `<div class="card">${escapeHtml(stats.error)}</div>`;
    return;
  }
  const pending = Number(stats.pendingOrders || 0);
  const failed = Number(stats.failedPayments || 0);
  const suspicious = Number(stats.suspiciousOrders || 0);
  const lowStock = stats.lowStock || [];
  const lowStockCount = Number(stats.lowStockProducts ?? lowStock.length);
  const reviewCount = pending + failed + suspicious + lowStockCount;
  const recentOrders = stats.recentOrders || [];
  $('#admin').innerHTML = `
    <section class="card admin-dashboard-head">
      <div><span class="panel-eyebrow">داشبورد فروشگاه</span><h2>وضعیت فروش و سفارش‌ها</h2><p>${reviewCount ? `${reviewCount.toLocaleString('fa-IR')} مورد منتظر بررسی شماست.` : 'مورد فوری برای پیگیری وجود ندارد.'}</p></div>
      <div class="panel-quick-actions"><button class="btn ghost" type="button" data-admin-export="/admin/exports/dashboard.xls">دریافت خروجی اکسل</button><a class="btn" href="#orders">سفارش‌ها</a><a class="btn secondary" href="#products">محصولات</a><a class="btn ghost" href="/analytics.html">گزارش فروش</a></div>
    </section>
    <section class="admin-summary-grid admin-summary-grid-expanded">
      <article class="card admin-summary-item"><small>فروش خالص</small><b>${fmtHtml(stats.revenue)}</b><span>میانگین سفارش ${fmtHtml(stats.averageOrder)}</span></article>
      <article class="card admin-summary-item"><small>سفارش موفق</small><b>${Number(stats.successfulOrders || 0).toLocaleString('fa-IR')}</b><span>نرخ موفقیت ${Number(stats.successRate || 0).toLocaleString('fa-IR')}٪</span></article>
      <article class="card admin-summary-item ${stats.failedOrders ? 'has-warning' : ''}"><small>سفارش ناموفق</small><b>${Number(stats.failedOrders || 0).toLocaleString('fa-IR')}</b><span>${failed.toLocaleString('fa-IR')} پرداخت ناموفق</span></article>
      <article class="card admin-summary-item"><small>موجودی کل</small><b>${Number(stats.totalStock || 0).toLocaleString('fa-IR')}</b><span>${Number(stats.variantCount || 0).toLocaleString('fa-IR')} حجم و تنوع</span></article>
      <article class="card admin-summary-item"><small>ارزش تقریبی انبار</small><b>${fmtHtml(stats.inventoryValue)}</b><span>${Number(stats.outOfStockProducts || 0).toLocaleString('fa-IR')} محصول ناموجود</span></article>
      <article class="card admin-summary-item"><small>کل محصولات</small><b>${Number(stats.products || 0).toLocaleString('fa-IR')}</b><span>${Number(stats.activeProducts || 0).toLocaleString('fa-IR')} محصول فعال</span></article>
      <article class="card admin-summary-item"><small>واحد فروخته‌شده</small><b>${Number(stats.soldUnits || 0).toLocaleString('fa-IR')}</b><span>${Number(stats.deliveredOrders || 0).toLocaleString('fa-IR')} سفارش تحویل‌شده</span></article>
      <article class="card admin-summary-item"><small>مشتریان فعال</small><b>${Number(stats.activeCustomers || 0).toLocaleString('fa-IR')}</b><span>${Number(stats.newCustomers30d || 0).toLocaleString('fa-IR')} مشتری جدید در ۳۰ روز</span></article>
    </section>
    <section class="admin-dashboard-insights">
      <article class="card admin-insight-card"><div class="section-title"><div><small>امروز</small><h2>فروش روز</h2></div></div><dl><div><dt>فروش</dt><dd>${fmtHtml(stats.todayRevenue)}</dd></div><div><dt>سفارش موفق</dt><dd>${Number(stats.todayOrders || 0).toLocaleString('fa-IR')}</dd></div><div><dt>در انتظار بررسی</dt><dd>${pending.toLocaleString('fa-IR')}</dd></div></dl></article>
      <article class="card admin-insight-card"><div class="section-title"><div><small>۳۰ روز اخیر</small><h2>روند فروش</h2></div></div><dl><div><dt>فروش</dt><dd>${fmtHtml(stats.monthRevenue)}</dd></div><div><dt>سفارش</dt><dd>${Number(stats.monthOrders || 0).toLocaleString('fa-IR')}</dd></div><div><dt>تخفیف داده‌شده</dt><dd>${fmtHtml(stats.discountTotal)}</dd></div></dl></article>
      <article class="card admin-insight-card"><div class="section-title"><div><small>عملیات فروشگاه</small><h2>صف پیگیری</h2></div></div><dl><div><dt>آماده‌سازی و ارسال</dt><dd>${Number(stats.pendingFulfillment || 0).toLocaleString('fa-IR')}</dd></div><div><dt>تیکت باز</dt><dd>${Number(stats.openTickets || 0).toLocaleString('fa-IR')}</dd></div><div><dt>پرداخت ناموفق</dt><dd>${Number(stats.failedPayments || 0).toLocaleString('fa-IR')}</dd></div><div><dt>سبد رهاشده</dt><dd>${Number(stats.abandonedCarts || 0).toLocaleString('fa-IR')}</dd></div></dl></article>
    </section>
    <div class="admin-dashboard-workspace">
      <section class="card admin-review-panel"><div class="section-title"><div><small>کارهای امروز</small><h2>نیازمند پیگیری</h2></div></div><div class="admin-task-list"><a class="${suspicious ? 'is-risk-alert' : ''}" href="#orders"><span>سفارش‌های مشکوک</span><b>${suspicious.toLocaleString('fa-IR')}</b></a><a href="#orders"><span>سفارش‌های در انتظار</span><b>${pending.toLocaleString('fa-IR')}</b></a><a href="#orders"><span>پرداخت‌های ناموفق</span><b>${failed.toLocaleString('fa-IR')}</b></a><a href="#products"><span>محصولات با موجودی کم</span><b>${lowStockCount.toLocaleString('fa-IR')}</b></a><a href="/analytics.html"><span>سبدهای رهاشده</span><b>${Number(stats.abandonedCarts || 0).toLocaleString('fa-IR')}</b></a></div></section>
      <section class="card admin-stock-panel"><div class="section-title"><div><small>انبار</small><h2>موجودی کم</h2></div><a href="#products">مشاهده محصولات</a></div><div class="admin-stock-list">${lowStock.slice(0, 8).map((product) => `<div><span>${escapeHtml(product.title)}</span><b>${Number(product.stock || 0).toLocaleString('fa-IR')}</b></div>`).join('') || '<p class="muted">موجودی محصولات در محدوده مناسب است.</p>'}</div></section>
      <section class="card admin-stock-panel"><div class="section-title"><div><small>تقاضای پیدا نشده</small><h2>جست‌وجوهای بدون نتیجه</h2></div><a href="#products">بررسی محصولات</a></div><div class="admin-stock-list">${(stats.zeroResultSearches || []).map((search) => `<div><span>${escapeHtml(search.term)}</span><b>${Number(search.zeroResultCount || 0).toLocaleString('fa-IR')} بار</b></div>`).join('') || '<p class="muted">جست‌وجوی بدون نتیجه‌ای ثبت نشده است.</p>'}</div></section>
    </div>
    <section class="card admin-recent-orders"><div class="section-title"><div><small>آخرین فعالیت فروش</small><h2>سفارش‌های تازه</h2></div><a class="btn ghost" href="#orders">مشاهده همه</a></div><div class="table-wrap admin-resource-table"><table class="table admin-std-table"><thead><tr><th data-col="orderNumber">شماره</th><th data-col="user">مشتری</th><th data-col="createdAt">تاریخ و ساعت ثبت</th><th data-col="status">وضعیت</th><th data-col="finalAmount">مبلغ</th><th data-col="actions">عملیات</th></tr></thead><tbody>${recentOrders.map((order) => `<tr><td data-col="orderNumber">${escapeHtml(order.orderNumber || '—')}</td><td data-col="user">${escapeHtml(order.user?.fullName || 'کاربر')}</td><td data-col="createdAt">${escapeHtml(faDate(order.createdAt, true))}</td><td data-col="status"><span class="status-pill is-${adminStateTone('status', order.status)}">${escapeHtml(orderStatusLabel(order.status, order.statusLabel))}</span></td><td data-col="finalAmount">${fmtHtml(order.finalAmount)}</td><td data-col="actions"><div class="table-actions"><button class="btn ghost" type="button" data-order-details="${order._id}">اطلاعات خرید</button></div></td></tr>`).join('') || '<tr><td colspan="6">هنوز سفارشی ثبت نشده است.</td></tr>'}</tbody></table></div></section>`;
  bindAdminExportButtons();
  $$('[data-order-details]').forEach((button) => button.addEventListener('click', () => openAdminOrderDetails(button.dataset.orderDetails)));
}

async function downloadAdminExport(button, endpoint) {
  if (!button || button.disabled) return;
  const originalLabel = button.textContent;
  button.disabled = true;
  button.textContent = 'در حال آماده‌سازی…';
  try {
    const response = await fetch(`/api${endpoint}`, {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: endpoint.includes('.xls') ? 'application/vnd.ms-excel' : 'text/csv' }
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.message || 'دریافت فایل ممکن نشد');
    }
    const blob = await response.blob();
    const disposition = response.headers.get('content-disposition') || '';
    const filename = disposition.match(/filename="([^"]+)"/i)?.[1] || (endpoint.includes('.xls') ? 'chavill-export.xls' : 'chavill-export.csv');
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast(endpoint.includes('.xls') ? 'فایل اکسل قالب‌بندی‌شده آماده شد' : 'فایل CSV آماده شد');
  } catch (error) {
    toast(error.message);
  } finally {
    button.disabled = false;
    button.textContent = originalLabel;
  }
}

function bindAdminExportButtons(root = document) {
  root.querySelectorAll('[data-admin-export]').forEach((button) => {
    if (button.dataset.exportBound === 'true') return;
    button.dataset.exportBound = 'true';
    button.addEventListener('click', () => downloadAdminExport(button, button.dataset.adminExport));
  });
}

async function renderAdminNotifications({ recordVisit = true } = {}) {
  const notifications = await api(recordVisit ? '/notifications/visit' : '/notifications', recordVisit ? { method: 'PATCH' } : {}).catch((error) => ({ error: error.message }));
  if (notifications.error) { $('#admin').innerHTML = `<div class="card">${escapeHtml(notifications.error)}</div>`; return; }
  refreshNotificationIndicator(currentAuth.user, { items: notifications });
  $('#admin').innerHTML = `<section class="card panel-section"><div class="section-title"><div><span class="panel-eyebrow">رویدادهای فروشگاه</span><h2>اعلان‌ها</h2></div><div class="notification-actions"><button class="btn danger ghost" type="button" data-admin-notifications-delete ${notifications.length ? '' : 'disabled'}>حذف اعلان‌ها</button><button class="btn ghost" type="button" data-admin-notifications-read ${notifications.length ? '' : 'disabled'}>خواندن همه</button></div></div><div class="notification-stack">${notifications.map((item) => `<div class="notification-row"><button type="button" class="notification-card notification-card-action ${item.readAt ? '' : 'is-unread'}" data-notification-id="${escapeHtml(item._id)}" data-notification-resource="${escapeHtml(item.resourceType || '')}" data-notification-resource-id="${escapeHtml(item.resourceId || '')}" data-notification-url="${escapeHtml(item.actionUrl || '')}"><b>${escapeHtml(item.title)}</b><p>${escapeHtml(item.message)}</p>${item.resourceType === 'security_ban' && item.actionUrl ? '<span class="status-pill is-stop" style="margin-top:6px;display:inline-flex">بررسی و رفع بن دستگاه</span>' : ''}<small>${faDate(item.createdAt, true)}</small></button><button type="button" class="notification-expand" data-notification-expand hidden>نمایش کامل</button></div>`).join('') || '<p class="muted">اعلان جدیدی وجود ندارد.</p>'}</div></section>`;
  // Same clamp, same way out of it, as the customer panel.
  bindNotificationExpanders?.();
  $$('[data-notification-id]').forEach((button) => button.addEventListener('click', async () => {
    await api(`/notifications/${button.dataset.notificationId}/read`, { method: 'PATCH' }).catch(() => null);
    if (button.dataset.notificationResource === 'security_ban' && button.dataset.notificationUrl) {
      const target = clientNavigationTarget(button.dataset.notificationUrl);
      if (target) {
        location.href = target;
        return;
      }
    }
    if (button.dataset.notificationResource === 'order' && button.dataset.notificationResourceId) {
      location.hash = '#orders';
      await renderAdminResource('orders', adminResources.orders);
      openAdminOrderDetails(button.dataset.notificationResourceId);
      return;
    }
    if (button.dataset.notificationResource === 'ticket' && button.dataset.notificationResourceId) {
      sessionStorage.setItem('selectedAdminTicket', button.dataset.notificationResourceId);
      location.hash = '#tickets';
      await renderAdminResource('tickets', adminResources.tickets);
      return;
    }
    const target = clientNavigationTarget(button.dataset.notificationUrl);
    if (target) location.href = target;
  }));
  $('[data-admin-notifications-read]')?.addEventListener('click', async () => {
    const result = await api('/notifications/read-all', { method: 'PATCH' }).catch((error) => ({ message: error.message }));
    toast(result.message);
    refreshNotificationIndicator(currentAuth.user);
    renderAdminNotifications();
  });
  $('[data-admin-notifications-delete]')?.addEventListener('click', async (event) => {
    if (!await prettyConfirm('حذف اعلان‌ها', 'همه اعلان‌های نمایش‌داده‌شده برای این حساب حذف شوند؟', 'حذف اعلان‌ها')) return;
    setButtonBusy(event.currentTarget, true, 'در حال حذف…');
    const result = await api('/notifications', { method: 'DELETE' }).catch((error) => ({ error: error.message }));
    toast(result.error || result.message);
    await refreshNotificationIndicator(currentAuth.user);
    renderAdminNotifications();
  });
}

function announcementListMarkup(items = []) {
  if (!items.length) return '<div class="announcement-empty muted">هنوز نواری اضافه نشده است.</div>';
  return items.map((item) => `<article class="announcement-admin-item" data-announcement-id="${escapeHtml(item.id)}">
    <div class="announcement-admin-preview ${item.type === 'banner' ? 'is-banner' : 'is-text'}">${item.type === 'banner'
      ? `<img src="${escapeHtml(item.image || '/img-placeholder.svg')}" alt="${escapeHtml(item.alt || 'بنر اطلاع‌رسانی')}">`
      : `<p>${escapeHtml(item.message || '')}</p>`}</div>
    <div class="announcement-admin-meta"><div><b>${item.type === 'banner' ? 'عکس یا بنر' : 'متنی'}</b><div class="announcement-admin-badges"><span>${item.enabled !== false ? 'فعال' : 'غیرفعال'}</span><span>بالای هدر · بدون بستن</span></div></div>${item.link ? `<small dir="ltr">${escapeHtml(item.link)}</small>` : '<small>بدون لینک</small>'}</div>
    <div class="announcement-admin-actions"><button class="btn ghost" type="button" data-announcement-edit="${escapeHtml(item.id)}">ویرایش</button><button class="btn ghost is-danger" type="button" data-announcement-delete="${escapeHtml(item.id)}">حذف</button></div>
  </article>`).join('');
}

function announcementManagerMarkup(items = []) {
  return `<div class="site-setting-card announcement-manager" data-announcement-manager>
    <header class="announcement-manager-head"><div><h3>نوارهای اطلاع‌رسانی صفحه اصلی</h3><p class="muted">چند نوار متنی و بنری را می‌توانید هم‌زمان نمایش دهید.</p></div><span data-announcement-count>${items.length.toLocaleString('fa-IR')} نوار</span></header>
    <section class="announcement-composer">
      <div class="announcement-type-switch" role="tablist" aria-label="نوع نوار"><button class="is-active" type="button" data-announcement-type="text">متنی</button><button type="button" data-announcement-type="banner">عکس یا بنر</button></div>
      <div class="announcement-type-panel" data-announcement-panel="text"><label>متن نوار<textarea class="input" rows="3" maxlength="300" data-announcement-message placeholder="متن اطلاع‌رسانی"></textarea></label></div>
      <div class="announcement-type-panel" data-announcement-panel="banner" hidden>
        <label class="admin-file-picker announcement-file-picker"><input type="file" accept="image/jpeg,image/png,image/webp,image/gif" data-announcement-upload><span class="file-icon" aria-hidden="true">تصویر</span><b>آپلود بنر</b><small data-announcement-upload-status>JPG، PNG، WebP یا GIF تا ۶ مگابایت</small></label>
        <div class="announcement-banner-preview" data-announcement-banner-preview hidden><img src="/img-placeholder.svg" alt="پیش‌نمایش بنر" data-announcement-preview-image></div>
        <label>متن جایگزین تصویر<input class="input" maxlength="160" data-announcement-alt placeholder="مثلاً تخفیف تابستانی چویل"></label>
      </div>
      <label>لینک اختیاری<input class="input" dir="ltr" data-announcement-link placeholder="/products یا https://..."></label>
      <div class="announcement-options"><label class="check-row"><input type="checkbox" data-announcement-enabled checked> فعال باشد</label></div>
      <div class="announcement-composer-actions"><button class="btn" type="button" data-announcement-save>افزودن نوار</button><button class="btn ghost" type="button" data-announcement-cancel hidden>انصراف از ویرایش</button></div>
    </section>
    <div class="announcement-admin-list" data-announcement-list>${announcementListMarkup(items)}</div>
    <p class="announcement-save-note muted">افزودن، ویرایش و حذف نوارها هم خودکار ذخیره می‌شود.</p>
  </div>`;
}

function bindAnnouncementManager(form, initialItems = []) {
  const manager = form.querySelector('[data-announcement-manager]');
  let items = (Array.isArray(initialItems) ? initialItems : []).map((item) => ({ ...item }));
  let type = 'text';
  let editingId = '';
  let uploadedImage = '';
  const field = (selector) => manager.querySelector(selector);
  const renderList = () => {
    field('[data-announcement-list]').innerHTML = announcementListMarkup(items);
    field('[data-announcement-count]').textContent = `${items.length.toLocaleString('fa-IR')} نوار`;
  };
  const setType = (nextType) => {
    type = nextType === 'banner' ? 'banner' : 'text';
    manager.querySelectorAll('[data-announcement-type]').forEach((button) => button.classList.toggle('is-active', button.dataset.announcementType === type));
    manager.querySelectorAll('[data-announcement-panel]').forEach((panel) => { panel.hidden = panel.dataset.announcementPanel !== type; });
  };
  const resetDraft = () => {
    editingId = '';
    uploadedImage = '';
    setType('text');
    field('[data-announcement-message]').value = '';
    field('[data-announcement-alt]').value = '';
    field('[data-announcement-link]').value = '';
    field('[data-announcement-enabled]').checked = true;
    field('[data-announcement-upload]').value = '';
    field('[data-announcement-upload-status]').textContent = 'JPG، PNG، WebP یا GIF تا ۶ مگابایت';
    field('[data-announcement-banner-preview]').hidden = true;
    field('[data-announcement-save]').textContent = 'افزودن نوار';
    field('[data-announcement-cancel]').hidden = true;
  };
  manager.querySelectorAll('[data-announcement-type]').forEach((button) => button.addEventListener('click', () => setType(button.dataset.announcementType)));
  field('[data-announcement-upload]').addEventListener('change', async (event) => {
    const input = event.target;
    const file = input.files?.[0];
    if (!file) return;
    if (!/^image\/(?:jpeg|png|webp|gif)$/i.test(file.type || '') || file.size > 6 * 1024 * 1024) {
      input.value = '';
      toast('تصویر بنر باید JPG، PNG، WebP یا GIF و حداکثر ۶ مگابایت باشد');
      return;
    }
    const data = new FormData();
    data.append('images', file);
    const status = field('[data-announcement-upload-status]');
    try {
      input.disabled = true;
      status.textContent = 'در حال آپلود بنر…';
      const result = await apiForm('/admin/upload', data);
      uploadedImage = result.files?.[0] || '';
      if (!uploadedImage) throw new Error('نشانی تصویر دریافت نشد');
      field('[data-announcement-preview-image]').src = uploadedImage;
      field('[data-announcement-banner-preview]').hidden = false;
      status.textContent = 'بنر آماده است';
      toast(result.message);
    } catch (error) {
      status.textContent = 'آپلود ناموفق بود';
      toast(error.message);
    } finally {
      input.disabled = false;
    }
  });
  field('[data-announcement-save]').addEventListener('click', () => {
    const message = field('[data-announcement-message]').value.trim();
    const alt = field('[data-announcement-alt]').value.trim();
    const link = field('[data-announcement-link]').value.trim();
    if (type === 'text' && !message) { toast('متن نوار را وارد کنید'); field('[data-announcement-message]').focus(); return; }
    if (type === 'banner' && !uploadedImage) { toast('ابتدا تصویر بنر را آپلود کنید'); return; }
    if (link && !/^(https:\/\/|\/[^/])/i.test(link)) { toast('لینک باید مسیر داخلی یا HTTPS باشد'); return; }
    const previous = items.find((item) => item.id === editingId);
    const item = {
      id: editingId || `bar-${crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`}`,
      type,
      enabled: field('[data-announcement-enabled]').checked,
      pinned: true,
      message: type === 'text' ? message : '',
      image: type === 'banner' ? uploadedImage : '',
      alt: type === 'banner' ? (alt || 'اطلاع‌رسانی چویل') : '',
      link,
      dismissKey: previous?.dismissKey || ''
    };
    items = editingId ? items.map((entry) => entry.id === editingId ? item : entry) : [...items, item];
    renderList();
    resetDraft();
    form.dispatchEvent(new Event('input', { bubbles: true }));
    toast('نوار اطلاع‌رسانی ذخیره شد');
  });
  field('[data-announcement-cancel]').addEventListener('click', resetDraft);
  field('[data-announcement-list]').addEventListener('click', async (event) => {
    const edit = event.target.closest('[data-announcement-edit]');
    const remove = event.target.closest('[data-announcement-delete]');
    if (edit) {
      const item = items.find((entry) => entry.id === edit.dataset.announcementEdit);
      if (!item) return;
      editingId = item.id;
      uploadedImage = item.image || '';
      setType(item.type);
      field('[data-announcement-message]').value = item.message || '';
      field('[data-announcement-alt]').value = item.alt || '';
      field('[data-announcement-link]').value = item.link || '';
      field('[data-announcement-enabled]').checked = item.enabled !== false;
      field('[data-announcement-banner-preview]').hidden = !uploadedImage;
      if (uploadedImage) field('[data-announcement-preview-image]').src = uploadedImage;
      field('[data-announcement-save]').textContent = 'ذخیره تغییر نوار';
      field('[data-announcement-cancel]').hidden = false;
      manager.querySelector('.announcement-composer').scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (remove) {
      const item = items.find((entry) => entry.id === remove.dataset.announcementDelete);
      if (!item || !await prettyConfirm('حذف نوار', 'این نوار از صفحه اصلی حذف شود؟', 'حذف')) return;
      items = items.filter((entry) => entry.id !== item.id);
      renderList();
      if (editingId === item.id) resetDraft();
      form.dispatchEvent(new Event('input', { bubbles: true }));
      toast('نوار اطلاع‌رسانی حذف شد');
    }
  });
  return { items: () => items.map((item) => ({ ...item })) };
}

async function renderSiteSettings() {
  const settings = await api('/admin/site-settings').catch((error) => ({ error: error.message }));
  if (settings.error) { $('#admin').innerHTML = `<div class="card">${escapeHtml(settings.error)}</div>`; return; }
  const profile = settings.adminProfile || {};
  const theme = profile.appearanceTheme || currentAuth.user?.appearanceTheme || 'forest';
  const toastCategories = Array.isArray(profile.toastCategories) ? profile.toastCategories : ['orders', 'tickets', 'payments', 'inventory', 'products', 'users', 'system'];
  const toastOptions = [
    ['orders', 'سفارش‌ها'], ['tickets', 'تیکت‌ها'], ['payments', 'پرداخت‌ها'],
    ['inventory', 'موجودی'], ['products', 'محصولات، نظرات و پرسش‌ها'], ['users', 'کاربران'], ['system', 'سیستم']
  ];
  const announcementBars = Array.isArray(settings.announcementBars) ? settings.announcementBars : [];
  const company = settings.companyProfile && typeof settings.companyProfile === 'object' ? settings.companyProfile : {};
  $('#admin').innerHTML = `<section class="card panel-section settings-panel settings-overhaul admin-settings-overhaul">
    <div class="panel-section-intro settings-head-bar">
      <div><span class="panel-eyebrow">کنترل سایت</span><h2>تنظیمات مدیر و سایت</h2></div>
      <div class="settings-save-row settings-save-row--compact"><span class="autosave-indicator" aria-hidden="true">●</span><p id="siteSettingsFeedback" class="settings-feedback" role="status" aria-live="polite">همه تغییرها خودکار ذخیره می‌شوند</p></div>
    </div>
    <form id="siteSettingsForm" class="settings-form admin-settings-form">
      <div class="settings-bento-grid admin-settings-bento">
        <div class="site-setting-card settings-compact-card">
          <div class="settings-card-head"><span class="settings-card-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z"/><path d="M5 20a7 7 0 0 1 14 0"/></svg></span><div><h3>اطلاعات مدیر فعلی</h3><small>مشخصات تماس حساب مدیریت</small></div></div>
          <div class="settings-grid settings-grid--compact">
            <label class="settings-span-full">نام و نام خانوادگی<input class="input" name="adminFullName" value="${escapeHtml(profile.fullName || '')}" required></label>
            <label>ایمیل<input class="input" name="adminEmail" type="email" dir="ltr" value="${escapeHtml(profile.email || '')}"></label>
            <label>شماره موبایل<input class="input" name="adminMobile" inputmode="tel" dir="ltr" value="${escapeHtml(profile.mobile || '')}"></label>
          </div>
        </div>

        <div class="site-setting-card settings-compact-card">
          <div class="settings-card-head"><span class="settings-card-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 3a9 9 0 1 0 0 18h1.5a2.5 2.5 0 0 0 0-5H12a2 2 0 0 1 0-4h4.5A4.5 4.5 0 0 0 12 3Z"/></svg></span><div><h3>ظاهر و دسترسی‌های فروشگاه</h3><small>تم رنگی، وضعیت ثبت سفارش و پشتیبانی</small></div></div>
          <div class="theme-picker theme-picker--compact"><label class="theme-choice forest"><input type="radio" name="adminAppearanceTheme" value="forest" ${theme === 'forest' ? 'checked' : ''}><span></span><b>سبز</b></label><label class="theme-choice ocean"><input type="radio" name="adminAppearanceTheme" value="ocean" ${theme === 'ocean' ? 'checked' : ''}><span></span><b>آبی</b></label><label class="theme-choice plum"><input type="radio" name="adminAppearanceTheme" value="plum" ${theme === 'plum' ? 'checked' : ''}><span></span><b>بنفش</b></label></div>
          <div class="settings-toggles-row">
            <label class="check-row settings-switch-row"><input type="checkbox" name="checkoutEnabled" ${settings.checkoutEnabled !== false ? 'checked' : ''}><span>ثبت سفارش فعال باشد</span></label>
            <label class="check-row settings-switch-row"><input type="checkbox" name="supportEnabled" ${settings.supportEnabled !== false ? 'checked' : ''}><span>پشتیبانی فعال باشد</span></label>
          </div>
        </div>

        <div class="site-setting-card settings-compact-card">
          <div class="settings-card-head"><span class="settings-card-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 8v4l3 3"/><circle cx="12" cy="12" r="9"/></svg></span><div><h3>آستانه‌های فروش و انبار</h3><small>ارسال رایگان و هشدار موجودی کم</small></div></div>
          <div class="settings-grid settings-grid--compact">
            <label>ارسال رایگان از (تومان)<input class="input" name="freeShippingMinimum" type="number" min="0" dir="ltr" value="${Number(settings.freeShippingMinimum ?? 1500000)}"></label>
            <label>هشدار موجودی کمتر از<input class="input" name="lowStockThreshold" type="number" min="1" max="1000" dir="ltr" value="${Number(settings.lowStockThreshold ?? 5)}"></label>
          </div>
        </div>

        <div class="site-setting-card settings-compact-card">
          <div class="settings-card-head"><span class="settings-card-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M10.3 3.9 2.8 17a2 2 0 0 0 1.7 3h15a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg></span><div><h3>حالت به‌روزرسانی سایت</h3><small>بستن موقت فروشگاه برای کاربران غیرمدیر</small></div></div>
          <label class="check-row settings-switch-row"><input type="checkbox" name="maintenanceEnabled" ${settings.maintenance?.enabled ? 'checked' : ''}><span>فعال‌سازی حالت به‌روزرسانی</span></label>
          <textarea class="input" name="maintenanceMessage" rows="2" placeholder="پیامی که کاربران در صفحه به‌روزرسانی می‌بینند">${escapeHtml(settings.maintenance?.message || '')}</textarea>
        </div>

        <div class="site-setting-card settings-compact-card">
          <div class="settings-card-head"><span class="settings-card-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg></span><div><h3>اعلان‌های پاپ‌آپ مدیر</h3><small>دسته‌هایی که روی صفحه اطلاع داده می‌شوند</small></div></div>
          <div class="toast-category-grid toast-category-grid--compact">${toastOptions.map(([value, label]) => `<label class="check-row"><input type="checkbox" name="adminToastCategory" value="${value}" ${toastCategories.includes(value) ? 'checked' : ''}> ${label}</label>`).join('')}</div>
        </div>

        <div class="site-setting-card settings-compact-card">
          <div class="settings-card-head"><span class="settings-card-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M3 21h18"/><path d="M5 21V7l8-4v18"/><path d="M19 21V11l-6-4"/></svg></span><div><h3>آدرس شرکت</h3><small>چاپ روی فاکتور مشتری و برگه بسته‌بندی</small></div></div>
          <div class="settings-grid settings-grid--compact">
            <label>کد پستی (۱۰ رقم)<input class="input" name="companyPostalCode" inputmode="numeric" dir="ltr" maxlength="10" value="${escapeHtml(company.postalCode || '')}"></label>
            <label>شماره تلفن<input class="input" name="companyPhone" inputmode="tel" dir="ltr" maxlength="40" placeholder="021-12345678" value="${escapeHtml(company.phone || '')}"></label>
            <label class="settings-span-full">نشانی کامل شرکت<textarea class="input" name="companyAddress" rows="2" maxlength="300" placeholder="استان، شهر، خیابان، پلاک و واحد">${escapeHtml(company.address || '')}</textarea></label>
          </div>
        </div>

        <div class="settings-compact-card--wide">${announcementManagerMarkup(announcementBars)}</div>
      </div>
    </form>
    <div class="settings-footer-split">
      <div class="site-setting-card settings-compact-card">${panelInstallButtonMarkup()}</div>
      <div class="site-setting-card settings-compact-card danger-zone">
        <div class="settings-card-head"><span class="settings-card-icon settings-card-icon--danger" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg></span><div><h3>حذف دیتابیس سایت</h3><small>پاک‌سازی کامل فروشگاه به‌جز حساب مدیر فعلی (غیرقابل بازگشت)</small></div></div>
        <button class="btn danger" type="button" data-database-wipe>حذف دیتابیس سایت</button>
      </div>
    </div>
  </section>`;
  const settingsForm = $('#siteSettingsForm');
  const announcementManager = bindAnnouncementManager(settingsForm, announcementBars);
  settingsForm?.querySelectorAll('[name="adminAppearanceTheme"]').forEach((input) => input.addEventListener('change', () => applyAppearanceTheme(input.value)));
  const buildSettingsPayload = (form) => {
    const fields = form.elements;
    return {
      adminProfile: { fullName: fields.adminFullName.value, email: fields.adminEmail.value, mobile: fields.adminMobile.value, appearanceTheme: fields.adminAppearanceTheme.value, toastCategories: $$('[name="adminToastCategory"]:checked').map((input) => input.value) },
      maintenance: { enabled: fields.maintenanceEnabled.checked, message: fields.maintenanceMessage.value },
      announcementBars: announcementManager.items(),
      checkoutEnabled: fields.checkoutEnabled.checked,
      supportEnabled: fields.supportEnabled.checked,
      freeShippingMinimum: Number(fields.freeShippingMinimum.value),
      lowStockThreshold: Number(fields.lowStockThreshold.value),
      companyProfile: {
        address: fields.companyAddress.value,
        postalCode: fields.companyPostalCode.value,
        phone: fields.companyPhone.value
      }
    };
  };
  if (settingsForm) settingsForm.dataset.initialPayload = stablePayloadSignature(buildSettingsPayload(settingsForm));
  let settingsSaveTimer = 0;
  let settingsSaveChain = Promise.resolve();
  let settingsRetryCount = 0;
  const saveSettings = () => {
    if (!settingsForm) return;
    clearTimeout(settingsSaveTimer);
    settingsSaveTimer = window.setTimeout(() => {
      settingsSaveChain = settingsSaveChain.catch(() => {}).then(async () => {
    const form = settingsForm;
    const feedback = $('#siteSettingsFeedback');
    if (!form.checkValidity()) {
      if (feedback) { feedback.className = 'settings-feedback is-error'; feedback.textContent = 'برای ذخیره، مقدارهای ناقص یا نامعتبر را اصلاح کنید'; }
      return;
    }
    const payload = buildSettingsPayload(form);
    const signature = stablePayloadSignature(payload);
    if (signature === form.dataset.initialPayload) return;
    if (feedback) { feedback.className = 'settings-feedback'; feedback.textContent = 'در حال ذخیره تنظیمات…'; }
    try {
      const result = await api('/admin/site-settings', { method: 'PUT', body: payload });
      if (feedback) { feedback.className = 'settings-feedback is-success'; feedback.textContent = result.message; }
      currentAuth.user = { ...currentAuth.user, ...result.adminProfile };
      applyAppearanceTheme(result.adminProfile.appearanceTheme);
      renderAccountActions(currentAuth.user);
      form.dataset.initialPayload = signature;
      settingsRetryCount = 0;
    } catch (error) {
      if (feedback) { feedback.className = 'settings-feedback is-error'; feedback.textContent = error.message; }
      if (settingsRetryCount < 3) {
        settingsRetryCount += 1;
        window.setTimeout(saveSettings, 1800 * settingsRetryCount);
      }
    }
      });
    }, 450);
  };
  settingsForm?.addEventListener('submit', (event) => event.preventDefault());
  settingsForm?.addEventListener('input', saveSettings);
  settingsForm?.addEventListener('change', saveSettings);
  $('[data-database-wipe]')?.addEventListener('click', openDatabaseWipeFlow);
  bindPanelInstallButton($('#admin'));
}

/**
 * The wipe, from the admin's side.
 *
 * Two steps, each of which the admin has to act on: read what will be deleted
 * and type the phrase, then enter the code sent to their phone. The dialog
 * never advances on its own, and closing it at any point leaves the shop
 * untouched -- the server forgets the whole thing if the second step is not
 * completed.
 */
const DATABASE_WIPE_PHRASE = 'حذف کامل دیتابیس';

function openDatabaseWipeFlow() {
  const backdrop = document.createElement('div');
  backdrop.className = 'cv-modal pretty-confirm-backdrop confirm-dialog-backdrop';
  document.body.appendChild(backdrop);

  const close = () => { document.removeEventListener('keydown', onKeydown); backdrop.remove(); };
  const onKeydown = (event) => { if (event.key === 'Escape') close(); };
  document.addEventListener('keydown', onKeydown);
  backdrop.addEventListener('click', (event) => { if (event.target === backdrop) close(); });

  const categories = [
    'کاربران و حساب‌ها (به‌جز حساب مدیر فعلی)',
    'محصولات، دسته‌بندی‌ها و برندها',
    'سفارش‌ها، پرداخت‌ها و مرجوعی‌ها',
    'سبدهای خرید و آدرس‌ها',
    'کیف پول‌ها و تراکنش‌ها',
    'نظرها، پرسش‌ها و تیکت‌های پشتیبانی',
    'اعلان‌ها و اطلاعیه‌ها',
    'کدهای تخفیف و کمپین‌ها',
    'تنظیمات سایت و روش‌های ارسال',
    'گزارش‌ها، آمار و لاگ‌های مدیریتی',
    'خبرنامه، جست‌وجوها و فایل‌های ذخیره‌شده'
  ];

  const renderWarning = () => {
    backdrop.innerHTML = `<section class="cv-modal-panel pretty-confirm confirm-dialog database-wipe-dialog" role="alertdialog" aria-modal="true" aria-labelledby="dbWipeTitle">
      <button class="cv-modal-close pretty-confirm-x" type="button" data-wipe-close aria-label="بستن">×</button>
      <span class="confirm-dialog-label">اقدام غیرقابل بازگشت</span>
      <h3 id="dbWipeTitle">حذف کامل دیتابیس سایت</h3>
      <p>با تأیید این کار، موارد زیر برای همیشه از فروشگاه حذف می‌شوند:</p>
      <ul class="database-wipe-list">${categories.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>
      <p><b>فقط حساب مدیر فعلی شما باقی می‌ماند.</b> این کار قابل بازگشت نیست و اطلاعات حذف‌شده از داخل سایت برنمی‌گردد.</p>
      <label class="database-wipe-field">برای ادامه، عبارت «${escapeHtml(DATABASE_WIPE_PHRASE)}» را وارد کنید
        <input class="input" name="confirmPhrase" autocomplete="off" placeholder="${escapeHtml(DATABASE_WIPE_PHRASE)}">
      </label>
      <p class="settings-feedback" data-wipe-feedback role="status" aria-live="polite"></p>
      <div class="row"><button class="btn danger" type="button" data-wipe-request disabled>ارسال کد تأیید</button><button class="btn ghost" type="button" data-wipe-close>انصراف</button></div>
    </section>`;

    const input = backdrop.querySelector('[name="confirmPhrase"]');
    const submit = backdrop.querySelector('[data-wipe-request]');
    const feedback = backdrop.querySelector('[data-wipe-feedback]');
    // The button stays inert until the phrase is exactly right, so the
    // destructive control cannot be reached by clicking through.
    const sync = () => { submit.disabled = input.value.trim().replace(/\s+/g, ' ') !== DATABASE_WIPE_PHRASE; };
    input.addEventListener('input', sync);
    backdrop.querySelectorAll('[data-wipe-close]').forEach((button) => button.addEventListener('click', close));
    input.focus();

    submit.addEventListener('click', async () => {
      submit.disabled = true; submit.textContent = 'در حال ارسال کد…';
      feedback.className = 'settings-feedback'; feedback.textContent = '';
      try {
        const result = await api('/admin/database-wipe/request', {
          method: 'POST',
          body: { confirmPhrase: input.value.trim().replace(/\s+/g, ' ') }
        });
        renderCodeStep(result);
      } catch (error) {
        feedback.className = 'settings-feedback is-error';
        feedback.textContent = error.message;
        submit.textContent = 'ارسال کد تأیید'; sync();
      }
    });
  };

  const renderCodeStep = (request) => {
    backdrop.innerHTML = `<section class="cv-modal-panel pretty-confirm confirm-dialog database-wipe-dialog" role="alertdialog" aria-modal="true" aria-labelledby="dbWipeCodeTitle">
      <button class="cv-modal-close pretty-confirm-x" type="button" data-wipe-close aria-label="بستن">×</button>
      <span class="confirm-dialog-label">مرحله آخر</span>
      <h3 id="dbWipeCodeTitle">کد تأیید را وارد کنید</h3>
      <p>کد شش‌رقمی به شماره <b dir="ltr">${escapeHtml(request.mobile || '')}</b> فرستاده شد. با وارد کردن کد درست، حذف انجام می‌شود.</p>
      ${request.debugCode ? `<p class="muted">کد آزمایشی: <b dir="ltr">${escapeHtml(request.debugCode)}</b></p>` : ''}
      <label class="database-wipe-field">کد تأیید
        <input class="input" name="wipeCode" inputmode="numeric" dir="ltr" maxlength="6" autocomplete="one-time-code" placeholder="------">
      </label>
      <p class="settings-feedback" data-wipe-feedback role="status" aria-live="polite"></p>
      <div class="row"><button class="btn danger" type="button" data-wipe-confirm>حذف قطعی دیتابیس</button><button class="btn ghost" type="button" data-wipe-close>انصراف</button></div>
    </section>`;

    const input = backdrop.querySelector('[name="wipeCode"]');
    const submit = backdrop.querySelector('[data-wipe-confirm]');
    const feedback = backdrop.querySelector('[data-wipe-feedback]');
    backdrop.querySelectorAll('[data-wipe-close]').forEach((button) => button.addEventListener('click', close));
    input.focus();

    submit.addEventListener('click', async () => {
      submit.disabled = true; submit.textContent = 'در حال حذف…';
      feedback.className = 'settings-feedback'; feedback.textContent = '';
      try {
        const result = await api('/admin/database-wipe/confirm', { method: 'POST', body: { code: input.value.trim() } });
        renderDone(result);
      } catch (error) {
        feedback.className = 'settings-feedback is-error';
        feedback.textContent = error.message;
        submit.disabled = false; submit.textContent = 'حذف قطعی دیتابیس';
      }
    });
  };

  const renderDone = (result) => {
    const when = (() => {
      try { return new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(result.completedAt)); }
      catch { return ''; }
    })();
    backdrop.innerHTML = `<section class="cv-modal-panel pretty-confirm confirm-dialog database-wipe-dialog" role="alertdialog" aria-modal="true">
      <span class="confirm-dialog-label">انجام شد</span>
      <h3>دیتابیس سایت پاک شد</h3>
      <p>${escapeHtml(result.message || '')}</p>
      <ul class="database-wipe-list">
        <li>زمان انجام: <b>${escapeHtml(when)}</b></li>
        <li>تعداد کل رکوردهای حذف‌شده: <b>${Number(result.removedTotal || 0).toLocaleString('fa-IR')}</b></li>
        <li>نشست‌های خارج‌شده: <b>${Number(result.clearedSessions || 0).toLocaleString('fa-IR')}</b></li>
        <li>حساب باقی‌مانده: <b>${escapeHtml(result.preservedAdmin?.fullName || 'مدیر فعلی')}</b></li>
        <li>نسخه پشتیبان: <b>${Number(result.backup?.documents || 0).toLocaleString('fa-IR')}</b> رکورد از <b>${Number(result.backup?.collections || 0).toLocaleString('fa-IR')}</b> مجموعه</li>
      </ul>
      <div class="row"><button class="btn" type="button" data-wipe-reload>تازه‌سازی پنل</button></div>
    </section>`;
    backdrop.querySelector('[data-wipe-reload]').addEventListener('click', () => location.reload());
  };

  renderWarning();
}

function broadcastSegmentMarkup() {
  return `<details class="broadcast-segment-box"><summary>انتخاب گروه گیرندگان</summary><div class="broadcast-segment-grid">
    <label>منبع<select name="source"><option value="all">همه</option><option value="account">حساب‌های کاربری</option><option value="newsletter">اعضای خبرنامه</option></select></label>
    <label>سابقه خرید<select name="purchase"><option value="all">همه</option><option value="purchased">دارای خرید موفق</option><option value="neverPurchased">بدون خرید موفق</option></select></label>
    <div class="broadcast-field"><span class="broadcast-field-label">شهر</span><div data-iran-city-filter data-field-name="city"></div></div>
    <label>سلیقه عطری<select name="interest"><option value="all">همه سلیقه‌ها</option><option value="fresh">خنک و تازه</option><option value="sweet">شیرین</option><option value="warm">گرم</option><option value="woody">چوبی</option><option value="floral">گلی</option><option value="citrus">مرکباتی</option><option value="spicy">ادویه‌ای</option><option value="aquatic">دریایی</option><option value="leather">چرمی</option><option value="gourmand">گورماند</option></select></label>
    <label class="check-row broadcast-verified"><input type="checkbox" name="verifiedOnly"> فقط راه تماس تأییدشده</label>
  </div></details>`;
}

function renderBroadcastCenter() {
  $('#admin').innerHTML = `
    <section class="broadcast-shell">
      <header class="card broadcast-head">
        <span class="panel-eyebrow">ارسال اطلاعیه</span>
        <h2>پیامک و ایمیل</h2>
      </header>
      <div class="broadcast-grid">
        <form class="card list broadcast-form" data-broadcast-form="sms">
          <div class="broadcast-channel-icon">SMS</div>
          <h3>اطلاعیه پیامکی</h3>
          <textarea class="input" name="content" rows="8" maxlength="1000" placeholder="متن پیامک" required></textarea>
          ${broadcastSegmentMarkup()}
          <button class="btn" type="submit">پیش‌نمایش پیامک</button>
          <button class="btn ghost" type="button" data-broadcast-recipients="sms">نمایش کاربران گیرنده</button>
        </form>
        <form class="card list broadcast-form" data-broadcast-form="email">
          <div class="broadcast-channel-icon">HTML</div>
          <h3>اطلاعیه ایمیلی</h3>
          <input class="input" name="subject" maxlength="160" placeholder="عنوان ایمیل" required>
          <textarea class="input code-editor" name="content" dir="rtl" rows="14" maxlength="50000" placeholder="کد HTML قالب ایمیل" required></textarea>
          ${broadcastSegmentMarkup()}
          <button class="btn" type="submit">پیش‌نمایش ایمیل</button>
          <button class="btn ghost" type="button" data-broadcast-recipients="email">نمایش کاربران گیرنده</button>
        </form>
      </div>
    </section>`;
  window.ChavilIranLocations?.mountAll($('#admin'));
  $$('[data-broadcast-form]').forEach((form) => form.addEventListener('submit', previewBroadcast));
  $$('[data-broadcast-recipients]').forEach((button) => button.addEventListener('click', () => openBroadcastRecipients(button.dataset.broadcastRecipients, button.closest('form'))));
}

/* --------------------------------------------------------------------------
 * «تخفیف ویژه» from the product list.
 *
 * The admin types a percentage into a row and clicks away. That blur is the
 * whole interaction: the row's checkbox ticks itself, the product joins a
 * pending batch, and a message says what to do next. Repeat down the list,
 * then set one duration in the toolbar and press فعال‌سازی -- which is the only
 * moment anything is written.
 *
 * One duration for the whole batch, applied at the press, is what makes the
 * homepage section possible: every product in it expires at the same instant,
 * so the section can count down once instead of per card.
 *
 * The pending batch lives in sessionStorage. Half-built work has to survive the
 * table redrawing itself (a search, a refresh, an edit), and it must NOT
 * survive the admin closing the tab and coming back tomorrow to a selection
 * they no longer remember making. sessionStorage is exactly that lifetime.
 * -------------------------------------------------------------------------- */
const SPECIAL_DISCOUNT_STORE = 'chavillSpecialDiscountBatch';

const SPECIAL_DISCOUNT_APPLIED_MESSAGE = 'تخفیف ویژه برای این محصول اعمال شد؛ بعد از اعمال تخفیف برای همه محصولات مورد نظر، در بالای سایت در بخش تخفیف ویژه مدت زمان را مشخص و بعد تخفیف را فعال کنید.';

/** The pending batch -- { [productId]: percent }. Never the live state. */
function readSpecialBatch() {
  try {
    const parsed = JSON.parse(sessionStorage.getItem(SPECIAL_DISCOUNT_STORE) || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeSpecialBatch(batch) {
  try {
    if (Object.keys(batch).length) sessionStorage.setItem(SPECIAL_DISCOUNT_STORE, JSON.stringify(batch));
    else sessionStorage.removeItem(SPECIAL_DISCOUNT_STORE);
  } catch { /* private mode: the batch just lives as long as this render does */ }
}

/** Minutes left on a product's live «تخفیف ویژه», or 0 if it has none. */
function specialDiscountMinutesLeft(product) {
  const special = product?.specialDiscount;
  if (!special?.active || !special.expiresAt || !(Number(special.percent) > 0)) return 0;
  const remaining = new Date(special.expiresAt).getTime() - Date.now();
  return remaining > 0 ? Math.ceil(remaining / 60_000) : 0;
}

function specialBatchHint() {
  const pending = Object.keys(readSpecialBatch()).length;
  return pending
    ? `${pending.toLocaleString('fa-IR')} محصول آمادهٔ فعال‌سازی است`
    : 'برای هر محصول، درصد را در همان ردیف وارد کنید';
}

/* ---- the toolbar box ----------------------------------------------------- */

/** The slim special-discount bar rendered below the products resource header. */
function specialDiscountToolbox(hasLiveSpecial = false) {
  return `<div class="special-discount-box">
    <div class="special-discount-lead">
      <span class="special-discount-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.59 13.41 13.42 20.58a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82Z"></path><circle cx="7" cy="7" r="1.5" fill="currentColor"></circle></svg>
      </span>
      <span class="special-discount-title">تخفیف ویژه</span>
      <small class="special-discount-hint" data-special-hint aria-live="polite">${specialBatchHint()}</small>
    </div>
    <div class="special-discount-controls">
      <label class="special-discount-duration">
        <span>مدت (دقیقه)</span>
        <input class="input" type="number" inputmode="numeric" min="1" max="43200" placeholder="۶۰" data-special-minutes>
      </label>
      <button class="btn" type="button" data-special-activate>فعال‌سازی</button>
      ${hasLiveSpecial ? '<button class="btn ghost special-discount-clear" type="button" data-special-clear>لغو تخفیف‌ها</button>' : ''}
    </div>
  </div>`;
}

/** The compact percentage box and its checkbox, for one product row. */
function specialDiscountCell(item) {
  const id = String(item._id);
  const pending = readSpecialBatch()[id];
  const live = specialDiscountMinutesLeft(item);
  return `<div class="special-discount-cell" data-special-cell="${escapeHtml(id)}">
    <input class="input special-discount-percent" type="number" inputmode="numeric" min="1" max="90" placeholder="٪"
      aria-label="درصد تخفیف ویژه" value="${pending === undefined ? '' : escapeHtml(String(pending))}" data-special-percent>
    <input class="special-discount-check" type="checkbox" aria-label="افزودن به تخفیف ویژه"${pending === undefined ? '' : ' checked'} data-special-check>
    ${live ? `<small class="special-discount-live">${live.toLocaleString('fa-IR')} دقیقه</small>` : ''}
  </div>`;
}

/* ---- the interaction ----------------------------------------------------- */

function bindSpecialDiscountBatch() {
  const paintHint = () => {
    const hint = $('[data-special-hint]');
    if (hint) hint.textContent = specialBatchHint();
  };

  /** 1..90, or null if this row has nothing usable typed in it. */
  const readPercent = (input) => {
    const value = Number(input.value);
    if (!input.value.trim() || !Number.isFinite(value) || value < 1 || value > 90) return null;
    return Math.round(value);
  };

  $$('[data-special-cell]').forEach((cell) => {
    const id = cell.dataset.specialCell;
    const percent = cell.querySelector('[data-special-percent]');
    const check = cell.querySelector('[data-special-check]');

    const drop = () => {
      const batch = readSpecialBatch();
      delete batch[id];
      writeSpecialBatch(batch);
      check.checked = false;
      paintHint();
    };

    /* Blur is the trigger, as specified: a number typed, then anything else on
       the page touched. `input` would announce on every keystroke, and `change`
       is not reliably raised for a value typed and then clicked away from. */
    percent.addEventListener('blur', () => {
      const value = readPercent(percent);
      if (value === null) {
        percent.setAttribute('aria-invalid', percent.value.trim() ? 'true' : 'false');
        if (percent.value.trim()) toast('درصد تخفیف باید عددی بین ۱ تا ۹۰ باشد');
        drop();
        return;
      }
      percent.setAttribute('aria-invalid', 'false');
      const batch = readSpecialBatch();
      const unchanged = batch[id] === value && check.checked;
      batch[id] = value;
      writeSpecialBatch(batch);
      check.checked = true;
      paintHint();
      // Once per change, not once per blur: clicking away twice from a field
      // nobody edited should not repeat the whole instruction.
      if (!unchanged) toast(SPECIAL_DISCOUNT_APPLIED_MESSAGE);
    });

    // Unticking takes the row back out of the batch. Ticking an empty row asks
    // for the number rather than inventing one.
    check.addEventListener('change', () => {
      if (!check.checked) { drop(); return; }
      const value = readPercent(percent);
      if (value === null) {
        check.checked = false;
        toast('اول درصد تخفیف این محصول را وارد کنید');
        percent.focus();
        return;
      }
      const batch = readSpecialBatch();
      batch[id] = value;
      writeSpecialBatch(batch);
      paintHint();
    });
  });

  const refreshProductsList = async () => {
    if ($('#admin')) {
      await renderAdminResource('products', adminResources.products, { forceRefresh: true }).catch(() => {});
    } else if (typeof renderManagerResource === 'function' && $('#managerWorkspace')) {
      await renderManagerResource('products').catch(() => {});
    }
  };

  const minutes = $('[data-special-minutes]');
  $('[data-special-activate]')?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    const items = Object.entries(readSpecialBatch()).map(([product, percent]) => ({ product, percent }));
    if (!items.length) {
      toast('اول برای محصول‌های موردنظر درصد تخفیف را وارد کنید');
      return;
    }
    const duration = Number(minutes?.value);
    if (!Number.isFinite(duration) || duration < 1) {
      toast('مدت تخفیف ویژه را به دقیقه وارد کنید');
      minutes?.focus();
      return;
    }
    setButtonBusy(button, true, 'در حال فعال‌سازی…');
    try {
      const result = await api('/admin/products/special-discount', { method: 'PATCH', body: { minutes: duration, items } });
      toast(result.message);
      // The batch has become the live campaign, so it stops being pending --
      // leaving it would silently re-apply on the next press.
      writeSpecialBatch({});
      if (minutes) minutes.value = '';
      // The storefront is holding prices worked out before this existed.
      invalidateApiCache(['catalog', 'content']);
      await refreshProductsList();
    } catch (error) {
      toast(error.message);
      setButtonBusy(button, false);
    }
  });

  $('[data-special-clear]')?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    if (!await prettyConfirm('لغو تخفیف‌های ویژه', 'همهٔ تخفیف‌های ویژهٔ فعال در فروشگاه بلافاصله غیرفعال شوند؟', 'لغو تخفیف‌ها')) return;
    setButtonBusy(button, true, 'در حال لغو…');
    try {
      const result = await api('/admin/products/special-discount', { method: 'PATCH', body: { clear: true } });
      toast(result.message);
      writeSpecialBatch({});
      invalidateApiCache(['catalog', 'content']);
      await refreshProductsList();
    } catch (error) {
      toast(error.message);
      setButtonBusy(button, false);
    }
  });
}

function adminPopup(content, className = '') {
  const modal = document.createElement('div');
  modal.className = `cv-modal pretty-confirm-backdrop admin-popup-backdrop ${className}`.trim();
  modal.innerHTML = `<section class="cv-modal-panel pretty-confirm admin-popup" role="dialog" aria-modal="true"><button class="cv-modal-close pretty-confirm-x" type="button" data-admin-popup-close aria-label="بستن">×</button>${content}</section>`;
  const close = () => {
    document.removeEventListener('keydown', onKeydown);
    modal.remove();
  };
  const onKeydown = (event) => { if (event.key === 'Escape') close(); };
  document.addEventListener('keydown', onKeydown);
  modal.addEventListener('click', (event) => { if (event.target === modal) close(); });
  modal.querySelector('[data-admin-popup-close]')?.addEventListener('click', close);
  modal.closePopup = close;
  document.body.appendChild(modal);
  requestAnimationFrame(() => modal.querySelector('[data-admin-popup-close]')?.focus());
  return modal;
}

function broadcastSegmentQuery(form) {
  const data = new FormData(form);
  const params = new URLSearchParams();
  ['source', 'purchase', 'city', 'interest'].forEach((key) => {
    const value = String(data.get(key) || '').trim();
    if (value) params.set(key, value);
  });
  if (form.elements.verifiedOnly?.checked) params.set('verifiedOnly', 'true');
  return params;
}

async function openBroadcastRecipients(channel, form) {
  const channelLabel = channel === 'sms' ? 'شماره‌های پیامکی' : 'ایمیل‌ها';
  const modal = adminPopup(`<span class="panel-eyebrow">گیرنده‌های اطلاعیه</span><h3>${channelLabel}</h3><div class="recipient-list-loading" aria-live="polite">در حال دریافت فهرست...</div>`, 'broadcast-recipients-backdrop');
  try {
    const params = broadcastSegmentQuery(form);
    params.set('channel', channel);
    const result = await api(`/admin/broadcasts/recipients?${params}`);
    const rows = Array.isArray(result.recipients) ? result.recipients : [];
    const content = modal.querySelector('.recipient-list-loading');
    content.className = 'broadcast-recipient-content';
    content.innerHTML = rows.length ? `
      <p class="muted">${Number(result.activeCount || 0).toLocaleString('fa-IR')} فعال از ${Number(result.count || rows.length).toLocaleString('fa-IR')} نتیجه</p>
      <div class="broadcast-recipient-list">
        ${rows.map((recipient) => `<article class="broadcast-recipient-row ${recipient.active ? '' : 'is-disabled'}">
          <div><b dir="ltr">${escapeHtml(recipient.contact)}</b><small>${escapeHtml((recipient.accounts || []).map((account) => account.label).join('، ') || 'عضو خبرنامه')}</small></div>
          <span class="recipient-source">${escapeHtml(recipient.sourceLabel)}</span>
          <span class="recipient-verification ${recipient.verified ? 'is-verified' : 'is-unverified'}">${recipient.verified ? 'تأیید شده' : 'تأیید نشده'}</span>
          <button class="btn ghost recipient-status-button" type="button" data-recipient-status="${recipient.active ? 'disable' : 'enable'}" data-recipient-contact="${escapeHtml(recipient.contact)}">${recipient.active ? 'غیرفعال کردن' : 'فعال کردن'}</button>
        </article>`).join('')}
      </div>` : '<div class="finder-empty">گیرنده فعالی برای این کانال وجود ندارد.</div>';
    modal.querySelectorAll('[data-recipient-status]').forEach((button) => button.addEventListener('click', async () => {
      const enable = button.dataset.recipientStatus === 'enable';
      if (!enable && !await prettyConfirm('غیرفعال‌کردن گیرنده', 'ارسال اطلاعیه برای این شماره یا ایمیل تا زمان فعال‌سازی دوباره متوقف شود؟', 'غیرفعال کردن')) return;
      setButtonBusy(button, true, 'در حال ذخیره…');
      try {
        const response = await api('/admin/broadcasts/recipients/status', { method: 'PATCH', body: { channel, contact: button.dataset.recipientContact, active: enable } });
        toast(response.message);
        modal.closePopup();
        openBroadcastRecipients(channel, form);
      } catch (error) { setButtonBusy(button, false); toast(error.message); }
    }));
  } catch (error) {
    const content = modal.querySelector('.recipient-list-loading');
    if (content) content.innerHTML = `<div class="settings-feedback is-error">${escapeHtml(error.message)}</div><button class="btn ghost" type="button" data-recipient-retry>تلاش دوباره</button>`;
    modal.querySelector('[data-recipient-retry]')?.addEventListener('click', () => { modal.closePopup(); openBroadcastRecipients(channel, form); });
  }
}

async function previewBroadcast(event) {
  event.preventDefault();
  const form = event.target;
  const channel = form.dataset.broadcastForm;
  const values = Object.fromEntries(new FormData(form));
  try {
    const preview = await api('/admin/broadcasts/preview', { method: 'POST', body: { channel, ...values } });
    const modal = document.createElement('div');
    modal.className = 'cv-modal pretty-confirm-backdrop broadcast-preview-backdrop';
    modal.innerHTML = `<section class="cv-modal-panel pretty-confirm broadcast-preview"><button class="cv-modal-close pretty-confirm-x" type="button" data-preview-cancel aria-label="بستن">×</button><span class="panel-eyebrow">تأیید نهایی</span><h3>${channel === 'sms' ? 'پیش‌نمایش پیامک' : escapeHtml(preview.subject)}</h3><p><b>${Number(preview.recipientCount).toLocaleString('fa-IR')}</b> گیرنده فعال</p><div class="broadcast-preview-content">${channel === 'sms' ? `<div class="sms-phone-preview">${escapeHtml(preview.content)}</div>` : '<iframe title="پیش‌نمایش ایمیل" sandbox data-email-preview></iframe>'}</div><div class="row"><button class="btn" type="button" data-preview-send>تأیید و ارسال</button><button class="btn ghost" type="button" data-preview-cancel>بازگشت</button></div></section>`;
    document.body.appendChild(modal);
    if (channel === 'email') modal.querySelector('[data-email-preview]').srcdoc = preview.content;
    modal.querySelectorAll('[data-preview-cancel]').forEach((button) => button.addEventListener('click', () => modal.remove()));
    modal.querySelector('[data-preview-send]').addEventListener('click', async (clickEvent) => {
      const button = clickEvent.currentTarget; button.disabled = true; button.textContent = 'در حال ارسال...';
      try {
        const key = crypto.randomUUID?.() || `broadcast-${Date.now()}`;
        const result = await api('/admin/broadcasts/send', { method: 'POST', headers: { 'Idempotency-Key': key }, body: { confirmationToken: preview.confirmationToken } });
        modal.remove();
        toast(result.message);
      } catch (error) { button.disabled = false; button.textContent = 'تأیید و ارسال'; toast(error.message); }
    });
  } catch (error) { toast(error.message); }
}

async function renderAdminResource(key, resource, { forceRefresh = false } = {}) {
  $('#admin').innerHTML = '<div class="card">در حال بارگذاری...</div>';
  const items = await api(resource.endpoint, {
    cacheTtl: key === 'tickets' ? 0 : 8_000,
    cacheTags: ['admin', key],
    forceRefresh
  }).catch((error) => ({ error: error.message }));

  if (items.error) {
    $('#admin').innerHTML = `<div class="card">${escapeHtml(items.error)}</div>`;
    return;
  }

  const rows = Array.isArray(items) ? items : [];
  // What the list shows can be narrower than what was fetched; `rows` stays
  // whole so the editor behind the table still sees everything.
  const listed = resource.listRows ? resource.listRows(rows) : rows;
  const hasLiveSpecial = key === 'products' && rows.some((item) => specialDiscountMinutesLeft(item) > 0);
  $('#admin').innerHTML = `
    <section class="card admin-resource-head">
      <div class="section-title">
        <div><span class="panel-eyebrow">مدیریت فروشگاه</span><h2>${resource.title}</h2><small class="admin-result-count">${listed.length.toLocaleString('fa-IR')} مورد</small></div>
        <div class="admin-resource-actions">
          ${resource.createDisabled ? '' : `<button class="btn" type="button" data-admin-create="${key}">افزودن</button>`}
          ${['orders', 'products'].includes(key) ? `<button class="btn ghost" type="button" data-admin-export="/admin/exports/${key}.xls">دریافت خروجی اکسل</button>` : ''}
        </div>
      </div>
      ${key === 'products' ? specialDiscountToolbox(hasLiveSpecial) : ''}
      <form class="admin-resource-search" data-admin-search="${key}">
        <label><span>جست‌وجو در ${resource.title}</span><input class="input" name="search" placeholder="نام، شناسه یا عبارت موردنظر"></label>
        ${key === 'orders' ? `<label><span>وضعیت سفارش</span><select class="input" name="status"><option value="">همه وضعیت‌ها</option><option value="pending">ثبت سفارش</option><option value="paid">تأیید پرداخت</option><option value="processing">آماده‌سازی</option><option value="shipped">تحویل به پست</option><option value="delivered">تحویل داده شده</option><option value="canceled">لغو شده</option><option value="refunded">مرجوع/بازگشت وجه</option><option value="custom">وضعیت دیگر</option></select></label>` : ''}
        <button class="btn ghost" type="submit">جست‌وجو</button>
        <button class="btn ghost" type="button" data-admin-refresh="${key}">بازنشانی</button>
      </form>
    </section>
    ${key === 'tickets'
      ? `<div class="admin-ticket-resource" tabindex="0" aria-label="جدول ${resource.title}">${renderAdminTable(key, resource, listed, rows)}</div>`
      : `<div class="card table-wrap admin-resource-table" tabindex="0" aria-label="جدول ${resource.title}">${renderAdminTable(key, resource, listed, rows)}</div>`}
    <div id="adminEditor"></div>
  `;

  bindAdminResourceActions(key, resource);
  if (key === 'tickets') {
    connectTicketRealtime({
      admin: true,
      onUpdate: async (event) => {
        if ((location.hash || '#dashboard') !== '#tickets' || adminTicketMutationInFlight) return;
        invalidateApiCache(['tickets']);
        const openTicketId = document.querySelector('.admin-ticket-detail .support-chat-body')?.dataset.ticketId || '';
        // A message in the thread that is already open is folded in without
        // disturbing the list, the header or the reply box.
        if (event?.ticketId && String(event.ticketId) === openTicketId && !event.deleted && !event.closed) {
          const rows = await api(adminResources.tickets.endpoint, { forceRefresh: true, cacheTags: ['admin', 'tickets'] }).catch(() => null);
          const ticket = Array.isArray(rows) ? rows.find((row) => String(row._id) === openTicketId) : null;
          if (ticket && appendAdminTicketMessages(ticket)) return;
        }
        clearTimeout(adminTicketRefreshTimer);
        adminTicketRefreshTimer = setTimeout(() => renderAdminResource('tickets', adminResources.tickets, { forceRefresh: true }), 180);
      },
      onStatus: (connected) => document.querySelector('.admin-ticket-resource')?.classList.toggle('is-live', connected)
    });
  }
}

/**
 * `rows` is what the table shows; `dataRows` is what the form behind it reads.
 *
 * They are the same for every resource but one. The category list shows roots
 * only -- see `listRows` on that resource -- while its edit form still needs
 * every category at every depth to rebuild a branch. Serialising only the
 * visible rows would leave the subcategory editor believing each root was
 * childless and quietly offering to recreate the tree from scratch.
 */
function renderAdminTable(key, resource, rows, dataRows = rows) {
  if (key === 'tickets') return renderAdminTicketCards(key, rows);
  if (!rows.length) {
    return '<div class="empty-state admin-empty-result"><p class="muted">موردی برای نمایش وجود ندارد.</p></div>';
  }

  return `
    <table class="table admin-std-table">
      <thead>
        <tr>
          ${resource.columns.map((column) => `<th data-col="${escapeHtml(column)}">${adminColumnLabel(column)}</th>`).join('')}
          <th data-col="actions">عملیات</th>
        </tr>
      </thead>
      <tbody>
        ${rows.map((item) => `
          <tr>
            ${resource.columns.map((column) => `<td data-col="${escapeHtml(column)}" data-label="${escapeHtml(adminColumnLabel(column))}">${adminCellHtml(item[column], column, item)}</td>`).join('')}
            <td data-col="actions" data-label="عملیات"><div class="table-actions">
              ${key === 'orders' ? `<button class="btn" type="button" data-order-details="${item._id}">اطلاعات خرید</button>` : ''}
              ${key === 'orders' ? '' : `<button class="btn ghost" type="button" data-admin-edit="${key}" data-id="${item._id}">ویرایش</button>`}
              ${key === 'products' ? specialDiscountCell(item) : ''}
              ${key === 'users' && currentAuth.user?.role === 'admin' ? `<button class="btn ghost" type="button" data-user-notification="${item._id}" data-user-name="${escapeHtml(item.fullName || item.username || 'کاربر')}">ارسال اعلان</button>` : ''}
              ${resource.deleteDisabled || (key === 'orders' && currentAuth.user?.role !== 'admin') ? '' : `<button class="btn ghost ${key === 'orders' ? 'is-danger' : ''}" type="button" data-admin-delete="${key}" data-id="${item._id}">حذف</button>`}
            </div></td>
          </tr>
        `).join('')}
      </tbody>
    </table>
    <script type="application/json" id="adminData-${key}">${JSON.stringify(dataRows).replace(/</g, '\\u003c')}</script>
  `;
}


function renderTicketMessages(item) {
  return [
    { role: item.source === 'contact' ? 'guest' : 'user', name: escapeHtml(item.user?.fullName || item.guestName || 'کاربر'), message: multilineText(item.message), attachments: item.attachments, createdAt: item.createdAt },
    ...(item.replies || []).map((reply) => ({ role: reply.role || (reply.by?.role === 'admin' ? 'admin' : 'user'), name: escapeHtml(reply.by?.fullName || ''), message: multilineText(reply.message), attachments: reply.attachments, createdAt: reply.createdAt }))
  ];
}

function isOnlineUser(user) {
  return (user?.activeSessions || []).some((session) => Date.now() - new Date(session.lastSeenAt).getTime() < 2 * 60 * 1000);
}

/** One chat bubble in the admin ticket view. */
function adminChatMessageArticle(item) {
  return `
    <article class="chat-message ${item.role === 'admin' ? 'from-admin' : 'from-user'}">
      <small>${item.role === 'admin' ? (item.name || 'ادمین') : (item.name || 'کاربر')}</small>
      <p>${item.message || ''}</p>
      ${attachmentLinks(item.attachments)}
      <time>${faDate(item.createdAt || Date.now(), true)}</time>
    </article>`;
}

/**
 * Append new replies into the ticket the admin is already looking at.
 *
 * Re-rendering the whole tickets section on every incoming message threw away
 * the reply the admin was part-way through typing. This only touches the chat
 * body, and only when the message belongs to the open ticket -- anything else
 * (a new ticket, a message in a different thread) still needs the list to be
 * rebuilt, so the caller falls back to that.
 */
function appendAdminTicketMessages(ticket) {
  const body = document.querySelector('.admin-ticket-detail .support-chat-body');
  if (!body || String(body.dataset.ticketId || '') !== String(ticket._id || '')) return false;
  const messages = renderTicketMessages(ticket);
  const rendered = Number(body.dataset.messageCount || 0);
  const fresh = messages.slice(rendered);
  if (!fresh.length) return true;
  const wasAtEnd = body.scrollHeight - body.scrollTop - body.clientHeight < 100;
  body.insertAdjacentHTML('beforeend', fresh.map(adminChatMessageArticle).join(''));
  body.dataset.messageCount = String(messages.length);
  if (wasAtEnd) body.scrollTo({ top: body.scrollHeight, behavior: 'smooth' });
  return true;
}

function renderAdminTicketCards(key, rows) {
  if (!rows.length) return '<p class="muted">تیکتی برای نمایش وجود ندارد.</p>';
  const selectedId = sessionStorage.getItem('selectedAdminTicket') || rows[0]._id;
  const selected = rows.find((item) => item._id === selectedId) || rows[0];
  const online = selected.user && isOnlineUser(selected.user);
  const selectedStatus = selected.status || 'open';
  const selectedClosed = selectedStatus === 'closed';
  const removedByUser = selectedClosed && selected.closedBy === 'user';
  const ticketMessages = renderTicketMessages(selected);
  const messages = ticketMessages.map(adminChatMessageArticle).join('');
  const composer = selectedClosed
    ? `<div class="ticket-closed-composer">این گفت‌وگو بسته شده و امکان ارسال پاسخ جدید ندارد.</div>`
    : `<form class="support-reply-form" data-ticket-reply="${escapeHtml(selected._id)}">
        <label class="chat-file"><input type="file" name="attachments" accept="image/jpeg,image/png,image/webp,image/gif,application/pdf,text/plain" multiple><span><svg class="ticket-icon-paperclip" viewBox="0 0 24 24" aria-hidden="true"><path d="m21.4 11.1-9.1 9.1a6 6 0 0 1-8.5-8.5L13 2.6a4 4 0 0 1 5.7 5.6l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5"></path></svg><b>پیوست</b></span></label>
        <textarea class="input chat-textarea" name="message" rows="1" maxlength="3000" placeholder="پاسخ خود را بنویسید..."></textarea>
        <button class="chat-send" aria-label="ارسال پاسخ" title="ارسال پاسخ"><svg class="ticket-icon-send" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5"></path><path d="m6.5 10.5 5.5-5.5 5.5 5.5"></path></svg><b>ارسال</b></button>
      </form>`;

  const selectedBan = selected.banContext && (selected.banContext.banKey || selected.banContext.banId || selected.banContext.deviceHash)
    ? selected.banContext
    : null;
  const selectedBanActive = Boolean(selectedBan && selectedBan.isCurrentlyBanned === true);
  const selectedBanLiveStatus = selectedBan?.liveStatus || (selectedBanActive ? 'active' : 'lifted');
  const adminPanelBase = String(currentAuth.user?.managementPath || '').replace(/\/+$/, '');
  const selectedBanUnbanUrl = selectedBan?.banKey && currentAuth.user?.role === 'admin' && adminPanelBase
    ? `${adminPanelBase}/device-bans/${encodeURIComponent(selectedBan.banKey)}/unban`
    : '';
  const bannedTicketBar = selectedBan
    ? (selectedBanActive
      ? `<div class="ticket-ban-status-bar is-active" style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;padding:12px 16px;background:#fef2f2;border-bottom:1px solid #fecaca">
          <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px">
            <span class="status-pill is-stop">ارسال شده از دستگاه بن‌شده (فعال)</span>
            <small style="color:#7f1d1d">${selectedBan.isPermanent ? 'بن دائمی' : `بن ۲۴ ساعته · نوبت ${Number(selectedBan.strikeNumber || 1).toLocaleString('fa-IR')} از ۳`}${selectedBan.reasonLabel || selectedBan.reason ? ` · ${escapeHtml(selectedBan.reasonLabel || selectedBan.reason)}` : ''}</small>
          </div>
          <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px">
            ${currentAuth.user?.role === 'admin' && selectedBan.banKey ? `<button class="btn" type="button" data-ticket-unban-key="${escapeHtml(selectedBan.banKey)}" style="padding:7px 14px;font-size:.82rem">رفع بن فوری دستگاه</button>` : ''}
            ${selectedBanUnbanUrl ? `<a class="btn ghost" href="${escapeHtml(selectedBanUnbanUrl)}" style="padding:7px 12px;font-size:.82rem">بررسی جزئیات</a>` : ''}
          </div>
        </div>`
      : `<div class="ticket-ban-status-bar is-resolved" style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;padding:11px 16px;background:#ecfdf5;border-bottom:1px solid #a7f3d0">
          <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px">
            <span class="status-pill is-ok">${selectedBanLiveStatus === 'reset' ? 'سابقه بن این دستگاه صفر شده است' : selectedBanLiveStatus === 'expired' ? 'محدودیت ۲۴ ساعته دستگاه منقضی شده' : 'ارسال شده از دستگاه بن‌شده — رفع بن شده'}</span>
            <small style="color:#065f46">این تیکت هنگام محدودیت ثبت شده بود، اما دستگاه در حال حاضر در وضعیت عادی (فعال) است.</small>
          </div>
        </div>`)
    : '';

  return `<div class="admin-ticket-shell">
    <aside class="admin-ticket-list-panel">
      <header><div><b>گفت‌وگوها</b><small>آخرین تیکت‌های پشتیبانی</small></div><span>${rows.length.toLocaleString('fa-IR')}</span></header>
      <div class="admin-ticket-list">${rows.map((item) => {
        const status = item.status || 'open';
        const hasBanContext = Boolean(item.banContext && (item.banContext.banKey || item.banContext.banId || item.banContext.deviceHash));
        const activeBanned = Boolean(hasBanContext && item.banContext.isCurrentlyBanned === true);
        const banListTag = activeBanned
          ? ' · دستگاه بن‌شده'
          : (hasBanContext ? ' · رفع بن شده' : '');
        return `<button class="admin-ticket-list-item ${item._id === selected._id ? 'active' : ''}" type="button" data-ticket-select="${escapeHtml(item._id)}">
          <span class="admin-ticket-item-head"><b>${escapeHtml(item.subject)}</b><i class="ticket-status ticket-status-${status}">${supportTicketStatusLabel(status)}</i></span>
          <small>${escapeHtml(item.user?.fullName || item.guestName || 'کاربر مهمان')} · ${item.user ? (isOnlineUser(item.user) ? 'آنلاین' : 'آفلاین') : 'مهمان'}${banListTag}</small>
          <time>${faDate(item.updatedAt || item.createdAt, true)}</time>
        </button>`;
      }).join('')}</div>
    </aside>
    <section class="support-chat admin-ticket-detail ${selectedClosed ? 'is-closed' : ''}">
      ${removedByUser ? '<div class="ticket-closure-notice" role="status">تیکت توسط کاربر حذف شده</div>' : ''}
      ${bannedTicketBar}
      <header class="support-chat-header">
        <div>
          <span class="support-orb ${online ? 'is-online' : 'is-offline'}"></span>
          <b>${escapeHtml(selected.subject)}</b>
          <p class="muted">${escapeHtml(selected.user?.fullName || selected.guestName || 'کاربر مهمان')} · ${escapeHtml(selected.guestMobile || selected.user?.mobile || selected.guestEmail || selected.user?.email || 'بدون اطلاعات تماس')}</p>
        </div>
        <div class="support-header-actions">
          <span class="ticket-status ticket-status-${selectedStatus}">${supportTicketStatusLabel(selectedStatus)}</span>
          <span class="ticket-priority">اولویت ${supportTicketPriorityLabel(selected.priority)}</span>
          <button class="btn ghost" type="button" data-ticket-close="${escapeHtml(selected._id)}">حذف از فهرست</button>
        </div>
      </header>
      <div class="support-chat-body" data-message-count="${ticketMessages.length}" data-ticket-id="${escapeHtml(selected._id)}">${messages}</div>
      ${composer}
    </section>
  </div><script type="application/json" id="adminData-${key}">${JSON.stringify(rows).replace(/</g, '\u003c')}</script>`;
}

function bindAdminResourceActions(key, resource) {
  bindAdminExportButtons($('#admin'));
  $(`[data-admin-create="${key}"]`)?.addEventListener('click', () => { renderAdminEditor(key, resource); scrollToNewContent($('#adminEditor')); });
  $(`[data-admin-refresh="${key}"]`)?.addEventListener('click', () => renderAdminResource(key, resource, { forceRefresh: true }));
  $(`[data-admin-search="${key}"]`)?.addEventListener('submit', (event) => {
    event.preventDefault();
    const formData = new FormData(event.target);
    renderAdminResourceWithQuery(key, resource, formData);
  });
  if (key === 'products') bindSpecialDiscountBatch();
  $$(`[data-admin-edit="${key}"]`).forEach((button) => {
    button.addEventListener('click', () => {
      const item = adminData(key).find((entry) => entry._id === button.dataset.id);
      renderAdminEditor(key, resource, item);
      scrollToNewContent($('#adminEditor'));
    });
  });
  $$(`[data-admin-delete="${key}"]`).forEach((button) => {
    button.addEventListener('click', () => deleteAdminItem(key, resource, button.dataset.id));
  });
  $$('[data-user-notification]').forEach((button) => {
    button.addEventListener('click', () => openUserNotification(button.dataset.userNotification, button.dataset.userName));
  });
  $$('[data-ticket-unban-key]').forEach((button) => {
    button.addEventListener('click', async () => {
      const banKey = button.dataset.ticketUnbanKey;
      if (!banKey) return;
      const ok = await prettyConfirm(
        'رفع بن دستگاه',
        'محدودیت سخت‌افزاری این دستگاه برداشته شود و دسترسی کاربر به حالت عادی بازگردد؟',
        'تأیید رفع بن'
      );
      if (!ok) return;
      setButtonBusy(button, true, 'در حال رفع بن…');
      try {
        const result = await api(`/admin/device-bans/${encodeURIComponent(banKey)}/unban`, { method: 'POST', body: {} });
        toast(result.message || 'محدودیت دستگاه با موفقیت رفع شد');
        await renderAdminResource('tickets', adminResources.tickets, { forceRefresh: true });
      } catch (error) {
        setButtonBusy(button, false);
        toast(error.message);
      }
    });
  });
  $$('[data-order-details]').forEach((button) => {
    button.addEventListener('click', () => openAdminOrderDetails(button.dataset.orderDetails));
  });
  $$('[data-ticket-select]').forEach((button) => {
    button.addEventListener('click', () => {
      sessionStorage.setItem('selectedAdminTicket', button.dataset.ticketSelect);
      renderAdminResource(key, resource);
    });
  });
  $$('[data-ticket-close]').forEach((button) => {
    button.addEventListener('click', async () => {
      if (!await prettyConfirm('حذف تیکت', 'این تیکت از فهرست مدیریت حذف شود؟', 'حذف تیکت')) return;
      adminTicketMutationInFlight = true;
      try {
        const result = await api('/admin/tickets/' + button.dataset.ticketClose, { method: 'DELETE' }).catch((error) => ({ message: error.message }));
        toast(result.message);
        sessionStorage.removeItem('selectedAdminTicket');
        renderAdminResource(key, resource);
      } finally {
        adminTicketMutationInFlight = false;
      }
    });
  });
  $$('[data-ticket-reply]').forEach((form) => {
    bindChatComposer(form);
    form.querySelector('[name="message"]')?.addEventListener('keydown', submitOnEnter);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const message = String(form.elements.message?.value || '').trim();
      const files = [...(form.elements.attachments?.files || [])];
      if (!message && !files.length) { toast('متن پاسخ یا یک فایل پیوست را انتخاب کنید'); return; }
      const formData = new FormData();
      formData.set('message', message);
      files.forEach((file) => formData.append('attachments', file, file.name));
      form.querySelectorAll('button, textarea, input').forEach((field) => { field.disabled = true; });
      adminTicketMutationInFlight = true;
      try {
        const result = await apiForm('/admin/tickets/' + form.dataset.ticketReply + '/replies', formData).catch((error) => ({ message: error.message }));
        toast(result.message);
        if (result.ticket) renderAdminResource(key, resource);
        else form.querySelectorAll('button, textarea, input').forEach((field) => { field.disabled = false; });
      } finally {
        adminTicketMutationInFlight = false;
      }
    });
  });
}

async function renderAdminResourceWithQuery(key, resource, formData) {
  const paramsObject = new URLSearchParams();
  const search = String(formData.get('search') || '').trim();
  const status = String(formData.get('status') || '').trim();
  if (search) paramsObject.set('search', search);
  if (status) paramsObject.set('status', status);
  const params = paramsObject.toString() ? '?' + paramsObject.toString() : '';
  $('#admin').innerHTML = '<div class="card">در حال جست‌وجو...</div>';
  const items = await api(resource.endpoint + params).catch((error) => ({ error: error.message }));
  if (items.error) {
    $('#admin').innerHTML = `<div class="card">${escapeHtml(items.error)}</div>`;
    return;
  }
  const resultMarkup = key === 'tickets'
    ? `<div class="admin-ticket-resource" tabindex="0" aria-label="نتایج ${resource.title}">${renderAdminTable(key, resource, items)}</div>`
    : `<div class="card table-wrap admin-resource-table" tabindex="0" aria-label="نتایج ${resource.title}">${renderAdminTable(key, resource, items)}</div>`;
  const exportButton = ['orders', 'products'].includes(key) ? `<button class="btn ghost" type="button" data-admin-export="/admin/exports/${key}.xls${params}">دریافت خروجی اکسل</button>` : '';
  $('#admin').innerHTML = `<div class="card admin-result-actions"><button class="btn ghost" type="button" data-admin-back>بازگشت</button>${exportButton}</div>${resultMarkup}<div id="adminEditor"></div>`;
  $('[data-admin-back]')?.addEventListener('click', () => renderAdminSection());
  bindAdminResourceActions(key, resource);
}

function renderAdminEditor(key, resource, item = null) {
  const editor = $('#adminEditor');
  editor.innerHTML = `
    <form class="card list" id="adminEditForm">
      <h3>${item ? 'ویرایش' : 'افزودن'} ${resource.title}</h3>
      ${resource.fields.map((field) => adminField(field, item, key)).join('')}
      <div class="row">
        <button class="btn" type="submit">ذخیره</button>
        <button class="btn ghost" type="button" data-admin-cancel>انصراف</button>
      </div>
    </form>
  `;

  bindRichTextToolbar(editor);
  bindAdminUploads(editor);
  bindAdminVolumeEditors(editor);
  bindAdminBoxEditors(editor);
  bindCategoryBranchEditors(editor);
  bindJalaliDatePickers(editor);
  bindCampaignUtmAssistant(editor, key, item);
  bindCampaignExperimentAssistant(editor, key);
  bindUserDeviceBanSection(editor, key, item);
  bindWalletCreditSection(editor, key, item);
  bindAdminPasswordToggles(editor);
  const dynamicSelectHydration = hydrateDynamicSelects(editor);
  const editForm = $('#adminEditForm');
  if (item && editForm) {
    editForm.dataset.initialForm = formValueSignature(editForm);
    dynamicSelectHydration.finally(() => { editForm.dataset.initialForm = formValueSignature(editForm); });
  }
  $('[data-admin-cancel]')?.addEventListener('click', () => { editor.innerHTML = ''; });
  editForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const hasNewFile = [...event.target.querySelectorAll('input[type="file"]')].some((input) => input.files?.length);
    if (item && !hasNewFile && formValueSignature(event.target) === event.target.dataset.initialForm) {
      toast('تغییری برای ذخیره وجود ندارد');
      return;
    }
    await saveAdminItem(key, resource, item, event.target);
  });
}


function campaignUtmValue(value = '', fallback = 'campaign') {
  const cleaned = String(value || fallback)
    .trim()
    .toLowerCase()
    .replace(/[\u200c\s]+/g, '-')
    .replace(/[^a-z0-9\u0600-\u06ff_-]+/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return cleaned || fallback;
}

function campaignUtmSuggestions(form) {
  const poster = form.querySelector('[name="poster"]')?.value || '';
  const posterName = poster.split('/').pop()?.split('.')[0] || '';
  const dateKey = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const campaign = campaignUtmValue(posterName, `hero-${dateKey}`);
  const variant = String(form.querySelector('[name="experimentVariant"]')?.value || 'A').toLowerCase();
  const experimentEnabled = Boolean(form.querySelector('[name="experimentEnabled"]')?.checked);
  return {
    utmSource: 'homepage',
    utmMedium: 'hero',
    utmCampaign: campaign,
    utmTerm: '',
    utmContent: experimentEnabled ? `variant-${variant}` : 'hero-poster',
    utmId: `cmp-${campaign}`
  };
}

function bindCampaignUtmAssistant(scope, key, item) {
  if (key !== 'campaigns') return;
  const form = scope.querySelector('#adminEditForm');
  if (!form || form.dataset.utmAssistantBound) return;
  form.dataset.utmAssistantBound = 'true';
  const firstUtm = form.querySelector('[name="utmSource"]');
  if (!firstUtm) return;
  const firstContainer = firstUtm.closest('.admin-utm-field') || firstUtm;
  firstContainer.insertAdjacentHTML('beforebegin', `<section class="campaign-utm-assistant"><div><span>ردیابی فروش این پوستر</span><h4>اطلاعات گزارش خودکار ساخته می‌شود</h4><p>در حالت عادی فقط لینک مقصد و پوستر را انتخاب کنید. برای نام‌گذاری اختصاصی گزارش، بخش تنظیمات ردیابی را باز کنید.</p></div><button class="btn ghost" type="button" data-utm-regenerate>بازسازی شناسه‌ها</button><code data-utm-preview>در حال ساخت لینک...</code></section><details class="campaign-advanced-fields" data-campaign-utm-details><summary>تنظیمات ردیابی و UTM</summary><div data-campaign-utm-fields></div></details>`);
  const utmInputs = [...form.querySelectorAll('[data-utm-field]')];
  const utmFields = form.querySelector('[data-campaign-utm-fields]');
  utmInputs.forEach((input) => utmFields?.append(input.closest('.admin-utm-field') || input));
  utmInputs.forEach((input) => {
    if (!input.value) input.dataset.autofilled = 'true';
    input.addEventListener('input', () => { input.dataset.autofilled = 'manual'; updateCampaignUtmPreview(form); });
  });
  const apply = (force = false) => {
    const suggestions = campaignUtmSuggestions(form);
    Object.entries(suggestions).forEach(([name, value]) => {
      const input = form.querySelector(`[name="${name}"]`);
      if (!input) return;
      if (force || !input.value || input.dataset.autofilled === 'true') {
        input.value = value;
        input.dataset.autofilled = 'true';
      }
    });
    updateCampaignUtmPreview(form);
  };
  ['poster', 'link', 'experimentEnabled', 'experimentVariant'].forEach((name) => {
    form.querySelector(`[name="${name}"]`)?.addEventListener('input', () => apply(false));
    form.querySelector(`[name="${name}"]`)?.addEventListener('change', () => apply(false));
  });
  form.querySelector('[data-utm-regenerate]')?.addEventListener('click', () => apply(true));
  apply(!item);
}

/**
 * The wallet-credit fields, gathered into their own section on the user form.
 *
 * They used to be a separate «افزودن اعتبار» button that replaced the editor
 * with a second, unrelated form -- so adjusting a balance and correcting a
 * phone number were two trips through the list. They are one form now. The
 * money still moves through /admin/wallet-adjust, which owns the idempotency
 * key, the balance guard and the ledger entry; only the place the admin types
 * it in has changed.
 *
 * Collapsed unless it is being used, because crediting a wallet is the rare
 * case on this form and an always-open money field invites an accidental one.
 */
function bindWalletCreditSection(scope, key, item) {
  if (key !== 'users') return;
  const form = scope.querySelector('#adminEditForm');
  const fields = form ? [...form.querySelectorAll('.admin-wallet-field')] : [];
  if (!form || !fields.length || form.dataset.walletSectionBound) return;
  // Only a real account can be credited, and only a full admin may do it.
  if (!item || currentAuth.user?.role !== 'admin') {
    fields.forEach((field) => field.remove());
    return;
  }
  form.dataset.walletSectionBound = 'true';
  const balance = Number(item.walletBalance || 0);
  fields[0].insertAdjacentHTML('beforebegin', `<details class="admin-wallet-section" data-wallet-section><summary>کیف پول کاربر</summary><p class="muted">موجودی فعلی: <b>${fmtHtml(balance)}</b></p><div data-wallet-fields></div></details>`);
  const holder = form.querySelector('[data-wallet-fields]');
  fields.forEach((field) => holder?.append(field));

  // The note is required only once an amount has actually been typed, so the
  // browser never blocks a save that has nothing to do with the wallet.
  const amount = form.querySelector('[name="walletAdjustment"]');
  const note = form.querySelector('[name="walletAdjustmentNote"]');
  const sync = () => {
    const active = String(amount?.value || '').trim() !== '';
    if (note) note.required = active;
    if (active) form.querySelector('[data-wallet-section]')?.setAttribute('open', '');
  };
  amount?.addEventListener('input', sync);
  sync();
}

function bindUserDeviceBanSection(scope, key, item) {
  if (key !== 'users' || !item) return;
  const form = scope.querySelector('#adminEditForm');
  if (!form || form.dataset.deviceBanSectionBound) return;
  form.dataset.deviceBanSectionBound = 'true';

  const roleSelect = form.querySelector('select[name="role"]');
  const statusSelect = form.querySelector('select[name="status"]');
  const isSelf = String(item._id) === String(currentAuth.user?._id || '');

  // Dynamically enforce Admin protection if role is toggled to 'admin'
  const syncAdminStatusOptions = () => {
    if (!statusSelect) return;
    const isAdminTarget = isSelf || item.role === 'admin' || roleSelect?.value === 'admin';
    const hwOption = statusSelect.querySelector('option[value="hardware_banned"]');
    if (isAdminTarget) {
      if (statusSelect.value === 'hardware_banned') statusSelect.value = 'active';
      if (hwOption) hwOption.remove();
    } else if (!hwOption) {
      const inactiveOpt = statusSelect.querySelector('option[value="inactive"]');
      const opt = document.createElement('option');
      opt.value = 'hardware_banned';
      opt.textContent = 'بن سخت‌افزاری';
      if (inactiveOpt) statusSelect.insertBefore(opt, inactiveOpt);
      else statusSelect.appendChild(opt);
    }
  };
  roleSelect?.addEventListener('change', syncAdminStatusOptions);
  syncAdminStatusOptions();

  if (currentAuth.user?.role !== 'admin' || item.role === 'admin' || isSelf) return;

  const statusWrap = statusSelect?.closest('.admin-plain-field') || statusSelect;
  if (!statusWrap) return;

  const banCount = Math.max(0, Number(item.banCount || 0));
  const isBannedNow = Boolean(item.hardwareBanActive || item.status === 'hardware_banned');
  const isPermanent = Boolean(item.hardwareBanPermanent);
  const statusBadge = isBannedNow
    ? `<span class="status-pill is-stop">${isPermanent ? 'بن سخت‌افزاری (دائمی)' : 'بن سخت‌افزاری (۲۴ ساعته)'}</span>`
    : '<span class="status-pill is-ok">عادی (بدون بن فعال)</span>';
  const hasAnythingToReset = banCount > 0 || isBannedNow;

  statusWrap.insertAdjacentHTML('afterend', `
    <section class="admin-device-ban-card" data-user-device-ban-card style="border:1px solid #e2e8f0;border-radius:14px;padding:14px 16px;background:#f8fafc;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px">
      <div style="display:flex;flex-direction:column;gap:6px">
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px">
          <b style="font-size:.9rem;color:#0f172a">وضعیت و سابقه دیوایس بن</b>
          <span data-device-ban-badge>${statusBadge}</span>
        </div>
        <small class="muted" data-device-ban-counter>سابقه دیوایس بن: <b>${banCount.toLocaleString('fa-IR')} از ۳</b>${banCount >= 4 ? ' (آستانه دائمی)' : ''}</small>
      </div>
      <button class="btn ghost" type="button" data-user-reset-device-bans="${escapeHtml(item._id)}" ${hasAnythingToReset ? '' : 'disabled'}>صفر کردن دیوایس بن‌ها</button>
    </section>
  `);

  const resetBtn = form.querySelector('[data-user-reset-device-bans]');
  resetBtn?.addEventListener('click', async () => {
    const approved = await prettyConfirm(
      'صفر کردن دیوایس بن‌ها',
      `تمام بن‌های سخت‌افزاری فعال و سابقه دیوایس بن کاربر «${item.fullName || item.username || 'کاربر'}» به‌طور کامل صفر شود و وضعیت حساب به «فعال» بازگردد؟`,
      'تأیید و صفر کردن'
    );
    if (!approved) return;
    setButtonBusy(resetBtn, true, 'در حال صفر کردن…');
    try {
      const result = await api(`/admin/users/${encodeURIComponent(item._id)}/reset-device-bans`, {
        method: 'POST',
        body: {}
      });
      toast(result.message || 'سابقه دیوایس بن کاربر صفر شد.');
      const updatedUser = result.user || {
        ...item,
        status: 'active',
        banCount: 0,
        hardwareBanActive: false,
        hardwareBanPermanent: false,
        hardwareBanUntil: null,
        activeDeviceBanKey: ''
      };
      await renderAdminResource('users', adminResources.users, { forceRefresh: true });
      const freshItem = adminData('users').find((entry) => String(entry._id) === String(item._id)) || updatedUser;
      renderAdminEditor('users', adminResources.users, freshItem);
    } catch (error) {
      setButtonBusy(resetBtn, false);
      toast(error.message);
    }
  });
}

function bindCampaignExperimentAssistant(scope, key) {
  if (key !== 'campaigns') return;
  const form = scope.querySelector('#adminEditForm');
  const enabled = form?.querySelector('[name="experimentEnabled"]');
  if (!form || !enabled || form.dataset.experimentAssistantBound) return;
  form.dataset.experimentAssistantBound = 'true';
  const firstContainer = enabled.closest('.admin-experiment-field') || enabled;
  firstContainer.insertAdjacentHTML('beforebegin', `<details class="campaign-advanced-fields" data-campaign-experiment-details><summary>تست A/B پوستر</summary><div class="campaign-experiment-help"><b>روش کار</b><p>دو کمپین بسازید، برای هر دو «نام مشترک تست» یکسان بگذارید و یکی را نسخه A و دیگری را B انتخاب کنید. هر بازدیدکننده همیشه همان نسخه را می‌بیند.</p><div data-experiment-summary></div></div><div data-campaign-experiment-fields></div></details>`);
  const holder = form.querySelector('[data-campaign-experiment-fields]');
  form.querySelectorAll('.admin-experiment-field').forEach((field) => holder?.append(field));
  const details = form.querySelector('[data-campaign-experiment-details]');
  const update = () => {
    const active = enabled.checked;
    const keyInput = form.querySelector('[name="experimentKey"]');
    const variant = form.querySelector('[name="experimentVariant"]')?.value || 'A';
    const weight = Math.max(1, Math.min(99, Number(form.querySelector('[name="experimentWeight"]')?.value || 50)));
    if (active && keyInput && !keyInput.value) keyInput.value = `hero-test-${new Date().toISOString().slice(0, 10)}`;
    holder?.querySelectorAll('input:not([name="experimentEnabled"]), select').forEach((field) => { field.disabled = !active; });
    const summary = form.querySelector('[data-experiment-summary]');
    if (summary) summary.textContent = active ? `این پوستر نسخه ${variant} است؛ نسخه A برای ${weight.toLocaleString('fa-IR')}٪ و نسخه B برای ${(100 - weight).toLocaleString('fa-IR')}٪ بازدیدکنندگان نمایش داده می‌شود.` : 'این پوستر برای همه بازدیدکنندگان نمایش داده می‌شود.';
    if (active) details.open = true;
    updateCampaignUtmPreview(form);
  };
  holder?.querySelectorAll('input,select').forEach((field) => { field.addEventListener('input', update); field.addEventListener('change', update); });
  update();
}

function updateCampaignUtmPreview(form) {
  const preview = form.querySelector('[data-utm-preview]');
  if (!preview) return;
  const link = form.querySelector('[name="link"]')?.value || '/products';
  const params = new URLSearchParams();
  [['utmSource', 'utm_source'], ['utmMedium', 'utm_medium'], ['utmCampaign', 'utm_campaign'], ['utmTerm', 'utm_term'], ['utmContent', 'utm_content']].forEach(([field, param]) => {
    const value = form.querySelector(`[name="${field}"]`)?.value?.trim();
    if (value) params.set(param, value);
  });
  const utmId = form.querySelector('[name="utmId"]')?.value?.trim();
  if (utmId) params.set('utm_id', utmId);
  if (form.querySelector('[name="experimentEnabled"]')?.checked) {
    const experimentKey = form.querySelector('[name="experimentKey"]')?.value?.trim();
    const experimentVariant = form.querySelector('[name="experimentVariant"]')?.value || 'A';
    if (experimentKey) params.set('ab_experiment', experimentKey);
    params.set('ab_variant', experimentVariant);
  }
  const glue = link.includes('?') ? '&' : '?';
  preview.textContent = params.toString() ? `${link}${glue}${params}` : link;
}

function categoryRowId(row) {
  return String(row?._id || row?.id || '');
}

function categoryRowParentId(row) {
  return String(row?.parentId || row?.parent?._id || row?.parent || '');
}

function categoryBranchMarkup(item = {}, categories = [], depth = 0) {
  const id = categoryRowId(item);
  const children = id ? categories.filter((row) => categoryRowParentId(row) === id) : [];
  return `<article class="admin-category-branch-node" data-category-branch-node data-existing-id="${escapeHtml(id)}" style="--category-depth:${depth}">
    <div class="admin-category-branch-row">
      <label><span>عنوان زیرمجموعه</span><input class="input" type="text" data-category-title maxlength="120" required value="${escapeHtml(item.title || '')}" placeholder="عنوان زیرمجموعه"></label>
      <button class="btn ghost" type="button" data-category-add-child>افزودن زیرمجموعه</button>
      ${id ? '<span class="admin-category-existing">ثبت‌شده</span>' : '<button class="admin-category-remove" type="button" data-category-remove>حذف</button>'}
    </div>
    <div class="admin-category-branch-list is-nested" data-category-branch-list>${children.map((child) => categoryBranchMarkup(child, categories, depth + 1)).join('')}</div>
  </article>`;
}

function bindCategoryBranchEditors(scope) {
  scope.querySelectorAll('[data-category-branch-editor]').forEach((editor) => {
    const rootList = editor.querySelector(':scope > [data-category-branch-list]');
    const empty = editor.querySelector('[data-category-branch-empty]');
    const refresh = () => empty?.toggleAttribute('hidden', Boolean(rootList.children.length));
    const addNode = (list, depth) => {
      list.insertAdjacentHTML('beforeend', categoryBranchMarkup({}, [], depth));
      list.lastElementChild?.querySelector('[data-category-title]')?.focus();
      refresh();
    };
    editor.querySelector('[data-category-add-root]')?.addEventListener('click', () => addNode(rootList, 0));
    editor.addEventListener('click', (event) => {
      const add = event.target.closest('[data-category-add-child]');
      if (add) {
        const node = add.closest('[data-category-branch-node]');
        const list = node.querySelector(':scope > [data-category-branch-list]');
        const depth = Number(node.style.getPropertyValue('--category-depth') || 0) + 1;
        addNode(list, depth);
        return;
      }
      const remove = event.target.closest('[data-category-remove]');
      if (remove) {
        remove.closest('[data-category-branch-node]')?.remove();
        refresh();
      }
    });
    refresh();
  });
}

function serializeCategoryBranchList(list) {
  if (!list) return [];
  return [...list.children]
    .filter((node) => node.matches('[data-category-branch-node]'))
    .map((node) => ({
      id: node.dataset.existingId || undefined,
      title: node.querySelector(':scope > .admin-category-branch-row [data-category-title]')?.value.trim() || '',
      children: serializeCategoryBranchList(node.querySelector(':scope > [data-category-branch-list]'))
    }));
}

function categoryTreePickerMarkup(rows, selected, name) {
  const rowMap = new Map(rows.map((row) => [categoryRowId(row), row]));
  const children = new Map();
  rows.forEach((row) => {
    const parent = categoryRowParentId(row);
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(row);
  });
  const selectedLeaves = new Set([...selected].filter((id) => {
    const descendants = [];
    const queue = [...(children.get(id) || [])];
    while (queue.length) {
      const row = queue.shift();
      descendants.push(categoryRowId(row));
      queue.push(...(children.get(categoryRowId(row)) || []));
    }
    return !descendants.some((descendant) => selected.has(descendant));
  }));
  const renderOptions = (parentId, depth = 0) => (children.get(parentId) || []).map((row) => {
    const id = categoryRowId(row);
    const nested = children.get(id) || [];
    return `<div class="admin-category-tree-option" style="--category-depth:${depth}">
      <label class="check-row"><input type="checkbox" name="${name}" value="${id}" ${selectedLeaves.has(id) ? 'checked' : ''}> <span>${escapeHtml(row.title)}</span></label>
      ${nested.length ? `<div class="admin-category-tree-children">${renderOptions(id, depth + 1)}</div>` : ''}
    </div>`;
  }).join('');
  const roots = rows.filter((row) => !categoryRowParentId(row) || !rowMap.has(categoryRowParentId(row)));
  return roots.map((root) => {
    const id = categoryRowId(root);
    const nested = children.get(id) || [];
    return `<section class="admin-category-tree-group"><h4>${escapeHtml(root.title)}</h4>${nested.length ? renderOptions(id, 0) : `<label class="check-row"><input type="checkbox" name="${name}" value="${id}" ${selectedLeaves.has(id) ? 'checked' : ''}> انتخاب این دسته‌بندی</label>`}</section>`;
  }).join('');
}

function adminField(field, item, resourceKey = '') {
  // The «آفر» fields are flat on the form and nested on the model, so each is
  // read back explicitly. The duration is shown as the minutes REMAINING, which
  // is what an admin re-opening the form wants to know and what re-saving the
  // form unchanged will then set again.
  const offerMinutesLeft = () => {
    const endsAt = item?.offer?.endsAt;
    if (!endsAt) return '';
    const remaining = new Date(endsAt).getTime() - Date.now();
    return remaining > 0 ? String(Math.ceil(remaining / 60000)) : '';
  };
  const value = field.name === 'offerActive'
    ? item?.offer?.active
    : field.name === 'offerPercent'
      ? item?.offer?.percent
      : field.name === 'offerMinutes'
        ? offerMinutesLeft()
        : field.name === 'categories'
          ? (item?.categories?.length ? item.categories : (item?.category ? [item.category] : []))
          : field.name === 'poster'
            ? (item?.poster || item?.mobilePoster || '')
            : (resourceKey === 'users' && field.name === 'status' && item?.hardwareBanActive)
              ? 'hardware_banned'
              : item?.[field.name] ?? '';
  if (field.type === 'volume-list') {
    const rows = (item?.variants || []).map((variant, index) => adminVolumeRow(variant, index)).join('');
    return `<section class="admin-volume-editor" data-volume-editor>
      <header><div><b>${field.label}</b><small>برای هر حجم، قیمت و موجودی همان حجم را وارد کنید.</small></div><button class="btn secondary" type="button" data-volume-add>افزودن حجم</button></header>
      <div class="admin-volume-list" data-volume-list>${rows}</div>
      <p class="admin-volume-empty" data-volume-empty ${rows ? 'hidden' : ''}>هنوز حجمی اضافه نشده است.</p>
    </section>`;
  }
  if (field.type === 'box-list') {
    const rows = (Array.isArray(item?.boxes) ? item.boxes : []).map((box, index) => adminBoxRow(box, index)).join('');
    return `<section class="admin-volume-editor admin-box-editor" data-box-editor>
      <header>
        <div><b>${field.label}</b><small>در صورت افزودن باکس، خریدار در مرحله «انتخاب باکس» تسویه‌حساب یکی را انتخاب می‌کند.</small></div>
        <button class="btn secondary" type="button" data-box-add>+ افزودن باکس جدید</button>
      </header>
      <div class="admin-box-list" data-box-list>${rows}</div>
      <p class="admin-volume-empty" data-box-empty ${rows ? 'hidden' : ''}>باکسی ثبت نشده است (بسته‌بندی استاندارد چویل).</p>
    </section>`;
  }
  if (field.type === 'category-branch-editor') {
    const categories = adminData('categories');
    const children = item ? categories.filter((row) => String(row.parentId || row.parent?._id || row.parent || '') === String(item._id)) : [];
    return `<section class="admin-category-branch-editor" data-category-branch-editor>
      <header><div><b>${field.label}</b><small>هر زیرمجموعه می‌تواند زیرمجموعه‌های بعدی خودش را داشته باشد.</small></div><button class="btn secondary" type="button" data-category-add-root>افزودن</button></header>
      <div class="admin-category-branch-list" data-category-branch-list>${children.map((child) => categoryBranchMarkup(child, categories, 0)).join('')}</div>
      <p class="admin-category-branch-empty muted" data-category-branch-empty ${children.length ? 'hidden' : ''}>هنوز زیرمجموعه‌ای اضافه نشده است.</p>
    </section>`;
  }
  if (field.type === 'textarea') {
    if (field.wallet) return `<label class="admin-wallet-field"><span>${escapeHtml(field.label)}</span><textarea class="input" name="${field.name}" rows="3" maxlength="500" placeholder="${escapeHtml(field.label)}"></textarea>${field.hint ? `<small class="muted">${escapeHtml(field.hint)}</small>` : ''}</label>`;
    return `<textarea class="input" name="${field.name}" placeholder="${escapeHtml(field.label)}" ${field.required ? 'required' : ''}>${escapeHtml(value || '')}</textarea>`;
  }
  if (field.type === 'richtext') {
    return `<div class="admin-editor-field" data-rich-editor-field data-required="${field.required ? 'true' : 'false'}">
      <label>${field.label}</label>
      <div class="editor-toolbar" role="toolbar" aria-label="قالب‌بندی متن">
        <div class="editor-tool" data-editor-menu>
          <button type="button" data-editor-menu-trigger aria-expanded="false">بولد <span aria-hidden="true">⌄</span></button>
          <div class="editor-popover editor-weight-options" data-editor-popover>
            <button type="button" data-editor-format="weight" data-editor-class="rt-weight-700" aria-pressed="false"><b class="editor-option-check" aria-hidden="true">✓</b><span class="rt-weight-700">نیمه‌بولد</span><small>۷۰۰</small></button>
            <button type="button" data-editor-format="weight" data-editor-class="rt-weight-800" aria-pressed="false"><b class="editor-option-check" aria-hidden="true">✓</b><span class="rt-weight-800">بولد</span><small>۸۰۰</small></button>
            <button type="button" data-editor-format="weight" data-editor-class="rt-weight-900" aria-pressed="false"><b class="editor-option-check" aria-hidden="true">✓</b><span class="rt-weight-900">خیلی بولد</span><small>۹۰۰</small></button>
          </div>
        </div>
        <div class="editor-tool" data-editor-menu>
          <button type="button" data-editor-menu-trigger aria-expanded="false">هایلایت <span aria-hidden="true">⌄</span></button>
          <div class="editor-popover editor-highlight-options" data-editor-popover>
            <button type="button" data-editor-format="highlight" data-editor-class="rt-highlight-yellow" aria-pressed="false"><b class="editor-option-check" aria-hidden="true">✓</b><i class="rt-highlight-yellow"></i><span>زرد</span></button>
            <button type="button" data-editor-format="highlight" data-editor-class="rt-highlight-green" aria-pressed="false"><b class="editor-option-check" aria-hidden="true">✓</b><i class="rt-highlight-green"></i><span>سبز</span></button>
            <button type="button" data-editor-format="highlight" data-editor-class="rt-highlight-rose" aria-pressed="false"><b class="editor-option-check" aria-hidden="true">✓</b><i class="rt-highlight-rose"></i><span>صورتی</span></button>
          </div>
        </div>
        <button type="button" data-editor-link aria-pressed="false">لینک</button>
      </div>
      <textarea name="${field.name}" class="rich-editor-value" hidden>${escapeHtml(value || '')}</textarea>
      <div class="rich-editor" contenteditable="true" role="textbox" aria-multiline="true" data-placeholder="${escapeHtml(field.label)}" data-rich-editor></div>
      <small class="muted">متن را انتخاب کنید و قالب دلخواه را بزنید؛ نتیجه همین‌جا مثل صفحه محصول دیده می‌شود.</small>
    </div>`;
  }
  if (field.type === 'upload') {
    const safeValue = escapeHtml(value || '');
    return `<div class="admin-upload-field admin-upload-field-fancy" data-upload-field="${field.name}">
      <input type="hidden" name="${field.name}" value="${safeValue}">
      <label class="admin-file-picker">
        <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" data-upload-target="${field.name}" aria-label="${escapeHtml(field.label)}">
        <span class="file-icon" aria-hidden="true">تصویر</span>
        <b>${value ? 'تغییر تصویر' : 'انتخاب تصویر'}</b>
        <small data-upload-status="${field.name}">${value ? 'تصویر فعلی؛ برای تغییر، فایل جدید انتخاب کنید' : 'JPG، PNG، WebP یا GIF تا سقف مجاز فروشگاه'}</small>
      </label>
      ${field.hint ? `<small class="admin-field-hint">${escapeHtml(field.hint)}</small>` : ''}
      <div class="admin-upload-preview" data-upload-preview-wrap="${field.name}" ${value ? '' : 'hidden'}>
        <img src="${safeValue || '/img-placeholder.svg'}" alt="پیش‌نمایش ${escapeHtml(field.label)}" data-upload-preview="${field.name}" data-image-fallback="/img-placeholder.svg">
        <a class="upload-preview-link" href="${safeValue || '#'}" data-upload-preview-link="${field.name}" target="_blank" rel="noopener">نمایش اندازه اصلی</a>
      </div>
    </div>`;
  }
  if (field.type === 'dynamic-select' || field.type === 'category-tree-picker') {
    const selectedValues = (Array.isArray(value) ? value : [value]).filter(Boolean).map((entry) => String(typeof entry === 'object' ? entry?._id : entry));
    return `<div class="admin-check-picker ${field.type === 'category-tree-picker' ? 'admin-category-tree-picker' : ''}" data-dynamic-source="${field.source}" data-dynamic-name="${field.name}" data-dynamic-layout="${field.type}" data-selected="${selectedValues.join(',')}"><b>${field.label}</b><p class="muted">در حال بارگذاری دسته‌بندی‌ها...</p></div>`;
  }
  if (field.type === 'select') {
    const isAdminUserStatus = resourceKey === 'users'
      && field.name === 'status'
      && item
      && (item.role === 'admin' || String(item._id) === String(currentAuth.user?._id || ''));
    const selectOptions = isAdminUserStatus
      ? field.options.filter(([optionValue]) => !['hardware_banned', 'blocked', 'inactive'].includes(optionValue))
      : field.options;
    if (field.utm || field.experiment) return `<label class="${field.utm ? 'admin-utm-field' : 'admin-experiment-field'}"><span>${escapeHtml(field.label)}</span><select class="input" name="${field.name}">${selectOptions.map(([optionValue, label]) => `<option value="${optionValue}" ${value === optionValue ? 'selected' : ''}>${label}</option>`).join('')}</select></label>`;
    const options = selectOptions.map(([optionValue, label]) => `<option value="${optionValue}" ${value === optionValue ? 'selected' : ''}>${label}</option>`).join('');
    // A bare select shows its current value and nothing else, so «مشتری» sat on
    // the user form with no way to tell it was the role. Opt-in, because every
    // other resource's selects are laid out around not having a caption.
    if (field.captioned) return `<label class="admin-plain-field"><span>${escapeHtml(field.label)}</span><select class="input" name="${field.name}">${options}</select>${field.hint ? `<small class="muted">${escapeHtml(field.hint)}</small>` : ''}</label>`;
    return `<select class="input" name="${field.name}">${options}</select>`;
  }
  if (field.type === 'checkbox') {
    if (field.utm || field.experiment) return `<label class="${field.utm ? 'admin-utm-field' : 'admin-experiment-field'}"><input type="checkbox" name="${field.name}" value="true" ${value === true || value === 'true' ? 'checked' : ''}> <span>${escapeHtml(field.label)}</span></label>`;
    return `<label><input type="checkbox" name="${field.name}" value="true" ${value === true || value === 'true' ? 'checked' : ''}> ${field.label}</label>`;
  }
  if (field.type === 'datetime-local' || field.type === 'date') {
    return `<input class="input" name="${field.name}" type="text" dir="ltr" inputmode="numeric" placeholder="${field.label}؛ مثال ۱۴۰۵/۰۴/۰۸ ۰۰:۰۰" value="${gregorianToJalaliInput(value)}" data-jalali-date>`;
  }
  if (field.utm || field.experiment) return `<label class="${field.utm ? 'admin-utm-field' : 'admin-experiment-field'}"><span>${escapeHtml(field.label)}</span><input class="input ${field.utm ? 'utm-input' : ''}" name="${field.name}" type="${field.type || 'text'}" placeholder="${escapeHtml(field.label)}" value="${escapeHtml(value || '')}" ${field.utm ? 'dir="ltr" data-utm-field="true"' : ''} ${field.required ? 'required' : ''}></label>`;
  // The credit amount is an instruction, not a stored value: it is never
  // pre-filled from the record, so re-saving the form cannot silently apply the
  // same adjustment twice. It carries a hint, so it has to be matched before
  // the plain-text branch below would claim it.
  if (field.wallet) return `<label class="admin-wallet-field"><span>${escapeHtml(field.label)}</span><input class="input" name="${field.name}" type="${field.type || 'text'}" inputmode="numeric" placeholder="${escapeHtml(field.label)}" value="">${field.hint ? `<small class="muted">${escapeHtml(field.hint)}</small>` : ''}</label>`;
  // A plain text field. `label`/`hint`/`dir` wrap it so a field like the
  // username -- which needs its own caption and a left-to-right box -- reads
  // clearly instead of being an unlabelled input with only a placeholder.
  if (field.type === 'password-optional') {
    if (currentAuth.user?.role !== 'admin') return '';
    return `<label class="admin-plain-field admin-password-field">
      <span>${escapeHtml(field.label)}</span>
      <div class="admin-password-input-wrap">
        <input class="input" name="${field.name}" type="password" autocomplete="new-password" placeholder="${escapeHtml(field.placeholder || field.label)}" value=""${field.dir ? ` dir="${field.dir}"` : ''}${field.maxLength ? ` maxlength="${field.maxLength}"` : ''}>
        <button class="admin-password-toggle" type="button" data-toggle-password aria-label="نمایش یا مخفی کردن رمز عبور" aria-pressed="false">نمایش</button>
      </div>
      ${field.hint ? `<small class="muted">${escapeHtml(field.hint)}</small>` : ''}
    </label>`;
  }
  if (field.hint || field.dir) {
    return `<label class="admin-plain-field"><span>${escapeHtml(field.label)}</span>
      <input class="input" name="${field.name}" type="${field.type || 'text'}" placeholder="${escapeHtml(field.label)}" value="${escapeHtml(value || '')}"${field.dir ? ` dir="${field.dir}"` : ''}${field.maxLength ? ` maxlength="${field.maxLength}"` : ''} ${field.required ? 'required' : ''}>
      ${field.hint ? `<small class="muted">${escapeHtml(field.hint)}</small>` : ''}
    </label>`;
  }
  return `<input class="input" name="${field.name}" type="${field.type || 'text'}" placeholder="${field.label}" value="${value || ''}" ${field.required ? 'required' : ''}>`;
}

function bindAdminPasswordToggles(scope) {
  scope.querySelectorAll('[data-toggle-password]').forEach((button) => {
    if (button.dataset.bound === 'true') return;
    button.dataset.bound = 'true';
    button.addEventListener('click', () => {
      const input = button.closest('.admin-password-input-wrap')?.querySelector('input');
      if (!input) return;
      const reveal = input.type === 'password';
      input.type = reveal ? 'text' : 'password';
      button.textContent = reveal ? 'مخفی' : 'نمایش';
      button.setAttribute('aria-pressed', String(reveal));
    });
  });
}

function openUserNotification(userId, userName) {
  const modal = adminPopup(`<span class="panel-eyebrow">اعلان اختصاصی</span><h3>ارسال برای ${escapeHtml(userName || 'کاربر')}</h3>
    <form class="list" data-user-notification-form>
      <label>عنوان<input class="input" name="title" maxlength="120" required placeholder="عنوان کوتاه اعلان"></label>
      <label>متن اعلان<textarea class="input" name="message" rows="5" maxlength="1000" required placeholder="پیامی که کاربر می‌بیند"></textarea></label>
      <label>لینک پس از کلیک <small class="muted">اختیاری</small><input class="input" name="actionUrl" maxlength="500" dir="ltr" placeholder="/user-panel#orders"></label>
      <div class="row"><button class="btn" type="submit">ارسال اعلان</button><button class="btn ghost" type="button" data-admin-popup-close>انصراف</button></div>
    </form>`, 'user-notification-backdrop');
  modal.querySelectorAll('[data-admin-popup-close]').forEach((button) => button.addEventListener('click', modal.closePopup));
  const form = modal.querySelector('[data-user-notification-form]');
  form?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = form.querySelector('button[type="submit"]');
    setButtonBusy(submit, true, 'در حال ارسال…');
    try {
      const result = await api(`/admin/users/${encodeURIComponent(userId)}/notification`, {
        method: 'POST',
        body: Object.fromEntries(new FormData(form))
      });
      modal.closePopup();
      toast(result.message);
    } catch (error) {
      setButtonBusy(submit, false);
      toast(error.message);
    }
  });
  form?.elements.title?.focus();
}

function adminVolumeRow(variant = {}, index = 0) {
  const volume = String(variant.capacity || variant.title || '').replace(/\s*(?:ml|میلی[‌\s-]*لیتر)\s*$/i, '').trim();
  const price = variant.price ?? '';
  const stock = variant.stock ?? '';
  return `<article class="admin-volume-row" data-volume-row>
    <span class="admin-volume-number" data-volume-number>${(index + 1).toLocaleString('fa-IR')}</span>
    <label><span>حجم (میلی‌لیتر)</span><input class="input" type="text" inputmode="decimal" data-volume-value value="${escapeHtml(volume)}" placeholder="مثلاً ۱۰۰" required></label>
    <label><span>قیمت (تومان)</span><input class="input" type="text" inputmode="numeric" data-volume-price value="${escapeHtml(price)}" placeholder="مثلاً ۱۵۰۰۰۰۰" required></label>
    <label><span>موجودی</span><input class="input" type="text" inputmode="numeric" data-volume-stock value="${escapeHtml(stock)}" placeholder="مثلاً ۱۰" required></label>
    <button class="admin-volume-remove" type="button" data-volume-remove aria-label="حذف این حجم">حذف</button>
  </article>`;
}

function bindAdminVolumeEditors(scope) {
  scope.querySelectorAll('[data-volume-editor]').forEach((editor) => {
    const list = editor.querySelector('[data-volume-list]');
    const empty = editor.querySelector('[data-volume-empty]');
    const refresh = () => {
      const rows = [...list.querySelectorAll('[data-volume-row]')];
      rows.forEach((row, index) => {
        const number = row.querySelector('[data-volume-number]');
        if (number) number.textContent = (index + 1).toLocaleString('fa-IR');
      });
      empty?.toggleAttribute('hidden', rows.length > 0);
    };
    editor.querySelector('[data-volume-add]')?.addEventListener('click', () => {
      const count = list.querySelectorAll('[data-volume-row]').length;
      if (count >= 20) {
        toast('حداکثر ۲۰ حجم برای هر محصول قابل ثبت است');
        return;
      }
      list.insertAdjacentHTML('beforeend', adminVolumeRow({}, count));
      refresh();
      list.querySelector('[data-volume-row]:last-child [data-volume-value]')?.focus();
    });
    list.addEventListener('click', (event) => {
      const remove = event.target.closest('[data-volume-remove]');
      if (!remove) return;
      remove.closest('[data-volume-row]')?.remove();
      refresh();
    });
    refresh();
  });
}

function adminBoxRow(box = {}, index = 0) {
  const id = String(box.id || `box-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`);
  const name = String(box.name || '');
  const imageUrl = String(box.imageUrl || '');
  const price = Number(box.price || 0);
  const chargePrice = Boolean(box.chargePrice);
  const isDefault = Boolean(box.isDefault);
  return `<article class="admin-box-row" data-box-row data-box-id="${escapeHtml(id)}">
    <div class="admin-box-row-head">
      <span class="admin-volume-number" data-box-number>${(index + 1).toLocaleString('fa-IR')}</span>
      <label class="admin-box-default"><input type="radio" name="__productDefaultBox" data-box-default value="${escapeHtml(id)}" ${isDefault ? 'checked' : ''}><span>باکس پیش‌فرض</span></label>
      <button class="admin-volume-remove" type="button" data-box-remove aria-label="حذف باکس">حذف</button>
    </div>
    <div class="admin-box-row-body">
      <div class="admin-box-image-picker">
        <input type="hidden" data-box-image-url value="${escapeHtml(imageUrl)}">
        <label class="admin-box-thumb-drop">
          <img src="${escapeHtml(imageUrl || '/img-placeholder.svg')}" alt="پیش‌نمایش باکس" data-box-preview data-image-fallback="/img-placeholder.svg">
          <span>${imageUrl ? 'تغییر تصویر' : 'آپلود تصویر باکس'}</span>
          <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" data-box-file hidden>
        </label>
        <small class="admin-box-upload-status" data-box-upload-status></small>
      </div>
      <div class="admin-box-fields">
        <label><span>عنوان باکس</span><input class="input" type="text" maxlength="120" data-box-name value="${escapeHtml(name)}" placeholder="مثلاً باکس مخملی سبز زمردی"></label>
        <label><span>قیمت باکس (تومان)</span><input class="input" type="text" inputmode="numeric" data-box-price value="${price > 0 ? escapeHtml(String(price)) : '0'}" placeholder="۰"></label>
        <label class="check-row admin-box-charge"><input type="checkbox" data-box-charge ${chargePrice ? 'checked' : ''}><span>محاسبه قیمت باکس در مبلغ خرید</span></label>
      </div>
    </div>
  </article>`;
}

function bindAdminBoxEditors(scope) {
  scope.querySelectorAll('[data-box-editor]').forEach((editor) => {
    const list = editor.querySelector('[data-box-list]');
    const empty = editor.querySelector('[data-box-empty]');
    const refresh = () => {
      const rows = [...list.querySelectorAll('[data-box-row]')];
      rows.forEach((row, index) => {
        const number = row.querySelector('[data-box-number]');
        if (number) number.textContent = (index + 1).toLocaleString('fa-IR');
      });
      if (rows.length && !rows.some((row) => row.querySelector('[data-box-default]')?.checked)) {
        const firstRadio = rows[0].querySelector('[data-box-default]');
        if (firstRadio) firstRadio.checked = true;
      }
      empty?.toggleAttribute('hidden', rows.length > 0);
    };
    editor.querySelector('[data-box-add]')?.addEventListener('click', () => {
      const count = list.querySelectorAll('[data-box-row]').length;
      if (count >= 12) {
        toast('حداکثر ۱۲ باکس برای هر محصول قابل ثبت است');
        return;
      }
      list.insertAdjacentHTML('beforeend', adminBoxRow({ isDefault: count === 0 }, count));
      refresh();
      list.querySelector('[data-box-row]:last-child [data-box-name]')?.focus();
    });
    list.addEventListener('click', (event) => {
      const remove = event.target.closest('[data-box-remove]');
      if (!remove) return;
      remove.closest('[data-box-row]')?.remove();
      refresh();
    });
    list.addEventListener('change', async (event) => {
      const fileInput = event.target.closest('[data-box-file]');
      if (!fileInput || !fileInput.files?.length) return;
      const row = fileInput.closest('[data-box-row]');
      const file = fileInput.files[0];
      const status = row?.querySelector('[data-box-upload-status]');
      const preview = row?.querySelector('[data-box-preview]');
      const hidden = row?.querySelector('[data-box-image-url]');
      if (!/^image\/(?:jpeg|png|webp|gif)$/i.test(file.type || '')) {
        fileInput.value = '';
        toast('فرمت تصویر باید JPG، PNG، WebP یا GIF باشد');
        return;
      }
      if (file.size > 6 * 1024 * 1024) {
        fileInput.value = '';
        toast('حجم تصویر بیشتر از ۶ مگابایت است');
        return;
      }
      const fd = new FormData();
      fd.append('images', file);
      try {
        fileInput.disabled = true;
        if (status) status.textContent = 'در حال آپلود…';
        const result = await apiForm('/admin/upload', fd);
        const url = result.files?.[0];
        if (!url) throw new Error('نشانی تصویر دریافت نشد');
        if (hidden) hidden.value = url;
        if (preview) preview.src = url;
        const dropLabel = row?.querySelector('.admin-box-thumb-drop span');
        if (dropLabel) dropLabel.textContent = 'تغییر تصویر';
        if (status) status.textContent = 'تصویر آپلود شد';
        fileInput.dataset.uploaded = 'true';
        fileInput.value = '';
        toast('تصویر باکس آپلود شد');
      } catch (error) {
        delete fileInput.dataset.uploaded;
        if (status) status.textContent = 'آپلود ناموفق بود';
        toast(error.message || 'آپلود ناموفق بود');
      } finally {
        fileInput.disabled = false;
      }
    });
    refresh();
  });
}

async function hydrateDynamicSelects(scope) {
  for (const picker of scope.querySelectorAll('.admin-check-picker[data-dynamic-source]')) {
    const current = new Set(String(picker.dataset.selected || '').split(',').filter(Boolean));
    const result = await api('/admin/' + picker.dataset.dynamicSource, {
      cacheTtl: 30_000,
      cacheTags: ['admin', picker.dataset.dynamicSource]
    }).catch(() => []);
    const label = escapeHtml(picker.querySelector('b')?.textContent || 'دسته‌بندی‌ها');
    const options = picker.dataset.dynamicLayout === 'category-tree-picker'
      ? categoryTreePickerMarkup(result, current, picker.dataset.dynamicName)
      : result.map((item) => `<label class="check-row"><input type="checkbox" name="${picker.dataset.dynamicName}" value="${item._id}" ${current.has(String(item._id)) ? 'checked' : ''}> ${escapeHtml(item.title)}</label>`).join('');
    picker.innerHTML = `<b>${label}</b><div class="admin-check-list ${picker.dataset.dynamicLayout === 'category-tree-picker' ? 'admin-category-tree' : ''}">${options || '<p class="muted">دسته‌بندی فعالی وجود ندارد</p>'}</div>`;
  }
}

async function saveAdminItem(key, resource, item, form) {
  const submit = form.querySelector('button[type="submit"]');
  const missingRichText = [...form.querySelectorAll('[data-rich-editor-field][data-required="true"]')]
    .find((field) => !String(field.querySelector('[data-rich-editor]')?.textContent || '').trim());
  if (missingRichText) {
    toast('توضیحات کامل محصول را وارد کنید');
    missingRichText.querySelector('[data-rich-editor]')?.focus();
    return;
  }
  const formData = new FormData(form);
  const pendingUpload = [...form.querySelectorAll('[data-upload-target]')].find((input) => input.files?.length && !input.dataset.uploaded);
  if (pendingUpload) { toast('فایل فقط انتخاب شده؛ لطفاً ابتدا آن را آپلود کنید.'); return; }
  const payload = Object.fromEntries(formData);
  const categoryBranchEditor = form.querySelector('[data-category-branch-editor]');
  if (categoryBranchEditor) {
    const branches = serializeCategoryBranchList(categoryBranchEditor.querySelector(':scope > [data-category-branch-list]'));
    const invalid = branches.some(function hasEmpty(branch) { return !branch.title || branch.children.some(hasEmpty); });
    if (invalid) {
      toast('عنوان همه زیرمجموعه‌ها را وارد کنید');
      categoryBranchEditor.querySelector('[data-category-title]:invalid, [data-category-title][value=""]')?.focus();
      return;
    }
    payload.children = branches;
  }
  const volumeEditor = form.querySelector('[data-volume-editor]');
  if (volumeEditor) {
    const rows = [...volumeEditor.querySelectorAll('[data-volume-row]')];
    if (!rows.length) {
      toast('حداقل یک حجم برای محصول اضافه کنید');
      volumeEditor.querySelector('[data-volume-add]')?.focus();
      return;
    }
    payload.volumeOptions = rows.map((row) => {
      const volume = row.querySelector('[data-volume-value]')?.value.trim() || '';
      const price = row.querySelector('[data-volume-price]')?.value.trim() || '';
      const stock = row.querySelector('[data-volume-stock]')?.value.trim() || '';
      return `${volume}|${price}|${stock}`;
    }).join('\n');
  }
  const boxEditor = form.querySelector('[data-box-editor]');
  if (boxEditor) {
    const boxRows = [...boxEditor.querySelectorAll('[data-box-row]')];
    const boxes = [];
    for (let i = 0; i < boxRows.length; i += 1) {
      const row = boxRows[i];
      const imageUrl = row.querySelector('[data-box-image-url]')?.value.trim() || '';
      if (!imageUrl) {
        toast(`لطفاً تصویر باکس شماره ${(i + 1).toLocaleString('fa-IR')} را آپلود کنید`);
        row.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
      const rawPrice = latinDigits(row.querySelector('[data-box-price]')?.value.trim() || '0').replace(/[^\d]/g, '');
      boxes.push({
        id: row.dataset.boxId || `box-${i + 1}`,
        name: row.querySelector('[data-box-name]')?.value.trim() || '',
        imageUrl,
        price: Number(rawPrice || 0),
        chargePrice: Boolean(row.querySelector('[data-box-charge]')?.checked),
        isDefault: Boolean(row.querySelector('[data-box-default]')?.checked),
        sortOrder: i
      });
    }
    payload.boxes = boxes;
  }
  delete payload.__productDefaultBox;
  for (const select of form.querySelectorAll('select[multiple][name]')) {
    payload[select.name] = [...select.selectedOptions].map((option) => option.value).filter(Boolean);
  }
  for (const picker of form.querySelectorAll('.admin-check-picker[data-dynamic-name]')) {
    payload[picker.dataset.dynamicName] = [...picker.querySelectorAll('input[type="checkbox"]:checked')].map((input) => input.value);
  }

  for (const field of resource.fields.filter((entry) => entry.type === 'checkbox')) {
    payload[field.name] = formData.has(field.name);
  }
  for (const field of resource.fields.filter((entry) => entry.type === 'datetime-local' || entry.type === 'date')) {
    if (payload[field.name]) payload[field.name] = jalaliToGregorianIso(payload[field.name]);
  }
  if (resource.beforeSave) {
    resource.beforeSave(payload);
  }
  // Catch a username typo before the round trip so the admin's other in-progress
  // edits on the form are not thrown away by a 422. The server owns the real
  // rule and the uniqueness check; this only mirrors the shape.
  if (key === 'users' && payload.username && !/^[a-zA-Z0-9_.-]{3,60}$/.test(payload.username)) {
    toast('نام کاربری باید ۳ تا ۶۰ کاراکتر و فقط شامل حروف انگلیسی، عدد، نقطه، خط تیره یا زیرخط باشد');
    form.querySelector('[name="username"]')?.focus();
    return;
  }
  if (key === 'users' && typeof payload.password === 'string' && payload.password.length > 0) {
    if (payload.password.length < 8 || payload.password.length > 128) {
      toast('رمز عبور جدید باید بین ۸ تا ۱۲۸ کاراکتر باشد');
      form.querySelector('[name="password"]')?.focus();
      return;
    }
  }
  if (key === 'users' && item && payload.status === 'hardware_banned' && !item.hardwareBanActive) {
    const nextStrike = Math.max(1, Number(item.banCount || 0) + 1);
    const willBePermanent = nextStrike >= 4;
    const approved = await prettyConfirm(
      'اعمال بن سخت‌افزاری',
      willBePermanent
        ? `کاربر «${item.fullName || item.username || 'کاربر'}» پیش‌تر ۳ بار بن شده است؛ با ذخیره، بن سخت‌افزاری دائمی اعمال و نشست‌های فعال او لغو می‌شود. ادامه می‌دهید؟`
        : `برای کاربر «${item.fullName || item.username || 'کاربر'}» بن سخت‌افزاری ۲۴ ساعته (نوبت ${nextStrike.toLocaleString('fa-IR')} از ۳) اعمال و نشست‌های فعال او لغو شود؟`,
      willBePermanent ? 'تأیید بن سخت‌افزاری دائمی' : 'تأیید بن سخت‌افزاری'
    );
    if (!approved) return;
  }
  if (key === 'users' && item && payload.status === 'inactive' && item.status !== 'inactive') {
    const approved = await prettyConfirm(
      'حذف کامل حساب',
      `حساب «${item.fullName || item.username || 'کاربر'}» و داده‌های وابسته به آن برای همیشه حذف شود؟`,
      'حذف کامل حساب'
    );
    if (!approved) return;
  }

  // The wallet fields ride on this form but not in this request. They are
  // pulled out here and sent to /admin/wallet-adjust, the endpoint that has
  // always moved this money and that carries the Idempotency-Key, the balance
  // guard, the WalletTransaction ledger row and the wallet.adjust audit entry.
  // Merging the *form* was the point; merging the money into a generic $set
  // would have quietly created a second, unaudited way to change a balance.
  const walletAmount = String(payload.walletAdjustment ?? '').trim();
  const walletNote = String(payload.walletAdjustmentNote ?? '').trim();
  delete payload.walletAdjustment;
  delete payload.walletAdjustmentNote;
  if (key === 'users' && walletAmount) {
    if (!Number.isSafeInteger(Number(walletAmount)) || Number(walletAmount) === 0) {
      toast('مبلغ اعتبار باید یک عدد صحیح و غیرصفر باشد');
      form.querySelector('[name="walletAdjustment"]')?.focus();
      return;
    }
    if (walletNote.length < 8 || walletNote.length > 500) {
      toast('دلیل تغییر اعتبار باید بین ۸ تا ۵۰۰ کاراکتر باشد');
      form.querySelector('[name="walletAdjustmentNote"]')?.focus();
      return;
    }
  }

  try {
    if (submit) submit.disabled = true;
    const path = key === 'orders' && item ? `${resource.endpoint}/${item._id}/status` : (item ? `${resource.endpoint}/${item._id}` : resource.endpoint);
    const method = key === 'orders' && item ? 'PATCH' : (item ? 'PUT' : 'POST');
    const result = await api(path, { method, body: payload });
    // Credited after the account fields have saved, so a rejected edit -- a
    // duplicate mobile, say -- never leaves money moved against a form the
    // admin then has to correct and submit again.
    if (key === 'users' && item && walletAmount) {
      // Keyed to this user and this amount so that re-submitting after a
      // network wobble replays the same adjustment instead of stacking a
      // second one; the server recognises the key and answers idempotently.
      const storageKey = `walletAdjustmentIdempotencyKey:${item._id}:${walletAmount}`;
      const idempotencyKey = sessionStorage.getItem(storageKey) || crypto.randomUUID?.() || String(Date.now());
      sessionStorage.setItem(storageKey, idempotencyKey);
      try {
        const credited = await api('/admin/wallet-adjust', {
          method: 'POST',
          headers: { 'Idempotency-Key': idempotencyKey },
          body: { user: item._id, amount: Number(walletAmount), adminNote: walletNote }
        });
        sessionStorage.removeItem(storageKey);
        toast(credited.message);
      } catch (error) {
        if (error.status) sessionStorage.removeItem(storageKey);
        // The account fields did save; only the money did not. Say exactly
        // that, rather than letting one message stand for both.
        toast(`اطلاعات کاربر ذخیره شد، اما اعتبار ثبت نشد: ${error.message}`);
      }
    }
    toast(result.message);
    if (form.dataset.managerResource) {
      await renderManagerResource(key);
      scrollToNewContent($('#managerWorkspace'));
    } else {
      await renderAdminResource(key, resource, { forceRefresh: true });
      scrollToNewContent($('#admin'));
    }
  } catch (error) {
    toast(error.message);
    if (submit) submit.disabled = false;
  }
}


function sanitizeRichEditorMarkup(value = '') {
  const template = document.createElement('template');
  const input = String(value || '');
  template.innerHTML = /<\/?[a-z][\s\S]*>/i.test(input) ? input : escapeHtml(input).replace(/\r?\n/g, '<br>');
  const allowedTags = new Set(['P', 'DIV', 'BR', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'STRONG', 'B', 'SPAN', 'MARK', 'A']);
  const allowedClasses = new Set(['rt-weight-700', 'rt-weight-800', 'rt-weight-900', 'rt-highlight-yellow', 'rt-highlight-green', 'rt-highlight-rose']);
  [...template.content.querySelectorAll('*')].forEach((element) => {
    if (!allowedTags.has(element.tagName)) {
      element.replaceWith(...element.childNodes);
      return;
    }
    const originalClasses = [...element.classList];
    const originalHref = element.getAttribute('href');
    [...element.attributes].forEach((attribute) => element.removeAttribute(attribute.name));
    const classes = originalClasses.filter((entry) => allowedClasses.has(entry));
    if (classes.length) element.className = classes.join(' ');
    if (element.tagName === 'A') {
      const href = String(originalHref || '').trim();
      if ((href.startsWith('/') && !href.startsWith('//')) || /^https:\/\//i.test(href)) {
        element.href = href;
        element.target = '_blank';
        element.rel = 'noopener noreferrer';
      } else {
        element.replaceWith(...element.childNodes);
      }
    }
  });
  return template.innerHTML;
}

function bindRichTextToolbar(scope) {
  scope.querySelectorAll('[data-rich-editor-field]').forEach((field) => {
    const editor = field.querySelector('[data-rich-editor]');
    const valueInput = field.querySelector('.rich-editor-value');
    if (!editor || !valueInput) return;
    const formatClasses = {
      weight: ['rt-weight-700', 'rt-weight-800', 'rt-weight-900'],
      highlight: ['rt-highlight-yellow', 'rt-highlight-green', 'rt-highlight-rose']
    };
    editor.innerHTML = sanitizeRichEditorMarkup(valueInput.value);
    const syncValue = () => { valueInput.value = sanitizeRichEditorMarkup(editor.innerHTML); };
    const selectedRange = () => {
      const selection = window.getSelection();
      if (selection?.rangeCount) {
        const range = selection.getRangeAt(0);
        if (editor.contains(range.commonAncestorContainer)) return range;
      }
      return field._editorRange || null;
    };
    const elementFromNode = (node) => node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
    const activeNode = (format, range = selectedRange()) => {
      if (!range) return null;
      const selector = format === 'link' ? 'a[href]' : formatClasses[format].map((name) => `.${name}`).join(',');
      const node = elementFromNode(range.startContainer)?.closest(selector);
      return node && editor.contains(node) && node.contains(range.endContainer) ? node : null;
    };
    const selectContents = (node) => {
      if (!node) return;
      const range = document.createRange();
      range.selectNodeContents(node);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      field._editorRange = range.cloneRange();
    };
    const unwrapNode = (node) => {
      if (!node?.parentNode) return;
      const parent = node.parentNode;
      const children = [...node.childNodes];
      children.forEach((child) => parent.insertBefore(child, node));
      node.remove();
      if (!children.length) return;
      const range = document.createRange();
      range.setStartBefore(children[0]);
      range.setEndAfter(children[children.length - 1]);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      field._editorRange = range.cloneRange();
    };
    const updateToolbarState = () => {
      Object.keys(formatClasses).forEach((format) => {
        const node = activeNode(format);
        const activeClass = node ? formatClasses[format].find((name) => node.classList.contains(name)) : '';
        field.querySelectorAll(`[data-editor-format="${format}"]`).forEach((button) => {
          const isSelected = button.dataset.editorClass === activeClass;
          button.classList.toggle('is-selected', isSelected);
          button.setAttribute('aria-pressed', String(isSelected));
        });
        field.querySelector(`[data-editor-format="${format}"]`)?.closest('[data-editor-menu]')?.querySelector('[data-editor-menu-trigger]')?.classList.toggle('is-active', Boolean(activeClass));
      });
      const linkButton = field.querySelector('[data-editor-link]');
      const hasLink = Boolean(activeNode('link'));
      linkButton?.classList.toggle('is-active', hasLink);
      linkButton?.setAttribute('aria-pressed', String(hasLink));
    };
    const rememberSelection = () => {
      const selection = window.getSelection();
      if (!selection?.rangeCount) return;
      const range = selection.getRangeAt(0);
      if (editor.contains(range.commonAncestorContainer)) {
        field._editorRange = range.cloneRange();
        updateToolbarState();
      }
    };
    const restoreSelection = () => {
      if (!field._editorRange) return null;
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(field._editorRange);
      return field._editorRange;
    };
    const applyWrapper = (tag, className, attributes = {}, format = '') => {
      const range = restoreSelection();
      if (!range || range.collapsed) { toast('اول بخشی از متن را انتخاب کنید'); return; }
      const current = activeNode(format || (tag === 'a' ? 'link' : ''), range);
      if (current) {
        if (tag === 'a' || current.classList.contains(className)) {
          unwrapNode(current);
        } else {
          formatClasses[format].forEach((name) => current.classList.remove(name));
          current.classList.add(className);
          selectContents(current);
        }
        syncValue();
        updateToolbarState();
        editor.dispatchEvent(new Event('input', { bubbles: true }));
        return;
      }
      const wrapper = document.createElement(tag);
      if (className) wrapper.className = className;
      Object.entries(attributes).forEach(([name, value]) => wrapper.setAttribute(name, value));
      const contents = range.extractContents();
      if (format && formatClasses[format]) {
        contents.querySelectorAll?.(formatClasses[format].map((name) => `.${name}`).join(',')).forEach((node) => {
          formatClasses[format].forEach((name) => node.classList.remove(name));
          if (!node.className && ['SPAN', 'MARK'].includes(node.tagName)) node.replaceWith(...node.childNodes);
        });
      }
      if (tag === 'a') contents.querySelectorAll?.('a').forEach((node) => node.replaceWith(...node.childNodes));
      wrapper.append(contents);
      range.insertNode(wrapper);
      const selection = window.getSelection();
      selection.removeAllRanges();
      const nextRange = document.createRange();
      nextRange.selectNodeContents(wrapper);
      selection.addRange(nextRange);
      field._editorRange = nextRange.cloneRange();
      syncValue();
      updateToolbarState();
      editor.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const closeMenus = () => field.querySelectorAll('[data-editor-menu].is-open').forEach((menu) => {
      menu.classList.remove('is-open');
      menu.querySelector('[data-editor-menu-trigger]')?.setAttribute('aria-expanded', 'false');
    });
    editor.addEventListener('input', () => { syncValue(); updateToolbarState(); });
    ['mouseup', 'keyup', 'focus'].forEach((eventName) => editor.addEventListener(eventName, rememberSelection));
    field.querySelectorAll('[data-editor-menu-trigger]').forEach((trigger) => {
      trigger.addEventListener('pointerdown', (event) => { rememberSelection(); event.preventDefault(); });
      trigger.addEventListener('click', () => {
        const menu = trigger.closest('[data-editor-menu]');
        const opening = !menu.classList.contains('is-open');
        closeMenus();
        if (!opening) return;
        menu.classList.add('is-open');
        trigger.setAttribute('aria-expanded', 'true');
        const popover = menu.querySelector('[data-editor-popover]');
        popover.classList.toggle('is-above', popover.getBoundingClientRect().bottom > window.innerHeight - 12 && trigger.getBoundingClientRect().top > popover.offsetHeight + 20);
      });
    });
    field.querySelectorAll('[data-editor-format]').forEach((button) => {
      button.addEventListener('pointerdown', (event) => event.preventDefault());
      button.addEventListener('click', () => {
        applyWrapper(button.dataset.editorFormat === 'highlight' ? 'mark' : 'span', button.dataset.editorClass, {}, button.dataset.editorFormat);
        closeMenus();
      });
    });
    field.querySelector('[data-editor-link]')?.addEventListener('pointerdown', (event) => { rememberSelection(); event.preventDefault(); });
    field.querySelector('[data-editor-link]')?.addEventListener('click', async () => {
      if (!field._editorRange || field._editorRange.collapsed) { toast('اول متن لینک را انتخاب کنید'); return; }
      if (activeNode('link', field._editorRange)) {
        applyWrapper('a', '', {}, 'link');
        return;
      }
      const url = await prettyPrompt('افزودن لینک', 'آدرس کامل HTTPS یا مسیر داخلی را وارد کنید', 'https://');
      if (!url) return;
      if (!/^(https:\/\/|\/[^/])/i.test(url.trim())) { toast('آدرس لینک معتبر نیست'); return; }
      applyWrapper('a', '', { href: url.trim(), target: '_blank', rel: 'noopener noreferrer' }, 'link');
    });
    updateToolbarState();
  });
  if (!document.documentElement.dataset.richEditorMenusBound) {
    document.documentElement.dataset.richEditorMenusBound = 'true';
    document.addEventListener('pointerdown', (event) => {
      if (event.target.closest('[data-editor-menu]')) return;
      document.querySelectorAll('[data-editor-menu].is-open').forEach((menu) => {
        menu.classList.remove('is-open');
        menu.querySelector('[data-editor-menu-trigger]')?.setAttribute('aria-expanded', 'false');
      });
    });
  }
}

function bindAdminUploads(scope) {
  scope.querySelectorAll('[data-upload-target]').forEach((fileInput) => {
    if (fileInput.dataset.uploadBound) return;
    fileInput.dataset.uploadBound = 'true';
    fileInput.addEventListener('change', async () => {
      const fieldName = fileInput.dataset.uploadTarget;
      const targetInput = scope.querySelector(`[name="${fieldName}"]`);
      const status = scope.querySelector(`[data-upload-status="${fieldName}"]`);
      const preview = scope.querySelector(`[data-upload-preview="${fieldName}"]`);
      const previewWrap = scope.querySelector(`[data-upload-preview-wrap="${fieldName}"]`);
      const previewLink = scope.querySelector(`[data-upload-preview-link="${fieldName}"]`);
      if (!fileInput.files?.length) return;
      const file = fileInput.files[0];
      if (!/^image\/(?:jpeg|png|webp|gif)$/i.test(file.type || '')) {
        fileInput.value = '';
        toast('فرمت تصویر باید JPG، PNG، WebP یا GIF باشد');
        return;
      }
      if (file.size > 6 * 1024 * 1024) {
        fileInput.value = '';
        toast('حجم تصویر بیشتر از ۶ مگابایت است');
        return;
      }
      const formData = new FormData();
      formData.append('images', file);
      try {
        fileInput.disabled = true;
        if (status) status.textContent = `در حال آپلود تصویر ${file.name}...`;
        const result = await apiForm('/admin/upload', formData);
        const uploadedUrl = result.files?.[0];
        if (!uploadedUrl) throw new Error('نشانی تصویر از سرور دریافت نشد');
        targetInput.value = uploadedUrl;
        targetInput.dispatchEvent(new Event('input', { bubbles: true }));
        fileInput.dataset.uploaded = 'true';
        if (preview) preview.src = uploadedUrl;
        if (previewLink) previewLink.href = uploadedUrl;
        if (previewWrap) previewWrap.hidden = false;
        if (status) status.textContent = 'تصویر آماده است؛ برای ثبت نهایی، فرم را ذخیره کنید';
        toast(result.message);
      } catch (error) {
        delete fileInput.dataset.uploaded;
        if (status) status.textContent = 'آپلود ناموفق بود؛ دوباره انتخاب کنید';
        toast(error.message);
      } finally {
        fileInput.disabled = false;
      }
    });
  });
}
// The standalone renderWalletAdjustment() form lived here. Crediting a wallet
// is now a section of the user edit form (see bindWalletCreditSection), so
// there is one place an admin edits an account rather than two.
function dateDigits(value = '') {
  return String(value).replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit))).replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)));
}

function currentJalaliDate() {
  const parts = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(new Date());
  const map = Object.fromEntries(parts.map((part) => [part.type, dateDigits(part.value)]));
  return { year: Number(map.year), month: Number(map.month), day: Number(map.day) };
}

function jalaliMonthDays(year, month) {
  if (month <= 6) return 31;
  if (month <= 11) return 30;
  const start = jalaliToGregorian(year, 1, 1);
  const next = jalaliToGregorian(year + 1, 1, 1);
  const days = Math.round((Date.UTC(next.gy, next.gm - 1, next.gd) - Date.UTC(start.gy, start.gm - 1, start.gd)) / 86400000);
  return days === 366 ? 30 : 29;
}

function bindJalaliDatePickers(scope) {
  scope.querySelectorAll('[data-jalali-date]').forEach((input) => {
    if (input.dataset.calendarBound) return;
    input.dataset.calendarBound = 'true';
    const wrapper = document.createElement('div');
    wrapper.className = 'jalali-picker-field';
    input.parentNode.insertBefore(wrapper, input);
    wrapper.appendChild(input);
    wrapper.insertAdjacentHTML('beforeend', '<button class="jalali-picker-button" type="button" aria-label="انتخاب تاریخ از تقویم">انتخاب تاریخ</button>');
    const trigger = wrapper.querySelector('.jalali-picker-button');
    trigger.setAttribute('aria-haspopup', 'dialog');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.addEventListener('click', () => openJalaliCalendar(input, trigger));
  });
}

/**
 * Place a popup against its trigger.
 *
 * Prefers below, flips above when the space below cannot hold it and the space
 * above can, then clamps horizontally so it never leaves the viewport. RTL is
 * handled by aligning the popup's right edge to the trigger's right edge, which
 * is the reading-order-natural side; the clamp then pulls it back if that would
 * run off screen.
 */
function positionPopup(popup, trigger, gap = 7) {
  const anchor = trigger.getBoundingClientRect();
  const popupRect = popup.getBoundingClientRect();
  const viewportWidth = document.documentElement.clientWidth;
  const viewportHeight = document.documentElement.clientHeight;
  const margin = 8;

  const roomBelow = viewportHeight - anchor.bottom - gap;
  const roomAbove = anchor.top - gap;
  const flip = roomBelow < popupRect.height && roomAbove > roomBelow;
  const top = flip
    ? Math.max(margin, anchor.top - gap - popupRect.height)
    : Math.min(anchor.bottom + gap, viewportHeight - popupRect.height - margin);

  // Horizontal placement, in order of preference:
  //   1. right edges aligned - the reading-order-natural side in RTL
  //   2. left edges aligned  - when the trigger sits near the left edge, (1)
  //                            would push the popup off screen entirely
  //   3. clamped into view   - neither fits, so keep it visible
  const alignRight = anchor.right - popupRect.width;
  const alignLeft = anchor.left;
  let left;
  if (alignRight >= margin && alignRight + popupRect.width <= viewportWidth - margin) {
    left = alignRight;
  } else if (alignLeft >= margin && alignLeft + popupRect.width <= viewportWidth - margin) {
    left = alignLeft;
  } else {
    left = Math.max(margin, Math.min(alignRight, viewportWidth - popupRect.width - margin));
  }

  popup.style.top = `${Math.max(margin, top)}px`;
  popup.style.left = `${left}px`;
  popup.dataset.placement = flip ? 'above' : 'below';
}

function closeJalaliCalendars() {
  document.querySelectorAll('.jalali-calendar-pop').forEach((entry) => entry.dispose?.() ?? entry.remove());
}

function openJalaliCalendar(input, trigger) {
  closeJalaliCalendars();
  const parsed = dateDigits(input.value).match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})(?:\s+(\d{1,2}):(\d{1,2}))?/);
  const today = currentJalaliDate();
  let viewYear = parsed ? Number(parsed[1]) : today.year;
  let viewMonth = parsed ? Number(parsed[2]) : today.month;
  const selectedDay = parsed ? Number(parsed[3]) : today.day;
  let selectedTime = parsed ? `${String(parsed[4] || 0).padStart(2, '0')}:${String(parsed[5] || 0).padStart(2, '0')}` : '00:00';
  const monthNames = ['فروردین','اردیبهشت','خرداد','تیر','مرداد','شهریور','مهر','آبان','آذر','دی','بهمن','اسفند'];

  const calendar = document.createElement('div');
  calendar.className = 'jalali-calendar-pop';
  calendar.setAttribute('role', 'dialog');
  calendar.setAttribute('aria-label', 'انتخاب تاریخ');
  // On <body>, not inside the field: an ancestor with overflow:auto was
  // clipping it against the edge of the admin card.
  document.body.appendChild(calendar);
  trigger?.setAttribute('aria-expanded', 'true');

  const reposition = () => positionPopup(calendar, trigger);
  const onScroll = () => reposition();
  const onResize = () => reposition();
  const onPointerDown = (event) => {
    if (calendar.contains(event.target) || trigger?.contains(event.target)) return;
    close();
  };
  const onKeydown = (event) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      close({ restoreFocus: true });
    }
  };

  function close({ restoreFocus = false } = {}) {
    // Capture-phase scroll listening catches scrolling in any ancestor, not
    // just the window, so the popup tracks its trigger inside the admin card.
    window.removeEventListener('scroll', onScroll, true);
    window.removeEventListener('resize', onResize);
    document.removeEventListener('pointerdown', onPointerDown, true);
    document.removeEventListener('keydown', onKeydown, true);
    trigger?.setAttribute('aria-expanded', 'false');
    calendar.remove();
    if (restoreFocus) trigger?.focus();
  }
  calendar.dispose = close;

  const render = () => {
    const first = jalaliToGregorian(viewYear, viewMonth, 1);
    const offset = (new Date(Date.UTC(first.gy, first.gm - 1, first.gd)).getUTCDay() + 1) % 7;
    const cells = Array.from({ length: offset }, () => '<i></i>');
    for (let day = 1; day <= jalaliMonthDays(viewYear, viewMonth); day += 1) {
      const active = parsed && viewYear === Number(parsed[1]) && viewMonth === Number(parsed[2]) && day === selectedDay;
      const isToday = viewYear === today.year && viewMonth === today.month && day === today.day;
      cells.push(`<button type="button" data-jalali-day="${day}" class="${active ? 'is-selected' : ''} ${isToday ? 'is-today' : ''}">${day.toLocaleString('fa-IR')}</button>`);
    }
    calendar.innerHTML = `<header><button type="button" data-jalali-next aria-label="ماه بعد">‹</button><b>${monthNames[viewMonth - 1]} ${viewYear.toLocaleString('fa-IR',{useGrouping:false})}</b><button type="button" data-jalali-prev aria-label="ماه قبل">›</button></header><div class="jalali-week"><span>ش</span><span>ی</span><span>د</span><span>س</span><span>چ</span><span>پ</span><span>ج</span></div><div class="jalali-days">${cells.join('')}</div><footer><label>ساعت <input type="time" data-jalali-time value="${selectedTime}" step="60"></label><button type="button" data-jalali-close>بستن</button></footer>`;
    calendar.querySelector('[data-jalali-prev]').addEventListener('click', () => { viewMonth -= 1; if (viewMonth < 1) { viewMonth = 12; viewYear -= 1; } render(); });
    calendar.querySelector('[data-jalali-next]').addEventListener('click', () => { viewMonth += 1; if (viewMonth > 12) { viewMonth = 1; viewYear += 1; } render(); });
    calendar.querySelector('[data-jalali-close]').addEventListener('click', () => close({ restoreFocus: true }));
    calendar.querySelector('[data-jalali-time]').addEventListener('input', (event) => { selectedTime = event.target.value || '00:00'; });
    calendar.querySelectorAll('[data-jalali-day]').forEach((button) => button.addEventListener('click', () => {
      input.value = `${viewYear}/${String(viewMonth).padStart(2, '0')}/${String(button.dataset.jalaliDay).padStart(2, '0')} ${selectedTime}`;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      close({ restoreFocus: true });
    }));
    // The month grid changes height between months, so re-place after each render.
    reposition();
  };

  render();
  window.addEventListener('scroll', onScroll, true);
  window.addEventListener('resize', onResize);
  document.addEventListener('pointerdown', onPointerDown, true);
  document.addEventListener('keydown', onKeydown, true);
}

function prettyPrompt(title, message, placeholder = '') {
  return new Promise((resolve) => {
    const modal = document.createElement('div');
    modal.className = 'cv-modal pretty-confirm-backdrop';
    modal.innerHTML = `<section class="cv-modal-panel pretty-confirm" role="dialog" aria-modal="true"><button class="cv-modal-close pretty-confirm-x" type="button" data-prompt-cancel aria-label="بستن">×</button><h3>${escapeHtml(title)}</h3><p>${escapeHtml(message)}</p><form class="list" data-prompt-form><input class="input" name="value" dir="ltr" placeholder="${escapeHtml(placeholder)}" autocomplete="off" required><div class="row"><button class="btn" type="submit">افزودن</button><button class="btn ghost" type="button" data-prompt-cancel>لغو</button></div></form></section>`;
    document.body.appendChild(modal);
    const finish = (value) => { modal.remove(); resolve(value); };
    modal.querySelector('[data-prompt-form]').addEventListener('submit', (event) => { event.preventDefault(); finish(new FormData(event.target).get('value')); });
    modal.querySelectorAll('[data-prompt-cancel]').forEach((button) => button.addEventListener('click', () => finish('')));
    modal.querySelector('[name="value"]')?.focus();
  });
}

async function openAdminOrderDetails(orderId) {
  const payload = await api(`/admin/orders/${orderId}/details`).catch((error) => ({ error: error.message }));
  if (payload.error || !payload.order) { toast(payload.error || 'سفارش پیدا نشد'); return; }
  const order = payload.order;
  const address = order.addressSnapshot || order.address || {};
  const modal = document.createElement('div');
  modal.className = 'cv-modal pretty-confirm-backdrop order-detail-backdrop';
  const itemRows = (order.items || []).map((item) => {
    const boxChip = item.boxName || item.boxImageUrl
      ? `<div class="order-item-box-chip">${item.boxImageUrl ? `<img src="${escapeHtml(item.boxImageUrl)}" alt="${escapeHtml(item.boxName || 'باکس')}" data-image-fallback="/img-placeholder.svg">` : ''}<span>باکس: <b>${escapeHtml(item.boxName || 'اختصاصی')}</b>${Number(item.boxTotalPrice) > 0 ? ` · ${fmtHtml(item.boxTotalPrice)}` : ''}</span></div>`
      : '';
    return `<tr><td><b>${escapeHtml(item.title || 'محصول')}</b>${item.variantSku ? `<small dir="ltr">${escapeHtml(item.variantSku)}</small>` : ''}${boxChip}</td><td>${escapeHtml(item.volume || (item.variantSku ? 'انتخاب‌شده' : 'استاندارد'))}</td><td>${Number(item.quantity || 1).toLocaleString('fa-IR')}</td><td>${fmtHtml(Number(item.price || 0) * Number(item.quantity || 1))}</td></tr>`;
  }).join('');
  const progressStages = orderProgressStages();
  const currentProgressIndex = progressStages.findIndex(([status]) => status === order.status);
  const statusNames = { ...Object.fromEntries(progressStages.map(([status, title]) => [status, title])), canceled: 'لغو شده', refunded: 'مرجوع/بازگشت وجه', custom: 'وضعیت دیگر' };
  const progressPreview = progressStages.map(([status, title, description], index) => `<article class="${index <= currentProgressIndex ? 'is-done' : ''} ${index === currentProgressIndex ? 'is-current' : ''}"><i>${index < currentProgressIndex ? '✓' : (index + 1).toLocaleString('fa-IR')}</i><div><b>${escapeHtml(title)}</b><small>${escapeHtml(description)}</small></div></article>`).join('');
  const allowedWorkflowStatuses = new Set(Array.isArray(payload.allowedWorkflowStatuses) ? payload.allowedWorkflowStatuses : []);
  const workflowOptions = ['pending', 'paid', 'processing', 'shipped', 'delivered', 'canceled', 'refunded', 'custom']
    .map((status) => {
      const allowed = !allowedWorkflowStatuses.size || allowedWorkflowStatuses.has(status);
      const disabled = (!allowed && order.status !== status) || (status === 'refunded' && order.status !== 'refunded');
      return `<option value="${status}" ${order.status === status ? 'selected' : ''} ${disabled ? 'disabled' : ''}>${statusNames[status]}</option>`;
    }).join('');
  const createdAtText = faDate(order.createdAt, true);
  const buyerInfo = [
    ['تاریخ و ساعت ثبت سفارش', createdAtText],
    ['نام گیرنده', address.receiverName], ['موبایل', address.mobile], ['استان', address.province],
    ['شهر', address.city], ['کد پستی', address.postalCode], ['نشانی', address.line],
    ['یادداشت خریدار', order.customerNote]
  ].map(([label, value], index) => `<div class="${index >= 6 ? 'order-info-wide' : ''}"><dt>${label}</dt><dd>${escapeHtml(value || '—')}</dd></div>`).join('');
  const risk = order.risk || {};
  const riskLabels = { low: 'کم', medium: 'متوسط', high: 'زیاد', critical: 'بحرانی' };
  const riskReview = risk.score || risk.fulfillmentHold ? `<section class="order-risk-panel is-${escapeHtml(risk.level || 'low')}"><div><span>بررسی امنیتی سفارش</span>${risk.score ? `<h3>امتیاز ریسک ${Number(risk.score || 0).toLocaleString('fa-IR')} از ۱۰۰ · ${riskLabels[risk.level] || 'کم'}</h3><ul class="order-risk-reasons">${(risk.reasons || []).map((reason) => `<li><span class="order-risk-weight">${Number(reason.weight || 0).toLocaleString('fa-IR')}</span><span>${escapeHtml(reason.label || reason.code)}${reason.detail ? ` <b>${escapeHtml(reason.detail)}</b>` : ''}</span></li>`).join('') || '<li>دلیل پرخطری ثبت نشده است.</li>'}</ul>` : '<h3>ارسال این سفارش تا پایان بررسی مدیر متوقف است</h3>'}</div>${risk.reviewStatus === 'pending' && payload.riskReviewEditable ? `<form data-risk-review-form><textarea class="input" name="note" rows="2" maxlength="500" placeholder="یادداشت بررسی (اختیاری)"></textarea><div class="row"><button class="btn" type="submit" name="decision" value="approved">تأیید و برداشتن توقف ارسال</button><button class="btn danger ghost" type="submit" name="decision" value="rejected">توقف پرداخت</button></div></form>` : `<p>${risk.reviewStatus === 'approved' ? 'این سفارش توسط مدیر تأیید شده است.' : risk.reviewStatus === 'rejected' || risk.fulfillmentHold ? 'برای ادامه ارسال، بررسی مدیر اصلی لازم است.' : 'نیازی به بررسی دستی ندارد.'}</p>`}</section>` : '';
  // Top-left of the popup, next to the close control: the sheet the packing
  // bench works from. It opens the server-rendered document, which raises the
  // print dialog itself, so "save as PDF" is one tap away.
  const packingSlipAction = `<a class="btn ghost order-packing-export" href="/api/admin/orders/${encodeURIComponent(order._id)}/packing-slip" target="_blank" rel="noopener" title="برگه بسته‌بندی و ارسال">خروجی PDF ارسال</a>`;
  modal.innerHTML = `<section class="cv-modal-panel order-detail-modal"><header><div><span class="panel-eyebrow">اطلاعات خرید</span><h2>${escapeHtml(order.orderNumber || '')}</h2><p>${escapeHtml(order.user?.fullName || 'کاربر')} · ${escapeHtml(order.user?.mobile || order.user?.email || '')} · ثبت: <b>${escapeHtml(createdAtText)}</b></p></div><div class="order-detail-actions">${packingSlipAction}<button class="cv-modal-close cv-modal-close--inline pretty-confirm-x" type="button" data-order-detail-close aria-label="بستن">×</button></div></header>
    <div class="order-detail-layout">
      <section class="order-detail-products"><h3>اقلام سفارش</h3><div class="table-wrap"><table class="table admin-std-table"><thead><tr><th>محصول</th><th>حجم</th><th>تعداد</th><th>مبلغ</th></tr></thead><tbody>${itemRows}</tbody></table></div><div class="order-finance-grid"><span>جمع کالاها <b>${fmtHtml(order.subtotal)}</b></span><span>تخفیف <b>${fmtHtml(order.discountTotal)}</b></span>${Number(order.boxTotal) > 0 ? `<span>هزینه باکس <b>${fmtHtml(order.boxTotal)}</b></span>` : ''}<span>ارسال <b>${fmtHtml(order.shippingCost)}</b></span><span class="total">پرداخت نهایی <b>${fmtHtml(order.finalAmount)}</b></span></div></section>
      <section class="order-buyer-info"><div class="section-title"><h3>اطلاعات ثبت‌شده خریدار</h3><small>این اطلاعات پس از ثبت سفارش ثابت است.</small></div><dl class="order-info-grid">${buyerInfo}</dl>${order.trackingCode ? `<div class="order-label-qr">${order.qrBurnedAt ? '<p class="order-label-spent">این برچسب پس از تحویل به پست غیرفعال شده است.</p>' : `<img src="/api/admin/orders/${encodeURIComponent(order._id)}/label-qr" alt="کد پیگیری سفارش" width="120" height="120" loading="lazy">`}<small dir="ltr">${escapeHtml(order.trackingCode)}</small></div>` : ''}</section>
    </div>
    ${payload.workflowEditable ? `<form class="order-workflow-editor" data-order-workflow-form><h3>وضعیت و ارسال</h3><div class="admin-order-progress">${progressPreview}</div><div class="settings-grid">
      <label class="order-status-control">مرحله سفارش<select class="input" name="workflowStatus">${workflowOptions}</select><span data-custom-status-field ${order.status === 'custom' ? '' : 'hidden'}><input class="input" name="statusLabel" value="${escapeHtml(order.statusLabel || '')}" placeholder="عنوان وضعیت دیگر"></span></label>
      <label>روش ارسال<input class="input" name="shippingMethodTitle" value="${escapeHtml(order.shippingMethodTitle || '')}"></label>
      <label>کد رهگیری<input class="input" name="trackingCode" value="${escapeHtml(order.trackingCode || '')}" dir="ltr"></label>
      <label class="settings-wide">لینک رهگیری<input class="input" name="trackingUrl" value="${escapeHtml(order.trackingUrl || '')}" dir="ltr" placeholder="https://"></label>
      <label class="settings-wide">یادداشت این تغییر<textarea class="input" name="workflowNote" rows="2"></textarea></label>
    </div><div class="order-workflow-save"><button class="btn" type="submit">ذخیره وضعیت سفارش</button></div></form>` : ''}
  </section>`;
  document.body.appendChild(modal);
  if (riskReview) modal.querySelector('header')?.insertAdjacentHTML('afterend', riskReview);
  const close = () => modal.remove();
  modal.querySelector('[data-order-detail-close]')?.addEventListener('click', close);
  modal.addEventListener('click', (event) => { if (event.target === modal) close(); });
  const statusSelect = modal.querySelector('[name="workflowStatus"]');
  const customStatusField = modal.querySelector('[data-custom-status-field]');
  const syncCustomStatus = () => {
    const custom = statusSelect?.value === 'custom';
    customStatusField?.toggleAttribute('hidden', !custom);
    const input = customStatusField?.querySelector('input');
    if (input) input.required = custom;
  };
  statusSelect?.addEventListener('change', syncCustomStatus);
  syncCustomStatus();
  modal.querySelector('[data-risk-review-form]')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submitter = event.submitter;
    if (!submitter) return;
    const buttons = event.currentTarget.querySelectorAll('button');
    buttons.forEach((button) => { button.disabled = true; });
    try {
      const result = await api(`/admin/orders/${orderId}/risk-review`, {
        method: 'PATCH',
        body: { decision: submitter.value, note: event.currentTarget.elements.note.value }
      });
      toast(result.message);
      close();
      await refreshOrderWorkspace();
    } catch (error) {
      toast(error.message);
      buttons.forEach((button) => { button.disabled = false; });
    }
  });
  modal.querySelector('[data-order-workflow-form]')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.target));
    const submit = event.target.querySelector('button[type="submit"]');
    if (submit) submit.disabled = true;
    try {
      const workflowChanged = values.workflowStatus !== order.status
        || String(values.statusLabel || '').trim() !== String(order.statusLabel || '').trim()
        || String(values.shippingMethodTitle || '').trim() !== String(order.shippingMethodTitle || '').trim()
        || String(values.trackingCode || '').trim() !== String(order.trackingCode || '').trim()
        || String(values.trackingUrl || '').trim() !== String(order.trackingUrl || '').trim()
        || Boolean(String(values.workflowNote || '').trim());
      if (!workflowChanged) {
        toast('تغییری برای ذخیره انجام نشده است');
        if (submit) submit.disabled = false;
        return;
      }
      await api(`/admin/orders/${orderId}/status`, { method: 'PATCH', body: { status: values.workflowStatus, statusLabel: values.workflowStatus === 'custom' ? values.statusLabel : '', shippingMethodTitle: values.shippingMethodTitle, trackingCode: values.trackingCode, trackingUrl: values.trackingUrl, note: values.workflowNote } });
      toast('وضعیت سفارش ذخیره شد');
      close();
      await refreshOrderWorkspace();
    } catch (error) {
      toast(error.message);
      if (submit) submit.disabled = false;
    }
  });
}

async function refreshOrderWorkspace() {
  if (currentAuth.user?.role === 'product_manager' && document.querySelector('#managerWorkspace') && typeof renderManagerResource === 'function') {
    await renderManagerResource('orders');
    return;
  }
  await renderAdminResource('orders', adminResources.orders);
}

function scrollToNewContent(target) {
  setTimeout(() => target?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80);
}

function submitOnEnter(event) {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    event.target.closest('form')?.requestSubmit();
  }
}

async function deleteAdminItem(key, resource, id) {
  const item = adminData(key).find((entry) => entry._id === id);
  const itemTitle = item?.title || item?.orderNumber || item?.question || item?.code || item?.subject || '';
  if (!await prettyConfirm('حذف از ' + resource.title, itemTitle ? `«${itemTitle}» حذف شود؟` : 'مورد انتخاب‌شده حذف شود؟', 'بله، حذف شود')) return;
  try {
    const result = await api(`${resource.endpoint}/${id}`, { method: 'DELETE' });
    toast(result.message);
    await renderAdminResource(key, resource);
    scrollToNewContent($('#admin'));
  } catch (error) {
    toast(error.message);
  }
}

function adminData(key) {
  return JSON.parse($(`#adminData-${key}`)?.textContent || '[]');
}

/**
 * One table cell, as markup. Money columns carry the drawn تومان mark; every
 * other column is escaped text. Keeping the split here means no caller has to
 * remember which formatter a given column needs.
 */
const ADMIN_STATE_LABELS = {
  active: 'فعال', draft: 'پیش‌نویس', inactive: 'غیرفعال', blocked: 'مسدود موقت', hardware_banned: 'بن سخت‌افزاری',
  open: 'باز', closed: 'بسته', pending: 'در انتظار', answered: 'پاسخ داده شده'
};

/* Which colour a state gets, from the shared status tokens. The same word means
   the same thing in both panels: green settled, amber waiting on someone, red
   stopped, grey inactive. */
const ADMIN_STATE_TONES = {
  active: 'ok', paid: 'ok', success: 'ok', delivered: 'ok', approved: 'ok', answered: 'ok', true: 'ok',
  pending: 'wait', processing: 'wait', shipped: 'wait', verifying: 'wait', draft: 'wait', open: 'wait',
  canceled: 'stop', cancelled: 'stop', failed: 'stop', blocked: 'stop', hardware_banned: 'stop', refunded: 'stop',
  inactive: 'idle', closed: 'idle', false: 'idle'
};

/* Columns whose value is a state rather than a fact, so they read as a pill. */
const ADMIN_PILL_COLUMNS = new Set(['status', 'paymentStatus', 'active', 'visible', 'role', 'stock']);

function adminStateTone(column, value) {
  if (column === 'stock') {
    const count = Number(value) || 0;
    return count <= 0 ? 'stop' : count <= 5 ? 'wait' : 'ok';
  }
  if (column === 'role') return value === 'customer' ? 'idle' : 'info';
  return ADMIN_STATE_TONES[String(value)] || 'idle';
}

function adminCellHtml(value, column, item = {}) {
  if (ADMIN_MONEY_COLUMNS.has(column)) return fmtHtml(value);
  if (column === 'status' && !item.orderNumber && (item.hardwareBanActive || Number(item.banCount || 0) > 0)) {
    const strikeCount = Number(item.banCount || 0);
    const strikeNote = strikeCount > 0
      ? `<div class="muted" style="font-size:.73rem;margin-top:4px">سابقه بن: ${strikeCount.toLocaleString('fa-IR')} از ۳</div>`
      : '';
    if (item.hardwareBanActive) {
      const banLabel = item.hardwareBanPermanent ? 'بن سخت‌افزاری (دائمی)' : 'بن سخت‌افزاری (۲۴ ساعته)';
      return `<div><span class="status-pill is-stop">${banLabel}</span>${strikeNote}</div>`;
    }
    const baseText = escapeHtml(adminValue(value, column, item));
    return `<div><span class="status-pill is-${adminStateTone(column, value)}">${baseText}</span>${strikeNote}</div>`;
  }
  const text = escapeHtml(adminValue(value, column, item));
  const rawText = String(adminValue(value, column, item));
  const display = rawText.length > 36 ? `${escapeHtml(rawText.slice(0, 35))}…` : text;
  if (!ADMIN_PILL_COLUMNS.has(column)) return rawText.length > 36 ? `<span title="${escapeHtml(rawText)}">${display}</span>` : text;
  return `<span class="status-pill is-${adminStateTone(column, value)}">${display}</span>`;
}

function adminColumnLabel(column) {
  const labels = {
    title: 'عنوان', pathLabel: 'مسیر دسته‌بندی', sku: 'SKU', price: 'قیمت', discountPrice: 'تخفیف', stock: 'موجودی', status: 'وضعیت', slug: 'نامک', visible: 'نمایش',
    fullName: 'نام', username: 'نام کاربری', role: 'نقش', orderNumber: 'شماره سفارش', paymentStatus: 'پرداخت', statusLabel: 'متن وضعیت', shippingCost: 'هزینه ارسال',
    finalAmount: 'مبلغ نهایی', code: 'کد', type: 'نوع', amount: 'مقدار', expiresAt: 'پایان اعتبار', question: 'متن پیام', category: 'دسته', active: 'فعال', order: 'ترتیب',
    user: 'کاربر سفارش‌دهنده', walletBalance: 'موجودی کیف پول', customerSegment: 'گروه مشتری', successfulOrders: 'خرید موفق', totalSpent: 'ارزش خرید',
    productCode: 'کد کالا', cost: 'هزینه', utmCampaign: 'نام کمپین', utmId: 'شناسه کمپین', subject: 'موضوع', priority: 'اولویت', discountTotal: 'تخفیف',
    lastSeenAt: 'آخرین بازدید', childCount: 'زیرمجموعه‌ها', createdAt: 'تاریخ و ساعت ثبت'
  };
  return labels[column] || column;
}

// Columns holding an amount of money. Their content is produced from a number,
// so the cell renderer is allowed to emit the drawn mark as markup for them.
const ADMIN_MONEY_COLUMNS = new Set(['walletBalance', 'finalAmount', 'shippingCost', 'totalSpent', 'amount', 'price', 'discountPrice']);

/**
 * Plain text for one table cell. This returns TEXT, never markup: its caller
 * escapes the result, so anything with tags in it would be shown to the admin
 * literally -- which is exactly what used to happen to every money column.
 * Money cells are rendered by adminCellHtml() instead.
 */
/**
 * "Last seen", the way a person reads it.
 *
 * An exact Jalali timestamp answers a question nobody asked of this column: the
 * admin is scanning for who is still around and who has gone quiet, and
 * «۳ روز پیش» answers that at a glance where «۱۴۰۵/۰۶/۱۱ ۰۹:۲۲» has to be
 * subtracted from today first. Past a week the relative form stops being
 * useful -- «۴۷ روز پیش» is no easier than a date -- so it hands back to the
 * absolute one. An account that has never signed in says so outright rather
 * than showing an em dash that could equally mean "no data".
 */
function lastSeenLabel(value) {
  if (!value) return 'هرگز';
  const seen = new Date(value);
  if (Number.isNaN(seen.getTime())) return 'هرگز';
  const minutes = Math.floor((Date.now() - seen.getTime()) / 60000);
  if (minutes < 0) return faDate(value, false);
  // The stamp is throttled server-side, so anything inside that window is
  // "right now" as far as this column can honestly claim.
  if (minutes < 10) return 'همین حالا';
  if (minutes < 60) return `${minutes.toLocaleString('fa-IR')} دقیقه پیش`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours.toLocaleString('fa-IR')} ساعت پیش`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'دیروز';
  if (days < 7) return `${days.toLocaleString('fa-IR')} روز پیش`;
  return faDate(value, false);
}

function adminValue(value, column, item = {}) {
  if (column === 'lastSeenAt') return lastSeenLabel(value);
  // Everything beneath this root, at every depth, counted in listRows above.
  if (column === 'childCount') {
    const under = Number(value || 0);
    return under ? `${under.toLocaleString('fa-IR')} زیرمجموعه` : 'بدون زیرمجموعه';
  }
  if (column === 'status' && item.orderNumber) return orderStatusLabel(value, item.statusLabel);
  if (column === 'paymentStatus') return paymentStatusLabel(value);
  // Product, user and ticket status all shared one column and were printed raw,
  // so the table read "active" / "draft" in the middle of Persian copy.
  if (column === 'status') return ADMIN_STATE_LABELS[value] || value || '—';
  if (column === 'role') return ({ customer: 'مشتری', product_manager: 'مدیر محصول', admin: 'مدیر' })[value] || value || '—';
  if (column === 'customerSegment') return ({ new: 'تازه‌وارد', loyal: 'وفادار', valuable: 'ارزشمند', at_risk: 'در آستانه ریزش', occasional: 'گاه‌به‌گاه' })[value] || 'گاه‌به‌گاه';
  if (ADMIN_MONEY_COLUMNS.has(column)) return fmt(value);
  if (column === 'createdAt') return faDate(value, true);
  if (/At$|Date|expiresAt/.test(column)) return faDate(value);
  if (value && typeof value === 'object' && !Array.isArray(value)) return value.title || value.fullName || value.name || value._id || '—';
  if (typeof value === 'boolean') return value ? 'بله' : 'خیر';
  if (typeof value === 'number') return value.toLocaleString('fa-IR');
  return value || '—';
}

async function compare() {
  const ids = readStoredIdList('compare', 4);
  const products = ids.length ? await api('/products/compare/list?ids=' + encodeURIComponent(ids.join(','))) : [];
  const displayedSpecs = (product) => {
    const categoryRows = product.categorySpecifications || [];
    const legacyRows = product.specifications || [];
    const keys = new Set(categoryRows.map((row) => String(row.key || '').trim()));
    return [...categoryRows, ...legacyRows.filter((row) => !keys.has(String(row.key || '').trim()))];
  };
  const specKeys = [...new Set(products.flatMap((product) => displayedSpecs(product).map((row) => row.key)))];
  const specValue = (product, key) => displayedSpecs(product).find((row) => row.key === key)?.value || '—';
  $('#compare').innerHTML = products.length ? `<div class="card table-wrap compare-specs"><table class="table"><thead><tr><th>ویژگی</th>${products.map((p) => `<th>${escapeHtml(p.title)}</th>`).join('')}</tr></thead><tbody><tr><td>قیمت</td>${products.map((p) => `<td>${fmtHtml(productPrice(p))}</td>`).join('')}</tr><tr><td>موجودی</td>${products.map((p) => `<td>${p.stock > 0 ? 'موجود' : 'ناموجود'}</td>`).join('')}</tr>${specKeys.map((key) => `<tr><td>${escapeHtml(key)}</td>${products.map((p) => `<td>${escapeHtml(specValue(p, key))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '<div class="card">محصولی برای مقایسه انتخاب نشده است</div>';
}

async function invoice() {
  const id = new URLSearchParams(location.search).get('id');
  const payload = id ? await api('/orders/' + encodeURIComponent(id) + '/invoice').catch((error) => ({ error: error.message })) : { error: 'شناسه سفارش پیدا نشد' };
  if (payload.error || !payload.invoice) {
    $('#invoice').innerHTML = `<div class="card">${escapeHtml(payload.error || 'فاکتور سفارش یافت نشد')}</div>`;
    return;
  }
  // The server renders the invoice body, and the printable sheet is rendered
  // from the very same function. The previous version built the table here and
  // then rewrote its cells afterwards -- it printed a "تعداد" header and then
  // overwrote every quantity with the volume, so the number of units a customer
  // bought never actually appeared on their own invoice.
  $('#invoice').innerHTML = `${payload.html || ''}
    <div class="row no-print invoice-actions">
      <a class="btn" href="/api/orders/${encodeURIComponent(payload.invoice._id)}/invoice-document" target="_blank" rel="noopener">چاپ یا ذخیره PDF</a>
      <a class="btn ghost" href="/tracking?id=${encodeURIComponent(payload.invoice._id)}">پیگیری سفارش</a>
    </div>`;
}

