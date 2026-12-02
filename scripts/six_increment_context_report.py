"""按真实顾客发言、已发送的客服请求和冻结终评比较 G3、G5b、G5。"""
import argparse
from collections import Counter, defaultdict
from pathlib import Path
import json

from six_business_evidence import read, save


def customer_turns(folder, key):
    if key.startswith("tau-"):
        sim, = read(next(folder.glob("native/**/results.json")))["simulations"]
        return [m["content"] for m in sim["messages"] if m["role"] == "user" and m.get("content")]
    if key.startswith("ecom-"):
        return [m["content"] for m in read(folder/"trajectory.json")["session"] if m["role"] == "user" and m.get("content")]
    return [r["原话"] for r in read(folder/"逐轮.json") if r["角色"] == "顾客" and r.get("原话")]


def history_trace(folder, turns):
    triggers, ambiguous = [], []
    processed = 0
    for line in (folder / "请求.jsonl").open():
        item = json.loads(line)
        if item["角色"] != "客服":
            continue
        messages = item["正文"]["messages"]
        if not any(m.get("role") == "system" and str(m.get("content", "")).startswith("服务端记录的业务进度：") for m in messages):
            continue
        processed += 1
        users = [m["content"] for m in messages if m["role"] == "user"]
        if len(users) <= 3:
            continue
        current = users[-1]
        match = [i for i, text in enumerate(turns, 1) if text == current]
        if len(match) == 1:
            triggers.append({"轮": match[0], "请求序": item["序"], "回补轮数":len(users)-3})
        else:
            ambiguous.append({"请求序":item["序"], "候选轮次":match, "回补轮数":len(users)-3})
    return {"状态卡请求":processed, "回补请求":triggers, "待定位回补请求":ambiguous,
            "已定位回补轮":sorted({r["轮"] for r in triggers})}


def bucket(turns):
    return "≤4" if turns <= 4 else "5–6" if turns <= 6 else "≥7"


def summary(rows):
    keys = ("客服请求", "客服输入", "客服缓存输入", "客服输出", "本次用时秒")
    return {"题数":len(rows),"整题通过":sum(r["整题"] == "通过" for r in rows),
            "整题未通过":sum(r["整题"] == "未通过" for r in rows),
            "证据不足":sum(r["整题"] == "证据不足" for r in rows),
            "用时有记录":sum(r["指标"].get("本次用时秒") is not None for r in rows),
            **{k: round(sum(r["指标"][k] for r in rows if r["指标"].get(k) is not None),2) for k in keys}}


def run(batch, archive, final):
    base=batch/"执行"
    previous = read(archive/"逐题业务成绩.json")
    lookup = read(archive/"执行/汇总/缺失位置补齐验收.json")["正式结果路径"]
    old_metrics = {r["位置"]:r["指标"] for r in read(archive/"执行/汇总/逐位置.json")}
    new_metrics = {r["位置"]:r["指标"] for r in read(base/"汇总/逐位置.json")}
    scores = {r["题号"]:r for r in read(final/"逐位置复核依据.json")}
    conflicts = set(read(base/"业务终评/清单冲突题.json"))
    if len(conflicts) != 19 or len(scores) != 106:
        raise ValueError("冻结子集或评审位置不齐")
    rows, audit = [], {}
    for q in previous["questions"]:
        key=q["id"]
        for group in ("G3","G5b","G5"):
            slot=f"{key}-{group}-R1"
            new=group=="G5b"
            result=next((base/"正式"/slot).glob("尝试*/结果.json")) if new else archive/"执行"/lookup[slot]
            data=read(result); folder=result.parent.parent/data.get("答题证据",result.parent.name)
            turns=customer_turns(folder,key)
            metrics=(new_metrics if new else old_metrics)[slot]
            verdict=scores[key]["整题"] if new else q["scores"][group]["verdict"]
            rows.append(dict(组号=group,题键=key,题集=q["suite"],顾客发言轮数=len(turns),层=bucket(len(turns)),
                             清单冲突=key in conflicts,整题=verdict,指标=metrics))
            if group in ("G5","G5b"):
                audit[slot]=history_trace(folder,turns)
    if len({(r["组号"],r["题键"]) for r in rows})!=318:
        raise ValueError("对照位置数不符")
    by_group={g:{r["题键"]:r for r in rows if r["组号"]==g} for g in ("G3","G5b","G5")}
    results={}
    for group,index in by_group.items():
        vals=list(index.values())
        results[group]={"全量":summary(vals),"非冲突":summary([r for r in vals if not r["清单冲突"]]),
                        "题集":{s:summary([r for r in vals if r["题集"]==s]) for s in {r["题集"] for r in vals}},
                        "实际轮数":{k:summary([r for r in vals if r["层"]==k]) for k in ("≤4","5–6","≥7")},
                        "按G3轮数配对":{k:summary([r for r in vals if by_group["G3"][r["题键"]]["层"]==k]) for k in ("≤4","5–6","≥7")}}
    pairs={}
    for left,right in [("G5","G5b"),("G5b","G3")]:
        a,b=by_group[left],by_group[right]
        pairs[left+"减"+right]={"救回":[k for k in a if a[k]["整题"]=="通过" and b[k]["整题"]!="通过"],
                            "退步":[k for k in a if a[k]["整题"]!="通过" and b[k]["整题"]=="通过"]}
    all_scores = [{"题键":q["id"],"题集":q["suite"],"组别":{**{k:v["verdict"] for k,v in q["scores"].items()},
                  "G5b":scores[q["id"]]["整题"]}} for q in previous["questions"]]
    if sum(len(r["组别"]) for r in all_scores)!=742:
        raise ValueError("七组成绩不完整")
    target=base/"增量验收"
    save(target/"七组742位置.json",all_scores)
    save(target/"分组及轮数.json",results)
    save(target/"逐题指标.json",rows)
    save(target/"编号回补实收.json",audit)
    save(target/"长前缀与配对.json",{"配对":pairs,"长前缀":[r for r in rows if r["题键"] in ("N07","N08","N27","N28")]})
    print("已汇总", {g:r["全量"]["整题通过"] for g,r in results.items()},flush=True)


if __name__ == "__main__":
    p=argparse.ArgumentParser(description=__doc__)
    for name in ("batch","archive","final"):
        p.add_argument(name,type=Path)
    a=p.parse_args()
    run(a.batch,a.archive,a.final)
