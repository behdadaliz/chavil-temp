function categoryId(value) {
  if (!value) return '';
  if (typeof value === 'object' && value._id) return String(value._id);
  return String(value);
}

function parentId(category) {
  return categoryId(category?.parent);
}

function plainCategory(category) {
  return typeof category?.toObject === 'function' ? category.toObject() : { ...category };
}

function buildCategoryIndex(categories = []) {
  const rows = categories.map(plainCategory);
  const byId = new Map(rows.map((row) => [categoryId(row), row]));
  const childrenByParent = new Map();
  for (const row of rows) {
    const key = parentId(row);
    if (!childrenByParent.has(key)) childrenByParent.set(key, []);
    childrenByParent.get(key).push(row);
  }
  for (const children of childrenByParent.values()) {
    children.sort((a, b) => Number(a.order || 0) - Number(b.order || 0) || String(a.title || '').localeCompare(String(b.title || ''), 'fa'));
  }
  return { rows, byId, childrenByParent };
}

function categoryPath(index, value) {
  const path = [];
  const visited = new Set();
  let current = index.byId.get(categoryId(value));
  while (current) {
    const id = categoryId(current);
    if (!id || visited.has(id)) break;
    visited.add(id);
    path.unshift(current);
    current = index.byId.get(parentId(current));
  }
  return path;
}

function ancestorIds(categories, values = []) {
  const index = buildCategoryIndex(categories);
  const result = new Set();
  for (const value of values) {
    for (const row of categoryPath(index, value).slice(0, -1)) result.add(categoryId(row));
  }
  return [...result];
}

function descendantIds(categories, values = [], { includeSelf = true } = {}) {
  const index = buildCategoryIndex(categories);
  const result = new Set();
  const queue = values.map(categoryId).filter(Boolean);
  while (queue.length) {
    const id = queue.shift();
    if (result.has(id)) continue;
    result.add(id);
    for (const child of index.childrenByParent.get(id) || []) queue.push(categoryId(child));
  }
  if (!includeSelf) values.map(categoryId).forEach((id) => result.delete(id));
  return [...result];
}

function expandCategorySelection(categories, values = []) {
  const index = buildCategoryIndex(categories);
  const result = new Set();
  for (const value of values) {
    for (const row of categoryPath(index, value)) result.add(categoryId(row));
  }
  return [...result];
}

function leafCategorySelection(categories, values = []) {
  const index = buildCategoryIndex(categories);
  const selected = new Set(values.map(categoryId).filter((id) => index.byId.has(id)));
  for (const id of [...selected]) {
    const descendants = descendantIds(index.rows, [id], { includeSelf: false });
    if (descendants.some((descendant) => selected.has(descendant))) selected.delete(id);
  }
  return [...selected];
}

function enrichCategories(categories = []) {
  const index = buildCategoryIndex(categories);
  return index.rows.map((row) => {
    const path = categoryPath(index, row);
    return {
      ...row,
      parentId: parentId(row) || null,
      depth: Math.max(0, path.length - 1),
      pathIds: path.map(categoryId),
      pathTitles: path.map((entry) => entry.title),
      pathLabel: path.map((entry) => entry.title).join(' / '),
      hasChildren: Boolean((index.childrenByParent.get(categoryId(row)) || []).length)
    };
  });
}

function visibleCategoryTree(categories = []) {
  const index = buildCategoryIndex(categories);
  return index.rows.filter((row) => categoryPath(index, row).every((entry) => entry.visible !== false && !entry.deletedAt));
}

function categorySpecifications(categories = [], selectedValues = []) {
  const index = buildCategoryIndex(categories);
  const leaves = leafCategorySelection(index.rows, selectedValues);
  const grouped = new Map();
  for (const leafId of leaves) {
    const path = categoryPath(index, leafId);
    if (!path.length) continue;
    const rootTitle = String(path[0].title || 'دسته‌بندی').trim();
    const key = path.length > 1 ? rootTitle : 'دسته‌بندی';
    const value = path.length > 1
      ? path.slice(1).map((row) => String(row.title || '').trim()).filter(Boolean).join(' ← ')
      : rootTitle;
    if (!grouped.has(key)) grouped.set(key, new Set());
    grouped.get(key).add(value);
  }
  return [...grouped.entries()].map(([key, values]) => ({ key, value: [...values].join('، ') }));
}

function attachCategoryMetadata(product, categories = []) {
  const plain = typeof product?.toObject === 'function' ? product.toObject() : { ...product };
  const selected = [plain.category, ...(plain.categories || [])].map(categoryId).filter(Boolean);
  const leafIds = leafCategorySelection(categories, selected);
  const index = buildCategoryIndex(categories);
  const paths = leafIds.map((id) => categoryPath(index, id)).filter(Boolean);
  const categoryPaths = paths.map((path) => ({
    ids: path.map(categoryId),
    titles: path.map((row) => row.title),
    label: path.map((row) => row.title).join(' / ')
  }));
  return {
    ...plain,
    categoryLeafIds: leafIds,
    categoryPaths,
    categoryLabel: categoryPaths[0]?.label || plain.category?.title || '',
    categorySpecifications: categorySpecifications(categories, selected)
  };
}

module.exports = {
  categoryId,
  parentId,
  buildCategoryIndex,
  categoryPath,
  ancestorIds,
  descendantIds,
  expandCategorySelection,
  leafCategorySelection,
  enrichCategories,
  visibleCategoryTree,
  categorySpecifications,
  attachCategoryMetadata
};
