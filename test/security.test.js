const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

process.env.MFA_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');

const {
  canManageResource,
  rateLimitKey,
  parseOriginAllowlist,
  isAllowedOrigin,
  isSameOriginRequest,
  safeHttpUrl,
  safeDisplayFilename,
  validIdempotencyKey,
  passwordPolicyError
} = require('../src/security/policy');
const { hasExpectedSignature } = require('../src/middlewares/upload');
const { generate } = require('otplib');
const { createEnrollment, verifyTotp, decryptSecret, hashRecoveryCode } = require('../src/security/mfa');
const { sanitizeEmailTemplate } = require('../src/services/emailTemplate');
const { renderHomeSections } = require('../src/services/frontendRenderer');
const zarinpal = require('../src/services/zarinpal');

const root = path.join(__dirname, '..');
const source = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('anonymous rate limiting is bound to the client IP, not a disposable session id', () => {
  assert.equal(rateLimitKey({ ip: '203.0.113.7', session: {}, sessionID: 'attacker-controlled' }), 'ip:203.0.113.7');
  assert.equal(rateLimitKey({ ip: '203.0.113.7', session: { user: { id: 'u1' } } }), 'user:u1');
});

test('product managers cannot access identity, payment, wallet, discount, or audit resources', () => {
  for (const resource of ['users', 'payments', 'wallets', 'discounts', 'settings', 'logs', 'analytics']) {
    assert.equal(canManageResource('product_manager', resource, 'read'), false, resource);
    assert.equal(canManageResource('product_manager', resource, 'update'), false, resource);
  }
  assert.equal(canManageResource('product_manager', 'products', 'read'), true);
  assert.equal(canManageResource('product_manager', 'products', 'update'), true);
  assert.equal(canManageResource('product_manager', 'orders', 'update'), false);
  assert.equal(canManageResource('admin', 'users', 'update'), true);
});

test('origin policy accepts exact HTTP(S) origins only', () => {
  const allowlist = parseOriginAllowlist('https://shop.example,https://admin.example');
  assert.deepEqual(allowlist, ['https://shop.example', 'https://admin.example']);
  assert.equal(isAllowedOrigin('https://shop.example', allowlist), true);
  assert.equal(isAllowedOrigin('https://shop.example.attacker.test', allowlist), false);
  assert.throws(() => parseOriginAllowlist('javascript:alert(1)'));
});

test('same-origin realtime requests follow the public proxy host without opening cross-origin access', () => {
  const proxiedRequest = {
    headers: {
      origin: 'https://chavilperfume.com',
      host: 'chavil-app-service:3000',
      'x-forwarded-host': 'chavilperfume.com',
      'x-forwarded-proto': 'https'
    },
    socket: { encrypted: false }
  };
  assert.equal(isSameOriginRequest(proxiedRequest, true), true);
  assert.equal(isSameOriginRequest({ ...proxiedRequest, headers: { ...proxiedRequest.headers, origin: 'https://attacker.example' } }, true), false);
  assert.equal(isSameOriginRequest(proxiedRequest, false), false);
});

test('URL and filename boundaries reject active content', () => {
  assert.equal(safeHttpUrl('/products'), '/products');
  assert.equal(safeHttpUrl('https://carrier.example/track/1'), 'https://carrier.example/track/1');
  assert.equal(safeHttpUrl('javascript:alert(1)'), '');
  assert.equal(safeHttpUrl('//attacker.example/path'), '');
  assert.equal(safeDisplayFilename('<img src=x onerror=alert(1)>.jpg').includes('<'), false);
});

test('campaign rendering rejects active links and CSS injection', () => {
  const malicious = renderHomeSections({ campaigns: [{
    title: 'test',
    link: 'javascript:alert(1)',
    poster: 'javascript:alert(2)',
    accent: '#fff;background:url(https://attacker.invalid)',
    utmSource: 'home'
  }] }).hero;
  assert.doesNotMatch(malicious, /javascript:|attacker\.invalid/);
  assert.match(malicious, /href="\/products\?utm_source=home"/);

  const withFragment = renderHomeSections({ campaigns: [{ title: 'test', link: '/products#offers', utmSource: 'home' }] }).hero;
  assert.match(withFragment, /href="\/products\?utm_source=home#offers"/);
});

test('email templates retain safe layout styles and remove active content', () => {
  const output = sanitizeEmailTemplate('<table style="width:100%;color:#123"><tr><td onclick="alert(1)">Hi<script>alert(2)</script></td></tr></table>');
  assert.match(output, /<table style="[^"]*width:\s*100%/);
  assert.match(output, /^<div dir="rtl" lang="fa"/);
  assert.doesNotMatch(output, /script|onclick|alert\(2\)/i);

  const document = sanitizeEmailTemplate('<html dir="ltr" lang="en"><body dir="ltr"><p>سلام</p></body></html>');
  assert.match(document, /<html dir="rtl" lang="fa">/);
  assert.match(document, /<body dir="rtl" lang="fa">/);
  assert.doesNotMatch(document, /dir="ltr"|lang="en"/);
});

test('payment idempotency keys and password policy reject weak input', () => {
  assert.equal(validIdempotencyKey('order:7f99c57e-70e8-4dd8'), 'order:7f99c57e-70e8-4dd8');
  assert.equal(validIdempotencyKey('short'), '');
  assert.match(passwordPolicyError('password123'), /۱۲|رایج/);
  assert.match(passwordPolicyError('a-unique-user-passphrase', ['user']), /نام کاربری/);
  assert.equal(passwordPolicyError('correct horse battery staple', ['someone']), '');
});

test('gateway authorities are validated before constructing or verifying a payment', () => {
  const authority = `A${'b'.repeat(35)}`;
  assert.equal(zarinpal.validAuthority(authority), authority);
  assert.equal(zarinpal.validAuthority('AUTH-FAKE-1'), '');
  assert.equal(zarinpal.validAuthority('javascript:alert(1)'), '');
  assert.throws(() => zarinpal.startPayUrl('AUTH-FAKE-1'));
});

test('admin HTML and product-manager UI are delivered only after server-side authorization', () => {
  const server = source('server.js');
  const shell = source('src/services/pageShell.js');
  const renderer = source('src/services/frontendRenderer.js');
  const api = source('src/routes/api.js');

  assert.match(server, /app\.get\(env\.adminPanelPath, requireVerifiedAdminPage/);
  // A non-admin gets a genuine 403 with a page they can read, and an API-style
  // caller gets the same code as JSON. The old bare-text body is gone.
  assert.match(server, /res\.status\(403\)\.sendFile\(path\.join\(__dirname, 'public', '403\.html'\)\)/);
  assert.match(server, /res\.status\(403\)\.json\(\{ message: '[^']+' \}\)/);
  assert.doesNotMatch(server, /refused to connect/);
  const forbiddenPage = source('public/403.html');
  assert.match(forbiddenPage, /<html lang="fa" dir="rtl">/);
  assert.match(forbiddenPage, /۴۰۳/);
  assert.match(forbiddenPage, /دسترسی به این صفحه مجاز نیست/);
  assert.match(forbiddenPage, /noindex,nofollow/);
  assert.doesNotMatch(shell, /data-manager-link/);
  assert.match(renderer, /function renderProductManagerUi/);
  assert.match(api, /managerUi: isProductManager \? frontendRenderer\.renderProductManagerUi\(\) : null/);
});

test('checkout reserves stock atomically and order lines persist the chosen volume', () => {
  const api = source('src/routes/api.js');
  const models = source('src/models/index.js');
  const pricing = source('src/utils/price.js');
  const config = source('src/config/env.js');
  const database = source('src/config/database.js');

  assert.match(api, /async function reserveOrderStock/);
  // The stock condition now lives inside a correlated $elemMatch and the
  // decrement names its variant through arrayFilters. The old form -- two
  // separate conditions over the same array plus a positional $ -- is what
  // MongoDB documents as ambiguous, and it let a sold-out variant be reserved
  // by borrowing another variant's stock to satisfy the filter.
  const { stockMovement } = require('../src/services/stockMovement');
  const take = stockMovement({ product: 'p', variantSku: 'A', quantity: 2 }, -1);
  assert.deepEqual(take.filter.variants, { $elemMatch: { sku: 'A', stock: { $gte: 2 } } });
  assert.deepEqual(take.options.arrayFilters, [{ 'chavillVariant.sku': 'A' }]);
  assert.doesNotMatch(api, /variants\.\$\.stock/);
  assert.match(api, /stockMovement\(item, -1\)/);
  assert.match(api, /async function restoreReservedOrderStock/);
  assert.match(api, /await reserveOrderStock\(order, writeSession\)/);
  assert.match(models, /stockReservedAt: Date/);
  assert.match(models, /volume: String/);
  assert.match(pricing, /volume: variant \? String\(variant\.capacity/);
  assert.match(config, /mongoTransactionsEnabled/);
  assert.match(database, /autoCreate: !env\.isProduction/);
  assert.match(database, /hello\.setName/);
  assert.match(database, /topology === 'standalone'/);
  assert.match(database, /env\.mongoTransactionsEnabled = false/);
});

test('announcement bars are permanently pinned and optional links are validated', () => {
  const api = source('src/routes/api.js');
  const client = source('src/client/ad1368115c7c3ae4.js');
  assert.match(api, /dismissKey/);
  assert.match(api, /normalizeAnnouncementBars/);
  assert.match(api, /requestedLink/);
  assert.match(client, /is-pinned/);
  assert.doesNotMatch(client, /chavill:site-message:/);
  assert.match(client, /site-message-content/);
});

test('upload signature checks reject extension-only spoofing', () => {
  assert.equal(hasExpectedSignature('image/png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true);
  assert.equal(hasExpectedSignature('image/png', Buffer.from('<script>alert(1)</script>')), false);
  assert.equal(hasExpectedSignature('application/pdf', Buffer.from('%PDF-1.7')), true);
  assert.equal(hasExpectedSignature('application/pdf', Buffer.from('<html>')), false);
});

test('public product images are stored in MongoDB and served with safe headers', () => {
  const upload = source('src/middlewares/upload.js');
  const models = source('src/models/index.js');
  const api = source('src/routes/api.js');

  assert.match(upload, /imageUpload: uploader\(IMAGE_TYPES, 6, uploadRoot, \{ memory: true \}\)/);
  assert.match(upload, /attachmentUpload: uploader\(ATTACHMENT_TYPES, 3, privateUploadRoot, \{ memory: true \}\)/);
  assert.match(upload, /multer\.memoryStorage\(\)/);
  assert.match(models, /const StoredAsset = new Schema/);
  assert.match(models, /data: \{ type: Buffer, required: true, select: false \}/);
  assert.match(api, /StoredAsset\.insertMany\(req\.files\.map/);
  assert.match(api, /visibility: 'private'/);
  assert.match(api, /router\.get\('\/media\/:id'/);
  assert.match(api, /'Cache-Control': 'public, max-age=31536000, immutable'/);
  assert.match(api, /'X-Content-Type-Options': 'nosniff'/);
});

test('TOTP secrets are encrypted and recovery codes are stored as keyed hashes', async () => {
  const enrollment = createEnrollment({ issuer: 'Chavill Test', label: 'admin@example.test' });
  assert.notEqual(enrollment.encryptedSecret.includes(enrollment.secret), true);
  assert.equal(decryptSecret(enrollment.encryptedSecret), enrollment.secret);
  assert.equal(enrollment.recoveryCodeHashes[0], hashRecoveryCode(enrollment.recoveryCodes[0]));
  const token = await generate({ secret: enrollment.secret });
  const result = await verifyTotp({ encryptedSecret: enrollment.encryptedSecret, token });
  assert.equal(result.valid, true);
  const replay = await verifyTotp({ encryptedSecret: enrollment.encryptedSecret, token, afterTimeStep: result.timeStep });
  assert.equal(replay.valid, false);
});

test('TOTP enrollment removes accidental quotes from issuer and account labels', () => {
  const enrollment = createEnrollment({ issuer: '"چویل"', label: "'کاربر تست'" });
  const decodedUri = decodeURIComponent(enrollment.uri);
  assert.match(decodedUri, /totp\/چویل:کاربر تست/);
  assert.doesNotMatch(decodedUri, /["']/);
});

test('security-sensitive implementation paths remain wired to the hardened controls', () => {
  const api = source('src/routes/api.js');
  const renderer = source('src/services/frontendRenderer.js');
  const server = source('server.js');
  const models = source('src/models/index.js');
  const supportClient = source('src/client/262df0ac2310163c.js');
  const legacyClient = source('public/js/app.js');
  const mfa = source('src/security/mfa.js');
  const rateLimitStore = source('src/security/rateLimitStore.js');
  const workflow = source('.github/workflows/security.yml');
  const packageJson = JSON.parse(source('package.json'));

  assert.match(api, /keyGenerator:\s*rateLimitKey/);
  assert.match(api, /establishSession\(req, user\)/);
  assert.match(api, /user\.activeSessions = \[\]/);
  assert.match(api, /requireResourceAccess\(name, 'update'\)/);
  assert.match(api, /reserveWalletFunds/);
  assert.match(api, /releaseWalletReservation/);
  assert.match(api, /validIdempotencyKey/);
  assert.match(api, /const operationKey = `wallet:deposit:\$\{payment\._id\}`/);
  assert.match(api, /WalletTransaction\.findOne\(\{ operationKey \}\)/);
  assert.match(api, /\/api\/attachments\//);
  assert.doesNotMatch(api, /json\(\{ message: 'گفت‌وگوی پشتیبانی شروع شد', ticket, ticketToken \}\)/);
  assert.doesNotMatch(api, /SupportTicket\.findOneAndDelete|SupportTicket\.findByIdAndDelete/);
  assert.match(api, /alreadyRequested/);
  assert.ok(api.indexOf("knownPayment.status === 'success'") < api.indexOf("callbackStatus === 'NOK'"));
  const reconciliation = api.slice(api.indexOf('async function verifyAndFinalizePayment'), api.indexOf("router.get('/payment/callback'"));
  assert.ok(reconciliation.indexOf('applySuccessfulOrderPayment(lockedPayment, session)') < reconciliation.indexOf("{ $set: { status: 'success'"));
  assert.match(api, /router\.post\('\/orders\/:id\/cancel'[\s\S]*verifyAndFinalizePayment\(payment, 'customer\.cancel-check'\)/);
  assert.doesNotMatch(supportClient, /\?token=/);
  assert.match(supportClient, /X-Ticket-Token/);
  assert.doesNotMatch(server.match(/'script-src':[^\n]+/)[0], /unsafe-inline/);
  assert.match(server, /sendWithNonce/);
  assert.match(models, /passwordHash: \{ type: String, required: true, select: false \}/);
  assert.match(models, /guestTokenHash: \{ type: String, select: false \}/);
  assert.equal(packageJson.dependencies.csurf, undefined);
  assert.match(packageJson.dependencies['csrf-sync'], /^\^?4\./);
  assert.match(packageJson.dependencies.multer, /^\^?2\./);
  assert.match(packageJson.dependencies.otplib, /^\^?13\./);
  assert.match(packageJson.dependencies.redis, /^\^?6\./);
  assert.match(mfa, /aes-256-gcm/);
  assert.match(mfa, /afterTimeStep/);
  assert.match(rateLimitStore, /RedisStore/);
  assert.match(workflow, /github\/codeql-action\/analyze@[a-f0-9]{40}/);
  assert.match(workflow, /upload: never/);
  assert.match(workflow, /ENABLE_GHAS/);
  assert.match(workflow, /npm sbom/);
  assert.match(legacyClient, /assets\/app-loader\.js/);
  assert.doesNotMatch(legacyClient, /\?token=|supportTicketToken|innerHTML/);
  assert.match(renderer, /return escapeHtml\(value \|\| ''\)\.replace/);
  assert.doesNotMatch(renderer, /return String\(value \|\| ''\)\.replace/);
});
