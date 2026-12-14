"""从冻结批次生成零依赖、可直接双击打开的双版本展示台。"""

import argparse
from pathlib import Path
import re

from local_evidence import read_local, validate
from extract_cases import extract, packed_replay, public_catalog
from metrics_bundle import (
    COST,
    ROOT,
    STAGES,
    collect,
    collect_catalog_sources,
    collect_datasets,
    require,
    results,
)

SOURCE = Path(__file__).resolve().parent
NAME = "RetailOps-Agent-面试展示台.html"
CHUNKS = {"τ-bench": "tau", "ECom": "ecom", "自建客服": "custom"}
SCRIPTS = (
    "app.js",
    "data_modules.js",
    "view_overview.js",
    "view_module.js",
    "view_compare.js",
    "view_datasets.js",
    "view_trace.js",
    "view_experience.js",
    "view_analysis.js",
    "view_live.js",
)


def rounded(value):
    if isinstance(value, dict):
        return {k: rounded(v) for k, v in value.items()}
    if isinstance(value, list):
        return [rounded(v) for v in value]
    return round(value, 3) if isinstance(value, float) else value


def compact_css(text):
    """安全移除 CSS 块注释与多余空白以节省公开产物字节。"""
    text = re.sub(r"/\*[\s\S]*?\*/", "", text)
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    return "\n".join(lines)


def page(bundle, local):
    style_text = (ROOT / "web/shared/theme.css").read_text(encoding="utf-8")
    layout_text = (SOURCE / "layout.css").read_text(encoding="utf-8")
    script_text = "\n".join(
        (SOURCE / name).read_text(encoding="utf-8") for name in SCRIPTS
    )
    if not local:
        style_text = compact_css(style_text)
        layout_text = compact_css(layout_text)
    fields = dict(
        EDITION="本地完整版" if local else "公开脱敏版",
        DATA=results.script_data(rounded(dict(bundle, local=local))),
        STYLE=style_text,
        LAYOUT=layout_text,
        SCRIPT=script_text,
    )
    html = re.sub(
        r"@@([A-Z]+)@@",
        lambda m: fields[m[1]],
        (SOURCE / "template.html").read_text(encoding="utf-8"),
    )
    require(len(html.encode()) <= (1200000 if local else 600000), "主文件超过体积上限")
    if not local:
        require(
            not re.search(
                r"1[3-9]\d{9}|cnjd|[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:gift_card_|#W|JD)\d{5,}",
                html,
                re.I,
            ),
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
    custom_v2, splits, ecom_plan, sched_rows = collect_catalog_sources(batch)
    catalog, extra_scenarios, suite_stats = public_catalog(
        data["questions"], custom_v2, splits, ecom_plan, metrics["conflict"], sched_rows
    )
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
        catalog=catalog,
        extraScenarios=extra_scenarios,
        suiteStats=suite_stats,
        ecomPlan={
            "formal": ecom_plan.get("formal", []),
            "pilot": ecom_plan.get("pilot", []),
            "upstream": ecom_plan.get("upstream", ""),
        },
        metrics=metrics,
        costKeys=COST,
        verdicts=results.VERDICTS,
    )
    public_html = page(bundle, False)
    local_html = page(bundle, True)
    chunks = {suite: {} for suite in CHUNKS}
    tasks, calls, excluded = read_local(batch)
    validate(calls, excluded, costs)
    for q in data["questions"]:
        for g in groups:
            pos = f"{q['id']}-{g}-R1"
            chunks[q["suite"]][pos] = dict(
                audit[pos], play=packed_replay(audit[pos], costs[pos], calls.get(pos), excluded.get(pos))
            )
    files = {}
    for suite, stem in CHUNKS.items():
        body = results.script_data(chunks[suite])
        files[stem + ".json"] = body
        files[stem + ".js"] = (
            "window.__RO_AUDIT_CHUNKS = window.__RO_AUDIT_CHUNKS || {};\n"
            f"window.__RO_AUDIT_CHUNKS[{results.script_data(suite)}] = {body};\n"
        )
    datasets = collect_datasets(batch)
    if calls:
        expected = set(ecom_plan["pilot"] + ecom_plan["formal"])
        require(set(tasks) == {f"ecom-{i}" for i in expected}, "文本题源不完整")
        datasets["ecomTasks"] = tasks
        directory = batch / "audit_chunks" / "calls"
        directory.mkdir(parents=True, exist_ok=True)
        for pos, records in calls.items():
            key = results.script_data("calls/" + pos)
            body = results.script_data(records)
            results.write_files(directory, {pos + ".js": (
                "window.__RO_AUDIT_CHUNKS = window.__RO_AUDIT_CHUNKS || {};\n"
                f"window.__RO_AUDIT_CHUNKS[{key}] = {body};\n"
            )})
    datasets_body = results.script_data(datasets)
    files["datasets.json"] = datasets_body
    files["datasets.js"] = (
        "window.__RO_AUDIT_CHUNKS = window.__RO_AUDIT_CHUNKS || {};\n"
        f"window.__RO_AUDIT_CHUNKS['datasets'] = {datasets_body};\n"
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
