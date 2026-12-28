/**
 * @file src/config/db.js
 * @description MongoDB connection manager using Mongoose with persistent local fallback.
 *
 * Connection order:
 *  1. MongoDB Atlas (`process.env.MONGO_URI`)
 *  2. Existing local MongoDB (`mongodb://127.0.0.1:27017/codedna`)
 *  3. Auto-spawned persistent local `mongod` using cached binary in `~/.cache/mongodb-binaries`
 *     with on-disk WiredTiger storage at `server/data/db`.
 */

const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');
const mongoose = require('mongoose');

let localMongodProc = null;

function findCachedMongodBinary() {
  const cacheDir = path.join(os.homedir(), '.cache', 'mongodb-binaries');
  if (!fs.existsSync(cacheDir)) return null;

  const entries = fs.readdirSync(cacheDir);
  const exe = entries.find((name) => /^mongod.*\.exe$/i.test(name) || /^mongod-[^-]+-[^-]+-\d/.test(name));
  return exe ? path.join(cacheDir, exe) : null;
}

function waitForPort(host, port, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const attempt = () => {
      const socket = net.createConnection({ host, port });
      socket.once('connect', () => {
        socket.destroy();
        resolve();
      });
      socket.once('error', () => {
        socket.destroy();
        if (Date.now() - start >= timeoutMs) {
          reject(new Error(`Timed out waiting for local mongod on ${host}:${port}`));
        } else {
          setTimeout(attempt, 250);
        }
      });
    };
    attempt();
  });
}

async function startEmbeddedPersistentMongo() {
  const dbDir = path.resolve(__dirname, '../../data/db');
  fs.mkdirSync(dbDir, { recursive: true });

  const binaryPath = findCachedMongodBinary();
  if (binaryPath) {
    console.log(`[DB] Starting persistent local MongoDB (${path.basename(binaryPath)}) at ${dbDir}...`);
    localMongodProc = spawn(
      binaryPath,
      ['--dbpath', dbDir, '--port', '27017', '--bind_ip', '127.0.0.1'],
      { stdio: 'ignore', windowsHide: true }
    );

    const stopChild = () => {
      if (localMongodProc && !localMongodProc.killed) {
        try {
          localMongodProc.kill();
        } catch {}
      }
    };
    process.once('exit', stopChild);
    process.once('SIGINT', () => { stopChild(); process.exit(0); });
    process.once('SIGTERM', () => { stopChild(); process.exit(0); });

    await waitForPort('127.0.0.1', 27017, 15000);
    return 'mongodb://127.0.0.1:27017/codedna';
  }

  // Last resort: ephemeral mongodb-memory-server (if installed in devDependencies)
  const { MongoMemoryServer } = require('mongodb-memory-server');
  const mongod = await MongoMemoryServer.create({
    instance: { dbPath: dbDir, storageEngine: 'wiredTiger' },
  });
  return mongod.getUri('codedna');
}

/**
 * Establishes a connection to MongoDB Atlas, falling back cleanly to local persistent MongoDB.
 */
const connectDB = async () => {
  if (process.env.CODEDNA_PROFILE === 'defense' ||
      (process.env.NODE_ENV !== 'production' && process.env.CODEDNA_ALLOW_DB_FALLBACK !== 'enabled')) {
    if (!process.env.MONGO_URI) throw Error('Set MONGO_URI or explicitly enable development fallback.');
    await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 4500 });
    return;
  }
  if (process.env.NODE_ENV === 'production') {
    if (!process.env.MONGO_URI) throw new Error('Production requires an explicit MONGO_URI.');
    await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 6000 });
    console.log('[DB] Connected to the configured database.');
    return;
  }

  // 1. Try MongoDB Atlas if configured
  if (process.env.MONGO_URI) {
    try {
      console.log('[DB] Attempting connection to MongoDB Atlas...');
      const conn = await mongoose.connect(process.env.MONGO_URI, {
        serverSelectionTimeoutMS: 6000,
      });
      console.log(`[DB] MongoDB connected: ${conn.connection.host}`);
      return;
    } catch {
      console.warn('[DB] Configured database unavailable. Attempting development fallback.');
    }
  }

  // 2. Try already-running local MongoDB
  try {
    const conn = await mongoose.connect('mongodb://127.0.0.1:27017/codedna', {
      serverSelectionTimeoutMS: 2000,
    });
    console.log(`[DB] MongoDB Local Fallback connected: ${conn.connection.host}`);
    return;
  } catch {
    // 3. Auto-launch persistent local mongod
    try {
      const localUri = await startEmbeddedPersistentMongo();
      const conn = await mongoose.connect(localUri, {
        serverSelectionTimeoutMS: 5000,
      });
      console.log(`[DB] Persistent Local MongoDB started & connected: ${conn.connection.host}`);
      return;
    } catch (embeddedError) {
      console.error(`[DB] All MongoDB connection attempts failed: ${embeddedError.message}. Exiting.`);
      process.exit(1);
    }
  }
};

const disconnectDB = async () => {
  try {
    if (localMongodProc && !localMongodProc.killed && mongoose.connection.readyState === 1) {
      await mongoose.connection.db.admin().command({ fsync: 1 }).catch(() => {});
      await mongoose.connection.db.admin().command({ shutdown: 1 }).catch(() => {});
    }
  } catch {}
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect().catch(() => {});
  }
  if (localMongodProc && !localMongodProc.killed) {
    try {
      localMongodProc.kill();
    } catch {}
  }
};

module.exports = connectDB;
module.exports.disconnectDB = disconnectDB;
