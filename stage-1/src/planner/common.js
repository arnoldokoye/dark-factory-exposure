// Facts both policies and the plan checker share. Everything here is a pure function.
import { compareVersions, inside } from '../versions.js';

export const EXPLOITED_FACTOR = 10;
export const OVERDUE_FACTOR = 5;

/** Days from an exposure's opening to its fix-by day (spec section 9). */
export function daysToFix(severity) {
  if (severity >= 90) return 7;
  if (severity >= 70) return 30;
  return severity >= 40 ? 90 : 180;
}

export const inWindow = (deployment, day) => deployment.windows.includes(day % 7);

export const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

export const pairKey = (deploymentId, packageName) => `${deploymentId}/${packageName}`;

/** Weight of an open exposure on `day` (spec section 11). */
export function weightOn(day, criticality, advisory, fixBy) {
  const exploited = advisory.exploited_day !== null && advisory.exploited_day <= day;
  return criticality * advisory.severity
    * (exploited ? EXPLOITED_FACTOR : 1) * (day > fixBy ? OVERDUE_FACTOR : 1);
}

/** The oldest release newer than `running` outside every range of `advisory`, or null. */
export function oldestCloser(releases, running, advisory) {
  let oldest = null;
  for (const version of releases ?? []) {
    if (compareVersions(version, running) > 0 && !inside(version, advisory.ranges)
      && (oldest === null || compareVersions(version, oldest) < 0)) oldest = version;
  }
  return oldest;
}
