const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const shared = read('src/client/ad1368115c7c3ae4.js');

/**
 * Pull a top-level function (with its body) out of the client chunk so it can
 * be exercised against a fake DOM -- the chunk is a plain script, so this is
 * how the behaviour gets tested rather than pattern-matched.
 */
function extract(name) {
  const start = shared.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `${name} not found`);
  let depth = 0;
  for (let i = shared.indexOf('{', start); i < shared.length; i++) {
    if (shared[i] === '{') depth++;
    else if (shared[i] === '}' && --depth === 0) return shared.slice(start, i + 1);
  }
  throw new Error(`${name} unbalanced`);
}

/**
 * A minimal history + DOM good enough to drive syncOverlayHistory and the
 * popstate handler: overlays are just a list of {close} the fake document
 * "contains", and history is a stack of state objects.
 */
function makeEnv() {
  const overlays = [];
  const historyStack = [{}];
  let index = 0;
  const listeners = {};
  const env = {
    overlays,
    history: {
      get state() { return historyStack[index]; },
      get length() { return historyStack.length; },
      pushState(state) { historyStack.splice(index + 1); historyStack.push(state); index++; },
      back() {
        if (index > 0) index--;
        // popstate fires asynchronously in browsers; here, synchronously after.
        queueMicrotask(() => (listeners.popstate || []).forEach((fn) => fn({ stopImmediatePropagation() {} })));
      }
    },
    location: { href: 'https://shop.test/x' },
    window: {
      addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
      __chavillOverlayGuard: false
    },
    document: { body: {} },
    firePopstate() { (listeners.popstate || []).forEach((fn) => fn({ stopImmediatePropagation() {} })); },
    MutationObserver: class { observe() {} },
    Promise,
    queueMicrotask
  };
  // openOverlays() reads the fake document; give it what it needs.
  env.openOverlays = () => overlays.map((o) => ({ close: o.close }));
  return env;
}

test('the shared modal history guard is wired into boot and covers every popup', () => {
  // Registered before anything that opens a modal.
  assert.match(shared, /setupModalHistoryGuard\(\);/);
  assert.ok(shared.indexOf('setupModalHistoryGuard();') < shared.indexOf('bindGlobalActionDelegates();'));

  // One selector list, and it names every popup on the site.
  const sel = shared.slice(shared.indexOf('const MODAL_NODE_SELECTOR'), shared.indexOf("].join(',')"));
  for (const cls of ['.pretty-confirm-backdrop', '.signin-prompt-backdrop', '.variant-picker-overlay',
    '.product-finder-overlay', '.auth-flow-overlay', '.attachment-preview-backdrop',
    '.pwa-ios-sheet-backdrop', '.admin-popup-backdrop']) {
    assert.ok(sel.includes(cls), `MODAL_NODE_SELECTOR must include ${cls}`);
  }

  // Every modal's own close control is known, so closing runs its teardown.
  const controls = shared.slice(shared.indexOf('const MODAL_CLOSE_CONTROLS'), shared.indexOf('];', shared.indexOf('const MODAL_CLOSE_CONTROLS')));
  for (const ctrl of ['.variant-picker-close', '[data-auth-flow-close]', '[data-order-detail-close]',
    '[data-admin-popup-close]', '[data-attachment-preview-close]', '[data-pwa-ios-close]',
    '.signin-prompt-close', '[data-wipe-close]', '[data-preview-cancel]', '[data-prompt-cancel]',
    '[data-confirm-cancel]']) {
    assert.ok(controls.includes(ctrl), `MODAL_CLOSE_CONTROLS must include ${ctrl}`);
  }

  // The drawer and its category popup are toggles, not body children, so they
  // tell the guard directly.
  assert.match(shared, /window\.__chavillOverlaySync\?\.\(\);/);
  const setMenu = shared.slice(shared.indexOf('function setMobileMenuOpen('), shared.indexOf('function closeMenuOnEscape('));
  assert.match(setMenu, /window\.__chavillOverlaySync\?\.\(\)/);
  assert.match(setMenu, /menu\.dataset\.open = 'true'/);
});

test('a guard entry is pushed for the first overlay and released when the last one closes from its own UI', () => {
  const env = makeEnv();
  const src = extract('syncOverlayHistory');
  // `document` and `overlayHistoryFocus` are here because the guard now holds
  // on to whatever had focus when it drops its entry, so it can be put back
  // after the traversal.
  const fn = new Function('history', 'location', 'openOverlays', 'document', `
    let overlayHistoryActive = arguments[4];
    let overlayHistorySuppressPop = false;
    let overlayHistoryFocus = null;
    ${src}
    return {
      syncOverlayHistory,
      get active() { return overlayHistoryActive; },
      get captured() { return overlayHistoryFocus; }
    };
  `);

  const focused = { name: 'the button that opened it' };
  const guard = fn(env.history, env.location, env.openOverlays, { body: {}, activeElement: focused }, false);

  // First overlay -> one entry pushed, carrying the same URL.
  env.overlays.push({ close() {} });
  guard.syncOverlayHistory();
  assert.equal(env.history.length, 2);
  assert.equal(env.history.state.chavillOverlay, true);

  // A second overlay does not add another entry.
  env.overlays.push({ close() {} });
  guard.syncOverlayHistory();
  assert.equal(env.history.length, 2);

  // Both close from their own UI -> the entry is taken back off.
  env.overlays.length = 0;
  guard.syncOverlayHistory();
  assert.ok(!(env.history.state && env.history.state.chavillOverlay),
    'the pushed entry must be gone once every overlay has closed');
  // ...and whatever had focus at that moment is held for the popstate handler
  // to give back, because the traversal itself moves focus to the document.
  assert.equal(guard.captured, focused);
});

test('back with an overlay open closes it and does not disturb the URL', async () => {
  const env = makeEnv();
  const setup = extract('setupModalHistoryGuard');
  const sync = extract('syncOverlayHistory');
  // The guard also exposes a "give the entry up without traversing" hook, used
  // when an overlay closes because the visitor is following a link.
  const release = extract('releaseOverlayHistory');

  let closed = 0;
  env.overlays.push({ close() { closed++; env.overlays.pop(); } });

  const fn = new Function('history', 'location', 'window', 'document', 'openOverlays', 'MutationObserver', 'queueMicrotask', `
    let overlayHistoryActive = false;
    let overlayHistorySuppressPop = false;
    ${sync}
    ${release}
    ${setup}
    setupModalHistoryGuard();
    return { sync: syncOverlayHistory, release: releaseOverlayHistory, get active() { return overlayHistoryActive; } };
  `);
  const guard = fn(env.history, env.location, env.window, env.document, env.openOverlays, env.MutationObserver, env.queueMicrotask);

  // Overlay opens -> guard pushes its entry.
  guard.sync();
  assert.equal(env.history.state.chavillOverlay, true);
  const urlBefore = env.location.href;

  // Back is pressed.
  env.firePopstate();
  await new Promise((r) => setTimeout(r, 5));

  assert.equal(closed, 1, 'the topmost overlay was closed');
  assert.equal(env.location.href, urlBefore, 'the page URL did not change');
});

test('following a link out of the drawer gives up the guard entry instead of going back', async () => {
  const env = makeEnv();
  const sync = extract('syncOverlayHistory');
  const release = extract('releaseOverlayHistory');

  let backCalls = 0;
  const realBack = env.history.back;
  env.history.back = function countedBack() { backCalls += 1; return realBack.call(this); };

  const fn = new Function('history', 'location', 'openOverlays', `
    let overlayHistoryActive = arguments[3];
    let overlayHistorySuppressPop = false;
    ${sync}
    ${release}
    return { sync: syncOverlayHistory, release: releaseOverlayHistory, get active() { return overlayHistoryActive; } };
  `);
  const guard = fn(env.history, env.location, env.openOverlays, false);

  // Drawer opens: the guard takes its entry.
  env.overlays.push({ close() {} });
  guard.sync();
  assert.equal(env.history.state.chavillOverlay, true);

  // A link inside it is tapped. The click handler releases first, then closes.
  guard.release();
  env.overlays.length = 0;
  guard.sync();

  // Nothing was traversed. A history.back() here is queued from the click
  // handler and lands AFTER the browser has pushed the link's own entry, which
  // is what silently rewound the navigation the tap asked for.
  assert.equal(backCalls, 0, 'the guard must not traverse history while a navigation is starting');
  assert.equal(guard.active, false, 'and it must still consider itself released');
});

test('dismissOpenModals closes each modal through its own control, not by deletion', () => {
  const body = shared.slice(shared.indexOf('function dismissOpenModals()'), shared.indexOf('function dismissOpenModals()') + 200);
  assert.match(body, /for \(const node of document\.querySelectorAll\(MODAL_NODE_SELECTOR\)\) closeModalNode\(node\)/);
  const closeNode = shared.slice(shared.indexOf('function closeModalNode(node)'), shared.indexOf('function openOverlays('));
  assert.match(closeNode, /for \(const control of MODAL_CLOSE_CONTROLS\)/);
  assert.match(closeNode, /button\.click\(\);/);
  // Fallback for a modal with no recognised control.
  assert.match(closeNode, /KeyboardEvent\('keydown', \{ key: 'Escape'/);
});