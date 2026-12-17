const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

/**
 * What a customer reads should describe what changed, never how the shop
 * changed it. Staff actions, scan events, warehouse movements and internal
 * record-keeping steps belong in the admin log, not in a notification or an
 * order timeline.
 */

test('تایم‌لاین سفارش روش داخلی تغییر وضعیت را فاش نمی‌کند', () => {
  const api = read('src/routes/api.js');

  // The order timeline is rendered to the customer on the tracking page, so
  // every note pushed into it is customer-facing.
  const notes = [...api.matchAll(/timeline: \{ status: [^,]+, note: (?:'([^']*)'|`([^`]*)`)/g)]
    .map((match) => match[1] || match[2]);
  assert.ok(notes.length >= 2, 'the timeline notes should be found');
  for (const note of notes) {
    assert.doesNotMatch(note, /اسکن|برچسب|مدیر|ادمین|پنل|کرون|سیستم|انبار/, `timeline note leaks mechanism: ${note}`);
  }
  assert.ok(notes.includes('وضعیت سفارش به‌روزرسانی شد'), 'the scan-driven advance says only that the status changed');
});

test('یادداشت داخلی مدیر هنگام مرجوعی به مشتری نشان داده نمی‌شود', () => {
  const api = read('src/routes/api.js');
  const refund = api.slice(api.indexOf("router.post('/admin/orders/:id/refund-restock'"));
  const block = refund.slice(0, refund.indexOf('\n}));'));

  // The admin writes a note explaining the refund. It is internal: it goes to
  // adminNotes, which every non-admin view of the order strips.
  assert.match(block, /adminNotes: \{ note: note\.slice\(0, 500\), by: req\.session\.user\.id \}/);
  assert.match(block, /timeline: \{ status: 'refunded', note: 'سفارش مرجوع شد' \}/);
  assert.doesNotMatch(block, /timeline: \{ status: 'refunded', note: `[^`]*\$\{note\}/, 'the admin note must not reach the timeline');
  assert.match(api, /delete order\.adminNotes;/, 'adminNotes stays stripped for non-admin viewers');
});

test('اعلان‌های کاربر از جابه‌جایی موجودی و کار داخلی فروشگاه حرف نمی‌زنند', () => {
  const api = read('src/routes/api.js');

  // Every Notification aimed at a customer, with its message.
  const messages = [];
  for (const match of api.matchAll(/audience: 'user',/g)) {
    const segment = api.slice(match.index, match.index + 700);
    const message = (segment.match(/message: `([^`]*)`/) || segment.match(/message: '([^']*)'/) || [])[1];
    if (message) messages.push(message);
  }
  assert.ok(messages.length >= 8, `expected the user notifications to be found, got ${messages.length}`);
  for (const message of messages) {
    assert.doesNotMatch(message, /از انبار|اسکن|برچسب|کرون|صف پردازش|پنل مدیریت/, `notification leaks mechanism: ${message}`);
  }
});

test('پیام نتیجه پرداخت فقط نتیجه را می‌گوید', () => {
  const client = read('src/client/aefbe585773be8e3.js');
  const states = client.slice(client.indexOf('const states = {'), client.indexOf('const [title, message, tone]'));

  // The pending copy used to narrate the shop's own recording steps ("the bank
  // replied but the final record is not complete yet").
  assert.doesNotMatch(states, /پاسخ بانک دریافت شده|ثبت نهایی/);
  assert.doesNotMatch(states, /به فروشگاه ارسال شد/);
  // The parts a customer needs to act on stay.
  assert.match(states, /دوباره پرداخت نکنید/);
  assert.match(states, /طبق روال بانکی بازمی‌گردد/);
});

/* ---------------------------------------------------------------- ticket chat */

test('گفت‌وگوی پشتیبانی پیام تازه را اضافه می‌کند و کل بخش را دوباره نمی‌سازد', () => {
  const client = read('src/client/262df0ac2310163c.js');

  // The realtime handler used to call loadSupportChat(), which rebuilt the whole
  // section -- header, history and the reply box the customer was typing in.
  assert.doesNotMatch(client, /if \(String\(event\?\.ticketId[\s\S]{0,120}loadSupportChat\(\);/);
  assert.match(client, /refreshSupportChatMessages\(realtimeTicketId\)/);
  assert.match(client, /function appendSupportMessages\(ticket\)/);
  assert.match(client, /body\.insertAdjacentHTML\('beforeend'/);

  // Only the tail is appended, measured against what is already rendered.
  assert.match(client, /const rendered = Number\(body\.dataset\.messageCount \|\| 0\);/);
  assert.match(client, /const fresh = messages\.slice\(rendered\);/);

  // Someone reading older messages is not dragged back to the bottom.
  assert.match(client, /const wasAtEnd = isScrolledToEnd\(body\);/);
  assert.match(client, /if \(wasAtEnd\) body\.scrollTo\(\{ top: body\.scrollHeight, behavior: 'smooth' \}\);/);

  // The status badge still updates without a full rebuild.
  assert.match(client, /badge\.className = `ticket-status ticket-status-\$\{status\}`;/);
});

test('ارسال پاسخ فرم را قفل نمی‌کند حتی اگر ارسال ناموفق باشد', () => {
  const client = read('src/client/262df0ac2310163c.js');
  const send = client.slice(client.indexOf('async function sendSupportReply('), client.indexOf('async function closeSupportChat('));

  // The fields are disabled before the request; they were only re-enabled by the
  // re-render that followed a success, so a failed send left the composer dead.
  assert.match(send, /\} finally \{[\s\S]*field\.disabled = false;/);
  assert.match(send, /if \(!appendSupportMessages\(result\.ticket\)\) renderSupportChat\(result\.ticket\);/);
});

test('پنل مدیریت هم پیام تازه تیکت باز را اضافه می‌کند', () => {
  const admin = read('src/client/93a41de00e82f453.js');
  assert.match(admin, /function appendAdminTicketMessages\(ticket\)/);
  assert.match(admin, /body\.insertAdjacentHTML\('beforeend'/);
  // Only for the thread that is actually open; anything else still rebuilds the
  // list, because the list itself has to change.
  assert.match(admin, /String\(event\.ticketId\) === openTicketId/);
  assert.match(admin, /if \(ticket && appendAdminTicketMessages\(ticket\)\) return;/);
});

/* ---------------------------------------------------------------- shipping sms */

test('پیامک ارسال سفارش فقط به موبایل تأییدشده و بدون بلاک‌کردن سفارش می‌رود', () => {
  const api = read('src/routes/api.js');
  const provider = read('src/services/smsProvider.js');

  // One generalized templated sender, with the verify send now going through it.
  assert.match(provider, /async function sendSmsIrTemplate\(mobile, templateId, parameters = \[\], label/);
  assert.match(provider, /return sendSmsIrTemplate\(mobile, env\.smsIr\.verifyTemplateId, \[\{ name: 'CODE', value: code \}\]/);
  assert.match(provider, /async function sendSmsIrShipping\(mobile, \{ name, trackingCode, link \}\)/);
  // SMS.ir's published schema for POST /v1/send/verify.
  assert.match(provider, /mobile,\s*\n\s*templateId: id,\s*\n\s*parameters: parameters\.map/);

  // Verified mobiles only, and a guest order or a missing template is a logged
  // skip rather than an error.
  const dispatch = api.slice(api.indexOf('async function dispatchShippingSms('), api.indexOf('/**\n * Text everyone who asked'));
  assert.match(dispatch, /mobileVerifiedAt: \{ \$exists: true, \$ne: null \}/);
  assert.match(dispatch, /shipping sms skipped: no verified mobile/);
  assert.match(dispatch, /shipping sms skipped: guest order has no account/);
  assert.match(dispatch, /shipping sms skipped: no template configured/);
  assert.match(dispatch, /logger\.warn\('shipping sms failed'/);

  // The link is the courier's own tracking page, exactly as the admin typed it.
  // Nothing internal: a shop URL cannot tell someone where their parcel is, and
  // the QR label URL is burned the moment the order reaches this stage.
  assert.match(dispatch, /link: String\(order\.trackingUrl\)/);
  assert.doesNotMatch(dispatch, /qrTargetUrl|qr_access/);
  assert.doesNotMatch(dispatch, /env\.appUrl/);
  assert.doesNotMatch(dispatch, /\/tracking\?id=/);

  // Fired from every route that can leave an order shipped with a link on it,
  // and never awaited.
  assert.match(api, /if \(burning\) dispatchShippingSms\(updated\);/);
  assert.match(api, /if \(order\.status === QR_TERMINAL_STAGE\) dispatchShippingSms\(order\);/);
  assert.match(api, /if \(name === 'orders' && item\.status === QR_TERMINAL_STAGE\) dispatchShippingSms\(item\);/);
  assert.doesNotMatch(api, /await dispatchShippingSms\(/);
});

test('تا وقتی لینک رهگیری پست ثبت نشده، پیامک ارسال صبر می‌کند', () => {
  const api = read('src/routes/api.js');
  const dispatch = api.slice(api.indexOf('async function dispatchShippingSms('), api.indexOf('async function dispatchBackInStockSms('));

  // A message carrying an empty link is worse than no message, so it waits --
  // and says in the log that it is waiting, rather than leaving the admin to
  // wonder why nothing was sent.
  assert.match(dispatch, /if \(!order\.trackingUrl\) \{/);
  assert.match(dispatch, /shipping sms deferred: no courier tracking url yet/);
  // The deferral is checked before the send is claimed, so waiting does not
  // consume the one send this order gets.
  assert.ok(dispatch.indexOf('!order.trackingUrl') < dispatch.indexOf('shippingSmsSentAt'));
});

test('پیامک ارسال سفارش فقط یک‌بار فرستاده می‌شود، حتی با ویرایش دوباره لینک', () => {
  const api = read('src/routes/api.js');
  const models = read('src/models/index.js');
  const dispatch = api.slice(api.indexOf('async function dispatchShippingSms('), api.indexOf('async function dispatchBackInStockSms('));

  // The claim lives on the order, not in memory: it has to survive a restart
  // and be seen by whichever process handles the admin's second save.
  assert.match(models, /shippingSmsSentAt: Date/);
  // Claimed with a conditional update, so two admins saving at once cannot both
  // pass the check and both text the customer.
  assert.match(dispatch, /\{ _id: order\._id, shippingSmsSentAt: \{ \$exists: false \} \}/);
  assert.match(dispatch, /\{ \$currentDate: \{ shippingSmsSentAt: true \} \}/);
  assert.match(dispatch, /shipping sms skipped: already sent for this order/);
  // A failed send hands the claim back, or one gateway hiccup would cost this
  // customer their message permanently.
  assert.match(dispatch, /\$unset: \{ shippingSmsSentAt: '' \}/);
});

test('به‌روزرسانی وضعیت، کد و لینک رهگیری قبلی را پاک نمی‌کند', () => {
  const api = read('src/routes/api.js');
  // Marking an order delivered used to overwrite both fields with empty
  // strings, throwing away the tracking code the customer had already been
  // given and the courier link the SMS depends on.
  assert.match(api, /const editsTrackingUrl = req\.body\.trackingUrl !== undefined;/);
  assert.match(api, /const editsTrackingCode = req\.body\.trackingCode !== undefined;/);
  assert.match(api, /: String\(currentOrder\.trackingUrl \|\| ''\)/);
  assert.match(api, /: String\(currentOrder\.trackingCode \|\| ''\)/);
  // The stale 120-character limit is gone; 40 holds every code we issue and any
  // courier's own number.
  assert.doesNotMatch(api, /req\.body\.trackingCode \|\| ''\)\.slice\(0, 120\)/);
  assert.match(api, /\.trim\(\)\.slice\(0, 40\)/);
});

test('صفحه قوانین فقط چیزهایی را می‌گوید که فروشگاه واقعاً همان‌طور کار می‌کند', () => {
  const { renderPageShell } = require('../src/services/pageShell');
  const api = read('src/routes/api.js');
  const html = renderPageShell('/terms', 'test');

  // Sectioned like the other informational pages, with a lead and a real
  // review date rather than boilerplate.
  assert.match(html, /<h1>قوانین و مقررات فروشگاه چویل<\/h1>/);
  assert.equal((html.match(/class="legal-section"/g) || []).length, 9);
  assert.match(html, /آخرین بازبینی:/);

  // Payment: the three methods the checkout route actually accepts, nothing else.
  assert.match(api, /\['zarinpal', 'wallet', 'mixed'\]\.includes\(method\)/);
  assert.match(html, /زرین‌پال/);
  assert.match(html, /کیف پول چویل/);
  assert.match(html, /ترکیبی/);
  assert.doesNotMatch(html, /کارت به کارت|درگاه بانک ملت|پرداخت در محل/);

  // Failed payments are reversed to the wallet -- which the code does.
  assert.match(api, /\$inc: \{ balance: Math\.abs\(transaction\.amount\) \}/);
  assert.match(html, /به کیف پول شما در چویل بازگردانده می‌شود/);

  // Cancellation: only before payment, then via the returns flow -- matches
  // the /orders/:id/cancel guard (pending + unpaid only).
  assert.match(api, /status: 'pending', paymentStatus: 'pending'/);
  assert.match(html, /سفارش پرداخت‌نشده را می‌توانید پیش از پرداخت لغو کنید/);

  // Shipping: no invented delivery figure. estimatedDays is free text set per
  // method by the admin and shown at checkout, so the page defers to that.
  assert.match(html, /زمان تقریبی تحویل، هنگام تسویه‌حساب نمایش داده می‌شود/);
  assert.doesNotMatch(html, /\d+ تا \d+ روز کاری|ظرف ۲۴ ساعت|تحویل فوری/);
  assert.match(html, /ارسال به سراسر ایران/);
  // Free shipping exists but the threshold is a setting, so no number here.
  assert.match(api, /freeShippingMinimum/);
  assert.match(html, /هزینه ارسال رایگان است/);
  assert.doesNotMatch(html, /بالای \d[\d٬,]* تومان/);

  // Returns: the model is per-item with a reason and an admin review; there is
  // no fixed day-window in code, so the page must not state one.
  assert.match(api, /status: \{ \$in: \['delivered', 'shipped'\] \}/);
  assert.doesNotMatch(html, /تا ۷ روز|ظرف ۷ روز|هفت روز کاری|مهلت \d+ روزه/);
  assert.match(html, /درخواست مرجوعی ثبت کنید/);
  assert.match(html, /نتیجه آن — تأیید، رد، یا بازگرداندن وجه/);

  // Authenticity: consistent with the advertised «ضمانت اصالت کالا» and the
  // Enamad seal that really is in the footer.
  assert.match(html, /همه محصولات چویل اورجینال است/);
  assert.match(html, /نماد اعتماد الکترونیکی/);
  assert.match(read('src/services/pageShell.js'), /trustseal\.enamad\.ir/);

  // Privacy: states only what the code does -- hashed IP, bcrypt password,
  // SMS + Zarinpal as the only third parties, opt-in personalization cookie.
  assert.match(html, /نشانی IP شما به‌صورت درهم‌ریخته ذخیره می‌شود/);
  assert.match(html, /رمز عبور به‌صورت رمزنگاری‌شده نگهداری می‌شود/);
  assert.match(html, /کوکی شخصی‌سازی فقط با تأیید شما فعال می‌شود/);
  assert.doesNotMatch(html, /گوگل آنالیتیکس|Google Analytics|فیسبوک|شبکه‌های تبلیغاتی شخص ثالث/);

  // Account & mobile verification is a real precondition for ordering.
  assert.match(html, /شماره موبایل خود را با کد پیامکی تأیید کنید/);
});
