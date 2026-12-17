const express = require('express');
const session = require('express-session');
const MongoStore = require('connect-mongo');
const helmet = require('helmet');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const mongoSanitize = require('express-mongo-sanitize');
const path = require('path');
const crypto = require('crypto');
const packageJson = require('./package.json');

const env = require('./src/config/env');
const { connectDatabase, disconnectDatabase, databaseStatus } = require('./src/config/database');
const logger = require('./src/utils/logger');
const apiRoutes = require('./src/routes/api');
const { notFound, errorHandler } = require('./src/middlewares/errorHandler');
const { StoreSetting, AnalyticsEvent, User, Product, SupportTicket } = require('./src/models');
const { upsertAdminFromEnv, upsertSecondaryAdminFromEnv } = require('./src/services/adminBootstrap');
const { analyticsMiddleware } = require('./src/services/analytics');
const { shellRoutes, renderPageShell } = require('./src/services/pageShell');
const { renderGrowthDashboard, renderUtmStudio } = require('./src/services/growthDashboard');
const { isIndexablePath, robotsTxt, sitemapXml } = require('./src/services/seo');
const { renderCssChunk, renderJsChunk, renderScriptLoader, assetManifest, assetFingerprint } = require('./src/services/assetPipeline');
const compression = require('compression');
const { webManifest, offlinePage, offlineContentSecurityPolicy, serviceWorkerSource } = require('./src/services/pwa');
const { csrfSynchronisedProtection } = require('./src/security/csrf');
const { isAllowedOrigin } = require('./src/security/policy');
const { connectRateLimitStore, closeRateLimitStore, rateLimitStoreStatus } = require('./src/security/rateLimitStore');
const { startCartRecovery } = require('./src/services/cartRecovery');
const { productionWarnings } = require('./src/config/productionReadiness');
const { attachTicketSocket } = require('./src/services/ticketSocket');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', env.trustProxyHops);

const deploymentVersion = process.env.RUNFLARE_GIT_COMMIT || process.env.SOURCE_VERSION || process.env.GIT_COMMIT
  || crypto.createHash('sha256').update(assetFingerprint()).digest('hex').slice(0, 12);
app.locals.version = `${packageJson.version}-${deploymentVersion}`;

async function requireVerifiedAdminPage(req, res, next) {
  res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  // A real, server-rendered 403 -- not a bare text body.
  //
  // This used to answer `res.status(403).type('text').send('refused to
  // connect')`, which arrived in the browser looking exactly like a network
  // failure: no page, no explanation, and nothing to tell a locked-out admin
  // from a genuinely broken host. The status code was always correct; what was
  // missing was a response a person could read. 403 is the right code here
  // (the request was understood and is being refused), and it is the same code
  // requireRole already returns for an authenticated-but-wrong-role API call,
  // so the page and the API now agree. The page itself is public/403.html,
  // built from the same template and palette as the 404 page.
  const refuse = () => {
    if (!req.accepts('html')) return res.status(403).json({ message: 'دسترسی شما به این بخش مجاز نیست' });
    return res.status(403).sendFile(path.join(__dirname, 'public', '403.html'));
  };
  try {
    const sessionUser = req.session?.user;
    if (!sessionUser?.id || sessionUser.role !== 'admin') return refuse();
    const admin = await User.findOne({
      _id: sessionUser.id,
      role: 'admin',
      status: 'active',
      deletedAt: { $exists: false },
      'activeSessions.sessionId': req.sessionID
    }).select('twoFactor.enabled twoFactor.method twoFactor.exempt');
    if (!admin) return refuse();
    const mfaExempt = Boolean(admin.twoFactor?.exempt);
    const mfaEnabled = Boolean(admin.twoFactor?.enabled && admin.twoFactor?.method === 'totp');
    if (env.enforceAdminMfa && !mfaExempt && (!mfaEnabled || !req.session.mfaVerifiedAt)) return refuse();
    req.session.user = { ...sessionUser, role: 'admin', mfaEnabled, mfaExempt };
    return next();
  } catch (error) {
    return next(error);
  }
}

function escapeMaintenanceHtml(value = '') {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

function renderMaintenancePage(message) {
  const safeMessage = escapeMaintenanceHtml(message || 'فروشگاه برای چند دقیقه در حال به‌روزرسانی است. خیلی زود برمی‌گردیم.');
  return `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>در حال به‌روزرسانی | چویل</title><style>*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;font-family:Tahoma,Arial,sans-serif;color:#10251f;background:radial-gradient(circle at 12% 12%,#c9f7e7 0 12%,transparent 34%),radial-gradient(circle at 88% 5%,#dff8ff 0 13%,transparent 34%),linear-gradient(145deg,#f7fffb,#edf8f4)}.maintenance-card{width:min(720px,100%);padding:clamp(30px,7vw,68px);border:1px solid #d8eee6;border-radius:34px;background:#ffffffeb;box-shadow:0 32px 100px #063d3124;text-align:center;backdrop-filter:blur(18px)}.brand{display:inline-block;margin-bottom:18px;color:#0a7357;font-size:1.35rem;font-weight:900}.eyebrow{display:block;color:#0f8061;font-size:.85rem;font-weight:900}.maintenance-card h1{max-width:590px;margin:12px auto;font-size:clamp(1.7rem,5vw,3rem);line-height:1.7;letter-spacing:-1px}.pulse{display:flex;justify-content:center;gap:7px;margin:26px 0 0}.pulse i{width:9px;height:9px;border-radius:50%;background:#0f8061;animation:pulse 1.2s infinite}.pulse i:nth-child(2){animation-delay:.18s}.pulse i:nth-child(3){animation-delay:.36s}@keyframes pulse{0%,80%,100%{opacity:.25;transform:scale(.75)}40%{opacity:1;transform:scale(1.12)}}</style></head><body><main class="maintenance-card"><div class="brand">چویل</div><span class="eyebrow">در حال به‌روزرسانی</span><h1>${safeMessage}</h1><div class="pulse" aria-label="در حال به‌روزرسانی"><i></i><i></i><i></i></div></main></body></html>`;
}


// Nothing was compressed before this: a cold load shipped ~812 KB of raw CSS,
// JS, HTML and JSON. Text assets compress ~80%, which is the single largest
// win available here. Placed first so it wraps every downstream response.
app.use(compression({
  threshold: 512,
  filter(req, res) {
    if (req.headers['x-no-compression']) return false;
    // Fonts, images and the icon set are already compressed formats.
    const type = String(res.getHeader('Content-Type') || '');
    if (/^(image|video|audio)\/|font\/|\/octet-stream/.test(type)) return false;
    return compression.filter(req, res);
  }
}));

app.use((req, res, next) => {
  req.id = crypto.randomUUID();
  res.setHeader('X-Request-ID', req.id);
  res.setHeader('X-Chavill-Version', app.locals.version);
  const startedAt = Date.now();
  res.on('finish', () => logger.info('request', { requestId: req.id, method: req.method, path: req.path, status: res.statusCode, durationMs: Date.now() - startedAt }));
  next();
});
app.use((req, res, next) => {
  res.locals.cspNonce = crypto.randomBytes(18).toString('base64');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(self)');
  const originalSend = res.send;
  res.send = function sendWithNonce(body) {
    const contentType = String(res.getHeader('Content-Type') || '');
    const securedBody = typeof body === 'string' && contentType.includes('text/html')
      ? body.replace(/<script(?![^>]*\bnonce=)([^>]*)>/gi, `<script nonce="${res.locals.cspNonce}"$1>`)
      : body;
    return originalSend.call(this, securedBody);
  };
  next();
});
app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      'default-src': ["'self'"],
      'script-src': ["'self'", (req, res) => `'nonce-${res.locals.cspNonce}'`],
      // Vazirmatn is self-hosted under /fonts, so no third-party font or style
      // origin is needed any more.
      'style-src': ["'self'", "'unsafe-inline'"],
      'font-src': ["'self'"],
      // trustseal.enamad.ir serves the Enamad trust badge image rendered in the footer.
      'img-src': ["'self'", 'data:', 'blob:', 'https://trustseal.enamad.ir'],
      'connect-src': ["'self'"],
      'frame-src': ["'self'", 'blob:'],
      'object-src': ["'none'"],
      'base-uri': ["'self'"],
      // Enamad verifies the seal by loading this site in an iframe on their side.
      // Kept as a narrow allowlist rather than opening it up: everything except
      // ourselves and Enamad is still refused framing.
      'frame-ancestors': ["'self'", 'https://*.enamad.ir', 'https://enamad.ir'],
      // PWA: the service worker and the web app manifest are same-origin.
      'worker-src': ["'self'"],
      'manifest-src': ["'self'"]
    }
  },
  crossOriginResourcePolicy: { policy: 'same-site' },
  // X-Frame-Options has no allowlist syntax, so leaving it on would send DENY
  // and override the frame-ancestors allowlist above in browsers that honour it.
  // CSP frame-ancestors is the directive that should decide this.
  frameguard: false,
  strictTransportSecurity: env.isProduction ? { maxAge: 15552000 } : false
}));
app.use(cors({
  origin(origin, callback) {
    if (isAllowedOrigin(origin, env.corsOrigins, !env.isProduction)) return callback(null, true);
    return callback(null, false);
  },
  credentials: true,
  methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'CSRF-Token', 'X-CSRF-Token', 'X-Ticket-Token', 'Idempotency-Key'],
  exposedHeaders: ['X-Request-ID', 'RateLimit', 'RateLimit-Policy', 'Retry-After']
}));
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));
app.use(cookieParser());
app.use(mongoSanitize({ replaceWith: '_' }));
const sessionMiddleware = session({
  name: env.sessionCookieName,
  secret: env.sessionSecret,
  resave: false,
  saveUninitialized: false,
  store: MongoStore.create({ mongoUrl: env.mongoUri, ttl: 30 * 24 * 60 * 60 }),
  cookie: { httpOnly: true, secure: env.isProduction, sameSite: env.sessionCookieSameSite, path: '/' }
});
app.use(sessionMiddleware);
app.use(analyticsMiddleware(AnalyticsEvent));



app.use(csrfSynchronisedProtection);


app.use(async (req, res, next) => {
  const alwaysAvailable = new Set(['/health', '/ready', '/favicon.ico', '/favicon.svg', '/robots.txt', '/sitemap.xml', '/login', '/api/csrf', '/api/me', '/api/version', '/api/auth/login', '/api/auth/mfa/verify', '/api/auth/forgot-password', '/api/auth/reset-password', '/api/auth/logout', '/payment/callback', '/api/payment/callback']);
  if (alwaysAvailable.has(req.path) || req.path.startsWith('/css') || req.path.startsWith('/js') || req.path.startsWith('/assets')) return next();
  try {
    const setting = await StoreSetting.findOne({ key: 'maintenance', public: true }).lean();
    if (setting?.value?.enabled === true && req.session?.user?.role !== 'admin') {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Retry-After', '900');
      if (!req.path.startsWith('/api') && req.accepts('html')) {
        res.setHeader('X-Chavill-Maintenance', '1');
        res.setHeader('X-Robots-Tag', 'noindex, nofollow');
        return res.status(200).type('html').send(renderMaintenancePage(setting.value.message));
      }
      return res.status(503).json({ maintenance: true, message: setting.value.message || 'فروشگاه در حال به‌روزرسانی است؛ لطفاً کمی بعد مراجعه کنید' });
    }
  } catch {}
  next();
});

app.get('/health', (req, res) => res.json({ status: 'ok' }));
app.get('/ready', (req, res) => {
  if (!env.healthcheckToken || req.get('X-Health-Token') !== env.healthcheckToken) return res.status(404).end();
  const database = databaseStatus();
  const rateLimitStore = rateLimitStoreStatus();
  const ready = database === 'connected' && (!env.requireSharedRateLimit || rateLimitStore === 'redis');
  return res.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'not-ready', database, rateLimitStore });
});
app.get('/favicon.ico', (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=604800');
  return res.type('image/svg+xml').sendFile(path.join(__dirname, 'public', 'favicon.svg'));
});

app.get('/robots.txt', (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=3600');
  return res.type('text/plain').send(robotsTxt());
});

app.get('/sitemap.xml', async (req, res, next) => {
  try {
    const products = await Product.find({
      status: 'active',
      deletedAt: { $exists: false },
      $or: [{ publishAt: { $exists: false } }, { publishAt: { $lte: new Date() } }]
    }).select('slug title thumbnail gallery updatedAt').sort('-updatedAt').limit(45000).lean();
    res.setHeader('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400');
    return res.type('application/xml').send(sitemapXml(products));
  } catch (error) {
    logger.warn('sitemap products unavailable', { error: error.message });
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.type('application/xml').send(sitemapXml());
  }
});

app.get('/analytics.html', requireVerifiedAdminPage, (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.type('html').send(renderGrowthDashboard());
  /* Previous inline dashboard retained below only as unreachable source during migration. */
  return;
  res.type('html').send(`<!doctype html>
<html lang="fa" dir="rtl">
<head>
  <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Analytics UTM | چویل</title>
  <style>
    :root{--green:#0b6b52;--green2:#0f8f70;--mint:#22d3aa;--cyan:#67e8f9;--ink:#10251f;--muted:#64748b;--soft:#f3fbf7;--line:#d8eee6;--gold:#fbbf24;--rose:#fb7185;--violet:#8b5cf6;--shadow:0 26px 80px #063d3120}*{box-sizing:border-box}body{font-family:Tahoma,Arial,sans-serif;background:radial-gradient(circle at 12% 10%,#ccfbf1 0 18%,transparent 34%),radial-gradient(circle at 88% 4%,#dcfce7 0 16%,transparent 32%),linear-gradient(135deg,#f8fffc,#eefaf5 52%,#e6f7f1);color:var(--ink);margin:0;min-height:100vh}.wrap{max-width:1480px;margin:auto;padding:28px}.hero,.card{background:rgba(255,255,255,.82);border:1px solid rgba(216,238,230,.9);border-radius:32px;box-shadow:var(--shadow);padding:24px;margin:16px 0;backdrop-filter:blur(18px)}.hero{display:grid;grid-template-columns:1.35fr .65fr;gap:22px;background:linear-gradient(135deg,#052e25,#0b6b52 48%,#14b8a6);color:white;overflow:hidden;position:relative;min-height:330px}.hero:before{content:"";position:absolute;inset:-80px auto auto -80px;width:280px;height:280px;border-radius:50%;background:radial-gradient(circle,#ffffff42,transparent 67%)}.hero:after{content:"";position:absolute;inset:auto -110px -120px auto;width:390px;height:390px;border-radius:50%;background:linear-gradient(135deg,#ffffff30,#67e8f940)}.hero>*{position:relative;z-index:1}.hero h1{font-size:clamp(2rem,4.6vw,4.1rem);line-height:1.22;margin:0 0 12px}.hero p{font-size:1.02rem;line-height:2;max-width:840px}.hero-kicker{display:inline-flex;gap:8px;align-items:center;background:#ffffff24;border:1px solid #ffffff35;border-radius:999px;padding:8px 12px;margin-bottom:14px}.toolbar{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-top:18px}.toolbar label,.toolbar input{background:#ffffffef;color:#0f3d32;border:1px solid #ffffff70;border-radius:18px;padding:12px 14px}.toolbar select{border:0;background:transparent;color:#0f3d32;outline:0}.toolbar input{min-width:min(360px,100%)}.utm-focus{background:linear-gradient(180deg,#ffffff24,#ffffff12);border-color:#ffffff40;color:white}.utm-list{display:grid;gap:10px;margin-top:16px}.utm-chip{display:flex;justify-content:space-between;gap:12px;align-items:center;padding:12px;border-radius:18px;background:#ffffff20;border:1px solid #ffffff32}.utm-chip b{direction:ltr}.utm-chip span{opacity:.82}.utm-chip:hover{transform:translateY(-2px);background:#ffffff2e}.dashboard-ribbon{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px;margin:16px 0}.ribbon-card{position:relative;overflow:hidden;border:1px solid #d8eee6;border-radius:26px;padding:18px;background:linear-gradient(135deg,#ffffff,#f0fdfa);box-shadow:0 18px 48px #063d3112}.ribbon-card:before{content:attr(data-icon);position:absolute;inset:auto 10px -18px auto;font-size:4.6rem;opacity:.12}.ribbon-card b{display:block;direction:ltr;font-size:1.05rem;color:#075f4a}.ribbon-card small{color:#64748b;line-height:1.8}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:16px}.metric{position:relative;overflow:hidden;isolation:isolate}.metric b{font-size:2.35rem;display:block;margin:6px 0}.metric small{color:var(--muted)}.metric:before{content:"";position:absolute;inset:auto -38px -52px auto;width:140px;height:140px;border-radius:50%;background:linear-gradient(135deg,#a7f3d0,#67e8f9);opacity:.46;z-index:-1}.metric:after{content:"";position:absolute;inset:0 auto 0 0;width:7px;background:linear-gradient(var(--mint),var(--green))}.table{width:100%;border-collapse:separate;border-spacing:0 8px;min-width:560px}.table td,.table th{padding:12px;text-align:right;vertical-align:middle}.table th{color:#64748b;font-weight:700}.table tbody tr{background:#f8fffc}.table tbody td:first-child{border-radius:0 16px 16px 0}.table tbody td:last-child{border-radius:16px 0 0 16px}.scroll{max-height:430px;overflow:auto}.bar{height:11px;border-radius:999px;background:#d1fae5;min-width:110px;overflow:hidden}.bar span{display:block;height:100%;border-radius:999px;background:linear-gradient(90deg,var(--green),var(--mint),var(--cyan))}.muted{color:var(--muted)}.pill{display:inline-flex;align-items:center;padding:7px 11px;background:#e7fff7;border:1px solid #bbf7d0;border-radius:999px;margin:3px;color:#064e3b}.section-title{display:flex;align-items:center;justify-content:space-between;gap:10px}.section-title h2{margin:.2rem 0}.insights{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:14px}.insight{border:1px solid #bbf7d0;background:linear-gradient(135deg,#f0fdf4,#ecfeff);border-radius:24px;padding:16px}.insight h3{font-size:1.45rem;margin:.55rem 0}.heat{display:grid;grid-template-columns:repeat(24,minmax(22px,1fr));gap:6px;direction:ltr}.heat span{height:38px;border-radius:13px;background:linear-gradient(180deg,#a7f3d0,#d1fae5);display:grid;place-items:center;font-size:.72rem;color:#064e3b}.empty{padding:28px;text-align:center;color:#64748b;background:#f8fffc;border-radius:20px}.featured{grid-column:span 2}.recent td:first-child{white-space:nowrap}.danger{color:#ef4444}@media(max-width:900px){.hero{grid-template-columns:1fr}.featured{grid-column:span 1}.wrap{padding:14px}.table{min-width:680px}.heat{grid-template-columns:repeat(12,1fr)}}
  </style>
</head>
<body><main class="wrap"><section class="hero"><div><h1>داشبورد Analytics و UTM چویل</h1><p>مرکز فرمان رشد چویل با تمرکز روی ۵ UTM اصلی و کاربردی: مبدا، رسانه، کمپین، کلمه کلیدی و محتوای تبلیغ؛ همراه با کلیک‌ها، مسیرها، دستگاه‌ها و ساعت‌های داغ برای تصمیم‌گیری سریع‌تر.</p><div class="toolbar"><label>بازه: <select id="days"><option value="7">۷ روز</option><option value="30" selected>۳۰ روز</option><option value="90">۹۰ روز</option><option value="180">۱۸۰ روز</option></select></label><input id="filter" placeholder="فیلتر سریع جدول‌ها..."></div></div><div class="card utm-focus"><span class="hero-kicker">۵ UTM اصلی</span><h2>پارامترهای پیشنهادی برای همه کمپین‌ها</h2><div class="utm-list"><div class="utm-chip"><b>utm_source</b><span>مبدا ترافیک</span></div><div class="utm-chip"><b>utm_medium</b><span>نوع رسانه</span></div><div class="utm-chip"><b>utm_campaign</b><span>نام کمپین</span></div><div class="utm-chip"><b>utm_term</b><span>کلمه/سگمنت</span></div><div class="utm-chip"><b>utm_content</b><span>نسخه محتوا</span></div></div></div></section><div id="analytics">در حال بارگذاری...</div></main><script>
const fmt=(n)=>Number(n||0).toLocaleString('fa-IR');
const safe=(v)=>String(v??'—').replace(/[<>&"']/g,(c)=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'}[c]));
const sum=(items=[])=>items.reduce((a,i)=>a+Number(i.views||0),0);
function row(item,max){const name=safe(item.name||item.date||'—');return '<tr><td title="'+name+'">'+name+'</td><td>'+fmt(item.views)+'</td><td>'+fmt(item.visitors||0)+'</td><td><div class="bar"><span style="width:'+Math.max(4,((item.views||0)/(max||1))*100)+'%"></span></div></td></tr>'}
function table(title,items=[],hint=''){const f=(document.getElementById('filter')?.value||'').trim().toLowerCase();const list=(items||[]).filter(i=>!f||String(i.name||i.date||'').toLowerCase().includes(f));const max=Math.max(1,...list.map(i=>i.views||0));return '<section class="card scroll"><div class="section-title"><h2>'+title+'</h2><span class="pill">'+fmt(sum(list))+' رخداد</span></div>'+(hint?'<p class="muted">'+hint+'</p>':'')+(list.length?'<table class="table"><thead><tr><th>عنوان</th><th>رخداد</th><th>بازدیدکننده</th><th>سهم</th></tr></thead><tbody>'+list.map(i=>row(i,max)).join('')+'</tbody></table>':'<div class="empty">هنوز داده‌ای ثبت نشده است.</div>')+'</section>'}
function insight(title,value,desc){return '<div class="insight"><b>'+title+'</b><h3>'+value+'</h3><p class="muted">'+desc+'</p></div>'}
function heat(hours=[]){const max=Math.max(1,...hours.map(h=>h.views||0));const map=new Map(hours.map(h=>[Number(h.name),h.views]));return '<section class="card"><h2>نقشه ساعت‌های داغ</h2><div class="heat">'+Array.from({length:24},(_,h)=>'<span style="opacity:'+Math.max(.25,(map.get(h)||0)/max)+'" title="'+h+':00 - '+fmt(map.get(h)||0)+'">'+h+'</span>').join('')+'</div></section>'}
async function load(){const days=document.getElementById('days').value;const r=await fetch('/api/admin/analytics?days='+days+'&_='+Date.now(),{credentials:'include',cache:'no-store'}); if(!r.ok){document.getElementById('analytics').innerHTML='<section class="card">دسترسی مجاز نیست.</section>';return;} const d=await r.json(); const t=d.totals||{}; const bestCampaign=(d.campaigns||[]).find(x=>x.name&&x.name!=='none')||{}; const bestSource=(d.sources||[])[0]||{}; const ctr=t.views?(((t.clicks||0)/t.views)*100).toFixed(1):0; document.getElementById('analytics').innerHTML='<section class="dashboard-ribbon"><div class="ribbon-card" data-icon="🎯"><b>utm_source</b><small>مبدا دقیق کاربر مثل Instagram یا Google</small></div><div class="ribbon-card" data-icon="📣"><b>utm_medium</b><small>نوع کانال مثل cpc، social یا sms</small></div><div class="ribbon-card" data-icon="🚀"><b>utm_campaign</b><small>نام کمپین قابل گزارش‌گیری</small></div><div class="ribbon-card" data-icon="🔎"><b>utm_term</b><small>کلمه کلیدی یا سگمنت مخاطب</small></div><div class="ribbon-card" data-icon="🧩"><b>utm_content</b><small>نسخه بنر، متن یا CTA</small></div></section><section class="grid"><div class="card metric"><span>کل رخدادها</span><b>'+fmt(t.views)+'</b><small>بازدید + کلیک ثبت‌شده</small></div><div class="card metric"><span>بازدیدکننده/سشن</span><b>'+fmt(t.visitors)+'</b><small>شناسه سشن یکتا</small></div><div class="card metric"><span>کلیک‌های کمپین</span><b>'+fmt(t.clicks)+'</b><small>CTR تقریبی: '+ctr+'٪</small></div><div class="card metric"><span>ورودی کمپین‌دار</span><b>'+fmt(t.campaignVisits)+'</b><small>pageviewهای دارای campaign</small></div><div class="card metric"><span>کاربران واردشده</span><b>'+fmt(t.signedUsers)+'</b><small>رخدادهای دارای user</small></div></section><section class="card"><h2>بینش سریع مدیریتی</h2><div class="insights">'+insight('بهترین کمپین',safe(bestCampaign.name||'—'),fmt(bestCampaign.views||0)+' رخداد در بازه انتخابی')+insight('قوی‌ترین مبدا',safe(bestSource.name||'—'),fmt(bestSource.views||0)+' رخداد ثبت‌شده')+insight('سلامت قیف',ctr+'٪', 'نسبت کلیک‌های قابل ردیابی به کل رخدادها')+insight('پیشنهاد اقدام','A/B Content','برای UTM Contentهای برتر بودجه بیشتر و برای نسخه‌های ضعیف تست متن/بنر اجرا کن')+'</div></section>'+heat(d.hourly)+ '<section class="grid">'+table('UTM Source / مبدا',d.sources,'مثلاً google، instagram، digikala، divar')+table('UTM Medium / نوع رسانه',d.mediums,'cpc، social، banner، referral، sms')+table('UTM Campaign / نام کمپین',d.campaigns,'مقایسه مستقیم موفقیت کمپین‌ها')+table('UTM Term / کلمه یا سگمنت',d.terms,'برای سرچ و سگمنت‌های تبلیغاتی')+table('UTM Content / محتوای تبلیغ',d.contents,'تشخیص متن، بنر یا CTA بهتر')+table('Landing Pageها',d.landingPages,'اولین صفحه ورود کمپین')+table('صفحات پربازدید',d.pages)+table('Referrerها',d.referrers)+table('ترکیب جهت کلیک‌ها',d.clickDirections)+table('کلیک خروجی تبلیغات از سایت',d.outboundClicks)+table('دانلودها و فایل‌ها',d.downloadClicks)+table('کمپین‌های داخلی به محصولات/صفحات',d.internalCampaignClicks)+table('کلیک بر اساس کمپین',d.campaignClicks)+table('دستگاه‌ها',d.devices)+table('مرورگرها',d.browsers)+table('سیستم‌عامل‌ها',d.operatingSystems)+'</section><section class="card scroll recent"><div class="section-title"><h2>آخرین رخدادها</h2><span class="pill">آخرین بروزرسانی: '+new Date().toLocaleTimeString('fa-IR')+'</span></div><table class="table"><tbody>'+d.recent.map(e=>'<tr><td>'+new Date(e.createdAt).toLocaleString('fa-IR')+'</td><td>'+safe(e.path)+'</td><td><span class="pill">'+safe(e.source)+'</span><span class="pill">'+safe(e.medium)+'</span><span class="pill">'+safe(e.campaign)+'</span></td><td>'+safe(e.device)+' / '+safe(e.browser)+'</td></tr>').join('')+'</tbody></table></section>';}
days.onchange=load; filter.oninput=load; load(); setInterval(load,60000);
</script></body></html>`);
});


app.get('/utm-builder.html', requireVerifiedAdminPage, (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.type('html').send(renderUtmStudio(`${req.protocol}://${req.get('host')}`));
  return;
  res.type('html').send(`<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>UTM Link Builder | چویل</title><style>
:root{--green:#0b6b52;--mint:#22d3aa;--ink:#10251f;--muted:#64748b;--line:#d8eee6}*{box-sizing:border-box}body{margin:0;min-height:100vh;font-family:Tahoma,Arial,sans-serif;color:var(--ink);background:radial-gradient(circle at 15% 10%,#ccfbf1 0 18%,transparent 35%),radial-gradient(circle at 88% 0,#dcfce7 0 18%,transparent 34%),linear-gradient(135deg,#f8fffc,#edf8f3)}.wrap{max-width:1180px;margin:auto;padding:28px}.hero,.card{border:1px solid var(--line);border-radius:34px;background:#ffffffd9;box-shadow:0 26px 80px #063d3118;padding:24px;backdrop-filter:blur(16px)}.hero{display:grid;grid-template-columns:1fr .75fr;gap:18px;background:linear-gradient(135deg,#052e25,#0b6b52 55%,#14b8a6);color:white;overflow:hidden;position:relative}.hero:after{content:"🔗";position:absolute;left:34px;bottom:-18px;font-size:8rem;opacity:.14}.hero h1{font-size:clamp(2rem,4vw,3.6rem);margin:0 0 10px}.hero p{line-height:2}.badge{display:inline-flex;border:1px solid #ffffff42;background:#ffffff24;border-radius:999px;padding:8px 12px}.builder{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:18px}.field{display:grid;gap:8px}.field.full,.result{grid-column:1/-1}.field label{font-weight:800}.field input,.field select,.field textarea{width:100%;border:1px solid #d8eee6;border-radius:18px;padding:14px 16px;font:inherit;direction:ltr;background:#fbfffd;color:#10251f;outline:0}.field input:focus,.field select:focus{border-color:#22d3aa;box-shadow:0 0 0 4px #2dd4bf24}.actions{display:flex;gap:10px;flex-wrap:wrap}.btn{border:0;border-radius:18px;padding:13px 18px;font:inherit;font-weight:800;cursor:pointer;background:linear-gradient(135deg,#0b6b52,#22d3aa);color:white}.btn.secondary{background:#e7fff7;color:#064e3b}.result textarea{min-height:116px;resize:vertical;background:linear-gradient(135deg,#f0fdfa,#fff)}.hint-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;margin-top:14px}.hint{border:1px solid #d8eee6;border-radius:20px;padding:13px;background:#f8fffc}.hint b{direction:ltr;display:block;color:#075f4a}.muted{color:var(--muted)}@media(max-width:760px){.hero,.builder{grid-template-columns:1fr}.wrap{padding:14px}}</style></head><body><main class="wrap"><section class="hero"><div><span class="badge">صفحه مخفی ادمین</span><h1>لینک‌ساز UTM چویل</h1><p>یک لینک کامل، تمیز و قابل کپی بساز تا کاربر را از سایت یا کانال مبدا به چویل هدایت کنی و همه اطلاعات مهم کمپین ثبت شود.</p></div><div class="card" style="background:#ffffff20;color:white;border-color:#ffffff40"><h2>۵ پارامتر اصلی</h2><p>source، medium، campaign، term و content برای گزارش‌گیری استاندارد و سریع.</p></div></section><section class="card"><form class="builder" id="builder"><div class="field full"><label>آدرس مقصد در چویل</label><input name="url" value="${req.protocol}://${req.get('host')}/products" placeholder="https://chavilperfume.com/products" required></div><div class="field"><label>utm_source</label><input name="utm_source" placeholder="instagram / google / divar" required></div><div class="field"><label>utm_medium</label><input name="utm_medium" placeholder="social / cpc / banner / sms" required></div><div class="field"><label>utm_campaign</label><input name="utm_campaign" placeholder="summer_1405" required></div><div class="field"><label>utm_term</label><input name="utm_term" placeholder="vip-users یا keyword"></div><div class="field full"><label>utm_content</label><input name="utm_content" placeholder="story_video_a یا header_banner"></div><div class="actions full"><button class="btn" type="submit">ساخت لینک تمیز</button><button class="btn secondary" type="button" id="copy">کپی لینک</button><button class="btn secondary" type="reset">پاک کردن</button></div><div class="field result"><label>لینک آماده استفاده</label><textarea id="result" dir="ltr" readonly placeholder="بعد از تکمیل فرم، لینک اینجا ساخته می‌شود"></textarea></div></form><div class="hint-grid"><div class="hint"><b>utm_source</b><span class="muted">کاربر از کجا آمده؟</span></div><div class="hint"><b>utm_medium</b><span class="muted">با چه نوع رسانه‌ای؟</span></div><div class="hint"><b>utm_campaign</b><span class="muted">کدام کمپین؟</span></div><div class="hint"><b>utm_term</b><span class="muted">کدام کلمه یا سگمنت؟</span></div><div class="hint"><b>utm_content</b><span class="muted">کدام نسخه تبلیغ؟</span></div></div></section></main><script>const form=document.getElementById('builder'),out=document.getElementById('result');function build(){const data=new FormData(form);let url=new URL(data.get('url'),location.origin);['utm_source','utm_medium','utm_campaign','utm_term','utm_content'].forEach(k=>{const v=(data.get(k)||'').trim();if(v)url.searchParams.set(k,v)});out.value=url.toString();return out.value}form.addEventListener('submit',e=>{e.preventDefault();build()});form.addEventListener('input',()=>{if(form.url.value)build()});copy.onclick=async()=>{const link=out.value||build();await navigator.clipboard.writeText(link);copy.textContent='کپی شد ✓';setTimeout(()=>copy.textContent='کپی لینک',1400)};build();</script></body></html>`);
});

app.use((req, res, next) => {
  if ((req.method === 'GET' || req.method === 'HEAD') && req.path.endsWith('.html')) {
    const cleanPath = req.path.slice(0, -5) || '/';
    return res.redirect(301, cleanPath + (req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : ''));
  }
  next();
});
app.use('/api', apiRoutes);
app.get('/payment/callback', (req, res, next) => apiRoutes(req, res, next));
function setChunkCacheHeaders(req, res) {
  if (req.query.v) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  else res.setHeader('Cache-Control', 'no-cache, must-revalidate');
  res.setHeader('ETag', `W/\"${assetFingerprint()}\"`);
}

app.get('/assets/css/:file', (req, res) => {
  const css = renderCssChunk(req.params.file, app.locals.version);
  if (css === null) return res.status(404).end();
  setChunkCacheHeaders(req, res);
  return res.type('css').send(css);
});
app.get('/assets/js/:file', (req, res) => {
  const js = renderJsChunk(req.params.file, app.locals.version);
  if (js === null) return res.status(404).end();
  setChunkCacheHeaders(req, res);
  return res.type('js').send(js);
});
app.get('/assets/manifest.json', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, must-revalidate');
  res.json(assetManifest(app.locals.version));
});

// PWA. Kept separate from /assets/manifest.json above, which describes the
// backend-owned asset chunks and is unrelated to the web app manifest.
app.get('/manifest.webmanifest', (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.type('application/manifest+json').send(JSON.stringify(webManifest()));
});
app.get('/sw.js', (req, res) => {
  // Never cache the worker itself, and allow it to control the whole origin.
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.setHeader('Service-Worker-Allowed', '/');
  res.type('js').send(serviceWorkerSource(app.locals.version));
});
app.get('/offline', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, must-revalidate');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  // This page carries its own policy, replacing the site-wide one for this
  // document alone. The site's CSP authorises scripts by a per-request nonce,
  // which cannot work here: the service worker precaches this response and
  // replays it for days, so the nonce in the cached headers would long since
  // have stopped matching anything. The retry script is authorised by its
  // sha256 instead, which never goes stale. Everything else is narrower than
  // the site default, and inline handler attributes stay refused.
  res.setHeader('Content-Security-Policy', offlineContentSecurityPolicy());
  res.type('html').send(offlinePage());
});
app.get('/assets/app-loader.js', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, must-revalidate');
  res.type('js').send(renderScriptLoader({
    version: app.locals.version,
    page: req.query.page || ''
  }));
});
app.get('/product', async (req, res, next) => {
  const slug = String(req.query.slug || '').trim().normalize('NFC');
  if (!slug) {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    return res.type('html').send(renderPageShell(req.path, app.locals.version));
  }
  if (!/^[a-z0-9\u0600-\u06ff_-]{1,180}$/i.test(slug)) {
    return res.status(404).sendFile(path.join(__dirname, 'public', '404.html'));
  }
  try {
    const product = await Product.findOne({
      slug,
      status: 'active',
      deletedAt: { $exists: false },
      $or: [{ publishAt: { $exists: false } }, { publishAt: { $lte: new Date() } }]
    }).populate('category', 'title slug').populate('brand', 'title slug').lean();
    if (!product) return res.status(404).sendFile(path.join(__dirname, 'public', '404.html'));
    res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
    return res.type('html').send(renderPageShell(req.path, app.locals.version, { product }));
  } catch (error) {
    return next(error);
  }
});
// The homepage hero is rendered into the document rather than fetched by the
// client afterwards, so the first paint already shows the real campaign slider
// instead of a placeholder that is swapped out a moment later.
app.get('/', async (req, res, next) => {
  try {
    const campaigns = await apiRoutes.loadHomeHeroCampaigns();
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    return res.type('html').send(renderPageShell('/', app.locals.version, { campaigns }));
  } catch (error) {
    return next(error);
  }
});
app.get([...shellRoutes], (req, res) => {
  const html = renderPageShell(req.path, app.locals.version);
  if (!html) return res.status(404).end();
  if (!isIndexablePath(req.path)) res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.type('html').send(html);
});
app.get(env.adminPanelPath, requireVerifiedAdminPage, (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.type('html').send(renderPageShell(req.path, app.locals.version));
});
app.get('/admin', (req, res) => res.status(404).type('text').send('Not found'));
app.use(express.static(path.join(__dirname, 'public'), {
  extensions: ['html'],
  maxAge: env.isProduction ? '1d' : 0,
  setHeaders(res, filePath) {
    if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    if (filePath.endsWith('.js') || filePath.endsWith('.css')) res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    // Font filenames carry a content hash, so they can be held indefinitely.
    if (filePath.endsWith('.woff2')) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('X-Chavill-Version', app.locals.version);
  }
}));
app.use(notFound);
app.use(errorHandler);

if (require.main === module) {
  let httpServer;
  let ticketSocketServer;
  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info('graceful shutdown started', { signal });
    const forceExit = setTimeout(() => process.exit(1), 15000);
    forceExit.unref?.();
    if (ticketSocketServer) {
      await new Promise((resolve) => ticketSocketServer.close(resolve));
      ticketSocketServer = null;
    }
    if (httpServer?.listening) {
      await new Promise((resolve) => httpServer.close(resolve));
    }
    await Promise.allSettled([closeRateLimitStore(), disconnectDatabase()]);
    clearTimeout(forceExit);
    logger.info('graceful shutdown completed', { signal });
    process.exit(0);
  };
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
  for (const warning of productionWarnings(env)) logger.warn('production readiness warning', { warning });
  Promise.all([connectDatabase(), connectRateLimitStore()])
    .then(async () => {
      await upsertAdminFromEnv();
      await upsertSecondaryAdminFromEnv();
    })
    .then(() => {
      httpServer = app.listen(env.port, env.host, () => logger.info('چویل آماده اجرا است', { host: env.host, port: env.port, env: env.nodeEnv }));
      ticketSocketServer = attachTicketSocket(httpServer, sessionMiddleware, {
        SupportTicket,
        User,
        allowedOrigins: env.corsOrigins,
        allowDevelopmentOrigin: !env.isProduction
      });
      startCartRecovery();
      // Say plainly which optional features are live. Both push and the
      // shipping SMS are built to fail quiet, which means a missing key looks
      // exactly like a working feature that no one has triggered yet.
      require('./src/services/featureReadiness').reportFeatureReadiness(logger);
      apiRoutes.startPaymentReservationSweep?.();
      // Retires long-completed orders from the customer's own order list. It
      // only sets a flag; nothing is deleted.
      require('./src/services/orderArchive').startOrderArchiveSweep();
      return httpServer;
    })
    .catch((error) => {
      // The stack, not just the message: a boot that died on "Notification is
      // not defined" left nothing in the deploy log to point at the line.
      logger.error('startup failed', { error: error.message, stack: error.stack });
      process.exit(1);
    });
}

module.exports = app;
