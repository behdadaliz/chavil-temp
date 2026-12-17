const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { renderGrowthDashboard } = require('../src/services/growthDashboard');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('inline analytics script compiles and keeps CSV newlines escaped', () => {
  const html = renderGrowthDashboard();
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]);
  assert.equal(scripts.length, 1);
  assert.doesNotThrow(() => new Function(scripts[0]));
  assert.match(scripts[0], /join\('\\r\\n'\)/);
});

test('compare removal returns product cards to the short compare label', () => {
  const client = read('src/client/680f87f2ec7473c2.js');
  const legacy = read('src/client/ad1368115c7c3ae4.js');
  const renderer = read('src/services/frontendRenderer.js');
  // Labels now travel on the button so one sync pass can drive both the short
  // card wording and the fuller product-page wording.
  assert.match(client, /button\.dataset\.compareAdd \|\| 'مقایسه'/);
  assert.match(client, /button\.dataset\.compareRemove \|\| 'حذف از مقایسه'/);
  assert.match(client, /function syncCompareButtons/);
  // The card's action row is cart + wishlist + quick-view now, so compare no
  // longer sits on the card itself. It did not disappear: it moved one tap
  // behind the eye button, into the quick-view sheet, carrying the same
  // data-compare attributes the shared delegate already drives.
  const catalog = read('src/client/680f87f2ec7473c2.js');
  assert.match(catalog, /data-compare="\$\{escapeHtml\(id\)\}" data-compare-add="افزودن به مقایسه"/);
  assert.doesNotMatch(renderer, /compare-strip/);
  // The product page keeps its own, with the longer label.
  assert.match(renderer, /data-compare-add="افزودن به مقایسه"/);
});

test('compare respects the four item limit instead of silently dropping one', () => {
  const client = read('src/client/680f87f2ec7473c2.js');
  assert.match(client, /const COMPARE_LIMIT = 4/);
  // The old code did `[...list, id].slice(-4)`, which quietly evicted the oldest.
  assert.doesNotMatch(client, /\[\.\.\.list, id\]\.slice\(-4\)/);
  assert.match(client, /حداکثر \$\{COMPARE_LIMIT\.toLocaleString\('fa-IR'\)\} محصول/);
});

test('support state, round finder checkbox and collapsed discussion replies are wired', () => {
  const client = read('src/client/ad1368115c7c3ae4.js');
  const productClient = read('src/client/680f87f2ec7473c2.js');
  const renderer = read('src/services/frontendRenderer.js');
  const css = read('src/styles/d4f1c9a7e625308b.css');
  assert.match(client, /پاسخ‌گویی غیرفعال/);
  assert.match(client, /supportAvailability\.classList\.toggle\('is-disabled'/);
  assert.match(css, /product-finder-modal[\s\S]*border-radius:\s*50%\s*!important/);
  assert.match(renderer, /data-discussion-children="\$\{id\}" hidden/);
  assert.match(productClient, /data-discussion-thread-toggle/);
  assert.ok(renderer.indexOf('related-products-section') < renderer.lastIndexOf('id="productDiscussions"'));
});

test('campaign accent field and custom CSS variable are removed', () => {
  const admin = read('src/client/93a41de00e82f453.js');
  const model = read('src/models/index.js');
  const renderer = read('src/services/frontendRenderer.js');
  const styles = read('src/styles/c7f2a9e4b1d83650.css') + read('src/styles/aefbe585773be8e3.css');
  assert.doesNotMatch(admin, /name:\s*'accent'/);
  assert.doesNotMatch(model, /accent:\s*\{ type: String/);
  assert.doesNotMatch(renderer + styles, /campaign-accent/);
});
