const {
  categoryId,
  parentId,
  buildCategoryIndex,
  categoryPath,
  descendantIds
} = require('./categoryTree');

/**
 * The product finder.
 *
 * It used to guess at a product's character by matching keyword lists
 * (audience / family / season / occasion / performance) against its title,
 * description, tags and specification rows. Those specification fields no
 * longer exist in the admin product form, so that matching was reading data
 * that is not reliably there any more -- it scored on whatever happened to
 * appear in free text.
 *
 * What replaces it is structural. The filter fields are generated from the
 * store's real category tree, and a product matches because it actually belongs
 * to the selected branch, not because a word appeared somewhere in its copy.
 * Nothing here hardcodes a category name: rename or restructure the tree in the
 * admin panel and the finder follows on the next request.
 *
 * Three things are deliberately NOT category-derived, and are unchanged in
 * spirit: the budget ceiling, the ranking priority, and the gift-pack builder.
 */

/* ------------------------------------------------------------------ fields */

/**
 * Is this row a top of the tree?
 *
 * A row with no parent, obviously. Also a row whose parent is not in the set we
 * were handed: visibleCategoryTree() keeps a row whose own path is visible, and
 * categoryPath() stops walking when a parent document is missing, so a category
 * orphaned by a hard-deleted parent survives that filter. Treating it as a root
 * surfaces it; the alternative is that it silently disappears from the finder.
 */
function isRootCategory(index, row) {
  const parent = parentId(row);
  return !parent || !index.byId.has(parent);
}

/** Every leaf at or under `row` -- the options a root branch offers. */
function leavesUnder(index, row) {
  const leaves = [];
  const seen = new Set();
  const walk = (node) => {
    const id = categoryId(node);
    if (!id || seen.has(id)) return;
    seen.add(id);
    const children = index.childrenByParent.get(id) || [];
    if (!children.length) {
      leaves.push(node);
      return;
    }
    for (const child of children) walk(child);
  };
  walk(row);
  return leaves;
}

/**
 * Build one finder filter field per root category that has children.
 *
 * Field title is the root's own title; the options are the leaf titles beneath
 * it. The tree is flattened to leaves rather than offering nested selection,
 * because the finder is a short guided flow and not a category browser -- a
 * customer picking "مردانه" should not first have to pick its parent.
 *
 * A root with no children produces no field: a single category with nothing
 * under it is not a choice, and rendering it as a one-option question is noise.
 *
 * @param {Array} categories rows that are already visible and not deleted
 *   (pass the output of visibleCategoryTree)
 */
function finderFilterFields(categories = []) {
  const index = buildCategoryIndex(categories);
  const roots = index.rows
    .filter((row) => isRootCategory(index, row))
    .sort((a, b) => Number(a.order || 0) - Number(b.order || 0)
      || String(a.title || '').localeCompare(String(b.title || ''), 'fa'));

  const fields = [];
  for (const root of roots) {
    const children = index.childrenByParent.get(categoryId(root)) || [];
    if (!children.length) continue;

    const leaves = leavesUnder(index, root);
    if (!leaves.length) continue;

    // Two leaves in different branches of the same root can share a title
    // ("۱۰۰ میلی‌لیتر" under two brands, say). Where that happens the option is
    // qualified by the branch it sits in, so the two are told apart.
    const titleCounts = new Map();
    for (const leaf of leaves) {
      const title = String(leaf.title || '').trim();
      titleCounts.set(title, (titleCounts.get(title) || 0) + 1);
    }

    const options = leaves.map((leaf) => {
      const title = String(leaf.title || '').trim();
      const path = categoryPath(index, leaf)
        .slice(1, -1)
        .map((row) => String(row.title || '').trim())
        .filter(Boolean);
      const ambiguous = (titleCounts.get(title) || 0) > 1 && path.length;
      return {
        id: categoryId(leaf),
        title,
        label: ambiguous ? `${path.join(' / ')} / ${title}` : title
      };
    }).filter((option) => option.id && option.title);

    if (!options.length) continue;
    fields.push({ id: categoryId(root), title: String(root.title || '').trim(), options });
  }
  return fields;
}

/* ----------------------------------------------------------------- matching */

/** The category ids a product is actually filed under. */
function productCategoryIds(product = {}) {
  return [product.category, ...(Array.isArray(product.categories) ? product.categories : [])]
    .map(categoryId)
    .filter(Boolean);
}

/**
 * Turn the raw selection into one allowed-id set per field.
 *
 * `selection` is { rootCategoryId: [selectedCategoryId, ...] }. Ids that are
 * not in the category tree, and ids that do not belong to the root they were
 * submitted under, are dropped -- the request body is not trusted to describe
 * the tree correctly.
 */
function resolveFinderSelection(categories = [], selection = {}) {
  const index = buildCategoryIndex(categories);
  const groups = [];
  for (const [rootKey, rawValues] of Object.entries(selection || {})) {
    const rootId = String(rootKey || '');
    if (!index.byId.has(rootId)) continue;
    const values = (Array.isArray(rawValues) ? rawValues : [rawValues])
      .map((value) => String(value || ''))
      .filter((value) => {
        if (!index.byId.has(value)) return false;
        // The chosen category has to live under the root it arrived with.
        return categoryPath(index, value).some((row) => categoryId(row) === rootId);
      });
    if (!values.length) continue;
    // Selecting a branch means selecting everything beneath it, so a product
    // filed one level deeper than the option still matches.
    groups.push({ rootId, allowed: new Set(descendantIds(index.rows, values, { includeSelf: true })) });
  }
  return groups;
}

/**
 * Does this product satisfy the whole selection?
 *
 * OR inside one field: picking "زنانه" and "مردانه" under "جنسیت" means either
 * is acceptable. AND across fields: picking a "جنسیت" option and a "حجم" option
 * means the product must satisfy both. That is how faceted category filtering
 * normally behaves, and it is what makes adding a second field narrow the
 * result rather than widen it.
 */
function matchesFinderSelection(product, groups = []) {
  if (!groups.length) return true;
  const owned = productCategoryIds(product);
  if (!owned.length) return false;
  return groups.every((group) => owned.some((id) => group.allowed.has(id)));
}

/* ------------------------------------------------------- budget and ranking */

/**
 * How well a price sits under the ceiling. Unchanged from the previous
 * implementation: at or just under budget scores best, and the score falls away
 * above it rather than dropping to zero at the boundary.
 */
function priceFit(price, budget) {
  if (!budget) return 1;
  if (price <= budget) return Math.max(.55, 1 - ((budget - price) / budget) * .35);
  return Math.max(0, 1 - ((price - budget) / budget) * 2.5);
}

/**
 * The priority weighting, preserved.
 *
 * The previous implementation also offered a "ماندگاری و پخش" priority, which
 * scored by looking for words like "قوی" in the product text. That was part of
 * the keyword system and there is no field behind it any more, so it is gone
 * rather than kept as an option that would score every product identically.
 * The three that remain each read a real stored number.
 */
const FINDER_PRIORITIES = Object.freeze(['value', 'quality', 'popular']);

function priorityScore(product, priority, price) {
  if (priority === 'quality') {
    const rating = Number(product.ratingAverage || 0);
    return {
      earned: Math.min(12, rating / 5 * 12),
      reason: rating >= 4 ? 'امتیاز خریداران بالا' : ''
    };
  }
  if (priority === 'popular') {
    const sold = Number(product.soldCount || 0);
    return {
      earned: Math.min(12, Math.log10(sold + 1) * 5),
      reason: sold > 0 ? 'فروش ثبت‌شده بهتر' : ''
    };
  }
  const discounted = price < Number(product.price || price);
  return { earned: discounted ? 12 : 6, reason: discounted ? 'تخفیف فعال' : '' };
}

/**
 * Score one product against the budget and the chosen priority.
 *
 * Category selection is not scored here: it is a hard filter applied before
 * ranking, so everything reaching this function already belongs to the selected
 * branches. Scoring it again would only blur the ordering.
 */
function scorePerfume(product, answers = {}, activePrice = (item) => item.price) {
  const price = Number(activePrice(product) || 0);
  const budget = Math.max(0, Number(answers.budget || 0));
  const priority = FINDER_PRIORITIES.includes(String(answers.priority)) ? String(answers.priority) : 'value';
  const reasons = [];
  let earned = 0;
  let possible = 0;

  if (budget) {
    possible += 22;
    earned += 22 * priceFit(price, budget);
    if (price <= budget) reasons.push('داخل بودجه شما');
  }

  possible += 12;
  const priorityResult = priorityScore(product, priority, price);
  earned += priorityResult.earned;
  if (priorityResult.reason) reasons.push(priorityResult.reason);

  const ratio = possible ? earned / possible : 0;
  let score = Math.round(34 + ratio * 61);
  if (budget && price > budget) score -= Math.min(24, Math.round(((price - budget) / budget) * 30));
  score = Math.max(1, Math.min(99, score));

  return { score, price, reasons: reasons.slice(0, 4) };
}

/**
 * Filter structurally, then rank.
 *
 * There is deliberately no fallback: if the selection and the budget leave
 * nothing, this returns nothing. The previous version widened the result when
 * the strict set came back empty, which meant a customer asking for a men's
 * fragrance under two million could be shown neither.
 */
function rankPerfumes(products = [], answers = {}, activePrice = (item) => item.price, limit = 8, { selectionGroups = [] } = {}) {
  const budget = Math.max(0, Number(answers.budget || 0));
  return products
    .filter((product) => matchesFinderSelection(product, selectionGroups))
    // The budget is a ceiling, not a preference: over it is out.
    .filter((product) => !budget || Number(activePrice(product) || 0) <= budget)
    .map((product) => ({ product, match: scorePerfume(product, answers, activePrice) }))
    .sort((a, b) => b.match.score - a.match.score
      || Number(b.product.ratingAverage || 0) - Number(a.product.ratingAverage || 0)
      || Number(b.product.soldCount || 0) - Number(a.product.soldCount || 0))
    .slice(0, limit);
}

/**
 * Assemble a gift pack that fits inside the budget.
 *
 * Kept as it was: walk the ranked list, take what still fits, stop at three,
 * and treat fewer than two as no pack at all -- one product is not a pack. It
 * now runs over the category-filtered list, so a pack only ever contains
 * products the customer's filters actually asked for.
 */
function buildGiftBundle(ranked = [], budget = 0, activePrice = (item) => item.price, { maxItems = 3, minItems = 2 } = {}) {
  if (!budget || budget <= 0) return { matches: [], total: 0 };
  const matches = [];
  let total = 0;
  for (const entry of ranked) {
    const price = Number(activePrice(entry.product) || 0);
    if (!price || total + price > budget) continue;
    matches.push(entry);
    total += price;
    if (matches.length >= maxItems) break;
  }
  if (matches.length < minItems) return { matches: [], total: 0 };
  return { matches, total };
}

module.exports = {
  finderFilterFields,
  resolveFinderSelection,
  matchesFinderSelection,
  productCategoryIds,
  priceFit,
  scorePerfume,
  rankPerfumes,
  buildGiftBundle,
  FINDER_PRIORITIES
};
