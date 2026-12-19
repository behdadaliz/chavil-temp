const { createClient } = require('redis');
const rateLimitRedisModule = require('rate-limit-redis');
const { MemoryStore } = require('express-rate-limit');
const env = require('../config/env');
const logger = require('../utils/logger');

const RedisStore = rateLimitRedisModule?.RedisStore || rateLimitRedisModule?.default || rateLimitRedisModule;

let client;
let connectPromise;
let redisDisabledForSession = false;
const registeredStores = [];

if (env.redisUrl) {
  client = createClient({
    url: env.redisUrl,
    socket: {
      connectTimeout: 5000,
      reconnectStrategy: (retries) => {
        if (!env.requireSharedRateLimit && retries >= 3) {
          return new Error('Redis optional connection retries exhausted');
        }
        return Math.min(250 * (retries + 1), 5000);
      }
    }
  });
  client.on('error', (error) => logger.error('security.redis.error', { error: error?.message || String(error) }));
  client.on('reconnecting', () => logger.warn('security.redis.reconnecting'));
}

async function initializePrimaryStore(entry) {
  if (!entry || entry.primaryReady || !entry.options || !client?.isReady) return;
  await entry.primaryStore.init(entry.options);
  entry.primaryReady = true;
}

function createHybridRedisStore(prefix) {
  const fallbackStore = new MemoryStore();
  const primaryStore = new RedisStore({
    prefix: `chavill:rate-limit:${prefix}:`,
    sendCommand: (...args) => client.sendCommand(args)
  });
  const entry = {
    prefix,
    primaryStore,
    options: null,
    primaryReady: false
  };
  registeredStores.push(entry);

  const usePrimary = () => Boolean(client && client.isReady && !redisDisabledForSession && entry.primaryReady);

  return {
    localKeys: false,
    prefix: `chavill:rate-limit:${prefix}:`,
    init(options) {
      entry.options = options;
      if (typeof fallbackStore.init === 'function') fallbackStore.init(options);
      // Do NOT call rate-limit-redis@5 primaryStore.init() while the redis@6 client is closed;
      // RedisStore.init() immediately executes SCRIPT LOAD and throws ClientClosedError.
      if (client?.isReady && !redisDisabledForSession) {
        initializePrimaryStore(entry).catch((error) => {
          logger.warn('security.redis.init_failed', { prefix, error: error?.message || String(error) });
        });
      }
    },
    async get(key) {
      if (usePrimary() && typeof primaryStore.get === 'function') {
        try {
          return await primaryStore.get(key);
        } catch (error) {
          if (env.requireSharedRateLimit) throw error;
          logger.warn('security.redis.fallback', { op: 'get', prefix, error: error?.message });
        }
      }
      return typeof fallbackStore.get === 'function' ? fallbackStore.get(key) : undefined;
    },
    async increment(key) {
      if (usePrimary()) {
        try {
          return await primaryStore.increment(key);
        } catch (error) {
          if (env.requireSharedRateLimit) throw error;
          logger.warn('security.redis.fallback', { op: 'increment', prefix, error: error?.message });
        }
      }
      return fallbackStore.increment(key);
    },
    async decrement(key) {
      if (usePrimary()) {
        try {
          return await primaryStore.decrement(key);
        } catch (error) {
          if (env.requireSharedRateLimit) throw error;
        }
      }
      return fallbackStore.decrement(key);
    },
    async resetKey(key) {
      if (usePrimary()) {
        try {
          return await primaryStore.resetKey(key);
        } catch (error) {
          if (env.requireSharedRateLimit) throw error;
        }
      }
      return fallbackStore.resetKey(key);
    },
    async resetAll() {
      if (usePrimary() && typeof primaryStore.resetAll === 'function') {
        try {
          return await primaryStore.resetAll();
        } catch (error) {
          if (env.requireSharedRateLimit) throw error;
        }
      }
      if (typeof fallbackStore.resetAll === 'function') return fallbackStore.resetAll();
      return undefined;
    },
    shutdown() {
      if (typeof fallbackStore.shutdown === 'function') fallbackStore.shutdown();
    }
  };
}

function rateLimitStore(prefix) {
  if (!client) return undefined;
  return createHybridRedisStore(prefix);
}

async function connectRateLimitStore() {
  if (!client || redisDisabledForSession) return;
  if (!client.isReady) {
    if (!connectPromise) {
      connectPromise = client.connect()
        .then(async () => {
          await Promise.all(registeredStores.map((entry) => initializePrimaryStore(entry)));
          logger.info('security.redis.connected', { stores: registeredStores.length });
        })
        .catch(async (error) => {
          connectPromise = undefined;
          if (!env.requireSharedRateLimit) {
            redisDisabledForSession = true;
            logger.warn('security.redis.unavailable_fallback_memory', {
              error: error?.message || String(error)
            });
            try {
              if (typeof client.destroy === 'function') client.destroy();
              else if (client.isOpen && typeof client.close === 'function') await client.close();
            } catch {}
            return;
          }
          throw error;
        });
    }
    await connectPromise;
    return;
  }
  await Promise.all(registeredStores.map((entry) => initializePrimaryStore(entry)));
}

function rateLimitStoreStatus() {
  if (!client || redisDisabledForSession) return 'memory';
  return client.isReady ? 'redis' : 'redis-disconnected';
}

async function closeRateLimitStore() {
  if (!client || !client.isOpen) return;
  try {
    if (typeof client.close === 'function') await client.close();
    else if (typeof client.quit === 'function') await client.quit();
  } catch (error) {
    logger.warn('security.redis.close_failed', { error: error?.message || String(error) });
  }
}

module.exports = { rateLimitStore, connectRateLimitStore, closeRateLimitStore, rateLimitStoreStatus };
