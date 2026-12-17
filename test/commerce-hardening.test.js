const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { assessOrderRisk } = require('../src/services/orderRisk');
const { User } = require('../src/models');

const read = (file) => fs.readFileSync(file, 'utf8');

test('نام نمایشی در مدل به کلید یکتای فارسی تبدیل می‌شود', async () => {
  const user = new User({
    fullName: '  علي‌   رضايي  ',
    mobile: '09120000001',
    passwordHash: 'not-a-real-hash'
  });
  await user.validate();
  assert.equal(user.fullName, 'علي‌ رضايي');
  assert.equal(user.fullNameKey, 'علی رضایی');
  assert.equal(User.schema.path('fullNameKey').options.unique, true);
  assert.equal(User.schema.path('username').options.unique, true);
  assert.equal(User.schema.path('email').options.unique, true);
  assert.equal(User.schema.path('mobile').options.unique, true);
});

test('سفارش پرریسک تا بررسی مدیر در وضعیت توقف ارسال می‌ماند', async () => {
  const Order = {
    aggregate: async () => [],
    countDocuments: async () => 4,
    distinct: async () => ['u2', 'u3', 'u4']
  };
  const Payment = { countDocuments: async () => 4 };
  const result = await assessOrderRisk({
    Order,
    Payment,
    user: {
      _id: 'u1',
      createdAt: new Date(),
      mobile: '09120000000'
    },
    amount: 25_000_000,
    itemQuantity: 14,
    discountTotal: 1_000_000,
    address: { mobile: '09121111111' },
    req: { ip: '203.0.113.8', get: () => 'test-agent' }
  });
  assert.equal(result.risk.reviewStatus, 'pending');
  assert.equal(result.risk.fulfillmentHold, true);
  assert.ok(result.risk.score >= 45);
  assert.ok(result.risk.reasons.some((reason) => reason.code === 'shared_network_accounts'));
  assert.equal(result.securityContext.ipHash.length, 40);
});

test('رزرو موجودی درگاه منقضی و با تطبیق پرداخت آزاد یا تمدید می‌شود', () => {
  const api = read('src/routes/api.js');
  const server = read('server.js');
  const env = read('src/config/env.js');
  assert.match(api, /stockReservationExpiresAt = new Date\(Date\.now\(\) \+ env\.checkoutReservationMinutes/);
  assert.match(api, /async function runPaymentReservationSweep/);
  assert.match(api, /verifyAndFinalizePayment\(payment, 'reservation\.expiry-check'\)/);
  assert.match(api, /releaseWalletReservation\(order\._id, 'reservation_expired'\)/);
  assert.match(server, /startPaymentReservationSweep/);
  assert.match(env, /checkoutReservationMinutes/);
});

test('تست A/B با تخصیص پایدار، ثبت بازدید و فروش واقعی گزارش می‌شود', () => {
  const api = read('src/routes/api.js');
  const analytics = read('src/services/analytics.js');
  const dashboard = read('src/services/growthDashboard.js');
  assert.match(api, /stableExperimentBucket/);
  assert.match(api, /recordExperimentExposure/);
  assert.match(api, /attribution: checkoutAttribution\(req\.session\)/);
  assert.match(api, /experimentVariant: pick\(source\.experimentVariant/);
  assert.match(analytics, /experimentPerformance/);
  assert.match(analytics, /type: 'experiment_exposure'/);
  assert.match(dashboard, /function experimentTable/);
  assert.match(dashboard, /نتیجه تست A\/B/);
});

test('لینک اعلان شخصی از سرور تا کلیک کاربر حفظ می‌شود', () => {
  const api = read('src/routes/api.js');
  const client = read('src/client/680f87f2ec7473c2.js');
  const sharedClient = read('src/client/ad1368115c7c3ae4.js');
  assert.match(api, /const actionUrl = requestedActionUrl \? safeHttpUrl\(requestedActionUrl\) : ''/);
  assert.match(api, /actionUrl: actionUrl \|\| '\/user-panel#notifications'/);
  assert.match(client, /data-user-notification-url=/);
  assert.match(client, /window\.location\.assign\(target\)/);
  assert.match(sharedClient, /function toast\(message\)/);
  assert.doesNotMatch(sharedClient, /toast\(newest[\s\S]*newest\.actionUrl/);
});

test('سوکت تیکت به همان تیکت محدود است و با خروج از صفحه قطع می‌شود', () => {
  const socketService = read('src/services/ticketSocket.js');
  const supportClient = read('src/client/262df0ac2310163c.js');
  const adminClient = read('src/client/93a41de00e82f453.js');
  const core = read('src/client/ad1368115c7c3ae4.js');
  const server = read('server.js');

  assert.match(server, /attachTicketSocket\(httpServer, sessionMiddleware/);
  assert.match(socketService, /isAllowedOrigin/);
  assert.match(socketService, /SupportTicket\.findById/);
  assert.match(socketService, /User\.exists/);
  assert.match(socketService, /hashesMatch\(tokenHash\(token\), ticket\.guestTokenHash\)/);
  assert.match(socketService, /joinedTicketRoom = `ticket:\$\{ticketId\}`[\s\S]*socket\.join\(joinedTicketRoom\)/);
  assert.match(socketService, /socket\.join\('admin:tickets'\)/);
  assert.match(socketService, /maxHttpBufferSize:\s*100 \* 1024/);
  assert.match(core, /window\.addEventListener\('pagehide', disconnectTicketRealtime\)/);
  assert.match(supportClient, /connectTicketRealtime\(/);
  assert.match(supportClient, /disconnectTicketRealtime\(\)/);
  assert.doesNotMatch(supportClient, /setInterval\(loadSupportChat/);
  assert.match(adminClient, /if \(section !== 'tickets'\)[\s\S]*disconnectTicketRealtime\(\)/);
});

test('چک‌اوت و ورودی فایل ظاهر سراسری و واکنش‌گرا دارند', () => {
  const client = read('src/client/680f87f2ec7473c2.js');
  const css = read('src/styles/d4f1c9a7e625308b.css');
  assert.match(client, /function decorateCheckoutForm/);
  // The checkout header and step structure ship with the document now instead of
  // being assembled in the browser, so the page is never briefly a flat list.
  assert.match(read('src/services/pageShell.js'), /checkout-page-head/);
  assert.match(read('src/services/pageShell.js'), /class="checkout-steps"/);
  assert.doesNotMatch(client, /checkout-progress/);
  assert.match(css, /input\[type="file"\]::file-selector-button/);
  assert.match(css, /main\[data-page="checkout"\]/);
  assert.match(css, /overscroll-behavior:\s*auto/);
  assert.match(css, /\.campaign-hero-visual\s*\{[\s\S]*order:\s*-1/);
});

test('درخواست‌های رابط زمان انتظار محدود و کد تخفیف اعتبارسنجی دوطرفه دارند', () => {
  const core = read('src/client/ad1368115c7c3ae4.js');
  const client = read('src/client/680f87f2ec7473c2.js');
  const api = read('src/routes/api.js');
  assert.match(core, /timeoutMs = 20000/);
  assert.match(core, /timeoutController\.abort\(\)/);
  assert.match(core, /پاسخ سرور بیش از حد طول کشید/);
  assert.match(client, /if \(!couponCode\)/);
  assert.match(client, /timeoutMs: 12000/);
  assert.match(api, /if \(!couponCode\) throw new AppError\('کد تخفیف را وارد کنید', 422\)/);
  assert.match(api, /couponCode\.length > 80/);
});

test('ذخیره تنظیمات برای تغییرات صرفاً فروشگاه سند مدیر را بی‌دلیل بازنویسی نمی‌کند', () => {
  const api = read('src/routes/api.js');
  assert.match(api, /const profileChanged =/);
  assert.match(api, /const admin = profileChanged/);
  assert.match(api, /fullNameChanged && await User\.exists/);
  assert.match(api, /StoreSetting\.updateOne/);
  assert.doesNotMatch(api, /StoreSetting\.bulkWrite/);
  assert.match(api, /site settings realtime notification failed/);
});

test('منوهای حساب قابل اسکرول و تصویر کارت محصول داخل قاب محدود است', () => {
  const css = read('src/styles/d4f1c9a7e625308b.css');
  const renderer = read('src/services/frontendRenderer.js');
  assert.match(css, /\.mobile-menu:not\(\[hidden\]\)[\s\S]*overflow-y:\s*auto/);
  assert.match(css, /\.account-shell-page \.premium-panel > \.side[\s\S]*overflow-y:\s*auto/);
  // The photo is still held inside its frame -- the frame is the card's own
  // square media box now, rather than a link element wrapped around the image.
  assert.match(css, /\.store-product-card \.product-media \{[\s\S]*?aspect-ratio: 1 \/ 1;/);
  assert.match(css, /\.store-product-card \.product-media img \{[\s\S]*?object-fit: contain;/);
  assert.match(css, /\.store-product-card \{[\s\S]*?overflow: hidden;/);
  assert.match(renderer, /navHtml: '<a href="#manager">مدیریت<\/a>'/);
});

test('پیش‌نمایش چک‌اوت داده تایپ‌شده کاربر را پیش از درج در HTML خنثی می‌کند', () => {
  const client = read('src/client/680f87f2ec7473c2.js');
  assert.match(client, /escapeHtml\(form\.receiverName \|\| '—'\)/);
  assert.match(client, /escapeHtml\(form\.mobile \|\| '—'\)/);
  // The address is shown as one line now; the whole joined string is escaped.
  assert.match(client, /escapeHtml\(\[form\.province, form\.city, form\.line\]\.filter\(Boolean\)\.join\('، '\) \|\| '—'\)/);
  assert.match(client, /escapeHtml\(form\.postalCode\)/);
  assert.match(client, /escapeHtml\(form\.couponCode \|\| 'بدون کد'\)/);
  assert.match(client, /escapeHtml\(item\.product\?\.title \|\| 'محصول'\)/);

  // Nothing the customer typed reaches the confirmation unescaped. Checked over
  // the block itself rather than by listing fields, so a field added later
  // cannot quietly slip in raw.
  const start = client.indexOf('box.innerHTML = `<header class="checkout-confirm-head"');
  const block = client.slice(start, client.indexOf('box.querySelectorAll', start));
  const raw = [...block.matchAll(/\$\{([^}]*)\}/g)]
    .map((match) => match[1].trim())
    .filter((expression) => !/^(escapeHtml|fmtHtml|Number)\(/.test(expression))
    .filter((expression) => !/^(items\.map|summary|form\.postalCode \?|\(summary)/.test(expression));
  assert.deepEqual(raw, [], `unescaped values in the confirmation: ${raw.join(' | ')}`);
});

test('مسیر خصوصی مدیریت داخل پوسته و فایل عمومی فروشگاه افشا نمی‌شود', () => {
  const shell = read('src/services/pageShell.js');
  const api = read('src/routes/api.js');
  const core = read('src/client/ad1368115c7c3ae4.js');
  assert.match(shell, /if \(templatePath === '\/admin'\) pageState\.adminPanelPath/);
  assert.match(api, /user\.role === 'admin' \? \{ \.\.\.user, managementPath: env\.adminPanelPath \} : user/);
  assert.doesNotMatch(core, /chavill-control-9x7k/);
  assert.doesNotMatch(core, /ADMIN_PANEL_PATH = CHAVILL_PAGE_STATE\.adminPanelPath \|\|/);
});

test('تاریخچه تیکت محدود و پیوست فقط پس از پیش‌نمایش دانلود می‌شود', () => {
  const supportClient = read('src/client/262df0ac2310163c.js');
  const css = read('src/styles/d4f1c9a7e625308b.css');
  const server = read('server.js');
  assert.match(supportClient, /function openAttachmentPreview/);
  assert.match(supportClient, /data-attachment-preview-content/);
  assert.match(supportClient, /response\.blob\(\)/);
  assert.match(supportClient, /download\.download = link\.dataset\.attachmentName/);
  assert.doesNotMatch(supportClient, /download\.click\(\)/);
  assert.match(supportClient, /function bindChatComposer/);
  assert.match(css, /\.support-page \.support-chat-body,[\s\S]*max-height:\s*min\(60vh, 640px\)[\s\S]*overflow-y:\s*auto/);
  assert.match(css, /\.attachment-preview-backdrop/);
  assert.match(server, /'frame-src': \["'self'", 'blob:'\]/);
});

test('اعلان‌های مدیر محصول از اعلان‌های ادمین جدا و جزئیات سفارش در فضای مدیر محصول فعال است', () => {
  const model = read('src/models/index.js');
  const api = read('src/routes/api.js');
  const managerClient = read('src/client/680f87f2ec7473c2.js');
  const adminClient = read('src/client/93a41de00e82f453.js');
  assert.match(model, /enum: \['user', 'admin', 'product_manager', 'all'\]/);
  assert.match(api, /role === 'admin'\) audiences\.push\(\{ audience: 'admin' \}\)/);
  assert.match(api, /role === 'product_manager'\) audiences\.push\(\{ audience: 'product_manager' \}\)/);
  assert.match(api, /audience: 'product_manager', category: 'orders'/);
  assert.match(api, /const isStaff = role === 'admin'/);
  assert.match(api, /workflowEditable: true/);
  assert.match(api, /riskReviewEditable: isAdmin/);
  assert.match(managerClient, /if \(key === 'orders'\)[\s\S]*openAdminOrderDetails/);
  assert.match(adminClient, /payload\.allowedWorkflowStatuses/);
  assert.match(adminClient, /payload\.riskReviewEditable/);
  assert.match(adminClient, /function refreshOrderWorkspace\(\)[\s\S]*renderManagerResource\('orders'\)/);
});
