// Uptime from the check history (docs/data/checks.json), shared by stats/collect.mjs and
// stats/changed.mjs. No dependencies, no clock: callers pass "now".

export const DAY_MS = 24 * 60 * 60 * 1000;
export const UPTIME_DAYS = 30;
/** Below this many days of history the table shows a plain status word instead of a percentage. */
export const UPTIME_MIN_DAYS = 7;

/**
 * Uptime of the systems `ids` over the last UPTIME_DAYS days before `now`, from check rows
 * sorted oldest first ({at, <id>: true|false|null}).
 *   pct:  passed ÷ checked (null = not checked, not counted), rounded down to 0.1 %, so a
 *         single failure never shows as 100 %;
 *   days: whole days of the window the history covers, counted from its oldest row
 *         (UPTIME_DAYS once that row is at least UPTIME_DAYS old).
 * Null when the window holds no result for these systems.
 */
export function uptimeOf(checks, ids, now) {
  const from = now.getTime() - UPTIME_DAYS * DAY_MS;
  const oldest = checks.length ? Date.parse(checks[0].at) : NaN;
  if (Number.isNaN(oldest)) return null;
  const results = checks.filter(c => Date.parse(c.at) >= from)
    .flatMap(c => ids.map(id => c[id]))
    .filter(r => typeof r === 'boolean');
  if (!results.length) return null;
  const passed = results.filter(Boolean).length;
  const days = oldest <= from ? UPTIME_DAYS : Math.max(0, Math.floor((now.getTime() - oldest) / DAY_MS));
  return { pct: Math.floor((passed / results.length) * 1000) / 10, days };
}

/** Uptime of one system: counted from the oldest row in which that system was actually checked. */
export const systemUptime = (checks, id, now) => uptimeOf(checks.filter(c => typeof c[id] === 'boolean'), [id], now);

/**
 * What the "Systems I run" table shows for a stored uptime ({pct, days} or null): {pct, days}
 * with days capped at UPTIME_DAYS, or null below UPTIME_MIN_DAYS (the cell then shows the status
 * word). The single rule for rendering and for deciding whether the page changed.
 */
export function shownUptime(u) {
  if (!u || typeof u.pct !== 'number' || !Number.isFinite(u.pct) || typeof u.days !== 'number') return null;
  const days = Math.min(Math.floor(u.days), UPTIME_DAYS);
  return days >= UPTIME_MIN_DAYS ? { pct: u.pct, days } : null;
}
