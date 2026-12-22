// What a deployment ran and what an advisory covered, moment by moment. Requests are ordered by
// `day`, those of one day by `seq`, the order in which they were accepted; a late scan therefore
// lands between older facts. An episode is one exposure of a deployment to an advisory: from the
// moment the advisory covers what runs until the moment it stops.
import { inside } from './versions.js';

/** The last item of `list`, which is in order of `day`, on or before `day`, or undefined. */
export function lastOn(list, day) {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].day <= day) lo = mid + 1;
    else hi = mid;
  }
  return list[lo - 1];
}

const isBefore = (a, b) => a.day < b.day || (a.day === b.day && a.seq < b.seq);

/** Whether `advisory` with the values of `revision` covers `version`; undefined runs nothing. */
export function covers(advisory, revision, version) {
  if (version === undefined) return false;
  let hit = revision.hits.get(version);
  if (hit === undefined) {
    hit = inside(advisory.ecosystem, version, revision.ranges);
    revision.hits.set(version, hit);
  }
  return hit;
}

/** Whether `advisory` covers `version` after everything accepted so far. */
export const coversNow = (advisory, version) => advisory.withdrawn === null
  && covers(advisory, advisory.revisions.at(-1), version);

/** Puts a late scan where it belongs. Its `seq` is the highest, so it follows those of its day. */
export function insertScan(scans, scan) {
  let at = scans.length;
  while (at > 0 && scans[at - 1].day > scan.day) at -= 1;
  scans.splice(at, 0, scan);
}

export class Episodes {
  constructor() {
    this.open = new Map();         // advisory id -> its episode that has not ended
    this.all = [];
  }

  /** From `day` on, `advisory` covers what runs, or does not. */
  set(advisory, covered, day) {
    const { advisory_id: id } = advisory;
    const current = this.open.get(id);
    if (covered && !current) {
      const episode = { advisory, opened_day: day, closed_day: null };
      this.open.set(id, episode);
      this.all.push(episode);
    } else if (!covered && current) {
      current.closed_day = day;
      this.open.delete(id);
    }
  }

  /** The episodes that hold at the end of `day`: at most one of each advisory. */
  on(day) {
    return this.all.filter(({ opened_day: from, closed_day: to }) => from <= day && (to === null || to > day));
  }

  /** Works the episodes out from the start, for a deployment with these `scans`. */
  static of(scans, advisoriesByPackage) {
    const episodes = new Episodes();
    const runs = new Map();        // package -> the moments its version changed
    const running = new Map();
    for (const { day, seq, packages } of scans) {
      for (const key of running.keys()) {
        if (packages.has(key)) continue;
        running.delete(key);
        runs.get(key).push({ day, seq, version: undefined });
      }
      for (const [key, version] of packages) {
        if (running.get(key) === version) continue;
        running.set(key, version);
        if (!runs.has(key)) runs.set(key, []);
        runs.get(key).push({ day, seq, version });
      }
    }
    for (const [key, moves] of runs) {
      for (const advisory of advisoriesByPackage.get(key) ?? []) episodes.follow(advisory, moves);
    }
    return episodes;
  }

  follow(advisory, moves) {
    const { revisions, withdrawn } = advisory;
    let version;
    let revision = null;
    let i = 0;
    let j = 0;
    while (i < moves.length || j < revisions.length) {
      const isMove = j === revisions.length || (i < moves.length && isBefore(moves[i], revisions[j]));
      const moment = isMove ? moves[i] : revisions[j];
      if (withdrawn && isBefore(withdrawn, moment)) break;
      if (isMove) { version = moment.version; i += 1; } else { revision = moment; j += 1; }
      this.set(advisory, revision !== null && covers(advisory, revision, version), moment.day);
    }
    if (withdrawn) this.set(advisory, false, withdrawn.day);
  }
}
