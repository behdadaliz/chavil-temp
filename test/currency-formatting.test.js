const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const renderer = require('../src/services/frontendRenderer');
const { tomanMark } = require('../src/services/currencyMark');

const CORE = 'src/client/ad1368115c7c3ae4.js';

/** Run the client chunk's own fmt/fmtHtml/escapeHtml, so the test exercises the
 *  shipped code rather than a copy of it. */
function clientFormatters() {
  const src = read(CORE);
  const grab = (rx, label) => {
    const m = src.match(rx);
    assert.ok(m, `could not find ${label} in ${CORE}`);
    return m[0];
  };
  const body = [
    grab(/var fmt = \(number\)[^\n]*\n/, 'fmt'),
    grab(/var TOMAN_MARK_HTML = '[^\n]*\n/, 'TOMAN_MARK_HTML'),
    grab(/var fmtHtml = \(number\)[^\n]*\n/, 'fmtHtml'),
    grab(/const PRICE_MARKUP = [^\n]*\n/, 'PRICE_MARKUP'),
    grab(/function stripPriceMarkup\(value\) \{[\s\S]*?\n\}/, 'stripPriceMarkup'),
    grab(/function escapeHtml\(value = ''\) \{[\s\S]*?\n\}/, 'escapeHtml')
  ].join('\n');
  return new Function(`${body}\nreturn { fmt, fmtHtml, escapeHtml, stripPriceMarkup };`)();
}

test('the plain-text formatter never emits markup', () => {
  const { fmt } = clientFormatters();
  const amounts = [0, 1, 999, 1000, 12500, 1250000, 987654321, -5, null, undefined, NaN, '2500'];
  for (const amount of amounts) {
    const out = fmt(amount);
    assert.ok(!out.includes('<'), `fmt(${amount}) contains "<": ${out}`);
    assert.ok(!out.includes('>'), `fmt(${amount}) contains ">": ${out}`);
    assert.ok(!/svg|span|use href/i.test(out), `fmt(${amount}) contains markup: ${out}`);
    assert.match(out, /تومان$/);
  }
  // and the same on the server side
  for (const amount of amounts) {
    const out = renderer.fmt ? renderer.fmt(amount) : null;
    if (out === null) continue;
    assert.ok(!out.includes('<'), `server fmt(${amount}) contains "<": ${out}`);
  }
});

test('the HTML formatter is the only one that carries the drawn mark', () => {
  const { fmt, fmtHtml } = clientFormatters();
  assert.doesNotMatch(fmt(1000), /toman-mark/);
  assert.match(fmtHtml(1000), /class="toman-mark"/);
  assert.match(fmtHtml(1000), /<use href="#tomanMark"\/>/);
  // The mark itself is announced (role="img" + aria-label); the hidden text is
  // aria-hidden and exists only so the price still copies as text. Between them
  // the price is readable AND copyable, without being announced twice.
  assert.match(fmtHtml(1000), /<span class="sr-only" aria-hidden="true"> تومان<\/span>/);
  assert.match(fmtHtml(1000), /role="img" aria-label="تومان"/);
});

test('a formatted price that reaches a text context degrades, never leaks tags', () => {
  const { fmtHtml, escapeHtml, stripPriceMarkup } = clientFormatters();
  const priced = fmtHtml(1000);

  // the regression from the screenshot: an HTML price inside a string that is
  // then escaped used to render the whole <span>/<svg> at the customer
  const escaped = escapeHtml(`۱۰۰ میلی‌لیتر · ${priced}`);
  assert.ok(!escaped.includes('&lt;svg'), 'price markup was escaped and shown as tags');
  assert.ok(!escaped.includes('toman-mark'), 'price markup survived into a text context');
  assert.match(escaped, /۱۰۰ میلی‌لیتر · ۱٬۰۰۰ تومان/);

  // real user input is still escaped exactly as before
  assert.equal(escapeHtml('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');
  assert.equal(escapeHtml('a & b "c" \'d\''), 'a &amp; b &quot;c&quot; &#39;d&#39;');
  assert.equal(stripPriceMarkup('plain'), 'plain');
});

test('the server escapes and degrades identically to the client', () => {
  const server = read('src/services/frontendRenderer.js');
  assert.match(server, /function stripPriceMarkup\(value\)/);
  assert.match(server, /return stripPriceMarkup\(value\)\.replace\(\/\[&<>"'\]\/g/);
  // both copies must recognise the same markup, or one of them still leaks
  const clientPattern = read(CORE).match(/const PRICE_MARKUP = (.+);/)[1];
  const serverPattern = server.match(/const PRICE_MARKUP = (.+);/)[1];
  assert.equal(clientPattern, serverPattern, 'client and server price-markup patterns have drifted');
});

test('the checkout confirmation writes plain text into its text nodes', () => {
  const panel = read('src/client/680f87f2ec7473c2.js');
  const lines = panel.slice(panel.indexOf('const checkoutLines = items.map('), panel.indexOf('let box = $(\'#checkoutConfirm\')'));
  // this block is consumed with textContent a few lines later
  assert.match(lines, /\$\{volume\} · \$\{fmt\(price\)\}/);
  assert.doesNotMatch(lines, /fmtHtml/);
  assert.match(panel, /element\.textContent = checkoutLines\[index\]/);
});

test('no price markup can reach a text sink anywhere in the client bundles', () => {
  const files = ['src/client/ad1368115c7c3ae4.js', 'src/client/680f87f2ec7473c2.js',
    'src/client/93a41de00e82f453.js', 'src/client/262df0ac2310163c.js', 'src/client/aefbe585773be8e3.js'];
  for (const file of files) {
    const text = read(file);
    // direct: fmtHtml written straight into a text sink
    for (const rx of [
      /\.textContent\s*=[^;\n]*fmtHtml\(/,
      /\.innerText\s*=[^;\n]*fmtHtml\(/,
      /\.value\s*=[^;\n]*fmtHtml\(/,
      /toast\([^;\n]*fmtHtml\(/,
      /setAttribute\([^;\n]*fmtHtml\(/
    ]) assert.doesNotMatch(text, rx, `${file} writes formatted markup into a text sink`);
  }
});

test('server-side money in notifications and validation stays plain', () => {
  const api = read('src/routes/api.js');
  // notification and error bodies are plain strings that end up in text
  // contexts (SMS, email, toast), so they must never use the HTML formatter
  const notificationBodies = [...api.matchAll(/message: `[^`]*تومان[^`]*`/g)].map((m) => m[0]);
  assert.ok(notificationBodies.length > 0, 'expected some money-bearing notification bodies');
  for (const body of notificationBodies) {
    assert.ok(!body.includes('<'), `notification body contains markup: ${body.slice(0, 120)}`);
  }
});

test('the sprite is emitted once per page so every mark resolves', () => {
  const { renderPageShell } = require('../src/services/pageShell');
  for (const route of ['/', '/products', '/cart', '/checkout', '/user-panel']) {
    const html = renderPageShell(route, 'test');
    assert.equal((html.match(/<symbol id="tomanMark"/g) || []).length, 1, `${route} should emit the sprite exactly once`);
  }
  // and a single mark is a reference, not a copy of the outlines
  assert.ok(tomanMark().length < 200);
});
