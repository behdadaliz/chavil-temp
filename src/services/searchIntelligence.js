const synonymGroups = [
  ['موبایل', 'گوشی', 'تلفن همراه'],
  ['هدفون', 'هندزفری', 'ایرفون'],
  ['عطر', 'ادکلن', 'پرفیوم'],
  ['لپ تاپ', 'لپتاپ', 'نوت بوک', 'نوتبوک'],
  ['کفش', 'کتانی', 'اسنیکر'],
  ['کیف', 'کوله', 'کوله پشتی'],
  ['ساعت هوشمند', 'اسمارت واچ'],
  ['تخفیف', 'حراج', 'آفر']
];

function normalizePersian(value = '') {
  return String(value)
    .toLowerCase()
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[ۀة]/g, 'ه')
    .replace(/[أإٱ]/g, 'ا')
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .replace(/[\s‌_-]+/g, ' ')
    .trim();
}

function searchAlternatives(query) {
  const normalized = normalizePersian(query);
  const values = new Set([String(query).trim(), normalized]);
  for (const group of synonymGroups) {
    if (group.some((item) => normalized.includes(normalizePersian(item)))) group.forEach((item) => values.add(item));
  }
  return [...values].filter(Boolean).slice(0, 12);
}

function levenshtein(a, b) {
  const left = normalizePersian(a);
  const right = normalizePersian(b);
  const row = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    let previous = row[0];
    row[0] = i;
    for (let j = 1; j <= right.length; j += 1) {
      const current = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (left[i - 1] === right[j - 1] ? 0 : 1));
      previous = current;
    }
  }
  return row[right.length];
}

function closestProducts(products, query, limit = 12) {
  const needle = normalizePersian(query);
  if (needle.length < 3) return [];
  return products.map((product) => {
    const candidates = [product.title, ...(product.tags || []), product.brandName].filter(Boolean).flatMap((value) => normalizePersian(value).split(' '));
    const distance = Math.min(...candidates.map((value) => levenshtein(needle, value)), levenshtein(needle, product.title));
    return { product, distance };
  }).filter((item) => item.distance <= Math.max(2, Math.floor(needle.length * .3)))
    .sort((a, b) => a.distance - b.distance || Number(b.product.soldCount || 0) - Number(a.product.soldCount || 0))
    .slice(0, limit)
    .map((item) => item.product);
}

module.exports = { normalizePersian, searchAlternatives, closestProducts };
