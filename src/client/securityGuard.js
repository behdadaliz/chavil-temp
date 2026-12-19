/* Chavil Client Security Guard & Dual-Key Ban Enforcement (Temporary 24h + Permanent)
 * Stores ONLY non-sensitive device calibration, UI metadata, and ban state.
 * Raw authentication secrets, session IDs, and admin tokens remain exclusively
 * in server-verified HttpOnly cookies.
 */
(() => {
  if (typeof window === 'undefined') return;

  const BAN_PRIMARY_KEY = 'device_ban';
  const BAN_UNTIL_KEY = 'device_ban_until';
  const BAN_SHADOW_KEY = '_cv_ui_cal_9x4f';
  const DEVICE_CAL_KEY = 'chavill.device.cal';
  const UI_PREFS_KEY = 'chavill.ui.prefs';
  const SESSION_META_KEY = 'chavill.session.meta';
  const BAN_DURATION_MS = 24 * 60 * 60 * 1000;

  let cachedDeviceKey = '';
  let countdownTimerId = null;
  let serverSyncTimerId = null;
  let serverSyncInFlight = false;
  let restrictedLinkGuardBound = false;

  function safeStorageGet(store, key) {
    try {
      return store.getItem(key);
    } catch {
      return null;
    }
  }

  function safeStorageSet(store, key, value) {
    try {
      store.setItem(key, String(value));
    } catch {}
  }

  function safeStorageRemove(store, key) {
    try {
      store.removeItem(key);
    } catch {}
  }

  function isSupportPath() {
    try {
      const p = String(window.location?.pathname || '/').replace(/\/+$/, '') || '/';
      return p === '/contact';
    } catch {
      return false;
    }
  }

  function toFaDigits(value) {
    return String(value).replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);
  }

  function formatCountdownFa(remainingMs) {
    const totalSeconds = Math.max(0, Math.floor(remainingMs / 1000));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return toFaDigits(`${pad(hours)}:${pad(minutes)}:${pad(seconds)}`);
  }

  function initNonSensitiveStorageLayers() {
    try {
      const existingPrefs = safeStorageGet(localStorage, UI_PREFS_KEY);
      if (!existingPrefs) {
        safeStorageSet(localStorage, UI_PREFS_KEY, JSON.stringify({
          dir: 'rtl',
          locale: 'fa-IR',
          density: window.innerWidth < 768 ? 'compact' : 'comfortable',
          updatedAt: Date.now()
        }));
      }
      const existingMeta = safeStorageGet(sessionStorage, SESSION_META_KEY);
      if (!existingMeta) {
        const tabId = (window.crypto && typeof window.crypto.randomUUID === 'function')
          ? window.crypto.randomUUID().slice(0, 12)
          : String(Date.now());
        safeStorageSet(sessionStorage, SESSION_META_KEY, JSON.stringify({
          tabId,
          bootAt: Date.now(),
          csrfSynced: false
        }));
      }
      const savedCal = safeStorageGet(localStorage, DEVICE_CAL_KEY);
      if (savedCal) {
        const parsed = JSON.parse(savedCal);
        if (parsed && typeof parsed.k === 'string' && parsed.k.includes('.')) {
          cachedDeviceKey = parsed.k;
        }
      }
    } catch {}
  }

  function setDeviceKey(key) {
    const clean = String(key || '').trim();
    if (!clean || clean.length > 96 || !clean.includes('.')) return;
    cachedDeviceKey = clean;
    safeStorageSet(localStorage, DEVICE_CAL_KEY, JSON.stringify({
      k: clean,
      v: 1,
      ts: Date.now()
    }));
    try {
      const meta = JSON.parse(safeStorageGet(sessionStorage, SESSION_META_KEY) || '{}');
      meta.csrfSynced = true;
      meta.lastSyncAt = Date.now();
      safeStorageSet(sessionStorage, SESSION_META_KEY, JSON.stringify(meta));
    } catch {}
  }

  function getDeviceKey() {
    if (cachedDeviceKey) return cachedDeviceKey;
    try {
      const savedCal = safeStorageGet(localStorage, DEVICE_CAL_KEY);
      if (savedCal) {
        const parsed = JSON.parse(savedCal);
        if (parsed && typeof parsed.k === 'string' && parsed.k.includes('.')) {
          cachedDeviceKey = parsed.k;
          return cachedDeviceKey;
        }
      }
    } catch {}
    return '';
  }

  function parseShadowBan(raw) {
    if (!raw) return null;
    if (raw === 'permanent') {
      return { active: true, isPermanent: true, untilMs: null, strikeNumber: 4, banKey: '' };
    }
    if (raw === 'true') {
      return { active: true, isPermanent: false, untilMs: Date.now() + BAN_DURATION_MS, strikeNumber: 1, banKey: '' };
    }
    try {
      const parsed = JSON.parse(raw);
      if (parsed && (parsed.a === 1 || parsed.active === true)) {
        const isPermanent = Boolean(parsed.p === 1 || parsed.isPermanent === true || parsed.u === 'permanent');
        const strikeNumber = Math.max(1, Number(parsed.s || parsed.strikeNumber || (isPermanent ? 4 : 1)) || 1);
        const banKey = typeof parsed.k === 'string' ? parsed.k.slice(0, 64) : '';
        if (isPermanent) {
          return { active: true, isPermanent: true, untilMs: null, strikeNumber, banKey };
        }
        const untilMs = parsed.u ? Date.parse(parsed.u) : (Date.now() + BAN_DURATION_MS);
        if (Number.isFinite(untilMs)) {
          return { active: true, isPermanent: false, untilMs, strikeNumber, banKey };
        }
      }
    } catch {}
    return null;
  }

  function writeDualBanKeys({ untilMs = null, isPermanent = false, strikeNumber = 1, banKey = '' } = {}) {
    const permanent = Boolean(isPermanent);
    const strike = Math.max(1, Number(strikeNumber) || (permanent ? 4 : 1));
    const safeKey = String(banKey || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);

    if (permanent) {
      safeStorageSet(localStorage, BAN_PRIMARY_KEY, 'permanent');
      safeStorageSet(localStorage, BAN_UNTIL_KEY, 'permanent');
      safeStorageSet(localStorage, BAN_SHADOW_KEY, JSON.stringify({
        a: 1,
        p: 1,
        u: null,
        s: strike,
        k: safeKey,
        v: 3
      }));
      return { active: true, isPermanent: true, untilIso: '', untilMs: null, strikeNumber: strike, banKey: safeKey };
    }

    const safeUntilMs = Number.isFinite(untilMs) && untilMs > Date.now()
      ? untilMs
      : Date.now() + BAN_DURATION_MS;
    const untilIso = new Date(safeUntilMs).toISOString();
    safeStorageSet(localStorage, BAN_PRIMARY_KEY, 'true');
    safeStorageSet(localStorage, BAN_UNTIL_KEY, untilIso);
    safeStorageSet(localStorage, BAN_SHADOW_KEY, JSON.stringify({
      a: 1,
      p: 0,
      u: untilIso,
      s: strike,
      k: safeKey,
      v: 3
    }));
    return { active: true, isPermanent: false, untilIso, untilMs: safeUntilMs, strikeNumber: strike, banKey: safeKey };
  }

  function clearAllBanKeys() {
    safeStorageRemove(localStorage, BAN_PRIMARY_KEY);
    safeStorageRemove(localStorage, BAN_UNTIL_KEY);
    safeStorageRemove(localStorage, BAN_SHADOW_KEY);
  }

  function readAndSyncBanState() {
    const primaryRaw = safeStorageGet(localStorage, BAN_PRIMARY_KEY);
    const untilRaw = safeStorageGet(localStorage, BAN_UNTIL_KEY);
    const shadowRaw = safeStorageGet(localStorage, BAN_SHADOW_KEY);

    const primaryPermanent = primaryRaw === 'permanent' || untilRaw === 'permanent';
    const primaryActive = primaryRaw === 'true' || primaryPermanent;
    const primaryUntilMs = (!primaryPermanent && untilRaw) ? Date.parse(untilRaw) : NaN;
    const shadow = parseShadowBan(shadowRaw);

    if (!primaryActive && !shadow) {
      return { active: false, isPermanent: false, untilIso: '', untilMs: null, strikeNumber: 0, banKey: '' };
    }

    const isPermanent = Boolean(primaryPermanent || (shadow && shadow.isPermanent));
    const strikeNumber = Math.max(1, Number(shadow?.strikeNumber || (isPermanent ? 4 : 1)) || 1);
    const banKey = String(shadow?.banKey || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);

    if (isPermanent) {
      const expectedShadow = JSON.stringify({ a: 1, p: 1, u: null, s: strikeNumber, k: banKey, v: 3 });
      if (primaryRaw !== 'permanent' || untilRaw !== 'permanent' || shadowRaw !== expectedShadow) {
        return writeDualBanKeys({ isPermanent: true, strikeNumber, banKey });
      }
      return { active: true, isPermanent: true, untilIso: '', untilMs: null, strikeNumber, banKey };
    }

    const now = Date.now();
    const candidateUntilMs = Math.max(
      Number.isFinite(primaryUntilMs) ? primaryUntilMs : 0,
      shadow && Number.isFinite(shadow.untilMs) ? shadow.untilMs : 0
    );

    const effectiveUntilMs = candidateUntilMs > 0 ? candidateUntilMs : (now + BAN_DURATION_MS);

    if (effectiveUntilMs <= now) {
      clearAllBanKeys();
      return { active: false, isPermanent: false, untilIso: '', untilMs: null, strikeNumber: 0, banKey: '' };
    }

    const untilIso = new Date(effectiveUntilMs).toISOString();
    const expectedShadow = JSON.stringify({ a: 1, p: 0, u: untilIso, s: strikeNumber, k: banKey, v: 3 });
    if (primaryRaw !== 'true' || untilRaw !== untilIso || shadowRaw !== expectedShadow) {
      return writeDualBanKeys({ untilMs: effectiveUntilMs, isPermanent: false, strikeNumber, banKey });
    }

    return { active: true, isPermanent: false, untilIso, untilMs: effectiveUntilMs, strikeNumber, banKey };
  }

  function stopTimers() {
    if (countdownTimerId) {
      clearInterval(countdownTimerId);
      countdownTimerId = null;
    }
    if (serverSyncTimerId) {
      clearInterval(serverSyncTimerId);
      serverSyncTimerId = null;
    }
  }

  function removeBanUi() {
    stopTimers();
    const overlay = document.getElementById('chavil-security-lock-overlay');
    if (overlay) overlay.remove();
    const banner = document.getElementById('chavil-restricted-support-banner');
    if (banner) banner.remove();
    if (document.body) {
      document.body.style.overflow = '';
    }
  }

  function startCountdownTick(state) {
    if (countdownTimerId) {
      clearInterval(countdownTimerId);
      countdownTimerId = null;
    }
    if (state.isPermanent || !state.untilMs) return;

    const tick = () => {
      const remaining = state.untilMs - Date.now();
      const el = document.getElementById('chavil-ban-countdown');
      if (remaining <= 0) {
        clearAllBanKeys();
        removeBanUi();
        syncBanStatusWithServer({ reloadOnLift: true });
        return;
      }
      if (el) {
        el.textContent = formatCountdownFa(remaining);
      }
    };

    tick();
    countdownTimerId = setInterval(tick, 1000);
  }

  function bindRestrictedSupportLinkGuard() {
    if (restrictedLinkGuardBound) return;
    restrictedLinkGuardBound = true;
    document.addEventListener('click', (event) => {
      const state = readAndSyncBanState();
      if (!state.active || !isSupportPath()) return;
      const anchor = event.target?.closest?.('a[href]');
      if (!anchor) return;
      const href = String(anchor.getAttribute('href') || '').trim();
      if (!href || href.startsWith('#') || href.startsWith('tel:') || href.startsWith('mailto:')) return;
      try {
        const targetUrl = new URL(href, window.location.origin);
        const targetPath = targetUrl.pathname.replace(/\/+$/, '') || '/';
        if (targetUrl.origin === window.location.origin && targetPath === '/contact') return;
      } catch {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const notice = document.getElementById('chavil-restricted-nav-notice');
      if (notice) {
        notice.textContent = 'در زمان محدودیت دستگاه، تنها صفحه پشتیبانی در دسترس است.';
        notice.style.display = 'block';
      }
      const banner = document.getElementById('chavil-restricted-support-banner');
      banner?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    }, true);
  }

  function renderSupportModeBanner(state) {
    const render = () => {
      const existingOverlay = document.getElementById('chavil-security-lock-overlay');
      if (existingOverlay) existingOverlay.remove();
      if (document.body) document.body.style.overflow = '';

      let banner = document.getElementById('chavil-restricted-support-banner');
      if (!banner) {
        banner = document.createElement('div');
        banner.id = 'chavil-restricted-support-banner';
        banner.setAttribute('role', 'status');
        banner.style.cssText = [
          'background:#ffffff',
          'border-bottom:1px solid #e2e8f0',
          'padding:14px 20px',
          'direction:rtl',
          'font-family:Vazirmatn,Tahoma,sans-serif',
          'position:relative',
          'z-index:50'
        ].join(';');
        const target = document.body.firstElementChild;
        if (target) document.body.insertBefore(banner, target);
        else document.body.appendChild(banner);
      }

      const strikeLabel = state.isPermanent
        ? 'محدودیت دائمی'
        : `محدودیت ۲۴ ساعته (نوبت ${toFaDigits(state.strikeNumber)} از ۳)`;

      const timingHtml = state.isPermanent
        ? '<span style="font-size:.82rem;font-weight:700;color:#b91c1c;background:#fef2f2;padding:4px 10px;border-radius:999px">محدودیت دائمی — نیازمند بررسی مدیر</span>'
        : `<span style="font-size:.82rem;font-weight:700;color:#065f46;background:#ecfdf5;padding:4px 10px;border-radius:999px">زمان باقی‌مانده: <strong id="chavil-ban-countdown" dir="ltr" style="font-variant-numeric:tabular-nums">${formatCountdownFa((state.untilMs || Date.now()) - Date.now())}</strong></span>`;

      banner.innerHTML = ''
        + '<div style="max-width:1120px;margin:0 auto;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px">'
        + '  <div style="display:flex;flex-direction:column;gap:4px">'
        + '    <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px">'
        + '      <span style="display:inline-block;padding:3px 10px;border-radius:999px;background:#fef2f2;color:#b91c1c;font-size:.76rem;font-weight:700">حالت دسترسی محدود · فقط پشتیبانی</span>'
        + `      <span style="font-size:.8rem;color:#64748b">${strikeLabel}</span>`
        + '    </div>'
        + '    <p style="margin:0;font-size:.85rem;color:#334155;line-height:1.7">دسترسی این دستگاه به سایر بخش‌های فروشگاه محدود شده است، اما می‌توانید از همین صفحه درخواست بازبینی خود را برای پشتیبانی ارسال کنید.</p>'
        + '    <div id="chavil-restricted-nav-notice" style="display:none;font-size:.78rem;color:#b91c1c;font-weight:600"></div>'
        + '  </div>'
        + `  <div style="display:flex;align-items:center;gap:8px">${timingHtml}</div>`
        + '</div>';

      bindRestrictedSupportLinkGuard();
      startCountdownTick(state);
    };

    if (document.body) render();
    else document.addEventListener('DOMContentLoaded', render, { once: true });
  }

  function renderLockOverlay(state) {
    if (!document || !document.documentElement) return;
    if (isSupportPath()) {
      renderSupportModeBanner(state);
      return;
    }

    const render = () => {
      const existingBanner = document.getElementById('chavil-restricted-support-banner');
      if (existingBanner) existingBanner.remove();

      let overlay = document.getElementById('chavil-security-lock-overlay');
      if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = 'chavil-security-lock-overlay';
        overlay.setAttribute('role', 'alertdialog');
        overlay.setAttribute('aria-modal', 'true');
        overlay.style.cssText = [
          'position:fixed',
          'inset:0',
          'z-index:2147483647',
          'background:#f8faf9',
          'display:grid',
          'place-items:center',
          'padding:24px',
          'direction:rtl',
          'font-family:Vazirmatn,Tahoma,sans-serif',
          'overflow-y:auto'
        ].join(';');
        (document.body || document.documentElement).appendChild(overlay);
      }

      const isPermanent = Boolean(state.isPermanent);
      const strikeBadge = isPermanent
        ? 'محدودیت دائمی'
        : `نوبت ${toFaDigits(state.strikeNumber)} از ۳`;

      const heading = isPermanent
        ? 'دسترسی این دستگاه به‌طور دائمی محدود شده است'
        : 'دسترسی این دستگاه موقتاً محدود شده است';

      const bodyCopy = isPermanent
        ? 'به دلیل تکرار فعالیت غیرعادی یا تصمیم مدیر، دسترسی این دستگاه به‌صورت دائمی مسدود شده است. تنها از طریق بررسی مدیر امکان بازگشت دسترسی وجود دارد.'
        : 'به دلیل شناسایی فعالیت غیرعادی یا مشکوک، دسترسی این دستگاه به مدت ۲۴ ساعت محدود شده است. پس از پایان این بازه زمانی، دسترسی به‌طور خودکار بازگردانده می‌شود.';

      const statusBox = isPermanent
        ? '<div style="margin:18px 0 22px;padding:12px 16px;border-radius:12px;background:#fef2f2;border:1px solid #fecaca;color:#991b1b;font-size:.86rem;font-weight:700">وضعیت: مسدودیت دائمی (بدون پایان خودکار)</div>'
        : '<div style="margin:18px 0 22px;padding:14px 16px;border-radius:12px;background:#f8fafc;border:1px solid #e2e8f0;display:flex;align-items:center;justify-content:space-between;gap:12px">'
          + '<span style="font-size:.84rem;color:#475569">زمان باقی‌مانده تا بازگشت خودکار:</span>'
          + `<strong id="chavil-ban-countdown" dir="ltr" style="font-size:1.05rem;color:#065f46;font-variant-numeric:tabular-nums">${formatCountdownFa((state.untilMs || Date.now()) - Date.now())}</strong>`
          + '</div>';

      overlay.innerHTML = ''
        + '<div style="width:min(520px,100%);background:#ffffff;border:1px solid #e2e8f0;border-radius:20px;padding:34px 26px;text-align:center;box-shadow:0 20px 48px rgba(15,23,42,.08)">'
        + '  <div style="display:flex;align-items:center;justify-content:center;gap:8px;flex-wrap:wrap;margin-bottom:14px">'
        + '    <span style="display:inline-block;padding:5px 13px;border-radius:999px;background:#fef2f2;color:#b91c1c;font-size:.8rem;font-weight:700">حفاظت امنیتی چویل</span>'
        + `    <span style="display:inline-block;padding:5px 12px;border-radius:999px;background:#f1f5f9;color:#475569;font-size:.78rem;font-weight:600">${strikeBadge}</span>`
        + '  </div>'
        + `  <h1 style="margin:0 0 12px;font-size:1.3rem;color:#0f172a;line-height:1.6">${heading}</h1>`
        + `  <p style="margin:0;color:#475569;font-size:.92rem;line-height:1.9">${bodyCopy}</p>`
        + statusBox
        + '  <div style="display:flex;flex-direction:column;gap:10px;align-items:center">'
        + '    <a href="/contact" style="display:inline-flex;align-items:center;justify-content:center;min-width:210px;padding:12px 22px;border-radius:12px;background:#047857;color:#ffffff;text-decoration:none;font-size:.92rem;font-weight:700;transition:background .15s ease">پیام به پشتیبانی</a>'
        + '    <span style="font-size:.78rem;color:#64748b">اگر تصور می‌کنید این محدودیت به‌اشتباه اعمال شده، از طریق پشتیبانی اطلاع دهید.</span>'
        + '  </div>'
        + '</div>';

      if (document.body) {
        document.body.style.overflow = 'hidden';
      }
      startCountdownTick(state);
    };

    if (document.body) render();
    else document.addEventListener('DOMContentLoaded', render, { once: true });
  }

  function scheduleServerSync() {
    if (serverSyncTimerId) return;
    serverSyncTimerId = setInterval(() => {
      const state = readAndSyncBanState();
      if (!state.active) {
        stopTimers();
        return;
      }
      syncBanStatusWithServer({ reloadOnLift: !isSupportPath() });
    }, 45 * 1000);
  }

  async function syncBanStatusWithServer({ reloadOnLift = false } = {}) {
    if (serverSyncInFlight || typeof fetch !== 'function') return null;
    serverSyncInFlight = true;
    try {
      const headers = getSecurityHeaders();
      const response = await fetch('/api/security/ban-status', {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
        headers
      });
      if (!response.ok) return null;
      const data = await response.json().catch(() => null);
      if (!data || typeof data.banned !== 'boolean') return null;

      if (data.banned === false) {
        const wasLocked = Boolean(document.getElementById('chavil-security-lock-overlay'));
        clearAllBanKeys();
        removeBanUi();
        if (reloadOnLift && wasLocked) {
          window.location.reload();
        }
        return { active: false };
      }

      const synced = writeDualBanKeys({
        untilMs: data.banUntil ? Date.parse(data.banUntil) : null,
        isPermanent: Boolean(data.isPermanent),
        strikeNumber: Number(data.strikeNumber || 1),
        banKey: String(data.banKey || '')
      });
      renderLockOverlay(synced);
      scheduleServerSync();
      return synced;
    } catch {
      return null;
    } finally {
      serverSyncInFlight = false;
    }
  }

  function activateBan(input) {
    const opts = (input && typeof input === 'object')
      ? input
      : { untilIso: String(input || '') };
    const parsedMs = opts.untilIso ? Date.parse(opts.untilIso) : NaN;
    const state = writeDualBanKeys({
      untilMs: Number.isFinite(parsedMs) ? parsedMs : (Date.now() + BAN_DURATION_MS),
      isPermanent: Boolean(opts.isPermanent),
      strikeNumber: Number(opts.strikeNumber || (opts.isPermanent ? 4 : 1)),
      banKey: String(opts.banKey || '')
    });
    renderLockOverlay(state);
    scheduleServerSync();
    return state;
  }

  function getSecurityHeaders() {
    const headers = {};
    const deviceKey = getDeviceKey();
    if (deviceKey) headers['X-Chavil-Device'] = deviceKey;
    const banState = readAndSyncBanState();
    if (banState.active) {
      headers['X-Chavil-Client-State'] = banState.isPermanent ? 'restricted-permanent' : 'restricted';
      if (banState.banKey) {
        headers['X-Chavil-Ban-Key'] = banState.banKey;
      }
    }
    return headers;
  }

  function handleApiResponse(status, payload) {
    if (status === 403 && payload && (payload.blocked === true || payload.errorCode === 'ACCESS_RESTRICTED')) {
      activateBan({
        untilIso: payload.banUntil || '',
        isPermanent: Boolean(payload.isPermanent),
        strikeNumber: Number(payload.strikeNumber || 1),
        banKey: String(payload.banKey || '')
      });
      return { blocked: true };
    }
    if (status === 401 && payload && (payload.errorCode === 'SESSION_DEVICE_MISMATCH' || payload.errorCode === 'ADMIN_TOKEN_INVALID')) {
      try {
        const meta = JSON.parse(safeStorageGet(sessionStorage, SESSION_META_KEY) || '{}');
        meta.lastSecurityRevokeAt = Date.now();
        safeStorageSet(sessionStorage, SESSION_META_KEY, JSON.stringify(meta));
      } catch {}
    }
    return { blocked: false };
  }

  function isBanned() {
    const state = readAndSyncBanState();
    if (state.active) {
      renderLockOverlay(state);
      scheduleServerSync();
      return true;
    }
    return false;
  }

  // Self-heal if one of the dual ban keys is tampered with across tabs or DevTools
  window.addEventListener('storage', (event) => {
    if (!event || [BAN_PRIMARY_KEY, BAN_UNTIL_KEY, BAN_SHADOW_KEY].includes(event.key)) {
      const state = readAndSyncBanState();
      if (state.active) {
        renderLockOverlay(state);
        scheduleServerSync();
      } else {
        removeBanUi();
      }
    }
  });

  initNonSensitiveStorageLayers();
  const bootBan = readAndSyncBanState();
  if (bootBan.active) {
    renderLockOverlay(bootBan);
    scheduleServerSync();
    // Immediately verify with server so an Admin unban clears stale localStorage keys automatically
    syncBanStatusWithServer({ reloadOnLift: !isSupportPath() });
  } else if (isSupportPath()) {
    // On /contact, check server status so banned devices arriving via direct link get the calm support banner
    syncBanStatusWithServer({ reloadOnLift: false });
  }

  window.ChavilSecurity = {
    getDeviceKey,
    setDeviceKey,
    getSecurityHeaders,
    handleApiResponse,
    activateBan,
    clearAllBanKeys,
    syncBanStatusWithServer,
    isBanned,
    readAndSyncBanState
  };
})();
