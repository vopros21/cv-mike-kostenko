# Decisions

1. **This log is at the repo root, not `docs/DECISIONS.md` (2026-12-21).** `docs/` is the GitHub Pages root of
   singledev.eu, and Pages (with Jekyll) would publish a Markdown file there as a public page. The repo root is
   not served.
2. **`docs/o/index.html`: an "open in Obsidian" page** for tig_resender's 🔗 Obsidian buttons (Telegram refuses
   `obsidian://` URLs in buttons). Link form: `https://singledev.eu/o/#vault=knowledges&file=<encoded path>`.
   - **The fragment, not a query string:** the browser never sends it to the server, so note paths stay out of
     GitHub Pages' and Cloudflare's logs.
   - **Only `vault` and `file` are read, and only vault `knowledges` is accepted** (exact, case-sensitive; with a
     repeated `vault` the first one counts). The URL is built as `obsidian://open?vault=…&file=…` with
     `encodeURIComponent`, so a file name can't add parameters or change the scheme. Every other parameter is
     ignored. Anything else (no file, another vault, control characters, a file over 1024 characters) shows
     "Not a note link" and opens nothing. The page never redirects to anything but that obsidian:// URL.
   - **It jumps automatically** (`location.href`) and always shows an "Open in Obsidian" button with the same
     URL, for browsers or in-app views that block the jump. The file path is shown with `textContent`.
   - **`noindex, nofollow`, `no-referrer`, no analytics, no external requests:** a CSP meta tag with
     `default-src 'none'`, the inline script allowed by its sha256 hash, inline styles only, and
     `<link rel="icon" href="data:,">` so even the same-origin favicon isn't fetched. Not in `llms.txt`, no blog
     markers (it links nowhere), no shared stylesheet.
   - **If the script changes, update the hash** in the CSP: `tests/o-opener.test.mjs` fails until it matches.
     Run it with `node --test tests/o-opener.test.mjs` (Node 18+, no dependencies).
