// node --test tests/o-opener.test.mjs   — the Obsidian opener page (docs/o/index.html), run in a vm with a fake DOM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import vm from 'node:vm';

const html = readFileSync(new URL('../docs/o/index.html', import.meta.url), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];

function run(hash) {
  const els = {};
  const el = id => (els[id] ??= { id, hidden: true, textContent: '', href: undefined, removeAttribute(a) { delete this[a]; } });
  const loc = { hash, href: 'https://singledev.eu/o/' + hash };
  const ctx = { URLSearchParams, location: loc, document: { getElementById: el }, window: { addEventListener() {} } };
  vm.runInNewContext(script, ctx);
  return { loc, els, obsidianUrl: ctx.obsidianUrl };
}

test('a note link opens obsidian://open with only vault and file', () => {
  const file = 'ideas/Мої ідеї 2026/дайджест про <теги> & «лапки»';
  const hash = '#vault=knowledges&file=' + encodeURIComponent(file);
  const { loc, els } = run(hash);
  const want = 'obsidian://open?vault=knowledges&file=' + encodeURIComponent(file);
  assert.equal(loc.href, want);
  assert.equal(els.open.href, want);
  assert.equal(els.open.hidden, false);  // the visible fallback link
  assert.equal(els.file.textContent, file);  // textContent: never parsed as HTML
});

test('the bot\'s encoding (Python quote, safe="") round-trips', () => {
  const { loc } = run('#vault=knowledges&file=_inbox%2FSmallest%20first%20step');
  assert.equal(loc.href, 'obsidian://open?vault=knowledges&file=_inbox%2FSmallest%20first%20step');
});

test('anything else is refused and nothing is opened', () => {
  const { obsidianUrl } = run('');
  for (const h of ['', '#', '#file=a', '#vault=other&file=a', '#vault=Knowledges&file=a', '#vault=knowledges',
                   '#vault=knowledges&file=', '#vault=knowledges&file=a%0Ab', '#vault=knowledges&file=' + 'x'.repeat(1025),
                   '#url=https://evil.example', '#vault=x&vault=knowledges&file=a']) {  // the first vault counts
    assert.equal(obsidianUrl(h), null, h);
  }
  const { loc, els } = run('#vault=evil&file=a');
  assert.equal(loc.href, 'https://singledev.eu/o/#vault=evil&file=a');  // not navigated
  assert.equal(els.open.hidden, true);
  assert.equal(els.open.href, undefined);
  assert.equal(els.bad.hidden, false);
});

test('extra parameters are ignored and odd file names stay inside the file parameter', () => {
  const { obsidianUrl } = run('');
  const r = obsidianUrl('#vault=knowledges&file=a%26vault%3Dx%23y&url=javascript:alert(1)');
  assert.equal(r.url, 'obsidian://open?vault=knowledges&file=a%26vault%3Dx%23y');
  assert.ok(obsidianUrl('#vault=knowledges&file=javascript:alert(1)').url.startsWith('obsidian://open?vault=knowledges&file=javascript%3A'));
});

test('noindex, CSP hash of the inline script, no external requests', () => {
  assert.match(html, /<meta name="robots" content="noindex, nofollow">/);
  const hash = createHash('sha256').update(script, 'utf8').digest('base64');
  assert.ok(html.includes(`script-src 'sha256-${hash}'`), 'CSP hash must match the script');
  assert.match(html, /default-src 'none'/);
  const tags = html.replace(/<script>[\s\S]*?<\/script>/, '');
  assert.doesNotMatch(tags, /\b(src|href)\s*=\s*["']?(https?:)?\/\//i);
  assert.doesNotMatch(html, /gtag|analytics|plausible|goatcounter|cloudflareinsights/i);
});
