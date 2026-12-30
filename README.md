# Mike Kostenko
Public CV: work experience, areas of interests, pet projects.

## Writing a post

1. Create `blog/posts/<slug>.md` (a leading `YYYY-MM-DD-` in the filename is stripped from the slug) with front matter:
   ```yaml
   ---
   title: My post            # required
   date: 2026-10-05          # required, YYYY-MM-DD
   summary: One sentence.    # required
   category: tech            # tech | life
   draft: false              # optional; drafts are not published
   ---
   ```
   Images go in `blog/posts/images/` and are referenced as `images/<file>`.
2. Build: `cd blog && npm i && npm run build`. This regenerates `docs/blog/` (index, post pages, `.md` copies, `feed.xml`) and the Blog section of `docs/llms.txt`.
3. Commit the post and the `docs/` changes. GitHub Pages serves `docs/` as is; there is no CI.

The build also regenerates the homepage's Writing section (latest three posts) and its "Writing" nav link, between the `writing:*` and `writing-nav:*` markers in `docs/index.html`, and every other link to the blog on every page in `docs/` (outside `docs/blog/`): the pairs `<!--blog:nav-->…<!--/blog:nav-->` (the "Writing" nav link), `blog:foot` (the footer's "writing" link), `blog:rss-head` and `blog:rss-foot` (the RSS links). The markers stay in the page; their content comes from `BLOG_LINKS` in `blog/build.mjs`, with the relative path for the page's folder. With no published posts all of these are left out, and so are the blog pages' own RSS links. `/blog/` and `feed.xml` still exist, reachable by URL. The first published post brings every link back. A new page must keep the markers (copy them from an existing project page): the build fails if a page links to the blog or its feed outside a marker.

## Open in Obsidian (`docs/o/`)

`https://singledev.eu/o/#vault=knowledges&file=<encoded path>` opens that note in Obsidian: tig_resender's
🔗 Obsidian buttons point here, because Telegram refuses `obsidian://` in buttons. Only the vault `knowledges` is
accepted; no analytics, no external requests, `noindex`. After editing its script, update the sha256 in its CSP
(`node --test tests/o-opener.test.mjs` checks it). Details in `DECISIONS.md`.

## PDF CV

`pdf/cv.html` is the source of `docs/cv.pdf` and `docs/cv.md`: `cd pdf && npm i && npm run build`. Then check that the PDF is one page and that parsers read it in the order of the HTML (many recruiting systems read only this text):

```sh
pip install pypdf && sudo apt install poppler-utils     # a missing parser is reported as skipped
python3 -m unittest discover -s tests
```

Don't use `position` on elements with text: Chrome writes them to the PDF last, so their text moves to the end.

## Visit statistics

The homepage, the project pages, the calendar pages and the blog pages load `docs/scripts/analytics.js`, which adds the Cloudflare Web Analytics beacon (no cookies) once per page load, only on `singledev.eu`. The blog template in `blog/build.mjs` has it, so new posts get it; copy the script tag to a new project page. Never add it to `docs/o/` (its address can hold private note names) or `pdf/cv.html`.

To leave your own visits out, open https://singledev.eu/?analytics=off once in each browser; `?analytics=on` undoes it. Automated browsers are skipped, and every Playwright script here also blocks `cloudflareinsights.com` (`pdf/block-analytics.mjs`).

```sh
node --test tests/analytics.test.mjs                       # which pages have it, which never do
(cd pdf && npm i) && node tests/analytics-browser.mjs      # in Chromium; reports are intercepted, nothing is sent
```

## Live figures ("Right now", project cards, uptime on project pages)

`stats/collect.mjs` writes `docs/data/live.json`, then bakes the figures into the HTML: in `docs/index.html`, the sentences between `<!-- live:start -->` and `<!-- live:end -->` and each project card's number (`<p class="figure" data-metric="…">`, an empty hidden paragraph when the metric isn't publishable); on the project pages of the checked systems (`SYSTEM_PAGES`: `prazo.html`, `pnct.html`, `stat-snapshot.html`), the uptime in `<span class="status" data-system="…">`. The homepage shows no uptime. A metric with `"hero": false` stays out of "Right now"; `figure` is its card text. A missing marker, figure or status span fails the run before any file is written. A metric is shown only if it is `"public": true`, has a numeric `value`, and the value reaches its optional `minPublic` threshold; `null` is never displayed. With nothing publishable, the static sentence with no numbers is written instead. The output depends only on the data, so re-running on the same JSON gives no diff.

`docs/scripts/live.js` (homepage and the three project pages) does only what depends on the visitor's clock: "updated X ago", and the stale styling once `generatedAt` is older than 48 hours (grey figures, "figures as of <date>", amber dot), a card figure turning grey once its own `data-as-of` is that old (static, dated figures have none), and "Data stale since <date>" in amber on a project page whose system's last check is that old (the only amber a status gets). There is no animation. `docs/scripts/filter.js` runs the project filter buttons; without JavaScript they stay hidden and every card shows.

```sh
node stats/collect.mjs --dry-run     # run the sources, print the JSON, write nothing
node stats/collect.mjs               # write docs/data/live.json and bake docs/index.html
node stats/collect.mjs --from x.json --out /tmp/site/data/live.json --html /tmp/site/index.html
                                     # render existing data into a copy of the site (no sources run);
                                     # project pages are taken from projects/ next to --html (or --pages dir)
node stats/collect.mjs --check-cf    # verify the Cloudflare query against the live GraphQL schema
node stats/collect.mjs --dry-run --now 2026-12-20T09:00:00Z
                                     # testing: run as of that date (PNCT window, check row, uptime windows)
node stats/collect.mjs --from x.json --checks h.json --now 2026-12-20T09:00:00Z --out /tmp/site/data/live.json --html /tmp/site/index.html
                                     # testing: recompute each system's uptime from h.json as of --now
                                     # (default: x.json's generatedAt), then render; h.json is not modified
```

Node 18+ (the Pi has Debian's Node 20), no npm dependencies. A source that fails logs the error and gives `null`; the run still succeeds.

### Sources and definitions

| Metric | `minPublic` | Shown as | Source |
| --- | --- | --- | --- |
| `prazo_people_total` | 1 | card only (`"hero": false`): "N people have used it" | `people_total` in the view `public_stats` of Prazo's database, with `psql -At` as the read-only role `cv_stats` over the local socket |
| `prazo_active_30d` | 10 | "Prazo was used by N people this month."; card: "N active this month" | `active_30d` in the same view, same query |
| `pnct_visitors_30d` | 100 | "The PNCT map had N visitors in the last 30 days." | Cloudflare Web Analytics, GraphQL `rumPageloadEventsAdaptiveGroups` → `sum.visits`, filtered by site tag and `requestHost: pnct.singledev.eu` |
| `recurring_products_tracked` | 100 | card only: "N recurring products tracked, as of <date>" (static) | `stats/kitchen-stock.json`, a dated value counted by hand |
| `archive_items_saved` | 200 | "My web archive holds N items I saved."; card: "N items I saved" | counts file: items I sent to the archive bot myself (`source = 'tg'` in `tig.db`), trash excluded |
| `meals_cooked` | 30 | "The family assistant has helped cook N meals."; card: "N meals cooked through it" | counts file: `cook_events` in `family.db` |
| `kb_docs_indexed` | 500 | card only (`"hero": false`): "N documents indexed", on the Idea engine card | kb's `/health` on the Pi (`docs`: documents indexed and not deleted), no token |
| `first_steps_completed` | 25 | card only: "N first steps completed", in `kb_docs_indexed`'s place (`"replaces"`) once it reaches 25 | kb's `/first-steps/stats` (`done`), with `KB_TOKEN` read from kb's own env file |
| `family_archive_people` | none | card only: "N people, as of <date>" (static: plain ink, no stale styling) | `stats/family-archive.json`, a dated value counted by hand |
| `uptime_30d` | none | collected and stored, shown nowhere (`"hero": false`) | `docs/data/checks.json`, written by the collector itself |
| `parking_*` | none | hidden (`"public": false`) | not collected: the Pi can't reach the company network; stays private until Devexperts approves |

**Replacing a figure.** A metric with `replaces: "<id>"` has no card element of its own: once publishable, it is rendered in that metric's element (`data-metric` stays the slot's id), and below its threshold the slot shows its own metric.

**Thresholds.** `minPublic` (optional, set per metric in `stats/collect.mjs` and copied into `live.json`) keeps a figure off the page until it is worth showing. Below it, the metric is still collected and stored, just not rendered; with nothing above its threshold the page keeps the static sentence.

- **People who have used Prazo / active this month**: people who sent the bot a message or pressed a button in a private chat, ever (since counting began on 24 Dec 2026, plus those with a profile by then) and on one of the last 30 days in Lisbon, today included. My own account and bots never count, and `/delete` removes a person, so the total can go down. The bot's private `/stats` uses the same figures. Only these two totals and their time may be published: `cv_stats` can read nothing else (`V8__usage_counter.sql` and `ops/cv-stats/` in Prazo's repo), and `tests/prazo-figures.test.mjs` checks `live.json`.
- **Dated figures**: a metric with `datedAfterDays` (Prazo's two: 7) gets ", last updated 24 Dec 2026" from `live.js` once its `asOf` is older than that. `figureOne` is the card text for the value 1.
- **PNCT visitors**: Cloudflare's "visits" (the figure Web Analytics shows as Visits) over the last 30 full days in Europe/Lisbon, today excluded, counting only the production host (Pages preview hosts share the site tag). Web Analytics data starts on 16 Nov 2026 (`PNCT_DATA_SINCE`), so the value stays `null` until the whole window lies after it: the first figure comes on 16 Dec 2026. A window with no recorded data gives `null`, not 0.
- **Uptime**: every run appends one row to `docs/data/checks.json`, `{"at": …, "prazo": true|false|null, "pnct": true|false|null, "statsnap": true|false|null}` (passed, failed, not checked; a key missing from an older row also means not checked), one row per line, and drops rows older than 35 days. `uptime_30d` is passed checks ÷ all checks (all checked systems) over the last 30 days, rounded down to 0.1 % so a single failure never shows as 100 %. It stays `null` until the history covers 30 days. Each checked system (`prazo`, `pnct`, `statsnap`) also gets its own figure with the same rule, stored on its entry in `systems` as `"uptime": {"pct": 99.4, "days": 30}` (`days`: whole days of the 30-day window its history covers, counted from the first row in which it was checked) or `null` (no results). All of these come from one helper, `stats/uptime.mjs`; results that are `null` or missing (not checked) count for none of them.
- **Recurring products tracked**: products the kitchen stock tracker has enough history for (`enough_history` in its `compute_product_stats()`: bought on at least 2 distinct dates, at least 14 days apart). The tracker runs on my Mac, so this is counted by hand: update `stats/kitchen-stock.json` (`products`, `asOf` = the day of the count); a change of either is committed by the next run.
- **Archive items saved**: items in `tig.db` whose `user_id` is the bot's `OWNER_ID`, whose `source` is `tg` (sent to the bot by me, with any links inside that message) and that aren't in the trash (`deleted_at IS NULL`). It is an allow-list: automatic sources such as `import_vault` (nightly copies of pages linked from my notes) and bulk imports never count, and a new source counts only once it is added to `OWN_SOURCES`. A copied page that I later send to the bot becomes `tg` and counts. Other users' items are never counted, and the owner's id never leaves the exporter.
- **Meals cooked**: rows in `cook_events` (a meal marked Cooked; Undo deletes the row).
- **Family archive people**: person pages in a build of the private family site (people hidden from the site have no page). Update `stats/family-archive.json` by hand after a deploy (`people`, `asOf` = the build date); a change of either is committed by the next run.
- **Statuses**: the check behind each project page's uptime: `prazo` passes if `systemctl is-active prazo.service` succeeds, `pnct` if `https://pnct.singledev.eu/` answers 2xx within 10 s, `statsnap` if `https://stats.singledev.eu/` does (the public site only, not the nightly fetch). A failed check (non-2xx, timeout, DNS or network error, inactive unit) is tried once more after 30 s, and only a second failure is recorded as `false`; both attempts are logged. `live.json` keeps the last result as `status` (`running` / `degraded`, for my own use). The project page shows the system's uptime instead: "99.4% uptime, last 30 days" once its history covers 30 days, "… last N days" from 7 days on, and with less than a week (or no data) "Running" if the last check passed, otherwise the neutral "Live". A failed check never adds a warning, a colour or a date; it only lowers the figure. Parking isn't checked (the Pi can't reach it); its card says "Used by about 80 colleagues", the figure already in the Work section.
- Singular forms ("1 person", "1 visitor") come from each metric's `sentenceOne`.
- No repeated time phrase: a metric with a `period` (e.g. `"30d"`) and a `sentenceAfter` uses that sentence when a metric with the same period is rendered before it in the paragraph. `uptime_30d` then reads "My public systems passed N% of their health checks."; alone it keeps its own sentence. For a `live.json` written before these fields existed, the renderer takes them from the registry in `stats/collect.mjs`.

### On the Raspberry Pi (`prazo-pi`)

What runs where:

| Thing | Location |
| --- | --- |
| Dedicated clone | `~/cv-site` (remote `git@github-cv-site:vopros21/cv-mike-kostenko.git`) |
| Deploy key | `~/.ssh/cv-site-deploy`, used through the `github-cv-site` host alias in `~/.ssh/config`; write access to this repository only |
| Secrets | `~/.config/singledev-stats/env` (chmod 600): `CF_API_TOKEN`, `CF_ACCOUNT_TAG`, `CF_SITE_TAG` |
| Runner | `stats/run-on-pi.sh`: pull --rebase --autostash on `main`, collect, commit `docs/data/live.json` + `docs/index.html` + the three project pages + `docs/data/checks.json` only if a value, a status or a displayed uptime changed (`stats/changed.mjs`: uptime as shown, to 0.1 % and whole days, so movement the page doesn't show is ignored) or the last data commit is over 24 h old, push. Commit message `data: refresh live figures`. New check rows alone don't trigger a commit; `checks.json` stays modified in `~/cv-site` until the next data commit. Exits non-zero on failure and restores `live.json`/`index.html`, so a failed run commits nothing (and adds no check row) |
| Schedule | systemd user units from `stats/systemd/`, installed in `~/.config/systemd/user/`; every 6 h, `Persistent=true`; logs: `journalctl --user -u singledev-stats` |
| Database access | role `cv_stats` (read-only, `SELECT` on `public_stats` only), peer-mapped from the OS user `mike` in `pg_hba.conf`/`pg_ident.conf` |
| Idea engine (kb) | `KB_URL` (default `http://127.0.0.1:8020`); `KB_ENV_FILE` (default `~/kb/.env`, kb's own file, chmod 600, outside this repo): only its `KB_TOKEN=` line is read |
| Counts exporter | `stats/exporter/`: `singledev-counts.py` in `/usr/local/lib/singledev-counts/`, system units `singledev-counts.{service,timer}` (root, every 6 h at :45, 15 min before the collector); writes `/var/lib/singledev-counts/counts.json` (0644); logs: `journalctl -u singledev-counts` |

### Counts exporter

`tig.db` and `family.db` belong to other service users, so the collector (user `mike`) doesn't open them. A small root-run oneshot does: `stats/exporter/singledev-counts.py` opens each database read-only (`mode=ro`, `PRAGMA query_only`), counts, and writes only numbers:

```json
{"generatedAt": "2026-12-21T05:45:00Z", "counts": {"archive_items_saved": 312, "meals_cooked": 3}}
```

A count that fails is `null` (logged, the others still written). The collector reads the file (`COUNTS_FILE` overrides the path); a missing file, a broken one or one older than 72 h gives `null` for both, so nothing is shown. Python 3 standard library only. Tests: `python3 -m unittest discover -s tests`. Test without writing: `sudo python3 /usr/local/lib/singledev-counts/singledev-counts.py --stdout`.

Install (as root, once; from a checkout that has `stats/exporter/`):

```sh
sudo install -d -m 755 /usr/local/lib/singledev-counts
sudo install -m 755 stats/exporter/singledev-counts.py /usr/local/lib/singledev-counts/
sudo install -m 644 stats/exporter/singledev-counts.service stats/exporter/singledev-counts.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl start singledev-counts.service && cat /var/lib/singledev-counts/counts.json
sudo systemctl enable --now singledev-counts.timer
```

The runner can target another branch for testing: `BRANCH=some-test-branch ~/cv-site/stats/run-on-pi.sh`.

Enable the timer (once `main` contains `stats/`):

```sh
ssh prazo-pi 'sudo loginctl enable-linger mike && systemctl --user daemon-reload && systemctl --user enable --now singledev-stats.timer && systemctl --user list-timers singledev-stats.timer'
```

`enable-linger` lets user timers run without an open login session. Run once by hand with `systemctl --user start singledev-stats.service`.

Once the Pi pushes to `main`, run `git pull --rebase` before pushing from a laptop.

### Cloudflare token

Create it in the dashboard: My Profile → API Tokens → Create Token → Custom token. Permissions: **Account → Account Analytics → Read**, nothing else. Account Resources: Include → your account. No zone resources, no IP filter needed, set a TTL if you like. Put the token in `CF_API_TOKEN` on the Pi, then check with `cd ~/cv-site && set -a && . ~/.config/singledev-stats/env && set +a && node stats/collect.mjs --check-cf`.

- `CF_ACCOUNT_TAG`: the account ID (dashboard → Account Home → the ⋯ menu next to the account → Copy account ID, or the 32-character hex in the dashboard URL).
- `CF_SITE_TAG`: dashboard → Analytics & Logs → Web Analytics → pnct.singledev.eu; the URL contains `siteTag~in=<tag>` (a 32-character hex).

### Rotating credentials

- **Cloudflare token**: create a new one as above, replace `CF_API_TOKEN` in `~/.config/singledev-stats/env`, run `--check-cf`, then delete the old token under My Profile → API Tokens.
- **Deploy key**: on the Pi, `ssh-keygen -t ed25519 -N "" -C "prazo-pi cv-site deploy key" -f ~/.ssh/cv-site-deploy-new`; on a machine with `gh`: `gh repo deploy-key add cv-site-deploy-new.pub -R vopros21/cv-mike-kostenko --allow-write -t "prazo-pi stats (cv-site)"`; on the Pi, `mv ~/.ssh/cv-site-deploy-new ~/.ssh/cv-site-deploy && mv ~/.ssh/cv-site-deploy-new.pub ~/.ssh/cv-site-deploy.pub` and test with `ssh -T github-cv-site`; then remove the old key: `gh repo deploy-key list -R vopros21/cv-mike-kostenko` and `gh repo deploy-key delete <id> -R vopros21/cv-mike-kostenko`.
- **Database role**: there's no password to rotate (peer auth); to revoke access, see Prazo's `ops/cv-stats/README.md`.

## New referrer domains (weekly Telegram message)

`stats/referrers.mjs` asks Cloudflare Web Analytics which domains sent visitors to the sites in `stats/referrer-sites.json` and sends one Telegram message on Mondays: each domain never seen before with its visits, referring path (if known) and landing page, then the top 5 known domains (total visits, this period's in brackets). With nothing new it sends one short line. The first run for a site records everything since its `since` date as the baseline and sends a summary.

```sh
node stats/referrers.mjs --dry-run    # print the message; send nothing, save nothing
node stats/referrers.mjs --check-cf   # verify the fields and limits against the live GraphQL schema
node stats/referrers.mjs              # send the message, then save the state
node --test tests/referrers.test.mjs tests/referrers-alert.test.mjs   # fixtures only: no network, no real message
```

**State:** `~/.local/state/singledev-referrers/state.json` (`--state` or `REFERRERS_STATE_FILE` overrides it) keeps `first_seen`, `last_seen` and `visits` per domain and site. This repository is public, so referrer data never goes into it: the script refuses a state path inside the repo. Any failure exits non-zero and keeps the old state; the next run then covers the missed days too.

**Adding a site:** add `{ "host": "singledev.eu", "siteTagEnv": "CF_SITE_TAG_SINGLEDEV", "since": "YYYY-MM-DD" }` to `stats/referrer-sites.json` and that variable to `~/.config/singledev-stats/env`. It gets its own baseline in the next message.

### Install on the Pi

Once `main` contains this and `~/cv-site` has pulled it. The Telegram credentials are the ones the pnct watcher uses, in a separate file (chmod 600):

```sh
install -d -m 700 ~/.config/singledev-referrers
(umask 077; sudo grep -E '^TELEGRAM_(BOT_TOKEN|CHAT_ID)=' /etc/pnct/pi.env > ~/.config/singledev-referrers/env)
(set -a; . ~/.config/singledev-stats/env; node ~/cv-site/stats/referrers.mjs --dry-run)
cp ~/cv-site/stats/systemd/singledev-referrers{.service,-alert.service,.timer} ~/.config/systemd/user/
systemd-analyze --user verify ~/.config/systemd/user/singledev-referrers{.service,-alert.service,.timer}
systemctl --user daemon-reload
systemctl --user start singledev-referrers.service    # sends the baseline message
systemctl --user enable --now singledev-referrers.timer
systemctl --user list-timers singledev-referrers.timer
```

Logs: `journalctl --user -u singledev-referrers` (the alert's own: `-u singledev-referrers-alert`). Starting `singledev-referrers-alert.service` by hand sends the real alert.

### Decisions (2026-12-21)

- **One query per day, not one per period.** The API allows 93 days per query, 184 days of history and 10,000 rows, but over a wide range it answers from a coarser sample (1 in 10 when checked), which hid small referrers that daily queries show. Some days are sampled even so: their counts are marked `~`, and a very small referrer can still be missed. Totals in the state file are therefore estimates.
- **Full UTC days, today excluded**, from the end of the last saved run: nothing is counted twice, and a second run on the same day does nothing. A Monday run covers Monday to Sunday.
- **`/` is not a known referring path.** Most sites send only their origin, which arrives as `/`.
- **Aliases** beyond those asked for: `twitter.com` with `x.com`, `web.facebook.com`, and the link or mobile hosts of Instagram, LinkedIn, Reddit and YouTube (`ALIASES` in the script). Changing them later doesn't rewrite the state file.
- **Not clickable:** Telegram links bare domains by itself, so referrers and paths are sent as inline code, with link previews off.
- **A broken state file is an error**, not a new baseline, which would silently forget every known domain.
- **The new state is written to a temporary file before sending and renamed after**, so a full disk fails before the message goes out. If Telegram accepts a message but the answer is lost, the message is sent again.
- **A failed run is retried** by systemd every 10 minutes, at most 4 attempts, because a run made up for at boot can start before the network is up.
- **One failure alert, after the last attempt.** `OnFailure=` starts `singledev-referrers-alert.service`, which sends one Telegram message (`stats/referrers-alert.mjs`). `RestartMode=direct` (systemd 254+; the Pi has 257) is what keeps it to one: with the default mode the unit passes through "failed" on every retry, and the alert fired each time in a container test with the same systemd version. The alert isn't retried and needs the same network and Telegram file, so no message at all on a Monday still means something is wrong.
- **The alert is its own small script**, sharing only `stats/telegram.mjs` with the report, so it still works when `referrers.mjs` is what's broken.
- **A user unit** next to `singledev-stats`, with its own Telegram file, so the figures job never sees the bot token.

## Fonts

IBM Plex Sans and IBM Plex Serif, self-hosted as Latin-subset woff2 in `docs/fonts/` (from Fontsource 5.3.0, SIL Open Font License, see `docs/fonts/OFL.txt`). No requests go to Google Fonts.
