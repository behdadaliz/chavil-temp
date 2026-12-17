const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

process.env.MFA_ENCRYPTION_KEY = process.env.MFA_ENCRYPTION_KEY || Buffer.alloc(32, 7).toString('base64');

const {
  DATABASE_WIPE_PHRASE,
  DATABASE_WIPE_CATEGORIES,
  isWipePhrase,
  wipeChallengeState,
  executeDatabaseWipe
} = require('../src/services/databaseWipe');
const { requireRole } = require('../src/middlewares/auth');

const root = path.join(__dirname, '..');
const source = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const apiSource = source('src/routes/api.js');
const adminClient = source('src/client/93a41de00e82f453.js');

/**
 * An in-memory stand-in for the one operation the wipe performs on a
 * collection. It honours the only filter the wipe ever uses -- "every document
 * except this id" -- because whether the admin's own row survives is precisely
 * what these tests are for.
 */
function fakeCollection(documents = []) {
  return {
    rows: [...documents],
    async deleteMany(filter = {}) {
      const before = this.rows.length;
      const excluded = filter?._id?.$ne;
      this.rows = excluded === undefined ? [] : this.rows.filter((row) => String(row._id) === String(excluded));
      return { deletedCount: before - this.rows.length };
    }
  };
}

test('the confirmation phrase must be typed exactly; near misses do not confirm', () => {
  assert.equal(isWipePhrase(DATABASE_WIPE_PHRASE), true);
  // Typing slack only: surrounding space and repeated spaces between words.
  assert.equal(isWipePhrase(`  ${DATABASE_WIPE_PHRASE}  `), true);
  assert.equal(isWipePhrase('حذف   کامل   دیتابیس'), true);

  for (const wrong of [
    '', ' ', 'حذف دیتابیس', 'حذف کامل', 'حذف کامل دیتابیس سایت', 'DELETE DATABASE',
    'حذف کامل دیتابیس.', 'حذفکامل دیتابیس', undefined, null, 0, {}
  ]) {
    assert.equal(isWipePhrase(wrong), false, `must not accept: ${JSON.stringify(wrong)}`);
  }
});

test('a wipe cannot proceed without a live challenge: none, expired, or too many guesses', () => {
  const now = new Date('2026-09-09T12:00:00Z');
  const live = {
    codeHash: 'a'.repeat(64),
    phraseConfirmedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + 60_000).toISOString(),
    attempts: 0
  };
  assert.equal(wipeChallengeState(live, now), 'ready');

  // Nothing was ever requested -- this is the "one API call" case.
  assert.equal(wipeChallengeState(undefined, now), 'missing');
  assert.equal(wipeChallengeState({}, now), 'missing');
  // A code without the phrase step having happened is not a challenge.
  assert.equal(wipeChallengeState({ ...live, phraseConfirmedAt: undefined }, now), 'missing');
  // Timed out.
  assert.equal(wipeChallengeState({ ...live, expiresAt: new Date(now.getTime() - 1).toISOString() }, now), 'expired');
  assert.equal(wipeChallengeState({ ...live, expiresAt: undefined }, now), 'expired');
  // Guessed at five times.
  assert.equal(wipeChallengeState({ ...live, attempts: 5 }, now), 'locked');
  assert.equal(wipeChallengeState({ ...live, attempts: 99 }, now), 'locked');
  assert.equal(wipeChallengeState({ ...live, attempts: 4 }, now), 'ready');
});

test('a spent challenge cannot be replayed', () => {
  // The route clears the session challenge the moment the code matches, before
  // anything is deleted. What is left behind must not validate again.
  const spent = undefined;
  assert.equal(wipeChallengeState(spent), 'missing');
  assert.match(apiSource, /req\.session\.databaseWipe = undefined;\s*\n\s*await saveSession\(req\);\s*\n\s*\n\s*let backup;/);
});

test('the wipe empties every listed collection and leaves only the acting admin', async () => {
  const adminId = 'admin-1';
  const collections = [
    ['Product', fakeCollection([{ _id: 'p1' }, { _id: 'p2' }, { _id: 'p3' }])],
    ['Order', fakeCollection([{ _id: 'o1' }, { _id: 'o2' }])],
    ['StoreSetting', fakeCollection([{ _id: 's1' }])],
    ['SupportTicket', fakeCollection([{ _id: 't1' }, { _id: 't2' }])],
    ['Notification', fakeCollection([{ _id: 'n1' }])],
    ['AdminLog', fakeCollection([{ _id: 'l1' }])]
  ];
  const User = fakeCollection([
    { _id: adminId, role: 'admin', passwordHash: 'hash-kept', twoFactor: { enabled: true, secretEncrypted: 'v1.x.y.z' } },
    { _id: 'customer-1', role: 'customer' },
    { _id: 'customer-2', role: 'customer' },
    { _id: 'other-admin', role: 'admin' }
  ]);

  const removed = await executeDatabaseWipe({ collections, User, adminId });

  for (const [name, collection] of collections) {
    assert.equal(collection.rows.length, 0, `${name} must be empty afterwards`);
  }
  assert.deepEqual(removed, {
    Product: 3, Order: 2, StoreSetting: 1, SupportTicket: 2, Notification: 1, AdminLog: 1, User: 3
  });

  // The acting admin is the only account left, and left whole: the fields they
  // log back in with are on this same document.
  assert.equal(User.rows.length, 1);
  assert.equal(String(User.rows[0]._id), adminId);
  assert.equal(User.rows[0].role, 'admin');
  assert.equal(User.rows[0].passwordHash, 'hash-kept');
  assert.equal(User.rows[0].twoFactor.secretEncrypted, 'v1.x.y.z');
});

/**
 * Mongoose drops an `undefined` value out of a filter rather than matching
 * nothing: `findOne({ _id: undefined })` asks for *any* user. In the wipe that
 * would mean preserving an account nobody chose and deleting every other one,
 * so the id is validated before it is ever queried with.
 */
test('the wipe will not query for an admin with a missing or malformed id', () => {
  const mongoose = require('mongoose');
  const { User } = require('../src/models');
  // The hazard is real: an undefined id never becomes "match nothing". It is
  // either dropped from the filter or left as an undefined value, and either
  // way the query carries no usable constraint on _id -- so it selects whatever
  // the collection returns first rather than failing.
  const filter = User.findById(undefined).getFilter();
  assert.ok(
    !('_id' in filter) || filter._id === undefined,
    'an undefined id leaves no real _id constraint, so the query matches any user'
  );
  // So the guard refuses those ids up front rather than running that query.
  const guard = apiSource.slice(apiSource.indexOf('async function assertLiveAdmin(req)'));
  const body = guard.slice(0, guard.indexOf('\n}'));
  assert.match(body, /if \(!mongoose\.isValidObjectId\(adminId\)\) throw new AppError/);
  assert.ok(body.indexOf('isValidObjectId') < body.indexOf('User.findOne'), 'the id must be checked before it is queried with');
  // Every shape a missing or malformed session id actually takes is refused.
  // (Numbers are castable to an ObjectId and so pass this check; a session id
  // is only ever the string form, and a number would find no admin anyway.)
  for (const bad of [undefined, null, '', 'not-an-id', '0', {}, []]) {
    assert.equal(mongoose.isValidObjectId(bad), false, `${JSON.stringify(bad)} must be refused`);
  }
  assert.equal(mongoose.isValidObjectId('507f1f77bcf86cd799439011'), true, 'a real id still passes');
});

test('the wipe refuses to run when it has no admin account to preserve', async () => {
  const User = fakeCollection([{ _id: 'a' }, { _id: 'b' }]);
  await assert.rejects(
    () => executeDatabaseWipe({ collections: [], User, adminId: null }),
    /refusing to wipe without an admin account/
  );
  // Nothing was touched.
  assert.equal(User.rows.length, 2);
});

test('the wipe names its collections instead of dropping the database', () => {
  // A drop would take the admin account, the indexes and the validators with
  // it. The list must be explicit, and must not include User (handled apart).
  assert.match(apiSource, /const DATABASE_WIPE_MODELS = \(\) => \[/);
  const list = apiSource.slice(apiSource.indexOf('const DATABASE_WIPE_MODELS'));
  const block = list.slice(0, list.indexOf('];'));
  for (const model of ['Product', 'Order', 'Payment', 'StoreSetting', 'SupportTicket', 'Notification', 'Cart', 'Wallet', 'Address', 'Review', 'Campaign', 'AnalyticsEvent']) {
    assert.match(block, new RegExp(`'${model}'`), `${model} must be wiped`);
  }
  assert.doesNotMatch(block, /\['User',/, 'User is handled separately, never bulk-deleted');
  assert.doesNotMatch(apiSource, /dropDatabase|db\.drop\(/);
});

test('both wipe endpoints sit behind an admin-only, actively authenticated session', () => {
  // Everything under /admin already runs requireAuth, which re-reads the role
  // and status from the database and checks the session is still on the
  // account -- a replayed cookie for a revoked session does not pass it.
  assert.match(apiSource, /router\.use\('\/admin', requireAuth, requireRole\('admin', 'product_manager'\), adminLimiter\)/);
  // ...and each wipe route additionally excludes product_manager.
  assert.match(apiSource, /router\.post\('\/admin\/database-wipe\/request', requireRole\('admin'\)/);
  assert.match(apiSource, /router\.post\('\/admin\/database-wipe\/confirm', requireRole\('admin'\)/);
  // Both are rate limited on top of the admin limiter.
  assert.match(apiSource, /database-wipe\/request', requireRole\('admin'\), authLimiter, recoveryIdentityLimiter/);
  assert.match(apiSource, /database-wipe\/confirm', requireRole\('admin'\), authLimiter, recoveryIdentityLimiter/);
  // And the role and session are re-checked inside the handler at execution time.
  assert.match(apiSource, /const admin = await assertLiveAdmin\(req\);/);
});

test('a non-admin session is refused by the role guard the wipe routes use', () => {
  const guard = requireRole('admin');
  const run = (sessionUser) => {
    let outcome = 'allowed';
    guard(
      { session: { user: sessionUser }, originalUrl: '/api/admin/database-wipe/confirm' },
      {},
      (error) => { if (error) outcome = error.statusCode || 'error'; }
    );
    return outcome;
  };
  // Signed in, wrong role: 403. Signing in again would change nothing.
  assert.equal(run({ role: 'customer' }), 403);
  assert.equal(run({ role: 'product_manager' }), 403);
  assert.equal(run({ role: 'support' }), 403);
  // Not signed in at all: 401. The guard used to answer 403 here too, which
  // told a logged-out caller their *role* was the problem and left anything
  // driving this API unable to tell "log in again" from "never allowed".
  assert.equal(run(null), 401);
  assert.equal(run(undefined), 401);
  assert.equal(run({ role: 'admin' }), 'allowed');
});

test('the code is sent to the admin s own verified mobile through the shared SMS helper', () => {
  const request = apiSource.slice(apiSource.indexOf("router.post('/admin/database-wipe/request'"));
  const handler = request.slice(0, request.indexOf("router.post('/admin/database-wipe/confirm'"));
  // The admin's own number, and only if it has actually been verified.
  assert.match(handler, /normalizeIranMobile\(admin\.mobile\)/);
  assert.match(handler, /!mobile \|\| !admin\.mobileVerifiedAt/);
  // The same templated verify send every other code in the shop uses.
  assert.match(handler, /sendSiteSms\('registerOtp', mobile, \{ code \}\)/);
  assert.match(handler, /ensureSmsDeliveryConfigured\('verify'\)/);
  // A resend cannot be used to spam the admin's phone.
  assert.match(handler, /60 \* 1000/);
  // The code is stored hashed, never in the clear.
  assert.match(handler, /codeHash: accountCodeHash\('database-wipe', admin\._id, code\)/);
  assert.doesNotMatch(handler, /databaseWipe = \{[^}]*\bcode,/);
});

test('a full backup is taken before anything is deleted, and a failed backup cancels the wipe', () => {
  const confirm = apiSource.slice(apiSource.indexOf("router.post('/admin/database-wipe/confirm'"));
  const backupAt = confirm.indexOf('createDatabaseBackup');
  const deleteAt = confirm.indexOf('executeDatabaseWipe');
  assert.ok(backupAt > 0 && deleteAt > 0, 'both steps must be present');
  assert.ok(backupAt < deleteAt, 'the backup must run before the deletion');
  assert.match(confirm, /هیچ داده‌ای حذف نشد/);
  // The failure path throws, so the deletion below is never reached.
  assert.match(confirm, /catch \(error\) \{\s*await logDatabaseWipeAttempt\(req, 'confirm', 'backup-failed'/);
});

test('the backup is written outside every directory the app serves or accepts uploads into', () => {
  const backup = source('src/services/databaseBackup.js');
  assert.match(backup, /BACKUP_ROOT = path\.resolve\(__dirname, '\.\.', '\.\.', 'backups'\)/);
  // public/ is the only statically served tree, and uploads land inside it.
  assert.doesNotMatch(backup, /'public'/);
  assert.match(source('.gitignore'), /^backups\/$/m);
  const server = source('server.js');
  assert.doesNotMatch(server, /express\.static\([^)]*backups/);
});

test('every attempt on the wipe is logged, refusals included', () => {
  // audit() records successes only; the refused attempts are the interesting
  // ones here, so each outcome is written explicitly.
  for (const outcome of ['wrong-phrase', 'no-verified-mobile', 'cooldown', 'sms-failed', 'no-challenge', 'too-many-attempts', 'wrong-code', 'backup-failed', 'completed']) {
    assert.match(apiSource, new RegExp(`logDatabaseWipeAttempt\\(req, '(request|confirm)', '${outcome}'`), `${outcome} must be logged`);
  }
  const logger = apiSource.slice(apiSource.indexOf('async function logDatabaseWipeAttempt'));
  const body = logger.slice(0, logger.indexOf('\n}'));
  for (const field of ['admin:', 'ip:', 'userAgent:', 'sessionId:']) {
    assert.match(body, new RegExp(field.replace(':', ':')), `${field} must be recorded`);
  }
  assert.match(body, /AdminLog\.create\(entry\)/);
});

test('every other session in the shop is invalidated, and the admin keeps only their own', () => {
  const confirm = apiSource.slice(apiSource.indexOf("router.post('/admin/database-wipe/confirm'"));
  assert.match(confirm, /sessions'\)[\s\S]{0,120}deleteMany\(\{ _id: \{ \$ne: req\.sessionID \} \}\)/);
  assert.match(confirm, /activeSessions: currentSession/);
  assert.match(confirm, /filter\(\(entry\) => entry\.sessionId === req\.sessionID\)/);
});

test('the admin is shown exactly what was wiped and when', () => {
  const confirm = apiSource.slice(apiSource.indexOf("router.post('/admin/database-wipe/confirm'"));
  for (const field of ['completedAt', 'removed', 'removedTotal', 'clearedSessions', 'preservedAdmin', 'backup']) {
    assert.match(confirm, new RegExp(`\\b${field}[,:]`), `the response must report ${field}`);
  }
});

test('the warning lists every category of data by name, and the panel and server agree', () => {
  assert.ok(DATABASE_WIPE_CATEGORIES.length >= 10);
  for (const category of DATABASE_WIPE_CATEGORIES) {
    assert.ok(adminClient.includes(category), `the dialog must name: ${category}`);
  }
  // The phrase the panel asks for is the phrase the server checks.
  assert.ok(adminClient.includes(`const DATABASE_WIPE_PHRASE = '${DATABASE_WIPE_PHRASE}'`));
});

test('the panel cannot send the request until the phrase is exactly right', () => {
  const flow = adminClient.slice(adminClient.indexOf('function openDatabaseWipeFlow'));
  // The button ships disabled and is only enabled by an exact match.
  assert.match(flow, /data-wipe-request disabled/);
  assert.match(flow, /submit\.disabled = input\.value\.trim\(\)\.replace\(\/\\s\+\/g, ' '\) !== DATABASE_WIPE_PHRASE/);
  // The second step is only ever reached from the first one's response.
  assert.match(flow, /const result = await api\('\/admin\/database-wipe\/request'[\s\S]{0,200}renderCodeStep\(result\)/);
  assert.match(flow, /api\('\/admin\/database-wipe\/confirm'/);
});

test('the backup writer refuses to run without an open database connection', async () => {
  const { createDatabaseBackup } = require('../src/services/databaseBackup');
  await assert.rejects(() => createDatabaseBackup({ reason: 'test' }), /connection is not open/);
});

test('the backup writer produces one file per collection plus a manifest', async () => {
  // Exercised against a stand-in for the driver, so the file layout the
  // operator has to restore from is actually asserted rather than assumed.
  const mongoose = require('mongoose');
  const previous = Object.getOwnPropertyDescriptor(mongoose, 'connection');
  const rows = { products: [{ _id: 'p1', title: 'x' }], orders: [{ _id: 'o1' }, { _id: 'o2' }] };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'chavill-backup-'));
  Object.defineProperty(mongoose, 'connection', {
    configurable: true,
    value: {
      readyState: 1,
      db: {
        databaseName: 'chavill-test',
        listCollections: () => ({ toArray: async () => [{ name: 'products', type: 'collection' }, { name: 'orders', type: 'collection' }, { name: 'system.views', type: 'collection' }] }),
        collection: (name) => ({ find: () => ({ toArray: async () => rows[name] || [] }) })
      }
    }
  });
  try {
    const { createDatabaseBackup } = require('../src/services/databaseBackup');
    const result = await createDatabaseBackup({ reason: 'test', actorId: 'admin-1' });
    assert.equal(result.documentCount, 3);
    assert.equal(result.collections.length, 2, 'system collections are skipped');
    const manifest = JSON.parse(fs.readFileSync(path.join(result.directory, 'manifest.json'), 'utf8'));
    assert.equal(manifest.database, 'chavill-test');
    assert.equal(manifest.documentCount, 3);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(result.directory, 'products.json'), 'utf8')), rows.products);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(result.directory, 'orders.json'), 'utf8')), rows.orders);
    fs.rmSync(result.directory, { recursive: true, force: true });
  } finally {
    if (previous) Object.defineProperty(mongoose, 'connection', previous);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
