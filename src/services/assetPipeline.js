const fs = require('fs');
const path = require('path');
const { fontFaceCss } = require('./fonts');

const stylesRoot = path.resolve(__dirname, '..', 'styles');
const clientRoot = path.resolve(__dirname, '..', 'client');

const cssChunks = [
  '0cfadccd963c6d0ad.css',
  '1d343337e164aeb2.css',
  '1f64ff1451024178.css',
  '5f0a6dcee4e56afcb.css',
  '29e0d55049cdd7d4.css',
  '93a41de00e82f453.css',
  '262df0ac2310163c.css',
  'aefbe585773be8e3.css',
  'c7f2a9e4b1d83650.css',
  'd4f1c9a7e625308b.css'
];

const jsChunks = [
  'securityGuard.js',
  'iranLocations.js',
  'ad1368115c7c3ae4.js',
  '680f87f2ec7473c2.js',
  '93a41de00e82f453.js',
  '262df0ac2310163c.js',
  'aefbe585773be8e3.js'
];

// Every page gets every chunk.
//
// An earlier pass withheld the admin bundle from storefront pages on the
// assumption that it only ran behind the admin-path branch. That was wrong: it
// also defines prettyConfirm() -- used by the account panel and the ticket view
// -- and the whole of the /compare and /invoice pages. Withholding it broke
// them. The chunk boundaries do not currently follow the page boundaries, so
// splitting by page needs those symbols moved first.
function pageJsChunks() {
  return jsChunks;
}

function safeVersion(version = 'local') {
  return String(version || 'local').replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 80) || 'local';
}

function safePage(page = '') {
  return String(page || '').replace(/[^a-zA-Z0-9/_-]/g, '').slice(0, 80);
}

function ensureListed(file, chunks) {
  const normalized = path.basename(String(file || ''));
  if (!chunks.includes(normalized)) return '';
  return normalized;
}

function readChunk(root, chunks, file) {
  const listed = ensureListed(file, chunks);
  if (!listed) return null;
  const filePath = path.join(root, listed);
  if (!fs.existsSync(filePath)) return null;
  return fs.readFileSync(filePath, 'utf8');
}

function renderCssChunk(file, version = 'local') {
  const content = readChunk(stylesRoot, cssChunks, file);
  if (content === null) return null;
  return `/* Chavill backend-owned CSS chunk: ${file}; version: ${safeVersion(version)} */\n${content}`;
}

function renderJsChunk(file, version = 'local') {
  const content = readChunk(clientRoot, jsChunks, file);
  if (content === null) return null;
  return `/* Chavill backend-owned JS chunk: ${file}; version: ${safeVersion(version)} */\n${content}`;
}

function assetVersionParam(version = 'local') {
  return encodeURIComponent(safeVersion(version));
}

function cssChunkLinks(version = 'local') {
  const normalizedVersion = assetVersionParam(version);
  return cssChunks.map((file) => `<link rel="stylesheet" href="/assets/css/${file}?v=${normalizedVersion}" data-asset-chunk="${file}">`).join('\n  ');
}

// Only the core chunk is preloaded. Preloading all five put 356 KB of scripts at
// the same priority as the render-blocking stylesheets, so CSS finished late and
// first paint waited on it; the rest are fetched by the loader right after.
function jsPreloadLinks(version = 'local') {
  const normalizedVersion = assetVersionParam(version);
  return pageJsChunks()
    .slice(0, 1)
    .map((file) => `<link rel="preload" as="script" crossorigin="anonymous" href="/assets/js/${file}?v=${normalizedVersion}" data-js-preload="${file}">`)
    .join('\n  ');
}

function criticalCssStyle() {
  // The @font-face block is inlined here, ahead of the CSS chunk links, so the
  // family is declared in the first bytes of the document. Declaring it in a
  // chunk meant the first paint used a fallback until that chunk arrived.
  return `<style data-critical-css>${fontFaceCss()}</style>`
    + '<style data-critical-css>body{margin:0;background:#f8f9fa;color:#111827;font-family:Vazirmatn,Tahoma,sans-serif}.shell-loader{position:fixed;inset:0;display:grid;place-content:center;background:#f8f9fa;z-index:9999}.shell-loader span{width:.7rem;height:.7rem;margin:.2rem;border-radius:999px;background:#047857;display:inline-block;animation:chavill-pulse 1s infinite alternate}.shell-loader span:nth-child(2){animation-delay:.15s}.shell-loader span:nth-child(3){animation-delay:.3s}@keyframes chavill-pulse{to{opacity:.35;transform:translateY(-.35rem)}}body.is-ready .shell-loader{display:none}#newsletter[hidden]{display:none!important}</style>';
}

function assetManifest(version = 'local') {
  return {
    mode: 'backend-owned-chunks',
    version: safeVersion(version),
    entrypoint: '/assets/app-loader.js',
    strategy: 'parallel-download-ordered-exec',
    css: cssChunks.map((file) => `/assets/css/${file}`),
    js: jsChunks.map((file) => `/assets/js/${file}`),
    preload: jsChunks.map((file) => `/assets/js/${file}`)
  };
}

function renderScriptLoader({ version = 'local', page = '' } = {}) {
  const normalizedVersion = safeVersion(version);
  const normalizedPage = safePage(page);
  const manifest = assetManifest(normalizedVersion);
  return `(() => {
  const manifest = ${JSON.stringify(manifest)};
  manifest.page = ${JSON.stringify(normalizedPage)};
  window.__CHAVILL_ASSET_MANIFEST__ = manifest;
  const version = '?v=${encodeURIComponent(normalizedVersion)}';
  const scripts = manifest.js.map((src) => {
    const script = document.createElement('script');
    script.src = src + version;
    script.async = false;
    script.defer = true;
    script.dataset.chunk = src;
    script.crossOrigin = 'anonymous';
    script.onerror = (error) => console.error('Chavill asset chunk failed', src, error);
    return script;
  });
  const target = document.head || document.documentElement;
  scripts.forEach((script) => target.appendChild(script));
})();
`;
}

function assetFingerprint() {
  return [...cssChunks.map((file) => path.join(stylesRoot, file)), ...jsChunks.map((file) => path.join(clientRoot, file))]
    .filter((filePath) => fs.existsSync(filePath))
    .map((filePath) => {
      const stat = fs.statSync(filePath);
      return `${path.basename(filePath)}:${stat.mtimeMs}:${stat.size}`;
    })
    .join('|');
}

module.exports = {
  cssChunks,
  jsChunks,
  pageJsChunks,
  renderCssChunk,
  renderJsChunk,
  renderScriptLoader,
  cssChunkLinks,
  jsPreloadLinks,
  criticalCssStyle,
  assetManifest,
  assetFingerprint
};
