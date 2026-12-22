import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { State } from './state.js';
import {
  hasExactKeys,
  isPlainObject,
  parseJsonTextExact,
  stringifyJsonExact,
  toBoundedInt,
  toNonNegDay,
  validateResetBody,
} from './validate.js';

export const EXPORT_FORMAT = 'exposure-stage-3-export';
export const STAGE2_EXPORT_FORMAT = 'exposure-stage-2-export';
export const STAGE1_EXPORT_FORMAT = 'exposure-stage-1-export';
export const EXPORT_VERSION = 1;
const HEX64_RE = /^[0-9a-f]{64}$/;

function updateCanonicalHash(hash, value) {
  if (typeof value === 'bigint') {
    hash.update(value.toString());
    return;
  }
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

function mustParseExact(text) {
  const parsed = parseJsonTextExact(text);
  if (!parsed.ok) throw new Error('corrupt JSON in store');
  return parsed.value;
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
    this.asOfFloor = 0n;
    this.state = new State();
    this.nextSeq = 1;
  }

  load() {
    const resetRow = this.stmtGetMeta.get('reset');
    let reset = null;
    if (resetRow) {
      const parsedReset = mustParseExact(resetRow.value);
      if (parsedReset !== null) {
        const vr = validateResetBody(parsedReset);
        if (!vr.ok) throw new Error(`corrupt reset in store: ${vr.message}`);
        reset = vr.value;
      }
    }
    const state = State.fromReset(reset);
    const rows = this.stmtAllLog.all();
    let lastSeq = 0;
    for (const row of rows) {
      const entry = mustParseExact(row.json);
      state.applyLogEntry(entry, { allowStage2: true, allowStage3: true });
      lastSeq = row.seq;
    }

    let floor = 0n;
    const floorRow = this.stmtGetMeta.get('as_of_floor');
    if (floorRow) {
      const parsedFloor = mustParseExact(floorRow.value);
      const validFloor = toNonNegDay(parsedFloor);
      if (validFloor === null || validFloor > state.highestDay) {
        throw new Error('corrupt as_of_floor in store');
      }
      floor = validFloor;
    }
    state.asOfFloor = floor;

    this.resetPayload = reset;
    this.asOfFloor = floor;
    this.state = state;
    this.nextSeq = lastSeq + 1;
    return state;
  }

  appendAndApply(entry) {
    const json = stringifyJsonExact(entry);
    const seq = this.nextSeq;
    this.stmtInsertLog.run(seq, json);
    this.nextSeq = seq + 1;
    this.state.applyLogEntry(entry, { allowStage2: true, allowStage3: true });
  }

  reset(validatedResetBody) {
    const newState = State.fromReset(validatedResetBody);
    newState.asOfFloor = 0n;
    const resetJson = stringifyJsonExact(validatedResetBody);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.stmtClearLog.run();
      this.stmtSetMeta.run('reset', resetJson);
      this.stmtSetMeta.run('as_of_floor', '0');
      this.db.exec('COMMIT');
    } catch (err) {
      try { this.db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
    this.resetPayload = validatedResetBody;
    this.asOfFloor = 0n;
    this.state = newState;
    this.nextSeq = 1;
  }

  exportDocument() {
    const rows = this.stmtAllLog.all();
    const log = rows.map((r) => mustParseExact(r.json));
    const payload = {
      format: EXPORT_FORMAT,
      version: EXPORT_VERSION,
      reset: this.resetPayload,
      as_of_floor: this.asOfFloor,
      log,
    };
    const digest = hashCanonical(payload);
    return { ...payload, digest };
  }

  importDocument(doc) {
    if (!isPlainObject(doc)) {
      return { ok: false, message: 'invalid export envelope' };
    }
    const isStage3 = doc.format === EXPORT_FORMAT;
    const isStage2 = doc.format === STAGE2_EXPORT_FORMAT;
    const isStage1 = doc.format === STAGE1_EXPORT_FORMAT;
    if (!isStage3 && !isStage2 && !isStage1) {
      return { ok: false, message: 'unsupported export format or version' };
    }
    const requiredKeys = isStage3
      ? ['format', 'version', 'reset', 'as_of_floor', 'log', 'digest']
      : ['format', 'version', 'reset', 'log', 'digest'];
    if (!hasExactKeys(doc, requiredKeys)) {
      return { ok: false, message: 'invalid export envelope' };
    }
    const version = toBoundedInt(doc.version, EXPORT_VERSION, EXPORT_VERSION);
    if (version !== EXPORT_VERSION) {
      return { ok: false, message: 'unsupported export format or version' };
    }
    if (typeof doc.digest !== 'string' || !HEX64_RE.test(doc.digest)) {
      return { ok: false, message: 'invalid export digest format' };
    }
    if (!Array.isArray(doc.log)) {
      return { ok: false, message: 'export log must be an array' };
    }

    let declaredFloor = null;
    if (isStage3) {
      declaredFloor = toNonNegDay(doc.as_of_floor);
      if (declaredFloor === null) {
        return { ok: false, message: 'invalid as_of_floor in export' };
      }
    }

    const payload = isStage3
      ? {
          format: doc.format,
          version: doc.version,
          reset: doc.reset,
          as_of_floor: doc.as_of_floor,
          log: doc.log,
        }
      : {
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
    const replayOpts = { allowStage2: isStage2 || isStage3, allowStage3: isStage3 };
    try {
      for (const entry of doc.log) {
        newState.applyLogEntry(entry, replayOpts);
      }
    } catch (err) {
      return { ok: false, message: `export replay failed: ${err.message}` };
    }

    let nextFloor;
    if (isStage3) {
      if (declaredFloor > newState.highestDay) {
        return { ok: false, message: 'as_of_floor exceeds highest day in export' };
      }
      nextFloor = declaredFloor;
    } else {
      nextFloor = newState.highestDay;
    }
    newState.asOfFloor = nextFloor;

    const resetJson = stringifyJsonExact(normReset);
    const floorJson = stringifyJsonExact(nextFloor);
    const serialized = doc.log.map((e) => stringifyJsonExact(e));
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.stmtClearLog.run();
      this.stmtSetMeta.run('reset', resetJson);
      this.stmtSetMeta.run('as_of_floor', floorJson);
      for (let i = 0; i < serialized.length; i++) {
        this.stmtInsertLog.run(i + 1, serialized[i]);
      }
      this.db.exec('COMMIT');
    } catch (err) {
      try { this.db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }

    this.resetPayload = normReset;
    this.asOfFloor = nextFloor;
    this.state = newState;
    this.nextSeq = serialized.length + 1;
    return { ok: true };
  }

  close() {
    this.db.close();
  }
}
