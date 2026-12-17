const xss = require('xss');

const allowedClasses = new Set([
  'rt-weight-700', 'rt-weight-800', 'rt-weight-900',
  'rt-highlight-yellow', 'rt-highlight-green', 'rt-highlight-rose'
]);
const escapeAttribute = (value) => String(value).replace(/[&"<>]/g, (char) => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' }[char]));

const descriptionFilter = new xss.FilterXSS({
  whiteList: {
    p: [], div: [], br: [], ul: [], ol: [], li: [], blockquote: [],
    strong: ['class'], b: ['class'], span: ['class'], mark: ['class'],
    a: ['href', 'target', 'rel']
  },
  stripIgnoreTag: true,
  stripIgnoreTagBody: ['script', 'style', 'iframe', 'object', 'embed', 'form', 'svg', 'math'],
  onTagAttr(tag, name, value) {
    if (name === 'class') {
      const classes = String(value || '').split(/\s+/).filter((entry) => allowedClasses.has(entry));
      return classes.length ? `class="${classes.join(' ')}"` : '';
    }
    if (tag === 'a' && name === 'href') {
      const href = String(value || '').trim();
      const safe = (href.startsWith('/') && !href.startsWith('//')) || /^https:\/\//i.test(href);
      return safe ? `href="${escapeAttribute(href)}"` : '';
    }
    if (tag === 'a' && name === 'target') return value === '_blank' ? 'target="_blank"' : '';
    if (tag === 'a' && name === 'rel') return 'rel="noopener noreferrer"';
    return undefined;
  }
});

function sanitizeProductDescription(value = '') {
  return descriptionFilter.process(String(value || '').slice(0, 50_000)).trim();
}

module.exports = { sanitizeProductDescription };
