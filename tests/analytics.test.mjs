// node --test tests/analytics.test.mjs   — which pages count visits, and that our own browsers never do. No network.
// In a real browser: tests/analytics-browser.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { ANALYTICS_URL } from '../pdf/block-analytics.mjs';

const root = new URL('../', import.meta.url);
const read = f => readFileSync(new URL(f, root), 'utf8');
const html = dir => readdirSync(new URL(dir, root)).filter(f => f.endsWith('.html')).map(f => dir + f);
const count = (s, re) => (s.match(re) ?? []).length;

test('the homepage, every project, calendar and blog page load analytics.js once', () => {
  const pages = ['docs/index.html', ...html('docs/projects/'), ...html('docs/blog/'), ...html('docs/calendar/'), ...html('docs/calendar/pt/')];
  assert.ok(pages.length >= 16, `${pages.length} pages`);
  for (const f of pages) {
    const src = '../'.repeat(f.split('/').length - 2) + 'scripts/analytics.js';
    assert.equal(count(read(f), /analytics\.js/g), 1, f);
    assert.ok(read(f).includes(`    <script src="${src}" defer></script>\n</body>`), f);
  }
});

test('the blog template has it, so new posts get it', () => {
  assert.equal(count(read('blog/build.mjs'), /<script src="\.\.\/scripts\/analytics\.js" defer><\/script>\n<\/body>/g), 1);
});

test('never on the Obsidian page (its address can hold private note names) nor in the CV source', () => {
  for (const f of ['docs/o/index.html', 'pdf/cv.html']) assert.doesNotMatch(read(f), /analytics|cloudflareinsights/i, f);
});

test('the script: only on singledev.eu, with this site\'s key, and no other address than the beacon\'s', () => {
  const js = read('docs/scripts/analytics.js');
  assert.match(js, /HOST = 'singledev\.eu'/);
  assert.match(js, /KEY = 'singledev:no-analytics'/);
  assert.deepEqual(js.replace(/^\s*\/\/.*$/gm, '').match(/https?:\/\/[^'"\s]+/g), ['https://static.cloudflareinsights.com/beacon.min.js']);
});

test('cloudflareinsights.com is blocked in every script that opens a Playwright page', () => {
  for (const url of ['https://static.cloudflareinsights.com/beacon.min.js', 'https://cloudflareinsights.com/cdn-cgi/rum']) assert.match(url, ANALYTICS_URL);
  assert.doesNotMatch('https://example.org/?u=https://cloudflareinsights.com/', ANALYTICS_URL);
  const scripts = ['pdf/', 'og/', 'blog/', 'stats/'].flatMap(d => readdirSync(new URL(d, root)).filter(f => f.endsWith('.mjs')).map(f => d + f));
  const opening = scripts.filter(f => /\bnew(Page|Context)\(/.test(read(f)));
  assert.deepEqual(opening.sort(), ['og/build.mjs', 'pdf/build-md.mjs', 'pdf/build.mjs']);
  for (const f of opening) {
    const s = read(f);
    assert.equal(count(s, /await blockAnalytics\(/g), count(s, /\bnew(Page|Context)\(/g), f);
    assert.ok(s.indexOf('await blockAnalytics(') < s.indexOf('.goto('), `${f}: before the first goto`);
  }
});
