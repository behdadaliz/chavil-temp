const env = require('../config/env');
const crypto = require('crypto');
const logger = require('../utils/logger');
const { Cart, JobLock } = require('../models');
const { sendSiteSms } = require('./smsProvider');

const FIRST_DELAY_MS = 24 * 60 * 60 * 1000;
const SECOND_SEND_OFFSET_MS = 7 * 24 * 60 * 60 * 1000;
const CYCLE_MS = 14 * 24 * 60 * 60 * 1000;
const RETRY_DELAY_MS = 2 * 60 * 60 * 1000;
const INTERVAL_MS = 15 * 60 * 1000;
const LEASE_MS = 45 * 60 * 1000;
let timer;
let running = false;
const workerId = `${process.pid}:${crypto.randomUUID()}`;

async function acquireLease() {
  const now = new Date();
  try {
    const lease = await JobLock.findOneAndUpdate(
      { key: 'cart-recovery', $or: [{ lockUntil: { $lte: now } }, { owner: workerId }] },
      { $set: { owner: workerId, lockUntil: new Date(Date.now() + LEASE_MS) } },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );
    return lease?.owner === workerId;
  } catch (error) {
    if (error?.code === 11000) return false;
    throw error;
  }
}

async function releaseLease() {
  await JobLock.updateOne(
    { key: 'cart-recovery', owner: workerId },
    { $set: { lockUntil: new Date(0) } }
  ).catch(() => {});
}

function recoveryUrl(medium) {
  return `${env.appUrl}/cart?utm_source=cart-recovery&utm_medium=${medium}&utm_campaign=abandoned-cart`;
}

function smsAvailable() {
  return env.smsProvider === 'mock' || (env.smsProvider === 'smsir' && env.smsIr.apiKey && env.smsIr.lineNumber);
}

async function deliver(cart) {
  const user = cart.user;
  const itemTitles = cart.items.map((item) => item.product?.title).filter(Boolean);
  if (!user || !itemTitles.length || user.preferences?.newsletter?.enabled === false) return false;
  if ([0, 1].includes(Number(cart.recovery?.stage || 0)) && user.mobile && smsAvailable()) {
    await sendSiteSms('cartRecovery', user.mobile, { url: recoveryUrl('sms') });
    return true;
  }
  return false;
}

function ensureRecoveryCycle(cart, now = new Date()) {
  const recovery = cart.recovery || {};
  const startedAt = recovery.cycleStartedAt || cart.updatedAt || now;
  recovery.cycleStartedAt = startedAt;
  recovery.cycleEndsAt = recovery.cycleEndsAt || new Date(new Date(startedAt).getTime() + CYCLE_MS);
  recovery.nextAttemptAt = recovery.nextAttemptAt || new Date(new Date(startedAt).getTime() + FIRST_DELAY_MS);
  cart.recovery = recovery;
  return recovery;
}

async function runCartRecovery() {
  if (running) return;
  running = true;
  let leased = false;
  try {
    leased = await acquireLease();
    if (!leased) return;
    const carts = await Cart.find({
      'items.0': { $exists: true },
      'recovery.stage': { $lt: 2 },
      'recovery.nextAttemptAt': { $lte: new Date() }
    }).populate('user', 'fullName mobile status preferences.newsletter.enabled').populate('items.product', 'title status stock deletedAt').limit(50);
    for (const cart of carts) {
      const now = new Date();
      const recovery = ensureRecoveryCycle(cart, now);
      if (new Date(recovery.cycleEndsAt).getTime() <= now.getTime()) {
        recovery.stage = 2;
        recovery.nextAttemptAt = undefined;
        recovery.stoppedAt = now;
        await cart.save();
        continue;
      }
      cart.items = cart.items.filter((item) => item.product && item.product.status === 'active' && !item.product.deletedAt && item.product.stock > 0);
      if (!cart.items.length || cart.user?.status !== 'active') {
        recovery.stage = 2;
        recovery.nextAttemptAt = undefined;
        recovery.recoveredAt = now;
        await cart.save();
        continue;
      }
      try {
        const sent = await deliver(cart);
        recovery.stage = sent ? Math.min(2, Number(recovery.stage || 0) + 1) : 2;
        recovery.lastSentAt = sent ? now : recovery.lastSentAt;
        recovery.nextAttemptAt = sent && recovery.stage < 2
          ? new Date(Math.min(
            new Date(recovery.cycleStartedAt).getTime() + SECOND_SEND_OFFSET_MS,
            new Date(recovery.cycleEndsAt).getTime() - 1
          ))
          : undefined;
        if (recovery.stage >= 2) recovery.stoppedAt = now;
        await cart.save();
      } catch (error) {
        logger.warn('cart recovery delivery failed', { cartId: String(cart._id), error: error.message });
        recovery.nextAttemptAt = new Date(Math.min(
          Date.now() + RETRY_DELAY_MS,
          new Date(recovery.cycleEndsAt).getTime() - 1
        ));
        await cart.save().catch(() => {});
      }
    }
  } finally {
    if (leased) await releaseLease();
    running = false;
  }
}

function startCartRecovery() {
  if (timer) return timer;
  runCartRecovery().catch((error) => logger.warn('cart recovery run failed', { error: error.message }));
  timer = setInterval(() => runCartRecovery().catch((error) => logger.warn('cart recovery run failed', { error: error.message })), INTERVAL_MS);
  timer.unref?.();
  return timer;
}

module.exports = { CYCLE_MS, FIRST_DELAY_MS, SECOND_SEND_OFFSET_MS, ensureRecoveryCycle, runCartRecovery, startCartRecovery };
