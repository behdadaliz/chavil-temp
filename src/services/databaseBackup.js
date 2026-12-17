const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const logger = require('../utils/logger');

/**
 * A full dump of every collection, written to disk before anything destructive
 * runs against the database.
 *
 * This exists for one caller: the site-settings "wipe the database" action. That
 * action is irreversible from the application's point of view by design, which
 * is precisely why an operator needs something to restore from when it is run
 * by accident or by someone who should not have been able to run it. The wipe
 * refuses to proceed if this fails.
 *
 * The dump is written under `backups/` at the project root -- deliberately not
 * under `public/`, the only directory the server serves statically, and not
 * under `public/uploads/` or `storage/`, which are writable by ordinary upload
 * paths. A backup that the web server would hand out on request, or that a file
 * upload could overwrite, is not a backup.
 */

const BACKUP_ROOT = path.resolve(__dirname, '..', '..', 'backups');

/** A filename-safe UTC stamp: 2026-09-09T14-22-05-123Z. */
function timestampSlug(date = new Date()) {
  return date.toISOString().replace(/[:.]/g, '-');
}

function backupRoot() {
  return BACKUP_ROOT;
}

/**
 * Dump every collection in the connected database to one JSON file per
 * collection, plus a manifest describing what was captured.
 *
 * Documents are serialised with EJSON-ish fidelity via the driver's own
 * `JSON.stringify` behaviour on BSON types; ObjectIds and Dates become strings.
 * That is enough to reconstruct the data by hand or with a small import script,
 * which is what this is for -- it is a safety net, not a replication feed.
 *
 * @returns {Promise<{directory: string, collections: Array, documentCount: number, bytes: number, createdAt: Date}>}
 */
async function createDatabaseBackup({ reason = 'manual', actorId = null } = {}) {
  const connection = mongoose.connection;
  if (!connection || connection.readyState !== 1 || !connection.db) {
    throw new Error('database connection is not open; refusing to run a backup');
  }

  const createdAt = new Date();
  const directory = path.join(BACKUP_ROOT, `wipe-${timestampSlug(createdAt)}`);
  fs.mkdirSync(directory, { recursive: true });

  const collectionInfos = await connection.db.listCollections().toArray();
  const collections = [];
  let documentCount = 0;
  let bytes = 0;

  for (const info of collectionInfos) {
    if (info.type && info.type !== 'collection') continue;
    const name = info.name;
    if (name.startsWith('system.')) continue;
    const documents = await connection.db.collection(name).find({}).toArray();
    const file = path.join(directory, `${name}.json`);
    const json = JSON.stringify(documents, null, 0);
    fs.writeFileSync(file, json, 'utf8');
    documentCount += documents.length;
    bytes += Buffer.byteLength(json, 'utf8');
    collections.push({ name, documents: documents.length, file: path.basename(file) });
  }

  const manifest = {
    createdAt: createdAt.toISOString(),
    reason,
    actorId: actorId ? String(actorId) : null,
    database: connection.db.databaseName,
    collections,
    documentCount,
    bytes
  };
  fs.writeFileSync(path.join(directory, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');

  logger.warn('database backup written', {
    directory, database: manifest.database, collections: collections.length, documentCount, bytes, reason
  });

  return { directory, collections, documentCount, bytes, createdAt };
}

module.exports = { createDatabaseBackup, backupRoot, timestampSlug, BACKUP_ROOT };
