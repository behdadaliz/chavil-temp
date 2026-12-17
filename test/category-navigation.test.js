const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const {
  enrichCategories, visibleCategoryTree, descendantIds
} = require('../src/services/categoryTree');

const root = path.join(__dirname, '..');
const source = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const clientSource = source('src/client/ad1368115c7c3ae4.js');
const shellSource = source('src/services/pageShell.js');

/**
 * Run the menu's own functions, not a copy of them.
 *
 * The client ships as a classic script rather than a module, so the functions
 * are lifted out of the shipped file by name and evaluated together. What these
 * tests exercise is therefore the code the browser runs, which is the only
 * version worth making assertions about.
 */
function extractFunctions(names) {
  const context = { escapeHtml: (v = '') => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])) };
  vm.createContext(context);
  for (const name of names) {
    const start = clientSource.indexOf(`function ${name}(`);
    assert.notEqual(start, -1, `${name} must exist in the client chunk`);
    // Walk the braces so the whole body comes across, nested blocks included.
    let depth = 0;
    let end = -1;
    for (let i = clientSource.indexOf('{', start); i < clientSource.length; i++) {
      const ch = clientSource[i];
      if (ch === '{') depth++;
      else if (ch === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
    }
    assert.notEqual(end, -1, `${name} must be a complete function`);
    vm.runInContext(clientSource.slice(start, end), context);
  }
  return context;
}

const menu = extractFunctions(['navCategoryTree', 'navCategoryChildren', 'navToggleOpenPath', 'categoryFilterHref', 'navCategoryAllLabel', 'navCategoryListHtml']);

const oid = (n) => String(n).padStart(24, '0');
const cat = (n, title, parent, order = 0, visible = true) => ({
  _id: oid(n), title, slug: `c${n}`, parent: parent ? oid(parent) : null, order, visible
});

/** The same pipeline /api/categories serves the browser. */
const liveRows = (rows) => enrichCategories(visibleCategoryTree(rows));

const THREE_LEVEL = [
  cat(1, 'عطر مردانه', null, 1),
  cat(11, 'شرقی', 1, 1), cat(111, 'شرقی چوبی', 11, 1), cat(112, 'شرقی ادویه‌ای', 11, 2),
  cat(12, 'تازه', 1, 2), cat(121, 'مرکباتی', 12, 1),
  cat(13, 'چرمی', 1, 3),
  cat(2, 'عطر زنانه', null, 2), cat(21, 'گلی', 2, 1), cat(211, 'رز', 21, 1),
  cat(3, 'ست هدیه', null, 3)
];

const titlesOf = (html) => [...html.matchAll(/<span class="cat-row-title">([^<]*)<\/span>/g)].map((m) => m[1]);

test('the menu lists exactly the root categories, in the admin s order', () => {
  const tree = menu.navCategoryTree(liveRows(THREE_LEVEL));
  assert.deepEqual(tree.roots.map((row) => row.title), ['عطر مردانه', 'عطر زنانه', 'ست هدیه']);
  // Nothing is hardcoded: reordering in the data reorders the menu.
  const reordered = liveRows(THREE_LEVEL.map((row) => (row._id === oid(3) ? { ...row, order: 0 } : row)));
  assert.deepEqual(menu.navCategoryTree(reordered).roots.map((r) => r.title), ['ست هدیه', 'عطر مردانه', 'عطر زنانه']);
  // And a renamed category comes through renamed.
  const renamed = liveRows(THREE_LEVEL.map((row) => (row._id === oid(1) ? { ...row, title: 'عطر آقایان' } : row)));
  assert.ok(menu.navCategoryTree(renamed).roots.some((r) => r.title === 'عطر آقایان'));
});

test('a collapsed tree shows roots only; expanding one reveals its direct children', () => {
  const tree = menu.navCategoryTree(liveRows(THREE_LEVEL));
  const collapsed = menu.navCategoryListHtml(tree, '', []);
  assert.deepEqual(titlesOf(collapsed), ['عطر مردانه', 'عطر زنانه', 'ست هدیه']);
  assert.doesNotMatch(collapsed, /شرقی/, 'nothing below the roots is rendered while closed');

  const opened = menu.navCategoryListHtml(tree, '', [oid(1)]);
  const shown = titlesOf(opened);
  assert.deepEqual(shown, ['عطر مردانه', 'شرقی', 'تازه', 'چرمی', 'عطر زنانه', 'ست هدیه']);
  // Only the *direct* children appear -- grandchildren wait for their own expand.
  assert.doesNotMatch(opened, /شرقی چوبی/);
  // And the branch itself can be selected as a whole.
  assert.match(opened, new RegExp(`data-cat-select="${oid(1)}"`));
});

test('only one branch is open at a time, at every depth', () => {
  const rows = liveRows(THREE_LEVEL);
  const tree = menu.navCategoryTree(rows);
  const byId = (id) => tree.byId.get(oid(id));

  // Depth 0: opening a second root replaces the first.
  let open = menu.navToggleOpenPath(byId(1), []);
  assert.deepEqual(open, [oid(1)]);
  open = menu.navToggleOpenPath(byId(2), open);
  assert.deepEqual(open, [oid(2)], 'the first root collapsed');

  // Depth 1: two siblings under the same root cannot both be open.
  open = menu.navToggleOpenPath(byId(1), []);
  open = menu.navToggleOpenPath(byId(11), open);
  assert.deepEqual(open, [oid(1), oid(11)]);
  open = menu.navToggleOpenPath(byId(12), open);
  assert.deepEqual(open, [oid(1), oid(12)], 'the sibling branch collapsed, the root stayed open');

  // Rendering agrees with the state: exactly one open node per level.
  const html = menu.navCategoryListHtml(tree, '', open);
  assert.equal((html.match(/class="cat-node is-open"/g) || []).length, 2, 'one open node per depth, not two');
  assert.match(html, /مرکباتی/, 'the open branch shows its children');
  assert.doesNotMatch(html, /شرقی چوبی/, 'the collapsed sibling hides its children');

  // Opening a deep node from scratch pulls its whole ancestry open and nothing else.
  const deep = menu.navToggleOpenPath(byId(21), [oid(1), oid(12)]);
  assert.deepEqual(deep, [oid(2), oid(21)]);

  // Tapping an open node closes just that node.
  assert.deepEqual(menu.navToggleOpenPath(byId(21), deep), [oid(2)]);
});

test('a genuine leaf is selectable straight away and never offers an expander', () => {
  const tree = menu.navCategoryTree(liveRows(THREE_LEVEL));
  const html = menu.navCategoryListHtml(tree, oid(1), [oid(1)]);
  // چرمی has no children: it selects instead of expanding.
  assert.match(html, new RegExp(`<button class="cat-row cat-row--select" type="button" data-cat-select="${oid(13)}"`));
  const leafBlock = html.slice(html.indexOf(oid(13)) - 200, html.indexOf(oid(13)) + 200);
  assert.doesNotMatch(leafBlock, new RegExp(`data-cat-toggle="${oid(13)}"`), 'a leaf has no expander');
  // شرقی does have children, so it expands.
  assert.match(html, new RegExp(`data-cat-toggle="${oid(11)}"`));
});

test('a selection navigates to the products page with that category filter', () => {
  assert.equal(menu.categoryFilterHref(oid(111)), `/products?category=${oid(111)}`);
  // The id is encoded, so nothing in a category id can break the query string.
  assert.equal(menu.categoryFilterHref('a b&c=1'), '/products?category=a%20b%26c%3D1');
  assert.equal(menu.categoryFilterHref(''), '/products?category=');
});

test('the filter it produces is the one the products page already applies', () => {
  // The server expands `?category=` over the visible tree before filtering, so
  // a branch selection covers its whole subtree and a leaf covers only itself.
  // These are the exact utilities /api/products uses.
  const visible = visibleCategoryTree(THREE_LEVEL);

  const branch = descendantIds(visible, [oid(1)]);
  assert.deepEqual(branch.sort(), [oid(1), oid(11), oid(111), oid(112), oid(12), oid(121), oid(13)].sort());

  const leaf = descendantIds(visible, [oid(13)]);
  assert.deepEqual(leaf, [oid(13)], 'a leaf filters to itself alone');

  const middle = descendantIds(visible, [oid(11)]);
  assert.deepEqual(middle.sort(), [oid(11), oid(111), oid(112)].sort());

  // What the menu links to is what gets expanded -- one id, no second rule.
  const href = menu.categoryFilterHref(oid(1));
  const requested = new URLSearchParams(href.split('?')[1]).get('category');
  assert.deepEqual(descendantIds(visible, [requested]).sort(), branch.sort());
});

test('the products sidebar can represent every category this menu links to', () => {
  // The menu links straight to a root, and the server expands it to the whole
  // subtree. The sidebar rebuilds the query from its own checkboxes on every
  // filter change, so a root with children needed a box of its own -- without
  // one, changing any other filter dropped the category the visitor arrived on.
  const panel = source('src/client/680f87f2ec7473c2.js');
  const block = panel.slice(panel.indexOf('categoryWrap.innerHTML = roots.map('));
  const body = block.slice(0, block.indexOf('.join(\'\')'));
  assert.match(body, /const selfBox = `<label class="check-row"><input type="checkbox" name="category" value="\$\{escapeHtml\(id\)\}"/);
  // The self box is rendered unconditionally, alongside any children.
  assert.match(body, /\$\{selfBox\}\$\{renderChildren\(id\)\}/);
  assert.doesNotMatch(body, /nested\.length \?/, 'the box must not depend on the root being childless');
});

test('a single-level tree is a flat selectable list with no expanders', () => {
  const flat = [cat(1, 'عطر مردانه', null, 1), cat(2, 'عطر زنانه', null, 2), cat(3, 'ست هدیه', null, 3)];
  const tree = menu.navCategoryTree(liveRows(flat));
  const html = menu.navCategoryListHtml(tree, '', []);
  assert.deepEqual(titlesOf(html), ['عطر مردانه', 'عطر زنانه', 'ست هدیه']);
  assert.doesNotMatch(html, /data-cat-toggle/, 'nothing to expand, so no expand affordance');
  assert.equal((html.match(/data-cat-select/g) || []).length, 3, 'every row selects');
});

test('an empty tree produces no rows rather than broken markup', () => {
  const tree = menu.navCategoryTree(liveRows([]));
  assert.deepEqual(tree.roots, []);
  assert.equal(menu.navCategoryListHtml(tree, '', []), '');
  // ...and both menus fall back to a plain sentence.
  assert.match(clientSource, /function navCategoryEmptyHtml\(\)/);
  assert.match(clientSource, /هنوز دسته‌بندی‌ای ثبت نشده است/);
});

test('a hidden category takes its children out of the menu with it', () => {
  const rows = liveRows([
    cat(1, 'قابل نمایش', null, 1), cat(11, 'فرزند', 1, 1),
    cat(2, 'مخفی', null, 2, false), cat(21, 'فرزند مخفی', 2, 1)
  ]);
  const tree = menu.navCategoryTree(rows);
  assert.deepEqual(tree.roots.map((r) => r.title), ['قابل نمایش']);
  const html = menu.navCategoryListHtml(tree, '', [oid(1)]);
  assert.doesNotMatch(html, /مخفی/);
});

test('the "all of this branch" row quotes the category name with Persian guillemets', () => {
  const tree = menu.navCategoryTree(liveRows(THREE_LEVEL));
  const html = menu.navCategoryListHtml(tree, '', [oid(1)]);
  // The expanded branch offers "همه محصولات «عطر مردانه»", name in « » not " ".
  assert.match(html, /همه محصولات «عطر مردانه»/);
  assert.doesNotMatch(html, /همه محصولات عطر مردانه</, 'the name must be quoted, not bare');

  // One shared source for the label, used by the drawer list and the desktop panel.
  assert.equal((clientSource.match(/function navCategoryAllLabel\(/g) || []).length, 1);
  assert.doesNotMatch(clientSource, /همه محصولات \$\{/, 'no call site builds the label inline');
  assert.match(clientSource, /navCategoryAllLabel\(row\.title\)/);
  assert.match(clientSource, /navCategoryAllLabel\(active\.title\)/);
  assert.equal(menu.navCategoryAllLabel('نت بویایی'), 'همه محصولات «نت بویایی»');
  // A missing title still reads naturally rather than showing «».
  assert.equal(menu.navCategoryAllLabel(''), 'همه محصولات «دسته‌بندی»');
  // The name is escaped inside the quotes.
  assert.match(menu.navCategoryAllLabel('<b>x'), /«&lt;b&gt;x»/);
});

test('category titles are escaped before they reach the menu', () => {
  const rows = liveRows([cat(1, '<img src=x onerror=alert(1)>', null, 1)]);
  const html = menu.navCategoryListHtml(menu.navCategoryTree(rows), '', []);
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&lt;img/);
});

test('both menus are driven by the one shared implementation', () => {
  // The desktop panel renders its branch pane with the same function the
  // drawer popup uses, and both hand a selection to the same place.
  assert.match(clientSource, /function renderDesktopCategoryPanel\(tree\)[\s\S]*?navCategoryListHtml\(tree, String\(active\._id\), desktopCategoryOpenPath, 1\)/);
  assert.match(clientSource, /function renderDrawerCategoryPopup\(tree\)[\s\S]*?navCategoryListHtml\(tree, '', drawerCategoryOpenPath\)/);
  assert.match(clientSource, /function selectNavCategory\(id\)[\s\S]*?location\.href = categoryFilterHref\(id\)/);
  // Both expand through the same rule: one definition, two call sites.
  assert.equal((clientSource.match(/function navToggleOpenPath\(/g) || []).length, 1);
  assert.equal((clientSource.match(/= navToggleOpenPath\(row, /g) || []).length, 2);
  // The tree is fetched, never written down.
  assert.match(clientSource, /api\('\/categories'/);
  assert.doesNotMatch(clientSource, /عطر مردانه|عطر زنانه/, 'no category names are hardcoded in the client');
});

test('the header keeps everything it had, plus the category trigger', () => {
  // Guards against the drawer/header rework quietly dropping an existing control.
  for (const hook of [
    'class="brand"', 'class="mobile-menu-toggle"', 'data-cart-count', 'data-account-entry',
    'id="navSearchForm"', 'id="navSearch"', 'id="navSearchIcon"', 'id="searchSuggestions"',
    'id="accountActions"', 'data-support-link', 'id="mobileMenu"',
    'href="/products?flash=true"', 'href="/compare"'
  ]) {
    assert.ok(shellSource.includes(hook), `the header still needs ${hook}`);
  }
  assert.match(shellSource, /data-nav-categories/);
  assert.match(shellSource, /class="nav-cat-trigger"/);

  // The drawer keeps its own items and gains the category opener.
  const drawer = clientSource.slice(clientSource.indexOf('function renderMobileMenu('), clientSource.indexOf('function setMobileMenuOpen'));
  for (const label of ['خانه', 'محصولات', 'دسته‌بندی‌ها', 'سبد خرید', 'مقایسه', 'پشتیبانی', 'کیف پول', 'علاقه‌مندی‌ها', 'خروج', 'ورود', 'ثبت‌نام']) {
    assert.ok(drawer.includes(label), `the drawer still offers ${label}`);
  }
  assert.match(drawer, /data-open-categories/);
  assert.match(drawer, /data-action="logout"/);
  assert.match(drawer, /data-menu-close/);
});

test('opening the popup cannot be mistaken for a click outside the drawer', () => {
  // #mobileMenu is a sibling of .nav, so the "click outside closes it" rule had
  // to learn about the drawer or the popup's own buttons would shut it.
  assert.match(clientSource, /!event\.target\.closest\('\.nav'\) && !event\.target\.closest\('#mobileMenu'\)/);
  // Escape unwinds the popup before the drawer.
  assert.match(clientSource, /if \(drawerCategoryPopup\(\)\) \{\s*closeDrawerCategoryPopup\(\);\s*return;\s*\}/);
});

test('the expand arrow turns 90 degrees to point left, smoothly, in every place it appears', () => {
  const css = source('src/styles/d4f1c9a7e625308b.css');

  // Both arrows are a downward chevron at rest (∨), so a clockwise quarter turn
  // lands them pointing left. The header caret ships in the shell; the row
  // chevrons are rendered by the client.
  assert.match(shellSource, /class="nav-cat-caret"[^>]*><path d="m6 9 6 6 6-6">/);
  assert.equal((clientSource.match(/class="cat-chevron"[^>]*><path d="m6 9 6 6 6-6">/g) || []).length, 3);
  assert.doesNotMatch(clientSource, /class="cat-chevron"[^>]*><path d="m9 6 6 6-6 6">/, 'no chevron still uses the old right-pointing path');

  // The turn is exactly rotate(90deg) -- not 180 (which would point up) -- and
  // never an unrotated scaleX flip.
  assert.doesNotMatch(css, /\.nav-cat[^{]*\{\s*transform: rotate\(180deg\)/);
  assert.doesNotMatch(css, /\.cat-chevron \{ transform: scaleX\(-1\); \}/);
  assert.match(css, /\.nav-cat\.is-open \.nav-cat-caret \{ transform: rotate\(90deg\); \}/);
  assert.match(css, /\.nav-cat-trigger:hover \.nav-cat-caret[\s\S]*?transform: rotate\(90deg\)/);

  // Hover, keyboard focus, the open state and the drawer opener's expanded state
  // all land on the same rotate(90deg).
  const rowRule = css.slice(css.indexOf('.cat-row--branch:hover .cat-chevron'), css.indexOf('.cat-row--branch:hover .cat-chevron') + 600);
  for (const sel of ['.cat-row--branch:hover', '.cat-row--branch:focus-visible', '.cat-node.is-open > .cat-row .cat-chevron',
    '.nav-cat-root:hover', '.nav-cat-root.is-active', '[data-open-categories][aria-expanded="true"] .cat-chevron']) {
    assert.ok(rowRule.includes(sel), `the rotate rule must cover ${sel}`);
  }
  assert.match(rowRule, /transform: rotate\(90deg\);/);

  // The motion is a brief transition, disabled under reduced-motion.
  assert.match(css, /\.cat-chevron \{[^}]*transition: transform \.2s ease;/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\.cat-chevron,[\s\S]*?transition: none;/);

  // The drawer opener carries the state the CSS keys off, toggled on open/close.
  assert.match(clientSource, /data-open-categories aria-haspopup="dialog" aria-expanded="false"/);
  assert.match(clientSource, /setAttribute\('aria-expanded', 'true'\)/);
  assert.match(clientSource, /opener\?\.setAttribute\('aria-expanded', 'false'\)/);
});

test('the drawer slides and the hamburger morphs, with a reduced-motion path', () => {
  const css = source('src/styles/d4f1c9a7e625308b.css');
  assert.match(css, /\.mobile-menu > \*\s*\{[^}]*transform: translateX\(100%\)/);
  assert.match(css, /\.mobile-menu\.is-open > \*\s*\{ transform: translateX\(0\); \}/);
  assert.match(css, /\.mobile-menu > \*\s*\{[^}]*transition: transform \.28s/);
  // The icon morphs by transform rather than being swapped out.
  assert.match(css, /\.mobile-menu-toggle\[aria-expanded="true"\] span:nth-child\(1\) \{ transform: translateY\(0\) rotate\(45deg\); \}/);
  assert.match(css, /\.mobile-menu-toggle\[aria-expanded="true"\] span:nth-child\(2\) \{ opacity: 0;/);
  assert.match(css, /\.mobile-menu-toggle\[aria-expanded="true"\] span:nth-child\(3\) \{ transform: translateY\(0\) rotate\(-45deg\); \}/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\.mobile-menu-toggle span,[\s\S]*?transition: none;/);
  // The panel stays in the DOM for the length of the slide, then hides.
  assert.match(clientSource, /const MOBILE_MENU_SLIDE_MS = 280;/);
  assert.match(clientSource, /mobileMenuCloseTimer = setTimeout\(hide, MOBILE_MENU_SLIDE_MS\)/);
  assert.match(clientSource, /if \(prefersReducedMotion\(\)\) hide\(\);/);
});
