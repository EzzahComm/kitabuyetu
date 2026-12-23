"""Run from sites/rotary or sites/subira after next build. No network needed."""
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlsplit


class HomePage(HTMLParser):
    def __init__(self):
        super().__init__()
        self.ids = set()
        self.anchors = set()
        self.assets = set()
        self.robots = set()
        self.title = ""
        self.in_title = False

    def handle_starttag(self, tag, attributes):
        attrs = dict(attributes)
        if tag == "title":
            self.in_title = True
        if attrs.get("id"):
            self.ids.add(attrs["id"])
        if tag == "meta" and attrs.get("name") == "robots":
            self.robots.update(s.strip().lower() for s in attrs["content"].split(","))
        if tag not in ("a", "link", "img", "script"):
            return
        url = urlsplit(attrs.get("href") or attrs.get("src") or "")
        if url.scheme or url.netloc:
            return
        if tag == "a":
            if url.path in ("", "/") and url.fragment:
                self.anchors.add(unquote(url.fragment))
        elif url.path:
            self.assets.add(unquote(url.path).lstrip("/"))

    def handle_endtag(self, tag):
        if tag == "title":
            self.in_title = False

    def handle_data(self, data):
        if self.in_title:
            self.title += data


def check(directory):
    titles = {"rotary": "Rotary Club of Bungoma", "subira": "Subira International"}
    out = directory / "out"
    page = HomePage()
    page.feed((out / "index.html").read_text(encoding="utf-8"))
    page.close()
    if page.title != titles[directory.name]:
        raise SystemExit("Wrong site title in static export")
    if directory.name == "subira" and not {"noindex", "nofollow"} <= page.robots:
        raise SystemExit("Missing Subira pre-launch robots directives")
    if not page.anchors or not page.assets:
        raise SystemExit("Expected section links and local assets")
    missing = page.anchors - page.ids
    if missing:
        raise SystemExit(f"Missing section targets: {sorted(missing)}")
    for path in sorted(page.assets):
        asset = (out / path).resolve()
        if not asset.is_relative_to(out.resolve()) or not asset.is_file() or not asset.stat().st_size:
            raise SystemExit(f"Invalid or missing exported asset: {path}")
    print(f"{page.title}: {len(page.anchors)} section targets and {len(page.assets)} local assets verified")


if __name__ == "__main__":
    check(Path.cwd())
