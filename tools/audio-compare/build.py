"""Build a self-contained, offline HTML page with the Python standard library."""
from pathlib import Path


def build(root: Path) -> None:
    src = root / "src"
    scripts = ("dsp", "synth", "engine", "icons", "wave", "report", "app")
    js = "\n".join((src / (name + ".js")).read_text(encoding="utf-8") for name in scripts)
    css = (src / "style.css").read_text(encoding="utf-8")
    html = (src / "shell.html").read_text(encoding="utf-8")
    if "</script" in js.lower() or "</style" in css.lower():
        raise ValueError("Unexpected closing tag inside a source file")
    if html.count("/* STYLE */") != 1 or html.count("/* APP */") != 1:
        raise ValueError("Missing or duplicate template marker")
    html = html.replace("/* STYLE */", css).replace("/* APP */", js)
    (root / "index.html").write_bytes(html.encode("utf-8"))


if __name__ == "__main__":
    build(Path(__file__).resolve().parent)
