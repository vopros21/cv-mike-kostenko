// Builds the blog from blog/posts/*.md into docs/blog/ (committed, served by GitHub Pages).
// Usage: cd blog && npm i && npm run build
//
// docs/blog/ is regenerated from scratch on every build. Outside it, only the
// <!-- blog:start --> ... <!-- blog:end --> section of docs/llms.txt, the writing:* and
// writing-nav:* marker blocks of docs/index.html, and the <!--blog:NAME-->...<!--/blog:NAME-->
// marker pairs of every other page in docs/ (outside docs/blog/) are touched.
// With no published post, every link to the blog (the "Writing" nav and footer links, the RSS
// links) is left out; /blog/ itself stays reachable by URL. The first published post brings them back.
// Output is deterministic (no build timestamps), so rebuilding without changes gives no diff.
import { readdir, readFile, writeFile, mkdir, rm, cp, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import matter from 'gray-matter';
import { marked } from 'marked';

const here = path.dirname(fileURLToPath(import.meta.url));
const POSTS_DIR = path.join(here, 'posts');
const IMAGES_DIR = path.join(POSTS_DIR, 'images');
const DOCS = path.join(here, '..', 'docs');
const OUT = path.join(DOCS, 'blog');
const LLMS = path.join(DOCS, 'llms.txt');
const HOME = path.join(DOCS, 'index.html');

const SITE = 'https://singledev.eu';
const BLOG_URL = `${SITE}/blog/`;
const OG_IMAGE = `${SITE}/images/og.png`;
const CATEGORIES = ['tech', 'life'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// ---------- helpers ----------
const escapeHtml = s => String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const escapeXml = escapeHtml;

const toUtcDate = iso => new Date(`${iso}T00:00:00Z`);
const formatDate = iso => { const d = toUtcDate(iso); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };
const rfc822 = iso => {
  const d = toUtcDate(iso);
  return `${DAYS[d.getUTCDay()]}, ${String(d.getUTCDate()).padStart(2, '0')} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()} 00:00:00 +0000`;
};
const readingTime = md => {
  const words = md.replace(/```[\s\S]*?```/g, m => m.replace(/[^\s\w]/g, ' ')).split(/\s+/).filter(w => /\w/.test(w)).length;
  return Math.max(1, Math.round(words / 200));
};

const exists = async p => { try { await stat(p); return true; } catch { return false; } };

async function isFile(p) { try { return (await stat(p)).isFile(); } catch { return false; } }

class BuildError extends Error {}
const fail = msg => { throw new BuildError(msg); };

// ---------- load + validate posts ----------
async function loadPosts() {
  const files = (await readdir(POSTS_DIR)).filter(f => f.endsWith('.md')).sort();
  const posts = [];
  const bySlug = new Map();

  for (const file of files) {
    const where = `blog/posts/${file}`;
    const { data, content, matter: rawFrontMatter } = matter(await readFile(path.join(POSTS_DIR, file), 'utf8'));

    for (const field of ['title', 'date', 'summary']) {
      if (data[field] === undefined || data[field] === null || String(data[field]).trim() === '') {
        fail(`${where}: missing required front-matter field "${field}"`);
      }
    }
    // YAML turns an unquoted 2026-10-05 into a Date and silently rolls over invalid ones
    // (2026-13-40 becomes 2027-02-09), so validate the raw text from the front matter.
    const rawDate = (rawFrontMatter.match(/^date:\s*["']?([^"'\s#]+)/m) || [])[1];
    const date = String(rawDate ?? data.date).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(toUtcDate(date)) || toUtcDate(date).toISOString().slice(0, 10) !== date) {
      fail(`${where}: "date" must be a valid YYYY-MM-DD date, got "${date}"`);
    }
    if (data.category !== undefined && !CATEGORIES.includes(data.category)) {
      fail(`${where}: "category" must be one of ${CATEGORIES.map(c => `"${c}"`).join(', ')}, got "${data.category}"`);
    }
    if (data.draft !== undefined && typeof data.draft !== 'boolean') {
      fail(`${where}: "draft" must be true or false, got "${data.draft}"`);
    }

    const slug = file.replace(/\.md$/, '').replace(/^\d{4}-\d{2}-\d{2}-/, '');
    if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) {
      // Jekyll (still active on docs/) skips names starting with "_" or "."; keep slugs URL-safe.
      fail(`${where}: slug "${slug}" must use lowercase letters, digits and hyphens, and must not start with "_", "." or "-"`);
    }
    if (bySlug.has(slug)) fail(`${where}: duplicate slug "${slug}" (also used by blog/posts/${bySlug.get(slug)})`);
    bySlug.set(slug, file);

    posts.push({
      file, slug, date,
      title: String(data.title).trim(),
      summary: String(data.summary).trim(),
      category: data.category,
      draft: data.draft === true,
      body: content.replace(/^\s*\n/, ''),
    });
  }

  const published = posts
    .filter(p => !p.draft)
    .sort((a, b) => b.date.localeCompare(a.date) || a.slug.localeCompare(b.slug));
  for (const post of published) {
    post.html = marked.parse(post.body).trim();
    post.images = await imageRefs(post);
  }
  return published;
}

// Images a post uses from blog/posts/images/, found in the rendered HTML so both
// Markdown ![alt](images/x.png) and raw <img src="images/x.png"> count.
// External URLs and other paths (e.g. ../images/og.png) are left alone.
async function imageRefs(post) {
  const where = `blog/posts/${post.file}`;
  const refs = new Set();
  for (const [, , src] of post.html.matchAll(/<img\b[^>]*?\ssrc\s*=\s*(["']?)([^"'\s>]+)\1/gi)) {
    const clean = decodeURI(src.replace(/&amp;/g, '&').split(/[?#]/)[0]).replace(/^\.\//, '');
    if (!clean.startsWith('images/')) continue;
    const rel = path.posix.normalize(clean.slice('images/'.length));
    if (rel.startsWith('..') || rel === '.' || rel === '') fail(`${where}: image path "${src}" points outside blog/posts/images/`);
    if (!(await isFile(path.join(IMAGES_DIR, rel)))) fail(`${where}: image "${src}" not found (expected blog/posts/images/${rel})`);
    refs.add(rel);
  }
  return [...refs];
}

// ---------- page shell (same as docs/projects/*.html) ----------
function shell({ title, description, canonical, ogType, body, rss }) {
  return `<!DOCTYPE html>
<html lang="en">

<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${escapeHtml(title)}</title>
    <meta name="description" content="${escapeHtml(description)}">
    <link rel="canonical" href="${canonical}">
    <meta property="og:type" content="${ogType}">
    <meta property="og:title" content="${escapeHtml(title)}">
    <meta property="og:description" content="${escapeHtml(description)}">
    <meta property="og:url" content="${canonical}">
    <meta property="og:image" content="${OG_IMAGE}">
    <meta name="twitter:card" content="summary_large_image">
${rss ? `    <link rel="alternate" type="application/rss+xml" title="Mike Kostenko — Blog" href="${BLOG_URL}feed.xml">\n` : ''}    <link rel="preload" href="../fonts/ibm-plex-sans-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
    <link rel="stylesheet" href="../styles.css">
    <link rel="icon" type="image/x-icon" href="../images/favicon.ico">
</head>

<body>
    <a class="skip" href="#main">Skip to content</a>
    <header class="topbar">
        <div class="container">
            <a class="home" href="../">Mike Kostenko</a>
            <nav aria-label="Main">
                <ul>
                    <li><a href="../#systems">Projects</a></li>
                    <li><a href="../#work">Work</a></li>
                    <li><a href="./" aria-current="true">Writing</a></li>
                    <li><a href="../cv.pdf" download="CV_Kostenko_Java_Dev.pdf">CV<span class="vh"> (PDF)</span></a></li>
                </ul>
            </nav>
        </div>
    </header>

    <main id="main" class="page container">
${body}
    </main>

    <footer class="foot">
        <div class="container">
            <p>© 2023–2026 Mike Kostenko. <a href="mailto:contact@singledev.eu">contact@singledev.eu</a>${rss ? ', <a href="feed.xml">RSS</a>' : ''}.</p>
        </div>
    </footer>
    <script src="../scripts/analytics.js" defer></script>
</body>

</html>
`;
}

// "1 Oct 2026, tech, 3 min read" (no middle-dot strings)
const metaLine = (p, extra = []) => [
  `<time datetime="${p.date}">${formatDate(p.date)}</time>`,
  ...(p.category ? [escapeHtml(p.category)] : []),
  ...extra,
].join(', ');

const EMPTY = 'Nothing published yet. New posts will show up here.';

function indexPage(posts) {
  const items = posts.map(p => `            <li>
                <h2><a href="${p.slug}.html">${escapeHtml(p.title)}</a></h2>
                <p class="meta">${metaLine(p)}</p>
                <p class="summary">${escapeHtml(p.summary)}</p>
            </li>`).join('\n');
  const list = posts.length
    ? `        <ul class="post-list">\n${items}\n        </ul>`
    : `        <p class="empty">${EMPTY}</p>`;
  return shell({
    title: 'Blog — Mike Kostenko',
    description: 'Posts by Mike Kostenko, Java Software Engineer in Porto: software engineering and life.',
    canonical: BLOG_URL,
    ogType: 'website',
    rss: posts.length > 0,
    body: `        <header class="page-head">
            <h1>Writing</h1>
            <p class="sub">Notes on software engineering and life in Porto.</p>${posts.length ? `
            <p class="meta">Also as an <a href="feed.xml">RSS feed</a>.</p>` : ''}
        </header>
${list}`,
  });
}

function postPage(post, newer, older) {
  const nav = [
    older ? `<a class="older" href="${older.slug}.html"><span class="k">Older post</span><span class="t">${escapeHtml(older.title)}</span></a>` : '',
    newer ? `<a class="newer" href="${newer.slug}.html"><span class="k">Newer post</span><span class="t">${escapeHtml(newer.title)}</span></a>` : '',
  ].filter(Boolean).join('\n            ');
  return shell({
    title: `${post.title} — Mike Kostenko`,
    description: post.summary,
    canonical: `${BLOG_URL}${post.slug}.html`,
    ogType: 'article',
    rss: true,
    body: `        <header class="page-head">
            <p class="crumb"><a href="./">Writing</a></p>
            <h1>${escapeHtml(post.title)}</h1>
            <p class="meta">${metaLine(post, [`${readingTime(post.body)} min read`])}</p>
        </header>
        <article class="prose">
${post.html}
        </article>${nav ? `
        <nav class="post-nav" aria-label="More posts">
            ${nav}
        </nav>` : ''}`,
  });
}

// Homepage: the Writing section (latest three posts) and its nav link, between markers in
// docs/index.html. With no published posts both are left out entirely.
function replaceBetween(html, start, end, block) {
  if (!html.includes(start) || !html.includes(end)) fail(`docs/index.html: markers ${start} ... ${end} not found`);
  return html.slice(0, html.indexOf(start) + start.length) + `\n${block}` + html.slice(html.indexOf(end));
}

function homepage(html, posts) {
  const latest = posts.slice(0, 3);
  const nav = latest.length ? '                    <li><a href="#writing">Writing</a></li>\n' : '';
  const section = latest.length ? `        <section class="section" id="writing" aria-labelledby="writing-title">
            <div class="container">
                <div class="section-head">
                    <h2 id="writing-title">Writing</h2>
                </div>
                <ul class="posts">
${latest.map(p => `                    <li>
                        <time datetime="${p.date}">${formatDate(p.date)}</time>
                        <div>
                            <h3><a href="blog/${p.slug}.html">${escapeHtml(p.title)}</a></h3>
                            <p>${escapeHtml(p.summary)}</p>
                        </div>
                    </li>`).join('\n')}
                </ul>
                <p class="more"><a href="blog/">All writing</a></p>
            </div>
        </section>
` : '';
  html = replaceBetween(html, '<!-- writing-nav:start (generated by blog/build.mjs) -->', '<!-- writing-nav:end -->', nav);
  return replaceBetween(html, '<!-- writing:start (generated by blog/build.mjs) -->', '<!-- writing:end -->', section);
}

// Every other page in docs/: the marker pairs below, kept in the page in both states and filled
// only while at least one post is published. p = the relative path from the page to docs/.
const BLOG_LINKS = {
  nav: p => `<li><a href="${p}blog/">Writing</a></li>`,
  foot: p => `, <a href="${p}blog/">writing</a>`,
  'rss-head': () => `<link rel="alternate" type="application/rss+xml" title="Mike Kostenko — Blog" href="${BLOG_URL}feed.xml">`,
  'rss-foot': p => `, <a href="${p}blog/feed.xml">RSS</a>`,
};
const MARKER = /<!--blog:([a-z-]+)-->[\s\S]*?<!--\/blog:\1-->/g;

async function htmlPages(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (p !== OUT) out.push(...await htmlPages(p)); }
    else if (e.name.endsWith('.html')) out.push(p);
  }
  return out.sort();
}

/** The pages' new text, computed and checked before anything is written. Fails on an unknown
 * marker, or on a link to the blog or its feed outside a marker (a page copied from an old
 * template), which would otherwise point at an empty blog. */
async function staticPages(posts) {
  const pages = [];
  for (const file of await htmlPages(DOCS)) {
    const rel = path.relative(DOCS, file);
    const prefix = '../'.repeat(rel.split(path.sep).length - 1);
    const html = await readFile(file, 'utf8');
    const next = (file === HOME ? homepage(html, posts) : html).replace(MARKER, (_, name) => {
      if (!BLOG_LINKS[name]) fail(`docs/${rel}: unknown marker <!--blog:${name}-->`);
      return `<!--blog:${name}-->${posts.length ? BLOG_LINKS[name](prefix) : ''}<!--/blog:${name}-->`;
    });
    const outside = next.replace(MARKER, '')
      .replace(/<!-- writing(-nav)?:start[\s\S]*?<!-- writing\1:end -->/g, '');
    const stray = outside.match(/(?:href|src)="[^"]*(?:\bblog\/|feed\.xml)[^"]*"/);
    if (stray) fail(`docs/${rel}: ${stray[0]} outside a <!--blog:...--> marker; wrap it (see BLOG_LINKS in blog/build.mjs)`);
    if (next !== html) pages.push([file, next]);
  }
  return pages;
}

const postMarkdown = p => `# ${p.title}\n\n${formatDate(p.date)}\n\n${p.body.trim()}\n`;

function feed(posts) {
  const latest = posts.slice(0, 20);
  const items = latest.map(p => `    <item>
      <title>${escapeXml(p.title)}</title>
      <link>${BLOG_URL}${p.slug}.html</link>
      <guid isPermaLink="true">${BLOG_URL}${p.slug}.html</guid>
      <pubDate>${rfc822(p.date)}</pubDate>
      <description>${escapeXml(p.summary)}</description>${p.category ? `\n      <category>${escapeXml(p.category)}</category>` : ''}
    </item>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>Mike Kostenko — Blog</title>
    <link>${BLOG_URL}</link>
    <description>Posts by Mike Kostenko, Java Software Engineer in Porto.</description>
    <language>en</language>
    <atom:link href="${BLOG_URL}feed.xml" rel="self" type="application/rss+xml"/>${latest.length ? `\n    <lastBuildDate>${rfc822(latest[0].date)}</lastBuildDate>\n${items}` : ''}
  </channel>
</rss>
`;
}

async function updateLlms(posts) {
  const START = '<!-- blog:start -->', END = '<!-- blog:end -->';
  const lines = posts.length
    ? posts.map(p => `- [${p.title}](${BLOG_URL}${p.slug}.md): ${p.summary}`).join('\n')
    : '- No posts yet.';
  const section = `${START}\n## Blog\n\n${lines}\n${END}`;
  let txt = await readFile(LLMS, 'utf8');
  if (txt.includes(START) && txt.includes(END)) {
    txt = txt.slice(0, txt.indexOf(START)) + section + txt.slice(txt.indexOf(END) + END.length);
  } else if (txt.includes('\n## Optional')) {
    txt = txt.replace('\n## Optional', `\n${section}\n\n## Optional`);
  } else {
    txt = `${txt.trimEnd()}\n\n${section}\n`;
  }
  await writeFile(LLMS, txt);
}

// ---------- build ----------

try {
  const posts = await loadPosts();          // validates posts and image references before touching docs/
  const pages = await staticPages(posts);   // and every page's blog links
  await rm(OUT, { recursive: true, force: true });
  await mkdir(OUT, { recursive: true });

  // Only images referenced by published posts; docs/blog/ was just cleared, so stale ones are gone.
  const images = [...new Set(posts.flatMap(p => p.images))].sort();
  for (const rel of images) {
    const dest = path.join(OUT, 'images', rel);
    await mkdir(path.dirname(dest), { recursive: true });
    await cp(path.join(IMAGES_DIR, rel), dest);
  }

  await writeFile(path.join(OUT, 'index.html'), indexPage(posts));
  for (const [i, post] of posts.entries()) {
    await writeFile(path.join(OUT, `${post.slug}.html`), postPage(post, posts[i - 1], posts[i + 1]));
    await writeFile(path.join(OUT, `${post.slug}.md`), postMarkdown(post));
  }
  await writeFile(path.join(OUT, 'feed.xml'), feed(posts));
  await updateLlms(posts);
  for (const [file, text] of pages) await writeFile(file, text);

  console.log(`docs/blog/ written: ${posts.length} post(s)${posts.length ? ' — ' + posts.map(p => p.slug).join(', ') : ''}, ${images.length} image(s)`);
} catch (e) {
  if (e instanceof BuildError) { console.error(`Blog build failed: ${e.message}`); process.exit(1); }
  throw e;
}
