import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { State } from './state.js';
import {
  canonicalJson,
  hasExactKeys,
  isPlainObject,
  parseJsonTextExact,
  stringifyJsonExact,
  toBoundedInt,
  toNonNegDay,
  validateResetBody,
} from './validate.js';

export const EXPORT_FORMAT = 'exposure-stage-4-export';
export const STAGE3_EXPORT_FORMAT = 'exposure-stage-3-export';
export const STAGE2_EXPORT_FORMAT = 'exposure-stage-2-export';
export const STAGE1_EXPORT_FORMAT = 'exposure-stage-1-export';
const FORMATS = [STAGE1_EXPORT_FORMAT, STAGE2_EXPORT_FORMAT, STAGE3_EXPORT_FORMAT, EXPORT_FORMAT];
export const EXPORT_VERSION = 1;
const HEX64_RE = /^[0-9a-f]{64}$/;

/** The digest of `canonicalJson(value)`, fed piece by piece: an export may be too long for a string. */
export function hashCanonical(value) {
  const hash = crypto.createHash('sha256');
  if (!isPlainObject(value)) return hash.update(canonicalJson(value)).digest('hex');
  Object.keys(value).sort().forEach((key, i) => {
    hash.update(`${i ? ',' : '{'}${JSON.stringify(key)}:`);
    const item = value[key];
    if (Array.isArray(item)) {
      hash.update('[');
      item.forEach((each, n) => hash.update((n ? ',' : '') + canonicalJson(each)));
      hash.update(']');
    } else {
      hash.update(canonicalJson(item));
    }
  });
  return hash.update(Object.keys(value).length ? '}' : '{}').digest('hex');
}

/** The digest of a log, kept up to date entry by entry. */
class LogDigest {
  constructor() {
    this.hash = crypto.createHash('sha256').update('[');
    this.separator = '';
  }

  add(entry) {
    this.hash.update(this.separator + canonicalJson(entry));
    this.separator = ',';
  }

  value() {
    return this.hash.copy().update(']').digest('hex');
  }
}

/** The digest of a stage-4 export: the log counts through its own digest, so that an export need
 *  not go through the whole log. */
const digestOf = (envelope, logDigest) => hashCanonical({ ...envelope, log: logDigest.value() });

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
    this.stmtLogBytes = this.db.prepare('SELECT CAST(json AS BLOB) AS bytes FROM log ORDER BY seq ASC');

    this.resetPayload = null;
    this.state = new State();
    this.logDigest = new LogDigest();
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
    const readFloor = (name) => {
      const row = this.stmtGetMeta.get(name);
      const floor = row ? toNonNegDay(mustParseExact(row.value)) : 0n;
      if (floor === null) throw new Error(`corrupt ${name} in store`);
      return floor;
    };
    state.asOfFloor = readFloor('as_of_floor');
    state.knownFloor = readFloor('known_floor');   // before the log, which it limits
    let lastSeq = 0;
    const logDigest = new LogDigest();
    for (const row of this.stmtAllLog.iterate()) {
      const entry = mustParseExact(row.json);
      state.applyLogEntry(entry);
      logDigest.add(entry);
      lastSeq = row.seq;
    }
    if (state.asOfFloor > state.knownFloor || state.knownFloor > state.highestDay) {
      throw new Error('corrupt history floors in store');
    }

    this.resetPayload = reset;
    this.state = state;
    this.logDigest = logDigest;
    this.nextSeq = lastSeq + 1;
    return state;
  }

  appendAndApply(entry) {
    const json = stringifyJsonExact(entry);
    const seq = this.nextSeq;
    this.stmtInsertLog.run(seq, json);
    this.nextSeq = seq + 1;
    this.logDigest.add(entry);
    this.state.applyLogEntry(entry);
  }

  reset(validatedResetBody) {
    const newState = State.fromReset(validatedResetBody);
    const resetJson = stringifyJsonExact(validatedResetBody);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.stmtClearLog.run();
      this.stmtSetMeta.run('reset', resetJson);
      this.stmtSetMeta.run('as_of_floor', '0');
      this.stmtSetMeta.run('known_floor', '0');
      this.db.exec('COMMIT');
    } catch (err) {
      try { this.db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
    this.resetPayload = validatedResetBody;
    this.state = newState;
    this.logDigest = new LogDigest();
    this.nextSeq = 1;
  }

  /** The export as JSON text in bytes. The log's rows hold their JSON already. */
  exportBytes() {
    const envelope = {
      format: EXPORT_FORMAT,
      version: EXPORT_VERSION,
      reset: this.resetPayload,
      as_of_floor: this.state.asOfFloor,
      known_floor: this.state.knownFloor,
    };
    const parts = [Buffer.from(`${stringifyJsonExact(envelope).slice(0, -1)},"log":[`)];
    const comma = Buffer.from(',');
    for (const { bytes } of this.stmtLogBytes.iterate()) {
      if (parts.length > 1) parts.push(comma);
      parts.push(bytes);
    }
    parts.push(Buffer.from(`],"digest":"${digestOf(envelope, this.logDigest)}"}`));
    return Buffer.concat(parts);
  }

  importDocument(doc) {
    if (!isPlainObject(doc)) {
      return { ok: false, message: 'invalid export envelope' };
    }
    const stage = FORMATS.indexOf(doc.format) + 1;
    if (stage === 0) {
      return { ok: false, message: 'unsupported export format or version' };
    }
    const floorNames = ['as_of_floor', 'known_floor'].slice(0, Math.max(0, stage - 2));
    const requiredKeys = ['format', 'version', 'reset', ...floorNames, 'log', 'digest'];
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

    const declared = floorNames.map((name) => toNonNegDay(doc[name]));
    if (declared.includes(null)) {
      return { ok: false, message: 'invalid history floor in export' };
    }

    const { digest: _, ...payload } = doc;
    const logDigest = new LogDigest();
    if (stage === 4) for (const entry of doc.log) logDigest.add(entry);
    const expectedDigest = stage === 4 ? digestOf(payload, logDigest) : hashCanonical(payload);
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
    const replayOpts = { allowStage2: stage >= 2, allowStage3: stage >= 3, allowStage4: stage >= 4 };
    if (stage === 4) [, newState.knownFloor] = declared;
    try {
      for (const entry of doc.log) {
        newState.applyLogEntry(entry, replayOpts);
      }
    } catch (err) {
      return { ok: false, message: `export replay failed: ${err.message}` };
    }

    // an older service kept the past from its own floor on, or not at all, and knew nothing late
    const { highestDay } = newState;
    const [asOfFloor = highestDay, knownFloor = highestDay] = declared;
    if (asOfFloor > knownFloor || knownFloor > highestDay) {
      return { ok: false, message: 'history floors out of order in export' };
    }
    newState.asOfFloor = asOfFloor;
    newState.knownFloor = knownFloor;

    const resetJson = stringifyJsonExact(normReset);
    if (stage < 4) for (const entry of doc.log) logDigest.add(entry);
    const serialized = doc.log.map((e) => stringifyJsonExact(e));
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.stmtClearLog.run();
      this.stmtSetMeta.run('reset', resetJson);
      this.stmtSetMeta.run('as_of_floor', stringifyJsonExact(asOfFloor));
      this.stmtSetMeta.run('known_floor', stringifyJsonExact(knownFloor));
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
    this.logDigest = logDigest;
    this.nextSeq = serialized.length + 1;
    return { ok: true };
  }

  close() {
    this.db.close();
  }
}
