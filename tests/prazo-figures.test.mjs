// node --test tests/prazo-figures.test.mjs   — Prazo's two public totals: what is stored and what the card says.
// The collector runs for real on a copy of the site, with a stand-in for psql; no database.
// The --dry-run cases also run the other sources, which fail or answer as they can; only Prazo's are checked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { chmodSync, cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

const run = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const read = f => readFileSync(path.join(root, f), 'utf8');
const AS_OF = '2026-12-24T12:00:00Z';

const temp = t => { const d = mkdtempSync(path.join(tmpdir(), 'prazo-figures-')); t.after(() => rmSync(d, { recursive: true })); return d; };

/** The metrics of a collector run whose psql prints `answer` (null: psql fails). */
async function collect(t, answer) {
  const dir = temp(t);
  writeFileSync(path.join(dir, 'psql'), answer === null ? '#!/bin/sh\necho "connection refused" >&2\nexit 2\n' : `#!/bin/sh\necho '${answer}'\n`);
  // The Prazo unit's check would wait 30 s for its retry on a machine without the unit.
  writeFileSync(path.join(dir, 'systemctl'), '#!/bin/sh\nexit 0\n');
  for (const f of ['psql', 'systemctl']) chmodSync(path.join(dir, f), 0o755);
  const { stdout } = await run(process.execPath, [path.join(root, 'stats/collect.mjs'), '--dry-run'],
    { env: { ...process.env, PATH: `${dir}:${process.env.PATH}` } });
  return JSON.parse(stdout).metrics.filter(m => m.system === 'prazo');
}

/** The Prazo card's figures after baking these values: [people, active], '' when hidden. */
async function card(t, people, active, over = {}) {
  const dir = temp(t);
  cpSync(path.join(root, 'docs/index.html'), path.join(dir, 'index.html'));
  cpSync(path.join(root, 'docs/projects'), path.join(dir, 'projects'), { recursive: true });
  const metric = (id, value) => ({ id, system: 'prazo', value, public: true, asOf: AS_OF, sentence: 'x {value}',
    minPublic: { prazo_people_total: 1, prazo_active_30d: 10 }[id], ...over });
  writeFileSync(path.join(dir, 'in.json'), JSON.stringify({ generatedAt: AS_OF, systems: [],
    metrics: [metric('prazo_people_total', people), metric('prazo_active_30d', active)] }));
  await run(process.execPath, [path.join(root, 'stats/collect.mjs'), '--from', path.join(dir, 'in.json'),
    '--out', path.join(dir, 'live.json'), '--html', path.join(dir, 'index.html')]);
  const html = readFileSync(path.join(dir, 'index.html'), 'utf8');
  return ['prazo_people_total', 'prazo_active_30d'].map(id => {
    const [, attrs, text] = html.match(new RegExp(`<p class="figure" data-metric="${id}"([^>]*)>(.*?)</p>`));
    assert.equal(/ hidden/.test(attrs), text === '', `${id}: hidden exactly when empty`);
    return text.replace(/<[^>]+>/g, '');
  });
}

test('live.json gets the two totals and their time from Prazo, and nothing else', async t => {
  const metrics = await collect(t, `25|12|${AS_OF}`);
  assert.deepEqual(metrics.map(m => [m.id, m.value, m.asOf]), [['prazo_people_total', 25, AS_OF], ['prazo_active_30d', 12, AS_OF]]);
  const allowed = ['id', 'system', 'value', 'sentence', 'figure', 'figureOne', 'datedAfterDays', 'hero', 'asOf', 'public', 'minPublic'];
  for (const m of metrics) assert.deepEqual(Object.keys(m).filter(k => !allowed.includes(k)), [], m.id);
});

test('the query names only the public columns', () => {
  const queries = [...read('stats/collect.mjs').matchAll(/psqlCvStats\(`([^`]*)`/g)].map(m => m[1]);
  assert.equal(queries.length, 1);
  assert.match(queries[0], /^SELECT people_total, active_30d, to_char\(as_of .*\) FROM public_stats$/);
});

for (const [what, answer] of [['a failing database', null], ['an empty answer', ''], ['a broken answer', `NaN|-1|${AS_OF}`]]) {
  test(`${what}: no value, so no figure`, async t => {
    assert.deepEqual((await collect(t, answer)).map(m => [m.value, m.asOf]), [[null, null], [null, null]]);
  });
}

test('the card: singular, plural and the threshold of 10 for this month', async t => {
  assert.deepEqual(await card(t, 1, 1), ['1 person has used it', '']);
  assert.deepEqual(await card(t, 2, 2), ['2 people have used it', '']);
  assert.deepEqual(await card(t, 1234, 9), ['1,234 people have used it', '']);
  assert.deepEqual(await card(t, 25, 10), ['25 people have used it', '10 active this month']);
});

test('never 0, and nothing for a missing or invalid value', async t => {
  assert.deepEqual(await card(t, 0, 0), ['', '']);
  assert.deepEqual(await card(t, null, null), ['', '']);
  assert.deepEqual(await card(t, 'many', '12'), ['', '']);
});

/** Runs live.js with one Prazo figure that is `days` old; returns the text it adds and its classes. */
function age(days) {
  const attrs = { 'data-as-of': new Date(Date.now() - days * 864e5).toISOString(), 'data-dated-after-days': '7' };
  const el = { added: '', classes: [], getAttribute: k => attrs[k] ?? null, classList: { add: c => el.classes.push(c) }, appendChild: n => { el.added += n; } };
  vm.runInNewContext(read('docs/scripts/live.js'), { Intl, Date, document: { getElementById: () => null, createTextNode: s => s,
    querySelectorAll: s => (s === '.figure[data-as-of]' ? [el] : []) } });
  return [el.added, el.classes.join()];
}

test('older than 7 days: the date it was last updated', () => {
  assert.deepEqual(age(0.1), ['', '']);
  assert.deepEqual(age(6.9), ['', 'is-stale']);
  const [text, cls] = age(8);
  assert.match(text, /^, last updated \d{1,2} \w+ \d{4}$/);
  assert.equal(cls, 'is-stale');
});
