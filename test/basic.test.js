const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const { cleanEnvSecret } = require('../src/services/adminBootstrap');

function read(file) {
  return fs.readFileSync(file, 'utf8');
}

const clientChunks = [
  'src/client/ad1368115c7c3ae4.js',
  'src/client/680f87f2ec7473c2.js',
  'src/client/93a41de00e82f453.js',
  'src/client/262df0ac2310163c.js',
  'src/client/aefbe585773be8e3.js'
];
const styleChunks = [
  'src/styles/0cfadccd963c6d0ad.css',
  'src/styles/1d343337e164aeb2.css',
  'src/styles/1f64ff1451024178.css',
  'src/styles/5f0a6dcee4e56afcb.css',
  'src/styles/29e0d55049cdd7d4.css',
  'src/styles/93a41de00e82f453.css',
  'src/styles/262df0ac2310163c.css',
  'src/styles/aefbe585773be8e3.css',
  'src/styles/c7f2a9e4b1d83650.css',
  'src/styles/d4f1c9a7e625308b.css'
];
function readClient() { return clientChunks.map(read).join('\n'); }
function readStyles() { return styleChunks.map(read).join('\n'); }

test('فایل‌های اصلی پروژه وجود دارند', () => {
  for (const file of ['server.js', 'src/routes/api.js', 'src/models/index.js', 'public/index.html', 'public/tracking.html', 'src/services/assetPipeline.js', 'src/services/pageShell.js', 'src/services/analytics.js', '.env.example', 'README.md']) {
    assert.ok(fs.existsSync(file), `${file} باید وجود داشته باشد`);
  }
});

test('مسیر سلامت و متغیر PORT در سرور پشتیبانی می‌شود', () => {
  const server = read('server.js');
  const csrf = read('src/security/csrf.js');
  assert.match(server, /\/health/);
  assert.match(server, /env\.port/);
  assert.match(server, /\/favicon\.ico/);
  assert.match(csrf, /\/api\/analytics\/click/);
});

test('اسکریپت توسعه روی ویندوز هم قابل اجرا است و تنظیم MFA تکراری نیست', () => {
  const packageJson = JSON.parse(read('package.json'));
  const envExample = read('.env.example');
  assert.equal(packageJson.scripts.dev, 'node scripts/dev.js');
  assert.equal((envExample.match(/^ENFORCE_ADMIN_MFA=/gm) || []).length, 1);
  assert.match(envExample, /^ENFORCE_ADMIN_MFA=false$/m);
});

test('رابط کاربری فارسی و راست‌به‌چپ است', () => {
  const shell = read('src/services/pageShell.js');
  assert.match(shell, /lang="fa" dir="rtl"/);
  assert.match(shell, /چویل/);
});


test('ویژگی‌های فروشگاهی پیشرفته در مدل‌ها و مسیرها تعریف شده‌اند', () => {
  const models = read('src/models/index.js');
  const routes = read('src/routes/api.js');
  assert.match(models, /Brand/);
  assert.match(models, /variants/);
  assert.match(models, /ReturnRequest/);
  assert.match(routes, /\/products\/compare\/list/);
  assert.match(routes, /\/shipping-methods/);
  assert.match(routes, /checkoutLimiter = limiter\(\{ name: 'checkout', windowMs: 3 \* 60 \* 1000, limit: 3/);
  assert.match(routes, /supportReadLimiter = limiter\(\{ name: 'support-read', windowMs: 10 \* 60 \* 1000, limit: 80/);
  assert.match(routes, /supportWriteLimiter = limiter\(\{ name: 'support-write', windowMs: 10 \* 60 \* 1000, limit: 18/);
  assert.match(routes, /adminLimiter = limiter\(\{ name: 'admin', windowMs: 60 \* 1000, limit: 300/);
  assert.match(routes, /authenticatedReadLimiter = limiter\(\{ name: 'user-read', windowMs: 60 \* 1000, limit: 50/);
  assert.match(routes, /mutationPacingLimiter = rateLimit\(\{[\s\S]*windowMs: 1000,[\s\S]*limit: 1/);
  assert.match(routes, /\/admin\/orders\/:id\/status/);
});

test('قابلیت‌های سفارش، فاکتور و مدیریت پیشرفته تعریف شده‌اند', () => {
  const models = read('src/models/index.js');
  const routes = read('src/routes/api.js');
  assert.match(models, /Counter/);
  assert.match(models, /PriceChangeLog/);
  assert.match(models, /ContactMessage/);
  assert.match(models, /AnalyticsEvent/);
  assert.match(models, /Campaign/);
  assert.doesNotMatch(models, /FAQItem/);
  assert.match(routes, /\/orders\/:id\/invoice/);
  assert.match(routes, /products-export\.csv/);
  assert.match(routes, /products\/bulk/);
  assert.match(routes, /logs\/search/);
});

test('قابلیت‌های صفحه اصلی، جست‌وجو، خبرنامه و محتوای مدیریتی تعریف شده‌اند', () => {
  const models = read('src/models/index.js');
  const routes = read('src/routes/api.js');
  const app = readClient();
  assert.match(models, /NewsletterSubscriber/);
  assert.match(models, /SearchTerm/);
  assert.match(models, /ContentPage/);
  assert.match(routes, /\/home/);
  assert.match(routes, /\/newsletter/);
  assert.match(routes, /\/search\/suggestions/);
  assert.match(routes, /SearchTerm\.find\(\)\.sort\('-count'\)\.limit\(5\)/);
  assert.match(routes, /popularSearches,[\s\S]*salesByDay/);
  assert.match(routes, /\/admin\/analytics/);
  assert.match(routes, /campaigns: Campaign/);
  assert.match(routes, /\/analytics\/click/);
  assert.match(routes, /analyticsSummary\(AnalyticsEvent/);
  assert.match(app, /loadHome/);
  assert.match(app, /campaigns/);
  assert.match(app, /setupMarketingClickTracking/);
  assert.match(app, /sendBeacon\('\/api\/analytics\/click'/);
  assert.match(app, /utm_platform/);
  assert.match(app, /utm_creative/);
});

test('فرم ورود امن و کنترل جست‌وجوی سربرگ تنظیم شده‌اند', () => {
  const shell = read('src/services/pageShell.js');
  const login = shell;
  const register = shell;
  const app = readClient();
  const styles = readStyles();

  assert.match(login, /id="loginForm"/);
  assert.match(login, /method="post"/);
  assert.match(login, /action="\/api\/auth\/login"/);
  assert.match(register, /id="registerForm"/);
  assert.match(app, /\$\('#loginForm'\) \|\| \$\('#registerForm'\)/);
  assert.match(app, /event\.preventDefault\(\)/);
  // The header is server-rendered now, so its markup is asserted on the shell
  // and only the behaviour that binds to it is asserted on the client bundle.
  assert.match(shell, /aria-label="جست‌وجو"/);
  assert.match(shell, /<svg class="search-icon"/);
  assert.match(shell, /id="navSearchIcon"/);
  assert.match(shell, /id="navSearchForm"/);
  assert.match(shell, /id="accountActions"/);
  assert.match(app, /toggleSearchIcon/);
  assert.match(app, /markCurrentNavigation/);
  assert.doesNotMatch(app, /navSearchButton/);
  assert.match(styles, /\.nav-search-icon \.search-icon/);
  assert.match(styles, /campaign-card-swap/);
  assert.match(styles, /hero-campaign-show/);
  assert.match(styles, /campaign-hero-slide\.is-active/);
  assert.match(styles, /campaign-hero-controls/);
});


test('بازنشانی مدیر از متغیرهای محیطی پشتیبانی می‌کند', () => {
  const resetAdmin = read('scripts/reset-admin.js');
  const seed = read('scripts/seed.js');
  const packageJson = read('package.json');
  const server = read('server.js');
  const bootstrap = read('src/services/adminBootstrap.js');

  assert.match(resetAdmin, /SEED_ADMIN_USERNAME/);
  assert.match(resetAdmin, /SEED_ADMIN_PASSWORD/);
  assert.match(resetAdmin, /bcrypt\.hash/);
  assert.match(resetAdmin, /bcrypt\.compare/);
  assert.match(resetAdmin, /role: 'admin'/);
  assert.match(resetAdmin, /status: 'active'/);
  assert.match(seed, /SEED_ADMIN_PASSWORD is required/);
  assert.match(packageJson, /admin:reset/);
  assert.match(server, /upsertAdminFromEnv/);
  assert.match(bootstrap, /SEED_ADMIN_PASSWORD/);
  assert.match(bootstrap, /function cleanEnvSecret/);
  assert.match(bootstrap, /text\.slice\(1, -1\)/);
  assert.match(bootstrap, /DISABLE_LEGACY_ADMIN_USERNAME/);
  assert.match(bootstrap, /\.split\(','\)/);
  assert.match(bootstrap, /username: \{ \$in: legacyUsernames \}/);
  assert.equal(cleanEnvSecret('"admin123456789"'), 'admin123456789');
  assert.equal(cleanEnvSecret('admin123456789'), 'admin123456789');
});

test('ادمین دوم از طریق متغیرهای محیطی ساخته و از MFA مستثنا می‌شود', () => {
  const bootstrap = read('src/services/adminBootstrap.js');
  const auth = read('src/middlewares/auth.js');
  const routes = read('src/routes/api.js');
  const models = read('src/models/index.js');
  const packageJson = read('package.json');

  assert.match(bootstrap, /SECOND_ADMIN_USERNAME/);
  assert.match(bootstrap, /upsertSecondaryAdminFromEnv/);
  assert.match(bootstrap, /exempt: true/);
  assert.match(auth, /mfaExempt/);
  assert.match(routes, /mfaExempt/);
  assert.match(models, /exempt: \{ type: Boolean, default: false \}/);
  assert.match(packageJson, /admin:secondary:provision/);
});


test('خطاهای API به صورت پیش‌فرض stack را افشا نمی‌کنند', () => {
  const env = read('src/config/env.js');
  const errorHandler = read('src/middlewares/errorHandler.js');

  assert.match(env, /exposeErrorStacks/);
  assert.match(errorHandler, /env\.exposeErrorStacks/);
  assert.doesNotMatch(errorHandler, /env\.isProduction \? \{\} : \{ stack/);
});

test('پنل مدیریت فقط بخش‌های عملیاتی فعال را نمایش می‌دهد', () => {
  const adminHtml = read('src/services/pageShell.js');
  const app = readClient();
  const routes = read('src/routes/api.js');
  const models = read('src/models/index.js');
  const styles = readStyles();

  assert.doesNotMatch(adminHtml, /href="#faq"/);
  assert.match(adminHtml, /href="#discounts"/);
  assert.doesNotMatch(adminHtml, /href="#brands"/);
  assert.doesNotMatch(adminHtml, /data-admin-section="tickets"/);
  assert.doesNotMatch(adminHtml, /href="\/utm-builder\.html"/);
  assert.doesNotMatch(adminHtml, />Analytics و UTM</);
  assert.match(adminHtml, /href="#shippingMethods"/);
  assert.doesNotMatch(adminHtml, /href="#tickets"/);
  assert.match(adminHtml, /href="#settings"/);
  assert.match(adminHtml, /href="#broadcasts"/);
  assert.match(app, /adminResources/);
  assert.match(app, /renderAdminResource/);
  assert.match(app, /saveAdminItem/);
  assert.match(app, /deleteAdminItem/);
  assert.match(app, /editor-toolbar/);
  assert.match(app, /apiForm\('\/admin\/upload'/);
  // Wallet credit is a section of the user edit form now, not a separate
  // action that replaced the editor with a second form.
  assert.match(app, /function bindWalletCreditSection\(/);
  assert.match(app, /\/admin\/wallet-adjust/);
  assert.match(app, /discounts/);
  assert.match(routes, /discountValidation/);
  assert.match(routes, /router\.post\('\/admin\/discounts'/);
  assert.doesNotMatch(routes, /\/admin\/faq/);
  assert.match(models, /createdBy/);
  assert.match(styles, /\.nav-search \.nav-search-icon/);
});

test('MFA اختیاری می‌ماند و در حالت اجباری مدیر تازه را در مسیر راه‌اندازی قفل نمی‌کند', () => {
  const admin = read('src/client/93a41de00e82f453.js');
  const home = read('src/client/680f87f2ec7473c2.js');
  const server = read('server.js');
  const routes = read('src/routes/api.js');
  const auth = read('src/middlewares/auth.js');
  assert.doesNotMatch(admin, /\/security\?setup=required&next=/);
  assert.match(routes, /mfaSetupRequired = env\.enforceAdminMfa/);
  assert.match(routes, /mfaSetupRecommended/);
  assert.match(routes, /\['admin', 'product_manager'\]/);
  assert.match(auth, /mfaEnrollmentRoute/);
  assert.match(home, /setupRequired/);
  assert.match(home, /برای ورود به پنل الزامی است/);
  assert.match(server, /mfaExempt/);
  assert.match(admin, /admin-dashboard-workspace/);
  assert.match(home, /home-discovery-bar/);
});


test('فوتر و امکانات پیشرفته مدیریت محصول و کاربر در UI وجود دارد', () => {
  const shell = read('src/services/pageShell.js');
  const app = readClient();
  const styles = readStyles();

  assert.match(shell, /footer-grid/);
  assert.match(shell, /دسترسی سریع/);
  assert.match(app, /richtext/);
  assert.match(app, /آپلود تصویر/);
  // Nothing of the consent banner survives: no popup, no stored preference,
  // no accept/reject controls, no cookie written to remember an answer.
  assert.doesNotMatch(app, /setupCookieConsentPopup|readCookieConsent|persistCookieConsent|hasCookieConsent/);
  assert.doesNotMatch(app, /تنظیمات حریم خصوصی/);
  assert.doesNotMatch(app, /chavill_cookie_consent|chavill_cookie_preferences/);
  assert.doesNotMatch(app, /data-cookie-reject|data-cookie-accept|cookie-consent-pop/);
  assert.match(app, /افزودن اعتبار/);
  // One form, one save: the standalone action and its button are gone, and the
  // money still goes to the endpoint that owns the ledger and the audit entry.
  assert.doesNotMatch(app, /data-admin-wallet/);
  assert.doesNotMatch(app, /function renderWalletAdjustment\(/);
  assert.match(app, /bindWalletCreditSection\(editor, key, item\)/);
  assert.match(app, /body: \{ user: item\._id, amount: Number\(walletAmount\), adminNote: walletNote \}/);
  assert.match(app, /headers: \{ 'Idempotency-Key': idempotencyKey \}/);
  assert.match(app, /gregorianToJalaliInput/);
  assert.match(app, /formatToParts/);
  assert.match(app, /timeZone: 'UTC'/);
  assert.match(app, /00:00:00\.000Z/);
  assert.match(app, /۰۰:۰۰/);
  assert.match(styles, /editor-toolbar/);
  assert.match(styles, /admin-upload-field/);
  assert.match(styles, /scroll-box/);
  assert.match(styles, /home-scroll-strip/);
  assert.match(styles, /tracking-steps/);
});

test('تابع انتشار realtime فقط از سرویس مشترک وارد می‌شود و دوباره در api تعریف نشده است', () => {
  const routes = read('src/routes/api.js');
  const realtime = read('src/services/realtime.js');

  assert.match(routes, /const realtime = require\('\.\.\/services\/realtime'\)/);
  assert.doesNotMatch(routes, /\b(?:const|let|var|function) publishLiveEvent\b/);
  assert.match(routes, /realtime\.publishLiveEvent/);
  assert.doesNotMatch(routes, /silentContentUpdatePaths/);
  assert.match(realtime, /function publishLiveEvent\(/);
  assert.match(realtime, /function publicEvent\(/);
  assert.match(realtime, /if \(event\.payload\?\.userId \|\| event\.payload\?\.audience === 'admin'\) return null/);
});


test('پیوست‌های پشتیبانی به صورت آبجکت ذخیره می‌شوند و به آرایه رشته تبدیل نمی‌شوند', () => {
  const models = read('src/models/index.js');

  assert.match(models, /const AttachmentSchema = new Schema/);
  assert.match(models, /type: \{ type: String \},/);
  assert.match(models, /attachments: \[AttachmentSchema\]/);
  assert.doesNotMatch(models, /attachments: \[\{ url: String, name: String, type: String \}\]/);
});


test('Express-rendered shell برای شروع API hydration تعریف شده است', () => {
  const server = read('server.js');
  const shell = read('src/services/pageShell.js');

  assert.match(server, /renderPageShell/);
  assert.match(server, /app\.get\(\[\.\.\.shellRoutes\]/);
  assert.match(shell, /data-shell="express"/);
  assert.match(shell, /id="chavill-page-state"/);
  assert.match(shell, /tracking-page/);
  assert.match(shell, /data-hydrate-api/);
  assert.match(shell, /<script src="\/assets\/app-loader\.js\?page=\$\{escapeHtml\(normalizedPath\)\}" defer><\/script>/);
});


test('رندر کارت محصول و بخش‌های خانه در بک‌اند انجام می‌شود', () => {
  const routes = read('src/routes/api.js');
  const renderer = read('src/services/frontendRenderer.js');
  const app = readClient();

  assert.match(routes, /frontendRenderer\.renderHomeSections/);
  assert.match(routes, /frontendRenderer\.productGrid/);
  assert.match(renderer, /function productCard/);
  assert.match(renderer, /function renderHomeSections/);
  assert.match(renderer, /function renderProductDetail/);
  assert.match(renderer, /function renderCart/);
  assert.match(renderer, /campaign-hero-cta/);
  assert.doesNotMatch(renderer, /visualTitle|visualSubtitle/);
  assert.match(routes, /frontendRenderer\.renderProductDetail/);
  assert.match(routes, /frontendRenderer\.renderCart/);
  assert.match(app, /\/home\?render=html/);
  assert.match(app, /\/cart\?render=html/);
  assert.match(app, /managerNav\.innerHTML = data\.managerUi\?\.navHtml \|\| ''/);
  assert.match(app, /\/tracking\?id=/);
  assert.match(app, /render=html&compare/);
  assert.match(app, /search\.set\('render', 'html'\)/);
});




test('JavaScript به چند chunk واقعی تقسیم شده و تیکت پشتیبانی پایدار می‌ماند', () => {
  const sizes = clientChunks.map((file) => fs.statSync(file).size);
  assert.ok(sizes.filter((size) => size > 1000).length >= 4, 'بیشتر منطق نباید فقط در یک chunk باشد');
  const supportChunk = read('src/client/262df0ac2310163c.js');
  assert.match(supportChunk, /localStorage\.getItem\(SUPPORT_TICKET_ID_KEY\)/);
  assert.match(supportChunk, /setSupportStartVisible\(false\)/);
  assert.match(supportChunk, /localStorage\.removeItem\(SUPPORT_TICKET_TOKEN_KEY\)/);
  assert.match(supportChunk, /setSupportStartVisible\(true\)/);
});

test('CSS و JavaScript از asset pipeline بک‌اند سرو می‌شوند', () => {
  const server = read('server.js');
  const shell = read('src/services/pageShell.js');
  const assets = read('src/services/assetPipeline.js');

  assert.match(server, /renderCssChunk/);
  assert.match(server, /renderScriptLoader/);
  assert.match(server, /\/assets\/css\/:file/);
  assert.match(server, /\/assets\/app-loader\.js/);
  assert.match(shell, /cssChunkLinks\(version\)/);
  assert.match(shell, /jsPreloadLinks\(version\)/);
  assert.match(shell, /criticalCssStyle\(\)/);
  assert.match(shell, /id="admin"/);
  assert.match(shell, /#campaigns/);
  assert.match(shell, /\/assets\/app-loader\.js/);
  assert.match(assets, /__CHAVILL_ASSET_MANIFEST__/);
  assert.match(assets, /assetManifest/);
  assert.match(assets, /backend-owned-chunks/);
  assert.match(assets, /cssChunks/);
  assert.match(assets, /jsChunks/);
  assert.match(assets, /jsPreloadLinks/);
  assert.match(assets, /crossorigin="anonymous"/);
  assert.match(assets, /if \(!fs\.existsSync\(filePath\)\) return null/);
  assert.match(assets, /criticalCssStyle/);
  assert.match(assets, /parallel-download-ordered-exec/);
  assert.match(assets, /script\.async = false/);
  assert.match(server, /max-age=31536000, immutable/);
  assert.match(server, /\/assets\/manifest\.json/);
  assert.doesNotMatch(read('public/index.html'), /\/css\/style\.css/);
  assert.doesNotMatch(read('public/index.html'), /\/js\/app\.js/);
});


test('متن هشدار حذف به دیتابیس اشاره نمی‌کند', () => {
  const app = readClient();
  assert.doesNotMatch(app, /دیتابیس حذف/);
  assert.match(app, /از حذف این مورد مطمئنی|از بستن این تیکت مطمئنی|این گفت‌وگو بسته و از فهرست شما حذف شود/);
});



test('کمپین‌های مدیریتی در پنل ادمین و هیروی صفحه اصلی فعال هستند', () => {
  const models = read('src/models/index.js');
  const routes = read('src/routes/api.js');
  const shell = read('src/services/pageShell.js');
  const adminChunk = read('src/client/93a41de00e82f453.js');
  const renderer = read('src/services/frontendRenderer.js');
  const app = readClient();
  const styles = readStyles();
  assert.match(models, /const Campaign = new Schema/);
  assert.match(models, /poster/);
  assert.match(models, /utmCampaign/);
  assert.match(models, /utmTerm/);
  assert.match(routes, /Campaign\.find/);
  assert.match(routes, /activeCampaignFilter/);
  assert.match(routes, /startsAt.*null/s);
  assert.match(routes, /prepareCampaignPayload/);
  assert.match(routes, /campaigns: Campaign/);
  assert.match(shell, /#campaigns/);
  assert.match(adminChunk, /title: 'کمپین‌ها'/);
  assert.match(adminChunk, /پوستر تبلیغاتی/);
  assert.match(adminChunk, /نام گزارش کمپین/);
  assert.match(adminChunk, /گروه مخاطب \(اختیاری\)/);
  assert.match(adminChunk, /bindCampaignUtmAssistant/);
  assert.match(adminChunk, /campaign-utm-assistant/);
  assert.match(renderer, /campaign-hero-slider/);
  assert.match(renderer, /campaign-hero-slide/);
  assert.match(renderer, /data-campaign-prev/);
  assert.match(renderer, /data-campaign-next/);
  assert.match(renderer, /renderCampaignHeroSlides/);
  assert.doesNotMatch(renderer, /campaign\.title|campaign\.eyebrow|campaign\.badge|campaign\.text/);
  assert.match(app, /setupCampaignHeroSlider/);
  assert.match(app, /data-campaign-next/);
  assert.match(renderer, /campaign-orbit-card/);
  assert.match(renderer, /data-campaign/);
  assert.match(renderer, /data-utm-term/);
  assert.match(styles, /campaign-card-swap/);
  assert.match(styles, /hero-campaign-show/);
  assert.match(styles, /campaign-hero-slide\.is-active/);
  assert.match(styles, /campaign-hero-controls/);
  assert.doesNotMatch(renderer, /<p class="muted">\$\{escapeHtml\(campaign\.(?:text|subtitle)/);
  assert.doesNotMatch(renderer, /<p>\$\{escapeHtml\(campaign\.text/);
  assert.match(read('src/styles/c7f2a9e4b1d83650.css'), /\.home-discovery-links\s*\{[^}]*width:\s*100%[^}]*justify-content:\s*center/s);
});

test('گزارش فروش و لینک‌ساز کمپین فقط برای ادمین از بک‌اند سرو می‌شوند', () => {
  const server = read('server.js');
  const analytics = read('src/services/analytics.js');
  const routes = read('src/routes/api.js');
  const growthDashboard = read('src/services/growthDashboard.js');
  assert.match(server, /\/analytics\.html/);
  assert.match(server, /\/utm-builder\.html/);
  assert.match(server, /لینک‌ساز UTM چویل/);
  assert.match(server, /requireVerifiedAdminPage/);
  // The refusal is a real, server-rendered 403 page now -- it used to be a bare
  // text body reading "refused to connect", which arrived looking like a
  // network failure rather than an answer.
  assert.match(server, /res\.status\(403\)\.sendFile\(path\.join\(__dirname, 'public', '403\.html'\)\)/);
  assert.doesNotMatch(server, /refused to connect/);
  assert.match(server, /داشبورد Analytics و UTM چویل/);
  assert.match(analytics, /utm_source/);
  assert.match(analytics, /utm_medium/);
  assert.match(analytics, /utm_campaign/);
  assert.match(analytics, /utm_id/);
  assert.match(analytics, /utm_channel/);
  assert.match(analytics, /utm_platform/);
  assert.match(analytics, /utm_placement/);
  assert.match(analytics, /utm_creative/);
  assert.match(analytics, /utm_audience/);
  assert.match(analytics, /referrer/);
  assert.match(analytics, /deviceFromUa/);
  assert.match(analytics, /analyticsMiddleware/);
  // Tracking is unconditional now; the consent gate it used to pass through
  // always returned true for analytics anyway, so it was a branch that could
  // never be false.
  assert.doesNotMatch(analytics, /consentAllows/);
  assert.match(analytics, /analyticsSummary/);
  assert.match(routes, /no-store, no-cache, must-revalidate/);
  assert.match(analytics, /recordClick/);
  assert.match(analytics, /outboundClicks/);
  assert.match(analytics, /internalCampaignClicks/);
  assert.match(analytics, /downloadClicks/);
  assert.match(analytics, /landingPages/);
  assert.match(analytics, /clickDirections/);
  assert.match(server, /نقشه ساعت‌های داغ/);
  assert.match(server, /۵ UTM اصلی/);
  assert.match(server, /UTM Content/);
  assert.match(read('src/services/frontendRenderer.js'), /utm_term/);
  assert.match(server, /dashboard-ribbon/);
  assert.match(server, /cache:'no-store'/);
  assert.match(server, /setInterval\(load,60000\)/);
  assert.doesNotMatch(server, /UTM Creative \/ کریتیو/);
  assert.doesNotMatch(server, /UTM Audience \/ مخاطب/);
  assert.match(growthDashboard, /گزارش فروش و کمپین‌ها/);
  assert.match(growthDashboard, /لینک‌ساز کمپین/);
  assert.match(growthDashboard, /فقط روی همین مرورگر ذخیره می‌شود/);
  assert.match(growthDashboard, /مقصد باید داخل همین فروشگاه باشد/);
  assert.doesNotMatch(growthDashboard, /Growth Intelligence|Campaign Naming System|مقایسه خودکار|اقدام بعدی پیشنهادی/);
  assert.match(analytics, /averageOrderValue:\s*percentChange/);
  assert.match(analytics, /conversionRate:\s*percentChange/);
});

test('متادیتای SEO، داده ساختاریافته و نقشه سایت از بک‌اند تولید می‌شوند', () => {
  const { renderPageShell } = require('../src/services/pageShell');
  const { robotsTxt, sitemapXml } = require('../src/services/seo');
  const home = renderPageShell('/', 'test');
  const login = renderPageShell('/login', 'test');
  const product = renderPageShell('/product', 'test', {
    product: {
      title: 'عطر تست چویل',
      slug: 'test-perfume',
      sku: 'CHV-TEST',
      productCode: '1001',
      shortDescription: 'توضیح واقعی محصول',
      thumbnail: '/img-placeholder.svg',
      price: 250000,
      stock: 3,
      status: 'active',
      variants: []
    }
  });
  const sitemap = sitemapXml([{ slug: 'test-perfume', title: 'عطر تست چویل', thumbnail: '/img-placeholder.svg', updatedAt: new Date('2026-07-20T00:00:00.000Z') }]);
  const robots = robotsTxt();
  assert.match(home, /property="og:title"/);
  assert.match(home, /name="twitter:card"/);
  assert.match(home, /application\/ld\+json/);
  assert.match(home, /"@type":"OnlineStore"/);
  assert.match(home, /rel="canonical" href="https?:\/\//);
  // The h1 now sits outside #hero -- the element the client replaces on
  // hydration -- so it survives the campaign hero being rendered, which the
  // old in-the-placeholder h1 did not.
  assert.match(home, /<h1[^>]*>خرید آنلاین عطر و ادکلن اورجینال<\/h1>/);
  assert.match(login, /index,follow,max-image-preview:large/);
  assert.match(product, /"@type":"Product"/);
  assert.match(product, /priceCurrency":"IRR"/);
  assert.match(product, /عطر تست چویل \| خرید از چویل/);
  assert.match(product, /class="product-detail-grid"/);
  assert.match(product, /class="card product-detail-main"/);
  assert.doesNotMatch(product, /class="seo-product-preview"/);
  assert.match(sitemap, /<loc>https?:\/\/[^<]+\/product\?slug=test-perfume<\/loc>/);
  assert.match(sitemap, /<loc>https?:\/\/[^<]+\/login<\/loc>/);
  assert.match(sitemap, /<image:image><image:loc>https?:\/\/[^<]+\/img-placeholder\.svg<\/image:loc>/);
  assert.match(robots, /Sitemap: https?:\/\//);
  assert.doesNotMatch(robots, /chavill-control/);
  assert.match(read('server.js'), /app\.get\('\/sitemap\.xml'/);
  assert.match(read('server.js'), /X-Robots-Tag/);
});

test('تیکت پشتیبانی باز بین تب‌ها ماندگار است و فرم تا زمان بستن مخفی می‌ماند', () => {
  const routes = read('src/routes/api.js');
  const models = read('src/models/index.js');
  const support = read('src/client/262df0ac2310163c.js');
  const admin = read('src/client/93a41de00e82f453.js');
  const shell = read('src/services/pageShell.js');
  assert.match(routes, /\/contact\/tickets\/active/);
  assert.match(routes, /ticketToken:\s*active\.ticketToken/);
  assert.match(routes, /ticketToken\s*\}/);
  assert.match(routes, /user:\s*req\.session\?\.user\?\.id/);
  assert.match(support, /SUPPORT_TICKET_TOKEN_KEY/);
  assert.match(support, /window\.addEventListener\('storage'/);
  assert.match(support, /setSupportStartVisible\(false\)/);
  assert.match(support, /forgetSupportTicket\(\)/);
  assert.match(models, /closedBy:\s*\{ type: String, enum: \['user', 'admin'\]/);
  assert.match(routes, /closedBy: 'user'/);
  assert.match(admin, /تیکت توسط کاربر حذف شده/);
  assert.match(admin, /ticket-closed-composer/);
  assert.match(shell, /id="supportStart"/);
});

test('مرکز اطلاعیه برای همه مدیران در HTML اصلی پنل در دسترس است', () => {
  const shell = read('src/services/pageShell.js');
  const admin = read('src/client/93a41de00e82f453.js');
  const core = read('src/client/ad1368115c7c3ae4.js');
  const routes = read('src/routes/api.js');
  const broadcast = read('src/services/broadcast.js');
  assert.match(shell, /href="#broadcasts">اطلاعیه‌ها/);
  assert.match(admin, /section === 'broadcasts'/);
  assert.match(admin, /renderBroadcastCenter/);
  assert.match(admin, /code-editor" name="content" dir="rtl"/);
  assert.doesNotMatch(admin, /data-smtp-test|تست اتصال ایمیل|ارسال از طریق SMS\.ir/);
  assert.doesNotMatch(routes, /broadcasts\/test-email|sendTestEmail/);
  assert.doesNotMatch(broadcast, /sendTestEmail|simpleTestTemplate/);
  assert.match(core, /refreshNotificationIndicator/);
});

test('غیرفعال‌سازی کاربر حذف نرم ایجاد نمی‌کند', () => {
  const routes = read('src/routes/api.js');
  assert.doesNotMatch(routes, /payload\.deletedAt\s*=\s*new Date/);
  assert.match(routes, /\$unset:\s*\{ deletedAt: '' \}/);
});

test('حالت به‌روزرسانی فروشگاه را برای کاربران می‌بندد و ورود مدیر را باز نگه می‌دارد', () => {
  const server = read('server.js');
  const shell = read('src/services/pageShell.js');
  const routes = read('src/routes/api.js');
  const client = read('src/client/ad1368115c7c3ae4.js');
  assert.match(server, /key: 'maintenance'/);
  assert.doesNotMatch(server, /key: 'maintenanceMode'/);
  assert.match(server, /renderMaintenancePage/);
  assert.match(server, /req\.session\?\.user\?\.role !== 'admin'/);
  assert.match(server, /maintenance: true/);
  assert.match(server, /'\/login'/);
  assert.match(shell, /name="rememberMe"/);
  assert.doesNotMatch(shell, /به مدت ۳۰ روز/);
  assert.match(routes, /REMEMBER_ME_DURATION_MS = 30 \* 24 \* 60 \* 60 \* 1000/);
  assert.match(routes, /pendingMfa = \{[^}]*rememberMe/);
  assert.match(client, /payload\.maintenance/);
  assert.match(client, /location\.reload\(\)/);
});

test('ثبت‌نام و بازیابی رمز با تأیید موبایل و پیشنهادهای فروشگاه به مسیرهای واقعی وصل هستند', () => {
  const routes = read('src/routes/api.js');
  const client = read('src/client/680f87f2ec7473c2.js');
  const shell = read('src/services/pageShell.js');
  const models = read('src/models/index.js');
  assert.match(routes, /router\.post\('\/auth\/register\/verify'/);
  assert.match(routes, /router\.post\('\/auth\/forgot-password'/);
  assert.match(routes, /router\.post\('\/auth\/reset-password'/);
  assert.match(routes, /router\.post\('\/recommendations\/quiz'/);
  assert.match(routes, /router\.get\('\/products\/:id\/smart-bundle'/);
  assert.match(routes, /router\.post\('\/cart\/bundle'/);
  assert.match(client, /data-product-finder-form/);
  assert.match(client, /data-bundle-add/);
  assert.doesNotMatch(shell, /name="referralCode"/);
  assert.match(models, /mobileVerificationCodeHash/);
  assert.match(routes, /sendSiteSms\('registerOtp'/);
  assert.match(routes, /sendSiteSms\('passwordResetOtp'/);
  assert.doesNotMatch(routes, /sendEmailVerification|sendPasswordResetEmail/);
  assert.match(shell, /name="mobile"[^>]*required/);
  assert.match(shell, /ایمیل \(اختیاری\)/);
  assert.match(models, /recovery\.nextAttemptAt/);
});

test('پولیش نهایی رابط، اسکرول دوبعدی، مراحل سفارش و صفحه ۴۰۴ متصل هستند', () => {
  const client = readClient();
  const styles = readStyles();
  const renderer = read('src/services/frontendRenderer.js');
  const notFound = read('public/404.html');

  assert.match(client, /class="card table-wrap admin-resource-table"/);
  assert.match(styles, /\.admin-resource-table[\s\S]*overflow: scroll !important/);
  assert.match(client, /class="table-actions"/);
  assert.doesNotMatch(client, /<td class="row">/);
  assert.match(styles, /\.admin-resource-table \.table th:last-child,[\s\S]*position: static !important/);
  assert.match(client, /slider\.addEventListener\('pointerenter', stop\)/);
  assert.match(renderer, /data-campaign-prev[\s\S]*<svg/);
  assert.match(client, /function orderProgressStages\(\)/);
  assert.match(client, /\['pending', 'ثبت سفارش'/);
  assert.match(client, /data-jalali-time/);
  assert.doesNotMatch(client, /insertAdjacentHTML\('afterend', '<section class="home-shop-intro"/);
  assert.match(notFound, /class="not-found"/);
  assert.match(notFound, /صفحه پیدا نشد/);
  assert.match(notFound, /href="\/products"/);
  assert.doesNotMatch(notFound, /<form|<svg/);
});

test('ذخیره تنظیمات با اطلاعات تماس خالی خطای کوئری نمی‌دهد و کاتالوگ جدید متصل است', () => {
  const routes = read('src/routes/api.js');
  const shell = read('src/services/pageShell.js');
  const renderer = read('src/services/frontendRenderer.js');
  const catalog = read('src/client/680f87f2ec7473c2.js');
  const admin = read('src/client/93a41de00e82f453.js');
  const styles = readStyles();

  assert.match(routes, /const duplicateAdminContact = contactFilters\.length/);
  assert.match(routes, /const duplicate = contactFilters\.length/);
  assert.match(routes, /Promise\.all\(Object\.entries\(values\)/);
  assert.match(routes, /StoreSetting\.updateOne/);
  assert.doesNotMatch(routes, /StoreSetting\.bulkWrite/);
  assert.match(routes, /'variants\.stock': \{ \$gt: 0 \}/);
  assert.match(routes, /query\('minPrice'\).*isFloat\(\{ min: 0 \}\)/s);
  assert.match(routes, /minPrice > maxPrice/);
  assert.match(routes, /catalog: true/);
  assert.match(shell, /class="catalog-layout"/);
  assert.match(shell, /id="catalogResultCount"/);
  assert.match(renderer, /class="card product store-product-card \$\{cardContext\}"/);
  assert.match(catalog, /function updateCatalogSummary/);
  assert.match(admin, /id="siteSettingsFeedback"/);
  assert.match(styles, /\.catalog-product-grid/);
});

test('به‌روزرسانی عمومی خطاها را مدیریت می‌کند و سوکت تیکت فقط هنگام نیاز بارگذاری می‌شود', () => {
  const core = read('src/client/ad1368115c7c3ae4.js');
  const bootstrap = read('src/client/aefbe585773be8e3.js');
  assert.match(core, /const refreshCurrentPage = async \(\) =>/);
  assert.match(core, /const refreshSafely = \(\) => refreshCurrentPage\(\)\.catch/);
  assert.doesNotMatch(core, /source\.addEventListener\('ready', refreshSafely\)/);
  assert.match(core, /source\.onerror = \(\) =>/);
  assert.match(core, /realtimeReconnectDelay = Math\.min\(realtimeReconnectDelay \* 2, 60_000\)/);
  assert.match(core, /liveRefreshPromise/);
  assert.match(core, /function connectTicketRealtime/);
  assert.match(core, /script\.src = '\/socket\.io\/socket\.io\.js'/);
  assert.match(core, /function disconnectTicketRealtime/);
  assert.doesNotMatch(core, /const eventNames = \[[^\]]*ticket:update/);
  assert.match(core, /await Promise\.all\(\[route\(\)/);
  assert.match(bootstrap, /init\(\)\.catch/);
});

test('خرابی داده محلی مقایسه و شناسه‌های URL صفحه را از کار نمی‌اندازد', () => {
  const core = read('src/client/ad1368115c7c3ae4.js');
  const catalog = read('src/client/680f87f2ec7473c2.js');
  const admin = read('src/client/93a41de00e82f453.js');
  assert.match(core, /function readStoredIdList/);
  assert.doesNotMatch(catalog, /JSON\.parse\(localStorage\.getItem\('compare'/);
  assert.doesNotMatch(admin, /JSON\.parse\(localStorage\.getItem\('compare'/);
  assert.match(catalog, /encodeURIComponent\(slug\)/);
  assert.match(catalog, /const supportedFields = new Set/);
  assert.match(admin, /encodeURIComponent\(ids\.join\(','\)\)/);
  assert.match(admin, /encodeURIComponent\(id\) \+ '\/invoice'/);
});

test('لایه پولیش ظاهری نهایی برای صفحات اصلی و پنجره‌های کوچک بارگذاری می‌شود', () => {
  const assets = read('src/services/assetPipeline.js');
  const polish = read('src/styles/d4f1c9a7e625308b.css');

  assert.match(assets, /d4f1c9a7e625308b\.css/);
  [
    '.account-shell-page',
    '.admin-shell-page',
    '.catalog-page',
    'main[data-page="product"]',
    '.support-page',
    '.pretty-confirm',
    '.auth-flow-card',
    '.mfa-wizard-card',
    '.product-finder-modal',
    '.order-detail-modal',
    '.jalali-calendar-pop',
    '.toast'
  ].forEach((selector) => assert.ok(polish.includes(selector), `missing visual polish for ${selector}`));
  assert.match(polish, /html\[data-theme="ocean"\][\s\S]*--cv-ink:/);
  assert.match(polish, /html\[data-theme="plum"\][\s\S]*--cv-muted:/);
  assert.match(polish, /--ch-primary:\s*var\(--cv-brand\)/);
  assert.match(polish, /\.table-actions[\s\S]*display:\s*flex/);
  assert.match(polish, /\.ticket-closure-notice/);
  assert.match(polish, /\.admin-ticket-list-panel/);
  assert.match(polish, /prefers-reduced-motion/);
  // one shared switch now: the mobile layer keys off the single breakpoint
  assert.match(polish, /@media \(max-width: 1024px\)/);
});

test('محتوای کاربر در نظرات و پرسش‌ها، تیکت‌ها و مقایسه قبل از درج در HTML خنثی می‌شود', () => {
  const admin = read('src/client/93a41de00e82f453.js');
  const renderer = read('src/services/frontendRenderer.js');
  assert.match(renderer, /richText\(entry\.message \|\| ''\)/);
  assert.match(renderer, /escapeHtml\(author\.displayName/);
  assert.match(admin, /escapeHtml\(selected\.subject\)/);
  assert.match(admin, /escapeHtml\(p\.title\)/);
  assert.match(admin, /escapeHtml\(specValue\(p, key\)\)/);
});
