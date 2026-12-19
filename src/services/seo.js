const env = require('../config/env');

const INDEXABLE_PATHS = new Set(['/', '/products', '/product', '/login', '/contact', '/terms']);
const PRIVATE_PATHS = new Set(['/cart', '/checkout', '/register', '/security', '/user-panel', '/compare', '/invoice', '/tracking', '/payment-result']);
const SITE_NAME = 'چویل';
const SITE_ALTERNATE_NAMES = ['عطر چویل', 'فروشگاه عطر چویل'];
const PUBLIC_SECTIONS = [
  { path: '/products', name: 'محصولات' },
  { path: '/login', name: 'ورود به حساب' },
  { path: '/contact', name: 'پشتیبانی' },
  { path: '/terms', name: 'قوانین فروشگاه' }
];

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[char]));
}

function escapeXml(value = '') {
  return escapeHtml(value);
}

function cleanText(value = '', max = 320) {
  return String(value || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function absoluteUrl(value = '/') {
  try {
    const url = new URL(String(value || '/'), `${env.appUrl}/`);
    return /^https?:$/.test(url.protocol) ? url.toString() : `${env.appUrl}/`;
  } catch {
    return `${env.appUrl}/`;
  }
}

function sameOriginUrl(value, fallback) {
  if (!String(value || '').trim()) return absoluteUrl(fallback);
  try {
    const candidate = new URL(String(value || ''), `${env.appUrl}/`);
    const site = new URL(env.appUrl);
    return candidate.origin === site.origin && /^https?:$/.test(candidate.protocol)
      ? candidate.toString()
      : absoluteUrl(fallback);
  } catch {
    return absoluteUrl(fallback);
  }
}

function activeProductPrice(product = {}) {
  const now = Date.now();
  const offer = product.offer || {};
  const flash = product.flashSale || {};
  if (
    offer.active
    && Number(offer.percent) > 0
    && (!offer.startsAt || new Date(offer.startsAt).getTime() <= now)
    && (!offer.endsAt || new Date(offer.endsAt).getTime() >= now)
  ) {
    return Math.max(0, Math.floor(Number(product.price || 0) * (100 - Number(offer.percent)) / 100));
  }
  if (
    flash.active
    && Number(flash.price) >= 0
    && (!flash.startsAt || new Date(flash.startsAt).getTime() <= now)
    && (!flash.endsAt || new Date(flash.endsAt).getTime() >= now)
  ) return Number(flash.price);
  if (Number(product.discountPrice) >= 0 && Number(product.discountPrice) < Number(product.price || 0)) {
    return Number(product.discountPrice);
  }
  return Number(product.price || 0);
}

function productPriceRange(product = {}) {
  const variants = Array.isArray(product.variants) ? product.variants : [];
  const prices = variants
    .map((variant) => {
      const regular = Number(variant.price || product.price || 0);
      const discounted = Number(variant.discountPrice);
      return discounted >= 0 && discounted < regular ? discounted : regular;
    })
    .filter((price) => Number.isFinite(price) && price >= 0);
  if (!prices.length) prices.push(activeProductPrice(product));
  return { low: Math.min(...prices), high: Math.max(...prices) };
}

function productStock(product = {}) {
  const variants = Array.isArray(product.variants) ? product.variants : [];
  return variants.length
    ? variants.reduce((sum, variant) => sum + Math.max(0, Number(variant.stock || 0)), 0)
    : Math.max(0, Number(product.stock || 0));
}

function pageStructuredData({ templatePath, canonical, title, description, product }) {
  if (product) {
    const range = productPriceRange(product);
    const images = [
      product.thumbnail,
      ...(Array.isArray(product.gallery) ? product.gallery.map((image) => image?.url) : [])
    ].filter(Boolean).map(absoluteUrl).slice(0, 8);
    const productSchema = {
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: cleanText(product.title, 180),
      url: canonical,
      mainEntityOfPage: canonical,
      description,
      sku: cleanText(product.sku || product.productCode, 100),
      image: images,
      category: cleanText(product.category?.title, 120) || undefined,
      brand: cleanText(product.brand?.title || product.brandName, 120)
        ? { '@type': 'Brand', name: cleanText(product.brand?.title || product.brandName, 120) }
        : undefined,
      offers: {
        '@type': range.low === range.high ? 'Offer' : 'AggregateOffer',
        url: canonical,
        priceCurrency: 'IRR',
        ...(range.low === range.high
          ? { price: Math.round(range.low * 10) }
          : { lowPrice: Math.round(range.low * 10), highPrice: Math.round(range.high * 10), offerCount: product.variants?.length || 1 }),
        availability: productStock(product) > 0 ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
        itemCondition: 'https://schema.org/NewCondition',
        seller: { '@type': 'OnlineStore', name: SITE_NAME, url: absoluteUrl('/') }
      }
    };
    if (Number(product.ratingCount) > 0 && Number(product.ratingAverage) > 0) {
      productSchema.aggregateRating = {
        '@type': 'AggregateRating',
        ratingValue: Number(product.ratingAverage),
        reviewCount: Number(product.ratingCount),
        bestRating: 5,
        worstRating: 1
      };
    }
    return [
      productSchema,
      {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'خانه', item: absoluteUrl('/') },
          { '@type': 'ListItem', position: 2, name: 'محصولات', item: absoluteUrl('/products') },
          { '@type': 'ListItem', position: 3, name: cleanText(product.title, 180), item: canonical }
        ]
      }
    ];
  }
  if (templatePath === '/') {
    return [{
      '@context': 'https://schema.org',
      '@type': 'OnlineStore',
      name: SITE_NAME,
      alternateName: SITE_ALTERNATE_NAMES,
      url: absoluteUrl('/'),
      logo: absoluteUrl('/favicon.svg'),
      description,
      inLanguage: 'fa-IR'
    }, {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: SITE_NAME,
      alternateName: SITE_ALTERNATE_NAMES,
      url: absoluteUrl('/'),
      inLanguage: 'fa-IR',
      potentialAction: {
        '@type': 'SearchAction',
        target: `${absoluteUrl('/products')}?search={search_term_string}`,
        'query-input': 'required name=search_term_string'
      }
    }, {
      '@context': 'https://schema.org',
      '@type': 'ItemList',
      name: 'بخش‌های اصلی چویل',
      itemListElement: PUBLIC_SECTIONS.map((section, index) => ({
        '@type': 'ListItem',
        position: index + 1,
        name: section.name,
        url: absoluteUrl(section.path)
      }))
    }];
  }
  const section = PUBLIC_SECTIONS.find((item) => item.path === templatePath);
  const result = [{
    '@context': 'https://schema.org',
    '@type': templatePath === '/contact' ? 'ContactPage' : 'WebPage',
    name: title,
    url: canonical,
    description,
    inLanguage: 'fa-IR',
    isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: absoluteUrl('/') }
  }];
  if (section) {
    result.push({
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'خانه', item: absoluteUrl('/') },
        { '@type': 'ListItem', position: 2, name: section.name, item: canonical }
      ]
    });
  }
  return result;
}

function buildSeo({ normalizedPath, templatePath, page, product = null }) {
  const productPath = product?.slug ? `/product/${encodeURIComponent(product.slug)}` : '/product';
  const canonical = product
    ? absoluteUrl(productPath)
    : absoluteUrl(normalizedPath === '/' ? '/' : normalizedPath);
  const title = product
    ? cleanText(product.seoTitle || `خرید ${product.title} | فروشگاه اینترنتی عطر چویل`, 180)
    : cleanText(page.title, 180);
  const description = product
    ? cleanText(product.seoDescription || product.shortDescription || product.description || `مشاهده قیمت، موجودی و مشخصات ${product.title} در فروشگاه چویل.`, 155)
    : cleanText(page.description, 155);
  const image = product?.thumbnail ? absoluteUrl(product.thumbnail) : '';
  const indexable = product
    ? true
    : INDEXABLE_PATHS.has(templatePath) && !PRIVATE_PATHS.has(templatePath) && templatePath !== '/product';
  const structuredData = indexable ? pageStructuredData({ templatePath, canonical, title, description, product }) : [];
  const range = product ? productPriceRange(product) : null;
  return { canonical, title, description, image, indexable, structuredData, type: product ? 'product' : 'website', range };
}

function renderSeoHead(seo) {
  const tags = [
    `<meta name="description" content="${escapeHtml(seo.description)}">`,
    `<meta name="robots" content="${seo.indexable ? 'index,follow,max-image-preview:large,max-snippet:-1,max-video-preview:-1' : 'noindex,nofollow,noarchive'}">`,
    `<link rel="canonical" href="${escapeHtml(seo.canonical)}">`,
    `<link rel="alternate" hreflang="fa-IR" href="${escapeHtml(seo.canonical)}">`,
    `<link rel="alternate" hreflang="x-default" href="${escapeHtml(seo.canonical)}">`,
    `<meta property="og:locale" content="fa_IR">`,
    `<meta property="og:site_name" content="${SITE_NAME}">`,
    `<meta property="og:type" content="${seo.type}">`,
    `<meta property="og:title" content="${escapeHtml(seo.title)}">`,
    `<meta property="og:description" content="${escapeHtml(seo.description)}">`,
    `<meta property="og:url" content="${escapeHtml(seo.canonical)}">`,
    '<meta name="twitter:card" content="summary_large_image">',
    `<meta name="twitter:title" content="${escapeHtml(seo.title)}">`,
    `<meta name="twitter:description" content="${escapeHtml(seo.description)}">`
  ];
  if (seo.image) {
    // The social tags have to stay absolute for crawlers. The preload must not:
    // it has to resolve on whatever origin is actually serving the page, or it
    // warms a URL the <img> never requests -- and is refused outright by
    // img-src 'self' anywhere but the canonical host.
    let preloadHref = seo.image;
    try {
      const image = new URL(seo.image);
      if (image.origin === new URL(env.appUrl).origin) preloadHref = image.pathname + image.search;
    } catch { /* leave the value as-is if it will not parse */ }
    tags.push(
      `<meta property="og:image" content="${escapeHtml(seo.image)}">`,
      `<meta property="og:image:alt" content="${escapeHtml(seo.title)}">`,
      `<meta name="twitter:image" content="${escapeHtml(seo.image)}">`,
      `<link rel="preload" as="image" fetchpriority="high" href="${escapeHtml(preloadHref)}">`
    );
  }
  if (seo.type === 'product' && seo.range) {
    tags.push(
      `<meta property="product:price:amount" content="${Math.round(seo.range.low * 10)}">`,
      '<meta property="product:price:currency" content="IRR">'
    );
  }
  for (const item of seo.structuredData) {
    tags.push(`<script type="application/ld+json">${JSON.stringify(item).replace(/</g, '\\u003c')}</script>`);
  }
  return tags.join('\n  ');
}

function isIndexablePath(pathname = '') {
  const normalized = String(pathname || '/').replace(/\/$/, '') || '/';
  return INDEXABLE_PATHS.has(normalized) && !PRIVATE_PATHS.has(normalized);
}

function robotsTxt() {
  return [
    'User-agent: *',
    'Allow: /',
    'Disallow: /chavil-control',
    'Disallow: /admin',
    'Disallow: /cart',
    'Disallow: /checkout',
    'Disallow: /profile',
    'Disallow: /api/',
    'Disallow: /user-panel',
    'Disallow: /security',
    'Disallow: /invoice',
    'Disallow: /tracking',
    'Disallow: /payment-result',
    'Disallow: /analytics.html',
    'Disallow: /utm-builder.html',
    `Sitemap: ${absoluteUrl('/sitemap.xml')}`,
    `Host: ${new URL(env.appUrl).host}`,
    ''
  ].join('\n');
}

function sitemapXml(products = [], categories = []) {
  const staticEntries = [
    ['/', '1.0', 'daily'],
    ['/products', '0.9', 'daily'],
    ['/contact', '0.5', 'monthly'],
    ['/terms', '0.3', 'monthly']
  ].map(([path, priority, frequency]) => ({ loc: absoluteUrl(path), priority, frequency }));
  const categoryEntries = (Array.isArray(categories) ? categories : [])
    .filter((category) => category?._id)
    .map((category) => ({
      loc: absoluteUrl(`/products?category=${encodeURIComponent(String(category._id))}`),
      priority: '0.7',
      frequency: 'weekly',
      lastmod: category.updatedAt ? new Date(category.updatedAt).toISOString() : ''
    }));
  const productEntries = (Array.isArray(products) ? products : [])
    .filter((product) => product?.slug)
    .map((product) => ({
      loc: absoluteUrl(`/product/${encodeURIComponent(product.slug)}`),
      priority: '0.8',
      frequency: 'weekly',
      lastmod: product.updatedAt ? new Date(product.updatedAt).toISOString() : '',
      images: [
        product.thumbnail,
        ...(Array.isArray(product.gallery) ? product.gallery.map((image) => image?.url) : [])
      ].filter(Boolean).slice(0, 8).map((image) => ({
        loc: absoluteUrl(image),
        title: cleanText(product.title, 180)
      }))
    }));
  const entries = [...staticEntries, ...categoryEntries, ...productEntries];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${entries.map((entry) => `  <url>
    <loc>${escapeXml(entry.loc)}</loc>
    ${entry.lastmod ? `<lastmod>${escapeXml(entry.lastmod)}</lastmod>\n    ` : ''}${(entry.images || []).map((image) => `<image:image><image:loc>${escapeXml(image.loc)}</image:loc>${image.title ? `<image:title>${escapeXml(image.title)}</image:title>` : ''}</image:image>`).join('')}${entry.images?.length ? '\n    ' : ''}<changefreq>${entry.frequency}</changefreq>
    <priority>${entry.priority}</priority>
  </url>`).join('\n')}
</urlset>`;
}

module.exports = {
  absoluteUrl,
  buildSeo,
  cleanText,
  escapeHtml,
  isIndexablePath,
  productPriceRange,
  productStock,
  renderSeoHead,
  robotsTxt,
  sitemapXml
};
