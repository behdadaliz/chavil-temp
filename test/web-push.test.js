const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { notificationTarget, pushPayload } = require('../src/services/webPush');
const { serviceWorkerSource } = require('../src/services/pwa');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

// ------------------------------------------------------------------ routing

test('مقصد اعلان از همان فیلدهای مدل اعلان ساخته می‌شود', () => {
  // actionUrl is what the in-app notification list already uses, so a push and
  // a bell entry for the same event land in the same place.
  assert.equal(notificationTarget({ actionUrl: '/tracking?id=abc' }), '/tracking?id=abc');
  // Falling back to resourceType/resourceId, which every Notification carries.
  assert.equal(notificationTarget({ resourceType: 'order', resourceId: 'o1' }), '/tracking?id=o1');
  assert.equal(notificationTarget({ resourceType: 'product', resourceId: 'p1' }), '/product?id=p1');
  assert.equal(notificationTarget({ resourceType: 'ticket' }), '/contact');
  assert.equal(notificationTarget({}), '/user-panel#notifications');
});

test('بار اعلان فقط چیزهای لازم را می‌برد و کوتاه می‌شود', () => {
  const payload = JSON.parse(pushPayload({
    title: 'x'.repeat(300), message: 'y'.repeat(500),
    actionUrl: '/tracking?id=1', resourceType: 'order', resourceId: '1', category: 'orders'
  }));
  assert.equal(payload.title.length, 120);
  assert.equal(payload.body.length, 300);
  assert.equal(payload.url, '/tracking?id=1');
  assert.equal(payload.tag, 'order:1');
  // No personal data beyond what the notification itself already says.
  assert.deepEqual(Object.keys(payload).sort(), ['body', 'category', 'tag', 'title', 'url']);
});

// -------------------------------------------------------------- storage/auth

test('ثبت اشتراک اعلان نیازمند ورود و محدود به همان حساب است', () => {
  const api = read('src/routes/api.js');
  assert.match(api, /router\.post\('\/push\/subscriptions', requireAuth, writeLimiter/);
  assert.match(api, /router\.delete\('\/push\/subscriptions', requireAuth, writeLimiter/);
  // The row is written against the signed-in account, never one named by the body.
  assert.match(api, /user: req\.session\.user\.id,\s*\n\s*endpoint,/);
  // Removing is scoped to the owner, so nobody can unsubscribe another device.
  assert.match(api, /PushSubscription\.deleteOne\(\{ endpoint, user: req\.session\.user\.id \}\)/);
  // Only the public key is ever served.
  assert.match(api, /publicKey: env\.webPush\.publicKey \|\| ''/);
  assert.doesNotMatch(api, /privateKey: env\.webPush\.privateKey/);
});

test('یک حساب می‌تواند چند دستگاه داشته باشد و اشتراک تکراری ساخته نمی‌شود', () => {
  const models = read('src/models/index.js');
  const block = models.slice(models.indexOf('const PushSubscription = new Schema('), models.indexOf('const StoreSetting = new Schema('));
  // Many rows per user, one per browser endpoint.
  assert.match(block, /user: \{ type: Schema\.Types\.ObjectId, ref: 'User', required: true, index: true \}/);
  assert.match(block, /PushSubscription\.index\(\{ endpoint: 1 \}, \{ unique: true \}\)/);
  // Re-subscribing the same browser updates rather than duplicating.
  const api = read('src/routes/api.js');
  assert.match(api, /PushSubscription\.findOneAndUpdate\(\s*\n\s*\{ endpoint \}/);
});

test('کلید خصوصی VAPID فقط سمت سرور می‌ماند', () => {
  const env = read('src/config/env.js');
  assert.match(env, /const vapidPrivateKey = String\(process\.env\.VAPID_PRIVATE_KEY \|\| ''\)/);
  // Nothing in the browser bundles may name the private key.
  for (const file of ['src/client/ad1368115c7c3ae4.js', 'src/client/680f87f2ec7473c2.js', 'src/client/93a41de00e82f453.js']) {
    assert.doesNotMatch(read(file), /VAPID_PRIVATE_KEY|privateKey/, `${file} must not carry the private key`);
  }
});

// ---------------------------------------------------------- the same events

test('پوش به همان رویدادهایی وصل است که اعلان درون‌برنامه‌ای می‌سازند', () => {
  const service = read('src/services/webPush.js');
  const models = read('src/models/index.js');
  // Hooking the model means push cannot drift away from the notification bell,
  // and no separate trigger list has to be maintained.
  assert.match(models, /Notification\.post\('save', function afterNotificationSaved/);
  assert.match(models, /Notification\.post\('insertMany', function afterNotificationsInserted/);
  assert.match(models, /if \(!doc\?\.user\) return;/);
  // Role-addressed notifications have no single device and are skipped.
  assert.match(models, /Notifications addressed to a role/);
  // A dead subscription is deleted rather than retried forever.
  assert.match(service, /if \(status === 404 \|\| status === 410\)/);
  // A post-save hook runs inside the caller's await, so anything escaping it
  // would fail the notification write itself.
  assert.match(models, /require\('\.\.\/services\/webPush'\)\.pushToUserAsync\(doc\.user, doc\)/);
});

test('قلاب پوش واقعاً روی مدل کامپایل‌شده سوار است', () => {
  // The bug this exists to catch: Mongoose binds middleware when the model is
  // compiled and silently drops anything added to the schema afterwards. Push
  // was configured, encrypted, signed and correct in every part -- and never
  // fired once, because the hook was attached from server.js after
  // mongoose.model() had already run.
  //
  // Asserted against the compiled model rather than the source, because the
  // source looked completely right the entire time it was broken.
  const { Notification } = require('../src/models');
  const named = (kind) => (Notification.hooks._posts.get(kind) || []).map((entry) => (entry.fn || entry).name);

  assert.ok(named('save').includes('afterNotificationSaved'),
    `post-save hook is not bound to the compiled model: ${named('save').join(', ')}`);
  assert.ok(named('insertMany').includes('afterNotificationsInserted'),
    `post-insertMany hook is not bound to the compiled model: ${named('insertMany').join(', ')}`);
});

// ------------------------------------------------------- service worker side

test('سرویس‌ورکر اعلان را نشان می‌دهد و کلیک را به صفحه درست می‌برد', () => {
  const sw = serviceWorkerSource('test');
  assert.match(sw, /self\.addEventListener\('push'/);
  assert.match(sw, /self\.registration\.showNotification\(/);
  assert.match(sw, /self\.addEventListener\('notificationclick'/);
  // Branding from the icon set the PWA already ships.
  assert.match(sw, /icon: '\/icons\/icon-192\.png'/);
  assert.match(sw, /badge: '\/icons\/icon-192\.png'/);
  assert.match(sw, /dir: 'rtl'/);
  // Nothing is shown when the person is already looking at that very page.
  assert.match(sw, /const alreadyLooking = windows\.some/);
  // A click reuses an open tab rather than opening another one.
  assert.match(sw, /await client\.focus\(\);/);
  assert.match(sw, /await self\.clients\.openWindow\(url\);/);
});

// ------------------------------------------------------------- permission UX

test('اجازه اعلان در زمان مناسب و بدون اصرار دوباره خواسته می‌شود', () => {
  const client = read('src/client/ad1368115c7c3ae4.js');
  const result = read('src/client/aefbe585773be8e3.js');

  // Never on a plain page load: the offer follows a completed order.
  assert.match(result, /tone === 'success' && !isWalletFlowQuery\(query\)/);
  assert.match(result, /offerPushNotifications\?\.\(\)/);

  // Explained in words before the browser prompt is spent.
  const offerStart = client.indexOf('async function offerPushNotifications(');
  const offer = client.slice(offerStart, client.indexOf('/**', offerStart + 10));
  assert.match(offer, /await prettyConfirm\(/);
  assert.ok(offer.indexOf('prettyConfirm') < offer.indexOf('enablePushOnThisDevice'), 'the explanation comes first');
});

test('نپذیرفتن اعلان دقیقاً یک روز محترم شمرده می‌شود', () => {
  const client = read('src/client/ad1368115c7c3ae4.js');
  const offerStart = client.indexOf('async function offerPushNotifications(');
  const offer = client.slice(offerStart, client.indexOf('/**', offerStart + 10));

  // A cookie rather than a timestamp in localStorage: it expires on its own, so
  // "a day" needs no arithmetic and leaves nothing behind afterwards.
  assert.match(client, /const PUSH_DECLINE_MAX_AGE = 86400;/);
  assert.match(client, /Max-Age=\$\{PUSH_DECLINE_MAX_AGE\}; Path=\/; SameSite=Lax\$\{secure\}/);
  assert.match(client, /location\.protocol === 'https:' \? '; Secure' : ''/);

  // While the cookie stands, nothing is shown at all.
  assert.match(offer, /if \(pushDeclinedRecently\(\)\) return;/);
  assert.ok(offer.indexOf('pushDeclinedRecently') < offer.indexOf('prettyConfirm'),
    'the cookie is checked before anything is put on screen');

  // Declining our own dialog is a refusal, and so is the native prompt's.
  assert.match(offer, /if \(!accepted\) \{\s*[\s\S]{0,80}rememberPushDecline\(\);/);
  assert.match(offer, /if \(result\.state === 'denied'\) rememberPushDecline\(\);/);
});

test('اعلانِ مسدودشده در مرورگر، دوباره پرسیده نمی‌شود بلکه راه حل گفته می‌شود', () => {
  const client = read('src/client/ad1368115c7c3ae4.js');
  const offerStart = client.indexOf('async function offerPushNotifications(');
  const offer = client.slice(offerStart, client.indexOf('/**', offerStart + 10));

  // requestPermission() cannot re-prompt after a hard denial: it returns
  // 'denied' without showing anything. Repeating the dialog would be a button
  // that does nothing, so this case is told how to undo it instead.
  const denied = offer.slice(offer.indexOf("Notification.permission === 'denied'"));
  assert.match(denied, /تنظیمات سایت در مرورگر/);
  assert.ok(offer.indexOf("Notification.permission === 'denied'") < offer.indexOf('prettyConfirm'),
    'the blocked case is settled before the dialog is considered');

  // Already granted: no prompt at all, just make sure the subscription is real.
  const granted = offer.slice(offer.indexOf("Notification.permission === 'granted'"), offer.indexOf("Notification.permission === 'denied'"));
  assert.match(granted, /await syncPushSubscription\(\);/);
});

test('کلید دستی تنظیمات به کوکیِ نپذیرفتن کاری ندارد', () => {
  const client = read('src/client/ad1368115c7c3ae4.js');
  const enable = client.slice(client.indexOf('async function enablePushOnThisDevice('), client.indexOf('async function disablePushOnThisDevice('));
  // Pressing the switch is an explicit act; a refusal a day ago must not
  // silently turn it into a no-op.
  assert.doesNotMatch(enable, /pushDeclinedRecently|rememberPushDecline/);
  // A private window cannot do push at all, and says so rather than inviting a
  // pointless retry.
  assert.match(enable, /error\?\.name === 'AbortError'/);
  assert.match(enable, /پنجره ناشناس/);
});

test('روی iOS فقط در حالت نصب‌شده پیشنهاد اعلان داده می‌شود', () => {
  const client = read('src/client/ad1368115c7c3ae4.js');
  // iOS honours web push only from a home-screen app. Prompting in a tab there
  // would spend the single permission chance on something that cannot work.
  assert.match(client, /if \(isIosSafari\(\) && !isStandaloneApp\(\)\) return false;/);
  assert.match(client, /'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window/);
});

test('سیاست امنیتی محتوا برای پوش تغییری لازم ندارد', () => {
  const server = read('server.js');
  const csp = server.slice(server.indexOf('contentSecurityPolicy: {'), server.indexOf("'frame-ancestors'"));
  // The page itself only ever calls same-origin /api/push/* endpoints; the
  // exchange with the push service is made by the browser, outside the page's
  // fetch context, so connect-src does not need widening.
  assert.match(csp, /'connect-src': \["'self'"\]/);
  // The worker that receives the push is same-origin and already allowed.
  assert.match(server, /'worker-src': \["'self'"\]/);
  const client = read('src/client/ad1368115c7c3ae4.js');
  const push = client.slice(client.indexOf('const PUSH_DECLINED_COOKIE'), client.indexOf('async function syncPushSubscription('));
  assert.doesNotMatch(push, /fetch\('https?:\/\//, 'no cross-origin request is made from the page');
});


/* --------------------------------------------------- startup scope regression */

test('server.js هیچ مدلی را که وارد نکرده استفاده نمی‌کند', () => {
  // The deploy crashed with "Notification is not defined" because server.js
  // referenced a Mongoose model missing from its own require. Node cannot catch
  // that until the line actually runs, and `node --check` only parses, so the
  // whole test suite went green while the server would not start.
  const server = read('server.js');
  const modelNames = Object.keys(require('../src/models'));

  const importLine = server.match(/const \{([^}]*)\} = require\('\.\/src\/models'\);/);
  assert.ok(importLine, 'server.js must import its models in one place');
  const imported = new Set(importLine[1].split(',').map((name) => name.trim()).filter(Boolean));

  // server.js embeds whole browser scripts as single enormous lines. Those are
  // not server logic, and their nested quotes defeat any simple string
  // stripper, so only normal-length lines are scanned -- which is where server
  // logic, and this class of mistake, actually lives.
  const body = server
    .split('\n')
    .filter((line) => line.length < 300)
    .filter((line) => !line.trim().startsWith('//'))
    .filter((line) => line !== importLine[0])
    .join('\n');

  // Scanned character by character rather than with a regex: escaping a word
  // boundary through several layers of quoting is exactly how the first version
  // of this guard ended up matching nothing while still reporting success.
  const isWordChar = (ch) => ch !== undefined && /[A-Za-z0-9_$]/.test(ch);
  const usesBareIdentifier = (name) => {
    let from = 0;
    for (;;) {
      const at = body.indexOf(name, from);
      if (at === -1) return false;
      const before = body[at - 1];
      const after = body[at + name.length];
      // Not a property access, and not part of a longer identifier.
      if (before !== '.' && !isWordChar(before) && !isWordChar(after)) return true;
      from = at + 1;
    }
  };

  const missing = modelNames.filter((name) => !imported.has(name) && usesBareIdentifier(name));
  assert.deepEqual(missing, [], `server.js uses these models without importing them: ${missing.join(', ')}`);
});

/* ------------------------------------------------ a way in that is not luck */

test('اعلان از تنظیمات حساب هم قابل روشن و خاموش کردن است', () => {
  // The post-order offer is one moment on one page. Anyone who dismissed it,
  // ordered before the feature existed, or wants a second device had no route
  // in at all -- which is why the site appeared never to ask for permission.
  const shared = read('src/client/ad1368115c7c3ae4.js');
  const panel = read('src/client/680f87f2ec7473c2.js');

  assert.match(shared, /async function enablePushOnThisDevice\(\)/);
  assert.match(shared, /async function disablePushOnThisDevice\(\)/);
  assert.match(shared, /async function pushDeviceState\(\)/);

  // Reachable from the account settings the person can open any time.
  assert.match(panel, /data-push-toggle/);
  assert.match(panel, /bindPushDeviceRow\(form\.querySelector\('\[data-push-device\]'\)\)/);
  assert.match(panel, /await enablePushOnThisDevice\(\)/);
  assert.match(panel, /await disablePushOnThisDevice\(\)/);

  // A deliberate switch must not be silenced by the offer's back-off timer.
  const enable = shared.slice(shared.indexOf('async function enablePushOnThisDevice('), shared.indexOf('async function disablePushOnThisDevice('));
  assert.doesNotMatch(enable, /shouldOfferPush\(\)/);

  // Switching off releases the row on the server as well as the browser, or the
  // server keeps pushing to an endpoint nobody is listening on.
  const disable = shared.slice(shared.indexOf('async function disablePushOnThisDevice('));
  assert.match(disable, /method: 'DELETE'/);
  assert.match(disable, /subscription\.unsubscribe\(\)/);
});

test('هر دلیلِ کار نکردن اعلان جداگانه و به زبان خود کاربر گفته می‌شود', () => {
  const shared = read('src/client/ad1368115c7c3ae4.js');
  const state = shared.slice(shared.indexOf('async function pushDeviceState('), shared.indexOf('async function enablePushOnThisDevice('));

  // Each of these is a different thing to do about it, so each says which.
  for (const reason of ['signed-out', 'unsupported', 'insecure', 'ios-tab', 'denied', 'server-off']) {
    assert.ok(state.includes(`'${reason}'`), `pushDeviceState must distinguish ${reason}`);
  }
  // The one that hid this bug: keys absent on the server used to look exactly
  // like a working feature nobody had triggered.
  assert.match(state, /if \(!config\?\.enabled \|\| !config\.publicKey\)/);
  // No English, no error codes, nothing about the server's internals.
  assert.doesNotMatch(state, /VAPID|undefined|Error|500/);

  // The post-order path says so too rather than finishing in silence, through
  // the same switch the settings row uses.
  const offerStart = shared.indexOf('async function offerPushNotifications(');
  const offer = shared.slice(offerStart, shared.indexOf('/**', offerStart + 10));
  assert.match(offer, /const result = await enablePushOnThisDevice\(\);/);
  assert.match(offer, /toast\(result\.message\);/);
});

test('وضعیت قابلیت‌های خاموش هنگام راه‌اندازی گزارش می‌شود', () => {
  // Both push and the shipping SMS no-op without configuration. Without this
  // line, a production box with no keys looks identical to a healthy one.
  assert.match(read('server.js'), /reportFeatureReadiness\(logger\)/);
});
