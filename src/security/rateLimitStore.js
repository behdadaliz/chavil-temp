const { createClient } = require('redis');
const { RedisStore } = require('rate-limit-redis');
const env = require('../config/env');
const logger = require('../utils/logger');

let client;
let connectPromise;

if (env.redisUrl) {
  client = createClient({
    url: env.redisUrl,
    socket: { connectTimeout: 5000, reconnectStrategy: (retries) => Math.min(250 * (retries + 1), 5000) }
  });
  client.on('error', (error) => logger.error('security.redis.error', { error: error.message }));
  client.on('reconnecting', () => logger.warn('security.redis.reconnecting'));
}

function rateLimitStore(prefix) {
  if (!client) return undefined;
  return new RedisStore({
    prefix: `chavill:rate-limit:${prefix}:`,
    sendCommand: (...args) => client.sendCommand(args)
  });
}

async function connectRateLimitStore() {
  if (!client || client.isReady) return;
  if (!connectPromise) {
    connectPromise = client.connect()
      .then(() => logger.info('security.redis.connected'))
      .catch((error) => {
        connectPromise = undefined;
        throw error;
      });
  }
  await connectPromise;
}

function rateLimitStoreStatus() {
  if (!client) return 'memory';
  return client.isReady ? 'redis' : 'redis-disconnected';
}

async function closeRateLimitStore() {
  if (client?.isOpen) await client.quit();
}

module.exports = { rateLimitStore, connectRateLimitStore, closeRateLimitStore, rateLimitStoreStatus };
