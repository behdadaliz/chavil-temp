const crypto = require('crypto');

const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id', 'utm_channel', 'utm_platform', 'utm_placement', 'utm_creative', 'utm_audience', 'ab_experiment', 'ab_variant'];
const CLICK_ID_SOURCES = {
  gclid: { source: 'google', medium: 'cpc', campaign: 'google-ads', channel: 'paid-search', platform: 'google' },
  dclid: { source: 'google', medium: 'display', campaign: 'google-display', channel: 'display', platform: 'google' },
  wbraid: { source: 'google', medium: 'cpc', campaign: 'google-ads', channel: 'paid-search', platform: 'google' },
  gbraid: { source: 'google', medium: 'cpc', campaign: 'google-ads', channel: 'paid-search', platform: 'google' },
  fbclid: { source: 'meta', medium: 'paid-social', campaign: 'meta-ads', channel: 'paid-social', platform: 'meta' },
  msclkid: { source: 'bing', medium: 'cpc', campaign: 'bing-ads', channel: 'paid-search', platform: 'bing' },
  ttclid: { source: 'tiktok', medium: 'paid-social', campaign: 'tiktok-ads', channel: 'paid-social', platform: 'tiktok' },
  twclid: { source: 'x', medium: 'paid-social', campaign: 'x-ads', channel: 'paid-social', platform: 'x' },
  li_fat_id: { source: 'linkedin', medium: 'paid-social', campaign: 'linkedin-ads', channel: 'paid-social', platform: 'linkedin' },
  sccid: { source: 'snapchat', medium: 'paid-social', campaign: 'snapchat-ads', channel: 'paid-social', platform: 'snapchat' },
  epik: { source: 'pinterest', medium: 'paid-social', campaign: 'pinterest-ads', channel: 'paid-social', platform: 'pinterest' }
};
const CLICK_ID_KEYS = Object.keys(CLICK_ID_SOURCES);
const TRACKING_QUERY_KEYS = [...UTM_KEYS, ...CLICK_ID_KEYS, 'campaign_id'];
const VISIT_TIMEOUT_MS = 30 * 60 * 1000;

function clean(value = '', max = 160) {
  return String(value || '').trim().replace(/[<>]/g, '').slice(0, max);
}

function deviceFromUa(ua = '') {
  if (/bot|crawler|spider/i.test(ua)) return 'bot';
  if (/mobile|android|iphone/i.test(ua)) return 'mobile';
  if (/tablet|ipad/i.test(ua)) return 'tablet';
  return 'desktop';
}

function browserFromUa(ua = '') {
  if (/Edg\//.test(ua)) return 'Edge';
  if (/Chrome\//.test(ua)) return 'Chrome';
  if (/Safari\//.test(ua) && !/Chrome\//.test(ua)) return 'Safari';
  if (/Firefox\//.test(ua)) return 'Firefox';
  if (/bot|crawler|spider/i.test(ua)) return 'Bot';
  return 'Other';
}

function osFromUa(ua = '') {
  if (/Android/i.test(ua)) return 'Android';
  if (/iPhone|iPad|iOS/i.test(ua)) return 'iOS';
  if (/Windows/i.test(ua)) return 'Windows';
  if (/Mac OS/i.test(ua)) return 'macOS';
  if (/Linux/i.test(ua)) return 'Linux';
  return 'Other';
}

function ipHash(ip = '') {
  return crypto.createHash('sha256').update(String(ip || '')).digest('hex').slice(0, 32);
}

function firstClickId(query = {}) {
  for (const key of CLICK_ID_KEYS) {
    const value = clean(query[key] || '', 160);
    if (value) return { key, value, ...CLICK_ID_SOURCES[key] };
  }
  const legacy = clean(query.MID || query.mid || '', 160);
  return legacy ? { key: 'mid', value: legacy } : null;
}

function normalizeHost(value = '') {
  return clean(String(value || '').toLowerCase().replace(/^www\./, '').replace(/:\d+$/, ''), 160);
}

function referrerAttribution(referrer = '', currentHost = '') {
  const raw = clean(referrer, 500);
  if (!raw) return null;
  let host = '';
  try { host = normalizeHost(new URL(raw).hostname); } catch {
    const appMatch = raw.toLowerCase().match(/(?:instagram|facebook|telegram|tiktok|linkedin|twitter|pinterest|snapchat)/);
    if (appMatch) host = appMatch[0];
  }
  if (!host || host === normalizeHost(currentHost)) return null;

  const match = (pattern) => pattern.test(host) || pattern.test(raw.toLowerCase());
  const result = { referrerHost: host, content: host, attributionMethod: 'referrer' };
  if (match(/(^|\.)google\.|googlequicksearchbox/)) return { ...result, source: 'google', medium: 'organic', campaign: 'organic-search', channel: 'search', platform: 'google' };
  if (match(/(^|\.)bing\.com|microsoft\.bing/)) return { ...result, source: 'bing', medium: 'organic', campaign: 'organic-search', channel: 'search', platform: 'bing' };
  if (match(/(^|\.)yahoo\.|search\.yahoo/)) return { ...result, source: 'yahoo', medium: 'organic', campaign: 'organic-search', channel: 'search', platform: 'yahoo' };
  if (match(/duckduckgo|yandex|baidu/)) return { ...result, source: host.split('.')[0], medium: 'organic', campaign: 'organic-search', channel: 'search', platform: host.split('.')[0] };
  if (match(/instagram/)) return { ...result, source: 'instagram', medium: 'social', campaign: 'organic-social', channel: 'social', platform: 'instagram' };
  if (match(/facebook|fb\.com|l\.facebook/)) return { ...result, source: 'facebook', medium: 'social', campaign: 'organic-social', channel: 'social', platform: 'facebook' };
  if (match(/tiktok/)) return { ...result, source: 'tiktok', medium: 'social', campaign: 'organic-social', channel: 'social', platform: 'tiktok' };
  if (match(/t\.me|telegram/)) return { ...result, source: 'telegram', medium: 'social', campaign: 'organic-social', channel: 'messaging', platform: 'telegram' };
  if (match(/x\.com|twitter|t\.co/)) return { ...result, source: 'x', medium: 'social', campaign: 'organic-social', channel: 'social', platform: 'x' };
  if (match(/linkedin/)) return { ...result, source: 'linkedin', medium: 'social', campaign: 'organic-social', channel: 'social', platform: 'linkedin' };
  if (match(/youtube|youtu\.be/)) return { ...result, source: 'youtube', medium: 'video', campaign: 'organic-video', channel: 'video', platform: 'youtube' };
  if (match(/pinterest/)) return { ...result, source: 'pinterest', medium: 'social', campaign: 'organic-social', channel: 'social', platform: 'pinterest' };
  if (match(/torob\.com/)) return { ...result, source: 'torob', medium: 'referral', campaign: 'shopping-referral', channel: 'comparison', platform: 'torob' };
  if (match(/emalls\.ir/)) return { ...result, source: 'emalls', medium: 'referral', campaign: 'shopping-referral', channel: 'comparison', platform: 'emalls' };
  if (match(/divar\.ir/)) return { ...result, source: 'divar', medium: 'referral', campaign: 'marketplace-referral', channel: 'marketplace', platform: 'divar' };
  const source = host.replace(/\.(com|ir|org|net|co)$/i, '').split('.').pop() || 'referral';
  return { ...result, source, medium: 'referral', campaign: 'referral', channel: 'referral', platform: source };
}

function cleanLandingPath(value = '/') {
  try {
    const url = new URL(String(value || '/'), 'https://chavill.local');
    for (const key of TRACKING_QUERY_KEYS) url.searchParams.delete(key);
    const query = url.searchParams.toString();
    return clean(`${url.pathname}${query ? `?${query}` : ''}${url.hash}`, 500);
  } catch {
    return clean(value || '/', 500);
  }
}

function utmFromQuery(query = {}) {
  const click = firstClickId(query);
  return {
    source: clean(query.utm_source || '', 80),
    medium: clean(query.utm_medium || '', 80),
    campaign: clean(query.utm_campaign || '', 120),
    term: clean(query.utm_term || '', 120),
    content: clean(query.utm_content || '', 120),
    utmId: clean(query.utm_id || query.campaign_id || '', 120),
    channel: clean(query.utm_channel || '', 80),
    platform: clean(query.utm_platform || '', 80),
    placement: clean(query.utm_placement || '', 120),
    creative: clean(query.utm_creative || '', 120),
    audience: clean(query.utm_audience || '', 120),
    experimentKey: clean(query.ab_experiment || '', 100).toLowerCase(),
    experimentVariant: clean(query.ab_variant || '', 10).toUpperCase(),
    clickId: click?.value || '',
    clickIdType: click?.key || ''
  };
}

function mergeAttribution(req) {
  const queryUtm = utmFromQuery(req.query || {});
  const click = firstClickId(req.query || {});
  const referral = referrerAttribution(req.get('referer') || req.get('referrer') || '', req.get('host'));
  const hasExplicitUtm = UTM_KEYS.some((key) => clean(req.query?.[key] || '', 160));
  const now = Date.now();
  const stored = req.session.attribution || {};
  const lastSeenAt = new Date(stored.lastSeenAt || 0).getTime();
  const isNewVisit = !stored.lastTouch || !Number.isFinite(lastSeenAt) || now - lastSeenAt > VISIT_TIMEOUT_MS;
  const shouldCapture = hasExplicitUtm || Boolean(click) || Boolean(referral) || isNewVisit;

  if (shouldCapture) {
    const inferred = click || referral || {};
    const source = queryUtm.source || inferred.source || 'direct';
    const medium = queryUtm.medium || inferred.medium || (source === 'direct' ? 'none' : 'referral');
    const touch = {
      ...inferred,
      ...Object.fromEntries(Object.entries(queryUtm).filter(([, value]) => value)),
      source,
      medium,
      campaign: queryUtm.campaign || inferred.campaign || (source === 'direct' ? 'none' : 'auto-detected'),
      channel: queryUtm.channel || inferred.channel || (source === 'direct' ? 'direct' : medium),
      platform: queryUtm.platform || inferred.platform || source,
      attributionMethod: hasExplicitUtm ? 'utm' : click ? 'click-id' : referral ? 'referrer' : 'direct',
      referrerHost: referral?.referrerHost || '',
      landingPath: cleanLandingPath(req.originalUrl || req.url || '/'),
      at: new Date(now).toISOString()
    };
    req.session.attribution = {
      firstTouch: stored.firstTouch || touch,
      lastTouch: touch,
      lastSeenAt: new Date(now).toISOString()
    };
    req.session.utm = touch;
  } else {
    req.session.attribution = { ...stored, lastSeenAt: new Date(now).toISOString() };
  }

  const lastTouch = req.session.attribution?.lastTouch || req.session.utm || {};
  return { ...lastTouch, firstTouch: req.session.attribution?.firstTouch || lastTouch };
}


function shouldTrack(req) {
  if (req.method !== 'GET') return false;
  if (req.path === '/health' || req.path === '/favicon.ico') return false;
  if (req.path.startsWith('/api') || req.path.startsWith('/assets') || req.path.startsWith('/uploads')) return false;
  if (/\.(css|js|png|jpg|jpeg|webp|svg|ico|xml|txt)$/i.test(req.path)) return false;
  return true;
}

function analyticsMiddleware(AnalyticsEvent) {
  return (req, res, next) => {
    if (!shouldTrack(req)) return next();
    const ua = req.get('user-agent') || '';
    const attribution = mergeAttribution(req);
    const event = {
      type: 'pageview',
      path: clean(req.path || '/', 160),
      fullPath: clean(req.originalUrl || req.url || '/', 500),
      sessionId: clean(req.sessionID || '', 120),
      user: req.session?.user?.id,
      role: req.session?.user?.role || 'guest',
      ipHash: ipHash(req.ip),
      userAgent: clean(ua, 500),
      referrer: clean(req.get('referer') || req.get('referrer') || '', 500),
      source: attribution.source || 'direct',
      medium: attribution.medium || (attribution.source ? 'referral' : 'none'),
      campaign: attribution.campaign || 'none',
      term: attribution.term || '',
      content: attribution.content || '',
      clickId: attribution.clickId || '',
      clickIdType: attribution.clickIdType || '',
      attributionMethod: attribution.attributionMethod || 'direct',
      referrerHost: attribution.referrerHost || '',
      utmId: attribution.utmId || '',
      experimentKey: attribution.experimentKey || '',
      experimentVariant: attribution.experimentVariant || '',
      channel: attribution.channel || '',
      platform: attribution.platform || '',
      placement: attribution.placement || '',
      creative: attribution.creative || '',
      audience: attribution.audience || '',
      landingPath: clean(attribution.landingPath || req.originalUrl || '/', 500),
      device: deviceFromUa(ua),
      browser: browserFromUa(ua),
      os: osFromUa(ua),
      hour: new Date().getHours()
    };
    res.on('finish', () => {
      if (res.statusCode < 400 && (!AnalyticsEvent.db || AnalyticsEvent.db.readyState === 1)) {
        AnalyticsEvent.create(event).catch(() => {});
      }
    });
    next();
  };
}

async function grouped(AnalyticsEvent, match, field, limit = 10) {
  return AnalyticsEvent.aggregate([
    { $match: match },
    { $group: { _id: `$${field}`, views: { $sum: 1 }, sessions: { $addToSet: '$sessionId' } } },
    { $project: { name: { $ifNull: ['$_id', 'unknown'] }, views: 1, visitors: { $size: '$sessions' }, _id: 0 } },
    { $sort: { views: -1 } },
    { $limit: limit }
  ]);
}

async function uniqueSessions(AnalyticsEvent, match) {
  const rows = await AnalyticsEvent.aggregate([
    { $match: { ...match, sessionId: { $nin: ['', null] } } },
    { $group: { _id: '$sessionId' } },
    { $count: 'count' }
  ]);
  return rows[0]?.count || 0;
}

function percentChange(current = 0, previous = 0) {
  if (!previous) return current ? 100 : 0;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

function wilsonInterval(successes = 0, total = 0) {
  if (!total) return { low: 0, high: 0 };
  const z = 1.96;
  const rate = successes / total;
  const denominator = 1 + (z * z) / total;
  const center = (rate + (z * z) / (2 * total)) / denominator;
  const margin = (z * Math.sqrt((rate * (1 - rate) + (z * z) / (4 * total)) / total)) / denominator;
  return { low: Math.max(0, center - margin), high: Math.min(1, center + margin) };
}

async function analyticsSummary(models, days = 30, relatedModels = {}) {
  const AnalyticsEvent = models.AnalyticsEvent || models;
  const Order = models.Order || relatedModels.Order;
  const Campaign = models.Campaign || relatedModels.Campaign;
  const safeDays = Math.max(1, Math.min(Number(days) || 30, 180));
  const since = new Date(Date.now() - safeDays * 24 * 60 * 60 * 1000);
  const previousSince = new Date(since.getTime() - safeDays * 24 * 60 * 60 * 1000);
  const match = { createdAt: { $gte: since } };
  const pageviewsMatch = { ...match, type: 'pageview' };
  const [totals] = await AnalyticsEvent.aggregate([
    { $match: pageviewsMatch },
    { $group: { _id: null, views: { $sum: 1 }, sessions: { $addToSet: '$sessionId' }, users: { $addToSet: '$user' } } },
    { $project: { _id: 0, views: 1, visitors: { $size: '$sessions' }, signedUsers: { $size: { $setDifference: ['$users', [null]] } } } }
  ]);
  const byDay = await AnalyticsEvent.aggregate([
    { $match: pageviewsMatch },
    { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, views: { $sum: 1 }, sessions: { $addToSet: '$sessionId' } } },
    { $project: { date: '$_id', views: 1, visitors: { $size: '$sessions' }, _id: 0 } },
    { $sort: { date: 1 } }
  ]);
  const clicksMatch = { ...match, type: 'click' };
  const clickDirectionRows = await AnalyticsEvent.aggregate([
    { $match: clicksMatch },
    { $group: { _id: '$direction', views: { $sum: 1 }, sessions: { $addToSet: '$sessionId' } } },
    { $project: { name: { $ifNull: ['$_id', 'unknown'] }, views: 1, visitors: { $size: '$sessions' }, _id: 0 } },
    { $sort: { views: -1 } }
  ]);
  const allClicks = await AnalyticsEvent.countDocuments(clicksMatch);
  const campaignVisits = await AnalyticsEvent.countDocuments({ ...pageviewsMatch, campaign: { $nin: ['', 'none', null] } });
  const [productSessions, cartSessions, checkoutSessions, previousVisitors, previousViews] = await Promise.all([
    uniqueSessions(AnalyticsEvent, { ...pageviewsMatch, path: { $in: ['/product', '/products'] } }),
    uniqueSessions(AnalyticsEvent, { ...pageviewsMatch, path: '/cart' }),
    uniqueSessions(AnalyticsEvent, { ...pageviewsMatch, path: '/checkout' }),
    uniqueSessions(AnalyticsEvent, { createdAt: { $gte: previousSince, $lt: since } }),
    AnalyticsEvent.countDocuments({ createdAt: { $gte: previousSince, $lt: since } })
  ]);
  const missingCampaign = await AnalyticsEvent.countDocuments({ ...pageviewsMatch, campaign: { $in: ['', 'none', null] } });
  const missingUtmId = await AnalyticsEvent.countDocuments({ ...pageviewsMatch, campaign: { $nin: ['', 'none', null] }, utmId: { $in: ['', null] } });

  let orderTotals = { purchases: 0, revenue: 0, refunds: 0, averageOrderValue: 0 };
  let previousOrders = { purchases: 0, revenue: 0, refunds: 0, averageOrderValue: 0 };
  let revenueByDay = [];
  let campaignPerformance = [];
  let experimentPerformance = [];
  let experimentInsights = [];
  let acquisitionPerformance = [];
  if (Order) {
    const [currentRows, previousRows, salesRows, dailyRows, campaigns] = await Promise.all([
      Order.aggregate([
        { $match: { createdAt: { $gte: since }, deletedAt: { $exists: false } } },
        { $group: { _id: null, purchases: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'success'] }, 1, 0] } }, revenue: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'success'] }, '$finalAmount', 0] } }, refunds: { $sum: { $cond: [{ $eq: ['$status', 'refunded'] }, 1, 0] } } } }
      ]),
      Order.aggregate([
        { $match: { createdAt: { $gte: previousSince, $lt: since }, deletedAt: { $exists: false } } },
        { $group: { _id: null, purchases: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'success'] }, 1, 0] } }, revenue: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'success'] }, '$finalAmount', 0] } }, refunds: { $sum: { $cond: [{ $eq: ['$status', 'refunded'] }, 1, 0] } } } }
      ]),
      Order.aggregate([
        { $match: { createdAt: { $gte: since }, paymentStatus: 'success', deletedAt: { $exists: false } } },
        { $group: { _id: { $ifNull: ['$attribution.campaign', 'none'] }, purchases: { $sum: 1 }, revenue: { $sum: '$finalAmount' } } },
        { $sort: { revenue: -1 } }
      ]),
      Order.aggregate([
        { $match: { createdAt: { $gte: since }, paymentStatus: 'success', deletedAt: { $exists: false } } },
        { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, revenue: { $sum: '$finalAmount' }, purchases: { $sum: 1 } } },
        { $project: { _id: 0, date: '$_id', revenue: 1, purchases: 1 } },
        { $sort: { date: 1 } }
      ]),
      Campaign ? Campaign.find().select('utmCampaign utmId active').lean() : []
    ]);
    orderTotals = { ...orderTotals, ...(currentRows[0] || {}) };
    orderTotals.averageOrderValue = orderTotals.purchases ? Math.round(orderTotals.revenue / orderTotals.purchases) : 0;
    previousOrders = { ...previousOrders, ...(previousRows[0] || {}) };
    previousOrders.averageOrderValue = previousOrders.purchases ? Math.round(previousOrders.revenue / previousOrders.purchases) : 0;
    revenueByDay = dailyRows;
    const trafficRows = await grouped(AnalyticsEvent, pageviewsMatch, 'campaign', 100);
    const keys = new Set([...trafficRows.map((row) => row.name), ...salesRows.map((row) => row._id), ...campaigns.map((row) => row.utmCampaign)]);
    campaignPerformance = [...keys].filter(Boolean).map((name) => {
      const traffic = trafficRows.find((row) => row.name === name) || {};
      const sales = salesRows.find((row) => row._id === name) || {};
      const config = campaigns.find((row) => row.utmCampaign === name) || {};
      return {
        name,
        utmId: config.utmId || '',
        active: Boolean(config.active),
        sessions: Number(traffic.visitors || 0),
        views: Number(traffic.views || 0),
        purchases: Number(sales.purchases || 0),
        revenue: Number(sales.revenue || 0),
        conversionRate: traffic.visitors ? Math.round((Number(sales.purchases || 0) / traffic.visitors) * 1000) / 10 : 0
      };
    }).sort((a, b) => b.revenue - a.revenue || b.sessions - a.sessions);

    const [acquisitionTraffic, acquisitionSales] = await Promise.all([
      AnalyticsEvent.aggregate([
        { $match: pageviewsMatch },
        { $group: { _id: { source: { $ifNull: ['$source', 'direct'] }, medium: { $ifNull: ['$medium', 'none'] } }, views: { $sum: 1 }, sessions: { $addToSet: '$sessionId' } } },
        { $project: { _id: 0, source: '$_id.source', medium: '$_id.medium', views: 1, visitors: { $size: '$sessions' } } }
      ]),
      Order.aggregate([
        { $match: { createdAt: { $gte: since }, paymentStatus: 'success', deletedAt: { $exists: false } } },
        { $group: { _id: { source: { $ifNull: ['$attribution.source', 'direct'] }, medium: { $ifNull: ['$attribution.medium', 'none'] } }, purchases: { $sum: 1 }, revenue: { $sum: '$finalAmount' } } },
        { $project: { _id: 0, source: '$_id.source', medium: '$_id.medium', purchases: 1, revenue: 1 } }
      ])
    ]);
    const acquisitionKeys = new Set([...acquisitionTraffic, ...acquisitionSales].map((row) => `${row.source}\u0000${row.medium}`));
    acquisitionPerformance = [...acquisitionKeys].map((key) => {
      const [source, medium] = key.split('\u0000');
      const traffic = acquisitionTraffic.find((row) => row.source === source && row.medium === medium) || {};
      const sales = acquisitionSales.find((row) => row.source === source && row.medium === medium) || {};
      const visitors = Number(traffic.visitors || 0);
      const purchases = Number(sales.purchases || 0);
      const revenue = Number(sales.revenue || 0);
      return { source, medium, visitors, views: Number(traffic.views || 0), purchases, revenue, conversionRate: visitors ? Math.round((purchases / visitors) * 1000) / 10 : 0, averageOrderValue: purchases ? Math.round(revenue / purchases) : 0 };
    }).sort((a, b) => b.revenue - a.revenue || b.visitors - a.visitors);

    const [exposures, experimentSales] = await Promise.all([
      AnalyticsEvent.aggregate([
        { $match: { ...match, type: 'experiment_exposure', experimentKey: { $nin: ['', null] } } },
        { $group: { _id: { key: '$experimentKey', variant: '$experimentVariant' }, exposures: { $sum: 1 }, sessions: { $addToSet: '$sessionId' } } },
        { $project: { _id: 0, key: '$_id.key', variant: '$_id.variant', exposures: 1, visitors: { $size: '$sessions' } } }
      ]),
      Order.aggregate([
        { $match: { createdAt: { $gte: since }, paymentStatus: 'success', deletedAt: { $exists: false }, 'attribution.experimentKey': { $nin: ['', null] } } },
        { $group: { _id: { key: '$attribution.experimentKey', variant: '$attribution.experimentVariant' }, purchases: { $sum: 1 }, revenue: { $sum: '$finalAmount' } } },
        { $project: { _id: 0, key: '$_id.key', variant: '$_id.variant', purchases: 1, revenue: 1 } }
      ])
    ]);
    const experimentKeys = new Set([...exposures.map((row) => row.key), ...experimentSales.map((row) => row.key)]);
    experimentPerformance = [...experimentKeys].flatMap((key) => ['A', 'B'].map((variant) => {
      const traffic = exposures.find((row) => row.key === key && row.variant === variant) || {};
      const sales = experimentSales.find((row) => row.key === key && row.variant === variant) || {};
      const visitors = Number(traffic.visitors || 0);
      return {
        key,
        variant,
        exposures: Number(traffic.exposures || 0),
        visitors,
        purchases: Number(sales.purchases || 0),
        revenue: Number(sales.revenue || 0),
        conversionRate: visitors ? Math.round((Number(sales.purchases || 0) / visitors) * 1000) / 10 : 0,
        sampleReady: visitors >= 100
      };
    }));
    experimentInsights = [...experimentKeys].map((key) => {
      const a = experimentPerformance.find((row) => row.key === key && row.variant === 'A') || { visitors: 0, purchases: 0, conversionRate: 0, revenue: 0 };
      const b = experimentPerformance.find((row) => row.key === key && row.variant === 'B') || { visitors: 0, purchases: 0, conversionRate: 0, revenue: 0 };
      const totalVisitors = a.visitors + b.visitors;
      const balanceA = totalVisitors ? Math.round((a.visitors / totalVisitors) * 1000) / 10 : 0;
      const enoughSample = a.visitors >= 100 && b.visitors >= 100 && (a.purchases + b.purchases) >= 10;
      const aInterval = wilsonInterval(a.purchases, a.visitors);
      const bInterval = wilsonInterval(b.purchases, b.visitors);
      const significant = enoughSample && (aInterval.low > bInterval.high || bInterval.low > aInterval.high);
      const winner = significant ? (a.conversionRate > b.conversionRate ? 'A' : 'B') : '';
      const baseline = Number(a.conversionRate || 0);
      const lift = baseline ? Math.round(((Number(b.conversionRate || 0) - baseline) / baseline) * 1000) / 10 : 0;
      return { key, a, b, totalVisitors, balanceA, balanced: balanceA >= 35 && balanceA <= 65, enoughSample, significant, winner, lift };
    });
  }

  const currentTotals = totals || { views: 0, visitors: 0, signedUsers: 0 };
  const conversionRate = currentTotals.visitors ? Math.round((orderTotals.purchases / currentTotals.visitors) * 1000) / 10 : 0;
  const previousConversionRate = previousVisitors ? Math.round((previousOrders.purchases / previousVisitors) * 1000) / 10 : 0;
  return {
    rangeDays: safeDays,
    totals: { ...currentTotals, clicks: allClicks, campaignVisits, ...orderTotals, conversionRate },
    comparison: {
      views: percentChange(currentTotals.views, previousViews),
      visitors: percentChange(currentTotals.visitors, previousVisitors),
      purchases: percentChange(orderTotals.purchases, previousOrders.purchases),
      revenue: percentChange(orderTotals.revenue, previousOrders.revenue),
      conversionRate: percentChange(conversionRate, previousConversionRate),
      averageOrderValue: percentChange(orderTotals.averageOrderValue, previousOrders.averageOrderValue),
      refunds: percentChange(orderTotals.refunds, previousOrders.refunds)
    },
    funnel: [
      { key: 'sessions', label: 'ورود به سایت', value: currentTotals.visitors || 0 },
      { key: 'product', label: 'مشاهده محصول', value: productSessions },
      { key: 'cart', label: 'مشاهده سبد', value: cartSessions },
      { key: 'checkout', label: 'شروع پرداخت', value: checkoutSessions },
      { key: 'purchase', label: 'خرید موفق', value: orderTotals.purchases }
    ],
    dataQuality: {
      directRate: currentTotals.views ? Math.round((missingCampaign / currentTotals.views) * 1000) / 10 : 0,
      missingUtmId,
      campaignVisits,
      score: Math.max(0, Math.round(100 - (currentTotals.views ? (missingCampaign / currentTotals.views) * 45 : 0) - Math.min(35, missingUtmId * 3)))
    },
    campaignPerformance,
    experimentPerformance,
    experimentInsights,
    acquisitionPerformance,
    revenueByDay,
    byDay,
    sources: await grouped(AnalyticsEvent, pageviewsMatch, 'source'),
    mediums: await grouped(AnalyticsEvent, pageviewsMatch, 'medium'),
    campaigns: await grouped(AnalyticsEvent, pageviewsMatch, 'campaign'),
    terms: await grouped(AnalyticsEvent, pageviewsMatch, 'term'),
    contents: await grouped(AnalyticsEvent, pageviewsMatch, 'content'),
    utmIds: await grouped(AnalyticsEvent, pageviewsMatch, 'utmId'),
    channels: await grouped(AnalyticsEvent, pageviewsMatch, 'channel'),
    platforms: await grouped(AnalyticsEvent, pageviewsMatch, 'platform'),
    placements: await grouped(AnalyticsEvent, pageviewsMatch, 'placement'),
    creatives: await grouped(AnalyticsEvent, pageviewsMatch, 'creative'),
    audiences: await grouped(AnalyticsEvent, pageviewsMatch, 'audience'),
    pages: await grouped(AnalyticsEvent, pageviewsMatch, 'path', 15),
    devices: await grouped(AnalyticsEvent, pageviewsMatch, 'device'),
    browsers: await grouped(AnalyticsEvent, pageviewsMatch, 'browser'),
    operatingSystems: await grouped(AnalyticsEvent, pageviewsMatch, 'os'),
    referrers: await grouped(AnalyticsEvent, { ...pageviewsMatch, referrer: { $nin: ['', null] } }, 'referrer', 12),
    referrerHosts: await grouped(AnalyticsEvent, { ...pageviewsMatch, referrerHost: { $nin: ['', null] } }, 'referrerHost', 12),
    attributionMethods: await grouped(AnalyticsEvent, pageviewsMatch, 'attributionMethod', 10),
    outboundClicks: await grouped(AnalyticsEvent, { ...match, type: 'click', direction: 'outbound' }, 'targetHost', 15),
    downloadClicks: await grouped(AnalyticsEvent, { ...match, type: 'click', direction: 'download' }, 'targetUrl', 15),
    internalCampaignClicks: await grouped(AnalyticsEvent, { ...match, type: 'click', direction: 'internal' }, 'targetUrl', 15),
    campaignClicks: await grouped(AnalyticsEvent, { ...match, type: 'click' }, 'campaign', 15),
    landingPages: await grouped(AnalyticsEvent, pageviewsMatch, 'landingPath', 15),
    hourly: await grouped(AnalyticsEvent, match, 'hour', 24),
    clickMix: { total: allClicks, campaignVisits },
    clickDirections: clickDirectionRows,
    recent: await AnalyticsEvent.find(pageviewsMatch).sort('-createdAt').limit(30).select('createdAt path source medium campaign device browser referrer landingPath attributionMethod').lean()
  };
}


function clickDirection(targetUrl = '', currentHost = '') {
  try {
    const url = new URL(targetUrl, `https://${currentHost || 'local'}`);
    if (/\.(pdf|zip|csv|xlsx?|docx?)$/i.test(url.pathname)) return 'download';
    return url.host && currentHost && url.host !== currentHost ? 'outbound' : 'internal';
  } catch {
    return 'unknown';
  }
}

async function recordClick(AnalyticsEvent, req) {
  const ua = req.get('user-agent') || '';
  const attribution = mergeAttribution(req);
  const targetUrl = clean(req.body?.targetUrl || '', 500);
  let targetHost = '';
  try { targetHost = new URL(targetUrl, `${req.protocol}://${req.get('host')}`).host; } catch {}
  return AnalyticsEvent.create({
    type: 'click',
    path: clean(req.body?.path || req.path || '/', 160),
    fullPath: clean(req.body?.page || req.get('referer') || '', 500),
    sessionId: clean(req.sessionID || '', 120),
    user: req.session?.user?.id,
    role: req.session?.user?.role || 'guest',
    ipHash: ipHash(req.ip),
    userAgent: clean(ua, 500),
    referrer: clean(req.get('referer') || '', 500),
    source: clean(req.body?.utm_source || attribution.source || 'direct', 80),
    medium: clean(req.body?.utm_medium || attribution.medium || 'click', 80),
    campaign: clean(req.body?.utm_campaign || attribution.campaign || 'none', 120),
    term: clean(req.body?.utm_term || attribution.term || '', 120),
    content: clean(req.body?.utm_content || attribution.content || '', 120),
    utmId: clean(req.body?.utm_id || attribution.utmId || '', 120),
    experimentKey: clean(req.body?.ab_experiment || attribution.experimentKey || '', 100).toLowerCase(),
    experimentVariant: clean(req.body?.ab_variant || attribution.experimentVariant || '', 10).toUpperCase(),
    channel: clean(req.body?.utm_channel || attribution.channel || '', 80),
    platform: clean(req.body?.utm_platform || attribution.platform || '', 80),
    placement: clean(req.body?.utm_placement || attribution.placement || '', 120),
    creative: clean(req.body?.utm_creative || attribution.creative || '', 120),
    audience: clean(req.body?.utm_audience || attribution.audience || '', 120),
    clickId: clean(req.body?.clickId || attribution.clickId || '', 160),
    clickIdType: clean(req.body?.clickIdType || attribution.clickIdType || '', 40),
    attributionMethod: clean(attribution.attributionMethod || 'direct', 40),
    referrerHost: clean(attribution.referrerHost || '', 160),
    landingPath: clean(attribution.landingPath || '', 500),
    targetUrl,
    targetHost,
    direction: clickDirection(targetUrl, req.get('host')),
    device: deviceFromUa(ua),
    browser: browserFromUa(ua),
    os: osFromUa(ua),
    hour: new Date().getHours()
  });
}

async function recordExperimentExposure(AnalyticsEvent, req, campaigns = []) {
  if (!campaigns.length) return;
  const ua = req.get('user-agent') || '';
  const recorded = req.session.experimentExposures || {};
  const fresh = campaigns.filter((campaign) => {
    const key = clean(campaign.experimentKey, 100).toLowerCase();
    return key && recorded[key] !== String(campaign._id);
  });
  if (!fresh.length) return;
  await AnalyticsEvent.insertMany(fresh.map((campaign) => ({
    type: 'experiment_exposure',
    path: '/',
    fullPath: '/',
    sessionId: clean(req.sessionID || '', 120),
    user: req.session?.user?.id,
    role: req.session?.user?.role || 'guest',
    ipHash: ipHash(req.ip),
    userAgent: clean(ua, 500),
    source: campaign.utmSource || 'homepage',
    medium: campaign.utmMedium || 'campaign-ab',
    campaign: campaign.utmCampaign || 'none',
    content: campaign.utmContent || '',
    utmId: campaign.utmId || '',
    experimentKey: clean(campaign.experimentKey, 100).toLowerCase(),
    experimentVariant: clean(campaign.experimentVariant, 10).toUpperCase(),
    device: deviceFromUa(ua),
    browser: browserFromUa(ua),
    os: osFromUa(ua),
    hour: new Date().getHours()
  })), { ordered: false });
  req.session.experimentExposures = { ...recorded };
  for (const campaign of fresh) req.session.experimentExposures[clean(campaign.experimentKey, 100).toLowerCase()] = String(campaign._id);
}

module.exports = {
  analyticsMiddleware,
  analyticsSummary,
  cleanLandingPath,
  mergeAttribution,
  recordClick,
  recordExperimentExposure,
  referrerAttribution,
  CLICK_ID_KEYS,
  TRACKING_QUERY_KEYS,
  UTM_KEYS
};
