"""从页面使用的同一份逐位置成绩生成 Markdown 实验报告。"""
from collections import Counter


def counts(rows):
    result = Counter(row["verdict"] for row in rows)
    for key in ("done", "eligible", "unclear", "na"):
        result[key] = sum(row[key] for row in rows)
    return result


def make_report(data):
    questions = data["questions"]
    groups = data["groups"]
    all_rows = [row for question in questions for row in question["scores"].values()]
    total = counts(all_rows)
    size = len(all_rows)
    by_position = {f"{q['id']}-{g}-R1": row for q in questions for g, row in q["scores"].items()}
    lines = [
        "# RetailOps-Agent 六组实验报告", "",
        f"本批共 {len(questions)} 道题、{len(groups)} 组、{size} 份冻结答卷，实测并发峰值为 {data['peak']} 道不同题。",
        f"最新业务成绩为 **{total['通过']} 份通过、{total['未通过']} 份未通过、{total['证据不足']} 份整题证据不足**，"
        f"整题通过率为 {total['通过'] / size:.1%}。顾客目标完成 {total['done']:,}/{total['eligible']:,} 项。", "",
        "[六组成绩总览](六组实验结果.html) · [逐题复核页面](逐题复核.html)。下载两份 HTML 到同一目录后，可离线筛选并切换页面。", "",
    ]
    if data.get("decisions"):
        lines.extend([f"## ECom-21 人工裁定（{data['decisionDate']}）", "",
                      "使用原答卷、冻结题卡和模拟店铺的订单与物流记录复核。两份答卷的条件加急使用相同口径。", ""])
        for position, decision in data["decisions"].items():
            row = by_position[position]
            lines.extend([f"### {position} · {decision['原整题']} → {decision['整题']}", "",
                          decision["依据"], ""])
            for change in decision["目标调整"]:
                lines.append(f"- {change['编号']} 从{change['原判']}改为{change['判定']}。{change['依据']}")
            lines.extend(["", f"最终目标完成 **{row['done']}/{row['eligible']}** 项。答卷证据编号为 "
                          + "、".join(decision["引用"]) + "。", ""])
        lines.extend([f"题源为 {data['sourceVersion']}，可在冻结版本的 "
                      "`envs/story/data/orders.json` 和 `envs/story/data/logistics.json` 核对日期字段。", ""])
    lines.extend(["## 六组业务成绩", "", "| 组别 | 通过 | 未通过 | 整题证据不足 | 通过率 | 目标完成 / 适用 | 目标证据不足 |",
                  "| --- | ---: | ---: | ---: | ---: | ---: | ---: |"])
    for group, name in groups.items():
        result = counts([q["scores"][group] for q in questions])
        lines.append(f"| {group} {name} | {result['通过']} | {result['未通过']} | {result['证据不足']} | "
                     f"{result['通过'] / len(questions):.1%} | {result['done']}/{result['eligible']} | {result['unclear']} |")
    lines.extend([f"| **合计** | **{total['通过']}** | **{total['未通过']}** | **{total['证据不足']}** | "
                  f"**{total['通过'] / size:.1%}** | **{total['done']:,}/{total['eligible']:,}** | **{total['unclear']}** |", "",
                  "适用目标包括满足、未满足和证据不足三种判定。顾客目标与整题分别计分，"
                  "整题还要考虑授权、过程要求及有记录的人工裁定。", "",
                  "## 各版整题成绩", "", "| 评分版本 | 通过 | 未通过 | 证据不足 |",
                  "| --- | ---: | ---: | ---: |"])
    versions = [("frozen", "各题集冻结原分"), ("n13", "N13 复核后"), ("previous", "业务评分第二版"),
                ("reviewed", "目标适用性复核")]
    if data.get("decisions"):
        versions.append(("verdict", "业务终评（含人工裁定）"))
    for key, label in versions:
        result = Counter(row[key] for row in all_rows)
        lines.append(f"| {label} | {result['通过']} | {result['未通过']} | {result['证据不足']} |")
    lines.extend(["", "## 同题六组对照", "", "每格列出最新整题结论及顾客目标完成数 / 适用数。", "",
                  "| 题号 | " + " | ".join(groups) + " |", "| --- |" + " ---: |" * len(groups)])
    for question in questions:
        cells = []
        for group in groups:
            row = question["scores"][group]
            cells.append(f"{row['verdict']} {row['done']}/{row['eligible']}")
        lines.append("| " + " | ".join([question["id"], *cells]) + " |")
    return "\n".join(lines) + "\n"
