const express = require('express');
const session = require('express-session');
const connectMongoModule = require('connect-mongo');
const MongoStore = connectMongoModule?.MongoStore || connectMongoModule?.default || connectMongoModule;
const helmet = require('helmet');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const mongoSanitize = require('express-mongo-sanitize');
const path = require('path');
const crypto = require('crypto');
const mongoose = require('mongoose');
const packageJson = require('./package.json');

const env = require('./src/config/env');
const { connectDatabase, disconnectDatabase, databaseStatus, getMongoClient } = require('./src/config/database');
const logger = require('./src/utils/logger');
const apiRoutes = require('./src/routes/api');
const { notFound, errorHandler } = require('./src/middlewares/errorHandler');
const { StoreSetting, AnalyticsEvent, User, Product, Category, SupportTicket } = require('./src/models');
const { upsertAdminFromEnv, upsertSecondaryAdminFromEnv } = require('./src/services/adminBootstrap');
const { analyticsMiddleware } = require('./src/services/analytics');
const { shellRoutes, renderPageShell } = require('./src/services/pageShell');
const frontendRenderer = require('./src/services/frontendRenderer');
const { renderGrowthDashboard, renderUtmStudio } = require('./src/services/growthDashboard');
const { isIndexablePath, robotsTxt, sitemapXml } = require('./src/services/seo');
const { renderCssChunk, renderJsChunk, renderScriptLoader, assetManifest, assetFingerprint } = require('./src/services/assetPipeline');
const { fontFaceCss, fontPreloadLinks } = require('./src/services/fonts');
const compression = require('compression');
const { webManifest, offlinePage, offlineContentSecurityPolicy, serviceWorkerSource } = require('./src/services/pwa');
const { csrfSynchronisedProtection } = require('./src/security/csrf');
const { isAllowedOrigin } = require('./src/security/policy');
const {
  computeDeviceHash,
  verifyAdminToken,
  issueAdminToken,
  inspectAndSanitizeInput
} = require('./src/security/deviceBinding');
const {
  securityBanMiddleware,
  recordAdminProbe,
  recordThreatPayload,
  sendBanResponse
} = require('./src/security/banEngine');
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
  res.setHeader('X-Frame-Options', 'DENY');
  const refuse = async () => {
    await recordAdminProbe(req).catch(() => {});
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
    }).select('activeSessions twoFactor.enabled twoFactor.method twoFactor.exempt');
    if (!admin) return refuse();

    const activeSession = (admin.activeSessions || []).find((entry) => entry.sessionId === req.sessionID);
    const requestDeviceHash = computeDeviceHash(req);
    const expectedDeviceHash = activeSession?.deviceHash || req.session.deviceHash || '';
    if (expectedDeviceHash && expectedDeviceHash !== requestDeviceHash) {
      await User.updateOne({ _id: admin._id }, { $pull: { activeSessions: { sessionId: req.sessionID } } }).catch(() => {});
      req.session.destroy(() => {});
      return refuse();
    }

    const tokenCheck = verifyAdminToken(req, {
      sessionId: req.sessionID,
      userId: sessionUser.id,
      deviceHash: expectedDeviceHash || requestDeviceHash
    });
    if (!tokenCheck.valid) return refuse();
    if (tokenCheck.shouldRotate) {
      issueAdminToken(res, { sessionId: req.sessionID, userId: sessionUser.id, deviceHash: expectedDeviceHash || requestDeviceHash });
    }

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
  return `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>در حال به‌روزرسانی | چویل</title>${fontPreloadLinks()}<style>${fontFaceCss()}*{box-sizing:border-box}html,body,h1,h2,h3,p,button,input,textarea,select,a{font-family:'Vazirmatn',Tahoma,Arial,sans-serif}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;color:#10251f;background:radial-gradient(circle at 12% 12%,#c9f7e7 0 12%,transparent 34%),radial-gradient(circle at 88% 5%,#dff8ff 0 13%,transparent 34%),linear-gradient(145deg,#f7fffb,#edf8f4)}.maintenance-card{width:min(720px,100%);padding:clamp(30px,7vw,68px);border:1px solid #d8eee6;border-radius:34px;background:#ffffffeb;box-shadow:0 32px 100px #063d3124;text-align:center;backdrop-filter:blur(18px)}.brand{display:inline-block;margin-bottom:18px;color:#0a7357;font-size:1.35rem;font-weight:900}.eyebrow{display:block;color:#0f8061;font-size:.85rem;font-weight:900}.maintenance-card h1{max-width:590px;margin:12px auto;font-size:clamp(1.7rem,5vw,3rem);line-height:1.7;letter-spacing:-.02em}.pulse{display:flex;justify-content:center;gap:7px;margin:26px 0 0}.pulse i{width:9px;height:9px;border-radius:50%;background:#0f8061;animation:pulse 1.2s infinite}.pulse i:nth-child(2){animation-delay:.18s}.pulse i:nth-child(3){animation-delay:.36s}@keyframes pulse{0%,80%,100%{opacity:.25;transform:scale(.75)}40%{opacity:1;transform:scale(1.12)}}</style></head><body><main class="maintenance-card"><div class="brand">چویل</div><span class="eyebrow">در حال به‌روزرسانی</span><h1>${safeMessage}</h1><div class="pulse" aria-label="در حال به‌روزرسانی"><i></i><i></i><i></i></div></main></body></html>`;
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
  const startedAt = Date.now();
  res.on('finish', () => logger.info('request', { requestId: req.id, method: req.method, path: req.path, status: res.statusCode, durationMs: Date.now() - startedAt }));
  next();
});
app.use((req, res, next) => {
  res.locals.cspNonce = crypto.randomBytes(18).toString('base64');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(self)');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.path.startsWith('/api') || req.path === env.adminPanelPath) {
    res.setHeader('X-Frame-Options', 'DENY');
  }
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
      'form-action': ["'self'", 'https://payment.zarinpal.com', 'https://sandbox.zarinpal.com'],
      // Enamad verifies the seal by loading this site in an iframe on their side.
      // Kept as a narrow allowlist rather than opening it up: everything except
      // ourselves and Enamad is still refused framing.
      'frame-ancestors': env.isProduction
        ? ["'self'", 'https://*.enamad.ir', 'https://enamad.ir']
        : ["'self'", 'https://*.enamad.ir', 'https://enamad.ir', 'https://aistudio.google.com', 'https://*.googleusercontent.com', 'https://*.run.app'],
      // PWA: the service worker and the web app manifest are same-origin.
      'worker-src': ["'self'"],
      'manifest-src': ["'self'"]
    }
  },
  crossOriginResourcePolicy: { policy: 'same-site' },
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  // X-Frame-Options has no allowlist syntax, so storefront HTML uses CSP
  // frame-ancestors above while /api and admin routes set X-Frame-Options: DENY.
  frameguard: false,
  strictTransportSecurity: env.isProduction
    ? { maxAge: 31536000, includeSubDomains: true, preload: true }
    : false
}));
app.use(cors({
  origin(origin, callback) {
    if (isAllowedOrigin(origin, env.corsOrigins, !env.isProduction)) return callback(null, true);
    return callback(null, false);
  },
  credentials: true,
  methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: [
    'Content-Type',
    'CSRF-Token',
    'X-CSRF-Token',
    'X-Chavil-CSRF',
    'X-Chavil-Device',
    'X-Chavil-Client-State',
    'X-Chavil-Ban-Key',
    'X-Ticket-Token',
    'Idempotency-Key'
  ],
  exposedHeaders: ['X-Request-ID', 'RateLimit', 'RateLimit-Policy', 'Retry-After']
}));
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));
app.use(cookieParser());

const sessionOptions = {
  name: env.sessionCookieName,
  secret: env.sessionSecret,
  resave: false,
  saveUninitialized: false,
  proxy: env.trustProxyHops > 0,
  cookie: { httpOnly: true, secure: env.isProduction, sameSite: env.sessionCookieSameSite, path: '/' }
};
let sessionStore = null;
let resolveSessionClient = null;
let rejectSessionClient = null;
let sessionClientSettled = false;

function settleSessionClient(client) {
  if (sessionClientSettled || !resolveSessionClient) return;
  sessionClientSettled = true;
  resolveSessionClient(client);
}

function failSessionClient(error) {
  if (sessionClientSettled || !rejectSessionClient) return;
  sessionClientSettled = true;
  rejectSessionClient(error);
}

if (env.mongoUri) {
  if (typeof MongoStore?.create !== 'function') {
    throw new Error('connect-mongo@6 export mismatch: MongoStore.create is not a function');
  }
  const sessionClientPromise = new Promise((resolve, reject) => {
    resolveSessionClient = resolve;
    rejectSessionClient = reject;
  });
  const existingClient = getMongoClient();
  if (existingClient) {
    settleSessionClient(existingClient);
  } else {
    mongoose.connection.once('connected', () => {
      const activeClient = getMongoClient();
      if (activeClient) settleSessionClient(activeClient);
    });
  }
  sessionStore = MongoStore.create({
    clientPromise: sessionClientPromise,
    collectionName: 'sessions',
    ttl: 30 * 24 * 60 * 60,
    autoRemove: 'native'
  });
  // Prevent an unhandled Promise rejection if MongoDB fails to connect at startup.
  sessionStore.collectionP?.catch((error) => {
    logger.error('session store initialization failed', { error: error?.message || String(error) });
  });
  sessionOptions.store = sessionStore;
}
const sessionMiddleware = session(sessionOptions);
app.use(sessionMiddleware);

// Early global 24-hour hybrid ban & exploit probe gate (runs before CSRF & routes)
app.use(securityBanMiddleware());

// Deep recursive NoSQLi, prototype pollution, XSS & traversal detector + sanitizer
app.use(async (req, res, next) => {
  try {
    const isAdminRichText = req.session?.user?.role === 'admin'
      && /^\/api\/admin\/(?:pages|products|announcements|settings|banners|campaigns|broadcast)/.test(req.path);
    const bodyCheck = req.body && typeof req.body === 'object'
      ? inspectAndSanitizeInput(req.body, { allowHtmlRichText: isAdminRichText })
      : { sanitized: req.body, findings: [], hasSevereThreat: false };
    const queryCheck = req.query && typeof req.query === 'object'
      ? inspectAndSanitizeInput(req.query, { allowHtmlRichText: false })
      : { sanitized: req.query, findings: [], hasSevereThreat: false };

    if (bodyCheck.sanitized && typeof bodyCheck.sanitized === 'object') req.body = bodyCheck.sanitized;
    if (queryCheck.sanitized && typeof queryCheck.sanitized === 'object') req.query = queryCheck.sanitized;

    const allFindings = [...bodyCheck.findings, ...queryCheck.findings];
    if ((bodyCheck.hasSevereThreat || queryCheck.hasSevereThreat) && req.session?.user?.role !== 'admin') {
      const reason = `payload_${allFindings[0]?.type || 'injection'}`;
      const sample = JSON.stringify(allFindings.slice(0, 3));
      const outcome = await recordThreatPayload(req, reason, sample);
      if (outcome?.banned && outcome.ban) return sendBanResponse(req, res, outcome.ban);
      // Watchlist-only (non-ban) severe input is cleanly sanitized/rejected without falsely banning the device
      return res.status(400).json({
        errorCode: 'INVALID_INPUT',
        message: 'محتوای ارسال‌شده حاوی کاراکترهای غیرمجاز است؛ لطفاً ورودی خود را بررسی کنید.'
      });
    }
    return next();
  } catch (error) {
    return next(error);
  }
});
app.use(mongoSanitize({ replaceWith: '_' }));
app.use(analyticsMiddleware(AnalyticsEvent));

app.use(csrfSynchronisedProtection);


app.use(async (req, res, next) => {
  const alwaysAvailable = new Set(['/health', '/ready', '/favicon.ico', '/favicon.svg', '/robots.txt', '/sitemap.xml', '/login', '/api/csrf', '/api/me', '/api/version', '/api/auth/login', '/api/auth/mfa/verify', '/api/auth/forgot-password', '/api/auth/reset-password', '/api/auth/logout', '/payment/callback', '/api/payment/callback']);
  if (alwaysAvailable.has(req.path) || req.path.startsWith('/css') || req.path.startsWith('/js') || req.path.startsWith('/assets') || req.path.startsWith('/fonts')) return next();
  if (mongoose.connection.readyState !== 1) return next();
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
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  if (mongoose.connection.readyState !== 1) {
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.send(sitemapXml());
  }
  try {
    const [products, categories] = await Promise.all([
      Product.find({
        status: 'active',
        deletedAt: { $exists: false },
        $or: [{ publishAt: { $exists: false } }, { publishAt: { $lte: new Date() } }]
      }).select('slug title thumbnail gallery updatedAt').sort('-updatedAt').limit(45000).lean(),
      Category.find({
        visible: true,
        deletedAt: { $exists: false }
      }).select('_id updatedAt').sort('order').limit(5000).lean()
    ]);
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.send(sitemapXml(products, categories));
  } catch (error) {
    logger.warn('sitemap products unavailable', { error: error.message });
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.send(sitemapXml());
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
app.use('/api', (req, res, next) => {
  if (env.isProduction || env.mongoUri || mongoose.connection.readyState === 1) return next();
  if (req.path === '/csrf' || req.path === '/version' || req.path === '/security/ban-status') return next();
  if (req.method === 'GET' && req.path === '/me') {
    return res.json({ user: null, settings: { siteName: 'چویل', checkoutEnabled: true, theme: 'emerald' }, databaseConnected: false });
  }
  if (req.method === 'GET' && req.path === '/me/product-state') {
    return res.json({ cart: [], cartItems: [], wishlist: [] });
  }
  if (req.method === 'GET' && req.path === '/settings/public') {
    return res.json({ siteName: 'چویل', checkoutEnabled: true, theme: 'emerald', maintenance: { enabled: false } });
  }
  if (req.method === 'GET' && req.path === '/categories') {
    return res.json({ items: [], tree: [] });
  }
  if (req.method === 'GET' && req.path === '/announcements') {
    return res.json([]);
  }
  if (req.method === 'GET' && req.path === '/events') {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.write(': ok\n\n');
    const keepAlive = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => clearInterval(keepAlive));
    return;
  }
  if (req.method === 'GET' && req.path === '/home') {
    const payload = { banners: [], campaigns: [], flashSale: [], discounted: [], newest: [], bestSelling: [], categories: [], settings: { siteName: 'چویل', checkoutEnabled: true } };
    if (req.query.render === 'html') payload.rendered = frontendRenderer.renderHomeSections(payload, {});
    return res.json(payload);
  }
  if (req.method === 'GET' && req.path === '/products') {
    const payload = { items: [], total: 0, page: 1, pages: 1, categories: [], brands: [], priceRange: { min: 0, max: 0 } };
    if (req.query.render === 'html') payload.rendered = { html: frontendRenderer.productGrid([], {}, 'برای نمایش محصولات، متغیر MONGODB_URI را تنظیم کنید') };
    return res.json(payload);
  }
  if (req.method === 'GET' && req.path === '/cart') {
    const payload = { items: [], savedForLater: [], subtotal: 0, discount: 0, total: 0, checkoutEnabled: true };
    if (req.query.render === 'html') payload.rendered = frontendRenderer.renderCart(payload, {});
    return res.json(payload);
  }
  return res.status(503).json({ message: 'پایگاه داده متصل نیست؛ برای فعال‌سازی کامل، متغیر MONGODB_URI را تنظیم کنید.' });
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
async function renderCanonicalProductPage(req, res, next, rawSlug) {
  const slug = String(rawSlug || '').trim().normalize('NFC');
  if (!slug || !/^[a-z0-9\u0600-\u06ff_-]{1,180}$/i.test(slug)) {
    return res.status(404).sendFile(path.join(__dirname, 'public', '404.html'));
  }
  if (mongoose.connection.readyState !== 1) {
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
    return res.type('html').send(renderPageShell('/product', app.locals.version, { product }));
  } catch (error) {
    return next(error);
  }
}

app.get('/product/:slug', (req, res, next) => renderCanonicalProductPage(req, res, next, req.params.slug));

app.get('/product', (req, res) => {
  const slug = String(req.query.slug || '').trim().normalize('NFC');
  if (!slug) {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    return res.type('html').send(renderPageShell('/product', app.locals.version));
  }
  if (!/^[a-z0-9\u0600-\u06ff_-]{1,180}$/i.test(slug)) {
    return res.status(404).sendFile(path.join(__dirname, 'public', '404.html'));
  }
  return res.redirect(301, `/product/${encodeURIComponent(slug)}`);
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
app.get(`${env.adminPanelPath}/device-bans/:banKey/unban`, requireVerifiedAdminPage, (req, res) => {
  const safeKey = String(req.params.banKey || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 96);
  if (!safeKey) return res.status(404).sendFile(path.join(__dirname, 'public', '404.html'));
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  return res.type('html').send(`<!doctype html>
<html lang="fa" dir="rtl">
<head>
  <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="robots" content="noindex,nofollow">
  <title>بررسی و رفع بن دستگاه | مدیریت چویل</title>
  ${fontPreloadLinks()}
  <style>
    ${fontFaceCss()}
    *{box-sizing:border-box}
    body{margin:0;min-height:100vh;background:#f8faf9;color:#0f172a;font-family:'Vazirmatn',Tahoma,sans-serif;padding:24px;display:grid;place-items:center}
    .shell{width:min(720px,100%);background:#fff;border:1px solid #e2e8f0;border-radius:20px;padding:28px;box-shadow:0 20px 50px rgba(15,23,42,.06)}
    .head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;border-bottom:1px solid #f1f5f9;padding-bottom:16px;margin-bottom:18px}
    .eyebrow{display:block;font-size:.8rem;font-weight:700;color:#047857;margin-bottom:4px}
    h1{margin:0;font-size:1.3rem;color:#0f172a}
    .badge{display:inline-flex;align-items:center;padding:5px 12px;border-radius:999px;font-size:.8rem;font-weight:700}
    .badge.is-active{background:#fef2f2;color:#b91c1c}
    .badge.is-lifted{background:#ecfdf5;color:#047857}
    .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px;margin-bottom:18px}
    .box{border:1px solid #e2e8f0;border-radius:14px;padding:12px 14px;background:#fafcfb}
    .box small{display:block;color:#64748b;font-size:.78rem;margin-bottom:4px}
    .box b{font-size:.92rem;color:#0f172a;word-break:break-word}
    .forensics{border:1px solid #e2e8f0;border-radius:14px;padding:14px;background:#f8fafc;margin-bottom:18px;font-size:.86rem;line-height:1.9;color:#334155}
    .forensics code{font-family:monospace;background:#eef2f7;padding:2px 6px;border-radius:6px;direction:ltr;display:inline-block}
    .check{display:flex;align-items:center;gap:8px;margin:14px 0;font-size:.88rem;color:#334155;cursor:pointer}
    .actions{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-top:16px}
    .btn{border:0;border-radius:12px;padding:11px 20px;font:inherit;font-weight:700;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;justify-content:center}
    .btn.primary{background:#047857;color:#fff}.btn.primary:hover{background:#065f46}.btn.primary:disabled{opacity:.55;cursor:not-allowed}
    .btn.ghost{background:#f1f5f9;color:#0f172a}
    .status-msg{margin-top:14px;padding:12px 14px;border-radius:12px;font-size:.9rem;display:none}
    .status-msg.ok{display:block;background:#ecfdf5;color:#065f46;border:1px solid #a7f3d0}
    .status-msg.err{display:block;background:#fef2f2;color:#991b1b;border:1px solid #fecaca}
  </style>
</head>
<body>
  <main class="shell">
    <header class="head">
      <div>
        <span class="eyebrow">مرکز امنیت چویل · عملیات اختصاصی ادمین</span>
        <h1>بررسی و رفع بن سخت‌افزاری دستگاه</h1>
      </div>
      <span id="banBadge" class="badge is-active">در حال بارگذاری…</span>
    </header>
    <div id="content"><p style="color:#64748b">در حال دریافت اطلاعات امنیتی دستگاه…</p></div>
    <div id="msg" class="status-msg"></div>
    <div class="actions">
      <button id="unbanBtn" class="btn primary" type="button" disabled>تأیید و رفع بن این دستگاه</button>
      <a class="btn ghost" href="${env.adminPanelPath}#users">بازگشت به پنل مدیریت</a>
    </div>
  </main>
  <script>
    (async () => {
      const banKey = ${JSON.stringify(safeKey)};
      const content = document.getElementById('content');
      const badge = document.getElementById('banBadge');
      const unbanBtn = document.getElementById('unbanBtn');
      const msg = document.getElementById('msg');
      const esc = (v) => String(v ?? '—').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

      const csrfRes = await fetch('/api/csrf?_=' + Date.now(), { credentials: 'include', cache: 'no-store' });
      const csrfData = await csrfRes.json().catch(() => ({}));
      const secHeaders = { 'Content-Type': 'application/json' };
      if (csrfData.csrfToken) { secHeaders['X-Chavil-CSRF'] = csrfData.csrfToken; secHeaders['CSRF-Token'] = csrfData.csrfToken; }
      if (csrfData.deviceKey) secHeaders['X-Chavil-Device'] = csrfData.deviceKey;

      const res = await fetch('/api/admin/device-bans/' + encodeURIComponent(banKey), { credentials: 'include', cache: 'no-store', headers: secHeaders });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ban) {
        badge.textContent = 'یافت نشد';
        content.innerHTML = '<p style="color:#b91c1c">' + esc(data.message || 'رکورد بن برای این دستگاه پیدا نشد.') + '</p>';
        return;
      }
      const b = data.ban;
      const isLifted = b.status === 'lifted';
      const isPermanent = Boolean(b.isPermanent);
      badge.className = 'badge ' + (isLifted ? 'is-lifted' : 'is-active');
      badge.textContent = isLifted ? 'رفع بن شده توسط ادمین' : (isPermanent ? 'بن دائمی (نوبت ' + b.strikeNumber + ')' : 'بن ۲۴ ساعته (نوبت ' + b.strikeNumber + ' از ۳)');

      const actor = b.userSnapshot && (b.userSnapshot.fullName || b.userSnapshot.username || b.userSnapshot.mobile)
        ? (b.userSnapshot.fullName || '—') + ' (' + (b.userSnapshot.username || b.userSnapshot.mobile || '') + ')'
        : 'کاربر مهمان (بدون لاگین)';
      const f = b.forensics || {};
      content.innerHTML = ''
        + '<div class="grid">'
        + '<div class="box"><small>کاربر / وضعیت ورود</small><b>' + esc(actor) + '</b></div>'
        + '<div class="box"><small>علت مسدودسازی</small><b>' + esc(b.reasonLabel || b.reason) + '</b></div>'
        + '<div class="box"><small>نوع و نوبت بن</small><b>' + (isPermanent ? 'بن دائمی (بی‌نهایت)' : '۲۴ ساعته — نوبت ' + Number(b.strikeNumber || 1).toLocaleString('fa-IR') + ' از ۳') + '</b></div>'
        + '<div class="box"><small>امتیاز ریسک</small><b>' + Number(b.riskScore || 0).toLocaleString('fa-IR') + '</b></div>'
        + '</div>'
        + '<div class="forensics">'
        + '<div><b>جزئیات فارنزیک دستگاه:</b></div>'
        + '<div>آی‌پی‌ها: <code>' + esc((f.ips || []).join(', ') || b.ipHashPrefix || '—') + '</code></div>'
        + '<div>مرورگر / سیستم‌عامل: <code>' + esc(f.userAgent || '—') + '</code></div>'
        + '<div>مسیرهای هدف: <code>' + esc((f.endpoints || []).join(' | ') || '—') + '</code></div>'
        + '<div>قوانین فعال‌شده: <code>' + esc((f.rules || []).join(', ') || b.reason) + '</code></div>'
        + (f.payloads && f.payloads.length ? '<div>نمونه پیلود مشکوک: <code>' + esc(f.payloads.join(' | ')) + '</code></div>' : '')
        + '</div>'
        + (!isLifted ? '<label class="check"><input type="checkbox" id="resetStrikes" ' + (isPermanent ? 'checked' : '') + '> بازنشانی شمارنده سابقه بن (برای جلوگیری از بن دائمی فوری در آینده)</label>' : '');

      unbanBtn.disabled = isLifted;
      if (isLifted) unbanBtn.textContent = 'این دستگاه قبلاً رفع بن شده است';

      unbanBtn.addEventListener('click', async () => {
        unbanBtn.disabled = true;
        unbanBtn.textContent = 'در حال رفع بن…';
        const resetStrikes = Boolean(document.getElementById('resetStrikes')?.checked);
        const r = await fetch('/api/admin/device-bans/' + encodeURIComponent(banKey) + '/unban', {
          method: 'POST',
          credentials: 'include',
          headers: secHeaders,
          body: JSON.stringify({ resetStrikes })
        });
        const out = await r.json().catch(() => ({}));
        if (!r.ok) {
          msg.className = 'status-msg err';
          msg.textContent = out.message || 'خطا در رفع بن دستگاه';
          unbanBtn.disabled = false;
          unbanBtn.textContent = 'تأیید و رفع بن این دستگاه';
          return;
        }
        badge.className = 'badge is-lifted';
        badge.textContent = 'رفع بن شده توسط ادمین';
        unbanBtn.textContent = 'رفع بن انجام شد ✓';
        msg.className = 'status-msg ok';
        msg.textContent = out.message || 'محدودیت این دستگاه با موفقیت برداشته شد.';
      });
    })();
  </script>
</body>
</html>`);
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
  }
}));
app.use(notFound);
app.use(errorHandler);

let crashHandlersInstalled = false;
function installProcessCrashHandlers() {
  if (crashHandlersInstalled) return;
  crashHandlersInstalled = true;
  process.on('unhandledRejection', (reason) => {
    const error = reason instanceof Error ? reason : new Error(String(reason));
    logger.error('fatal unhandledRejection', { error: error.message, stack: error.stack });
    process.stderr.write(`[FATAL unhandledRejection] ${error.stack || error.message}\n`);
    process.exit(1);
  });
  process.on('uncaughtException', (error) => {
    logger.error('fatal uncaughtException', { error: error?.message || String(error), stack: error?.stack });
    process.stderr.write(`[FATAL uncaughtException] ${error?.stack || error?.message || error}\n`);
    process.exit(1);
  });
}

function startServer() {
  installProcessCrashHandlers();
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
    if (sessionStore?.timer) {
      clearInterval(sessionStore.timer);
      sessionStore.timer = undefined;
    }
    await Promise.allSettled([closeRateLimitStore(), disconnectDatabase()]);
    clearTimeout(forceExit);
    logger.info('graceful shutdown completed', { signal });
    process.exit(0);
  };
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));

  logger.info('[Boot 1/5] Environment & security configuration loaded', {
    env: env.nodeEnv,
    node: process.version,
    trustProxyHops: env.trustProxyHops,
    databaseConfigured: Boolean(env.mongoUri),
    redisConfigured: Boolean(env.redisUrl)
  });
  for (const warning of productionWarnings(env)) logger.warn('production readiness warning', { warning });

  const hasDatabase = Boolean(env.mongoUri);
  const bootstrap = (async () => {
    if (hasDatabase || env.isProduction) {
      let mongoClient;
      try {
        mongoClient = await connectDatabase();
      } catch (error) {
        failSessionClient(error);
        throw error;
      }
      settleSessionClient(mongoClient);
      logger.info('[Boot 2/5] MongoDB connected', { status: databaseStatus() });

      if (sessionStore?.collectionP) {
        await sessionStore.collectionP;
      }
      await connectRateLimitStore();
      logger.info('[Boot 3/5] Session store & rate-limit store initialized', {
        sessionStore: sessionStore ? 'connect-mongo' : 'memory',
        rateLimitStore: rateLimitStoreStatus()
      });

      await upsertAdminFromEnv();
      await upsertSecondaryAdminFromEnv();
      logger.info('[Boot 4/5] Admin bootstrap & middleware verified');
    } else {
      logger.warn('[Boot 2/5] MONGODB_URI is not configured; starting development server in preview mode without MongoDB');
      await connectRateLimitStore();
      logger.info('[Boot 3/5] Session store & rate-limit store initialized', {
        sessionStore: 'memory',
        rateLimitStore: rateLimitStoreStatus()
      });
      logger.info('[Boot 4/5] Middleware verified (preview mode)');
    }
  })();

  return bootstrap
    .then(() => {
      httpServer = app.listen(env.port, env.host, () => logger.info('[Boot 5/5] چویل آماده اجرا است', {
        host: env.host,
        port: env.port,
        env: env.nodeEnv,
        database: hasDatabase ? 'connected' : 'disabled-dev-preview',
        rateLimitStore: rateLimitStoreStatus()
      }));
      ticketSocketServer = attachTicketSocket(httpServer, sessionMiddleware, {
        SupportTicket,
        User,
        allowedOrigins: env.corsOrigins,
        allowDevelopmentOrigin: !env.isProduction
      });
      if (hasDatabase) {
        startCartRecovery();
        // Say plainly which optional features are live. Both push and the
        // shipping SMS are built to fail quiet, which means a missing key looks
        // exactly like a working feature that no one has triggered yet.
        require('./src/services/featureReadiness').reportFeatureReadiness(logger);
        apiRoutes.startPaymentReservationSweep?.();
        // Retires long-completed orders from the customer's own order list. It
        // only sets a flag; nothing is deleted.
        require('./src/services/orderArchive').startOrderArchiveSweep();
      }
      return httpServer;
    })
    .catch((error) => {
      // The stack, not just the message: a boot that died on "Notification is
      // not defined" left nothing in the deploy log to point at the line.
      logger.error('startup failed', { error: error?.message || String(error), stack: error?.stack });
      process.stderr.write(`[STARTUP FAILED] ${error?.stack || error?.message || error}\n`);
      process.exit(1);
    });
}

if (require.main === module) {
  startServer();
}

app.startServer = startServer;
module.exports = app;
