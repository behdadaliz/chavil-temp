const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const { createCsv } = require('../src/services/csvExport');
const { createSpreadsheet } = require('../src/services/spreadsheetExport');

function source(file) {
  return fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
}

test('CSV export preserves Persian data and neutralizes spreadsheet formulas', () => {
  const csv = createCsv(
    [{ key: 'title', label: 'عنوان' }, { key: 'amount', label: 'مبلغ' }, { key: 'note', label: 'یادداشت' }],
    [{ title: '=HYPERLINK("https://evil.example")', amount: -12000, note: 'متن، دارای "نقل‌قول"' }]
  );
  assert.ok(csv.startsWith('\uFEFF'));
  assert.match(csv, /"'=HYPERLINK\(""https:\/\/evil\.example""\)"/);
  assert.match(csv, /"-12000"/);
  assert.match(csv, /"متن، دارای ""نقل‌قول"""/);
});

test('spreadsheet export has readable widths, colored headers, RTL and filters', () => {
  const output = createSpreadsheet(
    [{ key: 'section', label: 'بخش' }, { key: 'description', label: 'توضیحات کامل' }],
    [{ section: 'فروش', description: 'یک متن بلند برای بررسی تنظیم خودکار عرض ستون' }],
    { title: 'گزارش تست' }
  );
  assert.match(output, /ss:ID="Header"/);
  assert.match(output, /ss:Color="#0F6B4F"/);
  assert.match(output, /DisplayRightToLeft/);
  assert.match(output, /AutoFilter/);
  assert.match(output, /ss:Width="\d+"/);
  assert.match(output, /یک متن بلند/);
});

test('admin CSV and formatted Excel routes are admin-only and include complete operational fields', () => {
  const routes = source('src/routes/api.js');
  const client = source('src/client/93a41de00e82f453.js');
  const styles = source('src/styles/c7f2a9e4b1d83650.css');
  assert.match(routes, /dashboard\.csv'.*dashboard\.xls'.*requireRole\('admin'\)/);
  assert.match(routes, /orders\.csv'.*orders\.xls'.*requireRole\('admin'\)/);
  assert.match(routes, /products\.csv'.*products\.xls'.*requireRole\('admin'\)/);
  assert.match(routes, /جزئیات کامل پرداخت‌ها/);
  assert.match(routes, /تاریخچه وضعیت‌ها/);
  assert.match(routes, /مشخصات کامل/);
  assert.match(routes, /قیمت حجم یا تنوع/);
  const orderExport = routes.slice(routes.indexOf("'/admin/exports/orders.csv'"), routes.indexOf("'/admin/exports/products.csv'"));
  assert.doesNotMatch(orderExport, /passwordHash|cardHash|activeSessions|resetPasswordTokenHash/);
  assert.match(client, /data-admin-export="\/admin\/exports\/dashboard\.xls"/);
  assert.match(client, /data-admin-export="\/admin\/exports\/\$\{key\}\.xls"/);
  assert.match(client, /downloadAdminExport/);
  assert.match(styles, /\.admin-dashboard-insights/);
});

test('expanded dashboard reports sales, orders, inventory and customer health', () => {
  const routes = source('src/routes/api.js');
  [
    'grossRevenue',
    'refundedRevenue',
    'successfulOrders',
    'failedOrders',
    'todayRevenue',
    'monthRevenue',
    'totalStock',
    'inventoryValue',
    'outOfStockProducts',
    'variantCount',
    'soldUnits',
    'activeCustomers',
    'newCustomers30d',
    'openTickets',
    'discussionMessages',
    'newsletterSubscribers'
  ].forEach((field) => assert.ok(routes.includes(field), `missing dashboard metric ${field}`));
});
