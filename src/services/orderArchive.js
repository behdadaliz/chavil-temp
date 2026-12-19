const { Order } = require('../models');
const logger = require('../utils/logger');

/**
 * Customer-facing order visibility and soft-archival policy.
 *
 * CRITICAL GUARANTEE: Orders are NEVER automatically deleted from the database.
 * Every order remains stored permanently in MongoDB and remains permanently
 * visible in the Admin Panel unless an admin explicitly deletes it.
 *
 * Customer-facing visibility windows (evaluated dynamically at read time so the
 * UI, item count, and empty-state condition are always 100% synchronized):
 *
 * 1. SHORT WINDOW (7 days / 1 week):
 *    Orders with status Cancelled (`canceled`), Completed (`delivered`), or
 *    Unpaid (`failed` / `cancelled` payment status, abandoned, or expired pending).
 *
 * 2. LONG WINDOW (30 days / 1 month):
 *    All other orders (e.g. paid, processing, shipped, active pending, refunded, custom).
 */

const SHORT_RETENTION_DAYS = 7;
const LONG_RETENTION_DAYS = 30;
const ARCHIVE_AFTER_DAYS = SHORT_RETENTION_DAYS;
const ABANDONED_ARCHIVE_AFTER_HOURS = SHORT_RETENTION_DAYS * 24;
const TERMINAL_STATUS = 'delivered';
const CANCELLED_STATUS = 'canceled';
const UNPAID_PAYMENT_STATUSES = new Set(['failed', 'cancelled']);
const SWEEP_INTERVAL_MS = 6 * 60 * 60 * 1000;

function toValidTimestamp(value) {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

/** Cutoff date for 7-day short-retention orders (cancelled, completed, unpaid). */
function shortRetentionCutoff(now = Date.now()) {
  return new Date(now - SHORT_RETENTION_DAYS * 24 * 60 * 60 * 1000);
}

/** Cutoff date for 30-day long-retention orders (all other statuses). */
function longRetentionCutoff(now = Date.now()) {
  return new Date(now - LONG_RETENTION_DAYS * 24 * 60 * 60 * 1000);
}

/** Backward-compatible alias for the short cutoff. */
function archiveCutoff(now = Date.now()) {
  return shortRetentionCutoff(now);
}

/** Backward-compatible alias for the abandoned/unpaid cutoff. */
function abandonedCutoff(now = Date.now()) {
  return shortRetentionCutoff(now);
}

/**
 * Determine whether an order falls under the 7-day user visibility window:
 * - Cancelled (`status === 'canceled'`)
 * - Completed (`status === 'delivered'`)
 * - Unpaid / Failed / Expired (`paymentStatus` in `failed`/`cancelled`,
 *   `abandonedAt` set, or `status === 'pending'` with unpaid/expired reservation)
 */
function isShortRetentionOrder(order, now = Date.now()) {
  if (!order || typeof order !== 'object') return false;
  const status = String(order.status || '').toLowerCase();
  const paymentStatus = String(order.paymentStatus || '').toLowerCase();
  if (status === CANCELLED_STATUS || status === TERMINAL_STATUS) return true;
  if (UNPAID_PAYMENT_STATUSES.has(paymentStatus)) return true;
  if (order.abandonedAt) return true;
  if (status === 'pending' && paymentStatus !== 'success') {
    const reservationExpiry = toValidTimestamp(order.stockReservationExpiresAt);
    if (reservationExpiry === null || reservationExpiry <= now) return true;
  }
  return false;
}

/**
 * The reference timestamp from which an order's user-facing age is measured.
 * For short-retention orders we measure from the state timestamp when available
 * (abandonedAt / canceledAt / deliveredAt) and fall back to createdAt.
 * For all other orders we measure from createdAt (falling back to updatedAt).
 */
function orderVisibilityTimestamp(order, shortRetention = false) {
  if (!order || typeof order !== 'object') return null;
  if (shortRetention) {
    return toValidTimestamp(order.abandonedAt)
      ?? toValidTimestamp(order.canceledAt)
      ?? toValidTimestamp(order.deliveredAt)
      ?? toValidTimestamp(order.createdAt)
      ?? toValidTimestamp(order.updatedAt);
  }
  return toValidTimestamp(order.createdAt) ?? toValidTimestamp(order.updatedAt);
}

/**
 * Pure predicate deciding whether an order should appear in the customer's
 * order list at `now`. Never mutates or deletes the order.
 */
function isOrderVisibleToUser(order, now = Date.now()) {
  if (!order || typeof order !== 'object') return false;
  if (order.deletedAt) return false;
  const shortRetention = isShortRetentionOrder(order, now);
  const referenceMs = orderVisibilityTimestamp(order, shortRetention);
  if (referenceMs === null) return true;
  const maxAgeMs = (shortRetention ? SHORT_RETENTION_DAYS : LONG_RETENTION_DAYS) * 24 * 60 * 60 * 1000;
  return (now - referenceMs) < maxAgeMs;
}

/**
 * Filter a list of orders down to the exact set visible to the customer.
 * Ensures the array length, count badge, latest-order card, and empty-state
 * condition all stay 100% synchronized.
 */
function filterVisibleUserOrders(orders = [], now = Date.now()) {
  if (!Array.isArray(orders)) return [];
  return orders.filter((order) => isOrderVisibleToUser(order, now));
}

/** Query filter for marking soft-archived orders (never deletes from DB). */
function archivableFilter(now = Date.now()) {
  const shortCutoff = shortRetentionCutoff(now);
  const longCutoff = longRetentionCutoff(now);
  const past = (value) => ({ $exists: true, $ne: null, $lt: value });
  return {
    deletedAt: { $exists: false },
    archivedAt: { $exists: false },
    $or: [
      { status: TERMINAL_STATUS, deliveredAt: past(shortCutoff) },
      { status: TERMINAL_STATUS, deliveredAt: { $exists: false }, createdAt: past(shortCutoff) },
      { status: CANCELLED_STATUS, canceledAt: past(shortCutoff) },
      { status: CANCELLED_STATUS, abandonedAt: past(shortCutoff) },
      { status: CANCELLED_STATUS, canceledAt: { $exists: false }, abandonedAt: { $exists: false }, createdAt: past(shortCutoff) },
      { paymentStatus: { $in: ['failed', 'cancelled'] }, createdAt: past(shortCutoff) },
      { status: 'pending', paymentStatus: { $ne: 'success' }, createdAt: past(shortCutoff) },
      { createdAt: past(longCutoff) }
    ]
  };
}

async function previewOrderArchive(now = Date.now()) {
  const orders = await Order.find(archivableFilter(now))
    .select('_id orderNumber finalAmount status paymentStatus deliveredAt canceledAt abandonedAt createdAt')
    .lean();
  const shortCutoff = shortRetentionCutoff(now);
  return {
    count: orders.length,
    totalValue: orders.reduce((sum, order) => sum + Number(order.finalAmount || 0), 0),
    orders: orders.map((order) => ({
      id: String(order._id),
      orderNumber: order.orderNumber,
      status: order.status,
      reason: isShortRetentionOrder(order, now)
        ? (order.abandonedAt && new Date(order.abandonedAt) < shortCutoff
          ? 'abandoned'
          : order.status === CANCELLED_STATUS
            ? 'canceled'
            : order.status === TERMINAL_STATUS
              ? 'delivered'
              : 'unpaid')
        : 'retention_30d',
      deliveredAt: order.deliveredAt,
      canceledAt: order.canceledAt,
      abandonedAt: order.abandonedAt,
      createdAt: order.createdAt,
      finalAmount: order.finalAmount
    }))
  };
}

/** Soft-mark old orders with archivedAt without ever deleting any DB record. */
async function runOrderArchiveSweep(now = Date.now()) {
  const result = await Order.updateMany(archivableFilter(now), { $currentDate: { archivedAt: true } });
  const archived = Number(result.modifiedCount ?? result.nModified ?? 0);
  if (archived > 0) {
    logger.info('orders soft-archived from customer list', {
      archived,
      shortRetentionDays: SHORT_RETENTION_DAYS,
      longRetentionDays: LONG_RETENTION_DAYS
    });
  }
  return archived;
}

let sweepTimer;

function startOrderArchiveSweep() {
  if (sweepTimer) return sweepTimer;
  const run = () => runOrderArchiveSweep().catch((error) => logger.warn('order archive sweep failed', { error: error.message }));
  run();
  sweepTimer = setInterval(run, SWEEP_INTERVAL_MS);
  sweepTimer.unref?.();
  return sweepTimer;
}

module.exports = {
  SHORT_RETENTION_DAYS,
  LONG_RETENTION_DAYS,
  ARCHIVE_AFTER_DAYS,
  ABANDONED_ARCHIVE_AFTER_HOURS,
  TERMINAL_STATUS,
  CANCELLED_STATUS,
  shortRetentionCutoff,
  longRetentionCutoff,
  archiveCutoff,
  abandonedCutoff,
  isShortRetentionOrder,
  orderVisibilityTimestamp,
  isOrderVisibleToUser,
  filterVisibleUserOrders,
  archivableFilter,
  previewOrderArchive,
  runOrderArchiveSweep,
  startOrderArchiveSweep
};
