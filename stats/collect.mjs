#!/usr/bin/env node
// Collects live usage figures for the homepage and writes docs/data/live.json.
//
//   node stats/collect.mjs                 # collect, write docs/data/live.json, bake docs/index.html
//   node stats/collect.mjs --dry-run       # print the JSON, write nothing
//   node stats/collect.mjs --out x.json    # write the JSON elsewhere
//   node stats/collect.mjs --html x.html   # bake into another copy of index.html
//   node stats/collect.mjs --pages dir     # project pages to bake uptime into (default: projects/ next to the HTML)
//   node stats/collect.mjs --from y.json   # skip the sources, render an existing live.json
//   node stats/collect.mjs --check-cf      # verify the Cloudflare query against the live schema
//   node stats/collect.mjs --checks z.json # keep the check history elsewhere (default docs/data/checks.json)
//   node stats/collect.mjs --dry-run --now 2026-12-20T09:00:00Z   # testing: run as of that date
//   node stats/collect.mjs --from y.json --checks z.json --now <ISO>  # testing: recompute the
//                                          # per-system uptime from z.json as of --now (default: generatedAt)
//
// Environment (see README, "Live figures"): CF_API_TOKEN, CF_ACCOUNT_TAG, CF_SITE_TAG for PNCT;
// Prazo is read with psql as the role cv_stats over the local socket (PRAZO_DB_ROLE, PRAZO_DB,
// PRAZO_UNIT override the defaults cv_stats, prazo, prazo.service). The home-system counts come
// from the counts-only file written by stats/exporter (COUNTS_FILE, default
// /var/lib/singledev-counts/counts.json); the dated, hand-counted figures from
// stats/family-archive.json and stats/kitchen-stock.json. The idea engine's figures come from kb on
// the same Pi: /health (no token) and /first-steps/stats with KB_TOKEN read from kb's own env file
// outside this repo (KB_URL, default http://127.0.0.1:8020; KB_ENV_FILE, default ~/kb/.env).
//
// After writing the JSON it rewrites:
//   - in index.html, the <!-- live:start --> ... <!-- live:end --> region: the "Right now"
//     sentences (metrics that are public, have a value, reach their optional minPublic threshold
//     and aren't marked hero: false) or the static fallback sentence when there are none;
//   - in index.html, each <p class="figure" data-metric="...">: the project card's number, or an
//     empty hidden paragraph when the metric isn't publishable;
//   - on the project pages of the checked systems (SYSTEM_PAGES), the <span class="status"
//     data-system="...">: per-system uptime from the check history ("99.4% uptime, last 30
//     days"), or a plain word while there is under a week of history. The homepage shows no uptime.
// Output depends only on the data, so re-rendering the same JSON gives no diff.
// docs/scripts/live.js then turns the baked timestamp into "updated X ago" and applies the
// stale styling after 48 h.
//
// Each run also appends this run's health checks to docs/data/checks.json ({at, prazo, pnct, statsnap}:
// true = passed, false = failed, null = not checked; a failed check is retried once after 30 s and
// only a second failure is recorded as false), keeps the last 35 days, and computes
// uptime_30d and each checked system's uptime from it (stats/uptime.mjs).
//
// Node 18+ (global fetch), no dependencies. Meant to run from cron on the Raspberry Pi,
// followed by a commit and push of docs/data/live.json (see README, "Live figures").
//
// Rules:
//   - Every source returns a number or null. A source that fails, times out or is not
//     wired up yet returns null; null values are never shown on the site.
//   - Never estimate, round up or fill in a value. If it isn't measured, it's null.
//   - "public" is decided here, not by the source. Parking metrics stay private until
//     Devexperts signs off on publishing them.
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import os from 'node:os';
import { DAY_MS, UPTIME_DAYS, uptimeOf, systemUptime, shownUptime } from './uptime.mjs';
import { SOURCE_TIMEOUT_MS, fetchWithTimeout, cloudflareGraphQL } from './cloudflare.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_OUT = path.join(here, '..', 'docs', 'data', 'live.json');
const DEFAULT_HTML = path.join(here, '..', 'docs', 'index.html');
const DEFAULT_CHECKS = path.join(here, '..', 'docs', 'data', 'checks.json');
const CHECKS_KEEP_DAYS = 35;
// "Now" for the run: the PNCT window, the check row and the uptime windows. --now <ISO>
// overrides it, for testing only.
const nowArg = process.argv.indexOf('--now');
const NOW_GIVEN = nowArg >= 0;
const NOW = NOW_GIVEN ? new Date(process.argv[nowArg + 1]) : new Date();
if (Number.isNaN(NOW.getTime())) throw new Error('--now needs an ISO date, e.g. 2026-12-01T09:00:00Z');
/** Time of a check: the real time, or --now when testing. */
const checkTime = () => (NOW_GIVEN ? NOW : new Date()).toISOString();

// ---------- helpers ----------

const execFileP = promisify(execFile);

/** Runs one read-only query as the cv_stats role over the local socket; returns psql's unaligned output. */
async function psqlCvStats(sql) {
  const { stdout } = await execFileP('psql', ['-X', '-At', '-v', 'ON_ERROR_STOP=1',
    '-U', process.env.PRAZO_DB_ROLE ?? 'cv_stats', '-d', process.env.PRAZO_DB ?? 'prazo', '-c', sql],
    { timeout: SOURCE_TIMEOUT_MS });
  return stdout.trim();
}

/** Midnight Europe/Lisbon at the start of the given calendar day (day may be <= 0: Date rolls it over). */
function lisbonMidnight(year, month, day) {
  const guess = new Date(Date.UTC(year, month - 1, day));
  // Lisbon is UTC+0 or UTC+1 and switches at 01:00 UTC, so the offset at 00:00 UTC on that day
  // is the offset in force at local midnight.
  const name = new Intl.DateTimeFormat('en', { timeZone: 'Europe/Lisbon', timeZoneName: 'longOffset' })
    .formatToParts(guess).find(p => p.type === 'timeZoneName').value;          // "GMT", "GMT+01:00"
  const m = name.match(/GMT([+-])(\d{2}):(\d{2})/);
  const offsetMin = m ? (m[1] === '+' ? 1 : -1) * (Number(m[2]) * 60 + Number(m[3])) : 0;
  return new Date(guess.getTime() - offsetMin * 60_000);
}

/** The last `days` full days in Europe/Lisbon before `now`: { start, end } (end = today 00:00, exclusive). */
function lastFullLisbonDays(days, now = new Date()) {
  const [y, m, d] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Lisbon', year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(now).split('-').map(Number);
  return { start: lisbonMidnight(y, m, d - days), end: lisbonMidnight(y, m, d) };
}

// ---------- sources: one async function per metric ----------
// Each gets a context { now: Date, checks: [...] } (checks includes this run's row) and returns
// { value: number|null, asOf?: ISO string }. asOf defaults to "now" when value is set.

/** Prazo's two public totals, from the aggregate view public_stats in its database (migration V8 in
 * singledev-eu/prazo). The bot's own /stats reads the same view underneath, so the numbers can't disagree. */
let prazoStats = null;
const fromPrazo = key => async () => {
  prazoStats ??= psqlCvStats(`SELECT people_total, active_30d, to_char(as_of AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') FROM public_stats`);
  const m = (await prazoStats).match(/^(\d+)\|(\d+)\|(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z)$/);
  if (!m) throw new Error('unexpected output from public_stats');
  return { value: Number({ people: m[1], active30d: m[2] }[key]), asOf: m[3] };
};

// Cloudflare Web Analytics has data for pnct.singledev.eu from this day on (00:00 Europe/Lisbon).
// A window that starts earlier would be incomplete, so it stays null.
const PNCT_DATA_SINCE = '2026-11-16T00:00:00Z';
// Only the production host; Pages preview hosts (*.pnct-map.pages.dev) share the site tag.
const PNCT_HOST = 'pnct.singledev.eu';

const PNCT_QUERY = `query PnctVisits($accountTag: string!, $siteTag: string!, $host: string!, $start: Time!, $end: Time!) {
  viewer {
    accounts(filter: { accountTag: $accountTag }) {
      rumPageloadEventsAdaptiveGroups(limit: 1, filter: { siteTag: $siteTag, requestHost: $host, datetime_geq: $start, datetime_lt: $end }) {
        sum { visits }
      }
    }
  }
}`;

async function pnctVisitors30d() {
  // Visits to pnct.singledev.eu over the last 30 full days (Europe/Lisbon, today excluded), from
  // Cloudflare Web Analytics. Null until the whole window lies after PNCT_DATA_SINCE.
  const win = lastFullLisbonDays(30, NOW);
  if (win.start < new Date(PNCT_DATA_SINCE)) {
    const first = new Date(new Date(PNCT_DATA_SINCE).getTime() + 30 * DAY_MS).toISOString().slice(0, 10);
    console.error(`[collect] pnct_visitors_30d: window starts before Web Analytics data (${PNCT_DATA_SINCE.slice(0, 10)}); first figure on ${first}`);
    return { value: null };
  }
  const { CF_ACCOUNT_TAG: accountTag, CF_SITE_TAG: siteTag } = process.env;
  if (!accountTag || !siteTag) throw new Error('CF_ACCOUNT_TAG and CF_SITE_TAG must be set');
  const data = await cloudflareGraphQL(PNCT_QUERY,
    { accountTag, siteTag, host: PNCT_HOST, start: win.start.toISOString(), end: win.end.toISOString() });
  const accounts = data?.viewer?.accounts ?? [];
  if (!accounts.length) throw new Error('no account matched CF_ACCOUNT_TAG (or the token cannot read it)');
  const visits = accounts[0].rumPageloadEventsAdaptiveGroups?.[0]?.sum?.visits;
  // No rows means no recorded pageviews in the window; don't turn missing data into "0 visitors".
  if (!isNumber(visits)) throw new Error(`no Web Analytics data for ${PNCT_HOST} in the last 30 days`);
  return { value: visits, asOf: win.end.toISOString() };
}

async function uptime30d({ now, checks }) {
  // Share of passed health checks (every checked system, every run) over the last 30 days, from
  // docs/data/checks.json. Null until the history covers 30 days. Rounded down to 0.1 %, so a
  // single failure never shows as 100 %.
  const u = uptimeOf(checks, CHECKED_SYSTEMS, now);
  return { value: u && u.days === UPTIME_DAYS ? u.pct : null };
}

// Counts-only file written as root by stats/exporter/singledev-counts.py (timer, 15 min before each
// run here): {"generatedAt": ISO, "counts": {"archive_items_saved": n|null, ...}}. Missing, broken or
// older than COUNTS_MAX_AGE_MS: every figure from it is null.
const COUNTS_FILE = process.env.COUNTS_FILE ?? '/var/lib/singledev-counts/counts.json';
const COUNTS_MAX_AGE_MS = 72 * 60 * 60 * 1000;
let countsFile = null;

function readCounts() {
  countsFile ??= (async () => {
    const j = JSON.parse(await readFile(COUNTS_FILE, 'utf8'));
    if (!validTime(j.generatedAt) || typeof j.counts !== 'object' || j.counts === null) throw new Error(`${COUNTS_FILE}: unexpected format`);
    if (NOW.getTime() - Date.parse(j.generatedAt) > COUNTS_MAX_AGE_MS) throw new Error(`${COUNTS_FILE} is older than 72 h (${j.generatedAt})`);
    return j;
  })();
  return countsFile;
}

/** A source that takes one count from the exporter's file. */
const fromCounts = key => async () => {
  const c = await readCounts();
  const v = c.counts[key];
  if (v === null || v === undefined) throw new Error(`${key}: not counted by the exporter`);
  if (!Number.isInteger(v) || v < 0) throw new Error(`${key}: unexpected value in ${COUNTS_FILE}`);
  return { value: v, asOf: c.generatedAt };
};

/** A source that reads a dated, hand-counted value from a small JSON file in stats/:
 * {"<key>": n, "asOf": "YYYY-MM-DD", "counted": "how"}. */
const fromDatedFile = (name, key) => async () => {
  const file = path.join(here, name);
  const j = JSON.parse(await readFile(file, 'utf8'));
  if (!Number.isInteger(j[key]) || j[key] < 0) throw new Error(`${file}: "${key}" must be a whole number`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(j.asOf ?? '')) throw new Error(`${file}: "asOf" must be YYYY-MM-DD`);
  return { value: j[key], asOf: `${j.asOf}T00:00:00.000Z` };
};
// ---------- idea engine (kb, on this Pi) ----------

const KB_URL = process.env.KB_URL ?? 'http://127.0.0.1:8020';
const KB_ENV_FILE = process.env.KB_ENV_FILE ?? path.join(os.homedir(), 'kb', '.env');

/** Documents kb has indexed and not deleted (vault notes, one per idea of a digest, archive items). */
async function kbDocsIndexed() {
  const res = await fetchWithTimeout(`${KB_URL}/health`);
  if (!res.ok) throw new Error(`kb /health: HTTP ${res.status}`);
  const j = await res.json();
  if (j.ok !== true || !Number.isInteger(j.docs) || j.docs < 0) throw new Error('kb /health: unexpected format');
  return { value: j.docs };
}

/** First steps marked done (or ticked in the note). Only the KB_TOKEN line of kb's env file is read. */
async function firstStepsCompleted() {
  const line = (await readFile(KB_ENV_FILE, 'utf8')).split('\n').find(l => l.startsWith('KB_TOKEN='));
  const token = line?.slice('KB_TOKEN='.length).trim().replace(/^(['"])(.*)\1$/, '$2');
  if (!token) throw new Error(`no KB_TOKEN in ${KB_ENV_FILE}`);
  const res = await fetchWithTimeout(`${KB_URL}/first-steps/stats`, { headers: { 'X-KB-Token': token } });
  if (!res.ok) throw new Error(`kb /first-steps/stats: HTTP ${res.status}`);
  const j = await res.json();
  if (!Number.isInteger(j.done) || j.done < 0) throw new Error('kb /first-steps/stats: unexpected format');
  return { value: j.done };
}

// People shown on the private family archive site (people hidden from the site have no page).
const familyArchivePeople = fromDatedFile('family-archive.json', 'people');
// Products the kitchen stock tracker has enough history for (enough_history in its
// compute_product_stats(): bought on 2+ distinct dates at least 14 days apart).
const recurringProductsTracked = fromDatedFile('kitchen-stock.json', 'products');

async function parkingActiveUsers() {
  // Not collected: the Pi can't reach the company network. Private metric ("public": false)
  // until Devexperts approves publishing it.
  return { value: null };
}

async function parkingBookingsWeek() {
  // Not collected, see parkingActiveUsers.
  return { value: null };
}

// ---------- health checks: one per system ----------
// Each returns 'running' | 'degraded' | null (null = not checked; the site keeps its static text).

/** Running if the URL answers 2xx within 10 s; logs why not otherwise. */
async function siteStatus(url) {
  try {
    const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(10_000) });
    if (res.ok) return 'running';
    console.error(`[collect] ${url}: HTTP ${res.status}`);
    return 'degraded';
  } catch (e) {
    console.error(`[collect] ${url}: ${e.cause?.code ?? e.name}: ${e.cause?.message ?? e.message}`);
    return 'degraded';
  }
}

// A failed health check is tried once more after this delay; only a second failure is recorded.
const RETRY_DELAY_MS = 30_000;
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** Runs one system's check, retrying a failure once; logs both attempts. null = not checked. */
async function checkWithRetry(id) {
  const attempt = async n => {
    const status = await runSource(`health:${id}`, HEALTH[id]);
    console.error(`[collect] health:${id} attempt ${n}/2: ${status ?? 'not checked'}`);
    return status;
  };
  const first = await attempt(1);
  if (first !== 'degraded') return first;
  console.error(`[collect] health:${id}: retrying in ${RETRY_DELAY_MS / 1000} s`);
  await sleep(RETRY_DELAY_MS);
  return attempt(2);
}

const HEALTH = {
  /** Running if the Prazo systemd unit on this machine is active. */
  async prazo() {
    try {
      await execFileP('systemctl', ['is-active', '--quiet', process.env.PRAZO_UNIT ?? 'prazo.service'], { timeout: 10_000 });
      return 'running';
    } catch (e) {
      if (e.code === 'ENOENT') return null;           // no systemd here (e.g. a laptop): not checked
      return 'degraded';                              // non-zero exit: inactive, failed or unknown
    }
  },
  /** Running if https://pnct.singledev.eu answers 2xx within 10 s (retried once, see checkWithRetry). */
  pnct: () => siteStatus('https://pnct.singledev.eu/'),
  /** Running if https://stats.singledev.eu answers 2xx within 10 s (retried once, see checkWithRetry). */
  statsnap: () => siteStatus('https://stats.singledev.eu/'),
};

// ---------- registry ----------

const METRICS = [
  { id: 'prazo_people_total', system: 'prazo', public: true, hero: false, minPublic: 1, source: fromPrazo('people'), datedAfterDays: 7,
    sentence: '{value} people have used Prazo.',
    figure: '{value} people have used it',
    figureOne: '{value} person has used it' },
  { id: 'prazo_active_30d', system: 'prazo', public: true, minPublic: 10, source: fromPrazo('active30d'), datedAfterDays: 7,
    sentence: 'Prazo was used by {value} people this month.',
    figure: '{value} active this month' },
  { id: 'pnct_visitors_30d', system: 'pnct', public: true, minPublic: 100, period: '30d', source: pnctVisitors30d,
    sentence: 'The PNCT map had {value} visitors in the last 30 days.',
    sentenceOne: 'The PNCT map had {value} visitor in the last 30 days.',
    figure: '{value} visitors in the last 30 days' },
  { id: 'recurring_products_tracked', system: 'home', public: true, hero: false, static: true, minPublic: 100,
    source: recurringProductsTracked,
    sentence: 'The kitchen stock tracker follows {value} recurring products.',
    figure: '{value} recurring products tracked, as of {date}' },
  { id: 'archive_items_saved', system: 'home', public: true, minPublic: 200, source: fromCounts('archive_items_saved'),
    sentence: 'My web archive holds {value} items I saved.',
    figure: '{value} items I saved' },
  { id: 'meals_cooked', system: 'home', public: true, minPublic: 30, source: fromCounts('meals_cooked'),
    sentence: 'The family assistant has helped cook {value} meals.',
    figure: '{value} meals cooked through it' },
  { id: 'kb_docs_indexed', system: 'ideas', public: true, hero: false, minPublic: 500, source: kbDocsIndexed,
    sentence: 'The idea engine has indexed {value} documents.',
    figure: '{value} documents indexed' },
  // Shown in kb_docs_indexed's place on the card once it reaches minPublic.
  { id: 'first_steps_completed', system: 'ideas', public: true, hero: false, minPublic: 25, source: firstStepsCompleted,
    replaces: 'kb_docs_indexed',
    sentence: 'The idea engine has led to {value} first steps completed.',
    figure: '{value} first steps completed' },
  { id: 'family_archive_people', system: 'family', public: true, hero: false, static: true, source: familyArchivePeople,
    sentence: 'The family archive has {value} people.',
    figure: '{value} people, as of {date}' },
  // Collected and stored, shown nowhere: the homepage carries no uptime (the project pages show
  // each system's own figure).
  { id: 'uptime_30d', system: null, public: true, hero: false, period: '30d', source: uptime30d,
    sentence: 'Over the last 30 days, {value}% of health checks on my public systems passed.',
    sentenceAfter: 'My public systems passed {value}% of their health checks.' },
  { id: 'parking_active_users', system: 'parking', public: false, source: parkingActiveUsers,
    sentence: 'The office parking service has {value} active users.' },
  { id: 'parking_bookings_week', system: 'parking', public: false, source: parkingBookingsWeek,
    sentence: 'The office parking service took {value} bookings last week.' },
];

// minPublic: the metric is rendered only once its value reaches this (optional) threshold.
// hero: false keeps it out of "Right now". figure (optional): the project card's text in
// index.html ({value}, {date} = asOf as "19 Dec 2026"). replaces (optional): no card element of its own; once
// publishable it is shown in the named metric's element instead. static: the figure is a dated count, not a
// live one: no teal, no stale styling.
// figureOne (optional): the card's text when the value is 1. datedAfterDays (optional): once the figure is older than
// this many days, live.js adds the date it was last updated.
// period: the time window a sentence names ("in the last 30 days"). sentenceAfter (optional): the
// sentence to use when a metric with the same period is rendered before it in the paragraph, so
// the time phrase isn't repeated.
const registered = id => METRICS.find(x => x.id === id) ?? {};

// The checked systems. Each one's uptime is baked into its project page (SYSTEM_PAGES).
const SYSTEMS = [
  { id: 'prazo', status: 'running' },
  { id: 'pnct', status: 'running' },
  { id: 'statsnap', status: 'running' },
];
const SYSTEM_PAGES = { prazo: 'prazo.html', pnct: 'pnct.html', statsnap: 'stat-snapshot.html' };

// ---------- run ----------

async function runSource(name, fn) {
  try {
    return await fn();
  } catch (e) {
    console.error(`[collect] ${name} failed: ${e.message}`);
    return null;
  }
}

const isNumber = v => typeof v === 'number' && Number.isFinite(v);

const CHECKED_SYSTEMS = SYSTEMS.filter(s => !s.unchecked && HEALTH[s.id]).map(s => s.id);

/** Reads the check history; a missing file is an empty history, a broken one is an error. */
async function readChecks(file) {
  let text;
  try { text = await readFile(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  const rows = JSON.parse(text).checks;
  if (!Array.isArray(rows)) throw new Error(`${file}: "checks" must be an array`);
  return rows.filter(r => r && validTime(r.at)).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

/** Puts each checked system's uptime ({pct, days} or null) on its entry, from `checks` as of `now`. */
function addUptime(systems, checks, now) {
  for (const s of systems) if (CHECKED_SYSTEMS.includes(s.id)) s.uptime = systemUptime(checks, s.id, now);
}

/** One row per line, so each run adds a one-line diff. */
const checksJson = rows => `{\n  "checks": [\n${rows.map(r => `    ${JSON.stringify(r)}`).join(',\n')}${rows.length ? '\n' : ''}  ]\n}\n`;

async function collect(history) {
  const nowDate = NOW;
  const now = nowDate.toISOString();

  // Health checks first: this run's results count towards uptime_30d.
  const systems = await Promise.all(SYSTEMS.map(async s => {
    if (s.unchecked || !HEALTH[s.id]) return { id: s.id, status: s.status, checkedAt: null };
    const status = await checkWithRetry(s.id);
    return status
      ? { id: s.id, status, checkedAt: checkTime() }
      : { id: s.id, status: s.status, checkedAt: null };
  }));
  const row = { at: now };
  for (const id of CHECKED_SYSTEMS) {
    const s = systems.find(x => x.id === id);
    row[id] = s.checkedAt === null ? null : s.status === 'running';
  }
  const keepFrom = nowDate.getTime() - CHECKS_KEEP_DAYS * DAY_MS;
  const checks = [...history.filter(c => Date.parse(c.at) >= keepFrom), row];
  addUptime(systems, checks, nowDate);

  const metrics = await Promise.all(METRICS.map(async m => {
    const r = await runSource(m.id, () => m.source({ now: nowDate, checks }));
    const value = r && isNumber(r.value) ? r.value : null;
    return {
      id: m.id,
      system: m.system,
      value,
      sentence: m.sentence,
      ...(m.sentenceOne ? { sentenceOne: m.sentenceOne } : {}),
      ...(m.sentenceAfter ? { sentenceAfter: m.sentenceAfter } : {}),
      ...(m.period ? { period: m.period } : {}),
      ...(m.figure ? { figure: m.figure } : {}),
      ...(m.figureOne ? { figureOne: m.figureOne } : {}),
      ...(m.datedAfterDays ? { datedAfterDays: m.datedAfterDays } : {}),
      ...(m.hero === false ? { hero: false } : {}),
      ...(m.static ? { static: true } : {}),
      ...(m.replaces ? { replaces: m.replaces } : {}),
      asOf: value === null ? null : (r.asOf ?? now),
      public: m.public,
      ...(isNumber(m.minPublic) ? { minPublic: m.minPublic } : {}),
    };
  }));

  const anything = metrics.some(m => m.value !== null) || systems.some(s => s.checkedAt !== null);
  // generatedAt stays null while nothing is measured, so the site never claims "updated just now"
  // for an empty file.
  return { data: { generatedAt: anything ? now : null, metrics, systems }, checks };
}

// ---------- --check-cf: verify the PNCT query against the live GraphQL schema ----------

/** Walks the schema by introspection (no remembered field names) and runs the query once. */
async function checkCloudflare() {
  const unwrap = t => { while (t && t.ofType) t = t.ofType; return t; };
  const typeQuery = `query T($name: String!) { __type(name: $name) {
    fields { name args { name type { name kind ofType { name kind ofType { name kind } } } }
             type { name kind ofType { name kind ofType { name kind ofType { name kind } } } } }
    inputFields { name } } }`;
  const type = async name => (await cloudflareGraphQL(typeQuery, { name })).__type;
  const field = (t, name, where) => {
    const f = t?.fields?.find(x => x.name === name);
    if (!f) throw new Error(`field "${name}" not found on ${where}`);
    return f;
  };

  const root = (await cloudflareGraphQL('{ __schema { queryType { name } } }')).__schema.queryType.name;
  const viewer = unwrap(field(await type(root), 'viewer', root).type).name;
  const account = unwrap(field(await type(viewer), 'accounts', viewer).type).name;
  const rum = field(await type(account), 'rumPageloadEventsAdaptiveGroups', account);
  const group = unwrap(rum.type).name;
  const sum = unwrap(field(await type(group), 'sum', group).type).name;
  field(await type(sum), 'visits', sum);
  const filterType = unwrap(rum.args.find(a => a.name === 'filter')?.type)?.name;
  const filterFields = ((await type(filterType))?.inputFields ?? []).map(f => f.name);
  for (const f of ['siteTag', 'requestHost', 'datetime_geq', 'datetime_lt']) {
    if (!filterFields.includes(f)) throw new Error(`filter field "${f}" not found on ${filterType}`);
  }
  console.log(`schema ok: ${viewer}.accounts -> ${account}.rumPageloadEventsAdaptiveGroups(filter: ${filterType}) -> ${group}.sum.visits`);
  const end = new Date(), start = new Date(end.getTime() - 7 * 864e5);
  const week = await cloudflareGraphQL(PNCT_QUERY, { accountTag: process.env.CF_ACCOUNT_TAG, siteTag: process.env.CF_SITE_TAG,
    host: PNCT_HOST, start: start.toISOString(), end: end.toISOString() });
  if (!week?.viewer?.accounts?.length) throw new Error('no account matched CF_ACCOUNT_TAG (or the token cannot read it)');
  console.log(`query ok: ${week.viewer.accounts[0].rumPageloadEventsAdaptiveGroups?.[0]?.sum?.visits ?? 0} visits on ${PNCT_HOST} in the last 7 days`);
  const r = await pnctVisitors30d().catch(e => { console.log(`30-day figure: ${e.message}`); return null; });
  if (r) console.log(`30-day figure: ${r.value ?? 'not available yet'}`);
}

// ---------- baking into index.html ----------

const LIVE_START = '<!-- live:start (generated by stats/collect.mjs) -->';
const LIVE_END = '<!-- live:end -->';
const FALLBACK = '<span class="label">Right now:</span> Prazo is sending Telegram reminders about Portuguese deadlines from a Raspberry Pi, and the PNCT map is online at <a href="https://pnct.singledev.eu">pnct.singledev.eu</a>.';
// Words for the status cell when no uptime figure is shown. A failed last check reads "Live":
// a single failure never puts a warning on the page (the uptime figure carries it instead).
const STATUS_WORDS = { running: 'Running', degraded: 'Live' };

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const validTime = iso => typeof iso === 'string' && !Number.isNaN(Date.parse(iso));
const numberFormat = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });
const monthFormat = new Intl.DateTimeFormat('en', { month: 'long', timeZone: 'UTC' });
const dateFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const stampFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC' });

const publishable = m => m && m.public === true && isNumber(m.value)
  && (!isNumber(m.minPublic) || m.value >= m.minPublic)
  && typeof m.sentence === 'string' && m.sentence.includes('{value}')
  && (!m.sentence.includes('{month}') || validTime(m.asOf));

// period and sentenceAfter come from live.json, or from the registry for a live.json written before
// they existed (so --from on older data still avoids the repeated time phrase).
const periodOf = m => m.period ?? registered(m.id).period ?? null;
const sentenceAfterOf = m => [m.sentenceAfter, registered(m.id).sentenceAfter]
  .find(t => typeof t === 'string' && t.includes('{value}')) ?? null;
// Placement and figure text: from live.json, else from the registry (older live.json files).
const inHero = m => (m.hero ?? registered(m.id).hero) !== false;
const figureOf = m => [m.figure, registered(m.id).figure].find(t => typeof t === 'string' && t.includes('{value}')) ?? null;
/** The card's text for this value: figureOne for 1, else figure. */
const figureTextOf = m => (m.value === 1 && [m.figureOne, registered(m.id).figureOne].find(t => typeof t === 'string' && t.includes('{value}'))) || figureOf(m);
const datedAfterDaysOf = m => m.datedAfterDays ?? registered(m.id).datedAfterDays ?? null;
const isStatic = m => (m.static ?? registered(m.id).static) === true;
const replacesOf = m => m.replaces ?? registered(m.id).replaces ?? null;

/** One sentence as HTML. A unit right after {value} (e.g. "%") goes inside the teal span.
 * `after`: a metric with the same period is rendered earlier in the paragraph. */
function sentenceHtml(m, after = false) {
  const template = after && sentenceAfterOf(m) ? sentenceAfterOf(m)
    : m.value === 1 && typeof m.sentenceOne === 'string' && m.sentenceOne.includes('{value}') ? m.sentenceOne : m.sentence;
  return fill(template, m);
}

/** A template as HTML: {value} (with a unit right after it) in the number span, {month}, {date}. */
function fill(template, m, numClass = 'num') {
  return template.split(/(\{value\}%?|\{month\}|\{date\})/).map(part => {
    if (part.startsWith('{value}')) {
      const unit = part.slice('{value}'.length);
      return `<span class="${numClass}" data-value="${m.value}"${unit ? ` data-unit="${esc(unit)}"` : ''}>${numberFormat.format(m.value)}${esc(unit)}</span>`;
    }
    if (part === '{month}') return monthFormat.format(new Date(m.asOf));
    if (part === '{date}') return dateFormat.format(new Date(m.asOf));
    return esc(part);
  }).join('');
}

/** A project card's number: live figures in teal with data-as-of (live.js greys them after 48 h),
 * static ones in plain ink; an empty hidden paragraph when the metric isn't publishable. */
function figureHtml(id, data) {
  const shows = m => Boolean(m && figureOf(m) && publishable(m) && (!/\{month\}|\{date\}/.test(figureOf(m)) || validTime(m.asOf)));
  const all = data.metrics ?? [];
  const m = all.find(x => replacesOf(x) === id && shows(x)) ?? all.find(x => x.id === id);
  const template = m ? figureTextOf(m) : null;
  const ok = shows(m);
  if (!ok) return `<p class="figure" data-metric="${esc(id)}" hidden></p>`;
  if (isStatic(m)) return `<p class="figure is-static" data-metric="${esc(id)}">${fill(template, m, 'fig')}</p>`;
  const asOf = validTime(m.asOf) ? ` data-as-of="${esc(m.asOf)}"` : '';
  const dated = asOf && isNumber(datedAfterDaysOf(m)) ? ` data-dated-after-days="${datedAfterDaysOf(m)}"` : '';
  return `<p class="figure" data-metric="${esc(id)}"${asOf}${dated}>${fill(template, m)}</p>`;
}

function liveBlock(data) {
  const metrics = (data.metrics ?? []).filter(m => publishable(m) && inHero(m));
  const ind = '                ';
  if (!validTime(data.generatedAt) || !metrics.length) return `${ind}<p class="now-text">${FALLBACK}</p>\n`;
  const at = esc(data.generatedAt);
  return `${ind}<p class="now-text" id="now-text" data-generated-at="${at}"><span class="label">Right now:</span> ${metrics.map((m, i) => sentenceHtml(m,
    periodOf(m) !== null && metrics.slice(0, i).some(p => periodOf(p) === periodOf(m)))).join(' ')}</p>\n`
    + `${ind}<p class="now-meta" id="now-meta"><span class="dot" aria-hidden="true"></span><span>updated <time datetime="${at}">${stampFormat.format(new Date(data.generatedAt))} UTC</time></span></p>\n`;
}

/** The status cell: uptime once there is a week of history, else the status word. Never amber
 * (only docs/scripts/live.js adds is-warn, for data older than 48 h, via data-checked-at). */
function statusSpan(s) {
  const fallback = SYSTEMS.find(x => x.id === s.id)?.status;
  const status = STATUS_WORDS[s.status] ? s.status : fallback;
  const shown = CHECKED_SYSTEMS.includes(s.id) ? shownUptime(s.uptime) : null;
  const words = shown ? `${numberFormat.format(shown.pct)}% uptime, last ${shown.days} days` : STATUS_WORDS[status];
  const checked = validTime(s.checkedAt) ? ` data-checked-at="${esc(s.checkedAt)}"` : '';
  return `<span class="status" data-system="${esc(s.id)}"${checked}>${words}</span>`;
}

/** index.html: the "Right now" block and every card figure. Throws if a marker or a figure is missing. */
function bake(html, data) {
  if (!html.includes(LIVE_START) || !html.includes(LIVE_END)) throw new Error('index.html: live markers not found');
  html = html.slice(0, html.indexOf(LIVE_START) + LIVE_START.length) + '\n' + liveBlock(data) + html.slice(html.indexOf(LIVE_END));
  for (const m of METRICS.filter(x => x.figure && !x.replaces)) {
    const el = new RegExp(`<p class="figure[^"]*" data-metric="${m.id}"[^>]*>[\\s\\S]*?</p>`);
    if (!el.test(html)) throw new Error(`index.html: no figure for metric "${m.id}"`);
    html = html.replace(el, () => figureHtml(m.id, data));
  }
  return html;
}

/** A project page: its system's status span. Throws if it is missing. */
function bakePage(html, s, file) {
  const el = new RegExp(`<span class="status[^"]*" data-system="${s.id}"[^>]*>[^<]*</span>`);
  if (!el.test(html)) throw new Error(`${file}: no status for system "${s.id}"`);
  return html.replace(el, () => statusSpan(s));
}

async function writeAtomic(file, text) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(`${file}.tmp`, text);
  await rename(`${file}.tmp`, file);  // the site never sees a half-written file
}

async function main() {
  const args = process.argv.slice(2);
  const opt = name => { const i = args.indexOf(name); return i >= 0 ? path.resolve(args[i + 1]) : null; };
  const dryRun = args.includes('--dry-run');
  const out = opt('--out') ?? DEFAULT_OUT;
  const htmlFile = opt('--html') ?? DEFAULT_HTML;
  const pagesDir = opt('--pages') ?? path.join(path.dirname(htmlFile), 'projects');
  const from = opt('--from');
  const checksFile = opt('--checks') ?? DEFAULT_CHECKS;

  if (args.includes('--check-cf')) { await checkCloudflare(); return; }

  // --from only re-renders existing data: no sources, no checks, checks.json untouched. With an
  // explicit --checks it also recomputes each system's uptime from that file (for testing), as of
  // --now or else generatedAt, never the wall clock.
  const result = from ? { data: JSON.parse(await readFile(from, 'utf8')), checks: null }
    : await collect(await readChecks(checksFile));
  if (from && opt('--checks')) {
    const asOf = NOW_GIVEN ? NOW : validTime(result.data.generatedAt) ? new Date(result.data.generatedAt) : null;
    if (!asOf) throw new Error('--from with --checks needs --now or a generatedAt in the data');
    addUptime(result.data.systems ?? [], await readChecks(checksFile), asOf);
  }
  const { data, checks } = result;
  const json = JSON.stringify(data, null, 2) + '\n';
  if (dryRun) {
    process.stdout.write(json);
    if (checks) console.error(`[collect] dry run: ${checks.length} check row(s) in the last ${CHECKS_KEEP_DAYS} days incl. this run; nothing written`);
    return;
  }

  // Render everything first, then write: a missing marker fails the run before any file changes.
  const html = bake(await readFile(htmlFile, 'utf8'), data);
  const pages = [];
  for (const s of SYSTEMS) {
    const file = path.join(pagesDir, SYSTEM_PAGES[s.id]);
    const stored = (data.systems ?? []).find(x => x.id === s.id) ?? { id: s.id, status: s.status, checkedAt: null, uptime: null };
    pages.push([file, bakePage(await readFile(file, 'utf8'), stored, file)]);
  }
  await writeAtomic(out, json);
  await writeAtomic(htmlFile, html);
  for (const [file, text] of pages) await writeAtomic(file, text);
  if (checks) await writeAtomic(checksFile, checksJson(checks));    // last: a failed run adds no row
  const shown = (data.metrics ?? []).filter(publishable).length;
  console.log(`[collect] wrote ${path.relative(process.cwd(), out)}, baked ${path.relative(process.cwd(), htmlFile)} and ${pages.length} project page(s): ${shown} public metric(s) with values`);
}

main().catch(e => { console.error(e); process.exit(1); });
