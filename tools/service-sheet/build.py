"""Build a standalone HTML file using only the Python standard library."""
import argparse
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SRC = ROOT / "src"
OUTPUT = ROOT / "index.html"
MODULES = ("render", "editor", "photos", "main")


def read(name):
    return (SRC / name).read_text(encoding="utf-8")


def assemble():
    template = read("page.html.in")
    styles = read("style.css")
    script = "\n\n".join(read(name + ".js") for name in MODULES)
    if "</script" in script.lower() or "</style" in styles.lower():
        raise ValueError("Source contains a closing HTML tag inside a style or script.")
    if any(template.count(mark) != 1 for mark in ("/*CSS*/", "/*APP*/")):
        raise ValueError("Expected exactly one style slot and one script slot.")
    return template.replace("/*CSS*/", styles).replace("/*APP*/", script)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Check without writing.")
    args = parser.parse_args()
    page = assemble()
    if args.check:
        if not OUTPUT.is_file() or OUTPUT.read_text(encoding="utf-8") != page:
            raise SystemExit("Missing or outdated index.html. Rebuild with python build.py.")
        print("index.html matches the source files.")
    else:
        OUTPUT.write_bytes(page.encode("utf-8"))
        print("Built index.html.")


if __name__ == "__main__":
    main()