/**
 * The shared modal system, the checkout address sync, and the relaxed password
 * rule.
 *
 * The modal tests are structural on purpose: what broke before was not one
 * popup's markup but the drift between them -- each picking its own veil,
 * radius and z-index until two of them could not stack. These assert that the
 * system is the single source of those values and that every popup is on it.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

const TOKENS = 'src/styles/c7f2a9e4b1d83650.css';
const SYSTEM = 'src/styles/d4f1c9a7e625308b.css';
const CLIENTS = [
  'src/client/ad1368115c7c3ae4.js',
  'src/client/680f87f2ec7473c2.js',
  'src/client/93a41de00e82f453.js',
  'src/client/262df0ac2310163c.js'
];

/* ============ 1. one modal system ====================================== */

test('every popup reads its look from one set of tokens', () => {
  const tokens = read(TOKENS);
  for (const token of ['--cv-modal-veil', '--cv-modal-blur', '--cv-modal-radius',
    '--cv-modal-pad', '--cv-modal-shadow', '--cv-modal-ring', '--cv-modal-z']) {
    assert.match(tokens, new RegExp(`${token}:`), `${token} must be defined once, with the palette`);
  }

  const system = read(SYSTEM);
  assert.match(system, /\.cv-modal \{[\s\S]*?background: var\(--cv-modal-veil\);/);
  assert.match(system, /\.cv-modal \{[\s\S]*?backdrop-filter: var\(--cv-modal-blur\);/);
  assert.match(system, /\.cv-modal-panel \{[\s\S]*?border-radius: var\(--cv-modal-radius\);/);
  assert.match(system, /\.cv-modal-panel \{[\s\S]*?box-shadow: var\(--cv-modal-shadow\);/);
});

test('iOS without backdrop-filter still gets an opaque enough veil', () => {
  // Safari before 15.4 has no backdrop-filter at all, and a translucent veil
  // with nothing behind it leaves the page readable through the popup.
  const system = read(SYSTEM);
  assert.match(system, /@supports not \(\(-webkit-backdrop-filter: blur\(1px\)\) or \(backdrop-filter: blur\(1px\)\)\)/);
  assert.match(system, /@supports not[\s\S]{0,200}?\.cv-modal \{ background: rgba\(7, 28, 22, \.84\); \}/);
  // ...and the prefixed property is present for the iOS versions that do have it.
  assert.match(system, /-webkit-backdrop-filter: var\(--cv-modal-blur\);/);
});

test('the entrance is shared, and stops moving when asked', () => {
  const system = read(SYSTEM);
  assert.match(system, /@keyframes cv-modal-veil-in/);
  assert.match(system, /@keyframes cv-modal-panel-in/);
  assert.match(system, /animation: cv-modal-panel-in/);
  // A phone gets a sheet from the bottom rather than a card in the middle.
  assert.match(system, /@media \(max-width: 560px\)[\s\S]{0,700}?@keyframes cv-modal-sheet-in/);
  assert.match(system, /@media \(prefers-reduced-motion: reduce\) \{\s*\n\s*\.cv-modal,\s*\n\s*\.cv-modal-panel \{ animation: none; \}/);
});

test('no popup sets its own veil, radius or layer any more', () => {
  const tokens = read(TOKENS);
  // The blanket override that used to force every dialog onto one layer.
  assert.doesNotMatch(tokens, /z-index:12000!important/);
  // The four different veils that used to be hand-written.
  const allCss = [TOKENS, SYSTEM, 'src/styles/5f0a6dcee4e56afcb.css', 'src/styles/1f64ff1451024178.css'].map(read).join('\n');
  for (const veil of ['rgba(7, 31, 24, .7)', 'rgba(4, 20, 15, .58)', '#1d312966', 'rgba(11, 38, 30, .45)']) {
    assert.ok(!allCss.includes(veil), `${veil} is a hand-picked veil the system replaced`);
  }
});

test('every popup is built with the shared classes and keeps its own close', () => {
  const clients = CLIENTS.map(read).join('\n');
  // Each panel opts in...
  const panels = ['confirm-dialog', 'signin-prompt', 'pwa-ios-sheet', 'variant-picker-dialog',
    'quick-view-dialog', 'auth-flow-card', 'attachment-preview-modal', 'admin-popup',
    'order-detail-modal', 'broadcast-preview', 'database-wipe-dialog'];
  for (const panel of panels) {
    assert.match(clients, new RegExp(`cv-modal-panel[a-z -]*\\b${panel}\\b`),
      `${panel} must carry cv-modal-panel`);
  }
  // ...and every close control is the same control.
  assert.doesNotMatch(clients, /class="pretty-confirm-x"/);
  assert.doesNotMatch(clients, /class="variant-picker-close"/);
  assert.doesNotMatch(clients, /class="quick-view-close"/);
  // A panel with a header row keeps its close in the flow rather than over it.
  assert.match(read(SYSTEM), /\.cv-modal-close--inline \{\s*\n\s*position: static;/);
  for (const inline of ['variant-picker-close', 'quick-view-close', 'data-order-detail-close', 'data-attachment-preview-close']) {
    assert.match(clients, new RegExp(`cv-modal-close cv-modal-close--inline[^>]*${inline}`),
      `${inline} sits in a header row and should use the inline close`);
  }
});

test('the popup that had no Escape key now has one, and traps focus', () => {
  // authFlowModal is the base for the auth flows, the product finder and the
  // review sheet. It closed on the backdrop and on its ×, but not on Escape --
  // so three popups were missing the key every other popup answered to.
  const panel = read('src/client/680f87f2ec7473c2.js');
  const flow = panel.slice(panel.indexOf('function authFlowModal(content) {'), panel.indexOf('function openMobileVerification('));
  assert.match(flow, /if \(event\.key === 'Escape'\) \{ event\.preventDefault\(\); modal\.closeFlow\(\); return; \}/);
  assert.match(flow, /document\.addEventListener\('keydown', onKeydown\)/);
  assert.match(flow, /document\.removeEventListener\('keydown', onKeydown\)/);
  // Tab used to walk out of the dialog onto the page behind it.
  assert.match(flow, /if \(event\.key !== 'Tab'\) return;/);
  assert.match(flow, /event\.shiftKey && document\.activeElement === first/);
  // Backdrop and × still close it, and focus goes back where it came from.
  assert.match(flow, /if \(event\.target === modal\) modal\.closeFlow\(\)/);
  assert.match(flow, /\[data-auth-flow-close\]'\)\?\.addEventListener\('click', modal\.closeFlow\)/);
  assert.match(flow, /previousFocus\?\.focus\?\.\(\)/);
  // And the back-button guard is told, rather than left to notice.
  assert.match(flow, /window\.__chavillOverlaySync\?\.\(\)/);
});

/* ============ 5. the checkout address, kept ============================ */

/** Run the sync helper for real against a fake Address collection. */
function loadAddressSync(saved = []) {
  const api = read('src/routes/api.js');
  const start = api.indexOf('const ADDRESS_IDENTITY_FIELDS');
  const end = api.indexOf("router.get('/checkout/prefill'", start);
  assert.notEqual(start, -1, 'the helper should be defined before the checkout routes');
  const created = [];
  const touched = [];
  const context = {
    String,
    Date,
    Address: {
      find: () => ({ lean: async () => saved }),
      updateOne: async (filter) => { touched.push(String(filter._id)); },
      create: async (doc) => { created.push(doc); return { ...doc, _id: 'new-address' }; }
    }
  };
  vm.createContext(context);
  vm.runInContext(api.slice(start, end), context);
  return { ...context, created, touched };
}

const ADDRESS = {
  receiverName: 'سارا محمدی', mobile: '09121234567', province: 'تهران',
  city: 'تهران', postalCode: '1234567890', line: 'خیابان ولیعصر، پلاک ۱۰'
};

test('an address typed at checkout lands in the address book', async () => {
  const sync = loadAddressSync([]);
  const result = await sync.rememberCheckoutAddress('u1', ADDRESS);
  assert.deepEqual({ ...result }, { stored: true, addressId: 'new-address' });
  assert.equal(sync.created.length, 1);
  assert.equal(sync.created[0].line, ADDRESS.line);
  assert.equal(sync.created[0].user, 'u1');
  // The first one saved is the one to offer next time.
  assert.equal(sync.created[0].isDefault, true);
  // It gets a name rather than appearing as an untitled row.
  assert.equal(sync.created[0].title, 'تهران');
});

test('picking a saved address at checkout does not duplicate it', async () => {
  const sync = loadAddressSync([{ _id: 'a1', ...ADDRESS }]);
  const result = await sync.rememberCheckoutAddress('u1', ADDRESS);
  assert.equal(result.stored, false);
  assert.equal(result.reason, 'already-saved');
  assert.equal(sync.created.length, 0);
  // It is touched so the prefill offers the one most recently used.
  assert.deepEqual(sync.touched, ['a1']);
});

test('the same address typed with different spacing is still the same address', async () => {
  const sync = loadAddressSync([{ _id: 'a1', ...ADDRESS }]);
  const result = await sync.rememberCheckoutAddress('u1', {
    ...ADDRESS,
    line: '  خیابان   ولیعصر،  پلاک ۱۰ ',
    receiverName: 'سارا  محمدی'
  });
  assert.equal(result.stored, false, 'whitespace alone must not create a second row');
  assert.equal(sync.created.length, 0);
});

test('a genuinely different address is saved alongside the old one', async () => {
  const sync = loadAddressSync([{ _id: 'a1', ...ADDRESS }]);
  const result = await sync.rememberCheckoutAddress('u1', { ...ADDRESS, city: 'شیراز', line: 'بلوار زند، پلاک ۴' });
  assert.equal(result.stored, true);
  assert.equal(sync.created.length, 1);
  // ...without demoting the default the customer already has.
  assert.equal(sync.created[0].isDefault, false);
});

test('a full address book does not fail the checkout', async () => {
  const saved = Array.from({ length: 10 }, (unused, index) => ({ _id: `a${index}`, ...ADDRESS, line: `نشانی ${index}` }));
  const sync = loadAddressSync(saved);
  const result = await sync.rememberCheckoutAddress('u1', { ...ADDRESS, line: 'نشانی تازه' });
  assert.equal(result.stored, false);
  assert.equal(result.reason, 'book-full');
  assert.equal(sync.created.length, 0);
});

test('the sync runs after the order exists and never throws', () => {
  const api = read('src/routes/api.js');
  // Called once the order is created, not before -- an order must not be lost
  // to an address-book failure, and the helper swallows its own errors.
  assert.match(api, /await rememberCheckoutAddress\(req\.session\.user\.id, addressPayload\);/);
  const helper = api.slice(api.indexOf('async function rememberCheckoutAddress'), api.indexOf("router.get('/checkout/prefill'"));
  assert.match(helper, /\} catch \{\s*\n\s*return \{ stored: false, reason: 'failed' \};/);
  assert.equal((api.match(/rememberCheckoutAddress\(/g) || []).length, 2, 'defined once, called once');
});

/* ============ 6. the password rule ===================================== */

test('a password is eight characters, with nothing else demanded of it', () => {
  const { passwordPolicyError } = require('../src/security/policy');
  assert.equal(passwordPolicyError('kavir-8x', []), '');
  // No character-class requirement: all letters, all digits, and a passphrase
  // with spaces are each acceptable.
  assert.equal(passwordPolicyError('darvazeh', []), '');
  assert.equal(passwordPolicyError('گل سرخ باغ همسایه', []), '');
  assert.match(passwordPolicyError('1234567', []), /حداقل ۸ کاراکتر/);
  // Two messages: a 200-character passphrase is not "too short".
  assert.match(passwordPolicyError('x'.repeat(129), []), /بیشتر از ۱۲۸/);
});

test('the shorter minimum did not let the guessable ones back in', () => {
  const { passwordPolicyError } = require('../src/security/policy');
  // The blocklist held only entries of ten characters and up, because nothing
  // shorter could ever be submitted at a twelve-character minimum. Dropping to
  // eight put the whole classic top-of-the-list back in range.
  for (const guess of ['password', '12345678', 'qwerty123', 'iloveyou', 'admin123', '11111111']) {
    assert.match(passwordPolicyError(guess, []), /بسیار رایج/, `${guess} must still be refused`);
  }
  // And a password cannot be the customer's own username or mobile.
  assert.match(passwordPolicyError('sara1234', ['sara']), /نام کاربری/);
});

test('the acceptance rule changed; how passwords are stored did not', () => {
  const api = read('src/routes/api.js');
  // bcrypt at cost 12, everywhere it was before.
  assert.equal((api.match(/bcrypt\.hash\([^)]*, 12\)/g) || []).length, 3);
  assert.doesNotMatch(api, /bcrypt\.hash\([^)]*, (?:[1-9]|10|11)\)/);
  assert.match(read('src/services/adminBootstrap.js'), /bcrypt\.hash\(config\.password, 12\)/);

  // The client asks for the same thing the server does, and says so.
  assert.doesNotMatch(read('src/client/680f87f2ec7473c2.js'), /minlength="12"/);
  const shell = read('src/services/pageShell.js');
  assert.match(shell, /minlength="8" maxlength="128"/);
  assert.match(shell, /حداقل ۸ نویسه/);
  assert.match(read('src/content/fa/messages.js'), /رمز عبور باید حداقل ۸ نویسه باشد/);
});
