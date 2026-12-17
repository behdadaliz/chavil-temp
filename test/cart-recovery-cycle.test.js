const test = require('node:test');
const assert = require('node:assert/strict');
const {
  CYCLE_MS,
  FIRST_DELAY_MS,
  SECOND_SEND_OFFSET_MS,
  ensureRecoveryCycle
} = require('../src/services/cartRecovery');

test('چرخه پیام سبد خرید فقط چهارده روز باز می‌ماند', () => {
  const now = new Date('2026-08-04T00:00:00.000Z');
  const cart = { recovery: {}, updatedAt: now };
  const recovery = ensureRecoveryCycle(cart, now);

  assert.equal(new Date(recovery.nextAttemptAt).getTime() - now.getTime(), FIRST_DELAY_MS);
  assert.equal(new Date(recovery.cycleEndsAt).getTime() - now.getTime(), CYCLE_MS);
  assert.equal(SECOND_SEND_OFFSET_MS, 7 * 24 * 60 * 60 * 1000);
  assert.ok(SECOND_SEND_OFFSET_MS < CYCLE_MS);
});

test('اجرای دوباره کارگر، زمان چرخه موجود را از نو شروع نمی‌کند', () => {
  const startedAt = new Date('2026-08-01T00:00:00.000Z');
  const nextAttemptAt = new Date('2026-08-08T00:00:00.000Z');
  const cycleEndsAt = new Date('2026-08-15T00:00:00.000Z');
  const cart = {
    recovery: { stage: 1, cycleStartedAt: startedAt, nextAttemptAt, cycleEndsAt },
    updatedAt: new Date('2026-08-04T00:00:00.000Z')
  };

  const recovery = ensureRecoveryCycle(cart, new Date('2026-08-05T00:00:00.000Z'));
  assert.equal(recovery.stage, 1);
  assert.equal(recovery.cycleStartedAt, startedAt);
  assert.equal(recovery.nextAttemptAt, nextAttemptAt);
  assert.equal(recovery.cycleEndsAt, cycleEndsAt);
});
