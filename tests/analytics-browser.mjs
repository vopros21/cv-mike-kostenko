// analytics.js in a real browser, on the files in docs/:
//   PLAYWRIGHT_DIR=pdf/node_modules/playwright [BEACON_FILE=beacon.min.js] node tests/analytics-browser.mjs
// Nothing reaches Cloudflare or the live site: the browser has no DNS, pages come from docs/, and every request to
// cloudflareinsights.com is answered here and counted. BEACON_FILE is a saved copy of Cloudflare's real script;
// without it a stand-in sends one report per load, as the real one does. SHOTS=<folder> saves the message.
import { createRequire } from 'node:module';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const { chromium } = createRequire(import.meta.url)(path.resolve(process.env.PLAYWRIGHT_DIR ?? 'pdf/node_modules/playwright'));
const DOCS = fileURLToPath(new URL('../docs', import.meta.url));
const LIVE = 'https://singledev.eu', KEY = 'singledev:no-analytics', REAL = process.env.BEACON_FILE;
const BEACON = REAL ? readFileSync(REAL, 'utf8')
  : "fetch('https://cloudflareinsights.com/cdn-cgi/rum',{method:'POST',mode:'no-cors',body:JSON.stringify({eventType:1,location:location.href})})";
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png', '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.jpg': 'image/jpeg' };
let passed = 0, failed = 0;
const check = (ok, what) => { ok ? passed++ : failed++; console.log((ok ? 'PASS ' : 'FAIL ') + what); };
const browser = await chromium.launch({ args: ['--host-resolver-rules=MAP * ~NOTFOUND'] });

async function visitor({ automated = false, size = { width: 1200, height: 800 }, colorScheme = 'light' } = {}) {
  const ctx = await browser.newContext({ viewport: size, colorScheme });
  const seen = { beacons: 0, reports: [], errors: [], outside: [] };
  if (!automated) await ctx.addInitScript(() => Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false, configurable: true }));
  await ctx.route('**/*', route => {
    const req = route.request(), u = new URL(req.url());
    if (u.hostname === 'static.cloudflareinsights.com') {
      seen.beacons++;
      return route.fulfill({ contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: BEACON });
    }
    if (/(^|\.)cloudflareinsights\.com$/.test(u.hostname)) {
      // after the page view the real beacon can also send its speed figures (eventType 3): not another visit
      if (req.method() === 'POST') { const r = JSON.parse(req.postData()); if (r.eventType !== 3) seen.reports.push(r); }
      return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } });
    }
    const file = path.join(DOCS, decodeURIComponent(u.pathname.endsWith('/') ? u.pathname + 'index.html' : u.pathname));
    if (!existsSync(file)) { seen.outside.push(req.url()); return route.abort(); }
    return route.fulfill({ contentType: TYPES[path.extname(file)] ?? 'application/octet-stream', body: readFileSync(file) });
  });
  const page = await ctx.newPage();
  page.on('pageerror', e => seen.errors.push(String(e)));
  const open = async (url, waitUntil = 'load') => { await page.goto(url, { waitUntil }); await page.waitForTimeout(REAL ? 700 : 300); };
  const state = () => page.evaluate(k => ({ url: location.href, flag: localStorage.getItem(k), tags: document.querySelectorAll('script[data-cf-beacon]').length,
    note: document.querySelector('.notice')?.textContent ?? null }), KEY);
  return { ctx, page, seen, open, state };
}

const list = dir => readdirSync(path.join(DOCS, dir)).filter(f => f.endsWith('.html') && f !== 'index.html').map(f => `/${dir}/${f}`);
const pages = ['/', '/blog/', '/calendar/', '/calendar/pt/', ...list('projects'), ...list('blog')];
const allPages = async some => {
  const v = await visitor();
  let good = 0;
  for (const p of some) {
    const before = [v.seen.beacons, v.seen.reports.length];
    await v.open(LIVE + p);
    const s = await v.state();
    if (s.tags === 1 && !s.note && v.seen.beacons === before[0] + 1 && v.seen.reports.length === before[1] + 1 && v.seen.reports.at(-1).location === LIVE + p) good++;
    else console.log('  not one report:', p, JSON.stringify([s, before, v.seen.beacons, v.seen.reports.length]));
  }
  check(good === some.length && !v.seen.errors.length, `normal visitor: one beacon and one report on each of ${some.length} pages (${some[0]} …) ${v.seen.errors}`);
};

await Promise.all([
  allPages(pages.slice(0, 8)),
  allPages(pages.slice(8)),
  (async () => {
    const v = await visitor({ automated: true });
    for (const p of ['/', '/projects/pnct.html', '/blog/']) await v.open(LIVE + p);
    check((await v.page.evaluate(() => navigator.webdriver)) === true && !v.seen.beacons && !v.seen.reports.length, 'automated browser: no beacon, no report');
    const w = await visitor();
    for (const o of ['http://localhost', 'https://www.singledev.eu', 'https://vopros21.github.io', 'https://singledev.eu.example.org']) await w.open(o + '/');
    check(!w.seen.beacons && !w.seen.reports.length, 'other host names: no beacon, no report');
  })(),
  (async () => {
    // the page goes on to obsidian:// at once, so it never reports "load"
    const v = await visitor();
    await v.open(LIVE + '/o/#vault=knowledges&file=private%2Fnote', 'commit');
    check((await v.page.locator('#file').textContent()) === 'private/note' && !v.seen.beacons && !v.seen.reports.length && !v.seen.outside.length,
      '/o/ with a note name, normal visitor: works, no beacon, no report, no request at all');
    await v.open(LIVE + '/o/?analytics=on#vault=knowledges&file=private%2Fnote', 'commit');
    check(!v.seen.beacons && !v.seen.reports.length, '/o/?analytics=on: still nothing');
  })(),
  (async () => {
    const v = await visitor({ size: { width: 375, height: 667 }, colorScheme: 'dark' });
    await v.open(LIVE + '/projects/prazo.html?a=1&analytics=off&print&b=x%20y#main');
    let s = await v.state();
    check(s.url === LIVE + '/projects/prazo.html?a=1&print&b=x%20y#main', `?analytics=off leaves the URL, the rest stays: ${s.url}`);
    check(s.flag === '1' && s.note === 'Visit statistics are off in this browser.', `opted out, and told so: «${s.note}»`);
    const box = await v.page.locator('.notice').boundingBox();
    check(box.x >= 0 && box.x + box.width <= 375 && box.y >= 0 && box.y + box.height <= 667, 'the message fits a phone');
    if (process.env.SHOTS) await v.page.screenshot({ path: path.join(process.env.SHOTS, 'notice-phone-dark.png') });
    await v.page.emulateMedia({ media: 'print' });
    check(!(await v.page.locator('.notice').isVisible()), 'the message is not printed');
    await v.page.emulateMedia({ media: 'screen' });
    await v.page.waitForTimeout(5000);
    check((await v.state()).note === null, 'the message goes away by itself');
    await v.open(LIVE + '/');
    s = await v.state();
    check(s.tags === 0 && !s.note && !v.seen.beacons && !v.seen.reports.length, 'opted-out browser: no beacon, no report, on that visit and later');
    await v.open(LIVE + '/calendar/pt/?analytics=off');
    check((await v.state()).note === 'Estatísticas de visitas desativadas neste navegador.', 'in Portuguese on the PT calendar page');
    await v.open(LIVE + '/?analytics=on');
    s = await v.state();
    check(s.flag === null && s.url === LIVE + '/' && s.note === 'Visit statistics are on in this browser.' && v.seen.reports.length === 1, '?analytics=on opts back in and counts that visit');
  })(),
  (async () => {
    const v = await visitor();
    await v.ctx.addInitScript(() => Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('blocked', 'SecurityError'); } }));
    await v.open(LIVE + '/?analytics=off');
    check((await v.page.locator('.notice').textContent()) === "This browser didn't let the site save your choice." && !v.seen.errors.length, 'blocked storage: says the choice was not saved');
    if (process.env.SHOTS) await v.page.screenshot({ path: path.join(process.env.SHOTS, 'notice-desktop.png') });
  })(),
]);
await browser.close();
console.log(`${passed} passed, ${failed} failed (${REAL ? "Cloudflare's real beacon" : 'stand-in beacon'}, reports intercepted)`);
process.exit(failed ? 1 : 0);
