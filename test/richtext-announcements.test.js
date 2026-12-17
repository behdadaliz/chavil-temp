const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { sanitizeProductDescription } = require('../src/services/productDescription');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('product description sanitizer preserves editor formatting and rejects executable markup', () => {
  const output = sanitizeProductDescription('<p><span class="rt-weight-800 bad">متن</span> <mark class="rt-highlight-green">سبز</mark> <a href="/products">محصول</a> <a href="javascript:alert(1)">خطر</a><script>alert(2)</script></p>');
  assert.match(output, /class="rt-weight-800"/);
  assert.match(output, /class="rt-highlight-green"/);
  assert.match(output, /href="\/products"/);
  assert.doesNotMatch(output, /\bbad\b|javascript:|<script|alert\(/i);
});

test('admin product description uses a visual editor with floating formatting palettes', () => {
  const admin = read('src/client/93a41de00e82f453.js');
  const css = read('src/styles/d4f1c9a7e625308b.css');
  assert.match(admin, /contenteditable="true"/);
  assert.match(admin, /data-editor-popover/);
  assert.match(admin, /rt-highlight-yellow/);
  assert.match(admin, /rt-highlight-green/);
  assert.match(admin, /rt-highlight-rose/);
  assert.match(admin, /rt-weight-700/);
  assert.match(admin, /rt-weight-900/);
  assert.match(admin, /editor-option-check/);
  assert.match(admin, /current\.classList\.contains\(className\)/);
  assert.match(admin, /unwrapNode\(current\)/);
  assert.match(css, /\.editor-popover\.is-above/);
  assert.match(css, /\.editor-popover button\.is-selected/);
});

test('announcement manager supports multiple text and banner bars that are always pinned on home', () => {
  const api = read('src/routes/api.js');
  const admin = read('src/client/93a41de00e82f453.js');
  const publicClient = read('src/client/ad1368115c7c3ae4.js');
  assert.match(api, /normalizeAnnouncementBars/);
  assert.match(api, /rows\.length > 12/);
  assert.match(admin, /bindAnnouncementManager/);
  assert.match(admin, /data-announcement-type="text"/);
  assert.match(admin, /data-announcement-type="banner"/);
  assert.match(admin, /data-announcement-edit/);
  assert.match(admin, /data-announcement-delete/);
  assert.match(publicClient, /main\[data-page="home"\]/);
  assert.match(publicClient, /insertAdjacentHTML\('beforebegin'/);
  assert.match(publicClient, /is-pinned/);
  assert.doesNotMatch(admin, /data-announcement-pinned/);
  assert.doesNotMatch(publicClient, /chavill:site-message:/);
});
