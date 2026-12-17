/**
 * The hero's width ceiling, and the pair of trust seals in the footer.
 *
 * The hero assertions are mostly about SCOPE. This element has been widened
 * three times now, and the two ways it has gone wrong before were a change
 * leaking onto phones and tablets, and a rule losing to an identical selector
 * further down the same file.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { renderPageShell } = require('../src/services/pageShell');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const heroCss = read('src/styles/aefbe585773be8e3.css');

/* ============ 1. the hero ============================================== */

test('the hero ceiling rose, and only above the desktop breakpoint', () => {
  const desktop = heroCss.slice(heroCss.indexOf('@media (min-width: 1025px) {'));
  const block = desktop.slice(0, desktop.indexOf('}\n\n'));
  assert.match(block, /#hero > \* \{ max-width: 2200px; \}/);
  // The touch rules are untouched: the inset and the ceiling phones and
  // tablets read are the ones they had before.
  assert.match(heroCss, /#hero \{[\s\S]*?padding: 0 clamp\(6px, \.6vw, 32px\);/);
  assert.match(heroCss, /#hero > \* \{\s*\n\s*width: 100%;[\s\S]*?max-width: 1760px;/);
  // One desktop override, not two competing ones.
  assert.equal((heroCss.match(/max-width: 2200px/g) || []).length, 1);
});

test('the desktop override still sits after the rule it has to beat', () => {
  // `#hero > *` and the same selector inside a media query carry identical
  // specificity, so the later one wins. Put above, the ceiling here lost to
  // the 1760px base rule and did nothing at all -- which is exactly what
  // happened the first time this was written.
  assert.ok(
    heroCss.indexOf('max-width: 1760px') < heroCss.indexOf('max-width: 2200px'),
    'the desktop ceiling must come after the base rule'
  );
});

test('nothing in the widening touches the hero height', () => {
  const desktop = heroCss.slice(heroCss.indexOf('@media (min-width: 1025px) {'));
  const block = desktop.slice(0, desktop.indexOf('}\n\n'));
  // Comments stripped first: the block explains at length why the height is
  // left alone, and the word appears throughout that explanation.
  const declarations = block.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const dimension of ['height:', 'min-height:', 'max-height:', 'aspect-ratio:']) {
    assert.ok(!declarations.includes(dimension), `the width change must not set ${dimension}`);
  }
  assert.match(declarations, /max-width: 2200px/, 'width is the only thing it sets');
  // Height comes from the slider's own rule, which is keyed to the viewport
  // rather than to the card, so a wider card cannot reflow it.
  assert.match(read('src/styles/d4f1c9a7e625308b.css'), /\.home-hero-premium \.campaign-hero-slider \{ min-height: clamp\(250px, 27vw, 330px\); \}/);
});

/* ============ 2. the trust seals ======================================= */

test('the Zarinpal badge is saved as a real asset and is well-formed', () => {
  const svg = read('public/badges/zarinpal.svg');
  assert.match(svg, /^<svg[\s\S]*<\/svg>\s*$/);
  assert.match(svg, /viewBox="0 0 60 85"/);
  // Its internal ids are namespaced: `badge-a` would collide with anything
  // else on the page carrying the same generic id if this is ever inlined.
  assert.match(svg, /id="zarinpal-badge-a"/);
  assert.doesNotMatch(svg, /id="badge-a"/);
  // public/ is served statically, so /badges/... is the URL the footer uses.
  assert.match(read('server.js'), /express\.static\(path\.join\(__dirname, 'public'\)/);
});

test('both seals sit together, linked and labelled the same way', () => {
  const footer = renderPageShell('/', 'test');
  const trust = footer.slice(footer.indexOf('<div class="footer-trust">'), footer.indexOf('</div></div></footer>'));
  assert.equal((trust.match(/<a /g) || []).length, 2, 'the two seals share one row');

  // Zarinpal: the exact page asked for, opening safely in a new tab.
  assert.match(trust, /href="https:\/\/www\.zarinpal\.com\/trustPage\/chavilperfume\.com"/);
  assert.match(trust, /class="footer-trust-zarinpal"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/);
  assert.match(trust, /aria-label="نماد اعتماد زرین‌پال"/);
  assert.match(trust, /<img src="\/badges\/zarinpal\.svg" alt="نماد اعتماد زرین‌پال"/);
  // Intrinsic size on the tag, so the row reserves its box before the file
  // arrives and the footer does not jump as it loads.
  assert.match(trust, /\/badges\/zarinpal\.svg"[^>]*width="64" height="90"/);
  assert.match(trust, /\/badges\/zarinpal\.svg"[^>]*loading="lazy"/);

  // The Enamad seal keeps its own attributes, and gained the accessible name
  // it was missing -- its image carries alt='', so the link had none at all.
  assert.match(trust, /trustseal\.enamad\.ir/);
  assert.match(trust, /aria-label='نماد اعتماد الکترونیکی'/);
  assert.match(trust, /code='1vrirUsfFNRveHl1dFqk8aTC4uRjerT3'/);
  assert.match(trust, /referrerpolicy='origin'/);
});

test('the two seals are matched on height, and wrap rather than crowd', () => {
  const css = read('src/styles/d4f1c9a7e625308b.css');
  // Equal height is what makes a square seal and a portrait one read as a
  // pair; matching on width would leave one visibly taller.
  assert.match(css, /\.footer-trust img \{[\s\S]*?height: 90px;/);
  assert.match(css, /@media \(max-width: 380px\) \{\s*\n\s*\.footer-trust img \{ height: 78px; \}/);
  // On a 320px screen the second seal drops to its own line rather than
  // squeezing the first -- the crowding this footer was fixed for before.
  assert.match(css, /\.footer-trust \{[\s\S]*?flex-wrap: wrap;[\s\S]*?gap: 10px;/);
});
