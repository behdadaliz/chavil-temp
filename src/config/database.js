const mongoose = require('mongoose');
const env = require('./env');
const logger = require('../utils/logger');

async function connectDatabase() {
  if (!env.mongoUri) throw new Error('MONGODB_URI is required');
  mongoose.set('strictQuery', true);
  await mongoose.connect(env.mongoUri, {
    autoIndex: !env.isProduction,
    autoCreate: !env.isProduction,
    serverSelectionTimeoutMS: 15000
  });

  let topology = 'unknown';
  try {
    const db = mongoose.connection.db;
    if (db) {
      const hello = await db.admin().command({ hello: 1 });
      topology = hello.msg === 'isdbgrid' ? 'sharded' : (hello.setName ? 'replica-set' : 'standalone');
      if (env.mongoTransactionsEnabled && topology === 'standalone') {
        env.mongoTransactionsEnabled = false;
        logger.warn('MongoDB transactions disabled because the deployment is standalone');
      }
    }
  } catch (error) {
    logger.warn('MongoDB topology detection failed', { error: error.message });
  }

  if (['admin', 'config', 'local'].includes(mongoose.connection.name)) {
    logger.warn('Application data is using a MongoDB system database; use a dedicated database name in MONGODB_URI', {
      database: mongoose.connection.name
    });
  }
  logger.info('MongoDB connected', {
    database: mongoose.connection.name,
    topology,
    transactionsEnabled: env.mongoTransactionsEnabled
  });
  return mongoose.connection.getClient();
}

function getMongoClient() {
  return mongoose.connection.readyState === 1 ? mongoose.connection.getClient() : null;
}

function databaseStatus() {
  const states = ['disconnected', 'connected', 'connecting', 'disconnecting'];
  return states[mongoose.connection.readyState] || 'unknown';
}

async function disconnectDatabase() {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
}

module.exports = { connectDatabase, disconnectDatabase, databaseStatus, getMongoClient };
