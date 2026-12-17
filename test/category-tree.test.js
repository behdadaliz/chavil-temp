const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  enrichCategories,
  descendantIds,
  expandCategorySelection,
  leafCategorySelection,
  categorySpecifications,
  visibleCategoryTree,
  attachCategoryMetadata
} = require('../src/services/categoryTree');

const categories = [
  { _id: 'root-a', title: 'گروه بویایی', order: 0 },
  { _id: 'a-1', title: 'چوبی', parent: 'root-a', order: 0 },
  { _id: 'a-1-1', title: 'صندل', parent: 'a-1', order: 0 },
  { _id: 'root-b', title: 'فصل مناسب', order: 1 },
  { _id: 'b-1', title: 'زمستان', parent: 'root-b', order: 0 }
];

test('category tree enriches rows with stable paths and depth', () => {
  const rows = enrichCategories(categories);
  const leaf = rows.find((row) => row._id === 'a-1-1');
  assert.equal(leaf.depth, 2);
  assert.equal(leaf.pathLabel, 'گروه بویایی / چوبی / صندل');
  assert.deepEqual(leaf.pathIds, ['root-a', 'a-1', 'a-1-1']);
  assert.equal(rows.find((row) => row._id === 'root-a').hasChildren, true);
});

test('parent filters include every descendant', () => {
  assert.deepEqual(descendantIds(categories, ['root-a']), ['root-a', 'a-1', 'a-1-1']);
});

test('children of a hidden parent never leak into the public category tree', () => {
  const hiddenTree = categories.map((row) => row._id === 'root-a' ? { ...row, visible: false } : { ...row, visible: true });
  assert.deepEqual(visibleCategoryTree(hiddenTree).map((row) => row._id), ['root-b', 'b-1']);
});

test('product selection expands ancestors and keeps only deepest selections', () => {
  assert.deepEqual(expandCategorySelection(categories, ['a-1-1', 'b-1']), ['root-a', 'a-1', 'a-1-1', 'root-b', 'b-1']);
  assert.deepEqual(leafCategorySelection(categories, ['root-a', 'a-1', 'a-1-1', 'root-b', 'b-1']), ['a-1-1', 'b-1']);
});

test('category branches become product specification rows', () => {
  assert.deepEqual(categorySpecifications(categories, ['a-1-1', 'b-1']), [
    { key: 'گروه بویایی', value: 'چوبی ← صندل' },
    { key: 'فصل مناسب', value: 'زمستان' }
  ]);
  const product = attachCategoryMetadata({ _id: 'product-1', categories: ['root-a', 'a-1', 'a-1-1'] }, categories);
  assert.equal(product.categoryLabel, 'گروه بویایی / چوبی / صندل');
  assert.deepEqual(product.categoryLeafIds, ['a-1-1']);
  assert.deepEqual(categorySpecifications(categories, ['root-a', 'root-b']), [
    { key: 'دسته‌بندی', value: 'گروه بویایی، فصل مناسب' }
  ]);
});

test('admin product form uses category tree instead of manual perfume specification fields', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/client/93a41de00e82f453.js'), 'utf8');
  assert.match(source, /type: 'category-tree-picker'/);
  assert.match(source, /type: 'category-branch-editor'/);
  assert.doesNotMatch(source, /perfumeSpecFields|specTopNotes|specOlfactoryGroup/);
});
