// Facts the policies and the plan checker share. Everything here is a pure function.

export const EXPLOITED_FACTOR = 10;
export const OVERDUE_FACTOR = 5;

/** Days from an exposure's opening to its fix-by day (spec section 9). */
export function daysToFix(severity) {
  if (severity >= 90) return 7;
  if (severity >= 70) return 30;
  return severity >= 40 ? 90 : 180;
}

/** Whether the risk of an open exposure is accepted on `day`: rule 4 does not count it then, and
 *  it weighs nothing. */
export const isAccepted = ({ accepted_until: until }, day) => (until ?? null) !== null && until >= day;

/** Whether a plan may upgrade `deployment` on `day`: in its windows and not frozen. */
export function isOpen({ freezes }, deployment, day) {
  if (!deployment.windows.includes(day % 7)) return false;
  const frozen = freezes?.get(deployment.deployment_id) ?? [];
  return !frozen.some(({ from, until }) => from <= day && day <= until);
}

export const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

export const pairKey = (deploymentId, packageKey) => `${deploymentId} ${packageKey}`;

/** Weight of an open exposure on `day` (spec section 11). */
export function weightOn(day, criticality, advisory, fixBy) {
  const exploited = advisory.exploited_day !== null && advisory.exploited_day <= day;
  return criticality * advisory.severity
    * (exploited ? EXPLOITED_FACTOR : 1) * (day > fixBy ? OVERDUE_FACTOR : 1);
}

const NUMBERS_ARE_EXACT = Number.MAX_SAFE_INTEGER - 1000;

/** `input` with days near zero when its own days are BigInts or too large for exact numbers.
 *  Only differences between days and the day of the week matter to a plan, so a shift by whole
 *  weeks changes nothing. */
export function withSmallDays(input) {
  if (typeof input.day === 'number' && input.day <= NUMBERS_ARE_EXACT) return input;
  const today = BigInt(input.day);
  const start = today - today % 7n;
  const near = (day) => ((day ?? null) === null ? null : Number(BigInt(day) - start));
  const mapped = (rows, change) => new Map([...rows].map(([key, row]) => [key, change(row)]));
  return {
    ...input,
    day: near(today),
    advisories: mapped(input.advisories, (row) => ({
      ...row, published_day: near(row.published_day), exploited_day: near(row.exploited_day) })),
    exposures: mapped(input.exposures, (open) => mapped(open, (row) => ({
      opened_day: near(row.opened_day), fix_by: near(row.fix_by), accepted_until: near(row.accepted_until) }))),
    freezes: mapped(input.freezes ?? [], (list) => list.map(({ from, until }) => ({
      from: near(from), until: near(until) }))),
    plans: mapped(input.plans ?? [], (row) => ({ ...row, day: near(row.day) })),
    reports: mapped(input.reports ?? [], (list) => list.map((scan) => ({
      ...scan, day: near(scan.day), heard: near(scan.heard) }))),
  };
}
