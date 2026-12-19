"""Build the standalone offline page with the Python standard library."""

from pathlib import Path

ROOT = Path(__file__).resolve().parent
SRC = ROOT / "src"
OUT = ROOT / "index.html"


def assemble():
    page = (SRC / "page.html.in").read_text(encoding="utf-8")
    for name in ("style.css", "core.js", "graphs.js", "report.js", "app.js"):
        marker = f"<!-- {name} -->"
        if page.count(marker) != 1:
            raise ValueError(f"Missing or duplicated template marker for {name}")
        page = page.replace(marker, (SRC / name).read_text(encoding="utf-8").rstrip())
    return page.encode("utf-8")


if __name__ == "__main__":
    data = assemble()
    OUT.write_bytes(data)
    print(f"{OUT.name}  {len(data)} bytes")
