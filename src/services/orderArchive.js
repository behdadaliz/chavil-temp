const { Order } = require('../models');
const logger = require('../utils/logger');

/**
 * Retiring finished orders from the customer's own list.
 *
 * WHAT THIS DOES NOT DO: it does not delete anything. The request was that old
 * completed orders stop appearing in the customer's «سفارش‌ها» list. Deleting
 * the documents would also have taken them out of the admin panel, the growth
 * dashboard, revenue reporting, the CSV and spreadsheet exports and whatever
 * accounting records the shop is obliged to keep -- silently, and with no way
 * back. So an order is marked with `archivedAt` and simply stops being listed
 * for the customer. Everything else still sees it, unchanged.
 *
 * An order qualifies on one of three clocks.
 *
 * 1. DELIVERED, thirty days after `deliveredAt`. The terminal state of a
 *    successful order.
 *
 * 2. CANCELLED, thirty days after `canceledAt`. The other terminal state, on
 *    the identical clock and through the identical mechanism -- a cancelled
 *    order is just as finished as a delivered one, and just as unwelcome in a
 *    customer's list a month later. It is deliberately the same sweep and the
 *    same `archivedAt` flag rather than a second parallel cleanup, so there is
 *    one rule to reason about and one place it can be wrong.
 *
 * 3. ABANDONED, a single day after `abandonedAt`. This is the narrow case of a
 *    checkout whose stock reservation expired with nobody ever paying: never
 *    completed, never genuinely cancelled by a person, and of no interest to
 *    anyone once the units are back on the shelf. Thirty days of those in a
 *    customer's order list is thirty days of rows that only ever say "this did
 *    not happen". A day is long enough for the customer to come back, see why
 *    the attempt failed and start again; after that it is noise. Only the
 *    reservation sweep sets `abandonedAt`, so nothing an admin or a customer
 *    cancels deliberately can ever be caught by this shorter clock.
 *
 * Each timestamp is stamped once, at the moment the order reached that state,
 * and never moved -- so an order finished long ago and edited yesterday is
 * still measured from when it finished, not from the edit. An order missing
 * the relevant timestamp is never archived, which is what keeps historical
 * orders from before these fields existed visible rather than disappearing on
 * the first sweep.
 */

const ARCHIVE_AFTER_DAYS = 30;
const ABANDONED_ARCHIVE_AFTER_HOURS = 24;
const TERMINAL_STATUS = 'delivered';
const CANCELLED_STATUS = 'canceled';
const SWEEP_INTERVAL_MS = 6 * 60 * 60 * 1000; // four times a day is ample

/** The moment an order must have finished before to qualify. */
function archiveCutoff(now = Date.now()) {
  return new Date(now - ARCHIVE_AFTER_DAYS * 24 * 60 * 60 * 1000);
}

/** The same, on the abandoned checkout's much shorter clock. */
function abandonedCutoff(now = Date.now()) {
  return new Date(now - ABANDONED_ARCHIVE_AFTER_HOURS * 60 * 60 * 1000);
}

/** The exact query, shared by the dry run and the real one. */
function archivableFilter(now = Date.now()) {
  const past = (value) => ({ $exists: true, $ne: null, $lt: value });
  return {
    archivedAt: { $exists: false },
    $or: [
      { status: TERMINAL_STATUS, deliveredAt: past(archiveCutoff(now)) },
      { status: CANCELLED_STATUS, canceledAt: past(archiveCutoff(now)) },
      // Abandoned checkouts are always cancelled too, so this is a narrowing of
      // the clause above rather than a new status -- whichever cutoff it
      // reaches first archives it.
      { status: CANCELLED_STATUS, abandonedAt: past(abandonedCutoff(now)) }
    ]
  };
}

/**
 * What the next sweep would touch, without touching it.
 *
 * Kept as a real exported function rather than a one-off script so the first
 * run on live data can be looked at before it is trusted.
 */
async function previewOrderArchive(now = Date.now()) {
  const orders = await Order.find(archivableFilter(now))
    .select('_id orderNumber finalAmount status deliveredAt canceledAt abandonedAt')
    .lean();
  return {
    count: orders.length,
    totalValue: orders.reduce((sum, order) => sum + Number(order.finalAmount || 0), 0),
    orders: orders.map((order) => ({
      id: String(order._id),
      orderNumber: order.orderNumber,
      status: order.status,
      // Which of the three clocks caught this one, so a dry run on live data
      // can be read without inferring it from the dates.
      reason: order.abandonedAt && order.abandonedAt < abandonedCutoff(now)
        ? 'abandoned'
        : order.status === CANCELLED_STATUS ? 'canceled' : 'delivered',
      deliveredAt: order.deliveredAt,
      canceledAt: order.canceledAt,
      abandonedAt: order.abandonedAt,
      finalAmount: order.finalAmount
    }))
  };
}

/** Mark everything that qualifies. Returns how many were newly archived. */
async function runOrderArchiveSweep(now = Date.now()) {
  const result = await Order.updateMany(archivableFilter(now), { $currentDate: { archivedAt: true } });
  const archived = Number(result.modifiedCount ?? result.nModified ?? 0);
  if (archived > 0) logger.info('orders archived from the customer list', { archived, afterDays: ARCHIVE_AFTER_DAYS });
  return archived;
}

let sweepTimer;

/**
 * Start the periodic sweep, following the same shape as the payment
 * reservation sweep: run once at boot, then on an interval, with the timer
 * unref'd so it never holds the process open.
 */
function startOrderArchiveSweep() {
  if (sweepTimer) return sweepTimer;
  const run = () => runOrderArchiveSweep().catch((error) => logger.warn('order archive sweep failed', { error: error.message }));
  run();
  sweepTimer = setInterval(run, SWEEP_INTERVAL_MS);
  sweepTimer.unref?.();
  return sweepTimer;
}

module.exports = {
  ARCHIVE_AFTER_DAYS,
  ABANDONED_ARCHIVE_AFTER_HOURS,
  TERMINAL_STATUS,
  CANCELLED_STATUS,
  archiveCutoff,
  abandonedCutoff,
  archivableFilter,
  previewOrderArchive,
  runOrderArchiveSweep,
  startOrderArchiveSweep
};
