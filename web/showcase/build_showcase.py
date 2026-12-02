"""从冻结批次生成零依赖、可直接双击打开的双版本展示台。"""

import argparse
from pathlib import Path
import re

from extract_cases import extract, packed_replay
from metrics_bundle import COST, ROOT, STAGES, collect, require, results

SOURCE = Path(__file__).resolve().parent
NAME = "RetailOps-Agent-面试展示台.html"
CHUNKS = {"τ-bench": "tau", "ECom": "ecom", "自建客服": "custom"}


def rounded(value):
    if isinstance(value, dict):
        return {k: rounded(v) for k, v in value.items()}
    if isinstance(value, list):
        return [rounded(v) for v in value]
    return round(value, 3) if isinstance(value, float) else value


def page(bundle, local):
    fields = dict(
        EDITION="本地完整版" if local else "公开脱敏版",
        DATA=results.script_data(rounded(dict(bundle, local=local))),
        STYLE=(ROOT / "web/shared/theme.css").read_text(encoding="utf-8"),
        LAYOUT=(SOURCE / "layout.css").read_text(encoding="utf-8"),
        SCRIPT="\n".join(
            p.read_text(encoding="utf-8")
            for p in (SOURCE / name for name in (
                "app.js", "view_architecture.js", "view_metrics.js", "view_workbench.js",
                "view_audit.js", "view_live.js",
            ))
        ),
    )
    html = re.sub(
        r"@@([A-Z]+)@@",
        lambda m: fields[m[1]],
        (SOURCE / "template.html").read_text(encoding="utf-8"),
    )
    require(len(html.encode()) <= (1200000 if local else 600000), "主文件超过体积上限")
    if not local:
        require(
            not re.search(r"1[3-9]\d{9}|cnjd|[\w.+-]+@[\w.-]+\.[a-z]{2,}", html, re.I),
            "公开产物含未脱敏标识",
        )
    return html


def build(batch, public):
    batch, public = batch.resolve(), public.resolve()
    require(
        batch != public and batch not in public.parents and public not in batch.parents,
        "公开、本地目录必须隔离",
    )
    data, metrics, costs, audit, checks = collect(batch)
    cases = extract(audit, costs)
    # 列名只保存一次，避免在每个评分位置重复写入中文字段和五阶段长标签。
    groups = list(data["groups"])
    questions = []
    for q in data["questions"]:
        positions = {}
        for g in groups:
            pos = f"{q['id']}-{g}-R1"
            s = q["scores"][g]
            positions[g] = [
                [results.VERDICTS.index(s[k]) for k in STAGES],
                [s[k] for k in ("done", "eligible", "unclear", "na")],
                [costs[pos]["指标"].get(k, 0) for k in COST],
                checks[pos],
            ]
        questions.append(dict(id=q["id"], suite=q["suite"], scores=positions))
    bundle = dict(
        groups=data["groups"],
        peak=data["peak"],
        decisions=data["decisions"],
        date=data["decisionDate"],
        questions=questions,
        cases=cases,
        metrics=metrics,
        costKeys=COST,
        verdicts=results.VERDICTS,
    )
    public_html = page(bundle, False)
    local_html = page(bundle, True)
    chunks = {suite: {} for suite in CHUNKS}
    for q in data["questions"]:
        for g in groups:
            pos = f"{q['id']}-{g}-R1"
            chunks[q["suite"]][pos] = dict(
                audit[pos], play=packed_replay(audit[pos], costs[pos])
            )
    files = {}
    for suite, stem in CHUNKS.items():
        body = results.script_data(chunks[suite])
        files[stem + ".json"] = body
        files[stem + ".js"] = (
            "window.__RO_AUDIT_CHUNKS = window.__RO_AUDIT_CHUNKS || {};\n"
            f"window.__RO_AUDIT_CHUNKS[{results.script_data(suite)}] = {body};\n"
        )
    results.write_files(batch / "audit_chunks", files)
    results.write_files(public, {NAME: public_html})
    results.write_files(batch, {NAME: local_html})


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--batch", required=True, type=Path)
    parser.add_argument("--public-output", required=True, type=Path)
    args = parser.parse_args()
    build(args.batch, args.public_output)
