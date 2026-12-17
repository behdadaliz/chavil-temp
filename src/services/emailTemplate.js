const xss = require('xss');

const common = ['class', 'style', 'title', 'dir', 'lang'];
const whiteList = {
  ...xss.getDefaultWhiteList(),
  html: ['dir', 'lang'],
  head: [],
  body: [...common, 'bgcolor'],
  table: [...common, 'align', 'bgcolor', 'border', 'cellpadding', 'cellspacing', 'role', 'width'],
  thead: common,
  tbody: common,
  tfoot: common,
  tr: [...common, 'align', 'bgcolor', 'valign'],
  th: [...common, 'align', 'bgcolor', 'colspan', 'height', 'rowspan', 'valign', 'width'],
  td: [...common, 'align', 'bgcolor', 'colspan', 'height', 'rowspan', 'valign', 'width'],
  div: common,
  span: common,
  p: [...common, 'align'],
  h1: [...common, 'align'],
  h2: [...common, 'align'],
  h3: [...common, 'align'],
  h4: [...common, 'align'],
  h5: [...common, 'align'],
  h6: [...common, 'align'],
  a: [...common, 'href', 'name', 'rel', 'target'],
  img: [...common, 'align', 'alt', 'border', 'height', 'src', 'width'],
  hr: [...common, 'align', 'color', 'size', 'width'],
  br: [],
  ul: common,
  ol: common,
  li: common,
  strong: common,
  b: common,
  em: common,
  i: common,
  small: common,
  blockquote: common,
  center: common
};

const emailTemplateFilter = new xss.FilterXSS({
  whiteList,
  stripIgnoreTag: true,
  stripIgnoreTagBody: ['script', 'iframe', 'object', 'embed', 'form', 'svg', 'math'],
  css: { whiteList: xss.getDefaultCSSWhiteList() }
});

function sanitizeEmailTemplate(input) {
  const sanitized = emailTemplateFilter.process(String(input || '').trim());
  if (!sanitized) return '';

  const rtlAttributes = (attributes = '') => {
    const withoutDirection = String(attributes)
      .replace(/\sdir=(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/\slang=(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
    return `${withoutDirection} dir="rtl" lang="fa"`;
  };

  if (/<html\b/i.test(sanitized)) {
    return sanitized
      .replace(/<html\b([^>]*)>/i, (tag, attributes) => `<html${rtlAttributes(attributes)}>`)
      .replace(/<body\b([^>]*)>/i, (tag, attributes) => `<body${rtlAttributes(attributes)}>`);
  }

  return `<div dir="rtl" lang="fa" style="direction:rtl;text-align:right">${sanitized}</div>`;
}

module.exports = { sanitizeEmailTemplate };
