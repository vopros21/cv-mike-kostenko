// stats/referrers-alert.mjs run as a process with a fake fetch: node --test tests/referrers-alert.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const TOKEN = '999:secret-token';
const script = fileURLToPath(new URL('../stats/referrers-alert.mjs', import.meta.url));

/** Runs the sender; `answer` is the body of the fake fetch. Each request is printed as a REQ line. */
function run(answer, env = { TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_CHAT_ID: '42' }) {
  const fake = `globalThis.fetch = async (url, o) => {
    console.log('REQ ' + JSON.stringify({ ok: url === 'https://api.telegram.org/bot${TOKEN}/sendMessage', ...Object.fromEntries(o.body) }));
    ${answer} };`;
  const r = spawnSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(fake)}`, script], { env, encoding: 'utf8' });
  const out = r.stdout + r.stderr;
  return { status: r.status, out, requests: out.split('\n').filter(l => l.startsWith('REQ ')).map(l => JSON.parse(l.slice(4))) };
}

test('sends exactly one message with the agreed text', () => {
  const r = run(`return new Response('{"ok":true}');`);
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(r.requests, [{ ok: true, chat_id: '42', text: '⚠️ Referrer report failed. See journalctl --user -u singledev-referrers',
    parse_mode: 'HTML', disable_web_page_preview: 'true' }]);
  assert.ok(!r.out.includes(TOKEN));
});

test('a refused or failed send exits 1 after one try and never logs the token', () => {
  for (const answer of [`return new Response('{"ok":false,"description":"chat not found"}', { status: 400 });`,
    `return new Response('{"ok":false}');`, `throw new TypeError('fetch failed: ' + url);`]) {
    const r = run(answer);
    assert.equal(r.status, 1);
    assert.equal(r.requests.length, 1);
    assert.match(r.out, /Telegram sendMessage failed/);
    assert.ok(!r.out.includes(TOKEN));
  }
});

test('missing credentials: exit 1, nothing sent', () => {
  const r = run(`return new Response('{"ok":true}');`, {});
  assert.equal(r.status, 1);
  assert.equal(r.requests.length, 0);
  assert.match(r.out, /TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID must be set/);
});
