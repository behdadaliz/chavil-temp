/* Chavill JS chunk: core utilities, navigation, product card helpers. */

/* --------------------------------------------------------------------------
 * PWA install capture.
 *
 * This block runs at parse time, deliberately before anything else in the
 * bootstrap. Chrome fires `beforeinstallprompt` as soon as the manifest and the
 * service worker satisfy the install criteria, which is well before the first
 * network round-trip finishes. The listener used to be attached at the end of
 * init(), after four awaited requests, so the event had already fired and been
 * discarded - which is why the install button never appeared.
 * -------------------------------------------------------------------------- */
var chavillInstallPromptEvent = null;
var chavillAppInstalled = false;
var chavillInstallSubscribers = [];

function pwaLog(...args) {
  // Diagnosable in the field without shipping noise: enable by setting
  // localStorage.chavillPwaDebug = '1'.
  try {
    if (localStorage.getItem('chavillPwaDebug') === '1') console.info('[chavill:pwa]', ...args);
  } catch { /* storage blocked */ }
}

function notifyInstallSubscribers(reason) {
  pwaLog('state change:', reason, { hasPrompt: !!chavillInstallPromptEvent, installed: chavillAppInstalled });
  chavillInstallSubscribers.forEach((fn) => { try { fn(reason); } catch { /* subscriber failed */ } });
}

// The inline snippet in <head> parks anything that fired before this chunk ran.
chavillInstallPromptEvent = window.__chavillBip || null;
chavillAppInstalled = window.__chavillInstalled === true;

window.addEventListener('chavill:bip', () => {
  chavillInstallPromptEvent = window.__chavillBip || null;
  notifyInstallSubscribers('beforeinstallprompt');
});
window.addEventListener('chavill:installed', () => {
  chavillAppInstalled = true;
  chavillInstallPromptEvent = null;
  notifyInstallSubscribers('appinstalled');
});

// Kept as a direct fallback for any environment where the inline snippet was
// stripped; whichever path fires first wins and the other is a no-op.
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  chavillInstallPromptEvent = event;
  notifyInstallSubscribers('beforeinstallprompt');
});
window.addEventListener('appinstalled', () => {
  chavillAppInstalled = true;
  chavillInstallPromptEvent = null;
  notifyInstallSubscribers('appinstalled');
});

var CSRF = '';
var currentAuth = { user: null, loaded: false };
var productState = { loaded: false, cart: new Set(), cartItems: [], wishlist: new Set() };
var lastUnreadNotificationCount = null;
var notificationPollTimer = null;
var lastNotificationRefreshAt = 0;
var headerSearchTimer = null;
var realtimeReconnectTimer = null;
var realtimeReconnectDelay = 5000;
var realtimeLifecycleBound = false;
var ticketRealtimeState = { socket: null, loader: null, config: null };
var announcedNotificationIds = (() => {
  try { return new Set(JSON.parse(sessionStorage.getItem('chavillAnnouncedNotifications') || '[]')); } catch { return new Set(); }
})();
var CHAVILL_PAGE_STATE = (() => {
  try { return JSON.parse(document.getElementById('chavill-page-state')?.textContent || '{}'); } catch { return {}; }
})();
var ADMIN_PANEL_PATH = /^\/[a-zA-Z0-9][a-zA-Z0-9_-]{7,80}$/.test(CHAVILL_PAGE_STATE.adminPanelPath || '')
  ? CHAVILL_PAGE_STATE.adminPanelPath
  : '';

function applyAppearanceTheme(theme = 'forest') {
  const safeTheme = ['forest', 'ocean', 'plum'].includes(theme) ? theme : 'forest';
  document.documentElement.dataset.theme = safeTheme;
  localStorage.setItem('chavillAppearanceTheme', safeTheme);
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) themeMeta.content = { forest: '#0f6b4f', ocean: '#176b87', plum: '#70507d' }[safeTheme];
}
applyAppearanceTheme(localStorage.getItem('chavillAppearanceTheme') || 'forest');

var $ = (selector) => document.querySelector(selector);
var $$ = (selector) => [...document.querySelectorAll(selector)];
/* --------------------------------------------------------------------------
 * Money formatting: two functions, one rule.
 *
 *   fmt(n)      -> PLAIN TEXT. The default. Never contains markup. Use this
 *                  for textContent, input values, title/alt/aria-label, option
 *                  labels, toasts, notifications, exports, emails and SMS.
 *   fmtHtml(n)  -> HTML. Only ever interpolated into a template that is about
 *                  to be assigned to innerHTML.
 *
 * If you are not certain which one you need, it is fmt(). The name of the other
 * one says "Html" precisely so that using it anywhere but a markup context
 * reads wrong on the line it is written.
 * -------------------------------------------------------------------------- */
var fmt = (number) => (number || 0).toLocaleString('fa-IR') + ' تومان';
// HTML: the amount plus the drawn تومان mark. The visually hidden span keeps the
// price readable to screen readers and intact when copied, while the SVG (which
// references the sprite in the page shell) carries the visual mark.
var TOMAN_MARK_HTML = '<svg class="toman-mark" viewBox="0 0 209.2 124" role="img" aria-label="تومان" focusable="false"><use href="#tomanMark"/></svg>';
var fmtHtml = (number) => (number || 0).toLocaleString('fa-IR') + '<span class="sr-only" aria-hidden="true"> تومان</span>' + TOMAN_MARK_HTML;
var jalaliFormatter = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { year: 'numeric', month: '2-digit', day: '2-digit' });
var jalaliDateTimeFormatter = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });

// A price built as HTML that reaches a text context used to be printed at the
// customer as raw markup. It is folded back to its readable form first, so the
// worst a mistake can do is lose the drawn mark -- never show tags. The bug is
// still visible to whoever is looking, because the mark quietly disappears.
const PRICE_MARKUP = /<span class="sr-only"[^>]*>\s*(تومان)\s*<\/span>\s*<svg class="toman-mark"[\s\S]*?<\/svg>/g;

function stripPriceMarkup(value) {
  return String(value).replace(PRICE_MARKUP, ' $1');
}

function escapeHtml(value = '') {
  return stripPriceMarkup(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

function safeHref(value, fallback = '#') {
  const text = String(value || '').trim();
  if (text.startsWith('/') && !text.startsWith('//')) return escapeHtml(text);
  try {
    const url = new URL(text, location.origin);
    return ['http:', 'https:'].includes(url.protocol) ? escapeHtml(url.toString()) : fallback;
  } catch {
    return fallback;
  }
}

function loadTicketSocketClient() {
  if (window.io) return Promise.resolve(window.io);
  if (ticketRealtimeState.loader) return ticketRealtimeState.loader;
  ticketRealtimeState.loader = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = '/socket.io/socket.io.js';
    script.async = true;
    script.dataset.ticketSocketClient = 'true';
    script.addEventListener('load', () => window.io ? resolve(window.io) : reject(new Error('کتابخانه گفت‌وگوی زنده آماده نشد')), { once: true });
    script.addEventListener('error', () => reject(new Error('اتصال گفت‌وگوی زنده در دسترس نیست')), { once: true });
    document.head.append(script);
  }).catch((error) => {
    ticketRealtimeState.loader = null;
    throw error;
  });
  return ticketRealtimeState.loader;
}

function disconnectTicketRealtime() {
  const socket = ticketRealtimeState.socket;
  ticketRealtimeState.config = null;
  if (!socket) return;
  socket.emit('ticket:leave');
  socket.removeAllListeners();
  socket.disconnect();
  ticketRealtimeState.socket = null;
}

async function connectTicketRealtime({ ticketId = '', admin = false, onUpdate, onStatus } = {}) {
  if ((!ticketId && !admin) || typeof onUpdate !== 'function') {
    disconnectTicketRealtime();
    return false;
  }
  const requestedConfig = { ticketId: String(ticketId || ''), admin: Boolean(admin), onUpdate, onStatus };
  ticketRealtimeState.config = requestedConfig;
  try {
    const ioFactory = await loadTicketSocketClient();
    if (ticketRealtimeState.config !== requestedConfig) return false;
    if (!ticketRealtimeState.socket) {
      ticketRealtimeState.socket = ioFactory({ path: '/socket.io', autoConnect: false, transports: ['websocket', 'polling'], reconnection: true, reconnectionAttempts: 8, timeout: 10000 });
    }
    const socket = ticketRealtimeState.socket;
    socket.removeAllListeners('ticket:update');
    socket.on('ticket:update', (event) => ticketRealtimeState.config?.onUpdate?.(event));
    const join = () => {
      const config = ticketRealtimeState.config;
      if (!config) return;
      const eventName = config.admin ? 'ticket:admin:join' : 'ticket:join';
      const payload = config.admin ? undefined : {
        ticketId: config.ticketId,
        ticketToken: localStorage.getItem('supportTicketToken') || ''
      };
      const acknowledge = (error, response) => config.onStatus?.(!error && response?.ok, error?.message || response?.message || '');
      if (config.admin) socket.timeout(8000).emit(eventName, acknowledge);
      else socket.timeout(8000).emit(eventName, payload, acknowledge);
    };
    socket.removeAllListeners('connect');
    socket.on('connect', join);
    if (!socket.connected) socket.connect();
    else join();
    return true;
  } catch (error) {
    ticketRealtimeState.config?.onStatus?.(false, error.message);
    return false;
  }
}

window.addEventListener('pagehide', disconnectTicketRealtime);

function stablePayloadSignature(value) {
  const normalize = (entry) => {
    if (Array.isArray(entry)) return entry.map(normalize);
    if (entry && typeof entry === 'object') {
      return Object.keys(entry).sort().reduce((result, key) => {
        if (entry[key] !== undefined) result[key] = normalize(entry[key]);
        return result;
      }, {});
    }
    return typeof entry === 'string' ? entry.trim() : entry;
  };
  return JSON.stringify(normalize(value));
}

function formDataSignature(formData) {
  const values = [];
  for (const [key, value] of formData.entries()) {
    values.push([key, typeof File !== 'undefined' && value instanceof File
      ? { name: value.name, size: value.size, type: value.type, lastModified: value.lastModified }
      : String(value)]);
  }
  return stablePayloadSignature(values);
}

function whenVisible(element, callback, rootMargin = '240px') {
  if (!element || typeof callback !== 'function') return;
  if (!('IntersectionObserver' in window)) {
    callback();
    return;
  }
  const observer = new IntersectionObserver((entries) => {
    if (!entries.some((entry) => entry.isIntersecting)) return;
    observer.disconnect();
    callback();
  }, { rootMargin });
  observer.observe(element);
}

function setupFormValidationGuard() {
  if (window.chavillFormValidationBound) return;
  window.chavillFormValidationBound = true;
  document.addEventListener('submit', (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement) || form.noValidate || form.checkValidity()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    form.reportValidity();
  }, true);
}

// A control with no name is still a control the user can type into. The admin
// variant editor binds its volume/price/stock inputs by data-attribute and
// composes the payload from them at submit time, so none of them carry a name.
// Skipping unnamed fields meant a variant edit -- changing a stock number, the
// single most common admin action -- produced a signature identical to the one
// captured when the editor opened, and the save was refused with "nothing to
// save" before it ever reached the server. Unnamed fields get a positional key
// instead, which is stable for as long as the form is on screen and changes
// when rows are added or removed, so those count as edits too.
function fieldSignatureKey(field, index) {
  return field.name || `@${index}:${field.tagName.toLowerCase()}`;
}

function formValueSignature(form) {
  const values = {};
  const fields = [...(form?.elements || [])];
  for (const [index, field] of fields.entries()) {
    if (field.disabled || field.type === 'file' || field.type === 'submit' || field.type === 'button') continue;
    const name = fieldSignatureKey(field, index);
    if (['checkbox', 'radio'].includes(field.type)) {
      if (field.type === 'radio' && !field.checked) continue;
      if (field.type === 'checkbox') {
        if (!Object.prototype.hasOwnProperty.call(values, name)) values[name] = [];
        if (field.checked) values[name].push(field.value || true);
        continue;
      }
    }
    if (field.multiple) values[name] = [...field.selectedOptions].map((option) => option.value);
    else values[name] = field.value;
  }
  return stablePayloadSignature(values);
}

/**
 * Sidebar unread dots.
 *
 * The server decides which sections have something new for this account; this
 * only paints the answer. Sections with no dot in the payload have their dot
 * removed, so a cleared section clears on the very next refresh rather than
 * waiting for a reload.
 */
async function refreshPanelUnread() {
  const nav = document.querySelector('.premium-panel > .side');
  if (!nav) return;
  const payload = await api('/panel/unread', { cacheTtl: 0 }).catch(() => null);
  if (!payload?.unread) return;
  for (const [section, isUnread] of Object.entries(payload.unread)) {
    const link = nav.querySelector(`a[href="#${section}"]`);
    if (!link) continue;
    let dot = link.querySelector('.unread-dot');
    if (isUnread) {
      if (!dot) {
        dot = document.createElement('span');
        dot.className = 'unread-dot';
        link.appendChild(dot);
      }
      dot.removeAttribute('hidden');
    } else if (dot) {
      dot.setAttribute('hidden', '');
    }
  }
}

/**
 * Record that the viewer is looking at this section, then repaint.
 *
 * Called when a section is actually rendered. That is also what stops an open
 * view from badging itself: an event arriving in the section already on screen
 * re-stamps it as seen instead of raising a dot.
 */
async function markPanelSectionSeen(section) {
  const name = String(section || '').replace('#', '');
  if (!name || !document.querySelector('.premium-panel > .side')) return;
  await api(`/panel/unread/${encodeURIComponent(name)}/seen`, { method: 'POST' }).catch(() => null);
  await refreshPanelUnread();
}

function readStoredIdList(key, limit = 50) {
  try {
    const value = JSON.parse(localStorage.getItem(key) || '[]');
    if (!Array.isArray(value)) return [];
    return [...new Set(value.map((item) => String(item || '').trim()).filter(Boolean))].slice(-limit);
  } catch {
    return [];
  }
}

function faDate(value, withTime = true) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return (withTime ? jalaliDateTimeFormatter : jalaliFormatter).format(date);
}

function supportTicketStatusLabel(status = '') {
  return ({
    open: 'باز',
    pending_user: 'در انتظار کاربر',
    answered: 'پاسخ داده شده',
    closed: 'بسته'
  })[status] || 'باز';
}

function supportTicketPriorityLabel(priority = '') {
  return ({
    low: 'کم',
    normal: 'عادی',
    high: 'مهم',
    urgent: 'فوری'
  })[priority] || 'عادی';
}

function gregorianToJalaliInput(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const parts = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC' })
    .formatToParts(date)
    .reduce((acc, part) => ({ ...acc, [part.type]: part.value }), {});
  return `${parts.year}/${parts.month}/${parts.day} ${parts.hour || '00'}:${parts.minute || '00'}`.replace(/‎/g, '');
}
function jalaliToGregorianIso(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) {
    const iso = text.includes('T') ? text : text.replace(' ', 'T');
    if (/Z$|[+-]\d{2}:?\d{2}$/.test(iso)) return iso;
    if (iso.length === 10) return `${iso}T00:00:00.000Z`;
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(iso)) return `${iso}:00.000Z`;
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(iso)) return `${iso}.000Z`;
    return `${iso}Z`;
  }
  const normalized = text.replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)).replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
  const match = normalized.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:[\sT]+(\d{1,2})(?::(\d{1,2}))?)?$/);
  if (!match) return text;
  const [, jyText, jmText, jdText, hourText = '00', minuteText = '00'] = match;
  const [jy, jm, jd, hour, minute] = [jyText, jmText, jdText, hourText, minuteText].map(Number);
  if ([jy, jm, jd, hour, minute].some(Number.isNaN)) return text;
  const g = jalaliToGregorian(jy, jm, jd);
  return `${g.gy}-${String(g.gm).padStart(2, '0')}-${String(g.gd).padStart(2, '0')}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00.000Z`;
}

function jalaliToGregorian(jy, jm, jd) {
  jy += 1595;
  let days = -355668 + (365 * jy) + (Math.floor(jy / 33) * 8) + Math.floor(((jy % 33) + 3) / 4) + jd + (jm < 7 ? (jm - 1) * 31 : ((jm - 7) * 30) + 186);
  let gy = 400 * Math.floor(days / 146097);
  days %= 146097;
  if (days > 36524) {
    gy += 100 * Math.floor(--days / 36524);
    days %= 36524;
    if (days >= 365) days++;
  }
  gy += 4 * Math.floor(days / 1461);
  days %= 1461;
  if (days > 365) {
    gy += Math.floor((days - 1) / 365);
    days = (days - 1) % 365;
  }
  let gd = days + 1;
  const salA = [0, 31, ((gy % 4 === 0 && gy % 100 !== 0) || (gy % 400 === 0)) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  let gm = 0;
  for (gm = 1; gm <= 12 && gd > salA[gm]; gm++) gd -= salA[gm];
  return { gy, gm, gd };
}

const TRACKING_QUERY_PARAMETERS = [
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content',
  'utm_id', 'utm_channel', 'utm_platform', 'utm_placement', 'utm_creative',
  'utm_audience', 'campaign_id', 'ab_experiment', 'ab_variant',
  'gclid', 'dclid', 'wbraid', 'gbraid', 'fbclid', 'msclkid', 'ttclid',
  'twclid', 'li_fat_id', 'sccid', 'epik'
];

function captureAndCleanTrackingUrl() {
  try {
    const url = new URL(location.href);
    const captured = {};
    for (const key of TRACKING_QUERY_PARAMETERS) {
      const value = url.searchParams.get(key);
      if (value !== null) captured[key] = value.slice(0, 160);
      url.searchParams.delete(key);
    }
    if (!Object.keys(captured).length) return null;
    window.chavillLandingAttribution = Object.freeze({
      parameters: captured,
      landingPath: location.pathname,
      referrer: document.referrer || '',
      capturedAt: new Date().toISOString()
    });
    const query = url.searchParams.toString();
    const cleanUrl = `${url.pathname}${query ? `?${query}` : ''}${url.hash}`;
    history.replaceState(history.state, '', cleanUrl);
    return window.chavillLandingAttribution;
  } catch {
    return null;
  }
}

async function init() {
  captureAndCleanTrackingUrl();
  setupModalHistoryGuard();
  renderNavShell();
  bindNavInteractions();
  setupSearchSuggestions();
  setupDesktopCategoryMenu();
  bindGlobalActionDelegates();
  bindImageFallbacks();
  setupFormValidationGuard();
  setupMarketingClickTracking();
  document.body.insertAdjacentHTML('beforeend', '<div class="toast"></div>');

  // Before any awaited request: registering the worker is part of what makes the
  // app installable, and the install button must not wait on the network.
  setupPwa();
  setupStandaloneShell();

  // The document is complete and styled at this point, so stop covering it. The
  // loader used to lift only after four sequential requests had finished, which
  // left a finished page hidden behind a spinner for over a second.
  document.body.classList.add('is-ready');

  // These three are independent of one another; running them one after another
  // meant the page's own content request could not start until three round trips
  // had completed. api() still fetches a CSRF token on demand before any
  // mutating request, so nothing depends on the old ordering.
  const csrfReady = refreshCsrfToken().catch(() => { CSRF = ''; });
  const settingsReady = applyPublicSiteSettings().catch(() => {});
  const authReady = refreshAuthNavigation();

  setupLiveUpdates();
  setupVersionWatcher();
  // The steppers are rendered with their quantities by the server; the header
  // badge is not, so it is filled in from the same state once it is loaded.
  loadProductState().then(refreshCartBadge).catch(() => {});

  // route() reads the session (ADMIN_PANEL_PATH, currentAuth), so that one call
  // still resolves first -- the other two no longer stand in front of it.
  await authReady;
  await Promise.all([route(), csrfReady, settingsReady]);
}

function bindGlobalActionDelegates() {
  document.addEventListener('click', (event) => {
    const button = event.target.closest('button, a');
    if (!button) return;

    if (button.dataset.action === 'logout') {
      event.preventDefault();
      logout();
      return;
    }

    if (button.dataset.checkoutDisabled === 'true' || (button.tagName === 'A' && button.getAttribute('href') === '/checkout' && window.chavillCheckoutEnabled === false)) {
      event.preventDefault();
      toast('عملیات ناموفق بود');
      return;
    }

    if (button.dataset.cartAdd) {
      event.preventDefault();
      const sourceSelector = button.dataset.variantSource || '';
      const select = sourceSelector ? $(sourceSelector) : null;
      const variantSku = button.dataset.variantSku || select?.value || undefined;
      if (button.dataset.volumeRequired === 'true' && !variantSku) {
        if (typeof openProductVolumePrompt === 'function') {
          openProductVolumePrompt(button.dataset.cartAdd, select || $('#variantSku'), button);
        } else {
          toast('لطفاً حجم موردنظر را انتخاب کنید');
          select?.focus();
        }
        return;
      }
      addCart(button.dataset.cartAdd, variantSku, button);
      return;
    }

    if (button.dataset.variantPicker) {
      event.preventDefault();
      openVariantPicker(button.dataset.variantPicker, button);
      return;
    }

    // The card's eye button. Delegated here with the rest of the card's
    // actions, so it works on every surface the shared card renders on --
    // the homepage strips, the catalogue, related products and compare --
    // without each of them binding it again.
    if (button.dataset.quickView) {
      event.preventDefault();
      if (typeof openQuickView === 'function') openQuickView(button.dataset.quickView, button);
      else location.href = `/product/${encodeURIComponent(button.dataset.quickView)}`;
      return;
    }

    if (button.dataset.productCartStep) {
      event.preventDefault();
      changeProductCardQuantity(button);
      return;
    }

    if (button.dataset.cartRetry !== undefined) {
      event.preventDefault();
      loadCart();
      return;
    }

    if (button.dataset.homeRetry !== undefined) {
      event.preventDefault();
      loadHome();
      return;
    }

    if (button.dataset.securityRetry !== undefined) {
      event.preventDefault();
      securityPanel();
      return;
    }

    if (button.dataset.panelRetry !== undefined) {
      event.preventDefault();
      panel();
      return;
    }

    if (button.dataset.favorite) {
      event.preventDefault();
      favorite(button.dataset.favorite, button);
      return;
    }

    if (button.dataset.compare) {
      event.preventDefault();
      toggleCompare(button.dataset.compare, button);
      return;
    }

    if (button.dataset.discussionDelete) {
      event.preventDefault();
      deleteProductDiscussion(button.dataset.productId, button.dataset.discussionDelete, button);
      return;
    }

    if (button.dataset.saveLater) {
      event.preventDefault();
      saveForLater(button.dataset.saveLater, button.dataset.variantSku || '', button);
      return;
    }

    if (button.dataset.moveCart) {
      event.preventDefault();
      moveToCart(button.dataset.moveCart, button.dataset.variantSku || '', button);
      return;
    }

    if (button.dataset.cartRemove) {
      event.preventDefault();
      removeCart(button.dataset.cartRemove, button.dataset.variantSku || '', button);
    }
  });
}

/**
 * Persian and Arabic digits as Latin ones.
 *
 * Phone keypads and pasted text both produce ۰۹… as often as 09…, and every
 * pattern the site checks a number against is written in Latin digits.
 */
function latinDigits(value = '') {
  return String(value)
    .replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d))
    .replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
}

function bindImageFallbacks() {
  document.addEventListener('error', (event) => {
    const image = event.target;
    if (!(image instanceof HTMLImageElement) || image.dataset.fallbackApplied === 'true') return;
    image.dataset.fallbackApplied = 'true';
    image.src = image.dataset.imageFallback || '/img-placeholder.svg';
  }, true);
}





document.addEventListener('click', (event) => {
  if (!event.target.closest('[data-back-to-top]')) return;
  window.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
});
function setupMarketingClickTracking() {
  if (window.chavillMarketingClicksBound) return;
  window.chavillMarketingClicksBound = true;
  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[href]');
    if (!link) return;
    const url = new URL(link.href, location.origin);
    const utmKeys = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id', 'utm_channel', 'utm_platform', 'utm_placement', 'utm_creative', 'utm_audience'];
    const hasUtm = utmKeys.some((key) => url.searchParams.has(key));
    const isOutbound = url.origin !== location.origin;
    if (!hasUtm && !isOutbound && !link.dataset.campaign) return;
    const payload = {
      targetUrl: url.href,
      page: location.href,
      path: location.pathname,
      utm_source: url.searchParams.get('utm_source') || link.dataset.utmSource || '',
      utm_medium: url.searchParams.get('utm_medium') || link.dataset.utmMedium || '',
      utm_campaign: url.searchParams.get('utm_campaign') || link.dataset.campaign || '',
      utm_term: url.searchParams.get('utm_term') || '',
      utm_content: url.searchParams.get('utm_content') || link.textContent.trim().slice(0, 80),
      utm_id: url.searchParams.get('utm_id') || link.dataset.utmId || '',
      utm_channel: url.searchParams.get('utm_channel') || link.dataset.utmChannel || '',
      utm_platform: url.searchParams.get('utm_platform') || link.dataset.utmPlatform || '',
      utm_placement: url.searchParams.get('utm_placement') || link.dataset.utmPlacement || '',
      utm_creative: url.searchParams.get('utm_creative') || link.dataset.utmCreative || '',
      utm_audience: url.searchParams.get('utm_audience') || link.dataset.utmAudience || ''
    };
    const body = JSON.stringify(payload);
    if (navigator.sendBeacon) {
      navigator.sendBeacon('/api/analytics/click', new Blob([body], { type: 'application/json' }));
      return;
    }
    fetch('/api/analytics/click', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body, keepalive: true }).catch(() => {});
  }, { capture: true });
}

function setupLiveUpdates() {
  if (window.chavillRealtime) return;
  const refreshCurrentPage = async () => {
    productState.loaded = false;
    const page = location.pathname.replace(/\/$/, '') || '/';
    if (page === '/' || page === '/index') await loadHome();
    if (page === '/products') await loadProducts('#products', location.search);
    if (page === '/product' || page.startsWith('/product/')) await loadProductDetail();
    if (page === '/cart') await loadCart();
    if (page === '/checkout') await checkout(true);
    if (page === ADMIN_PANEL_PATH && currentAuth.user?.role === 'admin') {
      const section = (location.hash || '#dashboard').replace('#', '');
      if (section === 'notifications' && typeof renderAdminNotifications === 'function') await renderAdminNotifications({ recordVisit: false });
      else await renderAdminSection();
    }
    if (page === '/user-panel') await panel();
    // A live event can make a section unread while the viewer is sitting on a
    // different one, so the dots are repainted whenever anything arrives.
    refreshPanelUnread();
  };
  const refreshSafely = () => refreshCurrentPage().catch(() => {});
  let liveRefreshPromise = null;
  const handleEvent = () => {
    invalidateApiCache();
    if (liveRefreshPromise) return liveRefreshPromise;
    liveRefreshPromise = (async () => {
      await refreshCurrentPage().catch(() => {});
      const page = location.pathname.replace(/\/$/, '') || '/';
      const currentSectionHydratesNotifications = page === '/user-panel'
        || (page === ADMIN_PANEL_PATH && (location.hash || '#dashboard') === '#notifications');
      if (currentAuth.user && !currentSectionHydratesNotifications) {
        await refreshNotificationIndicator(currentAuth.user, { announce: true }).catch(() => {});
      }
    })().finally(() => { liveRefreshPromise = null; });
    return liveRefreshPromise;
  };
  const eventNames = ['cart:update', 'content:update', 'order:update', 'admin:update'];
  const startEventStream = () => {
    if (window.chavillRealtime || !window.EventSource || document.hidden || navigator.onLine === false) return;
    const source = new EventSource('/api/events', { withCredentials: true });
    window.chavillRealtime = source;
    eventNames.forEach((eventName) => source.addEventListener(eventName, handleEvent));
    source.onopen = () => {
      realtimeReconnectDelay = 5000;
      if (realtimeReconnectTimer) clearTimeout(realtimeReconnectTimer);
      realtimeReconnectTimer = null;
    };
    source.onerror = () => {
      source.close();
      if (window.chavillRealtime === source) window.chavillRealtime = null;
      if (realtimeReconnectTimer) clearTimeout(realtimeReconnectTimer);
      realtimeReconnectTimer = setTimeout(() => {
        realtimeReconnectTimer = null;
        setupLiveUpdates();
      }, realtimeReconnectDelay);
      realtimeReconnectDelay = Math.min(realtimeReconnectDelay * 2, 60_000);
    };
  };
  if (!realtimeLifecycleBound) {
    realtimeLifecycleBound = true;
    window.addEventListener('online', () => {
      if (realtimeReconnectTimer) clearTimeout(realtimeReconnectTimer);
      realtimeReconnectTimer = null;
      realtimeReconnectDelay = 5000;
      setupLiveUpdates();
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && !window.chavillRealtime) setupLiveUpdates();
    });
  }
  startEventStream();
}

function setupVersionWatcher() {
  let lastCheckedAt = 0;
  const check = async () => {
    if (document.hidden || Date.now() - lastCheckedAt < 4 * 60 * 1000) return;
    lastCheckedAt = Date.now();
    const storedVersion = localStorage.getItem('chavillVersion');
    const lastReload = Number(sessionStorage.getItem('chavillVersionReloadAt') || 0);
    try {
      const response = await fetch('/api/version', { credentials: 'include', cache: 'no-store' });
      const { version } = await response.json();
      if (!version) return;
      if (!storedVersion) {
        localStorage.setItem('chavillVersion', version);
        return;
      }
      if (storedVersion !== version && Date.now() - lastReload > 30000) {
        localStorage.setItem('chavillVersion', version);
        sessionStorage.setItem('chavillVersionReloadAt', String(Date.now()));
        const url = new URL(location.href);
        url.searchParams.set('_v', version.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24));
        location.replace(url.toString());
      }
    } catch {}
  };
  lastCheckedAt = 0;
  check();
  setInterval(check, 5 * 60 * 1000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) check();
  });
}

function clientNavigationTarget(value = '') {
  try {
    const url = new URL(String(value || '').trim(), window.location.origin);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
  } catch {
    return '';
  }
}

function toast(message) {
  const element = $('.toast') || document.body.appendChild(Object.assign(document.createElement('div'), { className: 'toast' }));
  element.textContent = message;
  element.style.display = 'block';
  setTimeout(() => {
    element.style.display = 'none';
  }, 3500);
}

function setButtonBusy(button, busy, busyLabel = 'در حال انجام…') {
  if (!button) return;
  if (busy) {
    button.dataset.idleLabel = button.textContent;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    if (!button.classList.contains('icon-btn')) button.textContent = busyLabel;
    return;
  }
  button.disabled = false;
  button.removeAttribute('aria-busy');
  if (button.dataset.idleLabel !== undefined) {
    if (!button.classList.contains('icon-btn')) button.textContent = button.dataset.idleLabel;
    delete button.dataset.idleLabel;
  }
}

async function applyPublicSiteSettings() {
  const rows = await api('/settings/public').catch(() => []);
  const settings = Object.fromEntries((Array.isArray(rows) ? rows : []).map((row) => [row.key, row.value]));
  window.chavillCheckoutEnabled = settings.checkoutEnabled !== false;
  document.querySelectorAll('[data-site-message]').forEach((item) => item.remove());
  const nav = document.querySelector('.nav');
  const supportEnabled = settings.supportEnabled !== false;
  const supportAvailability = document.querySelector('.support-availability');
  if (supportAvailability) {
    supportAvailability.classList.toggle('is-disabled', !supportEnabled);
    supportAvailability.innerHTML = `<i></i> ${supportEnabled ? 'پاسخ‌گویی فعال' : 'پاسخ‌گویی غیرفعال'}`;
    const supportSubmit = document.querySelector('#contactForm button[type="submit"]');
    if (supportSubmit) {
      supportSubmit.disabled = !supportEnabled;
      supportSubmit.textContent = supportEnabled ? 'شروع گفت‌وگو' : 'پشتیبانی غیرفعال است';
    }
  }
  if (!nav) return;
  if (settings.maintenance?.enabled && settings.maintenance.message) {
    nav.insertAdjacentHTML('afterend', `<aside class="site-message maintenance" data-site-message><span class="site-message-content">${escapeHtml(settings.maintenance.message)}</span><button type="button" aria-label="بستن پیام">×</button></aside>`);
  }
  if (document.querySelector('main[data-page="home"]')) {
    const legacy = settings.announcementBar?.enabled && settings.announcementBar.message
      ? [{ id: 'legacy', type: 'text', enabled: true, message: settings.announcementBar.message, link: settings.announcementBar.link || '', pinned: true }]
      : [];
    const bars = Array.isArray(settings.announcementBars) ? settings.announcementBars : legacy;
    const visibleBars = bars.filter((bar) => bar?.enabled !== false);
    const markup = (bar) => {
      const visual = bar.type === 'banner'
        ? `<img class="site-message-banner" src="${escapeHtml(bar.image || '/img-placeholder.svg')}" alt="${escapeHtml(bar.alt || 'اطلاع‌رسانی چویل')}">`
        : `<span>${escapeHtml(bar.message || '')}</span>`;
      const content = bar.link
        ? `<a class="site-message-content" href="${escapeHtml(bar.link)}">${visual}</a>`
        : `<span class="site-message-content">${visual}</span>`;
      return `<aside class="site-message announcement ${bar.type === 'banner' ? 'is-banner' : 'is-text'} is-pinned" data-site-message>${content}</aside>`;
    };
    const announcementMarkup = visibleBars.map(markup).join('');
    if (announcementMarkup) nav.insertAdjacentHTML('beforebegin', announcementMarkup);
  }
  document.querySelectorAll('[data-site-message] > button').forEach((button) => button.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    const message = button.parentElement;
    message.remove();
  }));
}

async function refreshCsrfToken() {
  if (navigator.onLine === false) throw new Error('اتصال اینترنت در دسترس نیست');
  const secHeaders = window.ChavilSecurity?.getSecurityHeaders?.() || {};
  const response = await fetch('/api/csrf?_=' + Date.now(), {
    credentials: 'include',
    cache: 'no-store',
    headers: secHeaders
  });
  const payload = await response.json().catch(() => ({}));
  window.ChavilSecurity?.handleApiResponse?.(response.status, payload);
  if (!response.ok || !payload.csrfToken) throw new Error(payload.message || 'دریافت اعتبار فرم ممکن نشد');
  if (payload.deviceKey) window.ChavilSecurity?.setDeviceKey?.(payload.deviceKey);
  CSRF = payload.csrfToken;
  return CSRF;
}

function isCsrfFailure(response, payload = {}) {
  return response.status === 403 && (payload.code === 'CSRF_INVALID' || String(payload.message || '').includes('اعتبار فرم'));
}

var apiInFlightReads = new Map();
var apiInFlightMutations = new Map();
var apiRecentMutations = new Map();
var apiResponseCache = new Map();
var apiReadControllers = new Map();

function invalidateApiCache(tags = []) {
  const requestedTags = new Set(Array.isArray(tags) ? tags : [tags]);
  if (!requestedTags.size) {
    apiResponseCache.clear();
    return;
  }
  for (const [key, entry] of apiResponseCache) {
    if ([...(entry.tags || [])].some((tag) => requestedTags.has(tag))) apiResponseCache.delete(key);
  }
}

function pruneApiCache() {
  const now = Date.now();
  for (const [key, entry] of apiResponseCache) {
    if (entry.expiresAt <= now) apiResponseCache.delete(key);
  }
  while (apiResponseCache.size > 100) apiResponseCache.delete(apiResponseCache.keys().next().value);
}

async function performApiRequest(path, options = {}) {
  const { csrfRetry = false, timeoutMs = 20000, signal: callerSignal, ...fetchOptions } = options;
  const method = String(fetchOptions.method || 'GET').toUpperCase();
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && !CSRF) await refreshCsrfToken();
  const secHeaders = window.ChavilSecurity?.getSecurityHeaders?.() || {};
  const headers = {
    ...secHeaders,
    ...(fetchOptions.headers || {}),
    'content-type': 'application/json',
    'X-Chavil-CSRF': CSRF,
    'CSRF-Token': CSRF
  };

  const requestOptions = {
    credentials: 'include',
    ...fetchOptions,
    headers
  };

  const timeoutController = callerSignal ? null : new AbortController();
  const timeoutId = timeoutController && Number(timeoutMs) > 0
    ? setTimeout(() => timeoutController.abort(), Number(timeoutMs))
    : null;
  requestOptions.signal = callerSignal || timeoutController?.signal;

  if (requestOptions.body && typeof requestOptions.body !== 'string') {
    requestOptions.body = JSON.stringify(requestOptions.body);
  }

  let response;
  try {
    if (navigator.onLine === false) throw Object.assign(new Error('اتصال اینترنت در دسترس نیست'), { offline: true });
    response = await fetch('/api' + path, requestOptions);
  } catch (error) {
    if (callerSignal?.aborted) throw Object.assign(new Error('درخواست قبلی متوقف شد'), { name: 'AbortError', silent: true });
    if (error?.offline) throw error;
    if (timeoutController?.signal.aborted) throw new Error('پاسخ سرور بیش از حد طول کشید؛ دوباره تلاش کنید');
    throw new Error(navigator.onLine ? 'ارتباط با سرور برقرار نشد؛ دوباره تلاش کنید' : 'اتصال اینترنت در دسترس نیست');
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
  const payload = await response.json().catch(() => null);
  window.ChavilSecurity?.handleApiResponse?.(response.status, payload);

  if (response.status === 503 && payload?.maintenance && location.pathname !== '/login') {
    location.reload();
    throw Object.assign(new Error(payload.message), { status: 503, payload });
  }

  if (payload && isCsrfFailure(response, payload) && !csrfRetry) {
    await refreshCsrfToken();
    return performApiRequest(path, { ...options, csrfRetry: true });
  }

  if (!response.ok) {
    const error = new Error(payload?.message || (response.status === 401 ? 'لطفاً مجدداً وارد حساب کاربری خود شوید' : 'عملیات ناموفق بود'));
    error.status = response.status;
    error.payload = payload || { message: error.message };
    error.errorCode = payload?.errorCode || payload?.code || (response.status === 401 ? 'UNAUTHORIZED' : '');
    throw error;
  }

  return payload || {};
}

function friendlyCheckoutError(error) {
  if (!error) return 'عملیات ناموفق بود';
  const payload = error.payload || {};
  const code = String(error.errorCode || payload.errorCode || payload.code || '').trim();
  const hasStatus = Number.isFinite(Number(error.status)) && Number(error.status) > 0;
  if (!hasStatus || error.offline) {
    return 'عملیات ناموفق بود، لطفاً اتصال اینترنت خود را بررسی کرده و دوباره تلاش کنید';
  }
  switch (code) {
    case 'ORDERING_DISABLED':
      return 'عملیات ناموفق بود';
    case 'MISSING_REQUIRED_FIELDS':
      return payload.field && payload.message ? payload.message : 'پر کردن فیلدهای الزامی اجباری است';
    case 'BOX_SELECTION_REQUIRED':
      return 'انتخاب باکس اجباری است';
    case 'PAYMENT_GATEWAY_ERROR':
      return payload.hasAlternativeGateway
        ? 'ارتباط با درگاه پرداخت برقرار نشد، لطفاً درگاه دیگری انتخاب کنید'
        : 'ارتباط با درگاه پرداخت برقرار نشد';
    case 'OUT_OF_STOCK':
      return 'موجودی یکی از کالاهای سبد خرید کافی نیست';
    case 'INVALID_COUPON':
      return 'کد تخفیف نامعتبر یا منقضی است';
    case 'TERMS_NOT_ACCEPTED':
      return 'لطفاً ابتدا شرایط و قوانین را بپذیرید';
    case 'EMPTY_CART':
      return 'سبد خرید شما خالی است';
    case 'INSUFFICIENT_WALLET':
      return 'موجودی کیف پول کافی نیست';
    case 'UNAUTHORIZED':
      return 'لطفاً مجدداً وارد حساب کاربری خود شوید';
    default:
      if (Number(error.status) === 401) return 'لطفاً مجدداً وارد حساب کاربری خود شوید';
      return (payload.message && !String(payload.message).includes('ارتباط با سرور'))
        ? String(payload.message)
        : 'عملیات ناموفق بود';
  }
}

function api(path, options = {}) {
  const method = String(options.method || 'GET').toUpperCase();
  if (!['GET', 'HEAD'].includes(method)) {
    const mutationKey = `${method}:${path}:${stablePayloadSignature(options.body || null)}`;
    if (apiInFlightMutations.has(mutationKey)) return apiInFlightMutations.get(mutationKey);
    const recent = apiRecentMutations.get(mutationKey);
    if (recent && Date.now() - recent.at < 1100) return Promise.resolve(recent.payload);
    const request = performApiRequest(path, options)
      .then((payload) => {
        invalidateApiCache();
        apiRecentMutations.set(mutationKey, { at: Date.now(), payload });
        setTimeout(() => {
          if (apiRecentMutations.get(mutationKey)?.payload === payload) apiRecentMutations.delete(mutationKey);
        }, 1200);
        return payload;
      })
      .finally(() => {
        if (apiInFlightMutations.get(mutationKey) === request) apiInFlightMutations.delete(mutationKey);
      });
    apiInFlightMutations.set(mutationKey, request);
    return request;
  }
  const {
    cacheTtl = 0,
    cacheTags = [],
    forceRefresh = false,
    cancelKey = '',
    ...requestOptions
  } = options;
  const key = `${method}:${path}`;
  pruneApiCache();
  const cached = apiResponseCache.get(key);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) return Promise.resolve(cached.payload);
  if (cached) apiResponseCache.delete(key);
  if (apiInFlightReads.has(key)) return apiInFlightReads.get(key);
  if (cancelKey) {
    apiReadControllers.get(cancelKey)?.abort();
    const controller = new AbortController();
    apiReadControllers.set(cancelKey, controller);
    requestOptions.signal = controller.signal;
  }
  if (forceRefresh) requestOptions.cache = 'reload';
  const request = performApiRequest(path, requestOptions)
    .then((payload) => {
      if (Number(cacheTtl) > 0) {
        if (apiResponseCache.size >= 100) apiResponseCache.delete(apiResponseCache.keys().next().value);
        apiResponseCache.set(key, {
          payload,
          expiresAt: Date.now() + Math.min(Number(cacheTtl), 60_000),
          tags: new Set(Array.isArray(cacheTags) ? cacheTags : [cacheTags])
        });
      }
      return payload;
    })
    .finally(() => {
    if (apiInFlightReads.get(key) === request) apiInFlightReads.delete(key);
    if (cancelKey && apiReadControllers.get(cancelKey)?.signal === requestOptions.signal) apiReadControllers.delete(cancelKey);
  });
  apiInFlightReads.set(key, request);
  return request;
}

async function performApiForm(path, formData, options = {}) {
  const { csrfRetry = false, timeoutMs = 60000, signal: callerSignal, ...fetchOptions } = options;
  if (!CSRF) await refreshCsrfToken();
  const timeoutController = callerSignal ? null : new AbortController();
  const timeoutId = timeoutController && Number(timeoutMs) > 0
    ? setTimeout(() => timeoutController.abort(), Number(timeoutMs))
    : null;
  let response;
  try {
    if (navigator.onLine === false) throw Object.assign(new Error('اتصال اینترنت در دسترس نیست'), { offline: true });
    const secHeaders = window.ChavilSecurity?.getSecurityHeaders?.() || {};
    response = await fetch('/api' + path, {
      credentials: 'include',
      method: fetchOptions.method || 'POST',
      headers: { ...secHeaders, 'X-Chavil-CSRF': CSRF, 'CSRF-Token': CSRF },
      body: formData,
      signal: callerSignal || timeoutController?.signal
    });
  } catch (error) {
    if (callerSignal?.aborted) throw Object.assign(new Error('ارسال قبلی متوقف شد'), { name: 'AbortError', silent: true });
    if (error?.offline) throw error;
    if (timeoutController?.signal.aborted) throw new Error('ارسال فایل بیش از حد طول کشید؛ دوباره تلاش کنید');
    throw new Error(navigator.onLine ? 'ارتباط با سرور برقرار نشد؛ دوباره تلاش کنید' : 'اتصال اینترنت در دسترس نیست');
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
  const payload = await response.json().catch(() => ({ message: 'خطا در ارسال فایل' }));
  window.ChavilSecurity?.handleApiResponse?.(response.status, payload);
  if (response.status === 503 && payload.maintenance && location.pathname !== '/login') {
    location.reload();
    throw Object.assign(new Error(payload.message), { status: 503, payload });
  }
  if (isCsrfFailure(response, payload) && !csrfRetry) {
    await refreshCsrfToken();
    return performApiForm(path, formData, { ...options, csrfRetry: true });
  }
  if (!response.ok) {
    const error = Error(payload.message || 'خطا در ارسال فایل');
    error.status = response.status;
    error.payload = payload;
    throw error;
  }
  return payload;
}

function apiForm(path, formData, options = {}) {
  const method = String(options.method || 'POST').toUpperCase();
  const mutationKey = `FORM:${method}:${path}:${formDataSignature(formData)}`;
  if (apiInFlightMutations.has(mutationKey)) return apiInFlightMutations.get(mutationKey);
  const recent = apiRecentMutations.get(mutationKey);
  if (recent && Date.now() - recent.at < 1100) return Promise.resolve(recent.payload);
  const request = performApiForm(path, formData, options)
    .then((payload) => {
      invalidateApiCache();
      apiRecentMutations.set(mutationKey, { at: Date.now(), payload });
      setTimeout(() => {
        if (apiRecentMutations.get(mutationKey)?.payload === payload) apiRecentMutations.delete(mutationKey);
      }, 1200);
      return payload;
    })
    .finally(() => {
      if (apiInFlightMutations.get(mutationKey) === request) apiInFlightMutations.delete(mutationKey);
    });
  apiInFlightMutations.set(mutationKey, request);
  return request;
}

// The server ships the header with the document; all that is left to do here is
// mark which link is current. Kept as a function so the boot sequence reads the
// same, and so a page served outside the Express shell still degrades quietly.
/**
 * The account control points at signing in until there is an account to point
 * at. Its href is a real page either way, so it still works with no scripting.
 *
 * An admin has no real use for the customer-facing panel as their account
 * destination, so both entries point at ADMIN_PANEL_PATH for them instead --
 * the same value the desktop header's own "پنل مدیریت" button already uses
 * (renderAccountActions, above), and the same one the drawer's menu item
 * uses. This is a second place reading that one source of truth, not a
 * second decision about where an admin's account lives.
 */
/**
 * Where "my account" goes, for one user. The single source of truth.
 *
 * Every account control on the site asks this: the desktop header buttons, the
 * drawer's menu item, the phone's bottom bar, and the installed app's own
 * bottom bar. They used to each decide for themselves, which is how the
 * installed app kept sending admins to the customer panel long after the other
 * entry points had been corrected. Adding a new one is now a matter of reading
 * this, not of remembering a rule.
 */
function accountEntryDestination(user = currentAuth.user) {
  if (!user) return { href: '/login', label: 'ورود', ariaLabel: 'ورود به حساب کاربری', isAdmin: false };
  if (user.role === 'admin') return { href: ADMIN_PANEL_PATH, label: 'پنل مدیریت', ariaLabel: 'پنل مدیریت', isAdmin: true };
  return { href: '/user-panel', label: 'حساب کاربری', ariaLabel: 'حساب کاربری', isAdmin: false };
}

function renderAccountEntries(user) {
  const { href, label, ariaLabel } = accountEntryDestination(user);
  for (const link of $$('[data-account-entry]')) {
    link.setAttribute('href', href);
    link.setAttribute('aria-label', ariaLabel);
    const labelSpan = link.querySelector('span:not(.nav-cart-count)');
    // The installed app's bar is four tabs across a phone, so it keeps its own
    // short wording for the same destination rather than being given the long
    // label and left to wrap.
    if (labelSpan) {
      labelSpan.textContent = link.dataset.accountEntry === 'compact'
        ? (user?.role === 'admin' ? 'مدیریت' : 'حساب')
        : label;
    }
  }
  // The bottom bar highlights "where you are" by comparing each link's href to
  // the current page -- computed once, early in boot, before this function had
  // decided an admin's destination. Recomputed here so an admin on their own
  // panel sees the entry marked current, same as a customer would on theirs.
  markCurrentNavigation($('.bottom-nav'));
}

function renderNavShell() {
  markCurrentNavigation($('.desktop-links'));
  // The phone's bottom bar highlights where you are by the same rule, so the
  // two navigations can never disagree about which page is current.
  markCurrentNavigation($('.bottom-nav'));
}

/**
 * Mark the one link in `container` that points at what is on screen.
 *
 * The hash is part of the answer, not decoration. The admin panel is a single
 * document whose sections are hashes, so every one of its links shares one
 * pathname: matching on pathname alone made the drawer's «پشتیبانی» row --
 * whose href is `<admin path>#tickets` -- the "current page" on the dashboard,
 * on the products section, and everywhere else, permanently. A link that names
 * a section is current only while the page is actually showing that section.
 *
 * A link with no hash is unchanged: it matches on pathname, except on a page
 * that is itself hash-routed, where "no hash" means the default section and is
 * only current while no section is selected.
 */
function markCurrentNavigation(container) {
  if (!container) return;
  const rawCurrentPath = location.pathname.replace(/\/$/, '') || '/';
  const currentPath = (rawCurrentPath === '/product' || rawCurrentPath.startsWith('/product/')) ? '/products' : rawCurrentPath;
  const currentHash = location.hash || '';
  const links = [...container.querySelectorAll('a[href]')];
  const samePath = (url) => (url.pathname.replace(/\/$/, '') || '/') === currentPath;
  // Any link here that carries a hash tells us this destination is hash-routed,
  // so "no hash" is a real state to distinguish rather than a wildcard.
  const hashRouted = links.some((link) => samePath(new URL(link.href, location.origin)) && new URL(link.href, location.origin).hash);
  const hashMatches = (url) => {
    if (url.hash) return url.hash === currentHash;
    return !hashRouted || !currentHash;
  };
  const exactQueryLink = links.find((link) => {
    const url = new URL(link.href, location.origin);
    return samePath(url) && url.search && url.search === location.search && hashMatches(url);
  });
  const currentLink = exactQueryLink || links.find((link) => {
    const url = new URL(link.href, location.origin);
    return samePath(url) && !url.search && hashMatches(url);
  });
  links.forEach((link) => link.removeAttribute('aria-current'));
  currentLink?.setAttribute('aria-current', 'page');
}

/**
 * Re-mark every navigation after the section changes.
 *
 * The drawer is built once and reused, so without this the highlight it was
 * given at render time would still be claiming the section the admin has since
 * navigated away from.
 */
function refreshCurrentNavigation() {
  markCurrentNavigation($('#mobileMenu'));
  markCurrentNavigation($('.desktop-links'));
  markCurrentNavigation($('.bottom-nav'));
}

window.addEventListener('hashchange', refreshCurrentNavigation);

function bindNavInteractions() {
  const searchInput = $('#navSearch');
  const searchForm = $('#navSearchForm');
  const searchIcon = $('#navSearchIcon');
  const menuToggle = $('.mobile-menu-toggle');

  searchInput?.addEventListener('input', (event) => {
    toggleSearchIcon(event.target.value);
    queueSearchSuggestions(event.target);
  });

  searchForm?.addEventListener('submit', (event) => {
    event.preventDefault();
    submitHeaderSearch(searchInput?.value || '');
  });

  searchIcon?.addEventListener('click', () => submitHeaderSearch(searchInput?.value || ''));
  searchIcon?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      submitHeaderSearch(searchInput?.value || '');
    }
  });

  menuToggle?.addEventListener('click', () => {
    const isOpen = menuToggle.getAttribute('aria-expanded') === 'true';
    setMobileMenuOpen(!isOpen);
  });

  document.addEventListener('click', (event) => {
    // The drawer is a sibling of .nav, not a descendant, so this used to treat
    // a click on the drawer's own surface as a click "outside" and shut it --
    // which would have closed the whole drawer the moment anyone touched a
    // control in the category popup. The drawer dismisses itself on a backdrop
    // click through its own handler, so excluding it here loses nothing.
    if (!event.target.closest('.nav') && !event.target.closest('#mobileMenu')) {
      setMobileMenuOpen(false);
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (drawerCategoryPopup()) {
      closeDrawerCategoryPopup();
      return;
    }
    closeDesktopCategoryMenu();
    setMobileMenuOpen(false);
  });
}

function toggleSearchIcon(value) {
  const icon = $('#navSearchIcon');
  if (!icon) return;
  icon.classList.toggle('is-disabled', value.trim().length === 0);
}

function submitHeaderSearch(value) {
  const query = value.trim();
  if (!query) {
    toast('عبارت جست‌وجو را وارد کنید');
    return;
  }

  saveRecentSearch(query);
  closeSearchSuggestions();
  location.href = '/products?search=' + encodeURIComponent(query);
}

async function refreshAuthNavigation() {
  const auth = await api('/me').catch(() => ({ user: null }));
  if (auth.user?.role === 'admin' && /^\/[a-zA-Z0-9][a-zA-Z0-9_-]{7,80}$/.test(auth.user.managementPath || '')) {
    ADMIN_PANEL_PATH = auth.user.managementPath;
  }
  currentAuth = { user: auth.user, loaded: true };
  // Push subscriptions rotate on their own; re-sending a granted one keeps the
  // server from holding an endpoint that silently stopped working.
  syncPushSubscription();
  // Whatever they were doing when they were asked to sign in.
  resumePendingIntent();
  if (auth.user?.appearanceTheme) applyAppearanceTheme(auth.user.appearanceTheme);
  renderAccountActions(auth.user);
  renderAccountEntries(auth.user);
  renderSupportLinks(auth.user);
  renderMobileMenu(auth.user);
  if (notificationPollTimer) {
    clearInterval(notificationPollTimer);
    notificationPollTimer = null;
  }
  if (auth.user) {
    const page = location.pathname.replace(/\.html$/, '').replace(/\/$/, '') || '/';
    if (page !== '/user-panel') notifyUnreadOnLogin(auth.user);
    notificationPollTimer = setInterval(() => {
      if (!document.hidden && Date.now() - lastNotificationRefreshAt >= 2 * 60 * 1000) {
        refreshNotificationIndicator(currentAuth.user, { announce: true }).catch(() => {});
      }
    }, 2 * 60 * 1000);
  }
}

async function notifyUnreadOnLogin(user) {
  return refreshNotificationIndicator(user, { announce: true });
}

async function refreshNotificationIndicator(user = currentAuth.user, { announce = false, items = null } = {}) {
  if (!user) return;
  lastNotificationRefreshAt = Date.now();
  const notifications = Array.isArray(items) ? items : await api('/notifications').catch(() => []);
  const unread = Array.isArray(notifications) ? notifications.filter((item) => !item.readAt) : [];
  const destination = user.role === 'admin' ? ADMIN_PANEL_PATH + '#notifications' : '/user-panel#notifications';
  const actions = $('#accountActions');
  const existing = actions?.querySelector('.header-notification-pill');
  if (!unread.length) {
    existing?.remove();
    lastUnreadNotificationCount = 0;
    return;
  }
  if (existing) {
    existing.href = destination;
    const count = existing.querySelector('b');
    if (count) count.textContent = unread.length.toLocaleString('fa-IR');
  } else if (actions) {
    actions.insertAdjacentHTML('afterbegin', `<a class="header-notification-pill" href="${escapeHtml(destination)}" aria-label="اعلان‌های خوانده‌نشده"><span>اعلان</span><b>${unread.length.toLocaleString('fa-IR')}</b></a>`);
  }
  const allowedToastCategories = Array.isArray(user.toastCategories)
    ? user.toastCategories
    : ['orders', 'tickets', 'payments', 'inventory', 'products', 'users', 'system'];
  const toastCandidates = unread.filter((item) => allowedToastCategories.includes(item.category || 'system') && !announcedNotificationIds.has(String(item._id)));
  if (announce && toastCandidates.length) {
    const newest = toastCandidates[0];
    toast(newest.message ? `${newest.title}: ${newest.message}` : newest.title);
    toastCandidates.forEach((item) => announcedNotificationIds.add(String(item._id)));
    const storedIds = [...announcedNotificationIds].slice(-100);
    announcedNotificationIds = new Set(storedIds);
    sessionStorage.setItem('chavillAnnouncedNotifications', JSON.stringify(storedIds));
  }
  lastUnreadNotificationCount = unread.length;
}

function supportHref(user = currentAuth.user) {
  return user?.role === 'admin' ? ADMIN_PANEL_PATH + '#tickets' : '/contact';
}

function renderSupportLinks(user = currentAuth.user) {
  $$('[data-support-link]').forEach((link) => {
    link.setAttribute('href', supportHref(user));
  });
}

function renderAccountActions(user) {
  const container = $('#accountActions');
  if (!container) return;

  if (!user) {
    container.innerHTML = `
      <a class="btn ghost nav-cart-link" href="/cart">سبد خرید<span class="nav-cart-count" data-cart-count hidden aria-hidden="true"></span></a>
      <a class="btn ghost" href="/login">ورود</a>
      <a class="btn" href="/register">ثبت‌نام</a>
    `;
    return;
  }

  const account = accountEntryDestination(user);
  const adminLink = account.isAdmin
    ? '<a class="btn account-primary" href="' + escapeHtml(account.href) + '">' + escapeHtml(account.label) + '</a>'
    : '';
  const dashboardLink = account.isAdmin
    ? ''
    : '<a class="btn account-primary" href="/user-panel">داشبورد</a><a class="btn ghost header-cart-icon" href="/cart" aria-label="سبد خرید" title="سبد خرید">' + cartIcon() + '</a>';

  container.innerHTML = `
    ${dashboardLink}
    ${adminLink}
    <button class="btn danger logout-button" type="button" data-action="logout">خروج</button>
  `;

  container.querySelector('[data-action="logout"]')?.addEventListener('click', logout);
}

/**
 * The icons the drawer uses.
 *
 * Inline SVG, stroked with currentColor, so they inherit the palette and cost
 * no request -- the same way the compare and Instagram icons already work here.
 * One line weight, one 24-box, so the column reads evenly.
 */
const MENU_ICONS = {
  home: '<path d="M12 3 3 10.2V21h6v-6h6v6h6V10.2Z"></path>',
  products: '<path d="M4 4h7v7H4Zm9 0h7v7h-7ZM4 13h7v7H4Zm9 0h7v7h-7Z"></path>',
  categories: '<path d="M4 6h16M4 12h16M4 18h10"></path>',
  cart: '<path d="M7 18a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm10 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM3 3h2.2l2.5 11.2A2 2 0 0 0 9.65 16H18.4a2 2 0 0 0 1.95-1.55L22 8H6.4"></path>',
  // A balance: one beam, two pans. The earlier attempt drew two filled wedges
  // that met in the middle and read as a bowtie.
  compare: '<path d="M12 4v16M5 7h14"></path><path d="M5 7 2 13h6ZM19 7l-3 6h6Z"></path><path d="M8 20h8"></path>',
  support: '<path d="M21 12a9 9 0 1 0-3.2 6.9L21 21l-1.1-3.6A8.9 8.9 0 0 0 21 12Z"></path><path d="M9.2 9.4a2.8 2.8 0 0 1 5.5.8c0 1.9-2.7 2.3-2.7 4"></path><path d="M12 17.2h.01"></path>',
  account: '<path d="M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9Zm0 2c-4.4 0-8 2.4-8 5.3V21h16v-1.7c0-2.9-3.6-5.3-8-5.3Z"></path>',
  admin: '<path d="M12 3 4 6.5v5c0 4.4 3.2 8.4 8 9.5 4.8-1.1 8-5.1 8-9.5v-5Z"></path><path d="m9.4 11.8 1.9 1.9 3.5-3.6"></path>',
  wallet: '<path d="M3 8.5A2.5 2.5 0 0 1 5.5 6H19a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5.5A2.5 2.5 0 0 1 3 16.5Z"></path><path d="M16.5 12.5h.01"></path>',
  wishlist: '<path d="M12 20s-7-4.3-7-9a4 4 0 0 1 7-2.6A4 4 0 0 1 19 11c0 4.7-7 9-7 9Z"></path>',
  login: '<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"></path><path d="M10 17l5-5-5-5M15 12H3"></path>',
  register: '<path d="M16 19h6M19 16v6"></path><path d="M10 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm0 2c-4 0-7 2.2-7 4.8V21h10"></path>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path><path d="m16 17 5-5-5-5M21 12H9"></path>'
};

function menuIcon(name) {
  return `<svg class="mobile-menu-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${MENU_ICONS[name] || MENU_ICONS.products}</svg>`;
}

/**
 * The phone and tablet drawer.
 *
 * Everything the previous menu offered is still here, in the same order, for
 * each of the three account states -- signed out, signed in, admin. What has
 * changed is the shape: the wordmark now heads the drawer itself (it was taking
 * space in the collapsed header for no purpose), the close control sits opposite
 * it on the same row, and every destination carries an icon so the list can be
 * read at a glance rather than word by word.
 */
function renderMobileMenu(user = currentAuth.user) {
  const menu = $('#mobileMenu');
  if (!menu) return;

  const item = (href, label, icon, extra = '') => `<a href="${href}"${extra}>${menuIcon(icon)}<span>${label}</span></a>`;

  // Where this account's own panel lives, from the one helper every account
  // control on the site reads.
  const account = accountEntryDestination(user);

  const authLinks = user
    ? `
      ${account.isAdmin
        ? item(escapeHtml(account.href), escapeHtml(account.label), 'admin')
        : item('/user-panel', 'داشبورد', 'account')}
      ${item('/user-panel#wallet', 'کیف پول', 'wallet')}
      ${item('/user-panel#wishlist', 'علاقه‌مندی‌ها', 'wishlist')}
      <button class="logout-button" type="button" data-action="logout">${menuIcon('logout')}<span>خروج</span></button>
    `
    : `
      ${item('/login', 'ورود', 'login')}
      ${item('/register', 'ثبت‌نام', 'register')}
    `;

  menu.innerHTML = `
    <div class="mobile-menu-head">
      <a class="mobile-menu-brand" href="/" aria-label="چویل، صفحه اصلی">چویل</a>
      <button class="mobile-menu-close" type="button" data-menu-close aria-label="بستن منو">
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m6 6 12 12M18 6 6 18"></path></svg>
      </button>
    </div>
    <nav class="mobile-menu-list" aria-label="بخش‌های سایت">
      ${item('/', 'خانه', 'home')}
      ${item('/products', 'محصولات', 'products')}
      <!-- Opens the drill-down popup over the drawer rather than navigating, so
           the drawer is still there behind it when the popup is closed. -->
      <button class="cat-open-row" type="button" data-open-categories aria-haspopup="dialog" aria-expanded="false">${menuIcon('categories')}<span>دسته‌بندی‌ها</span><svg class="cat-chevron" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m6 9 6 6 6-6"></path></svg></button>
      ${item('/cart', 'سبد خرید', 'cart')}
      ${item('/compare', 'مقایسه', 'compare')}
      ${item(supportHref(user), 'پشتیبانی', 'support', ' data-support-link')}
      ${authLinks}
    </nav>
  `;
  markCurrentNavigation(menu);

  menu.querySelectorAll('a').forEach((link) => {
    link.addEventListener('click', () => {
      // Order matters: hand back the history entry BEFORE the drawer closes.
      // Closing schedules the guard's own release, which would otherwise be a
      // history.back() landing on top of the navigation this click is about to
      // start and undoing it.
      window.__chavillOverlayRelease?.();
      setMobileMenuOpen(false);
    });
  });
  menu.querySelector('[data-menu-close]')?.addEventListener('click', () => setMobileMenuOpen(false));
  menu.querySelector('[data-action="logout"]')?.addEventListener('click', logout);
  bindDrawerCategoryPopup(menu);
}

/* --------------------------------------------------------------------------
 * Category navigation.
 *
 * One implementation behind two presentations: the drill-down popup inside the
 * phone's drawer, and the two-pane dropdown in the desktop header. They share
 * the data, the expand/collapse rule and the selection, so the two can never
 * disagree about what the category tree looks like or where a category leads.
 *
 * The tree itself is never written down here. It comes from /api/categories,
 * which is enrichCategories(visibleCategoryTree(...)) -- the same live tree the
 * admin edits and the same one the /products sidebar is built from. Renaming,
 * adding, removing or reordering a category changes this menu with no code
 * change.
 * -------------------------------------------------------------------------- */

var navCategoryRows = null;
var navCategoryRequest = null;

/**
 * The category tree, fetched once per page.
 *
 * /api/categories is already cached for 30s on the server, so this is a cheap
 * call; it is made when the menu is first opened rather than at boot, because
 * most visits never open it.
 */
function loadNavCategories() {
  if (navCategoryRows) return Promise.resolve(navCategoryRows);
  if (!navCategoryRequest) {
    navCategoryRequest = api('/categories', { cacheTtl: 30_000, cacheTags: ['catalog', 'content'] })
      .then((rows) => {
        navCategoryRows = Array.isArray(rows) ? rows : [];
        return navCategoryRows;
      })
      .catch((error) => {
        navCategoryRequest = null;
        throw error;
      });
  }
  return navCategoryRequest;
}

/**
 * Roots, and a parent -> children lookup, in the order the admin set.
 *
 * Sorted here by the same rule buildCategoryIndex uses on the server -- `order`
 * first, then the title collated in Persian -- rather than trusting whatever
 * order the rows arrived in. The endpoint does sort them today, but the menu's
 * ordering is a promise to the admin, and it should not quietly depend on a
 * sort clause in a route somewhere else.
 */
function navCategoryTree(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const byId = new Map(list.map((row) => [String(row._id), row]));
  const inOrder = (a, b) => (
    Number(a.order || 0) - Number(b.order || 0)
    || String(a.title || '').localeCompare(String(b.title || ''), 'fa')
  );
  const childrenOf = new Map();
  for (const row of list) {
    const parent = row.parentId ? String(row.parentId) : '';
    if (!childrenOf.has(parent)) childrenOf.set(parent, []);
    childrenOf.get(parent).push(row);
  }
  for (const children of childrenOf.values()) children.sort(inOrder);
  // A row whose parent is not visible (or no longer exists) is shown as a root
  // rather than disappearing with it.
  const roots = list.filter((row) => !row.parentId || !byId.has(String(row.parentId))).sort(inOrder);
  return { rows: list, byId, childrenOf, roots };
}

function navCategoryChildren(tree, id) {
  return tree.childrenOf.get(String(id || '')) || [];
}

/**
 * The next open path after tapping `row`.
 *
 * Expansion is stored as a single path from the root down to the open branch,
 * which is what makes "only one branch open at a time" hold at *every* depth
 * for free: opening a node replaces the whole path with that node's own
 * ancestry, so any sibling branch -- at any level -- stops being on the path
 * and collapses. Tapping an already-open node closes it by dropping the last
 * step. `pathIds` comes from enrichCategories, so this never walks the tree.
 */
function navToggleOpenPath(row, openPath = []) {
  const ids = Array.isArray(row?.pathIds) && row.pathIds.length
    ? row.pathIds.map(String)
    : [String(row?._id || '')].filter(Boolean);
  const id = String(row?._id || '');
  return openPath.map(String).includes(id) ? ids.slice(0, -1) : ids;
}

/**
 * Where a category leads.
 *
 * The /products page reads `?category=<id>` and the server expands it to the
 * whole subtree (descendantIds over the visible tree) before it filters, so
 * this is the identical result to ticking that category in the page's own
 * sidebar -- for a leaf and for a branch alike. There is deliberately no
 * second filtering rule here to drift out of step with that one.
 */
function categoryFilterHref(id) {
  return `/products?category=${encodeURIComponent(String(id || ''))}`;
}

/** Take the visitor to a category. Both menus close on the way out. */
function selectNavCategory(id) {
  closeDesktopCategoryMenu();
  closeDrawerCategoryPopup();
  setMobileMenuOpen(false);
  location.href = categoryFilterHref(id);
}

/**
 * The label on the "everything under this branch" row.
 *
 * One source for both menus, so the phrasing can never drift between the phone
 * popup and the desktop panel. The category name is wrapped in Persian
 * guillemets, the same quotation marks the rest of the site's copy uses.
 */
function navCategoryAllLabel(title) {
  return `همه محصولات «${escapeHtml(String(title || 'دسته‌بندی'))}»`;
}

/**
 * One branch of the tree, as nested lists.
 *
 * Shared by both menus: the phone renders it from the roots, the desktop panel
 * renders it from whichever root is active, so the drill-down behaviour is
 * literally the same code in both places.
 */
function navCategoryListHtml(tree, parentId, openPath, depth = 0) {
  const children = navCategoryChildren(tree, parentId);
  if (!children.length) return '';
  const items = children.map((row) => {
    const id = String(row._id);
    const title = escapeHtml(row.title || 'دسته‌بندی');
    const hasChildren = navCategoryChildren(tree, id).length > 0;
    const expanded = openPath.map(String).includes(id);
    if (!hasChildren) {
      // A genuine leaf filters straight away; there is nothing to open.
      return `<li class="cat-node cat-node--leaf">
        <button class="cat-row cat-row--select" type="button" data-cat-select="${escapeHtml(id)}">
          <span class="cat-row-title">${title}</span>
        </button>
      </li>`;
    }
    return `<li class="cat-node${expanded ? ' is-open' : ''}">
      <button class="cat-row cat-row--branch" type="button" data-cat-toggle="${escapeHtml(id)}" aria-expanded="${expanded}">
        <span class="cat-row-title">${title}</span>
        <svg class="cat-chevron" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m6 9 6 6 6-6"></path></svg>
      </button>
      ${expanded ? `<div class="cat-children">
        <button class="cat-row cat-row--all" type="button" data-cat-select="${escapeHtml(id)}">${navCategoryAllLabel(row.title)}</button>
        <ul class="cat-list">${navCategoryListHtml(tree, id, openPath, depth + 1)}</ul>
      </div>` : ''}
    </li>`;
  }).join('');
  return items;
}

/** Nothing to show, said plainly rather than as an empty box. */
function navCategoryEmptyHtml() {
  return '<p class="cat-empty">هنوز دسته‌بندی‌ای ثبت نشده است.</p>';
}

/* ---- the phone's drawer popup ------------------------------------------- */

var drawerCategoryOpenPath = [];

function drawerCategoryPopup() {
  return document.querySelector('.cat-popup');
}

function closeDrawerCategoryPopup() {
  const popup = drawerCategoryPopup();
  if (!popup) return;
  popup.remove();
  drawerCategoryOpenPath = [];
  window.__chavillOverlaySync?.();
  // Hand focus back to the row that opened it, so the drawer is still usable
  // by keyboard after the popup goes away.
  const opener = document.querySelector('[data-open-categories]');
  opener?.setAttribute('aria-expanded', 'false');
  opener?.focus?.();
}

function renderDrawerCategoryPopup(tree) {
  const popup = drawerCategoryPopup();
  if (!popup) return;
  const body = popup.querySelector('.cat-popup-body');
  if (!body) return;
  const list = navCategoryListHtml(tree, '', drawerCategoryOpenPath);
  body.innerHTML = list ? `<ul class="cat-list cat-list--root">${list}</ul>` : navCategoryEmptyHtml();
}

/**
 * Open the category picker over the drawer, without closing the drawer.
 *
 * It is mounted inside #mobileMenu so it sits on the drawer's own layer and
 * inherits its stacking; the drawer stays exactly as it was underneath, and the
 * popup's × puts the visitor back on it.
 */
async function openDrawerCategoryPopup() {
  const menu = $('#mobileMenu');
  if (!menu || drawerCategoryPopup()) return;

  drawerCategoryOpenPath = [];
  const popup = document.createElement('div');
  popup.className = 'cat-popup';
  popup.setAttribute('role', 'dialog');
  popup.setAttribute('aria-modal', 'false');
  popup.setAttribute('aria-label', 'دسته‌بندی محصولات');
  popup.innerHTML = `
    <div class="cat-popup-head">
      <b>دسته‌بندی‌ها</b>
      <button class="cat-popup-close" type="button" data-cat-close aria-label="بستن دسته‌بندی‌ها">
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m6 6 12 12M18 6 6 18"></path></svg>
      </button>
    </div>
    <div class="cat-popup-body" aria-busy="true"><p class="cat-empty">در حال دریافت دسته‌بندی‌ها…</p></div>`;
  menu.appendChild(popup);
  menu.querySelector('[data-open-categories]')?.setAttribute('aria-expanded', 'true');
  window.__chavillOverlaySync?.();
  popup.querySelector('[data-cat-close]')?.focus();

  try {
    const rows = await loadNavCategories();
    if (!drawerCategoryPopup()) return;
    renderDrawerCategoryPopup(navCategoryTree(rows));
  } catch (error) {
    const body = popup.querySelector('.cat-popup-body');
    if (body) body.innerHTML = `<p class="cat-empty">${escapeHtml(error.message || 'دریافت دسته‌بندی‌ها ممکن نشد')}</p>`;
  } finally {
    popup.querySelector('.cat-popup-body')?.removeAttribute('aria-busy');
  }
}

/**
 * Everything the popup responds to, delegated from the drawer.
 *
 * Bound once on #mobileMenu rather than per render, so re-rendering the list
 * after an expand cannot leave stale listeners behind or lose new ones.
 */
function bindDrawerCategoryPopup(menu) {
  if (!menu || menu.dataset.categoryBound) return;
  menu.dataset.categoryBound = 'true';

  menu.addEventListener('click', (event) => {
    const opener = event.target.closest('[data-open-categories]');
    if (opener) {
      event.preventDefault();
      event.stopPropagation();
      openDrawerCategoryPopup();
      return;
    }
    const popup = event.target.closest('.cat-popup');
    if (!popup) return;
    // Every control inside the popup acts on the popup only. Without stopping
    // here, the document-level handler that closes the drawer on any click
    // outside `.nav` would take the whole drawer down with it.
    event.stopPropagation();

    if (event.target.closest('[data-cat-close]')) {
      event.preventDefault();
      closeDrawerCategoryPopup();
      return;
    }
    const toggle = event.target.closest('[data-cat-toggle]');
    if (toggle) {
      event.preventDefault();
      const tree = navCategoryTree(navCategoryRows || []);
      const row = tree.byId.get(String(toggle.dataset.catToggle));
      if (!row) return;
      drawerCategoryOpenPath = navToggleOpenPath(row, drawerCategoryOpenPath);
      renderDrawerCategoryPopup(tree);
      // Keep the tapped row under the thumb after the list re-renders.
      menu.querySelector(`[data-cat-toggle="${CSS.escape(String(row._id))}"]`)?.focus();
      return;
    }
    const select = event.target.closest('[data-cat-select]');
    if (select) {
      event.preventDefault();
      selectNavCategory(select.dataset.catSelect);
    }
  });

  // Escape closes the popup first and leaves the drawer open; only a second
  // press closes the drawer itself.
  menu.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !drawerCategoryPopup()) return;
    event.stopPropagation();
    closeDrawerCategoryPopup();
  }, true);
}

/* ---- the desktop header dropdown ---------------------------------------- */

var desktopCategoryOpenPath = [];
var desktopCategoryHoverTimer = null;
// Whether the panel is being held open deliberately (clicked or opened from the
// keyboard) rather than merely hovered. A hovered panel closes when the pointer
// leaves; a pinned one waits to be dismissed.
var desktopCategoryPinned = false;

function desktopCategoryRoot() {
  return document.querySelector('[data-nav-categories]');
}

function isDesktopCategoryOpen() {
  return Boolean(desktopCategoryRoot()?.classList.contains('is-open'));
}

function closeDesktopCategoryMenu() {
  const root = desktopCategoryRoot();
  if (!root) return;
  clearTimeout(desktopCategoryHoverTimer);
  desktopCategoryHoverTimer = null;
  desktopCategoryPinned = false;
  root.classList.remove('is-open');
  root.querySelector('.nav-cat-trigger')?.setAttribute('aria-expanded', 'false');
}

/**
 * The panel, as two panes: the roots down one side, the open root's own subtree
 * beside them. The subtree is drawn by navCategoryListHtml -- the very function
 * the phone's popup uses -- so a branch behaves identically in both places.
 *
 * A shop whose categories are all one level deep has no subtree to show, so it
 * gets a single pane of selectable categories instead of an empty second half.
 */
function renderDesktopCategoryPanel(tree) {
  const root = desktopCategoryRoot();
  const panel = root?.querySelector('.nav-cat-panel');
  if (!panel) return;

  if (!tree.roots.length) {
    panel.innerHTML = navCategoryEmptyHtml();
    return;
  }

  const anyChildren = tree.roots.some((row) => navCategoryChildren(tree, String(row._id)).length);
  if (!anyChildren) {
    panel.innerHTML = `<ul class="nav-cat-flat">${tree.roots.map((row) => (
      `<li><button class="cat-row cat-row--select" type="button" data-cat-select="${escapeHtml(String(row._id))}">${escapeHtml(row.title || 'دسته‌بندی')}</button></li>`
    )).join('')}</ul>`;
    return;
  }

  const activeId = String(desktopCategoryOpenPath[0] || tree.roots[0]._id);
  const active = tree.byId.get(activeId) || tree.roots[0];
  const roots = tree.roots.map((row) => {
    const id = String(row._id);
    const isActive = id === String(active._id);
    const hasChildren = navCategoryChildren(tree, id).length > 0;
    return `<li>
      <button class="nav-cat-root${isActive ? ' is-active' : ''}" type="button"
        data-cat-root="${escapeHtml(id)}" aria-expanded="${isActive}"${hasChildren ? '' : ' data-cat-leaf="true"'}>
        <span>${escapeHtml(row.title || 'دسته‌بندی')}</span>
        ${hasChildren ? '<svg class="cat-chevron" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m6 9 6 6 6-6"></path></svg>' : ''}
      </button>
    </li>`;
  }).join('');

  const branch = navCategoryListHtml(tree, String(active._id), desktopCategoryOpenPath, 1);
  panel.innerHTML = `
    <ul class="nav-cat-roots">${roots}</ul>
    <div class="nav-cat-branch">
      <button class="cat-row cat-row--all" type="button" data-cat-select="${escapeHtml(String(active._id))}">${navCategoryAllLabel(active.title)}</button>
      ${branch ? `<ul class="cat-list cat-list--desktop">${branch}</ul>` : '<p class="cat-empty">زیرشاخه‌ای برای این دسته ثبت نشده است.</p>'}
    </div>`;
}

async function openDesktopCategoryMenu() {
  const root = desktopCategoryRoot();
  if (!root) return;
  clearTimeout(desktopCategoryHoverTimer);
  desktopCategoryHoverTimer = null;
  root.classList.add('is-open');
  root.querySelector('.nav-cat-trigger')?.setAttribute('aria-expanded', 'true');

  const panel = root.querySelector('.nav-cat-panel');
  if (panel && !panel.dataset.loaded) {
    panel.innerHTML = '<p class="cat-empty">در حال دریافت دسته‌بندی‌ها…</p>';
    try {
      const rows = await loadNavCategories();
      panel.dataset.loaded = 'true';
      renderDesktopCategoryPanel(navCategoryTree(rows));
    } catch (error) {
      panel.innerHTML = `<p class="cat-empty">${escapeHtml(error.message || 'دریافت دسته‌بندی‌ها ممکن نشد')}</p>`;
    }
  }
}

/**
 * Pointer, keyboard and click, on one panel.
 *
 * Hover opens it, because that is what a desktop menu is expected to do, but
 * the close is delayed: the gap between the trigger and the panel is a few
 * pixels of nothing, and closing the instant the pointer crosses it makes the
 * menu flicker shut while someone is on their way into it.
 */
function setupDesktopCategoryMenu() {
  const root = desktopCategoryRoot();
  if (!root || root.dataset.bound) return;
  root.dataset.bound = 'true';

  const trigger = root.querySelector('.nav-cat-trigger');
  const panel = document.createElement('div');
  panel.className = 'nav-cat-panel';
  panel.setAttribute('role', 'group');
  panel.setAttribute('aria-label', 'دسته‌بندی محصولات');
  root.appendChild(panel);

  const scheduleClose = () => {
    // A panel the visitor opened on purpose stays until it is dismissed; only a
    // hover-opened one follows the pointer out.
    if (desktopCategoryPinned) return;
    clearTimeout(desktopCategoryHoverTimer);
    desktopCategoryHoverTimer = setTimeout(closeDesktopCategoryMenu, 220);
  };

  root.addEventListener('pointerenter', (event) => {
    if (event.pointerType === 'touch') return; // touch uses the click path
    openDesktopCategoryMenu();
  });
  root.addEventListener('pointerleave', (event) => {
    if (event.pointerType === 'touch') return;
    scheduleClose();
  });

  trigger?.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    // On a mouse, hover has usually opened the panel already. Closing it here
    // would mean a click on the trigger shut the very menu the pointer just
    // opened, so the first click pins it instead and only a second one closes.
    if (desktopCategoryPinned) {
      closeDesktopCategoryMenu();
      return;
    }
    desktopCategoryPinned = true;
    openDesktopCategoryMenu();
  });

  root.addEventListener('click', (event) => {
    const rootButton = event.target.closest('[data-cat-root]');
    if (rootButton) {
      event.preventDefault();
      event.stopPropagation();
      const tree = navCategoryTree(navCategoryRows || []);
      const id = String(rootButton.dataset.catRoot);
      // A root with nothing under it is a leaf: it filters rather than opening.
      if (rootButton.dataset.catLeaf === 'true') return selectNavCategory(id);
      desktopCategoryOpenPath = [id];
      renderDesktopCategoryPanel(tree);
      return;
    }
    const toggle = event.target.closest('[data-cat-toggle]');
    if (toggle) {
      event.preventDefault();
      event.stopPropagation();
      const tree = navCategoryTree(navCategoryRows || []);
      const row = tree.byId.get(String(toggle.dataset.catToggle));
      if (!row) return;
      desktopCategoryOpenPath = navToggleOpenPath(row, desktopCategoryOpenPath);
      renderDesktopCategoryPanel(tree);
      return;
    }
    const select = event.target.closest('[data-cat-select]');
    if (select) {
      event.preventDefault();
      event.stopPropagation();
      selectNavCategory(select.dataset.catSelect);
    }
  });

  // Hovering a root reveals its children, the way a mega-menu should, without
  // committing to it.
  root.addEventListener('pointerover', (event) => {
    if (event.pointerType === 'touch') return;
    const rootButton = event.target.closest('[data-cat-root]');
    if (!rootButton || rootButton.dataset.catLeaf === 'true') return;
    const id = String(rootButton.dataset.catRoot);
    if (String(desktopCategoryOpenPath[0] || '') === id) return;
    desktopCategoryOpenPath = [id];
    renderDesktopCategoryPanel(navCategoryTree(navCategoryRows || []));
  });

  document.addEventListener('click', (event) => {
    if (!isDesktopCategoryOpen()) return;
    if (!event.target.closest('[data-nav-categories]')) closeDesktopCategoryMenu();
  });
}

/** How long the drawer's slide lasts. Matches the CSS transition exactly. */
const MOBILE_MENU_SLIDE_MS = 280;
var mobileMenuCloseTimer = null;

function prefersReducedMotion() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function setMobileMenuOpen(open) {
  const menu = $('#mobileMenu');
  const toggle = $('.mobile-menu-toggle');
  if (!menu || !toggle) return;

  // A close already in flight is abandoned if the drawer is reopened before the
  // slide finishes, or the pending timer would hide a drawer that is open again.
  if (mobileMenuCloseTimer) {
    clearTimeout(mobileMenuCloseTimer);
    mobileMenuCloseTimer = null;
  }

  // A synchronous flag for "the drawer is open", so anything checking right
  // after this call -- the history guard below -- sees the right answer before
  // the class toggle, which is deferred a frame for the slide animation.
  if (open) menu.dataset.open = 'true'; else delete menu.dataset.open;

  if (open) {
    // Unhidden first, then marked open on a later frame: the panel has to be
    // laid out off-screen for the browser to have a starting point to animate
    // from. Setting both in one go gives no transition at all.
    menu.hidden = false;
    if (prefersReducedMotion()) menu.classList.add('is-open');
    else requestAnimationFrame(() => requestAnimationFrame(() => menu.classList.add('is-open')));
  } else {
    // The category popup belongs to the drawer, so it goes with it.
    closeDrawerCategoryPopup();
    menu.classList.remove('is-open');
    const hide = () => { menu.hidden = true; mobileMenuCloseTimer = null; };
    // Kept in the DOM until the slide-out has actually played.
    if (prefersReducedMotion()) hide();
    else mobileMenuCloseTimer = setTimeout(hide, MOBILE_MENU_SLIDE_MS);
  }

  toggle.setAttribute('aria-expanded', String(open));
  document.body.classList.toggle('has-open-menu', open);
  // The drawer toggles rather than being added to the DOM, so the shared
  // history guard is told directly (a back press closes it like any overlay).
  window.__chavillOverlaySync?.();

  // A drawer has to be dismissible without hunting for its close button, so a
  // tap on the page behind it and the Escape key both shut it. The listeners
  // only exist while it is open.
  if (open) {
    if (!menu.dataset.dismissBound) {
      menu.dataset.dismissBound = 'true';
      menu.addEventListener('click', (event) => { if (event.target === menu) setMobileMenuOpen(false); });
    }
    document.addEventListener('keydown', closeMenuOnEscape);
    menu.querySelector('[data-menu-close]')?.focus();
  } else {
    document.removeEventListener('keydown', closeMenuOnEscape);
  }
}

function closeMenuOnEscape(event) {
  if (event.key !== 'Escape') return;
  // Escape unwinds one layer at a time: the category popup first, the drawer
  // behind it only once the popup is gone.
  if (drawerCategoryPopup()) {
    closeDrawerCategoryPopup();
    return;
  }
  setMobileMenuOpen(false);
}

async function logout() {
  try {
    const result = await api('/auth/logout', { method: 'POST' });
    toast(result.message);
    currentAuth = { user: null, loaded: true };
    productState = { loaded: false, cart: new Set(), cartItems: [], wishlist: new Set() };
    renderAccountActions(null);
    renderAccountEntries(null);
    renderMobileMenu(null);
    setTimeout(() => {
      location.href = '/';
    }, 500);
  } catch (error) {
    toast(error.message);
  }
}

/* --------------------------------------------------------------------------
 * Search suggestions.
 *
 * These used to be <option> elements inside a <datalist>: a list drawn by the
 * browser itself, which meant no thumbnails, no prices, no categories, no "we
 * found nothing" state, touch targets decided by the platform rather than by
 * us, and a different appearance in every browser. This is an ordinary panel
 * under the field, so all of that is ours and is the same everywhere.
 *
 * The endpoint already returns everything shown here -- it selects
 * title/slug/thumbnail/price/discountPrice/offer for products and title/slug
 * for categories -- so the picture and the price cost no extra request.
 * -------------------------------------------------------------------------- */

const SEARCH_SUGGEST_DEBOUNCE_MS = 300;
const SEARCH_SUGGEST_MIN_CHARS = 2;

function searchSuggestPanel() {
  return $('#searchSuggestions');
}

function closeSearchSuggestions() {
  const panel = searchSuggestPanel();
  if (!panel) return;
  panel.hidden = true;
  panel.innerHTML = '';
  const input = $('#navSearch');
  input?.setAttribute('aria-expanded', 'false');
  input?.removeAttribute('aria-activedescendant');
}

/** Which row the arrow keys are on. -1 means "none; the field itself". */
function activeSuggestionIndex(panel) {
  const rows = [...panel.querySelectorAll('[data-suggest-index]')];
  return rows.findIndex((row) => row.classList.contains('is-active'));
}

function highlightSuggestion(panel, index) {
  const rows = [...panel.querySelectorAll('[data-suggest-index]')];
  rows.forEach((row, position) => {
    const active = position === index;
    row.classList.toggle('is-active', active);
    row.setAttribute('aria-selected', String(active));
    if (active) row.scrollIntoView({ block: 'nearest' });
  });
  const input = $('#navSearch');
  if (!input) return;
  if (index >= 0 && rows[index]) input.setAttribute('aria-activedescendant', rows[index].id);
  else input.removeAttribute('aria-activedescendant');
}

function renderSearchSuggestions(result, term) {
  const panel = searchSuggestPanel();
  if (!panel) return;
  const products = Array.isArray(result?.products) ? result.products : [];
  const categories = Array.isArray(result?.categories) ? result.categories : [];
  const input = $('#navSearch');

  if (!products.length && !categories.length) {
    // Said plainly. An empty panel, or no panel at all, reads as the search
    // being broken rather than as the shop not stocking it.
    panel.innerHTML = '<p class="search-suggest-empty">چیزی پیدا نشد<small>عبارت دیگری را امتحان کنید یا املای آن را بررسی کنید.</small></p>';
    panel.hidden = false;
    input?.setAttribute('aria-expanded', 'true');
    return;
  }

  let index = 0;
  const productRows = products.map((product) => {
    const href = '/product/' + encodeURIComponent(product.slug || '');
    const price = productPrice(product);
    const id = 'suggest-' + index;
    const markup = `<a class="search-suggest-row" id="${id}" role="option" aria-selected="false" tabindex="-1"
      data-suggest-index="${index}" data-suggest-href="${escapeHtml(href)}" href="${escapeHtml(href)}">
      <img class="search-suggest-thumb" src="${escapeHtml(product.thumbnail || '/img-placeholder.svg')}" alt="" loading="lazy" decoding="async" data-image-fallback="/img-placeholder.svg">
      <span class="search-suggest-copy"><b>${escapeHtml(product.title || '')}</b>${price ? `<small>${fmtHtml(price)}</small>` : ''}</span>
    </a>`;
    index += 1;
    return markup;
  }).join('');

  const categoryRows = categories.map((category) => {
    const href = '/products?category=' + encodeURIComponent(String(category._id || ''));
    const id = 'suggest-' + index;
    const markup = `<a class="search-suggest-row search-suggest-row--category" id="${id}" role="option" aria-selected="false" tabindex="-1"
      data-suggest-index="${index}" data-suggest-href="${escapeHtml(href)}" href="${escapeHtml(href)}">
      <span class="search-suggest-tag">دسته‌بندی</span>
      <span class="search-suggest-copy"><b>${escapeHtml(category.title || '')}</b></span>
    </a>`;
    index += 1;
    return markup;
  }).join('');

  const seeAll = '/products?search=' + encodeURIComponent(term);
  panel.innerHTML = `
    ${products.length ? `<div class="search-suggest-group"><span class="search-suggest-label">محصولات</span>${productRows}</div>` : ''}
    ${categories.length ? `<div class="search-suggest-group"><span class="search-suggest-label">دسته‌بندی‌ها</span>${categoryRows}</div>` : ''}
    <a class="search-suggest-all" href="${escapeHtml(seeAll)}">دیدن همه نتیجه‌ها برای «${escapeHtml(term)}»</a>`;
  panel.hidden = false;
  input?.setAttribute('aria-expanded', 'true');
  // No image binding needed here: bindImageFallbacks() is a single capturing
  // listener on the document, so a thumbnail that 404s inside this panel already
  // falls back like any other. Calling it again per render would add a second
  // document listener on every keystroke.
}

function queueSearchSuggestions(input) {
  clearTimeout(headerSearchTimer);
  const value = String(input?.value || '').trim();
  if (value.length < SEARCH_SUGGEST_MIN_CHARS) {
    closeSearchSuggestions();
    return;
  }
  // One request after the typing settles, rather than one per keystroke.
  headerSearchTimer = setTimeout(() => searchSuggestions(value, input), SEARCH_SUGGEST_DEBOUNCE_MS);
}

async function searchSuggestions(value, input = $('#navSearch')) {
  const result = await api('/search/suggestions?q=' + encodeURIComponent(value), {
    cacheTtl: 45_000,
    cacheTags: ['catalog'],
    cancelKey: 'header-search'
  }).catch((error) => error?.silent ? null : ({ products: [], categories: [] }));
  // A reply for a term the visitor has already typed past is thrown away.
  if (!result || String(input?.value || '').trim() !== value) return;
  renderSearchSuggestions(result, value);
}

/**
 * Everything the panel responds to, bound once on the document.
 *
 * Delegated rather than bound per render, so redrawing the list on each
 * keystroke cannot leave stale listeners behind or lose new ones.
 */
function setupSearchSuggestions() {
  if (window.chavillSearchSuggestBound) return;
  window.chavillSearchSuggestBound = true;

  // pointerdown rather than click: the panel must be gone before the tap
  // lands, or a tap meant for the page behind it hits a row that moved.
  document.addEventListener('pointerdown', (event) => {
    if (event.target.closest('#searchSuggestions') || event.target.closest('#navSearchForm')) return;
    closeSearchSuggestions();
  });

  document.addEventListener('click', (event) => {
    const row = event.target.closest('#searchSuggestions [data-suggest-href]');
    if (!row) return;
    event.preventDefault();
    const href = row.dataset.suggestHref || '';
    closeSearchSuggestions();
    if (href) location.href = href;
  });

  const input = $('#navSearch');
  input?.addEventListener('focus', () => {
    if (String(input.value || '').trim().length >= SEARCH_SUGGEST_MIN_CHARS) queueSearchSuggestions(input);
  });

  input?.addEventListener('keydown', (event) => {
    const panel = searchSuggestPanel();
    if (event.key === 'Escape') {
      closeSearchSuggestions();
      return;
    }
    if (!panel || panel.hidden) return;
    const rows = [...panel.querySelectorAll('[data-suggest-index]')];
    if (!rows.length) return;
    const current = activeSuggestionIndex(panel);
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      highlightSuggestion(panel, current + 1 >= rows.length ? 0 : current + 1);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      highlightSuggestion(panel, current - 1 < 0 ? rows.length - 1 : current - 1);
      return;
    }
    if (event.key === 'Enter' && current >= 0) {
      // Only when a row is actually highlighted; otherwise Enter submits the
      // form and searches for what was typed, as it always has.
      event.preventDefault();
      const href = rows[current].dataset.suggestHref || '';
      closeSearchSuggestions();
      if (href) location.href = href;
    }
  });
}

function saveRecentSearch(value) {
  const query = value.trim();
  if (!query) return;

  const recent = JSON.parse(localStorage.getItem('recentSearches') || '[]')
    .filter((item) => item !== query);
  recent.unshift(query);
  localStorage.setItem('recentSearches', JSON.stringify(recent.slice(0, 8)));
}

function productPrice(product) {
  const sale = product.flashSale;
  const now = new Date();
  const offer = product.offer;
  if (offer?.active && offer.percent > 0 && (!offer.startsAt || new Date(offer.startsAt) <= now) && (!offer.endsAt || new Date(offer.endsAt) >= now)) return Math.max(0, Math.floor(Number(product.price || 0) * (100 - offer.percent) / 100));
  if (sale?.active && sale.price && (!sale.startsAt || new Date(sale.startsAt) <= now) && (!sale.endsAt || new Date(sale.endsAt) >= now)) return sale.price;
  return product.discountPrice && product.discountPrice < product.price ? product.discountPrice : product.price;
}


function plainText(value = '') {
  const template = document.createElement('template');
  template.innerHTML = String(value);
  return escapeHtml(template.content.textContent || template.innerHTML || '');
}

function multilineText(value = '') {
  return plainText(value).replace(/\n/g, '<br>');
}

// A second copy of the card markup lived here, rendered by the catalogue when
// the server sent no HTML. It had drifted from the real card -- no discount
// badge, no rating, a different action row -- and there is no longer any path
// that reaches it: every grid asks for render=html. The card is defined once,
// in src/services/frontendRenderer.js.

// revealProductCards() lived here: an IntersectionObserver that faded the
// card's hover-only corner action group in as each card scrolled into view.
// That group is gone -- the card's three actions are always-on controls in its
// action row now -- so the observer, the html[data-card-reveal] flag and the
// .is-revealed class it set had nothing left to act on.

function cartIcon() {
  return '<svg class="action-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h2l2.3 10.2a2 2 0 0 0 2 1.6h7.8a2 2 0 0 0 1.9-1.4L21 8H7"/><circle cx="10" cy="20" r="1.4"/><circle cx="17" cy="20" r="1.4"/></svg>';
}

function heartIcon() {
  return '<svg class="action-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7-4.4-9.2-9A4.7 4.7 0 0 1 12 6.2 4.7 4.7 0 0 1 21.2 11C19 15.6 12 20 12 20Z"/></svg>';
}

function markIconButton(button) {
  if (!button) return;
  button.classList.add('is-active');
  button.setAttribute('aria-pressed', 'true');
}


/* --------------------------------------------------------------------------
 * Out-of-order responses.
 *
 * Every hydration function awaits a request and then writes the result into the
 * DOM. Two of them in flight for the same target -- a visitor changing a filter
 * twice, or a live-update refresh landing on top of a click -- finish in
 * whatever order the network decides, so the slower, older response could
 * overwrite the newer one and leave the page showing the wrong thing.
 *
 * claimRender() hands back a predicate that is only true while this call is
 * still the most recent one for that target.
 * -------------------------------------------------------------------------- */
const latestRender = new Map();

function claimRender(key) {
  const token = {};
  latestRender.set(key, token);
  return () => latestRender.get(key) === token;
}

async function loadProductState(force = false) {
  if (productState.loaded && !force) return productState;
  const state = await api('/me/product-state').catch(() => ({ cart: [], cartItems: [], wishlist: [] }));
  productState = {
    loaded: true,
    cart: new Set((state.cart || []).map(String)),
    cartItems: Array.isArray(state.cartItems) ? state.cartItems : [],
    wishlist: new Set((state.wishlist || []).map(String))
  };
  return productState;
}

/**
 * The cart link in the header carries a running count. It is derived from the
 * same productState.cartItems every control reads, so it cannot drift from the
 * steppers on the page.
 */
function refreshCartBadge() {
  const total = (productState.cartItems || []).reduce((sum, item) => sum + Number(item.quantity || 0), 0);
  $$('[data-cart-count]').forEach((badge) => {
    badge.textContent = total > 0 ? Number(total).toLocaleString('fa-IR') : '';
    badge.toggleAttribute('hidden', total < 1);
    const link = badge.closest('a');
    if (link) link.setAttribute('aria-label', total > 0 ? `سبد خرید، ${Number(total).toLocaleString('fa-IR')} کالا` : 'سبد خرید');
  });
}

/**
 * Does this control stand for one exact line, or for the product as a whole?
 *
 * A card in a grid speaks for the product: its number is everything of that
 * product in the basket, whichever size. A cart line speaks for one line, and
 * must keep showing that line's own quantity even when the same perfume is in
 * the basket twice in different sizes -- so it declares its variant as fixed
 * and is never repainted from another line's total.
 */
function controlVariant(control) {
  return control.dataset.variantFixed === 'true' ? String(control.dataset.variantSku || '') : null;
}

/** The smallest this control may go. Cart lines floor at 1; cards may reach 0. */
function controlFloor(control) {
  const floor = Number(control.dataset.minQuantity);
  return Number.isFinite(floor) ? Math.max(0, floor) : 0;
}

function syncProductCardControls(productId, animate = true) {
  const id = String(productId || '');
  const items = productState.cartItems.filter((item) => String(item.product) === id);
  const total = items.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
  const primary = items[0] || {};
  $$(`[data-product-cart-control][data-product-id="${CSS.escape(id)}"]`).forEach((control) => {
    const fixed = controlVariant(control);
    const quantity = fixed === null
      ? total
      : Number(items.find((item) => String(item.variantSku || '') === fixed)?.quantity || 0);
    control.classList.toggle('has-items', quantity > 0);
    if (fixed === null) control.dataset.variantSku = primary.variantSku || '';
    const output = control.querySelector('[data-product-cart-count]');
    if (output) output.textContent = Number(quantity).toLocaleString('fa-IR');
    const stock = Number(control.dataset.stock || 0);
    const floor = controlFloor(control);
    control.querySelectorAll('[data-product-cart-step]').forEach((button) => {
      if (fixed === null) button.dataset.variantSku = primary.variantSku || '';
      // The increment stops at the stock ceiling rather than letting the
      // customer build a quantity the server is going to refuse, and the
      // decrement stops at whatever floor this control declares.
      const step = Number(button.dataset.productCartStep || 0);
      button.disabled = step > 0
        ? (stock > 0 && quantity >= stock)
        : quantity <= floor;
    });
    if (animate) {
      control.classList.remove('is-changing');
      requestAnimationFrame(() => control.classList.add('is-changing'));
      setTimeout(() => control.classList.remove('is-changing'), 420);
    }
  });
}

async function refreshProductCardControls(productId, animate = true) {
  await loadProductState(true);
  syncProductCardControls(productId, animate);
  refreshCartBadge();
}

/* --------------------------------------------------------------------------
 * Quantity changes are coalesced.
 *
 * A visitor holding "+" produced one request per tap, and because each one
 * returned its own snapshot of the cart the displayed number could settle on a
 * stale value. Taps now move the number immediately and accumulate into a
 * pending delta; the delta is sent once the tapping stops. The server's answer
 * is always what the control ends up showing.
 * -------------------------------------------------------------------------- */
const PENDING_QUANTITY_FLUSH_MS = 400;
const pendingQuantitySteps = new Map();

function pendingKey(product, variantSku) {
  return `${product}::${variantSku || ''}`;
}

function displayedQuantity(control) {
  const output = control.querySelector('[data-product-cart-count]');
  const digits = String(output?.textContent || '0').replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
  return Number(digits) || 0;
}

function paintQuantity(product, variantSku, quantity) {
  $$(`[data-product-cart-control][data-product-id="${CSS.escape(String(product))}"]`).forEach((control) => {
    // A control fixed to another size is not showing this number.
    const fixed = controlVariant(control);
    if (fixed !== null && fixed !== String(variantSku || '')) return;
    const stock = Number(control.dataset.stock || 0);
    const floor = controlFloor(control);
    control.classList.toggle('has-items', quantity > 0);
    const output = control.querySelector('[data-product-cart-count]');
    if (output) output.textContent = Number(quantity).toLocaleString('fa-IR');
    control.querySelectorAll('[data-product-cart-step]').forEach((button) => {
      const step = Number(button.dataset.productCartStep || 0);
      button.disabled = step > 0
        ? (stock > 0 && quantity >= stock)
        : quantity <= floor;
    });
  });
}

/**
 * Redraw the cart page, if that is where we are.
 *
 * The chunks share one global scope, so the cart page's own loader is reachable
 * by name; the guard is what keeps this a no-op everywhere else.
 */
async function redrawCartPageIfPresent() {
  if (!document.querySelector('[data-page="cart"]')) return;
  if (typeof loadCart !== 'function') return;
  await loadCart().catch(() => {});
}

async function flushPendingQuantity(product, variantSku) {
  const key = pendingKey(product, variantSku);
  const entry = pendingQuantitySteps.get(key);
  if (!entry || entry.inFlight) return;
  const target = entry.target;
  entry.inFlight = true;
  try {
    if (target <= 0) {
      const query = variantSku ? `?variantSku=${encodeURIComponent(variantSku)}` : '';
      await api(`/cart/${encodeURIComponent(product)}${query}`, { method: 'DELETE' });
    } else {
      // `target` is the absolute quantity the visitor tapped their way to, so
      // the request that carries it must SET, not ADD. PATCH sets; POST adds to
      // whatever is already on the line. Choosing between them from a local
      // flag was a real hazard: productState is a client-side cache, and any
      // moment it says "not in the basket" about a line the server does have
      // -- a first paint, a stale snapshot, a second tab -- the POST would add
      // the target to the existing count and silently double the order.
      //
      // So it always sets, and only falls back to adding when the server itself
      // says there is nothing to set. At that point the line genuinely does not
      // exist, existing is zero, and adding the target lands on the target.
      try {
        await api(`/cart/${encodeURIComponent(product)}`, { method: 'PATCH', body: { variantSku, quantity: target } });
      } catch (error) {
        if (error?.status !== 404) throw error;
        await api('/cart', { method: 'POST', body: { product, variantSku, quantity: target } });
      }
    }
    await refreshProductCardControls(product);
    refreshCartBadge();
    // On the cart page the number is only part of what changed: the line total,
    // the basket total and the discount all follow from it. The page owns that
    // redraw, so it is asked to do it once the coalesced request has landed --
    // once per settled burst, not once per tap.
    await redrawCartPageIfPresent();
  } catch (error) {
    toast(error.message);
    // Put the control back to whatever the server actually holds.
    await refreshProductCardControls(product, false).catch(() => {});
    await redrawCartPageIfPresent();
  } finally {
    pendingQuantitySteps.delete(key);
  }
}

function queueQuantityChange(control, product, variantSku, step) {
  const stock = Number(control.dataset.stock || 0);
  const floor = controlFloor(control);
  const key = pendingKey(product, variantSku);
  const existing = pendingQuantitySteps.get(key);
  const current = existing ? existing.target : displayedQuantity(control);
  let next = current + step;

  // The ceiling is said at the moment of the tap, not after a round trip. The
  // server would refuse the same number a second later, and a message that
  // arrives then -- with the count already snapped back -- reads as the site
  // losing the taps rather than as a stock limit.
  //
  // It is announced on the tap that *reaches* the limit, not only on one that
  // would pass it: the control greys its «+» out at exactly that point, and a
  // button that stops responding with nothing said is the same puzzle from the
  // other side. `current < stock` keeps it to once per climb rather than once
  // per tap.
  if (stock > 0 && next >= stock) {
    if (current < stock) toast(`بیش از ${Number(stock).toLocaleString('fa-IR')} عدد از این محصول موجود نیست`);
    next = stock;
    if (next === current) return;
  }
  if (next < floor) next = floor;
  if (next === current) return;

  const entry = existing || { target: current, inFlight: false, timer: null };
  entry.target = next;
  pendingQuantitySteps.set(key, entry);

  // Move the number now; the request follows once the tapping settles.
  paintQuantity(product, variantSku, next);

  clearTimeout(entry.timer);
  entry.timer = setTimeout(() => flushPendingQuantity(product, variantSku), PENDING_QUANTITY_FLUSH_MS);
}

async function changeProductCardQuantity(button) {
  const control = button.closest('[data-product-cart-control]');
  if (!control || control.getAttribute('aria-busy') === 'true') return;
  const product = control.dataset.productId;
  const variantSku = control.dataset.variantSku || button.dataset.variantSku || '';
  queueQuantityChange(control, product, variantSku, Number(button.dataset.productCartStep || 0));
}


/* ------------------------------------------------------------------------- *
 * PWA: service worker lifecycle, update prompt and the install affordance.
 * ------------------------------------------------------------------------- */

const PWA_DISMISS_KEY = 'chavillInstallDismissedAt';
// Dismissing is a "not now", not a permanent opt-out: the offer returns after
// this window. The old boolean flag was also written on `appinstalled`, so a
// later uninstall left a flag that suppressed the button forever.
const PWA_DISMISS_DAYS = 14;

function installDismissedRecently() {
  const raw = pwaStore(PWA_DISMISS_KEY);
  if (!raw) return false;
  const at = Number(raw);
  if (!Number.isFinite(at)) return false;
  return (Date.now() - at) < PWA_DISMISS_DAYS * 24 * 60 * 60 * 1000;
}

function pwaStore(key, value) {
  try {
    if (value === undefined) return localStorage.getItem(key);
    localStorage.setItem(key, value);
    return value;
  } catch {
    return null;
  }
}

/**
 * Shared confirmation dialog.
 *
 * This lived in the admin chunk, which meant the account panel, the ticket view
 * and the order-cancel button all depended on the admin bundle being present on
 * a storefront page. It is a general UI primitive, so it belongs here with the
 * other shared ones.
 */
/* --------------------------------------------------------------------------
 * Signing in at the moment it is needed.
 *
 * Being told "برای ادامه وارد حساب کاربری شوید" in a toast and left on the page
 * is a dead end: it names the requirement and offers no way to meet it. The
 * dialog below puts ورود and ثبت‌نام in front of the person where they already
 * are, remembers what they were trying to do, and finishes it for them once
 * they are back.
 *
 * None of this touches the requirement itself. The server still refuses the
 * request, still checks the session, and the replay below is an ordinary
 * authenticated call -- the same one the button would have made.
 * -------------------------------------------------------------------------- */

const PENDING_INTENT_KEY = 'chavillPendingIntent';

function rememberIntent(intent) {
  try {
    sessionStorage.setItem(PENDING_INTENT_KEY, JSON.stringify({
      ...intent,
      returnTo: location.pathname + location.search,
      at: Date.now()
    }));
  } catch { /* private mode: the sign-in still works, just without the replay */ }
}

function readPendingIntent() {
  try {
    const raw = sessionStorage.getItem(PENDING_INTENT_KEY);
    if (!raw) return null;
    const intent = JSON.parse(raw);
    // Half an hour is long enough to sign in and short enough that an intent
    // from an abandoned session never surprises someone later.
    if (!intent?.at || Date.now() - intent.at > 30 * 60 * 1000) {
      clearPendingIntent();
      return null;
    }
    return intent;
  } catch {
    return null;
  }
}

function clearPendingIntent() {
  try { sessionStorage.removeItem(PENDING_INTENT_KEY); } catch { /* nothing to clear */ }
}

/** Where to send someone after they sign in, if they were mid-something. */
function pendingIntentReturnUrl() {
  const intent = readPendingIntent();
  return intent?.returnTo || '';
}

/**
 * Offer the two ways in, without leaving the page behind.
 *
 * Returns nothing: whichever button is pressed navigates, and the intent is
 * already stored by then.
 */
/**
 * Shut whatever modal is already open, through its own close control.
 *
 * Clicking each modal's close button rather than removing the element runs that
 * modal's own teardown -- its keydown listener comes off, `has-modal` comes off
 * the body -- which simply deleting the node would leave behind.
 *
 * Two overlays on screen at once is a layering problem waiting to happen, and it
 * already happened: the sign-in prompt opened from inside the volume picker and
 * sat behind it. Sharing one z-index fixes the symptom; not stacking them in the
 * first place is what actually makes the flow legible.
 */
function dismissOpenModals() {
  for (const node of document.querySelectorAll(MODAL_NODE_SELECTOR)) closeModalNode(node);
}

/* --------------------------------------------------------------------------
 * Back closes the open overlay; it does not navigate the page.
 *
 * Every popup on the site -- the variant picker, the product finder, the
 * sign-in prompt, confirm dialogs, admin popups, the ticket image preview, the
 * iOS install sheet -- and the mobile drawer with it, is a bare element with
 * its own close control and no relationship to history. A back press fell
 * straight through to the page underneath.
 *
 * One shared guard handles all of them. When the first overlay appears it
 * pushes a single history entry carrying the *same* URL, so nothing navigates;
 * a back press while an overlay is open is caught here and spent closing the
 * topmost overlay through its own teardown. When the last overlay is closed
 * from its own UI instead, the entry is taken back off, so an ordinary back
 * press still leaves the page and no page needs two back presses to exit.
 * -------------------------------------------------------------------------- */
const MODAL_NODE_SELECTOR = [
  '.pretty-confirm-backdrop', '.confirm-dialog-backdrop', '.signin-prompt-backdrop',
  '.variant-picker-overlay', '.product-finder-overlay', '.auth-flow-overlay', '.quick-view-overlay',
  '.attachment-preview-backdrop', '.pwa-ios-sheet-backdrop', '.admin-popup-backdrop'
].join(',');

// Ordered so a compound backdrop (order-detail, broadcast-preview and the
// database-wipe dialog all also carry pretty-confirm-backdrop) is closed
// through its own specific control first, and a bare confirm/prompt last.
const MODAL_CLOSE_CONTROLS = [
  '.variant-picker-close', '[data-quick-view-close]', '[data-auth-flow-close]', '[data-order-detail-close]',
  '[data-admin-popup-close]', '[data-attachment-preview-close]', '.attachment-preview-close',
  '[data-pwa-ios-close]', '.signin-prompt-close', '[data-wipe-close]',
  '[data-preview-cancel]', '[data-prompt-cancel]', '[data-confirm-cancel]'
];

let overlayHistoryActive = false;
let overlayHistorySuppressPop = false;
// Whatever had focus when the guard entry was dropped. A history traversal
// moves focus to the document, so the element a closing overlay just handed
// focus back to has to be held here and put back once the traversal lands.
let overlayHistoryFocus = null;

/** Close one body-level modal through its own control, or tear it down. */
function closeModalNode(node) {
  if (!node || !node.isConnected) return;
  for (const control of MODAL_CLOSE_CONTROLS) {
    const button = node.querySelector(control);
    if (button) { button.click(); return; }
  }
  // No recognised control: some modals only listen for Escape.
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  if (node.isConnected) {
    node.remove();
    document.body.classList.remove('has-modal', 'auth-flow-open');
  }
}

/**
 * Every overlay currently on screen, topmost last: the drawer, then the
 * category popup that sits inside it, then any body-level modal above both.
 */
function openOverlays() {
  const list = [];
  const menu = document.getElementById('mobileMenu');
  // data-open is set and cleared synchronously by setMobileMenuOpen; `is-open`
  // lands a frame later and `hidden` lingers through the slide-out, so neither
  // is reliable at the moment this is asked.
  if (menu && menu.dataset.open === 'true') {
    list.push({ close: () => setMobileMenuOpen(false) });
    if (typeof drawerCategoryPopup === 'function' && drawerCategoryPopup()) {
      list.push({ close: () => closeDrawerCategoryPopup() });
    }
  }
  for (const node of document.querySelectorAll(MODAL_NODE_SELECTOR)) {
    list.push({ close: () => closeModalNode(node) });
  }
  return list;
}

/**
 * Give up the guard entry without traversing history.
 *
 * Called when an overlay is closing *because the visitor is following a link*.
 * The ordinary close path drops the entry with `history.back()`, and that is
 * exactly wrong here: a click listener runs before the browser performs the
 * anchor's navigation, but the microtask that calls `back()` is queued from it
 * and the traversal lands *after* the new entry is pushed -- so the back()
 * rewinds the very navigation the tap asked for. In the admin panel that made
 * «پشتیبانی» in the drawer look completely dead: the hash was set and then
 * immediately undone, every single tap.
 *
 * Forgetting the entry instead leaves it in history with the URL the visitor
 * was already on, so Back from the new section still returns them there.
 */
function releaseOverlayHistory() {
  overlayHistoryActive = false;
}

/** Push or release the single guard entry to match what is on screen. */
function syncOverlayHistory() {
  const open = openOverlays().length > 0;
  if (open === overlayHistoryActive) return;
  if (open) {
    overlayHistoryActive = true;
    try {
      history.pushState({ ...(history.state || {}), chavillOverlay: true }, '', location.href);
    } catch { overlayHistoryActive = false; }
    return;
  }
  overlayHistoryActive = false;
  // Closed from its own UI: drop the entry we added, and swallow the popstate
  // it fires so it is not misread as "back pressed to close an overlay".
  if (history.state && history.state.chavillOverlay) {
    overlayHistorySuppressPop = true;
    // Captured before the traversal, restored after it. Every overlay on the
    // site closes by focusing whatever opened it and then letting this run, so
    // without this the focus ring landed on <body> every time -- keyboard and
    // screen-reader users were dropped at the top of the page by closing any
    // popup, which is the one thing a modal must not do.
    overlayHistoryFocus = document.activeElement;
    try { history.back(); } catch { overlayHistorySuppressPop = false; overlayHistoryFocus = null; }
  }
}

function setupModalHistoryGuard() {
  if (window.__chavillOverlayGuard) return;
  window.__chavillOverlayGuard = true;

  let scheduled = false;
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    Promise.resolve().then(() => { scheduled = false; syncOverlayHistory(); });
  };
  // Body-level modals are appended to and removed from <body>; the drawer and
  // the category popup toggle instead, so their own open/close calls schedule().
  window.__chavillOverlaySync = schedule;
  window.__chavillOverlayRelease = releaseOverlayHistory;
  new MutationObserver(schedule).observe(document.body, { childList: true });

  window.addEventListener('popstate', (event) => {
    if (overlayHistorySuppressPop) {
      overlayHistorySuppressPop = false;
      // This traversal is the guard's own bookkeeping -- an overlay closed from
      // its own UI, and the entry pushed when it opened is being dropped. The
      // URL never changed, so nothing on the page should react to it. Without
      // this, the catalogue's popstate listener re-fetched and re-rendered the
      // whole grid every time any popup was dismissed, which also replaced the
      // very button the popup was handing focus back to.
      event.stopImmediatePropagation();
      const restore = overlayHistoryFocus;
      overlayHistoryFocus = null;
      // After the next frame, not during the event: the traversal's own focus
      // reset lands around here, so focusing now would be undone a moment later.
      if (restore && restore !== document.body) {
        requestAnimationFrame(() => { if (restore.isConnected) restore.focus(); });
      }
      return;
    }
    const overlays = openOverlays();
    if (!overlays.length) { overlayHistoryActive = false; return; }
    // Back with an overlay open. The URL did not change, so nothing navigates;
    // this press is spent closing the topmost overlay. Stop the event here so a
    // page-level popstate listener (the catalogue re-fetch) does not also run.
    event.stopImmediatePropagation();
    overlayHistoryActive = false;
    overlays[overlays.length - 1].close();
    schedule();
  });
}

function promptSignIn({ title = 'برای ادامه وارد حساب خود شوید', message = 'برای افزودن به سبد خرید و ثبت سفارش، اول وارد حساب کاربری‌تان شوید. اگر حساب ندارید، ساختنش کمتر از یک دقیقه طول می‌کشد.', intent = null } = {}) {
  document.querySelector('.signin-prompt-backdrop')?.remove();
  // The intent is stored first: the volume the person picked is part of it, and
  // closing the picker below throws that selection away from the screen.
  if (intent) rememberIntent(intent);
  dismissOpenModals();

  const overlay = document.createElement('div');
  overlay.className = 'cv-modal signin-prompt-backdrop';
  overlay.innerHTML = `<section class="cv-modal-panel signin-prompt" role="dialog" aria-modal="true" aria-labelledby="signInPromptTitle">
    <button class="cv-modal-close signin-prompt-close" type="button" aria-label="بستن">×</button>
    <span class="signin-prompt-eyebrow">حساب کاربری</span>
    <h2 id="signInPromptTitle">${escapeHtml(title)}</h2>
    <p>${escapeHtml(message)}</p>
    <div class="signin-prompt-actions">
      <a class="btn" href="/login" data-signin-go>ورود</a>
      <a class="btn secondary" href="/register" data-signin-go>ثبت‌نام</a>
    </div>
    <button class="btn ghost signin-prompt-later" type="button">فعلاً نه</button>
  </section>`;
  document.body.appendChild(overlay);
  document.body.classList.add('has-modal');

  const close = () => {
    overlay.remove();
    document.body.classList.remove('has-modal');
    document.removeEventListener('keydown', onKeydown);
  };
  const onKeydown = (event) => { if (event.key === 'Escape') close(); };
  document.addEventListener('keydown', onKeydown);
  overlay.addEventListener('click', (event) => { if (event.target === overlay) close(); });
  overlay.querySelector('.signin-prompt-close').addEventListener('click', close);
  overlay.querySelector('.signin-prompt-later').addEventListener('click', () => { clearPendingIntent(); close(); });
  overlay.querySelector('[data-signin-go]')?.focus();
}

/** Is this the "you must be signed in" refusal, rather than any other failure? */
function isSignInRequired(error) {
  return Number(error?.status) === 401;
}

/**
 * Finish what was interrupted.
 *
 * Called once the account has loaded. Only replays on the page the person was
 * on when they were stopped, so a stored intent cannot fire somewhere
 * unexpected, and clears itself either way.
 */
async function resumePendingIntent() {
  const intent = readPendingIntent();
  if (!intent || !currentAuth.user) return;
  const here = location.pathname + location.search;
  if (intent.returnTo && intent.returnTo !== here) return;
  clearPendingIntent();
  if (intent.action === 'cart-add' && intent.product && typeof addCart === 'function') {
    const added = await addCart(intent.product, intent.variantSku || '', null);
    if (added) toast('محصولی که انتخاب کرده بودید به سبد خرید اضافه شد');
  }
}

function prettyConfirm(title, message, confirmText = 'تأیید') {
  return new Promise((resolve) => {
    const modal = document.createElement('div');
    modal.className = 'cv-modal pretty-confirm-backdrop confirm-dialog-backdrop';
    modal.innerHTML = `<section class="cv-modal-panel pretty-confirm confirm-dialog" role="alertdialog" aria-modal="true"><button class="cv-modal-close pretty-confirm-x" type="button" data-confirm-cancel aria-label="بستن">×</button><span class="confirm-dialog-label">تأیید عملیات</span><h3>${escapeHtml(title)}</h3><p>${escapeHtml(message)}</p><small>بعد از تأیید، این تغییر قابل بازگشت نیست.</small><div class="row"><button class="btn danger" type="button" data-confirm-ok>${escapeHtml(confirmText)}</button><button class="btn ghost" type="button" data-confirm-cancel>انصراف</button></div></section>`;
    document.body.appendChild(modal);
    const finish = (value) => { document.removeEventListener('keydown', onKeydown); modal.remove(); resolve(value); };
    const onKeydown = (event) => { if (event.key === 'Escape') finish(false); };
    document.addEventListener('keydown', onKeydown);
    modal.querySelector('[data-confirm-ok]').addEventListener('click', () => finish(true));
    modal.querySelectorAll('[data-confirm-cancel]').forEach((button) => button.addEventListener('click', () => finish(false)));
    modal.addEventListener('click', (event) => { if (event.target === modal) finish(false); });
    modal.querySelector('[data-confirm-cancel]')?.focus();
  });
}

function showInfoModal(title, message, closeText = 'متوجه شدم') {
  document.querySelector('.chavill-info-modal')?.remove();
  const modal = document.createElement('div');
  modal.className = 'cv-modal pretty-confirm-backdrop confirm-dialog-backdrop chavill-info-modal';
  modal.innerHTML = `<section class="cv-modal-panel pretty-confirm confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="chavillInfoModalTitle">
    <button class="cv-modal-close pretty-confirm-x" type="button" data-info-close aria-label="بستن">×</button>
    <span class="confirm-dialog-label">اطلاع‌رسانی</span>
    <h3 id="chavillInfoModalTitle">${escapeHtml(title)}</h3>
    <p>${escapeHtml(message)}</p>
    <div class="row"><button class="btn" type="button" data-info-close>${escapeHtml(closeText)}</button></div>
  </section>`;
  document.body.appendChild(modal);
  document.body.classList.add('has-modal');
  window.__chavillOverlaySync?.();
  const close = () => {
    document.removeEventListener('keydown', onKeydown);
    modal.remove();
    document.body.classList.remove('has-modal');
    window.__chavillOverlaySync?.();
  };
  const onKeydown = (event) => { if (event.key === 'Escape') close(); };
  document.addEventListener('keydown', onKeydown);
  modal.querySelectorAll('[data-info-close]').forEach((btn) => btn.addEventListener('click', close));
  modal.addEventListener('click', (event) => { if (event.target === modal) close(); });
  modal.querySelector('[data-info-close]')?.focus();
}

/* --------------------------------------------------------------------------
 * The layout switch.
 *
 * One value, matching the single breakpoint in the stylesheets. The JS used to
 * test 850px and 860px while the CSS switched at 1050, 900, 850, 760, 700 and
 * 600, so the scripts and the styles disagreed about whether a given width was
 * "mobile" -- which is how the catalog filter drawer ended up open on a tablet
 * and collapsed on a phone.
 * -------------------------------------------------------------------------- */
const MOBILE_LAYOUT_QUERY = '(max-width: 1024px)';

function mobileLayoutMedia() {
  return window.matchMedia(MOBILE_LAYOUT_QUERY);
}

function isMobileLayout() {
  return mobileLayoutMedia().matches;
}

function isStandaloneApp() {
  // `minimal-ui` is deliberately not treated as installed: some Android
  // browsers report it during ordinary browsing, which suppressed the button.
  return window.matchMedia('(display-mode: standalone)').matches
    || window.matchMedia('(display-mode: fullscreen)').matches
    || window.matchMedia('(display-mode: window-controls-overlay)').matches
    || navigator.standalone === true;
}

function isIosSafari() {
  const ua = navigator.userAgent || '';
  // iPadOS 13+ reports a desktop Mac UA, so fall back to touch-point sniffing.
  const iOSDevice = /iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
  if (!iOSDevice) return false;
  // Chrome/Firefox/Edge on iOS cannot add to the home screen.
  return !/crios|fxios|edgios|opios/i.test(ua);
}

/* ==========================================================================
   Web Push

   Asking for notification permission is a one-shot resource: a browser that has
   been told "no" cannot be asked again from script, ever. So the browser prompt
   is never the first thing a person sees. They get a plain Persian explanation
   of what would be sent, and the real prompt only fires if they say yes to that.

   Where it can actually work:
   - Android Chrome and desktop Chrome, installed or in a normal tab.
   - iOS/iPadOS only when the site has been added to the home screen. In a
     normal Safari tab the API is either absent or guaranteed to fail, so the
     offer is not shown there at all rather than burning the one chance.
   ========================================================================== */

/**
 * How a refusal is remembered.
 *
 * A cookie rather than localStorage: it expires by itself, so "ask again in a
 * day" needs no arithmetic on every visit and no stale key left behind once the
 * day is up. One day is long enough not to nag and short enough that someone
 * who was simply busy gets another chance.
 */
const PUSH_DECLINED_COOKIE = 'chavillPushDeclined';
const PUSH_DECLINE_MAX_AGE = 86400; // exactly one day

function pushSupported() {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

/**
 * Can this browser actually deliver a push?
 *
 * iOS only honours it from an installed home-screen app; offering it in a tab
 * there produces a prompt that can never succeed.
 */
function pushCanWork() {
  if (!pushSupported()) return false;
  if (isIosSafari() && !isStandaloneApp()) return false;
  return true;
}

function pushDeclinedRecently() {
  return document.cookie.split('; ').some((entry) => entry.startsWith(`${PUSH_DECLINED_COOKIE}=`));
}

/**
 * Remember a refusal for one day.
 *
 * Secure is set because the site is https and push cannot work anywhere else;
 * SameSite=Lax keeps it off cross-site requests while surviving a normal
 * arrival from a link.
 */
function rememberPushDecline() {
  const secure = location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${PUSH_DECLINED_COOKIE}=1; Max-Age=${PUSH_DECLINE_MAX_AGE}; Path=/; SameSite=Lax${secure}`;
}

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  return Uint8Array.from([...raw].map((char) => char.charCodeAt(0)));
}

/** Subscribe this browser and hand the subscription to the server. */
async function subscribeToPush() {
  const config = await api('/push/config').catch(() => null);
  if (!config?.enabled || !config.publicKey) return false;
  const registration = await navigator.serviceWorker.ready;
  const existing = await registration.pushManager.getSubscription();
  const subscription = existing || await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(config.publicKey)
  });
  const raw = subscription.toJSON();
  await api('/push/subscriptions', {
    method: 'POST',
    body: { endpoint: raw.endpoint, keys: { p256dh: raw.keys?.p256dh, auth: raw.keys?.auth } }
  });
  return true;
}

/**
 * Offer notifications, in words, before the browser asks.
 *
 * Called after something that makes the offer make sense -- placing an order,
 * where the customer has an obvious reason to want to hear what happens next.
 *
 * The order of the checks below is the whole design:
 *
 *  - a refusal in the last day means say nothing at all, of any kind;
 *  - permission already granted means never prompt, just make sure the
 *    subscription is really there, because a lost one is a device that has
 *    quietly stopped receiving anything;
 *  - permission hard-denied at the browser level cannot be re-prompted by any
 *    amount of asking -- requestPermission() returns 'denied' without showing
 *    anything -- so offering the dialog again would be a button that does
 *    nothing. That case gets a sentence about site settings instead;
 *  - only a genuinely undecided browser sees the dialog.
 */
async function offerPushNotifications() {
  if (!pushCanWork() || !currentAuth.user) return;
  // A refusal is respected completely for a day: no dialog, and no note either.
  if (pushDeclinedRecently()) return;

  if (Notification.permission === 'granted') {
    // Nothing to ask. Just heal a subscription that went missing.
    await syncPushSubscription();
    return;
  }

  if (Notification.permission === 'denied') {
    // Honest about what can and cannot be undone from here.
    toast('اعلان برای این سایت در مرورگر شما مسدود است. برای دریافت خبر سفارش، از تنظیمات سایت در مرورگر اجازه اعلان را روی «مجاز» بگذارید.');
    rememberPushDecline();
    return;
  }

  const accepted = await prettyConfirm(
    'خبر سفارش را روی گوشی بگیرید',
    'با فعال‌کردن اعلان، تغییر وضعیت سفارش، پاسخ پشتیبانی و موجود شدن کالاهای مورد علاقه‌تان را حتی وقتی سایت باز نیست به شما اطلاع می‌دهیم.',
    'فعال کن'
  );
  // Declining our own dialog is a refusal like any other: quiet for a day, then
  // askable again, because the browser itself is still undecided.
  if (!accepted) {
    rememberPushDecline();
    return;
  }

  // One path for actually switching it on, shared with the settings switch, so
  // the two cannot drift apart. Saying nothing when the subscribe step fails is
  // how a granted permission that stores nothing looked identical to a working
  // one, so whatever comes back is shown.
  const result = await enablePushOnThisDevice();
  if (result.state === 'denied') rememberPushDecline();
  toast(result.message);
}

/**
 * Keep the server's copy in step on load.
 *
 * If permission is already granted, the subscription is re-sent quietly: push
 * subscriptions rotate on their own, and a stale endpoint is a device that
 * silently stops receiving anything.
 */
async function syncPushSubscription() {
  if (!pushCanWork() || Notification.permission !== 'granted' || !currentAuth.user) return;
  await subscribeToPush().catch(() => {});
}

/* --------------------------------------------------------------------------
 * Turning notifications on deliberately.
 *
 * The post-order offer above is the polite moment, but it is only a moment:
 * one page, one order, and only if the person says yes right then. Anyone who
 * dismissed it, ordered before the feature existed, or simply wants it on a
 * second device had no way to get there at all -- which is why the site looked
 * like it never asked for notification permission.
 *
 * The panel switch below is that way. It is a deliberate act, so unlike the
 * automatic offer it ignores the one-day decline cookie entirely, and every way
 * it can fail says which failure it was instead of quietly doing nothing.
 * -------------------------------------------------------------------------- */

/** What is stopping this device, if anything, in words the panel can show. */
async function pushDeviceState() {
  if (!currentAuth.user) return { state: 'signed-out', message: 'برای فعال‌کردن اعلان وارد حساب خود شوید.' };
  if (!pushSupported()) return { state: 'unsupported', message: 'این مرورگر اعلان مرورگری را پشتیبانی نمی‌کند.' };
  if (!window.isSecureContext) return { state: 'insecure', message: 'اعلان فقط روی نشانی امن (https) کار می‌کند.' };
  if (isIosSafari() && !isStandaloneApp()) {
    return { state: 'ios-tab', message: 'روی آیفون اول باید سایت را با «افزودن به صفحه اصلی» نصب کنید، بعد از داخل همان برنامه اعلان را فعال کنید.' };
  }
  if (Notification.permission === 'denied') {
    return { state: 'denied', message: 'اعلان برای این سایت در تنظیمات مرورگر شما مسدود شده است. از تنظیمات سایت در مرورگر، اجازه اعلان را روی «مجاز» بگذارید.' };
  }
  const config = await api('/push/config').catch(() => null);
  if (!config?.enabled || !config.publicKey) {
    return { state: 'server-off', message: 'اعلان هنوز روی فروشگاه فعال نشده است. کمی بعد دوباره سر بزنید.' };
  }
  if (Notification.permission !== 'granted') return { state: 'available', message: 'اعلان این دستگاه خاموش است.' };
  const registration = await navigator.serviceWorker.ready.catch(() => null);
  const subscription = registration ? await registration.pushManager.getSubscription().catch(() => null) : null;
  return subscription
    ? { state: 'on', message: 'اعلان روی این دستگاه فعال است.' }
    : { state: 'available', message: 'اعلان این دستگاه خاموش است.' };
}

/** Switch it on for this device. Returns the resulting state, never throws. */
async function enablePushOnThisDevice() {
  const before = await pushDeviceState();
  if (before.state !== 'available') return before;
  // Deliberately does not read or write the decline cookie: that cookie governs
  // the automatic offer, and someone who has just pressed this button is not
  // being interrupted by anything.
  try {
    const permission = await Notification.requestPermission();
    if (permission === 'denied') {
      return { state: 'denied', message: 'اجازه اعلان داده نشد. اگر نظرتان عوض شد، از تنظیمات سایت در مرورگر آن را مجاز کنید.' };
    }
    if (permission !== 'granted') return { state: 'available', message: 'اعلان فعال نشد.' };
    if (!await subscribeToPush()) {
      return { state: 'server-off', message: 'اعلان هنوز روی فروشگاه فعال نشده است. کمی بعد دوباره سر بزنید.' };
    }
    return { state: 'on', message: 'اعلان روی این دستگاه فعال شد.' };
  } catch (error) {
    // Chrome switches the Push API off entirely in a private window and fails
    // the subscribe with a bare AbortError. Telling someone to "try again" there
    // is telling them to repeat something that cannot work in that window.
    if (error?.name === 'AbortError' || error?.name === 'NotAllowedError') {
      return {
        state: 'private-window',
        message: 'در پنجره ناشناس مرورگر امکان فعال‌کردن اعلان نیست. لطفاً از پنجره معمولی مرورگر اقدام کنید.'
      };
    }
    return { state: 'available', message: 'فعال‌کردن اعلان انجام نشد. دوباره تلاش کنید.' };
  }
}

/** Switch it off for this device: unsubscribe here and forget the row there. */
async function disablePushOnThisDevice() {
  try {
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();
    if (subscription) {
      await api('/push/subscriptions', { method: 'DELETE', body: { endpoint: subscription.endpoint } }).catch(() => {});
      await subscription.unsubscribe().catch(() => {});
    }
  } catch { /* nothing subscribed here */ }
  // The browser permission itself is the person's to give back, not ours to
  // revoke, so re-enabling later needs no second prompt.
  return { state: 'available', message: 'اعلان این دستگاه خاموش شد.' };
}

/* --------------------------------------------------------------------------
 * Automatic updates.
 *
 * There is deliberately no "a new version is ready" prompt: the worker calls
 * skipWaiting() and claims its clients as soon as it has installed, so the next
 * navigation is always the current build. What needs care is the page that is
 * already open when that happens. Reloading it under the visitor would lose a
 * half-filled form, an open support conversation, or worse, a checkout in
 * flight -- so the refresh waits for a moment when losing the page costs
 * nothing, and if that moment never comes, the next navigation picks it up.
 * -------------------------------------------------------------------------- */

const UPDATE_RELOAD_KEY = 'chavillUpdateReloadedFor';
let pendingUpdateVersion = '';
let updateRefreshArmed = false;
let updateRefreshing = false;

/** Pages where a reload could cost the visitor money or an order. */
const REFRESH_FORBIDDEN_PAGES = ['/checkout', '/payment-result', '/invoice', '/tracking'];

function hasUnsavedInput() {
  const fields = document.querySelectorAll('input, textarea, select, [contenteditable="true"]');
  for (const field of fields) {
    if (field.disabled || field.readOnly) continue;
    const type = String(field.type || '').toLowerCase();
    if (['hidden', 'submit', 'button', 'reset'].includes(type)) continue;
    if (field.isContentEditable) {
      if (field.textContent.trim()) return true;
      continue;
    }
    if (type === 'checkbox' || type === 'radio') {
      if (field.checked !== field.defaultChecked) return true;
      continue;
    }
    if (field.tagName === 'SELECT') {
      const def = [...field.options].find((option) => option.defaultSelected);
      if (def && def.value !== field.value) return true;
      continue;
    }
    // A search box the visitor has typed into counts: reloading throws it away.
    if (String(field.value || '') !== String(field.defaultValue || '')) return true;
  }
  return false;
}

function isSafeToRefresh() {
  if (updateRefreshing) return false;
  const page = location.pathname.replace(/\.html$/, '').replace(/\/$/, '') || '/';
  if (REFRESH_FORBIDDEN_PAGES.includes(page)) return false;
  // A live support conversation is a conversation in progress.
  if (ticketRealtimeState.socket) return false;
  // Anything modal is by definition something the visitor is part-way through.
  if (document.querySelector('[aria-modal="true"], .pwa-ios-sheet-backdrop')) return false;
  // A request the page started and has not finished.
  if (document.querySelector('[data-busy="true"], .is-busy')) return false;
  if (hasUnsavedInput()) return false;
  return true;
}

function performUpdateRefresh() {
  if (updateRefreshing) return;
  updateRefreshing = true;
  // One reload per update per tab. Without this, a worker that keeps claiming
  // clients and a controllerchange handler that keeps reloading feed each other.
  try { sessionStorage.setItem(UPDATE_RELOAD_KEY, pendingUpdateVersion || 'unknown'); } catch { /* private mode */ }
  location.reload();
}

function scheduleSeamlessRefresh() {
  if (updateRefreshing || updateRefreshArmed) return;
  let already = null;
  try { already = sessionStorage.getItem(UPDATE_RELOAD_KEY); } catch { /* private mode */ }
  if (already && already === (pendingUpdateVersion || 'unknown')) return;

  if (isSafeToRefresh()) { performUpdateRefresh(); return; }

  // Not now. Watch for a safe moment rather than forcing one; on this site a
  // navigation is a full page load, so simply doing nothing also works.
  updateRefreshArmed = true;
  let idleTimer = null;
  const attempt = () => {
    if (!isSafeToRefresh()) return;
    cleanup();
    performUpdateRefresh();
  };
  const restartIdle = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(attempt, 60_000);
  };
  const onHidden = () => { if (document.hidden) attempt(); };
  function cleanup() {
    clearTimeout(idleTimer);
    document.removeEventListener('visibilitychange', onHidden);
    ['pointerdown', 'keydown', 'input'].forEach((type) => document.removeEventListener(type, restartIdle, true));
  }
  document.addEventListener('visibilitychange', onHidden);
  ['pointerdown', 'keydown', 'input'].forEach((type) => document.addEventListener(type, restartIdle, true));
  restartIdle();
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  if (location.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(location.hostname)) return;
  if (window.__chavillSwBound) return;
  window.__chavillSwBound = true;

  // A first install also fires controllerchange (activate calls clients.claim()),
  // and refreshing there would make every first-time visitor load twice. Only an
  // update -- where a controller was already in charge -- is worth refreshing for.
  const hadControllerAtStartup = Boolean(navigator.serviceWorker.controller);

  navigator.serviceWorker.addEventListener('message', (event) => {
    if (event.data && event.data.type === 'CHAVILL_ACTIVATED') pendingUpdateVersion = String(event.data.version || '');
  });

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadControllerAtStartup) return;
    scheduleSeamlessRefresh();
  });

  navigator.serviceWorker.register('/sw.js', { scope: '/' }).then((registration) => {
    const checkForUpdate = () => registration.update().catch(() => {});
    // A tab left open for a long time should still end up on the current build.
    setInterval(checkForUpdate, 30 * 60 * 1000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) checkForUpdate(); });
    // If a worker installed while this page was loading, it is already taking
    // over; give the page the same deferred refresh rather than leaving it stale.
    if (registration.waiting && navigator.serviceWorker.controller) scheduleSeamlessRefresh();
  }).catch(() => { /* offline or unsupported: the site still works normally */ });
}

function iosInstallSheet() {
  if (document.querySelector('.pwa-ios-sheet-backdrop')) return;
  const shareIcon = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 3v12"/><path d="m8 7 4-4 4 4"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>';
  const plusIcon = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 9v6M9 12h6"/></svg>';
  const overlay = document.createElement('div');
  overlay.className = 'cv-modal pwa-ios-sheet-backdrop';
  overlay.innerHTML = '<div class="cv-modal-panel pwa-ios-sheet" role="dialog" aria-modal="true" aria-label="راهنمای نصب برنامه چویل">'
    + '<button class="cv-modal-close pwa-ios-close" type="button" data-pwa-ios-close aria-label="بستن">×</button>'
    + '<img src="/icons/icon-192.png" alt="" width="52" height="52">'
    + '<h2>نصب برنامه چویل</h2>'
    + '<p>برای افزودن چویل به صفحه اصلی، این دو مرحله را در سافاری انجام دهید:</p>'
    + '<ol>'
    + '<li><i>' + shareIcon + '</i><span>در نوار پایین سافاری، روی دکمه <b>اشتراک‌گذاری</b> بزنید.</span></li>'
    + '<li><i>' + plusIcon + '</i><span>گزینه <b>افزودن به صفحه اصلی</b> را انتخاب کنید.</span></li>'
    + '</ol>'
    + '<button class="btn pwa-ios-done" type="button" data-pwa-ios-close>متوجه شدم</button>'
    + '</div>';
  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  overlay.querySelectorAll('[data-pwa-ios-close]').forEach((el) => el.addEventListener('click', close));
  overlay.addEventListener('click', (event) => { if (event.target === overlay) close(); });
  document.addEventListener('keydown', function onKey(event) {
    if (event.key !== 'Escape') return;
    close();
    document.removeEventListener('keydown', onKey);
  });
}

/**
 * Can this device be offered an install right now, and if not, why not?
 *
 * The floating dock and the install buttons in the two settings panels all ask
 * this rather than each working it out, so they can never disagree about
 * whether the app is already installed.
 */
function pwaInstallAvailability() {
  if (isStandaloneApp()) return { available: false, reason: 'standalone' };
  if (chavillAppInstalled) return { available: false, reason: 'installed' };
  if (chavillInstallPromptEvent) return { available: true, reason: 'prompt', ios: false };
  if (isIosSafari()) return { available: true, reason: 'ios', ios: true };
  return { available: false, reason: 'unsupported' };
}

/**
 * Run the install, however this browser does it.
 *
 * The one place the native prompt is consumed. It used to live inside the
 * floating dock's click handler, which meant a second entry point could only be
 * added by copying it -- and a copy would have had its own idea of when the
 * single-use prompt event had been spent.
 *
 * @returns {Promise<'accepted'|'dismissed'|'ios'|'unavailable'|'failed'>}
 */
async function requestPwaInstall() {
  const state = pwaInstallAvailability();
  if (!state.available) return 'unavailable';
  // iOS Safari never fires beforeinstallprompt; it gets the manual sheet.
  if (!chavillInstallPromptEvent) {
    if (state.ios) { iosInstallSheet(); return 'ios'; }
    pwaLog('install requested with no stored prompt event');
    return 'unavailable';
  }
  const promptEvent = chavillInstallPromptEvent;
  let outcome = null;
  try {
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice;
    outcome = choice && choice.outcome;
  } catch (error) {
    pwaLog('prompt() failed', error && error.message);
    return 'failed';
  }
  pwaLog('install outcome:', outcome);
  // A prompt event can only be used once, whatever the answer.
  chavillInstallPromptEvent = null;
  if (outcome !== 'accepted') pwaStore(PWA_DISMISS_KEY, String(Date.now()));
  notifyInstallSubscribers('install-attempt');
  return outcome === 'accepted' ? 'accepted' : 'dismissed';
}

/**
 * Wire up an install button that lives inside a settings panel.
 *
 * Same install path as the floating button, offered somewhere people go
 * looking for it: the dock can be dismissed once and never seen again, which
 * left no way back to the install on a phone.
 *
 * @param {ParentNode} scope the panel that was just rendered
 */
function bindPanelInstallButton(scope) {
  const root = (scope || document).querySelector('[data-pwa-install-panel]');
  if (!root) return;
  const button = root.querySelector('[data-pwa-install-action]');
  const note = root.querySelector('[data-pwa-install-note]');

  const sync = () => {
    const state = pwaInstallAvailability();
    if (state.available) {
      button.hidden = false;
      button.disabled = false;
      note.textContent = state.ios
        ? 'روی این دستگاه، راهنمای نصب در سافاری نمایش داده می‌شود.'
        : 'با زدن این دکمه، پنجره نصب برنامه باز می‌شود.';
      return;
    }
    button.hidden = true;
    note.textContent = state.reason === 'standalone'
      ? 'در حال حاضر روی این دستگاه نصب شده است.'
      : state.reason === 'installed'
        ? 'برنامه روی این دستگاه نصب شد.'
        : 'این مرورگر نصب برنامه را پشتیبانی نمی‌کند. برای نصب، سایت را در Chrome یا Safari باز کنید.';
  };

  button.addEventListener('click', async () => {
    button.disabled = true;
    const previous = button.textContent;
    button.textContent = 'در حال نصب…';
    const outcome = await requestPwaInstall();
    button.textContent = previous;
    button.disabled = false;
    if (outcome === 'accepted') toast('برنامه چویل نصب شد');
    else if (outcome === 'dismissed') toast('نصب برنامه لغو شد');
    else if (outcome === 'failed') toast('نصب برنامه ممکن نشد؛ دوباره تلاش کنید');
    sync();
  });

  // Stay in step with the dock: a prompt event that arrives after the panel was
  // drawn, or an install completed from either control, updates both.
  chavillInstallSubscribers.push(sync);
  window.matchMedia('(display-mode: standalone)').addEventListener?.('change', sync);
  sync();
}

/** The markup for that button. Shared so both panels render the same control. */
function panelInstallButtonMarkup() {
  return '<section class="settings-block pwa-install-block" data-pwa-install-panel>'
    + '<div class="settings-block-head"><div><h3>نصب اپلیکیشن</h3>'
    + '<p class="muted">چویل را روی صفحه اصلی دستگاه خود نصب کنید تا سریع‌تر به آن دسترسی داشته باشید.</p></div></div>'
    + '<button class="btn" type="button" data-pwa-install-action hidden>'
    + '<img src="/icons/icon-192.png" alt="" width="20" height="20">نصب اپلیکیشن چویل</button>'
    + '<p class="muted" data-pwa-install-note role="status" aria-live="polite"></p>'
    + '</section>';
}

function setupInstallPrompt() {
  if (window.__chavillInstallBound) return;
  window.__chavillInstallBound = true;

  let dock = null;
  const ios = isIosSafari();

  const blockedReason = () => {
    if (isStandaloneApp()) return 'already running standalone';
    if (chavillAppInstalled) return 'installed this session';
    if (installDismissedRecently()) return 'dismissed recently';
    if (!chavillInstallPromptEvent && !ios) return 'waiting for beforeinstallprompt';
    return '';
  };

  const removeDock = () => { if (dock) { dock.remove(); dock = null; } };

  const mountDock = () => {
    if (dock) return;
    const blocked = blockedReason();
    if (blocked) { pwaLog('install button not shown:', blocked); return; }

    dock = document.createElement('div');
    dock.className = 'pwa-install-dock';
    // Sits clear of the cookie notice, which occupies the same corner. It used
    // to simply refuse to mount until the notice was answered, which on mobile
    // often meant never. The offset is measured, not guessed, because the notice
    // is much taller on small screens.
    applyDockOffset();
    dock.innerHTML = '<button class="pwa-install-button" type="button" data-pwa-install>'
      + '<img src="/icons/icon-192.png" alt="" width="20" height="20">'
      + '<span>نصب برنامه چویل</span></button>'
      + '<button class="pwa-install-dismiss" type="button" data-pwa-install-dismiss aria-label="بستن پیشنهاد نصب">×</button>';
    document.body.appendChild(dock);
    requestAnimationFrame(() => { if (dock) dock.classList.add('is-visible'); });
    pwaLog('install button shown', { ios, viaPrompt: !!chavillInstallPromptEvent });

    dock.querySelector('[data-pwa-install-dismiss]').addEventListener('click', () => {
      pwaStore(PWA_DISMISS_KEY, String(Date.now()));
      pwaLog('install offer dismissed by user');
      removeDock();
    });

    // The same install path the settings panels use; the dock only decides what
    // to do with itself afterwards.
    dock.querySelector('[data-pwa-install]').addEventListener('click', async () => {
      const outcome = await requestPwaInstall();
      // The iOS sheet is now on screen and the dock should stay behind it.
      if (outcome === 'ios' || outcome === 'failed') return;
      // Accepted, or dismissed: either way stop offering it this visit.
      removeDock();
    });
  };

  // The bottom of the screen is shared with anything else docked there. The
  // cookie notice used to be the only such thing; the list is kept (rather than
  // the whole measurement being deleted) because the update bar can still
  // appear here, and an empty list simply means nothing to stack above.
  const DOCK_BLOCKERS = [];

  function applyDockOffset() {
    if (!dock) return;
    const blockers = DOCK_BLOCKERS
      .map((selector) => document.querySelector(selector))
      .filter(Boolean)
      .map((el) => el.getBoundingClientRect())
      .filter((rect) => rect.height > 1 && rect.bottom > window.innerHeight - 260);
    if (!blockers.length) {
      dock.style.removeProperty('--install-dock-lift');
      dock.classList.remove('is-raised');
      return;
    }
    const highestTop = Math.min(...blockers.map((rect) => rect.top));
    dock.style.setProperty('--install-dock-lift', (Math.round(window.innerHeight - highestTop) + 12) + 'px');
    dock.classList.add('is-raised');
  }

  const sync = () => {
    if (isStandaloneApp() || chavillAppInstalled) { removeDock(); return; }
    // Mount whenever an install path exists, whether the prompt event arrived
    // before this chunk parsed (parked by the inline capture) or after it.
    if (chavillInstallPromptEvent || ios) mountDock();
  };

  // Consume whatever the early capture already collected, then stay subscribed.
  chavillInstallSubscribers.push(sync);
  sync('init');

  // iOS has no event to wait for, so offer the manual path once the page settles.
  if (ios) setTimeout(mountDock, 900);

  // The cookie notice shares the bottom-left corner. Rather than blocking on it,
  // drop the raised offset as soon as it goes away. No polling deadline.
  if (typeof MutationObserver === 'function') {
    // Re-measure whenever anything is added to or removed from the bottom area.
    const observer = new MutationObserver(() => applyDockOffset());
    observer.observe(document.body, { childList: true });
  }
  window.addEventListener('resize', () => applyDockOffset());
  window.addEventListener('chavill:floating-ui-change', () => applyDockOffset());

  // Leaving standalone mode is not observable, but entering it is.
  window.matchMedia('(display-mode: standalone)').addEventListener?.('change', (event) => {
    if (event.matches) removeDock();
  });
}

function setupPwa() {
  registerServiceWorker();
  setupInstallPrompt();
}

/* --------------------------------------------------------------------------
 * Standalone (installed) shell.
 *
 * Everything here is gated on the app actually running from the home screen, so
 * the ordinary browser view is untouched.
 * -------------------------------------------------------------------------- */

function setupStandaloneShell() {
  if (!isStandaloneApp()) {
    pwaLog('browser mode: standalone shell not applied');
    return;
  }
  document.documentElement.classList.add('is-standalone');
  pwaLog('standalone shell applied');
  // Use the single unified floating .bottom-nav glass island across both browser
  // and installed PWA views (no duplicate legacy .app-bottom-nav).
  markCurrentNavigation($('.bottom-nav'));

  // In an installed app an external link opening in-place is a dead end, since
  // there is no browser chrome to go back with.
  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[href]');
    if (!link) return;
    const href = link.getAttribute('href') || '';
    if (!/^https?:\/\//i.test(href)) return;
    if (new URL(href, location.href).origin === location.origin) return;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
  });
}
