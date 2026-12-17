const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { FakeCollection } = require('./helpers/fakeStore');
const { stockMovement } = require('../src/services/stockMovement');
const {
  QR_STAGE_SEQUENCE, QR_TERMINAL_STAGE, QR_ADVANCE_COOLDOWN_MS,
  nextQrStage, isTrackingCodeShape, isCurrentTrackingCodeShape, randomTrackingCode,
  qrTargetUrl, renderQrStatusPage, TRACKING_CODE_ALPHABET
} = require('../src/services/orderQr');
const { invoiceBodyHtml, packingSlipBodyHtml, invoiceDocument } = require('../src/services/orderDocuments');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

/** One product, one variant, `stock` units of it. */
const productWith = (stock) => new FakeCollection([{
  _id: 'p1',
  status: 'active',
  stock,
  soldCount: 0,
  variants: [{ sku: 'V-100', stock }, { sku: 'V-50', stock: 7 }]
}]);

const line = (quantity) => ({ product: 'p1', variantSku: 'V-100', quantity, title: 'عطر تست' });

/** What the storefront shows: the variant's own count. */
const shownStock = (products, sku = 'V-100') =>
  products.findOne({ _id: 'p1' }).variants.find((variant) => variant.sku === sku).stock;

const reserve = (products, item) => {
  const movement = stockMovement(item, -1);
  return products.updateOne(
    { ...movement.filter, status: 'active' },
    movement.update,
    movement.options
  ).modifiedCount === 1;
};

const giveBack = (products, item) => {
  const movement = stockMovement(item, 1);
  return products.updateOne(movement.filter, movement.update, movement.options).modifiedCount === 1;
};

// ---------------------------------------------------------------------------
// 1. Stock through the whole lifecycle
// ---------------------------------------------------------------------------

test('رزرو هنگام تسویه بلافاصله موجودی قابل نمایش برای بقیه را کم می‌کند', () => {
  const products = productWith(10);
  assert.equal(shownStock(products), 10);

  // User A takes 3 into checkout.
  assert.ok(reserve(products, line(3)));

  // Every other shopper now sees 7 -- the reservation is a real decrement of
  // the same field the storefront reads, not a side table nobody renders.
  assert.equal(shownStock(products), 7);
  // The other variant is untouched; the movement targeted exactly one element.
  assert.equal(shownStock(products, 'V-50'), 7);
});

test('پرداخت رزرو را به کسر دائمی تبدیل می‌کند و دو بار کم نمی‌کند', () => {
  const products = productWith(10);
  assert.ok(reserve(products, line(3)));
  assert.equal(shownStock(products), 7);

  // Payment succeeds with a live reservation: the units were already taken, so
  // the only thing left to record is the sale. Decrementing again here would
  // sell 6 units of stock for a 3-unit order.
  const hasLiveReservation = true;
  if (!hasLiveReservation) reserve(products, line(3));
  products.updateOne({ _id: 'p1' }, { $inc: { soldCount: 3 } });

  assert.equal(shownStock(products), 7, 'paid stock stays at the reserved level, not 4');
  assert.equal(products.findOne({ _id: 'p1' }).soldCount, 3);

  // And the route that does this is the one that decides, on the same flag.
  const api = read('src/routes/api.js');
  assert.match(api, /const hasLiveReservation = Boolean\(order\.stockReservedAt && !order\.stockReleasedAt\)/);
  assert.match(api, /if \(hasLiveReservation\) \{[\s\S]*?soldCount: item\.quantity[\s\S]*?continue;/);
});

test('لغو سفارش پرداخت‌نشده موجودی را دقیقاً به همان اندازه برمی‌گرداند', () => {
  const products = productWith(10);
  assert.ok(reserve(products, line(4)));
  assert.equal(shownStock(products), 6);

  assert.ok(giveBack(products, line(4)));
  assert.equal(shownStock(products), 10, 'exactly the ordered quantity comes back');

  // The claim that makes it happen once and only once.
  const api = read('src/routes/api.js');
  assert.match(api, /\{ _id: orderId, paymentStatus: 'pending', stockReservedAt: \{ \$exists: true \}, stockReleasedAt: \{ \$exists: false \} \}/);
  assert.match(api, /await releaseWalletReservation\(order\._id, 'admin_cancelled'\)/);
});

test('مرجوع کردن سفارش پرداخت‌شده توسط مدیر موجودی را برمی‌گرداند و فقط یک بار', () => {
  const orders = new FakeCollection([{
    _id: 'o1', paymentStatus: 'success', status: 'delivered', items: [line(2)], timeline: []
  }]);
  const products = productWith(10);
  reserve(products, line(2));           // reserved at checkout
  products.updateOne({ _id: 'p1' }, { $inc: { soldCount: 2 } }); // converted at payment
  assert.equal(shownStock(products), 8);

  const claim = () => orders.findOneAndUpdate(
    { _id: 'o1', paymentStatus: 'success', stockRestoredAt: { $exists: false } },
    { $set: { stockRestoredAt: new Date(), status: 'refunded' }, $push: { timeline: { status: 'refunded' } } },
    { new: true }
  );

  const first = claim();
  assert.ok(first, 'the first refund wins the claim');
  for (const item of first.items) {
    giveBack(products, item);
    products.updateOne({ _id: 'p1' }, { $inc: { soldCount: -item.quantity } });
  }
  assert.equal(shownStock(products), 10);
  assert.equal(products.findOne({ _id: 'p1' }).soldCount, 0);

  // A double click, a retry, a second admin: the claim is already spent, so no
  // inventory work happens again and the shelf does not grow phantom units.
  assert.equal(claim(), null, 'the second attempt does no work');
  assert.equal(shownStock(products), 10, 'stock is not restored twice');

  const api = read('src/routes/api.js');
  assert.match(api, /router\.post\('\/admin\/orders\/:id\/refund-restock', requireRole\('admin'\), audit\('order\.refund-restock', 'Order'\)/);
  assert.match(api, /stockRestoredAt: \{ \$exists: false \}/);
});

test('دو خریدار نمی‌توانند هم‌زمان آخرین واحد موجودی را بردارند', () => {
  const products = productWith(1);

  // Both shoppers looked at the page and both saw one unit left.
  const seenByA = shownStock(products);
  const seenByB = shownStock(products);
  assert.equal(seenByA, 1);
  assert.equal(seenByB, 1);

  // Both press checkout. The stock condition lives inside the update, so the
  // database decides -- not a read the two of them already disagreed about.
  const wonByA = reserve(products, line(1));
  const wonByB = reserve(products, line(1));

  assert.equal([wonByA, wonByB].filter(Boolean).length, 1, 'exactly one checkout may win');
  assert.equal(shownStock(products), 0, 'and stock never goes negative');
});

test('رزرو یک تنوع، تنوع دیگر همان محصول را دست‌نخورده می‌گذارد', () => {
  // The bug $elemMatch + arrayFilters exists to prevent: an order for a
  // sold-out variant matching because a *different* variant has stock.
  const products = new FakeCollection([{
    _id: 'p1', status: 'active', stock: 5, soldCount: 0,
    variants: [{ sku: 'V-100', stock: 0 }, { sku: 'V-50', stock: 5 }]
  }]);
  assert.equal(reserve(products, { product: 'p1', variantSku: 'V-100', quantity: 1, title: 'x' }), false,
    'a sold-out variant cannot borrow another variant\'s stock');
  assert.equal(shownStock(products, 'V-50'), 5, 'and the other variant is untouched');
});

// ---------------------------------------------------------------------------
// 3b. The label: who may advance it, and when it dies
// ---------------------------------------------------------------------------

test('هر کد رهگیری تازه دقیقاً قالب TRK- و ۱۲ نویسه A-Z0-9 دارد', () => {
  // Asserted by generating, not by reading the source: an earlier version of
  // this test matched the text of the function, which says nothing about what
  // the function produces.
  const shape = /^TRK-[A-Z0-9]{12}$/;
  for (let i = 0; i < 2000; i += 1) {
    const code = randomTrackingCode();
    assert.match(code, shape);
    assert.equal(code.length, 16);
    // No lowercase, no padding, no separators inside the random part.
    assert.equal(code, code.toUpperCase());
    assert.ok(!code.slice(4).includes('-'));
    assert.ok(isCurrentTrackingCodeShape(code));
  }
});

test('کدهای رهگیری تکراری تولید نمی‌شوند و روی حروف یا ارقام تمایل ندارند', () => {
  const codes = new Set();
  const counts = new Map([...TRACKING_CODE_ALPHABET].map((char) => [char, 0]));
  const samples = 20000;
  for (let i = 0; i < samples; i += 1) {
    const code = randomTrackingCode();
    codes.add(code);
    for (const char of code.slice(4)) counts.set(char, counts.get(char) + 1);
  }
  assert.equal(codes.size, samples, 'every generated code must be distinct');

  // A hex or base64 mapping would leave most of this alphabet at zero, and a
  // byte taken modulo 36 would favour the first four letters. Each character
  // should appear about samples*12/36 times; a generous band still catches all
  // of those mistakes without turning randomness into a flaky test.
  const expected = (samples * 12) / TRACKING_CODE_ALPHABET.length;
  for (const [char, seen] of counts) {
    assert.ok(seen > expected * 0.8 && seen < expected * 1.2,
      `${char} appeared ${seen} times, expected around ${expected}`);
  }
});

test('کدهای قدیمی همچنان قابل جست‌وجو می‌مانند اما دیگر ساخته نمی‌شوند', () => {
  // Codes in the old 20-hex-character shape are printed on parcels already in
  // the post and texted to real customers. Lookups must still find them.
  assert.ok(isTrackingCodeShape('TRK-C06DF5CDE289A18B2D1D'));
  assert.ok(isTrackingCodeShape('TRK-ABCDEFGHJKLM'));
  // ...but nothing may mint one in the old shape any more.
  assert.equal(isCurrentTrackingCodeShape('TRK-C06DF5CDE289A18B2D1D'), false);

  for (const bad of ['TRK-1', 'TRK-ZZZZZZZZZZZZZZZZZZZZ', '../../../etc/passwd', '',
    'TRK-C06DF5CDE289A18B2D1D1', 'TRK-ABCDEFGHJKL', 'TRK-ABCDEFGHJKLMN', 'TRK-ABCDEFGH JKLM',
    'TRK_ABCDEFGHJKLM', 'ABCDEFGHJKLM']) {
    assert.equal(isTrackingCodeShape(bad), false, `${bad} must not reach the database`);
  }

  // Case and stray spaces are forgiven on the way in -- someone reading a code
  // off a printed label types what they see, and the lookup upper-cases before
  // it queries. What is generated is always upper-case to begin with.
  assert.ok(isTrackingCodeShape('  trk-abcdefghjklm  '));
  const api = read('src/routes/api.js');
  assert.match(api, /const code = String\(req\.params\.code \|\| ''\)\.trim\(\)\.toUpperCase\(\);/);
});

test('کد رهگیری تازه پیش از ثبت سفارش برای یکتایی بررسی می‌شود', () => {
  const api = read('src/routes/api.js');
  // 36^12 makes a collision vanishingly unlikely, but two orders behind one QR
  // sticker is bad enough to be worth one indexed lookup.
  assert.match(api, /async function uniqueTrackingCode\(\)/);
  assert.match(api, /await Order\.exists\(\{ trackingCode: code \}\)/);
  // Drawn before the transaction opens, which the driver may retry.
  assert.match(api, /const trackingCode = await uniqueTrackingCode\(\);/);
  assert.ok(api.indexOf('const trackingCode = await uniqueTrackingCode();')
    < api.indexOf('const checkoutSession = env.mongoTransactionsEnabled'));
});

test('نشانی QR دقیقاً همان شکل خواسته‌شده است', () => {
  assert.equal(
    qrTargetUrl('TRK-C06DF5CDE289A18B2D1D'),
    'https://chavilperfume.com/api/status/TRK-C06DF5CDE289A18B2D1D/qr_access'
  );
});

test('صفحه اسکن برای بازدیدکننده غیرمدیر هیچ ابزاری برای تغییر وضعیت ندارد', () => {
  const order = {
    orderNumber: 'CHV-2026-000123', trackingCode: 'TRK-C06DF5CDE289A18B2D1D',
    status: 'processing', createdAt: new Date(), items: [{ title: 'عطر تست', volume: '۱۰۰', quantity: 2 }]
  };
  const guest = renderQrStatusPage({ order });
  const admin = renderQrStatusPage({
    order, canAdvance: true, visitToken: 'TOKEN-A', csrfToken: 'CSRF-B',
    advanceUrl: '/api/status/TRK-C06DF5CDE289A18B2D1D/qr_access/advance'
  });

  // The courier's phone is not handed a request to make and then trusted not to
  // make it -- there is no script on the page at all.
  assert.doesNotMatch(guest, /<script/);
  assert.doesNotMatch(guest, /fetch\(/);
  assert.doesNotMatch(guest, /setInterval|setTimeout/);
  assert.doesNotMatch(guest, /qr_access\/advance/);
  assert.doesNotMatch(guest, /TOKEN-A|CSRF-B/);

  // It is still a useful page: status, stages, contents.
  assert.match(guest, /در حال آماده‌سازی/);
  assert.match(guest, /عطر تست/);
  // And carries no payment detail or surplus personal information.
  assert.doesNotMatch(guest, /toman-mark|قیمت|مبلغ|کارت|کد پستی|موبایل/);

  // The admin page does get the machinery.
  assert.match(admin, /<script/);
  assert.match(admin, /TOKEN-A/);
});

test('اسکن مدیر یک مرحله جلو می‌برد و تکرار آن مرحله را دوباره جلو نمی‌برد', () => {
  const orders = new FakeCollection([{
    _id: 'o1', trackingCode: 'TRK-AAAAAAAAAAAAAAAAAAAA', status: 'paid',
    qrVisitToken: 'visit-1', timeline: []
  }]);

  const advance = (token) => {
    const order = orders.findOne({ _id: 'o1' });
    if (order.qrBurnedAt) return { http: 404 };
    if (!order.qrVisitToken || token !== order.qrVisitToken) return { advanced: false, reason: 'stale-token' };
    const next = nextQrStage(order.status);
    if (!next) return { advanced: false, reason: 'no-next' };
    const burning = next === QR_TERMINAL_STAGE;
    const updated = orders.findOneAndUpdate(
      { _id: 'o1', status: order.status, qrVisitToken: token, qrBurnedAt: { $exists: false } },
      {
        $set: { status: next, qrAdvancedAt: new Date(), ...(burning ? { qrBurnedAt: new Date() } : {}) },
        $unset: { qrVisitToken: '' },
        $push: { timeline: { status: next } }
      },
      { new: true }
    );
    return updated ? { advanced: true, status: updated.status, burned: burning } : { advanced: false, reason: 'raced' };
  };

  assert.deepEqual(advance('visit-1'), { advanced: true, status: 'processing', burned: false });

  // Replaying the same page -- a reload that re-POSTs, a retried request -- has
  // nothing left to spend, so the order does not run on to 'shipped'.
  assert.equal(advance('visit-1').advanced, false);
  assert.equal(orders.findOne({ _id: 'o1' }).status, 'processing');
});

test('دو اسکن هم‌زمان مدیر سفارش را دو مرحله جلو نمی‌برند', () => {
  const orders = new FakeCollection([{
    _id: 'o1', trackingCode: 'TRK-AAAAAAAAAAAAAAAAAAAA', status: 'paid', qrVisitToken: 'visit-1', timeline: []
  }]);

  // Two phones, same sticker, same instant. Both read 'paid' and both send the
  // token they were given.
  const snapshot = orders.findOne({ _id: 'o1' });
  const attempt = () => orders.findOneAndUpdate(
    { _id: 'o1', status: snapshot.status, qrVisitToken: 'visit-1', qrBurnedAt: { $exists: false } },
    { $set: { status: nextQrStage(snapshot.status) }, $unset: { qrVisitToken: '' } },
    { new: true }
  );

  const results = [attempt(), attempt()];
  assert.equal(results.filter(Boolean).length, 1, 'only one scan may take effect');
  assert.equal(orders.findOne({ _id: 'o1' }).status, 'processing', 'one stage, not two');
});

test('رسیدن به تحویل به پست برچسب را برای همیشه می‌سوزاند', () => {
  const orders = new FakeCollection([{
    _id: 'o1', trackingCode: 'TRK-AAAAAAAAAAAAAAAAAAAA', status: 'processing', qrVisitToken: 'visit-9', timeline: []
  }]);
  const next = nextQrStage('processing');
  assert.equal(next, QR_TERMINAL_STAGE);

  const updated = orders.findOneAndUpdate(
    { _id: 'o1', status: 'processing', qrVisitToken: 'visit-9', qrBurnedAt: { $exists: false } },
    { $set: { status: next, qrBurnedAt: new Date() }, $unset: { qrVisitToken: '' } },
    { new: true }
  );
  assert.ok(updated.qrBurnedAt, 'the burn is a stored timestamp, not a client-side state');

  // Every later request checks it, so a cached URL is worth nothing -- to
  // anyone, admin included.
  const lookup = orders.findOne({ trackingCode: 'TRK-AAAAAAAAAAAAAAAAAAAA', qrBurnedAt: { $exists: false } });
  assert.equal(lookup, null, 'the live-label lookup no longer finds it');

  const api = read('src/routes/api.js');
  assert.match(api, /if \(!order \|\| order\.qrBurnedAt\) return qrNotFound\(req, res\);/);
  // Both the scan route and the advance route check it.
  assert.ok((api.match(/order\.qrBurnedAt\) return qrNotFound/g) || []).length >= 2);
  // And the panel burns it too, so a parcel shipped from the admin UI does not
  // leave a live sticker on the box.
  assert.match(api, /const burnsLabel = req\.body\.status === QR_TERMINAL_STAGE;/);
  // The stamp is written through $currentDate so the server's clock decides it.
  // It shares that operator with deliveredAt now, so the assertion is on the
  // field being stamped rather than on the exact shape of the object it sits in.
  assert.match(api, /burnsLabel \? \{ qrBurnedAt: true \} : \{\}/);
});

test('دسترسی مدیر فقط از روی نشست تأییدشده سرور تعیین می‌شود', () => {
  const api = read('src/routes/api.js');

  // The advance endpoint is behind the very middleware every /admin route uses.
  assert.match(api, /router\.post\('\/status\/:code\/qr_access\/advance', qrStatusLimiter, requireAuth, requireRole\('admin'\)/);

  // The page's own admin detection runs the same two middlewares rather than a
  // second, weaker check of its own.
  const detector = api.slice(api.indexOf('async function qrAdminViewer'), api.indexOf('// The page a scan lands on'));
  assert.match(detector, /requireAuth\(req, res,/);
  assert.match(detector, /requireRole\('admin'\)\(req, res,/);

  // Nothing the client can set is consulted anywhere in the label flow.
  const flow = api.slice(api.indexOf('async function qrAdminViewer'), api.indexOf("router.all('/payment/callback-legacy-disabled'"));
  assert.doesNotMatch(flow, /req\.query\.(?:admin|role|isAdmin)/);
  assert.doesNotMatch(flow, /req\.get\('x-admin|req\.headers\[['"]x-admin/);
  assert.doesNotMatch(flow, /req\.body\.(?:admin|role|isAdmin)/);
  assert.doesNotMatch(flow, /req\.cookies\./);

  // The public endpoint is rate limited, and the token the advance spends is
  // server-issued rather than supplied by the caller.
  assert.match(api, /const qrStatusLimiter = limiter\(\{ name: 'qr-status'/);
  assert.match(api, /visitToken = crypto\.randomBytes\(24\)\.toString\('hex'\);/);
  assert.ok(QR_ADVANCE_COOLDOWN_MS >= 10 * 1000, 'a reload must not be able to walk the stages');
});

test('ترتیب مرحله‌ها فقط مراحل ارسال است و هرگز وضعیت مالی را جلو نمی‌برد', () => {
  assert.deepEqual([...QR_STAGE_SEQUENCE], ['paid', 'processing', 'shipped']);
  assert.equal(nextQrStage('pending'), '', 'an unpaid order is never marked paid by a scan');
  assert.equal(nextQrStage('paid'), 'processing');
  assert.equal(nextQrStage('processing'), 'shipped');
  assert.equal(nextQrStage('shipped'), '', 'the sequence stops at the post office');
  assert.equal(nextQrStage('delivered'), '');
  assert.equal(nextQrStage('canceled'), '');
});

// ---------------------------------------------------------------------------
// 2 + 3a. The two documents
// ---------------------------------------------------------------------------

const sampleOrder = {
  _id: 'o1', orderNumber: 'CHV-2026-000123', trackingCode: 'TRK-C06DF5CDE289A18B2D1D',
  createdAt: new Date('2026-02-01T10:00:00Z'), status: 'paid', paymentStatus: 'success',
  subtotal: 4200000, discountTotal: 200000, shippingCost: 65000, walletUsed: 0,
  finalAmount: 4065000, gatewayAmount: 4065000, shippingMethodTitle: 'پست پیشتاز',
  addressSnapshot: {
    receiverName: 'بهداد علیزاده', mobile: '09121234567', province: 'تهران',
    city: 'تهران', line: 'خیابان ولیعصر، پلاک ۱۲', postalCode: '1234567890'
  },
  items: [
    { title: 'عطر بلک اورکید', volume: '۱۰۰ میلی‌لیتر', quantity: 2, price: 1800000, productCode: 'BO-100' },
    { title: 'عطر سوواژ', volume: '۵۰ میلی‌لیتر', quantity: 1, price: 600000 }
  ]
};

test('فاکتور مشتری هم تعداد و هم حجم را جدا نشان می‌دهد', () => {
  const body = invoiceBodyHtml(sampleOrder);

  // The old view declared a quantity column and then overwrote every cell in it
  // with the volume, so a customer could not see how many units they bought.
  assert.match(body, /<th class="col-volume">حجم<\/th>/);
  assert.match(body, /<th class="col-qty">تعداد<\/th>/);
  assert.match(body, /<td class="col-volume">۱۰۰ میلی‌لیتر<\/td>\s*<td class="col-qty">۲<\/td>/);

  // Everything the document is required to carry.
  assert.match(body, /CHV-2026-000123/);
  assert.match(body, /TRK-C06DF5CDE289A18B2D1D/);
  assert.match(body, /بهداد علیزاده/);
  assert.match(body, /پرداخت شده/);
  assert.match(body, /تخفیف/);
  assert.match(body, /هزینه ارسال/);
  assert.match(body, /مبلغ قابل پرداخت/);
  assert.match(body, /doc-logo/, 'the real site mark, not a placeholder letter');

  // Prices carry the drawn mark, and it is a vector glyph reference rather than
  // markup pasted into a text slot.
  // Two per line (unit and line total) plus the four figures in the totals
  // block; the wallet line is absent because this order used none.
  assert.equal((body.match(/<svg class="toman-mark"/g) || []).length, 8);
  assert.doesNotMatch(body, /&lt;svg/, 'the mark must never be escaped into visible text');
});

test('سند چاپی و نمای سایت از یک رندرکننده می‌آیند و سند مستقل است', () => {
  const document = invoiceDocument(sampleOrder);
  assert.ok(document.includes(invoiceBodyHtml(sampleOrder)), 'the sheet embeds the same body the site shows');

  // Self-contained: its own font, its own sprite, no network.
  assert.match(document, /@font-face/);
  assert.match(document, /symbol id="tomanMark"/);
  const urls = [...new Set(document.match(/https?:\/\/[^"' )]+/g) || [])];
  assert.deepEqual(urls, ['http://www.w3.org/2000/svg'], 'only the SVG namespace, which is an identifier not a request');
  assert.match(document, /@page\{size:A4/);

  const client = read('src/client/93a41de00e82f453.js');
  assert.match(client, /payload\.html \|\| ''/);
  assert.doesNotMatch(client, /invoiceHeader\.textContent = 'حجم'/, 'the post-render column rewrite is gone');
  assert.match(client, /invoice-document/, 'reachable from the order view without an admin generating it');
});

test('برگه ارسال هر چیز لازم برای بسته‌بندی را دارد و هیچ قیمتی ندارد', () => {
  const body = packingSlipBodyHtml(sampleOrder, 'data:image/png;base64,AAAA');

  assert.match(body, /بهداد علیزاده/);
  assert.match(body, /خیابان ولیعصر، پلاک ۱۲/);
  assert.match(body, /تهران/);
  assert.match(body, /1234567890/);
  assert.match(body, /09121234567/);
  assert.match(body, /CHV-2026-000123/);
  assert.match(body, /TRK-C06DF5CDE289A18B2D1D/);
  assert.match(body, /عطر بلک اورکید/);
  assert.match(body, /<img src="data:image\/png;base64,AAAA"/, 'the label is embedded, not linked');

  // A shipping document, not an invoice: no currency marks and no money
  // figures anywhere in it. (The footer says so in words -- that sentence is
  // the only place the word "مبلغ" may appear, so the check is for the values
  // themselves rather than for the word.)
  assert.equal((body.match(/<svg class="toman-mark"/g) || []).length, 0);
  assert.doesNotMatch(body, /جمع کالاها|قیمت واحد|مبلغ کل|تخفیف|هزینه ارسال/);
  const packingLines = body.slice(body.indexOf('doc-lines'));
  assert.doesNotMatch(packingLines, /[۰-۹]{1,3}٬[۰-۹]{3}|[0-9]{1,3},[0-9]{3}/, 'no money figures in the contents table');

  const api = read('src/routes/api.js');
  assert.match(api, /router\.get\('\/admin\/orders\/:id\/packing-slip', requireRole\('admin', 'product_manager'\)/);
  const admin = read('src/client/93a41de00e82f453.js');
  assert.match(admin, /order-packing-export/);
  assert.match(admin, /packing-slip/);

  // The export button shares the popup's top-left corner with the absolutely
  // positioned close control. Measured at 390px and 560px, they overlapped
  // until this clearance was added.
  const styles = read('src/styles/d4f1c9a7e625308b.css');
  assert.match(styles, /\.order-detail-actions \{[^}]*padding-inline-end: 46px;/);
});
