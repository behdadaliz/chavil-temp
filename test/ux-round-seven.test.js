const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const { offlinePage, offlineContentSecurityPolicy } = require('../src/services/pwa');
const { renderPageShell } = require('../src/services/pageShell');
const frontendRenderer = require('../src/services/frontendRenderer');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const core = read('src/client/ad1368115c7c3ae4.js');
const panelClient = read('src/client/680f87f2ec7473c2.js');
const shell = read('src/services/pageShell.js');
const server = read('server.js');
const styleFiles = fs.readdirSync(path.join(root, 'src/styles')).filter((f) => f.endsWith('.css'));
const allStyles = styleFiles.map((f) => read(`src/styles/${f}`)).join('\n');
// Assertions about what a stylesheet or a document *does* must not be
// satisfied -- or defeated -- by a comment that happens to name the same
// selector.
const withoutCssComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const withoutHtmlComments = (html) => html.replace(/<!--[\s\S]*?-->/g, '');
const liveStyles = withoutCssComments(allStyles);

/* ==================== 1. the consent UI is gone ======================== */

test('nothing anywhere asks for cookie consent any more', () => {
  const clients = ['ad1368115c7c3ae4', '680f87f2ec7473c2', '93a41de00e82f453', '262df0ac2310163c', 'aefbe585773be8e3']
    .map((name) => read(`src/client/${name}.js`)).join('\n');

  // No banner, no reader, no writer, no stored answer.
  for (const token of ['setupCookieConsentPopup', 'readCookieConsent', 'persistCookieConsent',
    'hasCookieConsent', 'COOKIE_CONSENT_KEY', 'chavill_cookie_consent', 'chavill_cookie_preferences',
    'data-cookie-accept', 'data-cookie-reject', 'cookie-consent-pop']) {
    assert.ok(!clients.includes(token), `the client still carries ${token}`);
  }
  // No styling left behind for a component that no longer renders.
  for (const selector of ['cookie-consent-pop', 'cookie-card', 'cookie-kicker', 'cookie-copy', 'cookie-actions']) {
    assert.ok(!liveStyles.includes(`.${selector}`), `stylesheets still carry .${selector}`);
  }
  // And no settings toggle for a preference that no longer exists.
  assert.ok(!panelClient.includes('experienceCookies'), 'the settings form still offers a cookie toggle');
  assert.ok(!read('src/routes/api.js').includes('experienceCookies'), 'the route still stores a cookie preference');
  assert.ok(!read('src/models/index.js').includes('experienceCookies'), 'the model still holds a cookie preference');
});

test('the consent gate is gone from analytics rather than defaulted to yes', () => {
  const analytics = read('src/services/analytics.js');
  // The function and every call site, not a flag left permanently true.
  assert.ok(!analytics.includes('consentAllows'), 'a consent gate survives in analytics');
  assert.doesNotMatch(analytics, /chavill_cookie_consent/);
  // Tracking now runs on the same condition it always had minus that gate.
  assert.match(analytics, /if \(!shouldTrack\(req\)\) return next\(\);/);
  assert.match(analytics, /async function recordClick\(AnalyticsEvent, req\) \{\s*const ua =/);
  assert.match(analytics, /async function recordExperimentExposure\(AnalyticsEvent, req, campaigns = \[\]\) \{\s*if \(!campaigns\.length\) return;/);
});

test('the cookies the site actually sets are still set, unconditionally', () => {
  // Session and CSRF are server-side and were never gated.
  assert.match(server, /name: env\.sessionCookieName/);
  assert.match(server, /app\.use\(csrfSynchronisedProtection\)/);
  // The push-decline cookie is written with no consent check anywhere near it.
  const decline = core.slice(core.indexOf('function rememberPushDecline()'), core.indexOf('function urlBase64ToUint8Array'));
  assert.match(decline, /document\.cookie = `\$\{PUSH_DECLINED_COOKIE\}=1/);
  assert.doesNotMatch(decline, /consent/i);
});

/* ============ 2. the drawer's section links, on the admin panel ========= */

test('a drawer link that names a section is current only while that section is open', () => {
  const marker = core.slice(core.indexOf('function markCurrentNavigation(container)'), core.indexOf('function refreshCurrentNavigation()'));
  // The hash is part of the comparison. Without it every admin section matched
  // the drawer's «پشتیبانی» row, whose href shares the admin pathname.
  assert.match(marker, /const currentHash = location\.hash \|\| '';/);
  assert.match(marker, /if \(url\.hash\) return url\.hash === currentHash;/);
  // A hash-less link on a hash-routed page means the default section.
  assert.match(marker, /return !hashRouted \|\| !currentHash;/);
  // And the marks are refreshed when the section changes, since the drawer is
  // built once and reused.
  assert.match(core, /window\.addEventListener\('hashchange', refreshCurrentNavigation\);/);
  assert.match(core, /function refreshCurrentNavigation\(\) \{[\s\S]*?markCurrentNavigation\(\$\('#mobileMenu'\)\)/);
});

test('following a drawer link no longer has its navigation undone', () => {
  // The guard drops its entry by *forgetting* it here, not by traversing.
  assert.match(core, /function releaseOverlayHistory\(\) \{\s*overlayHistoryActive = false;\s*\}/);
  assert.match(core, /window\.__chavillOverlayRelease = releaseOverlayHistory;/);

  const binding = core.slice(core.indexOf("menu.querySelectorAll('a').forEach"), core.indexOf("menu.querySelector('[data-menu-close]')"));
  assert.match(binding, /window\.__chavillOverlayRelease\?\.\(\);/);
  // Released before the close, because closing schedules the history.back()
  // that would otherwise land on top of the navigation.
  assert.ok(binding.indexOf('__chavillOverlayRelease') < binding.indexOf('setMobileMenuOpen(false)'));
});

/* ==================== 3. quantity steppers ============================= */

test('the cart line uses the same coalescing stepper as the product cards', () => {
  const product = { _id: 'p1', slug: 's', title: 'عطر', price: 100000, stock: 5, variants: [], thumbnail: '' };
  const html = frontendRenderer.renderCart({
    items: [{ product, variantSku: '', quantity: 2 }],
    savedForLater: [],
    summary: { subtotal: 200000, discountTotal: 0, goodsTotal: 200000 }
  });
  assert.match(html, /data-product-cart-control data-product-id="p1"/);
  assert.match(html, /data-product-cart-step="-1"/);
  assert.match(html, /data-product-cart-step="1"/);
  assert.match(html, /<output data-product-cart-count/);
  assert.match(html, /data-stock="5"/);
  // Pinned to this line's own size, and floored at one.
  assert.match(html, /data-variant-fixed="true" data-min-quantity="1"/);
  // The per-tap path is gone from the markup and from the client.
  assert.doesNotMatch(html, /data-cart-quantity|data-next-quantity/);
  assert.ok(!core.includes('updateCartQuantity('), 'the per-tap cart handler is still wired');
});

test('a control pinned to one size is never repainted from another line total', () => {
  assert.match(core, /function controlVariant\(control\) \{\s*return control\.dataset\.variantFixed === 'true' \? String\(control\.dataset\.variantSku \|\| ''\) : null;/);
  // The paint skips a control fixed to a different size...
  assert.match(core, /if \(fixed !== null && fixed !== String\(variantSku \|\| ''\)\) return;/);
  // ...and the sync reads that line's own quantity rather than the product's.
  assert.match(core, /const quantity = fixed === null\s*\?\s*total\s*:\s*Number\(items\.find/);
  // A fixed control also keeps the variant it was rendered with.
  assert.match(core, /if \(fixed === null\) control\.dataset\.variantSku = primary\.variantSku \|\| '';/);
});

test('a coalesced quantity always sets the total, and never blind-adds to it', () => {
  const flush = core.slice(core.indexOf('async function flushPendingQuantity'), core.indexOf('function queueQuantityChange'));
  // PATCH sets; POST adds. The absolute target must go through the one that
  // sets, or a stale client-side cache doubles the order.
  assert.match(flush, /method: 'PATCH', body: \{ variantSku, quantity: target \}/);
  assert.match(flush, /if \(error\?\.status !== 404\) throw error;/);
  assert.match(flush, /method: 'POST', body: \{ product, variantSku, quantity: target \}/);
  assert.ok(flush.indexOf("'PATCH'") < flush.indexOf("'POST'"), 'the setting request must be tried first');
  // The old guess is gone.
  assert.ok(!core.includes('entry.existed'), 'the cached in-cart guess still decides the method');
  // And the cart page redraws once per settled burst, not per tap.
  assert.match(core, /async function redrawCartPageIfPresent\(\)/);
  assert.match(core, /document\.querySelector\('\[data-page="cart"\]'\)/);
});

/* ==================== 4. search suggestions ============================ */

test('search suggestions are a real panel, not a datalist', () => {
  const nav = withoutHtmlComments(renderPageShell('/', 'test', { campaigns: [] }));
  assert.doesNotMatch(nav, /<datalist/);
  assert.doesNotMatch(nav, /list="searchSuggestions"/);
  assert.match(nav, /<div id="searchSuggestions" class="search-suggest" role="listbox"/);
  // Announced as a combobox so the list is reachable to assistive tech.
  assert.match(nav, /role="combobox" aria-expanded="false" aria-controls="searchSuggestions"/);
});

test('the panel shows what the endpoint already returns, and says when it has nothing', () => {
  const render = core.slice(core.indexOf('function renderSearchSuggestions'), core.indexOf('function queueSearchSuggestions'));
  // Thumbnail and price come from fields the suggestions endpoint already
  // selects, so nothing here costs an extra request.
  const endpoint = read('src/routes/api.js');
  assert.match(endpoint, /select\('title slug thumbnail price discountPrice offer'\)/);
  assert.match(render, /class="search-suggest-thumb"/);
  assert.match(render, /productPrice\(product\)/);
  assert.match(render, /search-suggest-row--category/);
  assert.match(render, /چیزی پیدا نشد/);
  assert.match(render, /دیدن همه نتیجه‌ها/);
});

test('the panel debounces, closes and navigates correctly', () => {
  assert.match(core, /const SEARCH_SUGGEST_DEBOUNCE_MS = 300;/);
  assert.match(core, /setTimeout\(\(\) => searchSuggestions\(value, input\), SEARCH_SUGGEST_DEBOUNCE_MS\)/);
  // A reply for a term already typed past is discarded.
  assert.match(core, /if \(!result \|\| String\(input\?\.value \|\| ''\)\.trim\(\) !== value\) return;/);

  const setup = core.slice(core.indexOf('function setupSearchSuggestions()'));
  // Outside tap, Escape, choosing a row, and submitting all close it.
  assert.match(setup, /document\.addEventListener\('pointerdown'/);
  assert.match(setup, /if \(event\.key === 'Escape'\) \{\s*closeSearchSuggestions\(\);/);
  assert.match(setup, /closeSearchSuggestions\(\);\s*if \(href\) location\.href = href;/);
  assert.match(core, /closeSearchSuggestions\(\);\s*location\.href = '\/products\?search='/);
  // Arrow keys walk the list.
  assert.match(setup, /event\.key === 'ArrowDown'/);
  assert.match(setup, /event\.key === 'ArrowUp'/);
  // Bound once, on the document, rather than per render.
  assert.match(setup, /if \(window\.chavillSearchSuggestBound\) return;/);
  // The panel is styled by us at both sizes.
  assert.match(allStyles, /\.search-suggest \{/);
  assert.match(allStyles, /\.search-suggest-row \{[\s\S]*?min-height: 56px;/);
});

/* ==================== 5. checkout on a phone =========================== */

test('the confirmation sheet no longer has an unshrinkable flex row in it', () => {
  // The rule that forced the sheet ~400px wide is gone, and nothing replaced
  // it with another element-qualified selector that would win the same way.
  assert.ok(!liveStyles.includes('.checkout-confirm article'), 'the legacy flex row rule is back');
  // The intended grid is what lays the line out.
  assert.match(allStyles, /\.checkout-confirm-item \{\s*display: grid;/);
  // On a phone the name gets its own row instead of a 34px column.
  assert.match(allStyles, /'image detail detail'\s*\n\s*'image price count';/);
  // And the override sits after the rule it overrides, since a media query
  // carries no extra specificity.
  assert.ok(
    allStyles.indexOf("'image detail price'") < allStyles.indexOf("'image detail detail'"),
    'the phone layout must come after the base layout to win'
  );
});

test('the header search field no longer forces the bar wider than a phone', () => {
  const chunk = read('src/styles/1d343337e164aeb2.css');
  // The 220px floor only applies where there is room for it. Left at the top
  // level it came after the max-width:1024px rule that relaxes it, so it won
  // everywhere and pushed the field off the left edge of a 390px screen.
  assert.match(chunk, /@media \(min-width: 1025px\) \{\s*\n\s*\.nav-search \{\s*\n\s*min-width: 220px;/);
  assert.doesNotMatch(chunk, /^\.nav-search \{\s*\n\s*min-width: 220px;/m);
});

/* ==================== 6. the campaign hero ============================= */

test('the hero card is wider, and exactly as tall as it was', () => {
  const chunk = read('src/styles/aefbe585773be8e3.css');
  // Width comes from the inset; it was reduced a step.
  assert.match(chunk, /padding: 0 clamp\(6px, \.6vw, 32px\);/);
  assert.doesNotMatch(chunk, /padding: 0 clamp\(8px, 1vw, 48px\);/);
  assert.match(chunk, /max-width: 1760px;/);
  // Height is set elsewhere and is untouched: the slides are absolutely
  // positioned, so a wider card cannot reflow the box taller.
  assert.match(chunk, /\.campaign-hero-slider \{[\s\S]*?min-height: clamp\(250px, 27vw, 330px\);/);
  assert.match(chunk, /\.campaign-hero-slide \{[\s\S]*?position: absolute;\s*\n\s*inset: 0;/);
});

/* ==================== 7. the offline retry button ====================== */

test('the offline retry button is a real handler, not a blocked onclick', () => {
  const html = offlinePage();
  // An inline handler attribute could never run: helmet's defaults send
  // script-src-attr 'none' for the whole origin.
  assert.doesNotMatch(html, /onclick=/);
  assert.match(html, /<button id="offlineRetry" type="button">تلاش دوباره<\/button>/);
  assert.match(html, /<script>/);
});

test('the offline page authorises its own script by hash, and only that script', () => {
  const html = offlinePage();
  const inline = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const digest = `'sha256-${crypto.createHash('sha256').update(inline, 'utf8').digest('base64')}'`;
  const csp = offlineContentSecurityPolicy();

  assert.ok(csp.includes(digest), 'the CSP does not authorise the script it ships');
  // A hash, not a nonce: the service worker precaches this response and replays
  // it for days, so a per-request nonce would be stale on every replay.
  assert.doesNotMatch(csp, /nonce-/);
  // Still stricter than the site policy, and inline attributes stay refused.
  assert.match(csp, /script-src-attr 'none'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /form-action 'none'/);
  // And the route actually sends it.
  assert.match(server, /res\.setHeader\('Content-Security-Policy', offlineContentSecurityPolicy\(\)\)/);
});

test('retry probes the network before reloading, and says what it found', () => {
  const html = offlinePage();
  // HEAD is deliberate: the worker returns early for anything that is not a
  // GET, so the probe cannot be answered out of the cache.
  assert.match(html, /fetch\(location\.href, \{ method: 'HEAD', cache: 'no-store' \}\)/);
  assert.match(html, /location\.reload\(\);/);
  // A failed probe is reported rather than looking like a dead button.
  assert.match(html, /هنوز اتصالی برقرار نیست/);
  // The browser's own recovery is honoured too.
  assert.match(html, /window\.addEventListener\('online', recover\)/);
  assert.match(html, /navigator\.onLine === false/);
  // The button cannot be double-fired while a probe is in flight.
  assert.match(html, /if \(busy\) return;/);
  assert.match(html, /button\.disabled = true;/);

  // The worker still serves this page for a failed navigation.
  const worker = read('src/services/pwa.js');
  assert.match(worker, /const offline = await cache\.match\(OFFLINE_URL\);/);
  assert.match(worker, /if \(request\.method !== 'GET'\) return;/);
});
