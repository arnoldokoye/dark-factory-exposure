import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { State } from './state.js';
import {
  hasExactKeys,
  isPlainObject,
  validateResetBody,
} from './validate.js';

export const EXPORT_FORMAT = 'exposure-stage-1-export';
export const EXPORT_VERSION = 1;
const HEX64_RE = /^[0-9a-f]{64}$/;

function updateCanonicalHash(hash, value) {
  if (value === null || typeof value !== 'object') {
    hash.update(JSON.stringify(value));
    return;
  }
  if (Array.isArray(value)) {
    hash.update('[');
    for (let i = 0; i < value.length; i++) {
      if (i > 0) hash.update(',');
      updateCanonicalHash(hash, value[i]);
    }
    hash.update(']');
    return;
  }
  const keys = Object.keys(value).sort();
  hash.update('{');
  for (let i = 0; i < keys.length; i++) {
    if (i > 0) hash.update(',');
    const k = keys[i];
    hash.update(JSON.stringify(k));
    hash.update(':');
    updateCanonicalHash(hash, value[k]);
  }
  hash.update('}');
}

export function hashCanonical(value) {
  const hash = crypto.createHash('sha256');
  updateCanonicalHash(hash, value);
  return hash.digest('hex');
}

export class Store {
  constructor(dbPath) {
    this.dbPath = dbPath;
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS log (
        seq INTEGER PRIMARY KEY,
        json TEXT NOT NULL
      );
    `);

    this.stmtGetMeta = this.db.prepare('SELECT value FROM meta WHERE key = ?');
    this.stmtSetMeta = this.db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)');
    this.stmtClearLog = this.db.prepare('DELETE FROM log');
    this.stmtInsertLog = this.db.prepare('INSERT INTO log (seq, json) VALUES (?, ?)');
    this.stmtAllLog = this.db.prepare('SELECT seq, json FROM log ORDER BY seq ASC');

    this.resetPayload = null;
    this.state = new State();
    this.nextSeq = 1;
  }

  load() {
    const resetRow = this.stmtGetMeta.get('reset');
    const reset = resetRow ? JSON.parse(resetRow.value) : null;
    const state = State.fromReset(reset);
    const rows = this.stmtAllLog.all();
    let lastSeq = 0;
    for (const row of rows) {
      const entry = JSON.parse(row.json);
      state.applyLogEntry(entry);
      lastSeq = row.seq;
    }
    this.resetPayload = reset;
    this.state = state;
    this.nextSeq = lastSeq + 1;
    return state;
  }

  appendAndApply(entry) {
    const json = JSON.stringify(entry);
    const seq = this.nextSeq;
    this.stmtInsertLog.run(seq, json);
    this.nextSeq = seq + 1;
    this.state.applyLogEntry(entry);
  }

  reset(validatedResetBody) {
    const newState = State.fromReset(validatedResetBody);
    const resetJson = JSON.stringify(validatedResetBody);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.stmtClearLog.run();
      this.stmtSetMeta.run('reset', resetJson);
      this.db.exec('COMMIT');
    } catch (err) {
      try { this.db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
    this.resetPayload = validatedResetBody;
    this.state = newState;
    this.nextSeq = 1;
  }

  exportDocument() {
    const rows = this.stmtAllLog.all();
    const log = rows.map((r) => JSON.parse(r.json));
    const payload = {
      format: EXPORT_FORMAT,
      version: EXPORT_VERSION,
      reset: this.resetPayload,
      log,
    };
    const digest = hashCanonical(payload);
    return { ...payload, digest };
  }

  importDocument(doc) {
    if (!isPlainObject(doc) || !hasExactKeys(doc, ['format', 'version', 'reset', 'log', 'digest'])) {
      return { ok: false, message: 'invalid export envelope' };
    }
    if (doc.format !== EXPORT_FORMAT || doc.version !== EXPORT_VERSION) {
      return { ok: false, message: 'unsupported export format or version' };
    }
    if (typeof doc.digest !== 'string' || !HEX64_RE.test(doc.digest)) {
      return { ok: false, message: 'invalid export digest format' };
    }
    if (!Array.isArray(doc.log)) {
      return { ok: false, message: 'export log must be an array' };
    }

    const payload = {
      format: doc.format,
      version: doc.version,
      reset: doc.reset,
      log: doc.log,
    };
    const expectedDigest = hashCanonical(payload);
    if (doc.digest !== expectedDigest) {
      return { ok: false, message: 'export digest mismatch' };
    }

    let normReset = null;
    if (doc.reset === null) {
      if (doc.log.length !== 0) {
        return { ok: false, message: 'non-empty log with null reset' };
      }
    } else {
      const vr = validateResetBody(doc.reset);
      if (!vr.ok) return { ok: false, message: `invalid reset in export: ${vr.message}` };
      normReset = vr.value;
    }

    const newState = State.fromReset(normReset);
    try {
      for (const entry of doc.log) {
        newState.applyLogEntry(entry);
      }
    } catch (err) {
      return { ok: false, message: `export replay failed: ${err.message}` };
    }

    const resetJson = JSON.stringify(normReset);
    const serialized = doc.log.map((e) => JSON.stringify(e));
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.stmtClearLog.run();
      this.stmtSetMeta.run('reset', resetJson);
      for (let i = 0; i < serialized.length; i++) {
        this.stmtInsertLog.run(i + 1, serialized[i]);
      }
      this.db.exec('COMMIT');
    } catch (err) {
      try { this.db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }

    this.resetPayload = normReset;
    this.state = newState;
    this.nextSeq = serialized.length + 1;
    return { ok: true };
  }

  close() {
    this.db.close();
  }
}
