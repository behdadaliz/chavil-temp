const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { renderPageShell } = require('../src/services/pageShell');
const {
  ARCHIVE_AFTER_DAYS, ABANDONED_ARCHIVE_AFTER_HOURS, TERMINAL_STATUS, CANCELLED_STATUS,
  archiveCutoff, abandonedCutoff, archivableFilter
} = require('../src/services/orderArchive');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

/* ------------------------------------------------- 1. modals inside modals */

test('هر مودالی که از داخل مودال دیگر باز شود، روی آن می‌نشیند', () => {
  // One class decides the overlay layer, and every popup carries it. This used
  // to be a hand-maintained list of selectors carrying `z-index: 12000
  // !important`; a modal left off that list kept whatever its own block said
  // and vanished behind the others -- which is what happened to the sign-in
  // prompt when it opened from inside the volume picker.
  const layers = read('src/styles/c7f2a9e4b1d83650.css');
  const system = read('src/styles/d4f1c9a7e625308b.css');
  assert.match(layers, /--cv-modal-z: \d+;/);
  assert.match(system, /\.cv-modal \{[\s\S]*?z-index: var\(--cv-modal-z\);/);
  // No modal is left setting its own layer any more.
  assert.doesNotMatch(layers, /z-index:12000!important/);

  // Every backdrop the guard knows about is built with the shared class, so a
  // new popup cannot be added to one list and forgotten on the other.
  const shared = read('src/client/ad1368115c7c3ae4.js');
  const registry = shared.slice(shared.indexOf('const MODAL_NODE_SELECTOR = ['));
  const registered = registry
    .slice(0, registry.indexOf(']'))
    .match(/'\.([a-z-]+)'/g)
    .map((quoted) => quoted.slice(2, -1));
  assert.ok(registered.length >= 10, 'the registry should list every popup');
  const clients = ['src/client/ad1368115c7c3ae4.js', 'src/client/680f87f2ec7473c2.js',
    'src/client/93a41de00e82f453.js', 'src/client/262df0ac2310163c.js'].map(read).join('\n');
  // Every place a popup's whole className is assigned must include the shared
  // class. (`classList.add` is excluded on purpose: the product finder adds its
  // modifier onto an element authFlowModal already built, so it inherits it.)
  // The quoted class string itself, however the assignment continues -- one of
  // them is a template literal finished with `.trim()`.
  const assignments = clients.match(/className = [`'][^`'\n]*[`']/g) || [];
  const seen = new Set();
  for (const line of assignments) {
    // Every name in the line, not just the first: several popups carry two of
    // these at once (a confirm dialog is also a pretty-confirm backdrop).
    const names = registered.filter((name) => line.includes(name));
    if (!names.length) continue;
    names.forEach((name) => seen.add(name));
    assert.ok(line.includes('cv-modal'), `${names.join(', ')} must be built with the shared cv-modal class: ${line}`);
  }
  // ...and the ones that are composed rather than assigned are accounted for.
  for (const backdrop of registered.filter((name) => !seen.has(name))) {
    assert.match(clients, new RegExp(`classList\\.add\\('${backdrop}'\\)`),
      `${backdrop} is neither assigned nor composed -- is it still built anywhere?`);
  }

  // Better than layering: only one of them is ever on screen.
  assert.match(shared, /function dismissOpenModals\(\)/);
  assert.match(shared, /dismissOpenModals\(\);/);
  // Every modal is closed through its own control (so its listeners come off
  // too), or -- as a last resort -- Escape then teardown.
  assert.match(shared, /function closeModalNode\(node\)/);
  assert.match(shared, /for \(const control of MODAL_CLOSE_CONTROLS\)/);
  assert.match(shared, /'\.variant-picker-close'/);
  assert.match(shared, /dismissOpenModals\(\) \{\s*\n\s*for \(const node of document\.querySelectorAll\(MODAL_NODE_SELECTOR\)\) closeModalNode\(node\);/);
  // The chosen volume is remembered before the picker is closed.
  const prompt = shared.slice(shared.indexOf('function promptSignIn('), shared.indexOf('function isSignInRequired('));
  assert.ok(prompt.indexOf('rememberIntent(intent)') < prompt.indexOf('dismissOpenModals()'));
});

/* ------------------------------------------------------ 2. price slider */

test('دسته‌های بازه قیمت از هم رد نمی‌شوند و جای هم را نمی‌گیرند', () => {
  const client = read('src/client/680f87f2ec7473c2.js');
  const slider = client.slice(client.indexOf('const minRange = $('), client.indexOf('function productFilterSearch('));

  // The old line swapped the two values when they crossed, which handed the
  // dragged handle's value to the other input. Checked against the code with
  // its comments stripped, since one of those comments quotes the old line to
  // explain what went.
  const code = slider.split(/\r?\n/).filter((line) => !/^\s*(\*|\/\/|\/\*)/.test(line)).join(' ');
  assert.doesNotMatch(code, /\[min, selectedMax\] = \[selectedMax, min\]/);
  // The handle being dragged is clamped; the other one is not moved.
  assert.match(slider, /const sync = \(dragged\) =>/);
  assert.match(slider, /if \(dragged === 'max'\) selectedMax = min;/);
  assert.match(slider, /minRange\.oninput = \(\) => sync\('min'\);/);
  assert.match(slider, /maxRange\.oninput = \(\) => sync\('max'\);/);

  // The painted band has to run the same way the handles do. The inputs are
  // direction: rtl, so value 0 is the right edge and the fill goes `to left`.
  const css = read('src/styles/1f64ff1451024178.css');
  const fill = css.slice(css.indexOf('/* Correct RTL range direction'), css.indexOf('.range-slider input[type="range"] {\n  direction: rtl;'));
  assert.match(fill, /linear-gradient\(to left, transparent 0 var\(--range-min\)/);
  assert.doesNotMatch(fill, /linear-gradient\(to right, transparent 0 var\(--range-min\)/);
});

/* ------------------------------------------------------- 3. gift checkbox */

test('چک‌باکس پک هدیه گرد است، نه لوزی', () => {
  const css = read('src/styles/c7f2a9e4b1d83650.css');
  // A checkbox was matching the text-field sizing, which stretched it to full
  // width and 46px tall; a non-square box with border-radius 50% draws as a
  // pointed ellipse. Checkboxes and radios keep their own size.
  assert.match(css, /\.finder-field select,\.finder-field input:not\(\[type=checkbox\]\):not\(\[type=radio\]\)\{width:100%;min-height:46px;/);
});

/* ---------------------------------------------------------- 4. money type */

test('عددهای بزرگ پول با همان فاصله‌گذاری قیمت‌ها نوشته می‌شوند', () => {
  const css = read('src/styles/d4f1c9a7e625308b.css');
  const block = css.slice(css.indexOf('Money, spaced like money'));
  for (const selector of ['.wallet-balance-card strong', '.checkout-summary-total b', '.panel-summary-card b']) {
    assert.ok(block.includes(selector), `${selector} should follow the price tracking`);
  }
  assert.match(block, /letter-spacing: -\.015em;/);
  assert.match(block, /font-variant-numeric: tabular-nums;/);
});

/* ------------------------------------------------ 5. required delivery info */

test('اطلاعات گیرنده هم روی سرور و هم روی فرم اجباری است', () => {
  const api = read('src/routes/api.js');
  const client = read('src/client/680f87f2ec7473c2.js');

  // The server is the one that decides, and it names the field that is wrong.
  assert.match(api, /const requiredAddressFields = \[/);
  for (const [field, message] of [
    ['receiverName', 'نام و نام خانوادگی گیرنده را وارد کنید'],
    ['mobile', 'شماره موبایل گیرنده را وارد کنید'],
    ['city', 'شهر مقصد را وارد کنید'],
    ['line', 'نشانی کامل را وارد کنید']
  ]) {
    assert.ok(api.includes(`['${field}', '${message}']`), `${field} needs its own message`);
  }
  // Whitespace is not a value.
  assert.match(api, /if \(!String\(addressPayload\[field\] \|\| ''\)\.trim\(\)\) throw new AppError\(message, 422, \{ field \}\)/);
  assert.match(api, /throw new AppError\('شماره موبایل گیرنده باید ۱۱ رقم/);

  // The field name travels to the client so the message can sit by the input.
  assert.match(read('src/utils/AppError.js'), /if \(details && details\.field\) this\.field = String\(details\.field\)/);
  assert.match(read('src/middlewares/errorHandler.js'), /err\.isOperational && err\.field \? \{ field: err\.field \} : \{\}/);

  // The client checks the same four before opening the confirmation.
  assert.match(client, /const REQUIRED_SHIPPING_FIELDS = \[/);
  assert.match(client, /if \(!validateCheckoutShipping\(event\.target\)\) return;/);
  assert.match(client, /function setFieldError\(input, message\)/);
  assert.match(client, /latinDigits\(value\)/);
});

/* ------------------------------------------------- 6. the confirmation step */

test('تأیید نهایی سفارش بخش‌بندی شده و مبلغ نهایی برجسته است', () => {
  const client = read('src/client/680f87f2ec7473c2.js');
  for (const heading of ['کالاهای سفارش', 'گیرنده و نشانی', 'پرداخت و تخفیف', 'صورتحساب']) {
    assert.ok(client.includes(`<h3>${heading}</h3>`), `the confirmation should have a ${heading} block`);
  }
  assert.match(client, /checkout-confirm-payable/);
  const css = read('src/styles/d4f1c9a7e625308b.css');
  assert.match(css, /\.checkout-confirm-payable b \{[\s\S]*?font-size: clamp\(1\.25rem/);
});

test('جمله نگه‌داشتن ۱۵ دقیقه‌ای دیگر به کاربر گفته نمی‌شود', () => {
  const client = read('src/client/680f87f2ec7473c2.js');
  // Internal mechanics, not something a customer is shown. The reservation
  // itself is unchanged -- only the sentence about it is gone.
  assert.doesNotMatch(client, /نگه داشته می‌شود/);
  assert.doesNotMatch(client, /reservationNotice/);
  assert.doesNotMatch(client, /دوباره برای بقیه آزاد/);
  // The behaviour it described still exists on the server.
  assert.match(read('src/routes/api.js'), /runPaymentReservationSweep/);
});

/* ------------------------------------------- 7. the failed-payment actions */

test('دکمه «بررسی دوباره پرداخت» از صفحه نتیجه پرداخت برداشته شده است', () => {
  const client = read('src/client/aefbe585773be8e3.js');
  assert.doesNotMatch(client, /<button[^>]*data-payment-reconcile/);
  assert.doesNotMatch(client, />بررسی دوباره پرداخت</);
  // The page still reconciles by itself, which is what actually resolves a
  // hung payment; only the button the customer had to press is gone.
  assert.match(client, /setTimeout\(reconcile, 900\);/);
  assert.match(client, /if \(tone !== 'pending' \|\| !\/\^\[a-f\\d\]\{24\}\$\/i\.test\(paymentId\)\) return;/);
});

/* ------------------------------------------------------ 8. the admin label */

test('دکمه ریسک سفارش «توقف پرداخت» نام دارد', () => {
  const admin = read('src/client/93a41de00e82f453.js');
  assert.match(admin, /value="rejected">توقف پرداخت<\/button>/);
  assert.doesNotMatch(admin, /ادامه توقف ارسال/);
  // Only the wording changed; the decision it submits is the same.
  assert.match(admin, /name="decision" value="rejected"/);
});

/* --------------------------------------------- 9. retiring finished orders */

test('سفارش‌های قدیمی بایگانی می‌شوند، نه حذف', () => {
  const service = read('src/services/orderArchive.js');
  // Nothing anywhere in this service removes a document.
  assert.doesNotMatch(service, /deleteOne|deleteMany|findOneAndDelete|remove\(/);
  assert.match(service, /\$currentDate: \{ archivedAt: true \}/);

  assert.equal(ARCHIVE_AFTER_DAYS, 30);
  assert.equal(TERMINAL_STATUS, 'delivered');
  assert.equal(CANCELLED_STATUS, 'canceled');
  assert.equal(ABANDONED_ARCHIVE_AFTER_HOURS, 24);

  // Finished orders only, each measured from its own completion date, none of
  // them already archived. The sweep now covers both terminal states through
  // the one filter rather than through a second parallel mechanism.
  const now = Date.parse('2026-09-07T12:00:00.000Z');
  const filter = archivableFilter(now);
  assert.equal(filter.archivedAt.$exists, false);
  const [delivered, canceled, abandoned] = filter.$or;

  assert.equal(delivered.status, 'delivered');
  assert.equal(delivered.deliveredAt.$exists, true);
  assert.deepEqual(delivered.deliveredAt.$lt, archiveCutoff(now));

  assert.equal(canceled.status, 'canceled');
  assert.equal(canceled.canceledAt.$exists, true);
  assert.deepEqual(canceled.canceledAt.$lt, archiveCutoff(now), 'a cancelled order waits the same thirty days');

  assert.equal(archiveCutoff(now).toISOString(), '2026-08-08T12:00:00.000Z');

  // A checkout that expired unpaid was never a real order, so it goes sooner.
  assert.equal(abandoned.status, 'canceled');
  assert.equal(abandoned.abandonedAt.$exists, true);
  assert.deepEqual(abandoned.abandonedAt.$lt, abandonedCutoff(now));
  assert.equal(abandonedCutoff(now).toISOString(), '2026-09-06T12:00:00.000Z');

  // The customer's own list leaves them out; nothing else does.
  assert.match(read('src/routes/api.js'), /Order\.find\(\{ user: req\.session\.user\.id, archivedAt: \{ \$exists: false \} \}\)/);
  // Started from the same place the other sweeps are.
  assert.match(read('server.js'), /startOrderArchiveSweep\(\)/);
  // And a dry run exists, so the first pass over live data can be read first.
  assert.match(service, /async function previewOrderArchive\(/);
});

/* ------------------------------------------------ 10. confirming delivery */

test('مشتری فقط سفارش خودش را و فقط از «تحویل به پست» تحویل‌شده می‌کند', () => {
  const api = read('src/routes/api.js');
  const route = api.slice(api.indexOf("router.post('/orders/:id/confirm-delivery'"), api.indexOf("router.post('/returns'"));

  // Ownership comes from the session, never the request body.
  assert.match(route, /user: req\.session\.user\.id/);
  // Only from the handed-to-post stage, and the condition is part of the update
  // itself, so two taps cannot both succeed.
  assert.match(route, /status: QR_TERMINAL_STAGE/);
  assert.match(route, /\$set: \{ status: 'delivered' \}/);
  assert.match(route, /\$currentDate: \{ deliveredAt: true \}/);
  // The one field item 9 measures its window from.
  assert.match(read('src/models/index.js'), /deliveredAt: Date,/);
  // An admin marking an order delivered stamps it too, and only the first time.
  assert.match(api, /const marksDelivered = req\.body\.status === 'delivered' && !currentOrder\.deliveredAt;/);

  // The button appears only at that stage, and asks before committing.
  const client = read('src/client/680f87f2ec7473c2.js');
  assert.match(client, /order\.status === 'shipped' \? `<button class="btn secondary" type="button" data-confirm-delivery=/);
  assert.match(client, /مطمئن هستید مرسوله را دریافت کرده‌اید؟/);
  // Once confirmed, the card is rebuilt from the server rather than patched in
  // place. The button used to be removed by hand, which left the rest of the
  // card describing an order that was still «تحویل به پست» -- including
  // withholding the actions a delivered order has. Redrawing retires the button
  // by the only durable means: the order is no longer at that stage.
  const confirm = client.slice(client.indexOf("$$('[data-confirm-delivery]')"), client.indexOf("$$('[data-reorder]')"));
  assert.match(confirm, /await api\('\/panel', \{ forceRefresh: true \}\)/);
  assert.match(confirm, /renderUserPanel\(panelData\)/);
  assert.match(confirm, /activatePanelSection\('#orders'\)/);
  assert.doesNotMatch(confirm, /button\.remove\(\)/);
});

/* -------------------------------------------- 11. the phone/tablet drawer */

test('هدر موبایل نشان چویل را ندارد و منو آن را در بالای خود دارد', () => {
  const shell = renderPageShell('/', 'test');
  const css = read('src/styles/d4f1c9a7e625308b.css');
  const shared = read('src/client/ad1368115c7c3ae4.js');

  // Hidden by CSS at touch widths only, so the desktop header is untouched.
  assert.match(css, /\.nav-inner > \.brand \{ display: none; \}/);
  assert.match(shell, /<a class="brand" href="\/" aria-label="چویل، صفحه اصلی">چویل<\/a>/);

  // The drawer heads itself with the wordmark, and the close sits opposite it.
  // The wordmark carries only its own class -- not the header logo's shared
  // `.brand` -- so it never again inherits whatever `.brand` picks up
  // elsewhere (see the underline test below for exactly what that cost once).
  assert.match(shared, /class="mobile-menu-brand"/);
  assert.doesNotMatch(shared, /class="brand mobile-menu-brand"/);
  assert.match(shared, /class="mobile-menu-close" type="button" data-menu-close/);
  assert.match(css, /\.mobile-menu-head \{[\s\S]*?justify-content: space-between;/);

  // The drawer must not live inside the nav: that bar carries backdrop-filter,
  // which would make it the containing block for a fixed-position child.
  const navMarkup = shell.slice(shell.indexOf('<nav class="nav"'), shell.indexOf('</nav>'));
  assert.ok(!navMarkup.includes('id="mobileMenu"'), 'the drawer belongs outside the nav');
  assert.match(shell, /<\/nav>[\s\S]*id="mobileMenu"/);
});

test('نشان چویل داخل کشو نه از پنل بیرون می‌زند و نه زیرخط سبز رنگ سربار را دارد', () => {
  const css = read('src/styles/d4f1c9a7e625308b.css');
  const block = css.slice(css.indexOf('.mobile-menu .mobile-menu-head .mobile-menu-brand {'), css.indexOf('.mobile-menu .mobile-menu-close {'));

  // A much older, pre-drawer menu left `.mobile-menu a, .mobile-menu button {
  // display: block; width: 100%; padding: 12px; ... }` active in
  // 0cfadccd963c6d0ad.css. Its extra type selector out-specifies a lone class,
  // so it was this rule -- not any position:absolute -- that stretched the
  // wordmark across the whole row and shoved the close button out past the
  // panel's own edge. Three classes here is what it takes to unambiguously
  // beat it, on every property the legacy rule sets, including the ones this
  // block previously left for the cascade to fill in by default.
  assert.match(block, /display: inline-flex;/);
  assert.match(block, /width: auto;/);
  assert.match(block, /padding: 0;/);

  // The underline is `.brand::after`, in a different stylesheet entirely,
  // meant for the real header logo (`29e0d55049cdd7d4.css`). Nothing in this
  // block re-adds the `.brand` class the underline hangs off of; the previous
  // test already confirms the markup no longer carries it.
  assert.doesNotMatch(block, /\.brand::after|content: '';[\s\S]*background: linear-gradient\(90deg/);

  // The same legacy selector also has a :hover variant, which the wordmark
  // sits under: real for a mouse or trackpad left at the same screen spot
  // the hamburger icon was pressed. List items were already safe from this
  // (they have their own scoped hover rule); the wordmark needed its own too.
  assert.match(css, /\.mobile-menu \.mobile-menu-head \.mobile-menu-brand:hover,\s*\n\s*\.mobile-menu \.mobile-menu-head \.mobile-menu-brand:focus-visible \{/);
});

test('هر گزینه منو آیکن مخصوص خودش را دارد و همه گزینه‌ها سر جای‌شان هستند', () => {
  const shared = read('src/client/ad1368115c7c3ae4.js');
  // Inline SVG drawn with currentColor, like the other icons on this site.
  assert.match(shared, /const MENU_ICONS = \{/);
  assert.match(shared, /function menuIcon\(name\)/);
  assert.match(shared, /class="mobile-menu-icon" viewBox="0 0 24 24" aria-hidden="true"/);
  const css = read('src/styles/d4f1c9a7e625308b.css');
  assert.match(css, /\.mobile-menu-icon \{[\s\S]*?stroke: currentColor;/);

  // Every destination the old menu had, in both account states, still named.
  const menu = shared.slice(shared.indexOf('function renderMobileMenu('), shared.indexOf('function setMobileMenuOpen('));
  for (const label of ['خانه', 'محصولات', 'دسته‌بندی‌ها', 'سبد خرید', 'مقایسه', 'پشتیبانی',
    'ورود', 'ثبت‌نام', 'داشبورد', 'کیف پول', 'علاقه‌مندی‌ها', 'خروج']) {
    assert.ok(menu.includes(label), `the drawer still offers ${label}`);
  }
  // The admin's entry is still offered, but its destination and its wording now
  // come from the one helper every account control reads, rather than being
  // spelled out here a second time.
  assert.match(menu, /const account = accountEntryDestination\(user\);/);
  assert.match(menu, /account\.isAdmin\s*\n?\s*\? item\(escapeHtml\(account\.href\), escapeHtml\(account\.label\), 'admin'\)/);
  assert.match(shared, /return \{ href: ADMIN_PANEL_PATH, label: 'پنل مدیریت'/);
  // Icons are matched to meaning rather than reused at random.
  for (const key of ['home', 'products', 'cart', 'compare', 'support', 'wallet', 'wishlist', 'logout']) {
    assert.ok(new RegExp(`${key}:`).test(shared), `${key} needs its own icon`);
  }
});

test('کشوی منو از هر سه راه بسته می‌شود و صفحه پشتش قفل می‌ماند', () => {
  const shared = read('src/client/ad1368115c7c3ae4.js');
  assert.match(shared, /\[data-menu-close\]'\)\?\.addEventListener\('click', \(\) => setMobileMenuOpen\(false\)\)/);
  assert.match(shared, /if \(event\.target === menu\) setMobileMenuOpen\(false\)/);
  assert.match(shared, /function closeMenuOnEscape\(event\) \{/);
  assert.match(shared, /document\.removeEventListener\('keydown', closeMenuOnEscape\)/);
  assert.match(shared, /document\.body\.classList\.toggle\('has-open-menu', open\)/);
  // Above the bottom bar, so the drawer is never punched through by it.
  const css = read('src/styles/d4f1c9a7e625308b.css');
  assert.match(css, /\.mobile-menu \{[\s\S]*?z-index: 11000;/);
  assert.match(css, /\.bottom-nav \{[\s\S]*?z-index: 60;/);
});

/* --------------------------------------------- 12. the account icon's role */

test('آیکن حساب در هدر و نوار پایین برای مدیر به پنل مدیریت می‌رود، نه پنل کاربری', () => {
  const shared = read('src/client/ad1368115c7c3ae4.js');
  const fn = shared.slice(shared.indexOf('function renderAccountEntries('), shared.indexOf('function renderNavShell('));

  // Three account links ship in the server-rendered shell -- the header icon,
  // the phone's bottom-nav item and the footer's "حساب کاربری" -- and every one
  // of them carries data-account-entry. The footer one did not, so an admin
  // clicking it landed in the customer panel; the count is pinned here so a
  // fourth cannot be added without being wired up too.
  const shell = read('src/services/pageShell.js');
  assert.equal((shell.match(/data-account-entry/g) || []).length, 3);
  assert.match(shell, /<a href="\/user-panel" data-account-entry aria-label="حساب کاربری"><span>حساب کاربری<\/span><\/a>/);

  // Every account control reads one helper, so a new entry point cannot invent
  // its own rule. This is exactly how the installed app's bottom bar came to
  // keep sending admins to the customer panel after the others were fixed.
  const destination = shared.slice(
    shared.indexOf('function accountEntryDestination('),
    shared.indexOf('function renderAccountEntries(')
  );
  assert.match(destination, /if \(!user\) return \{ href: '\/login', label: 'ورود'/);
  assert.match(destination, /if \(user\.role === 'admin'\) return \{ href: ADMIN_PANEL_PATH, label: 'پنل مدیریت'/);
  assert.match(destination, /return \{ href: '\/user-panel', label: 'حساب کاربری'/);

  // renderAccountEntries applies that decision rather than repeating it...
  assert.match(fn, /const \{ href, label, ariaLabel \} = accountEntryDestination\(user\);/);
  // ...and the label actually gets written into the visible span.
  assert.match(fn, /labelSpan\.textContent =/);

  // ...as does every other entry point on the site.
  const actions = shared.slice(shared.indexOf('function renderAccountActions('), shared.indexOf('function cartIcon('));
  assert.match(actions, /const account = accountEntryDestination\(user\);/);
  assert.match(actions, /account\.isAdmin/);
  assert.match(shared, /function renderMobileMenu[\s\S]{0,400}?accountEntryDestination\(user\)/);

  // The installed app's own bottom bar is driven by the same helper: its
  // account tab is marked data-account-entry and takes its href from there,
  // instead of the hard-coded /user-panel it used to carry.
  const standalone = shared.slice(shared.indexOf('const STANDALONE_NAV = ['), shared.indexOf('function setupStandaloneShell('));
  assert.match(standalone, /account: true/);
  assert.match(standalone, /data-account-entry="compact"/);
  assert.match(standalone, /const href = item\.account \? accountEntryDestination\(\)\.href : item\.href;/);
  assert.doesNotMatch(standalone, /href="\$\{item\.href\}"/, 'the account tab must not be hard-coded any more');
  // ...and it re-marks which tab is current once the session is known.
  assert.match(fn, /markStandaloneNavCurrent\(\);/);

  // The bottom bar decides "current page" by comparing each link's href to
  // location.pathname, computed once early in boot -- before an admin's
  // destination could be known. Recomputed here, in the same function that
  // just changed the href, or an admin on their own panel would never see
  // the entry marked current.
  assert.match(fn, /markCurrentNavigation\(\$\('\.bottom-nav'\)\);/);
});

test('تغییر آیکن حساب بلافاصله بعد از ورود و خروج اثر می‌کند، نه فقط بعد از رفرش کامل', () => {
  const shared = read('src/client/ad1368115c7c3ae4.js');
  const panel = read('src/client/680f87f2ec7473c2.js');

  // logout() redirects after a 500ms delay -- without calling this here, the
  // header icon and bottom-nav item would keep pointing at wherever the
  // account used to live (the admin panel, for an admin) for that whole
  // window, on a page whose session has already been destroyed.
  const logoutFn = shared.slice(shared.indexOf('async function logout()'), shared.indexOf('function queueSearchSuggestions('));
  assert.match(logoutFn, /renderAccountEntries\(null\);/);
  assert.ok(logoutFn.indexOf('renderAccountEntries(null);') < logoutFn.indexOf('setTimeout('),
    'the entries must be corrected before the delayed redirect, not after');

  // The login form's success handler updates the desktop header's own admin
  // button and the mobile menu immediately, before it navigates away; the
  // account entries must be kept in that same list; missing it here is the
  // exact bug this whole fix is about.
  const loginSuccess = panel.slice(panel.indexOf("currentAuth = { user: result.user, loaded: true };\n      renderAccountActions"), panel.indexOf('if (result.mfaSetupRequired)'));
  assert.match(loginSuccess, /renderAccountEntries\(result\.user\);/);
});
