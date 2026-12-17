const webpush = require('web-push');
const env = require('../config/env');
const logger = require('../utils/logger');
const { PushSubscription } = require('../models');

/**
 * Web Push delivery.
 *
 * This exists so that the notifications the shop already writes can also reach
 * a device when the site is not open. It rides on the same events: wherever a
 * Notification document is created, the same payload is offered here. Nothing
 * decides separately what is worth pushing -- if it was not worth an in-app
 * notification, it is not worth waking someone's phone.
 *
 * With no VAPID keys configured the whole thing is inert: sendPushToUser()
 * returns without doing anything, and no other code path changes behaviour.
 */

let configured = false;
function ensureConfigured() {
  if (configured || !env.webPush.enabled) return env.webPush.enabled;
  webpush.setVapidDetails(env.webPush.subject, env.webPush.publicKey, env.webPush.privateKey);
  configured = true;
  return true;
}

/**
 * Where tapping the notification should land.
 *
 * The Notification document already carries actionUrl for exactly this, and a
 * resourceType/resourceId pair to fall back on, so the routing here is the same
 * routing the in-app notification list uses.
 */
function notificationTarget(notification = {}) {
  if (notification.actionUrl) return String(notification.actionUrl);
  const id = String(notification.resourceId || '');
  if (notification.resourceType === 'order' && id) return `/tracking?id=${encodeURIComponent(id)}`;
  if (notification.resourceType === 'product' && id) return `/product?id=${encodeURIComponent(id)}`;
  if (notification.resourceType === 'ticket') return '/contact';
  return '/user-panel#notifications';
}

/** The JSON the service worker receives in its push event. */
function pushPayload(notification = {}) {
  return JSON.stringify({
    title: String(notification.title || 'چویل').slice(0, 120),
    body: String(notification.message || '').slice(0, 300),
    url: notificationTarget(notification),
    tag: `${notification.resourceType || 'system'}:${notification.resourceId || notification._id || ''}`,
    category: notification.category || 'system'
  });
}

/**
 * Push one notification to every device an account has registered.
 *
 * Failures are per-device and never thrown: a dead subscription is deleted, and
 * anything else is logged. A caller creating a Notification must not have its
 * own work fail because someone's phone is unreachable.
 */
async function sendPushToUser(userId, notification) {
  if (!ensureConfigured() || !userId) return { sent: 0, removed: 0 };
  const subscriptions = await PushSubscription.find({ user: userId }).lean().catch(() => []);
  if (!subscriptions.length) return { sent: 0, removed: 0 };

  const payload = pushPayload(notification);
  let sent = 0;
  let removed = 0;
  await Promise.all(subscriptions.map(async (row) => {
    try {
      await webpush.sendNotification(
        { endpoint: row.endpoint, keys: { p256dh: row.keys?.p256dh, auth: row.keys?.auth } },
        payload,
        { TTL: 60 * 60 * 24 }
      );
      sent += 1;
    } catch (error) {
      const status = Number(error?.statusCode || 0);
      // 404/410 mean the browser threw the subscription away. It will never
      // work again, so the row goes rather than being retried forever.
      if (status === 404 || status === 410) {
        await PushSubscription.deleteOne({ _id: row._id }).catch(() => {});
        removed += 1;
        return;
      }
      logger.warn('web push failed', { user: String(userId), status, error: error.message });
    }
  }));
  return { sent, removed };
}

/** Fire and forget, for call sites that must not wait on a push service. */
function pushToUserAsync(userId, notification) {
  sendPushToUser(userId, notification).catch((error) => logger.warn('web push dispatch failed', { error: error.message }));
}

/**
 * Where the notification hook lives.
 *
 * It is registered in src/models/index.js, against the schema, before the model
 * is compiled -- Mongoose ignores middleware added to a schema after that, so
 * attaching it from here during startup produced a hook that never ran once.
 * Nothing needs to be attached at boot any more; this service is simply called
 * by that hook, and no-ops when VAPID keys are absent.
 */

module.exports = { sendPushToUser, pushToUserAsync, notificationTarget, pushPayload };
