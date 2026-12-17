const fs = require('fs');
const path = require('path');

// Vazirmatn is self-hosted. Google Fonts is not contacted at runtime: the CSS
// @import used to be fetched cross-origin, which the service worker intercepted
// and the CSP's connect-src then blocked, so the font loaded late or not at all.
const fontsRoot = path.resolve(__dirname, '..', '..', 'public', 'fonts');

function readManifest() {
  try {
    const raw = fs.readFileSync(path.join(fontsRoot, 'manifest.json'), 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((entry) => entry && entry.file && entry.range) : [];
  } catch {
    return [];
  }
}

// Read once at boot; the files are content-hashed so they never change in place.
const faces = readManifest();

function fontUrl(file) {
  return `/fonts/${file}`;
}

/**
 * The @font-face block. Vazirmatn ships as a variable font, so a single file per
 * unicode subset covers every weight we use (300/400/600/800) via the
 * `font-weight: 100 900` range.
 */
function fontFaceCss() {
  return faces.map((face) => [
    '@font-face{',
    "font-family:'Vazirmatn';",
    'font-style:normal;',
    'font-weight:100 900;',
    'font-display:swap;',
    `src:url('${fontUrl(face.file)}') format('woff2');`,
    `unicode-range:${face.range};`,
    '}'
  ].join('')).join('');
}

/** Every font file, for service-worker precaching. */
function fontFileUrls() {
  return faces.map((face) => fontUrl(face.file));
}

/**
 * Preload only what paints above the fold. The site is Persian, so the arabic
 * subset is what body copy actually renders with; latin covers digits and
 * brand/latin fragments that appear in the same viewport.
 */
function fontPreloadLinks() {
  const wanted = ['arabic', 'latin'];
  return faces
    .filter((face) => wanted.includes(face.subset))
    .sort((a, b) => wanted.indexOf(a.subset) - wanted.indexOf(b.subset))
    .map((face) => `<link rel="preload" as="font" type="font/woff2" href="${fontUrl(face.file)}" crossorigin>`)
    .join('\n  ');
}

module.exports = { fontFaceCss, fontFileUrls, fontPreloadLinks, faces };
