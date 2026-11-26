import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";
import readline from "node:readline";
import { pipeline } from "node:stream/promises";
import crypto from "node:crypto";
import mongoose from "mongoose";

const { EJSON } = mongoose.mongo.BSON;

export const BACKUP_DIR = path.resolve(process.cwd(), "backups");
/* Short-lived data that is not worth keeping in a backup. */
const SKIP = new Set(["controlsessions", "healthsnapshots", "errorlogs", "emaillogs", "loginotps"]);
const FILE_RE = /^backup-\d{8}-\d{6}(-[a-z0-9]+)?\.jsonl\.gz$/;

export const isBackupName = (name) => FILE_RE.test(String(name || ""));

async function ensureDir() {
  await fsp.mkdir(BACKUP_DIR, { recursive: true });
}

const stamp = () => new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);

async function collectionNames() {
  const rows = await mongoose.connection.db.listCollections({}, { nameOnly: true }).toArray();
  return rows.map((r) => r.name).filter((n) => !n.startsWith("system.")).sort();
}

/** Overview for the database page: connection, version, sizes and one row per collection. */
export async function databaseStatus() {
  const conn = mongoose.connection;
  const db = conn.db;
  const t0 = Date.now();
  await db.command({ ping: 1 });
  const pingMs = Date.now() - t0;
  const [stats, build, names] = await Promise.all([
    db.command({ dbStats: 1, scale: 1 }).catch(() => null),
    db.admin().command({ buildInfo: 1 }).catch(() => null),
    collectionNames(),
  ]);
  const collections = [];
  for (const name of names) {
    const c = db.collection(name);
    const [count, cstats] = await Promise.all([c.estimatedDocumentCount().catch(() => 0), db.command({ collStats: name }).catch(() => null)]);
    collections.push({ name, documents: count, sizeBytes: cstats?.size || 0, storageBytes: cstats?.storageSize || 0, indexes: cstats?.nindexes || 0 });
  }
  collections.sort((a, b) => b.documents - a.documents);
  return {
    type: "MongoDB",
    version: build?.version || "unknown",
    state: ["disconnected", "connected", "connecting", "disconnecting"][conn.readyState] || "unknown",
    database: conn.name,
    host: conn.host,
    pingMs,
    collectionsCount: collections.length,
    documents: collections.reduce((n, c) => n + c.documents, 0),
    dataBytes: stats?.dataSize || 0,
    storageBytes: stats?.storageSize || 0,
    indexBytes: stats?.indexSize || 0,
    collections,
  };
}

/** Writes every collection to a compressed, one-line-per-document file. Returns the file details. */
export async function createBackup({ reason = "manual" } = {}) {
  await ensureDir();
  /* The random tail keeps two backups made in the same second (for example the safety copy before a restore) apart. */
  const name = `backup-${stamp()}-${crypto.randomBytes(2).toString("hex")}.jsonl.gz`;
  const file = path.join(BACKUP_DIR, name);
  const db = mongoose.connection.db;
  const names = (await collectionNames()).filter((n) => !SKIP.has(n));
  const counts = {};
  const indexes = {};

  async function* lines() {
    const head = { format: 1, database: mongoose.connection.name, createdAt: new Date().toISOString(), reason, collections: names };
    yield `${JSON.stringify(head)}\n`;
    for (const coll of names) {
      indexes[coll] = (await db.collection(coll).indexes().catch(() => [])).filter((i) => i.name !== "_id_");
      yield `${JSON.stringify({ i: coll, indexes: indexes[coll] })}\n`;
      counts[coll] = 0;
      for await (const doc of db.collection(coll).find({})) {
        counts[coll] += 1;
        yield `${JSON.stringify({ c: coll, d: EJSON.serialize(doc) })}\n`;
      }
    }
    yield `${JSON.stringify({ end: true, counts })}\n`;
  }

  const { Readable } = await import("node:stream");
  await pipeline(Readable.from(lines()), zlib.createGzip(), fs.createWriteStream(file, { mode: 0o600 }));
  const stat = await fsp.stat(file);
  return { name, sizeBytes: stat.size, createdAt: new Date(), collections: names.length, documents: Object.values(counts).reduce((a, b) => a + b, 0) };
}

export async function listBackups() {
  await ensureDir();
  const files = (await fsp.readdir(BACKUP_DIR)).filter(isBackupName);
  const out = [];
  for (const name of files) {
    const stat = await fsp.stat(path.join(BACKUP_DIR, name));
    out.push({ name, sizeBytes: stat.size, createdAt: stat.mtime });
  }
  return out.sort((a, b) => b.createdAt - a.createdAt);
}

export function backupPath(name) {
  if (!isBackupName(name)) return null;
  return path.join(BACKUP_DIR, name);
}

async function* readBackup(file) {
  const rl = readline.createInterface({ input: fs.createReadStream(file).pipe(zlib.createGunzip()), crlfDelay: Infinity });
  for await (const line of rl) if (line.trim()) yield JSON.parse(line);
}

/** Reads the header and last line of a backup and checks the counts, without changing anything. */
export async function verifyBackup(name) {
  const file = backupPath(name);
  if (!file || !fs.existsSync(file)) throw new Error("Backup not found.");
  let head = null;
  let end = null;
  const seen = {};
  for await (const row of readBackup(file)) {
    if (row.format) head = row;
    else if (row.c) seen[row.c] = (seen[row.c] || 0) + 1;
    else if (row.end) end = row;
  }
  if (!head || !end) throw new Error("This backup is incomplete or damaged.");
  for (const [coll, n] of Object.entries(end.counts || {})) if ((seen[coll] || 0) !== n) throw new Error(`The backup does not match its own totals (${coll}).`);
  return { head, counts: end.counts };
}

/**
 * Puts a backup back. Each collection in the file is emptied and refilled; collections that are not in the file
 * are left alone. Run verifyBackup and take a safety backup first.
 */
export async function restoreBackup(name) {
  const file = backupPath(name);
  const db = mongoose.connection.db;
  const batches = new Map();
  const restored = {};
  const touched = new Set();

  const flush = async (coll) => {
    const docs = batches.get(coll) || [];
    if (!docs.length) return;
    await db.collection(coll).insertMany(docs, { ordered: false });
    batches.set(coll, []);
  };

  for await (const row of readBackup(file)) {
    if (row.i) {
      await db.collection(row.i).deleteMany({});
      touched.add(row.i);
      batches.set(row.i, []);
      restored[row.i] = 0;
    } else if (row.c) {
      const list = batches.get(row.c);
      list.push(EJSON.deserialize(row.d));
      restored[row.c] += 1;
      if (list.length >= 500) await flush(row.c);
    }
  }
  for (const coll of touched) await flush(coll);
  /* Emptying a collection does not drop indexes, but make sure every model's indexes exist. */
  for (const model of Object.values(mongoose.models)) await model.syncIndexes().catch(() => {});
  return restored;
}

export async function deleteBackup(name) {
  const file = backupPath(name);
  if (!file) throw new Error("Invalid backup name.");
  await fsp.unlink(file);
}
