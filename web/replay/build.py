"""将两个入口各自打成离线单文件，保留同目录页面之间的定位链接。"""
import argparse
from pathlib import Path


def build(destination):
    source = Path(__file__).resolve().parent
    if destination.resolve() == source:
        raise ValueError("请选择页面源码以外的输出目录")
    destination.mkdir(parents=True, exist_ok=True)
    css = (source / "style.css").read_text(encoding="utf8")
    data = (source / "cases.js").read_text(encoding="utf8").replace("<", r"\u003c")
    app = (source / "replay.js").read_text(encoding="utf8")
    for name in ("index.html", "debug.html"):
        html = (source / name).read_text(encoding="utf8")
        html = html.replace('<link rel="stylesheet" href="style.css">', f"<style>{css}</style>")
        for script in ("cases.js", "replay.js"):
            html = html.replace(f'<script defer src="{script}"></script>', "")
        html = html.replace("</body>", f"<script>{data}</script><script>{app}</script></body>")
        (destination / name).write_text(html, encoding="utf8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path, help="离线页面输出目录")
    build(parser.parse_args().destination)
