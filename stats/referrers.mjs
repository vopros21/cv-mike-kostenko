#!/usr/bin/env node
// Weekly Telegram message: "New referrer domains this week", from Cloudflare Web Analytics.
//
//   node stats/referrers.mjs               # query, send one message, then save the state
//   node stats/referrers.mjs --dry-run     # print the message; send nothing, save nothing
//   node stats/referrers.mjs --check-cf    # verify fields and limits against the live GraphQL schema
//   node stats/referrers.mjs --state x.json --sites y.json   # other files (testing)
//   node stats/referrers.mjs --dry-run --now 2026-12-28T09:00:00Z   # testing: run as of that date
//
// Environment (see README, "New referrer domains"): CF_API_TOKEN, CF_ACCOUNT_TAG, and per site the
// variable named by its siteTagEnv in stats/referrer-sites.json (CF_SITE_TAG for PNCT); to send,
// TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID. REFERRERS_STATE_FILE overrides the state file.
//
// A domain is new if no earlier run has seen it on that site. A site's first run is its baseline.
// Each run covers the full UTC days since the last saved run, so a missed or failed week is made up
// for by the next one. The days are queried one by one: over a wide range Cloudflare answers from
// a coarser sample, which hides small referrers.
//
// This repository is public: referrer data lives only in the state file, never in the repo.
// Node 18+ (global fetch), no dependencies.
import { open, readFile, rename, rm, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import os from 'node:os';
import { cloudflareGraphQL } from './cloudflare.mjs';
import { DAY_MS } from './uptime.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.join(here, '..');
const DEFAULT_SITES = path.join(here, 'referrer-sites.json');
const STATE_VERSION = 1;
// Limits of rumPageloadEventsAdaptiveGroups, read from the API's own settings on 2026-12-21
// (--check-cf fails if they get tighter). A single query may span at most 93 days; we use one.
const PAGE_SIZE = 10_000;
const HISTORY_DAYS = 184;
const OWN_DOMAIN = 'singledev.eu';
const TOP_KNOWN = 5;
const TOP_BASELINE = 10;
const TELEGRAM_LIMIT = 4000;   // the API allows 4096 characters after entity parsing

// ---------- hosts ----------

const ALIASES = {
  'x.com': ['t.co', 'twitter.com', 'mobile.twitter.com', 'mobile.x.com'],
  'facebook.com': ['l.facebook.com', 'lm.facebook.com', 'm.facebook.com', 'web.facebook.com'],
  'instagram.com': ['l.instagram.com'],
  'linkedin.com': ['lnkd.in'],
  'reddit.com': ['old.reddit.com', 'out.reddit.com'],
  'youtube.com': ['m.youtube.com', 'youtu.be'],
};
const ALIAS_OF = new Map(Object.entries(ALIASES).flatMap(([to, from]) => from.map(f => [f, to])));

/** The domain a referrer host counts as, or null when it is empty or one of our own. */
export function normaliseHost(host) {
  const h = String(host ?? '').trim().toLowerCase().replace(/\.$/, '').replace(/^www\./, '');
  if (!h || h === OWN_DOMAIN || h.endsWith(`.${OWN_DOMAIN}`)) return null;
  return ALIAS_OF.get(h) ?? h;
}

// ---------- Cloudflare ----------

const QUERY = `query Referrers($accountTag: string!, $siteTag: string!, $host: string!, $start: Time!, $end: Time!) {
  viewer {
    accounts(filter: { accountTag: $accountTag }) {
      rumPageloadEventsAdaptiveGroups(limit: ${PAGE_SIZE}, orderBy: [sum_visits_DESC], filter: { siteTag: $siteTag, requestHost: $host, datetime_geq: $start, datetime_lt: $end }) {
        sum { visits }
        avg { sampleInterval }
        dimensions { refererHost refererPath requestPath }
      }
    }
  }
}`;

const isoDay = t => new Date(t).toISOString().slice(0, 10);
const dayStart = day => Date.parse(`${day}T00:00:00Z`);
const env = name => {
  if (!process.env[name]) throw new Error(`${name} is not set`);
  return process.env[name];
};

async function dayRows(site, day) {
  const data = await cloudflareGraphQL(QUERY, { accountTag: env('CF_ACCOUNT_TAG'), siteTag: env(site.siteTagEnv), host: site.host,
    start: `${day}T00:00:00Z`, end: `${isoDay(dayStart(day) + DAY_MS)}T00:00:00Z` });
  const accounts = data?.viewer?.accounts ?? [];
  if (!accounts.length) throw new Error('no account matched CF_ACCOUNT_TAG (or the token cannot read it)');
  const rows = accounts[0].rumPageloadEventsAdaptiveGroups;
  if (!Array.isArray(rows)) throw new Error('Cloudflare GraphQL: unexpected answer');
  if (rows.length >= PAGE_SIZE) console.error(`[referrers] ${site.host} ${day}: ${rows.length} rows, the smallest referrers may be cut off`);
  return rows;
}

const add = (map, key, n) => map.set(key, (map.get(key) ?? 0) + n);

/** Referring domains on the days from..until (until exclusive):
 * Map domain -> { visits, first, last, sampled, paths: Map, pages: Map }. */
async function referrersBetween(site, from, until) {
  const domains = new Map();
  let sampledDays = 0;
  for (let t = dayStart(from); t < dayStart(until); t += DAY_MS) {
    const day = isoDay(t);
    const rows = await dayRows(site, day);
    if (rows.some(r => r.avg?.sampleInterval > 1)) sampledDays++;
    for (const { sum: { visits }, avg, dimensions: d } of rows) {
      const domain = normaliseHost(d.refererHost);
      if (!domain) continue;
      if (!domains.has(domain)) domains.set(domain, { visits: 0, first: day, last: day, sampled: false, paths: new Map(), pages: new Map() });
      const e = domains.get(domain);
      e.visits += visits;
      e.last = day;
      e.sampled ||= avg?.sampleInterval > 1;
      // Most sites send only their origin, which arrives as "/": that isn't a known path.
      if (d.refererPath && d.refererPath !== '/') add(e.paths, d.refererPath, visits);
      add(e.pages, d.requestPath || '/', visits);
    }
  }
  console.error(`[referrers] ${site.host}: ${from} to ${until} (exclusive), ${domains.size} domain(s), ${sampledDays} sampled day(s)`);
  return domains;
}

// ---------- message (Telegram HTML) ----------

const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** Untrusted text as inline code: Telegram doesn't turn domains, URLs or /commands inside it into links. */
const code = s => {
  const clean = s.replace(/[\p{C}\p{Z}]+/gu, ' ');
  const chars = [...clean];
  return `<code>${esc(chars.length > 80 ? `${chars.slice(0, 79).join('')}…` : clean)}</code>`;
};
/** The message as it reads in the chat. */
const plain = html => html.replace(/<\/?(?:code|b)>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

const dateFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const showDay = day => dateFormat.format(new Date(dayStart(day)));
const visitsText = (n, sampled) => `${sampled ? '~' : ''}${n} visit${n === 1 ? '' : 's'}`;
const byVisits = ([a, x], [b, y]) => y.visits - x.visits || (a < b ? -1 : 1);

/** The most visited entry of a path map, plus how many others there are. */
function topPath(map) {
  const [first] = [...map].sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1));
  return `${code(first[0])}${map.size > 1 ? ` (+${map.size - 1} more)` : ''}`;
}

/** Joins head, as many items as fit in the budget, and tail. */
function fit(head, items, tail, budget) {
  const size = lines => plain(lines.join('\n')).length;
  let shown = items.length;
  const build = () => [...head, ...items.slice(0, shown),
    ...(shown < items.length ? [`… and ${items.length - shown} more (all in the state file)`] : []), ...tail];
  while (shown > 0 && size(build()) > budget) shown--;
  return build().join('\n');
}

function siteMessage({ site, from, until, known, seen, baseline }, budget) {
  const period = `${showDay(from)} to ${showDay(isoDay(dayStart(until) - DAY_MS))}`;
  if (baseline) {
    const all = [...seen].sort(byVisits);
    const head = [`<b>Referrer domains: baseline for ${site.host}</b>`, period, ''];
    if (!all.length) return [...head, 'No referrer domains yet.'].join('\n');
    const rest = all.length - TOP_BASELINE;
    return fit([...head, `${all.length} domain${all.length === 1 ? '' : 's'} recorded:`],
      all.slice(0, TOP_BASELINE).map(([d, e]) => `• ${code(d)}: ${visitsText(e.visits, e.sampled)}`),
      [...(rest > 0 ? [`… and ${rest} smaller ones`] : []), 'From now on only new domains are reported.'], budget);
  }
  const fresh = [...seen].filter(([d]) => !Object.hasOwn(known, d)).sort(byVisits);
  if (!fresh.length) return `No new referrer domains this week on ${site.host} (${period}).`;
  const items = fresh.map(([d, e]) => `• ${code(d)}: ${visitsText(e.visits, e.sampled)}`
    + `${e.paths.size ? `, from ${topPath(e.paths)}` : ''}, to ${topPath(e.pages)}`);
  const top = Object.entries(known).map(([d, k]) => [d, { visits: k.visits + (seen.get(d)?.visits ?? 0), now: seen.get(d)?.visits ?? 0 }])
    .sort(byVisits).slice(0, TOP_KNOWN)
    .map(([d, k]) => `${code(d)} ${k.visits}${k.now ? ` (+${k.now})` : ''}`);
  return fit([`<b>New referrer domains this week</b>`, `${site.host}, ${period}`, ''], items,
    ['', `Top known: ${top.length ? top.join(', ') : 'none yet'}`], budget);
}

// ---------- state ----------

const isDay = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(dayStart(s));

/** {version, sites: {host: {until, domains: {domain: {first_seen, last_seen, visits}}}}}.
 * Only a missing file is an empty state: a broken one must not turn into a new baseline. */
async function loadState(file) {
  let text;
  try { text = await readFile(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return { version: STATE_VERSION, sites: {} }; throw e; }
  let state;
  try { state = JSON.parse(text); } catch { throw new Error(`${file}: not valid JSON`); }
  const ok = state?.version === STATE_VERSION && state.sites && typeof state.sites === 'object'
    && Object.values(state.sites).every(s => isDay(s?.until) && s.domains && typeof s.domains === 'object');
  if (!ok) throw new Error(`${file}: unexpected format`);
  return state;
}

function mergeDomains(known, seen) {
  const domains = new Map(Object.entries(known));
  for (const [d, e] of seen) {
    const k = domains.get(d);
    domains.set(d, { first_seen: k?.first_seen ?? e.first, last_seen: e.last, visits: (k?.visits ?? 0) + e.visits });
  }
  return Object.fromEntries([...domains].sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** Writes the state next to its final place; the caller renames it once the message is sent, so
 * a full disk or a wrong path fails the run before anything goes out. */
async function prepareState(file, state) {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp`;
  const fh = await open(tmp, 'w', 0o600);
  try {
    await fh.writeFile(JSON.stringify(state, null, 1) + '\n');
    await fh.sync();
  } finally { await fh.close(); }
  return tmp;
}

// ---------- Telegram ----------

async function sendTelegram(html) {
  const token = process.env.TELEGRAM_BOT_TOKEN, chat = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chat || token.startsWith('123456:')) throw new Error('TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID must be set');
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      body: new URLSearchParams({ chat_id: chat, text: html, parse_mode: 'HTML', disable_web_page_preview: 'true' }),
      signal: AbortSignal.timeout(30_000),
    });
    const body = await res.text();
    if (!res.ok) throw new Error(`HTTP ${res.status} ${body.slice(0, 200)}`);
    if (JSON.parse(body).ok !== true) throw new Error('the message was not accepted');
  } catch (e) {   // the token is in the URL: never let it into the log
    throw new Error(`Telegram sendMessage failed: ${`${e.message}${e.cause ? ` (${e.cause.code ?? e.cause.message})` : ''}`.replaceAll(token, '<token>')}`);
  }
}

// ---------- --check-cf ----------

async function checkCloudflare(sites) {
  const dataset = 'rumPageloadEventsAdaptiveGroups';
  const typeQuery = `query T($name: String!) { __type(name: $name) {
    fields { name type { name ofType { name ofType { name ofType { name } } } }
             args { name type { name ofType { name ofType { name } } } } }
    inputFields { name } } }`;
  const type = async name => (await cloudflareGraphQL(typeQuery, { name })).__type;
  const nameOf = t => { while (t?.ofType) t = t.ofType; return t?.name; };
  const need = (list, names, where) => {
    const have = new Set((list ?? []).map(f => f.name));
    for (const n of names) if (!have.has(n)) throw new Error(`"${n}" not found on ${where}`);
  };
  const account = await type('account');
  need(account?.fields, [dataset], 'account');
  const rum = account.fields.find(f => f.name === dataset);
  const group = await type(nameOf(rum.type));
  for (const [name, fields] of Object.entries({ sum: ['visits'], avg: ['sampleInterval'], dimensions: ['refererHost', 'refererPath', 'requestPath'] })) {
    need(group.fields, [name], nameOf(rum.type));
    need((await type(nameOf(group.fields.find(f => f.name === name).type)))?.fields, fields, `${nameOf(rum.type)}.${name}`);
  }
  const filter = nameOf(rum.args.find(a => a.name === 'filter')?.type);
  need((await type(filter))?.inputFields, ['siteTag', 'requestHost', 'datetime_geq', 'datetime_lt'], filter);
  console.log('schema ok: refererHost, refererPath, requestPath, sum.visits, avg.sampleInterval and the filter fields exist');

  const data = await cloudflareGraphQL(`query S($accountTag: string!) { viewer { accounts(filter: { accountTag: $accountTag }) {
    settings { ${dataset} { enabled maxDuration maxPageSize notOlderThan } } } } }`, { accountTag: env('CF_ACCOUNT_TAG') });
  const s = data?.viewer?.accounts?.[0]?.settings?.[dataset];
  if (!s) throw new Error('no account matched CF_ACCOUNT_TAG (or the token cannot read it)');
  console.log(`limits: ${s.maxDuration / 86_400} days per query, ${s.notOlderThan / 86_400} days of history, ${s.maxPageSize} rows per page`);
  if (!s.enabled || s.maxDuration < 86_400 || s.notOlderThan < HISTORY_DAYS * 86_400 || s.maxPageSize < PAGE_SIZE) {
    throw new Error(`the limits are tighter than this script assumes (1 day, ${HISTORY_DAYS} days, ${PAGE_SIZE} rows)`);
  }
  for (const site of sites) {
    const day = isoDay(Date.now() - DAY_MS);
    console.log(`query ok: ${(await dayRows(site, day)).length} row(s) for ${site.host} on ${day}`);
  }
}

// ---------- run ----------

async function loadSites(file) {
  const sites = JSON.parse(await readFile(file, 'utf8'));
  const ok = Array.isArray(sites) && sites.length
    && sites.every(s => typeof s?.host === 'string' && typeof s.siteTagEnv === 'string' && isDay(s.since))
    && new Set(sites.map(s => s.host)).size === sites.length;
  if (!ok) throw new Error(`${file}: expected a list of { host, siteTagEnv, since: "YYYY-MM-DD" } with unique hosts`);
  return sites;
}

export async function main(args) {
  const opt = name => {
    const i = args.indexOf(name);
    if (i < 0) return null;
    if (!args[i + 1] || args[i + 1].startsWith('--')) throw new Error(`${name} needs a value`);
    return args[i + 1];
  };
  const flags = ['--dry-run', '--check-cf'], options = ['--state', '--sites', '--now'];
  const unknown = args.find((a, i) => !flags.includes(a) && !options.includes(a) && !options.includes(args[i - 1]));
  if (unknown) throw new Error(`unknown argument: ${unknown}`);   // a mistyped --dry-run must not send

  const sites = await loadSites(path.resolve(opt('--sites') ?? DEFAULT_SITES));
  if (args.includes('--check-cf')) return checkCloudflare(sites);

  const now = opt('--now') ? new Date(opt('--now')) : new Date();
  if (Number.isNaN(now.getTime())) throw new Error('--now needs an ISO date, e.g. 2026-12-28T09:00:00Z');
  const stateFile = path.resolve(opt('--state') ?? process.env.REFERRERS_STATE_FILE
    ?? path.join(os.homedir(), '.local', 'state', 'singledev-referrers', 'state.json'));
  const inRepo = path.relative(REPO, stateFile);
  if (!inRepo.startsWith('..') && !path.isAbsolute(inRepo)) throw new Error('the state file must be outside the repository (it is public)');

  const state = await loadState(stateFile);
  const next = { version: STATE_VERSION, sites: { ...state.sites } };
  const until = isoDay(now);   // today is not over yet: exclusive
  const oldest = isoDay(dayStart(until) - (HISTORY_DAYS - 1) * DAY_MS);
  const reports = [];
  for (const site of sites) {
    const old = state.sites[site.host];
    let from = old?.until ?? site.since;
    if (from >= until) {
      console.log(`[referrers] ${site.host}: already covered up to ${from}, nothing to do`);
      continue;
    }
    if (from < oldest) {
      console.error(`[referrers] ${site.host}: Cloudflare keeps ${HISTORY_DAYS} days; ${from} to ${oldest} is lost`);
      from = oldest;
    }
    const seen = await referrersBetween(site, from, until);
    const known = old?.domains ?? {};
    reports.push({ site, from, until, known, seen, baseline: !old });
    next.sites[site.host] = { until, domains: mergeDomains(known, seen) };
  }
  if (!reports.length) return;
  const budget = Math.floor(TELEGRAM_LIMIT / reports.length) - 2;
  const message = reports.map(r => siteMessage(r, budget)).join('\n\n');

  if (args.includes('--dry-run')) {
    console.log(`Would send:\n\n${plain(message)}\n\n(dry run: nothing sent, nothing saved)`);
    return;
  }
  const tmp = await prepareState(stateFile, next);
  try {
    await sendTelegram(message);
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
  await rename(tmp, stateFile);
  console.log(`[referrers] message sent, state saved to ${stateFile}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(e => { console.error(`[referrers] ${e.message}`); process.exitCode = 1; });
}
