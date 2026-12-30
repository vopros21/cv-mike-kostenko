"""docs/cv.pdf is one page, and its text comes in the order of pdf/cv.html for two parsers.

python3 -m unittest discover -s tests   (needs pypdf and pdftotext; set PDFTOTEXT to use another binary)
"""

import os
import re
import shutil
import subprocess
import unittest
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PDF = ROOT / "docs/cv.pdf"
PDFTOTEXT = os.environ.get("PDFTOTEXT") or shutil.which("pdftotext")
try:
    import pypdf
except ImportError:
    pypdf = None


def squash(text: str) -> str:
    """Without spaces and hyphens, which line breaks change."""
    return re.sub(r"[\s\-\u00ad]+", "", text)


class Blocks(HTMLParser):
    """The text of each heading, paragraph and bullet that the PDF shows, in order: [(tag, text)]."""

    VOID = {"meta", "link", "br", "img", "hr"}

    def __init__(self):
        super().__init__()
        self.stack, self.blocks = [], []

    def handle_starttag(self, tag, attrs):
        if tag in self.VOID:
            return
        hidden = tag in ("head", "style", "script") or "md-only" in (dict(attrs).get("class") or "").split()
        self.stack.append((tag, hidden or bool(self.stack and self.stack[-1][1])))
        if tag in ("h1", "h2", "h3", "h4", "p", "li") and not self.stack[-1][1]:
            self.blocks.append([tag, ""])

    def handle_endtag(self, tag):
        while self.stack and self.stack.pop()[0] != tag:
            pass

    def handle_data(self, data):
        if self.stack and not self.stack[-1][1] and data.strip():
            self.blocks[-1][1] += data


def expected() -> list[tuple[str, str]]:
    parser = Blocks()
    parser.feed((ROOT / "pdf/cv.html").read_text(encoding="utf-8"))
    return [(tag, " ".join(text.split())) for tag, text in parser.blocks]


class CvPdf(unittest.TestCase):
    def check_order(self, text: str):
        text, at, heading = squash(text), 0, ""
        for tag, block in expected():
            if tag.startswith("h"):
                heading = block
            want = squash(block)
            self.assertIn(want, text, f"not in the PDF (rebuild it?): {block}")
            self.assertTrue(text.startswith(want, at),
                            f"out of order: {block!r} should come next under {heading!r}, found {text[at:at + 60]!r}")
            at += len(want)
        self.assertEqual(text[at:].strip("\f"), "", "text after the last block")

    def test_source_has_the_bullets(self):
        blocks = [text for _, text in expected()]
        parking = next(i for i, text in enumerate(blocks) if text.startswith("Internal platform: Parking Service"))
        self.assertTrue(blocks[parking + 1].startswith("Designed, built and operate the office parking"))

    @unittest.skipUnless(pypdf, "pypdf is not installed")
    def test_pypdf_one_page_in_order(self):
        pages = pypdf.PdfReader(PDF).pages
        self.assertEqual(len(pages), 1)
        self.check_order(pages[0].extract_text())

    @unittest.skipUnless(PDFTOTEXT, "pdftotext is not installed")
    def test_pdftotext_in_order(self):
        r = subprocess.run([PDFTOTEXT, "-enc", "UTF-8", str(PDF), "-"], capture_output=True, text=True, check=True)
        self.check_order(r.stdout)


if __name__ == "__main__":
    unittest.main()
