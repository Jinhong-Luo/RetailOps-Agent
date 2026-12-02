"""使用同一冻结批次的三份评分记录生成离线总览与本地逐题复核页。"""
import argparse
from collections import Counter, defaultdict
import json
from pathlib import Path
import re
from zipfile import ZipFile


SOURCE = Path(__file__).resolve().parent
GROUPS = {
    "G1": "原生代理", "G2": "项目最终版", "G3": "基础办理版",
    "G4": "基础版＋多需求与预约", "G5": "基础版＋上下文管理", "G6": "基础版＋服务组织查询",
}
TASK_COUNTS = {"τ-bench": 50, "ECom": 33, "自建客服": 23}
VERDICTS = ("通过", "未通过", "证据不足")
GOALS = ("满足", "未满足", "证据不足", "不适用")


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def by_position(rows):
    result = {row["位置"]: row for row in rows}
    if len(rows) != len(result):
        raise ValueError("同一份评分中存在重复位置")
    return result


def original_verdict(score):
    return {1: "通过", 0: "未通过", None: "证据不足"}[score]


def collect(batch):
    execution = batch / "执行"
    previous_dir = execution / "业务评价第二版"
    latest_dir = execution / "适用性复核-20261202"
    previous = by_position(read(previous_dir / "交付/逐位置业务分.json"))
    latest = by_position(read(latest_dir / "逐位置复核依据.json"))
    official = by_position(read(execution / "汇总/逐位置.json"))
    if latest.keys() != previous.keys() or latest.keys() != official.keys():
        raise ValueError("三份评分的位置集合不同")
    questions = {}
    audit = {}
    totals = defaultdict(Counter)
    supplements = read(batch / "页面资料/补充评分证据.json")
    with ZipFile(previous_dir / "第二版业务评分.zip") as evidence:
        for position, row in latest.items():
            old = previous[position]
            task, group, suite = row["题号"], row["组"], old["题集"]
            if not re.fullmatch(r"(tau-\d+|ecom-\d+|N\d+)", task) or group not in GROUPS:
                raise ValueError("未知题号或组别 " + position)
            if position != f"{task}-{group}-R1" or (task, group) != (old["题键"], old["组号"]):
                raise ValueError("位置与题号或组别不一致 " + position)
            question = questions.setdefault(task, {"id": task, "suite": suite, "scores": {}})
            if question["suite"] != suite or group in question["scores"]:
                raise ValueError("题集不一致或同组重复 " + position)
            if official[position]["评分"] != old["冻结分"] or old["业务结论"] != row["旧整题"]:
                raise ValueError("旧评分与冻结记录不一致 " + position)
            verdict = row["整题"]
            if verdict not in VERDICTS or row["旧整题"] not in VERDICTS:
                raise ValueError("未知整题结论 " + position)
            goals = Counter(item["判定"] for item in row["目标明细"])
            numbers = [row[key] for key in ("完成", "未完成", "目标证据不足", "不适用")]
            if (set(goals) - set(GOALS) or numbers != [goals[key] for key in GOALS]
                    or sum(numbers[:3]) != row["适用"] or sum(numbers) != row["候选"]):
                raise ValueError("目标数与逐项依据不符 " + position)
            question["scores"][group] = {
                "frozen": original_verdict(old["冻结分"]), "n13": original_verdict(old["复核分"]),
                "previous": row["旧整题"], "verdict": verdict, "done": row["完成"],
                "eligible": row["适用"], "unclear": row["目标证据不足"], "na": row["不适用"],
            }
            totals[group].update({verdict: 1, "完成": row["完成"], "适用": row["适用"],
                                  "目标证据不足": row["目标证据不足"], "不适用": row["不适用"]})
            packet = json.loads(evidence.read("证据/" + position + ".json"))
            events = packet["证据"] + supplements.get(position, [])
            references = {ref for item in row["目标明细"] for ref in item["引用"]}
            event_ids = {event[0] for event in events}
            if len(event_ids) != len(events) or not references <= event_ids:
                raise ValueError("证据编号重复或缺少目标引用 " + position)
            audit[position] = {
                "goals": [{"id": item["编号"], "text": item["目标"], "status": item["判定"],
                           "reason": item["依据"], "refs": item["引用"]} for item in row["目标明细"]],
                "process": row["授权和过程"], "checks": row["原始核验"], "evidence": events,
            }
    if Counter(item["suite"] for item in questions.values()) != TASK_COUNTS:
        raise ValueError("三个题集的题数与冻结批次不符")
    if any(set(item["scores"]) != GROUPS.keys() for item in questions.values()):
        raise ValueError("同题缺少组别")
    expected = read(latest_dir / "汇总.json")["六组"]
    for group, counts in totals.items():
        for key in (*VERDICTS, "完成", "适用", "目标证据不足", "不适用"):
            if counts[key] != expected[group].get(key, 0):
                raise ValueError(f"{group} 的 {key} 与复核汇总不一致")
    def order(question):
        number = int(re.search(r"\d+$", question["id"]).group())
        return list(TASK_COUNTS).index(question["suite"]), number

    peak = read(execution / "汇总/并发复算.json")["实测峰值"]
    return {"groups": GROUPS, "peak": peak, "questions": sorted(questions.values(), key=order)}, audit


def script_data(value):
    # HTML 解析器会识别脚本中的闭合标签，必须转义嵌入数据的尖括号。
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).replace("<", r"\u003c")


def build(batch, output):
    data, audit = collect(batch)
    template = (SOURCE / "template.html").read_text(encoding="utf-8")
    style = (SOURCE / "style.css").read_text(encoding="utf-8")
    script = (SOURCE / "results.js").read_text(encoding="utf-8")
    summary = script_data(data)
    output.mkdir(parents=True, exist_ok=True)
    for mode, name in (("overview", "六组实验结果"), ("review", "逐题复核")):
        fields = {"TITLE": name, "MODE": mode, "STYLE": style, "SCRIPT": script, "SUMMARY": summary,
                  "AUDIT": script_data(audit) if mode == "review" else "null"}
        # 单次替换，防止来自对话的内容被再次当作模板指令解释。
        page = re.sub(r"@@(TITLE|MODE|STYLE|SCRIPT|SUMMARY|AUDIT)@@", lambda m: fields[m[1]], template)
        (output / (name + ".html")).write_bytes(page.encode("utf-8"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--batch", type=Path, required=True, help="含执行子目录的冻结批次")
    parser.add_argument("--output", type=Path, help="输出两份离线 HTML 的目录，默认放在批次根目录")
    args = parser.parse_args()
    build(args.batch, args.output or args.batch)
