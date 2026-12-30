#!/usr/bin/env python3
"""Counts-only export for the live figures on singledev.eu.

Runs as root (singledev-counts.service, every 6 h, 15 min before the collector), because the
databases belong to other service users. Opens each database read-only (mode=ro, query_only),
counts, and writes /var/lib/singledev-counts/counts.json (0644) for stats/collect.mjs, which runs
as mike:

    {"generatedAt": "2026-12-21T05:45:00Z",
     "counts": {"archive_items_saved": 312, "meals_cooked": 3}}

Only numbers leave the databases: no names, ids, titles, dates or amounts. A count that fails is
null (the site then shows nothing for it) and the error goes to the journal; the file is still
written. Nothing is ever written to the databases.

    singledev-counts.py            # write the file
    singledev-counts.py --stdout   # print the JSON, write nothing

Definitions (see README, "Live figures"):
  archive_items_saved   items in tig.db saved by the owner (OWNER_ID in the video bot's config),
                        not in the trash; other users' items are never counted, nor are items
                        that arrived by themselves (only OWN_SOURCES count)
  meals_cooked          cook_events in family.db: meals marked as cooked in the family assistant
                        (an undone one is deleted, so it doesn't count)
"""

import json
import os
import re
import sqlite3
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

TIG_DB = Path(os.environ.get("TIG_DB", "/var/lib/video-bot/tig.db"))
FAMILY_DB = Path(os.environ.get("FAMILY_DB", "/var/lib/family-bot/family.db"))
VIDEO_BOT_CONFIG = Path(os.environ.get("VIDEO_BOT_CONFIG", "/etc/video-bot/config.env"))
OUT = Path(os.environ.get("COUNTS_OUT", "/var/lib/singledev-counts/counts.json"))


# items.source values that mean "I sent this to the bot". An allow-list, so an automatic source
# (import_vault: nightly copies of pages linked from the notes) or a bulk import never counts.
OWN_SOURCES = ("tg",)


def log(text: str) -> None:
    print(f"singledev-counts: {text}", file=sys.stderr, flush=True)


def read_only(db: Path) -> sqlite3.Connection:
    if not db.is_file():
        raise FileNotFoundError(f"{db} not found")
    conn = sqlite3.connect(f"{db.as_uri()}?mode=ro", uri=True, timeout=10)
    conn.execute("PRAGMA query_only=ON")
    return conn


def scalar(db: Path, sql: str, params: tuple = ()) -> int:
    conn = read_only(db)
    try:
        value = conn.execute(sql, params).fetchone()[0]
    finally:
        conn.close()
    if not isinstance(value, int) or value < 0:
        raise ValueError("not a count")
    return value


def owner_id() -> int:
    """The video bot's owner, from its config (root-only). Never logged or written out."""
    m = re.search(r"^\s*OWNER_ID\s*=\s*[\"']?(\d+)[\"']?\s*$", VIDEO_BOT_CONFIG.read_text(encoding="utf-8"), re.M)
    if not m:
        raise ValueError(f"no OWNER_ID in {VIDEO_BOT_CONFIG}")
    return int(m.group(1))


COUNTS = {
    "archive_items_saved": lambda: scalar(
        TIG_DB,
        "SELECT COUNT(*) FROM items WHERE user_id = ? AND deleted_at IS NULL"
        f" AND source IN ({', '.join('?' * len(OWN_SOURCES))})",
        (owner_id(), *OWN_SOURCES)),
    "meals_cooked": lambda: scalar(FAMILY_DB, "SELECT COUNT(*) FROM cook_events"),
}


def collect() -> dict:
    counts = {}
    for key, count in COUNTS.items():
        try:
            counts[key] = count()
        except Exception as e:  # one failed count never stops the others
            # The message names the file or table, never a value read from it.
            log(f"{key} failed: {type(e).__name__}: {e}")
            counts[key] = None
    at = datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    return {"generatedAt": at, "counts": counts}


def write_atomic(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".counts-")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(text)
        os.chmod(tmp, 0o644)
        os.replace(tmp, path)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise


def main() -> int:
    data = collect()
    text = json.dumps(data, indent=2) + "\n"
    if "--stdout" in sys.argv:
        sys.stdout.write(text)
        return 0
    write_atomic(OUT, text)
    log("wrote " + ", ".join(f"{k}={'null' if v is None else v}" for k, v in data["counts"].items()))
    return 0


if __name__ == "__main__":
    sys.exit(main())
