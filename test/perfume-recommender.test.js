const test = require('node:test');
const assert = require('node:assert/strict');
const {
  finderFilterFields,
  resolveFinderSelection,
  matchesFinderSelection,
  rankPerfumes,
  buildGiftBundle,
  scorePerfume,
  FINDER_PRIORITIES
} = require('../src/services/perfumeRecommender');
const { visibleCategoryTree } = require('../src/services/categoryTree');
const { renderPerfumeRecommendations } = require('../src/services/frontendRenderer');

/**
 * A category tree with every shape the finder has to cope with:
 *   جنسیت   -> two leaf children            (becomes a field)
 *   حجم     -> two leaf children            (becomes a field)
 *   برند    -> no children                  (must NOT become a field)
 *   بایگانی -> hidden, with children        (must never appear)
 *   حذف‌شده  -> soft-deleted, with children   (must never appear)
 *   نوع     -> child with its own children  (flattened to its leaves)
 */
const CATEGORIES = [
  { _id: 'gender', title: 'جنسیت', parent: null, order: 1, visible: true },
  { _id: 'women', title: 'زنانه', parent: 'gender', order: 1, visible: true },
  { _id: 'men', title: 'مردانه', parent: 'gender', order: 2, visible: true },

  { _id: 'size', title: 'حجم', parent: null, order: 2, visible: true },
  { _id: 'size50', title: '۵۰ میلی‌لیتر', parent: 'size', order: 1, visible: true },
  { _id: 'size100', title: '۱۰۰ میلی‌لیتر', parent: 'size', order: 2, visible: true },

  { _id: 'brand', title: 'برند', parent: null, order: 3, visible: true },

  { _id: 'archive', title: 'بایگانی', parent: null, order: 4, visible: false },
  { _id: 'archived-child', title: 'قدیمی', parent: 'archive', order: 1, visible: true },

  { _id: 'dropped', title: 'حذف‌شده', parent: null, order: 5, visible: true, deletedAt: new Date() },
  { _id: 'dropped-child', title: 'زیرمجموعه حذف‌شده', parent: 'dropped', order: 1, visible: true },

  { _id: 'type', title: 'نوع', parent: null, order: 6, visible: true },
  { _id: 'edp', title: 'ادوپرفیوم', parent: 'type', order: 1, visible: true },
  { _id: 'edp-day', title: 'روزانه', parent: 'edp', order: 1, visible: true },
  { _id: 'edp-night', title: 'مجلسی', parent: 'edp', order: 2, visible: true }
];

const visible = () => visibleCategoryTree(CATEGORIES);
const price = (product) => (product.discountPrice && product.discountPrice < product.price ? product.discountPrice : product.price);

const product = (id, categories, overrides = {}) => ({
  _id: id, title: id, price: 1000000, stock: 5, categories, ...overrides
});

// ---------------------------------------------------------------- fields

test('برای هر دسته اصلی دارای زیرمجموعه یک فیلتر ساخته می‌شود', () => {
  const fields = finderFilterFields(visible());
  const titles = fields.map((field) => field.title);

  assert.deepEqual(titles, ['جنسیت', 'حجم', 'نوع'], 'ordered by the category order field');

  const gender = fields.find((field) => field.id === 'gender');
  assert.deepEqual(gender.options.map((option) => option.title), ['زنانه', 'مردانه']);
  assert.deepEqual(gender.options.map((option) => option.id), ['women', 'men']);
});

test('دسته اصلی بدون زیرمجموعه فیلتری نمی‌سازد', () => {
  const fields = finderFilterFields(visible());
  assert.equal(fields.some((field) => field.id === 'brand'), false, 'a root with no children is not a question');
});

test('دسته‌های پنهان یا حذف‌شده هرگز در فیلترها دیده نمی‌شوند', () => {
  const fields = finderFilterFields(visible());
  const everyId = fields.flatMap((field) => [field.id, ...field.options.map((option) => option.id)]);
  for (const hidden of ['archive', 'archived-child', 'dropped', 'dropped-child']) {
    assert.equal(everyId.includes(hidden), false, `${hidden} must not reach the finder`);
  }
});

test('شاخه چندسطحی تا برگ‌ها ساده می‌شود', () => {
  const fields = finderFilterFields(visible());
  const type = fields.find((field) => field.id === 'type');
  // The middle level (ادوپرفیوم) is not offered; its leaves are.
  assert.deepEqual(type.options.map((option) => option.id), ['edp-day', 'edp-night']);
  assert.equal(type.options.some((option) => option.id === 'edp'), false);
});

test('عنوان‌های تکراری در یک شاخه با مسیرشان از هم جدا می‌شوند', () => {
  const duplicated = [
    { _id: 'root', title: 'برند', parent: null, visible: true },
    { _id: 'a', title: 'دیور', parent: 'root', order: 1, visible: true },
    { _id: 'b', title: 'شنل', parent: 'root', order: 2, visible: true },
    { _id: 'a100', title: '۱۰۰ میلی‌لیتر', parent: 'a', visible: true },
    { _id: 'b100', title: '۱۰۰ میلی‌لیتر', parent: 'b', visible: true }
  ];
  const [field] = finderFilterFields(visibleCategoryTree(duplicated));
  const labels = field.options.map((option) => option.label);
  assert.deepEqual(labels, ['دیور / ۱۰۰ میلی‌لیتر', 'شنل / ۱۰۰ میلی‌لیتر']);
  assert.equal(new Set(labels).size, 2, 'the two same-named leaves stay distinguishable');
});

test('هیچ نام دسته‌ای در کد ثابت نشده است', () => {
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'src/services/perfumeRecommender.js'), 'utf8');
  // Renaming a category in the admin panel must be enough; nothing in the
  // service may name one. (Persian text in comments is fine, category names
  // used as logic are not.)
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(code, /جنسیت|زنانه|مردانه|یونیسکس|بهار|تابستان|پاییز|زمستان|چوبی|گلی|مرکبات/);

  // A tree using entirely different names produces entirely different fields.
  const renamed = [
    { _id: 'r', title: 'اندازه بسته', parent: null, visible: true },
    { _id: 'r1', title: 'کوچک', parent: 'r', visible: true }
  ];
  const [field] = finderFilterFields(visibleCategoryTree(renamed));
  assert.equal(field.title, 'اندازه بسته');
  assert.deepEqual(field.options.map((option) => option.title), ['کوچک']);
});

test('دسته‌ای که والدش حذف شده باشد به عنوان ریشه دیده می‌شود و گم نمی‌شود', () => {
  // categoryPath stops at a missing parent, so visibleCategoryTree keeps the
  // orphan. It has to surface somewhere rather than vanish.
  const orphaned = [
    { _id: 'lost', title: 'بدون والد', parent: 'gone-forever', visible: true },
    { _id: 'lost-child', title: 'زیرمجموعه', parent: 'lost', visible: true }
  ];
  const [field] = finderFilterFields(visibleCategoryTree(orphaned));
  assert.equal(field.title, 'بدون والد');
  assert.deepEqual(field.options.map((option) => option.id), ['lost-child']);
});

test('درخت دسته خالی هیچ فیلتری نمی‌سازد', () => {
  assert.deepEqual(finderFilterFields([]), []);
  assert.deepEqual(finderFilterFields(visibleCategoryTree([])), []);
});

// -------------------------------------------------------------- selection

test('انتخاب نامعتبر یا خارج از شاخه نادیده گرفته می‌شود', () => {
  const categories = visible();
  // An id that is not in the tree at all.
  assert.deepEqual(resolveFinderSelection(categories, { gender: ['does-not-exist'] }), []);
  // A real id, but submitted under a root it does not belong to: the body does
  // not get to redraw the tree.
  assert.deepEqual(resolveFinderSelection(categories, { gender: ['size100'] }), []);
  // A root that is not in the tree.
  assert.deepEqual(resolveFinderSelection(categories, { archive: ['archived-child'] }), []);
});

test('انتخاب یک شاخه، زیرمجموعه‌های آن را هم در بر می‌گیرد', () => {
  const groups = resolveFinderSelection(visible(), { type: ['edp'] });
  assert.equal(groups.length, 1);
  // A product filed on a deeper category still belongs to the chosen branch.
  assert.equal(matchesFinderSelection(product('p', ['edp-night']), groups), true);
});

// --------------------------------------------------------------- matching

test('در یک فیلتر، هر کدام از گزینه‌ها کافی است (OR)', () => {
  const groups = resolveFinderSelection(visible(), { gender: ['women', 'men'] });
  assert.equal(matchesFinderSelection(product('w', ['women']), groups), true);
  assert.equal(matchesFinderSelection(product('m', ['men']), groups), true);
  assert.equal(matchesFinderSelection(product('x', ['size50']), groups), false);
});

test('بین فیلترهای مختلف، همه باید برقرار باشند (AND)', () => {
  const groups = resolveFinderSelection(visible(), { gender: ['men'], size: ['size100'] });
  assert.equal(groups.length, 2);
  assert.equal(matchesFinderSelection(product('both', ['men', 'size100']), groups), true, 'satisfies both fields');
  assert.equal(matchesFinderSelection(product('gender-only', ['men']), groups), false, 'one field is not enough');
  assert.equal(matchesFinderSelection(product('size-only', ['size100']), groups), false);
  assert.equal(matchesFinderSelection(product('wrong', ['women', 'size50']), groups), false);
});

test('محصول بدون دسته‌بندی با انتخاب دسته‌ای مطابقت نمی‌کند', () => {
  const groups = resolveFinderSelection(visible(), { gender: ['men'] });
  assert.equal(matchesFinderSelection({ _id: 'bare' }, groups), false);
  // ...but with no selection at all, nothing is being asked of it.
  assert.equal(matchesFinderSelection({ _id: 'bare' }, []), true);
});

test('فیلد دسته‌بندی از ستون category محصول هم خوانده می‌شود', () => {
  const groups = resolveFinderSelection(visible(), { gender: ['men'] });
  assert.equal(matchesFinderSelection({ _id: 'p', category: 'men' }, groups), true);
  assert.equal(matchesFinderSelection({ _id: 'p', category: { _id: 'men' } }, groups), true);
});

// ----------------------------------------------------------------- budget

test('بودجه سقف است و محصول گران‌تر حذف می‌شود، نه اینکه امتیاز کمتری بگیرد', () => {
  const cheap = product('cheap', ['men'], { price: 800000 });
  const dear = product('dear', ['men'], { price: 3000000 });
  const groups = resolveFinderSelection(visible(), { gender: ['men'] });

  const ranked = rankPerfumes([cheap, dear], { budget: 1000000 }, price, 8, { selectionGroups: groups });
  assert.deepEqual(ranked.map((item) => item.product._id), ['cheap']);

  // Without a budget both stay.
  assert.equal(rankPerfumes([cheap, dear], {}, price, 8, { selectionGroups: groups }).length, 2);
});

test('قیمت تخفیف‌خورده مبنای بودجه است', () => {
  const discounted = product('discounted', ['men'], { price: 3000000, discountPrice: 900000 });
  const ranked = rankPerfumes([discounted], { budget: 1000000 }, price, 8);
  assert.equal(ranked.length, 1, 'listed above budget but discounted below it');
});

// ------------------------------------------------------------ empty result

test('وقتی چیزی پیدا نشود، نتیجه خالی می‌ماند و جایگزین نمی‌شود', () => {
  const groups = resolveFinderSelection(visible(), { gender: ['women'] });
  const onlyMen = [product('m1', ['men']), product('m2', ['men'])];

  const ranked = rankPerfumes(onlyMen, { budget: 5000000 }, price, 8, { selectionGroups: groups });
  assert.deepEqual(ranked, [], 'no consolation products are returned');

  // And the same when the budget is what excludes everything.
  const tooDear = rankPerfumes([product('m', ['men'], { price: 9000000 })], { budget: 100000 }, price, 8);
  assert.deepEqual(tooDear, []);
});

test('پیام خالی بودن نتیجه صریح است', () => {
  const html = renderPerfumeRecommendations([]);
  assert.match(html, /محصولی پیدا نشد/);
  assert.match(html, /معیارها را تغییر دهید/);

  const client = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'src/client/680f87f2ec7473c2.js'), 'utf8');
  assert.match(client, /if \(!result\.items\?\.length\)/, 'the client branches on an empty result');
  assert.match(client, /data-finder-edit>تغییر معیارها/);
});

// --------------------------------------------------------------- gift pack

test('پک هدیه داخل بودجه ساخته می‌شود و از محصولات فیلترشده می‌آید', () => {
  const groups = resolveFinderSelection(visible(), { gender: ['men'] });
  const pool = [
    product('a', ['men'], { price: 400000 }),
    product('b', ['men'], { price: 350000 }),
    product('c', ['men'], { price: 300000 }),
    product('d', ['women'], { price: 100000 })
  ];
  // 400k + 350k + 300k = 1,050,000, so all three fit here and the pack fills to
  // its three-item cap.
  const ranked = rankPerfumes(pool, { budget: 1100000 }, price, 12, { selectionGroups: groups });
  const bundle = buildGiftBundle(ranked, 1100000, price);

  assert.equal(bundle.matches.length, 3);
  assert.equal(bundle.total, 1050000);
  assert.ok(bundle.total <= 1100000, `total ${bundle.total} must fit the budget`);
  assert.equal(bundle.matches.some((item) => item.product._id === 'd'), false, 'the women-only product was filtered out before the pack');

  // Drop the ceiling below the sum of three and the pack takes only what fits,
  // rather than overshooting to reach its cap.
  const tight = buildGiftBundle(rankPerfumes(pool, { budget: 1000000 }, price, 12, { selectionGroups: groups }), 1000000, price);
  assert.equal(tight.matches.length, 2);
  assert.ok(tight.total <= 1000000);
});

test('اگر با بودجه دست‌کم دو محصول جور نشود، پکی ساخته نمی‌شود', () => {
  const ranked = rankPerfumes([product('a', ['men'], { price: 900000 })], { budget: 1000000 }, price, 12);
  const bundle = buildGiftBundle(ranked, 1000000, price);
  assert.deepEqual(bundle.matches, [], 'one product is not a pack');
  assert.equal(bundle.total, 0);
});

test('پک هدیه بدون بودجه ساخته نمی‌شود', () => {
  const ranked = rankPerfumes([product('a', ['men']), product('b', ['men'])], {}, price, 12);
  assert.deepEqual(buildGiftBundle(ranked, 0, price).matches, []);
});

// ---------------------------------------------------------------- priority

test('اولویت همان مکانیزم قبلی را روی داده‌های واقعی نگه می‌دارد', () => {
  assert.deepEqual([...FINDER_PRIORITIES], ['value', 'quality', 'popular']);

  const rated = product('rated', ['men'], { ratingAverage: 4.8, soldCount: 1 });
  const sold = product('sold', ['men'], { ratingAverage: 1, soldCount: 5000 });

  const byQuality = rankPerfumes([sold, rated], { priority: 'quality' }, price, 8);
  assert.equal(byQuality[0].product._id, 'rated');

  const byPopular = rankPerfumes([rated, sold], { priority: 'popular' }, price, 8);
  assert.equal(byPopular[0].product._id, 'sold');

  const discounted = product('deal', ['men'], { price: 1000000, discountPrice: 600000 });
  const full = product('full', ['men'], { price: 1000000 });
  const byValue = rankPerfumes([full, discounted], { priority: 'value' }, price, 8);
  assert.equal(byValue[0].product._id, 'deal');
});

test('اولویت نامعتبر به حالت پیش‌فرض برمی‌گردد و خطا نمی‌دهد', () => {
  const match = scorePerfume(product('p', ['men']), { priority: 'longevity' }, price);
  assert.ok(match.score > 0);
  assert.ok(Array.isArray(match.reasons));
});

test('سیستم کلیدواژه‌ای قدیمی کاملاً حذف شده است', () => {
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'src/services/perfumeRecommender.js'), 'utf8');
  for (const gone of ['dimensions', 'specificationKeys', 'dimensionText', 'hasRecognizedDimension', 'selectedTerms', 'includesTerm', 'noteTokens', 'avoidNotes']) {
    assert.equal(source.includes(gone), false, `${gone} must be gone`);
  }
});

test('فیلد بودجه هر عددی را می‌پذیرد', () => {
  const client = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'src/client/680f87f2ec7473c2.js'), 'utf8');
  const budgetInput = client.match(/<input id="finderBudget"[^>]*>/)[0];
  // step="10000" made the browser reject any budget that was not a multiple of
  // ten thousand, and a submit blocked by native validation shows nothing but a
  // tooltip -- the form looked broken. Any whole toman amount must be valid.
  assert.doesNotMatch(budgetInput, /step=/);
  assert.match(budgetInput, /min="0"/);
  assert.match(budgetInput, /inputmode="numeric"/);
});
