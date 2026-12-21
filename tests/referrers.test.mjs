// stats/referrers.mjs with a fake Cloudflare and a fake Telegram: node --test tests/referrers.test.mjs
// Every domain here is invented (or an alias from the script); no real referrer data in this repo.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { main, normaliseHost } from '../stats/referrers.mjs';

const TOKEN = '999:secret-token';
const SITE = 'pnct.singledev.eu';
const realFetch = globalThis.fetch;
const realLog = console.log, realError = console.error;
let dir, state, sites, rows, sent, queried, out, cloudflare, telegram;

const row = (refererHost, visits, { path: refererPath = '/', page = '/', interval = 1 } = {}) =>
  ({ sum: { visits }, avg: { sampleInterval: interval }, dimensions: { refererHost, refererPath, requestPath: page } });
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'referrers-'));
  state = path.join(dir, 'state', 'state.json');
  sites = path.join(dir, 'sites.json');
  await writeFile(sites, JSON.stringify([{ host: SITE, siteTagEnv: 'CF_SITE_TAG', since: '2026-11-16' }]));
  Object.assign(process.env, { CF_API_TOKEN: 'cf', CF_ACCOUNT_TAG: 'acc', CF_SITE_TAG: 'tag', TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_CHAT_ID: '42' });
  rows = {}; sent = []; queried = []; out = '';
  cloudflare = v => json({ data: { viewer: { accounts: [{ rumPageloadEventsAdaptiveGroups: rows[`${v.host} ${v.start.slice(0, 10)}`] ?? [] }] } } });
  telegram = () => json({ ok: true });
  globalThis.fetch = async (url, options) => {
    if (url === 'https://api.cloudflare.com/client/v4/graphql') {
      const { variables } = JSON.parse(options.body);
      queried.push(variables);
      return cloudflare(variables);
    }
    assert.equal(url, `https://api.telegram.org/bot${TOKEN}/sendMessage`);
    sent.push(Object.fromEntries(options.body));
    return telegram();
  };
  console.log = console.error = (...a) => { out += `${a.join(' ')}\n`; };
});
afterEach(async () => {
  globalThis.fetch = realFetch;
  console.log = realLog; console.error = realError;
  await rm(dir, { recursive: true, force: true });
});

const run = (now, ...args) => main(['--state', state, '--sites', sites, '--now', now, ...args]);
const saved = async () => JSON.parse(await readFile(state, 'utf8'));
const on = (day, ...r) => { rows[`${SITE} ${day}`] = r; };

/** A baseline up to 23 Nov (exclusive) with facebook.com and known.example. */
async function baseline() {
  on('2026-11-17', row('lm.facebook.com', 5), row('known.example', 2), row('', 100), row('singledev.eu', 9), row(SITE, 3));
  on('2026-11-20', row('m.facebook.com', 1));
  await run('2026-11-23T09:00:00Z');
}

test('baseline: records everything since the start date and sends one summary', async () => {
  await baseline();
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /baseline for pnct\.singledev\.eu/);
  assert.match(sent[0].text, /2 domains recorded:\n• <code>facebook\.com<\/code>: 6 visits\n• <code>known\.example<\/code>: 2 visits/);
  assert.equal(sent[0].disable_web_page_preview, 'true');
  assert.deepEqual([queried[0].start, queried.at(-1).end, queried.length], ['2026-11-16T00:00:00Z', '2026-11-23T00:00:00Z', 7]);
  assert.deepEqual(await saved(), { version: 1, sites: { [SITE]: { until: '2026-11-23', domains: {
    'facebook.com': { first_seen: '2026-11-17', last_seen: '2026-11-20', visits: 6 },
    'known.example': { first_seen: '2026-11-17', last_seen: '2026-11-17', visits: 2 } } } } });
  assert.deepEqual(await readdir(path.dirname(state)), ['state.json']);
});

test('new domain: visits, referring path if known, landing page, then the top known domains', async () => {
  await baseline();
  on('2026-11-24', row('www.New.example', 3, { path: '/post?<b>', page: '/i/area' }), row('new.example', 1), row('origin-only.example', 1, { interval: 10 }));
  on('2026-11-26', row('known.example', 4));
  await run('2026-11-30T09:00:00Z');
  assert.equal(sent.length, 2);
  assert.equal(sent[1].text, ['<b>New referrer domains this week</b>', 'pnct.singledev.eu, 23 Nov 2026 to 29 Nov 2026', '',
    '• <code>new.example</code>: 4 visits, from <code>/post?&lt;b&gt;</code>, to <code>/i/area</code> (+1 more)',
    '• <code>origin-only.example</code>: ~1 visit, to <code>/</code>', '',
    'Top known: <code>facebook.com</code> 6, <code>known.example</code> 6 (+4)'].join('\n'));
  const { until, domains } = (await saved()).sites[SITE];
  assert.equal(until, '2026-11-30');
  assert.deepEqual(domains['known.example'], { first_seen: '2026-11-17', last_seen: '2026-11-26', visits: 6 });
  assert.deepEqual(domains['new.example'], { first_seen: '2026-11-24', last_seen: '2026-11-24', visits: 4 });
});

test('nothing new: one short line; a second run on the same day sends nothing', async () => {
  await baseline();
  on('2026-11-25', row('known.example', 1));
  await run('2026-11-30T09:00:00Z');
  assert.equal(sent[1].text, 'No new referrer domains this week on pnct.singledev.eu (23 Nov 2026 to 29 Nov 2026).');
  await run('2026-11-30T15:00:00Z');
  assert.equal(sent.length, 2);
});

test('aliases, case, www. and our own domains', async () => {
  for (const [host, want] of Object.entries({ 't.co': 'x.com', 'X.com': 'x.com', 'l.facebook.com': 'facebook.com', 'lm.facebook.com': 'facebook.com',
    'm.facebook.com': 'facebook.com', 'WWW.Facebook.com': 'facebook.com', 'www.example.org': 'example.org', '': null,
    'singledev.eu': null, 'www.singledev.eu': null, 'stats.singledev.eu': null, 'notsingledev.eu': 'notsingledev.eu' })) {
    assert.equal(normaliseHost(host), want, host);
  }
  await baseline();
  on('2026-11-24', row('www.facebook.com', 1), row('l.facebook.com', 1));
  await run('2026-11-30T09:00:00Z');
  assert.match(sent[1].text, /^No new referrer domains/);
});

test('API error: nothing sent, old state kept, the next run covers the gap', async () => {
  await baseline();
  const before = await readFile(state, 'utf8');
  const good = cloudflare;
  cloudflare = v => (v.start.startsWith('2026-11-25') ? json({ data: null, errors: [{ message: 'boom' }] }) : good(v));
  await assert.rejects(run('2026-11-30T09:00:00Z'), /Cloudflare GraphQL: boom/);
  cloudflare = () => json({}, 503);
  await assert.rejects(run('2026-11-30T09:00:00Z'), /HTTP 503/);
  assert.equal(sent.length, 1);
  assert.equal(await readFile(state, 'utf8'), before);
  cloudflare = good; queried = [];
  await run('2026-12-07T09:00:00Z');
  assert.deepEqual([queried[0].start, queried.length], ['2026-11-23T00:00:00Z', 14]);
});

test('Telegram error: old state kept, no leftovers, no token in the error', async () => {
  await baseline();
  const before = await readFile(state, 'utf8');
  on('2026-11-24', row('new.example', 1));
  for (const fail of [() => json({ ok: false, description: 'chat not found' }, 400), () => json({ ok: false }),
    () => { throw new TypeError(`fetch failed for /bot${TOKEN}/`); }]) {
    telegram = fail;
    await assert.rejects(run('2026-11-30T09:00:00Z'), e => /Telegram sendMessage failed/.test(e.message) && !e.message.includes(TOKEN));
  }
  assert.equal(await readFile(state, 'utf8'), before);
  assert.deepEqual(await readdir(path.dirname(state)), ['state.json']);
  telegram = () => json({ ok: true });
  await run('2026-11-30T09:00:00Z');
  assert.match(sent.at(-1).text, /new\.example/);
});

test('--dry-run needs no Telegram credentials, prints the message, sends and saves nothing', async () => {
  delete process.env.TELEGRAM_BOT_TOKEN; delete process.env.TELEGRAM_CHAT_ID;
  on('2026-11-17', row('known.example', 2));
  await run('2026-11-23T09:00:00Z', '--dry-run');
  assert.match(out, /• known\.example: 2 visits/);
  assert.equal(sent.length, 0);
  assert.deepEqual(await readdir(dir), ['sites.json']);
});

test('a broken state file is an error, not a new baseline; the state must stay out of the repo', async () => {
  await baseline();
  await writeFile(state, '{"version":1');
  await assert.rejects(run('2026-11-30T09:00:00Z'), /not valid JSON/);
  state = fileURLToPath(new URL('../stats/state.json', import.meta.url));
  await assert.rejects(run('2026-11-30T09:00:00Z'), /outside the repository/);
  await assert.rejects(main(['--dryrun']), /unknown argument/);
  assert.equal(sent.length, 1);
});

test('a site added later gets its own baseline in the same message', async () => {
  await baseline();
  await writeFile(sites, JSON.stringify([{ host: SITE, siteTagEnv: 'CF_SITE_TAG', since: '2026-11-16' },
    { host: 'singledev.eu', siteTagEnv: 'CF_SITE_TAG', since: '2026-11-28' }]));
  rows['singledev.eu 2026-11-29'] = [row('known.example', 7)];
  await run('2026-11-30T09:00:00Z');
  assert.equal(sent.length, 2);
  assert.match(sent[1].text, /^No new referrer domains.*\n\n<b>Referrer domains: baseline for singledev\.eu<\/b>[^]*known\.example<\/code>: 7 visits/);
});

test('a flood of spam domains still fits one message', async () => {
  await baseline();
  on('2026-11-24', ...Array.from({ length: 500 }, (_, i) => row(`spam${i}.example`, 1, { path: `/${'x'.repeat(300)}` })));
  await run('2026-11-30T09:00:00Z');
  assert.ok(sent[1].text.replace(/<[^>]+>/g, '').length <= 4000);
  assert.match(sent[1].text, /… and \d+ more \(all in the state file\)\n\nTop known: /);
  assert.equal(Object.keys((await saved()).sites[SITE].domains).length, 502);
});
