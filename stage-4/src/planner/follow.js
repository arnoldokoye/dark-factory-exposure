// What probably became of the upgrades of earlier plans. A team may fail to carry one out, and a
// scan may report it only later (stage 4), so a plan that shows no result is either undone or done
// and not reported. This only weighs choices: rules 3 and 4 are judged on what was reported.
import { packageKey, versionKey } from '../versions.js';

const LAG = 14;                  // days a scan may be late at most (spec stage 4, "Late scans")
const RECENT = 28;               // days of plans that are looked at
const USUAL = 0.1;               // a rate before anything is known of it ...
const TRUST = 20;                // ... counting as much as this many cases
const STOPS = 0.03;              // chance a day that a whole team stops carrying out upgrades ...
const RESUMES = 0.25;            // ... and that one which stopped goes on

const keyOf = ({ ecosystem = 'plain', package: name }) => packageKey(ecosystem, name);

const shows = ({ packages }, key, { ecosystem = 'plain', version }) => packages.has(key)
  && versionKey(ecosystem, packages.get(key)) === versionKey(ecosystem, version);

/** `needed(deployment, key)`: the chance that a package still runs what was last reported.
 *  `carried(deployment)`: the chance that an upgrade of today's plan is carried out. */
export function followUp({ day, deployments, plans, reports }) {
  const given = new Map();         // day -> deployment id -> the packages its plan upgrades
  for (const plan of plans?.values() ?? []) {
    if (!plan.upgrades?.length || plan.day >= day || plan.day < day - RECENT) continue;
    const byDeployment = new Map();
    for (const upgrade of plan.upgrades) {
      const id = upgrade.deployment_id;
      if (!byDeployment.has(id)) byDeployment.set(id, new Map());
      byDeployment.get(id).set(keyOf(upgrade), upgrade);
    }
    given.set(plan.day, byDeployment);
  }
  const days = [...given.keys()].sort((a, b) => a - b);
  if (!days.length || !reports) return { needed: () => 1, carried: () => 1 };

  // scans of a deployment are in order of their day; a plan is made after the scans of its day
  const after = (id, from) => reports.get(id)?.find((scan) => scan.day > from);
  let scans = 0;
  let late = 0;
  let tried = 0;
  let failed = 0;
  for (const list of reports.values()) for (const { day: on, heard } of list) {
    if (on < day - RECENT || on === 0) continue;
    scans += 1;
    if (heard > on) late += 1;
  }

  // For each team, day by day, the chance that it had stopped, judged by the next day's scans.
  const members = new Map();       // team -> the ids of its deployments
  for (const { deployment_id: id, team_id: team } of deployments.values()) {
    if (!members.has(team)) members.set(team, []);
    members.get(team).push(id);
  }
  const results = [];              // [team, day, upgrades, how many the next scan shows or null]
  for (const on of days) for (const [id, moves] of given.get(on)) {
    const scan = after(id, on);
    const seen = scan?.day === on + 1;
    const done = seen ? [...moves].filter(([key, upgrade]) => shows(scan, key, upgrade)).length : 0;
    if (seen && done) { tried += moves.size; failed += moves.size - done; }
    results.push({ team: deployments.get(id).team_id, on, count: moves.size, done, seen });
  }
  const lateRate = (late + USUAL * TRUST) / (scans + TRUST);
  const failRate = (failed + USUAL * TRUST) / (tried + TRUST);
  const byTeam = new Map([...members.keys()].map((team) => [team, new Map()]));
  for (const result of results) {
    const known = byTeam.get(result.team);
    if (!known.has(result.on)) known.set(result.on, []);
    known.get(result.on).push(result);
  }
  const stopped = new Map();       // team -> day -> that chance, after the evidence
  const today = new Map();
  for (const [team, known] of byTeam) {
    const chances = new Map();
    let chance = STOPS;
    for (let on = days[0]; on < day; on += 1) {
      let going = 1 - chance;
      for (const { count, done, seen } of known.get(on) ?? []) {
        if (done) { chance = 0; continue; }
        const silent = failRate ** count;           // the team works and still nothing was done
        going *= seen ? silent : silent + (1 - silent) * lateRate;
      }
      chance = chance / (chance + going || 1);
      chances.set(on, chance);
      chance = chance * (1 - RESUMES) + (1 - chance) * STOPS;
    }
    stopped.set(team, chances);
    today.set(team, chance);
  }

  // For each deployment with upgrades that no scan followed: the chance that none was done, and for
  // each day since which a report may be outstanding its chance and what is done by now.
  const doubts = new Map();
  for (const on of days) for (const [id, moves] of given.get(on)) {
    if (after(id, on)) continue;
    if (!doubts.has(id)) doubts.set(id, { none: 1, open: [] });
    const doubt = doubts.get(id);
    const halted = stopped.get(deployments.get(id).team_id).get(on);
    const fails = halted + (1 - halted) * failRate;
    const silent = halted + (1 - halted) * failRate ** moves.size;
    for (const { undone } of doubt.open) {
      for (const key of moves.keys()) undone.set(key, (undone.get(key) ?? 1) * fails);
    }
    if (silent < 1) {
      const share = Math.max(0, fails - silent) / (1 - silent);   // undone, though something was done
      doubt.open.push({ since: on + 1, chance: doubt.none * (1 - silent) * lateRate,
        undone: new Map([...moves.keys()].map((key) => [key, share])) });
    }
    doubt.none *= silent;
  }
  const needs = new Map();         // deployment id -> package -> chance
  for (const [id, { none, open }] of doubts) {
    // a report outstanding for n days has not come on any of them
    const weights = open.map(({ since, chance }) => chance * Math.max(0, 1 - (day - since) / LAG));
    const total = none + weights.reduce((a, b) => a + b, 0);
    const chances = new Map();
    for (const key of new Set(open.flatMap(({ undone }) => [...undone.keys()]))) {
      const undone = open.reduce((rest, row, i) => rest + weights[i] * (row.undone.get(key) ?? 1), none);
      chances.set(key, total > 0 ? undone / total : 1);
    }
    needs.set(id, chances);
  }
  return {
    needed: ({ deployment_id: id }, key) => needs.get(id)?.get(key) ?? 1,
    carried: ({ team_id: team }) => (1 - today.get(team)) * (1 - failRate),
  };
}
