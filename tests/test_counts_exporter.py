"""stats/exporter/singledev-counts.py against throwaway databases.  python3 -m unittest discover -s tests"""

import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent.parent / "stats/exporter/singledev-counts.py"
OWNER, OTHER = 111, 222


class Exporter(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        (self.dir / "config.env").write_text(f"OWNER_ID={OWNER}\n", encoding="utf-8")

    def archive_count(self, items):
        db = sqlite3.connect(self.dir / "tig.db")
        db.execute("CREATE TABLE items (user_id INTEGER, source TEXT, deleted_at TEXT)")
        db.executemany("INSERT INTO items VALUES (?, ?, ?)", items)
        db.commit()
        db.close()
        env = {**os.environ, "TIG_DB": str(self.dir / "tig.db"), "FAMILY_DB": str(self.dir / "none.db"),
               "VIDEO_BOT_CONFIG": str(self.dir / "config.env")}
        r = subprocess.run([sys.executable, str(SCRIPT), "--stdout"], env=env, capture_output=True, text=True, check=True)
        return json.loads(r.stdout)["counts"]["archive_items_saved"]

    def test_counts_only_what_the_owner_sent(self):
        self.assertEqual(self.archive_count([
            (OWNER, "tg", None), (OWNER, "tg", None), (OWNER, "tg", None),
            (OWNER, "tg", "2026-12-20T10:00:00Z"),  # in the trash
            (OTHER, "tg", None),
            (OWNER, "import_vault", None), (OWNER, "import_vault", None),
            (OWNER, "import_safari", None),
            (OWNER, "some_future_job", None),  # an unknown source never counts by itself
        ]), 3)

    def test_only_automatic_items_is_zero(self):
        self.assertEqual(self.archive_count([(OWNER, "import_vault", None)]), 0)


if __name__ == "__main__":
    unittest.main()
