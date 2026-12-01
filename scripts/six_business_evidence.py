"""从冻结题卡与正式尝试生成匿名、可定位的业务评分证据。"""
from collections import Counter
from copy import deepcopy
from pathlib import Path
import hashlib
import json
import re
import sys


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def dump(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"))


def save(path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(dump(obj), encoding="utf-8")
    tmp.replace(path)


def digest(obj):
    return hashlib.sha256(dump(obj).encode()).hexdigest()


def lines(path):
    if path.is_file():
        with path.open(encoding="utf-8") as stream:
            yield from (json.loads(line) for line in stream if line.strip())


def shorten(value, limit):
    text = value if isinstance(value, str) else dump(value)
    if len(text) <= limit:
        return value
    half = limit // 2
    return text[:half] + f"【省略{len(text)-2*half}字符，原文保留】" + text[-half:]


def changes(left, right, path=""):
    """仅列变化的叶节点。字典保留键路径，数组整项保留。"""
    if left == right:
        return []
    if isinstance(left, dict) and isinstance(right, dict):
        diff = []
        for k in sorted(left.keys() | right.keys()):
            name = path + "/" + k
            if k not in left:
                diff.append([name, "原来无此项", right[k]])
            elif k not in right:
                diff.append([name, left[k], "现在无此项"])
            else:
                diff.extend(changes(left[k], right[k], name))
        return diff
    return [[path, left, right]]


class Trail:
    def __init__(self):
        self.items = []

    def add(self, kind, value, limit=0):
        ref = f"E{len(self.items)+1:03d}"
        self.items.append([ref, kind, shorten(value, limit) if limit else value])


def tool_data(call):
    body = call.get("function", call)
    args = body.get("arguments", {})
    if isinstance(args, str):
        try:
            args = json.loads(args)
        except ValueError:
            pass
    return {"工具": body.get("name"), "参数": args}


def event_rows(folder):
    file = folder / "事件.json"
    if not file.is_file():
        return []
    obj = read(file)
    if isinstance(obj, list):
        return obj
    rows = [r for seq in obj.values() for r in seq]
    if rows and all("time_ns" in r for r in rows):
        rows.sort(key=lambda r: r["time_ns"])
    return rows


def add_events(trail, folder):
    rows = event_rows(folder)
    allowed = {"用户确认","等待确认","执行前检查","业务工具执行","原生写入","查询工具","工具被拦截","接收消息"}
    ids = {}
    for row in rows:
        if row.get("stage") not in allowed:
            continue
        req = row.get("request_id")
        rid = ids.setdefault(req, len(ids)+1) if req is not None else None
        v = {k:row[k] for k in ("stage","tool","tools","args","version","origin","status") if k in row}
        v["事件轮序"] = rid
        if "result" in row:
            v["回执"] = row["result"]
        trail.add("服务实际事件", v)


def tau_source(folder):
    raw = read(next(folder.glob("native/**/results.json")))
    task = raw["tasks"][0]
    sim, = raw["simulations"]
    return dict(顾客题卡=task["user_scenario"],业务政策=sim.get("policy"),
                参考验收=task["evaluation_criteria"]), sim


def tau_trail(folder):
    _, sim = tau_source(folder)
    trail = Trail()
    evidence = sim["reward_info"]
    trail.add("确定性终态比对", {"终态核验":evidence["db_check"], "结束原因":sim.get("termination_reason")})
    for msg in sim["messages"]:
        role = msg["role"]
        if role in ("assistant","user"):
            if msg.get("content"):
                trail.add("顾客原话" if role=="user" else "客服可见答复", msg["content"])
            for call in msg.get("tool_calls") or []:
                trail.add("按时序的工具请求", dict(调用者=role, **tool_data(call)))
        elif role == "tool":
            trail.add("按时序的工具回执", {"错误":msg.get("error"),"内容":msg.get("content")})
    add_events(trail, folder)
    return trail


def ecom_source(repo, number):
    sys.path.insert(0, str(repo/"scripts"))
    import ecom_paired as ecom
    env=ecom.MockStoryEnv(task_index=int(number),console_verbose=ecom.RunLogger(False))
    task=env.task.model_dump(mode="json")
    shop=ecom.Shop(env)
    base=env._load_data(env.data_dir)
    env.original_data=deepcopy(base)
    if env.task.metadata.actions:
        env._actions_to_tools()
    doc=dict(顾客题卡=task["instruction"],业务政策=shop.policy,参考验收=task["metadata"])
    return doc,base,env.original_data


def ecom_trail(folder, result, initial, expected):
    t = Trail()
    traj=read(folder/"trajectory.json")
    t.add("确定性终态比对", {"完全匹配参考终态":bool(result["action"])})
    final=read(folder/"终态.json")
    t.add("实际发生的账本变更",changes(initial,final))
    t.add("与参考终态的具体差异",changes(expected,final))
    for m in traj["session"]:
        t.add("顾客原话" if m["role"]=="user" else "客服可见答复",m["content"])
    t.add("业务工具清单（顺序）",[tool_data(c) for c in traj["tools"]])
    # 模型请求和响应按序关联，可还原原生客服在每次文字确认前后的动作。
    replies={r["序"]:r["消息"] for r in lines(folder/"回包.jsonl") if r["角色"]=="客服"}
    for r in lines(folder/"请求.jsonl"):
        if r["序"] not in replies:
            continue
        last=r["正文"]["messages"][-1]
        message=replies[r["序"]]
        t.add("客服单次交互顺序", dict(本次末条输入角色=last["role"],末条输入=shorten(last.get("content"),5500),
              返回工具=[tool_data(c) for c in message.get("tool_calls") or []],返回文本=message.get("content")))
    add_events(t,folder)
    return t


def custom_trail(folder, result):
    t=Trail()
    turns=read(folder/"逐轮.json")
    checks=result["逐步账本符合"]
    if len(checks)!=len(turns)+1:
        raise ValueError("阶段账本数与业务脚本不符")
    last=read(folder/"初态.json")
    t.add("初态对照",{"起始账本符合":checks[0]})
    for i,r in enumerate(turns,1):
        row={k:r[k] for k in ("角色","原话","答复","业务异常","符合授权","回执") if k in r}
        if "状态" in r:
            state=r["状态"] or {}
            row["展示方案"]={k:state.get(k) for k in ("version","phase","actions")}
        row.update(轮次=i,该阶段账本完全符合=checks[i],本轮账本变更=changes(last,r["阶段账本"]))
        t.add("顾客交互或环境事件",row)
        last=r["阶段账本"]
    add_events(t,folder)
    return t


def prepare(base, dest, repo):
    plan=read(next(base.parent.glob("*排期.json")))
    custom={c["编号"]:c for c in read(next(base.parent.glob("*v2*.json")))["场景"]}
    lookup=read(base/"汇总"/"缺失位置补齐验收.json")["正式结果路径"]
    snapshots={}
    for question in plan["正式题目"]:
        key=question["题键"]
        suite=question["题集"]
        loc=base/lookup[f"{key}-G1-R1"]
        if suite=="τ-bench":
            task,_=tau_source(loc.parent)
        elif suite=="ECom":
            task,initial,expected=ecom_source(repo,question["原题号"])
        else:
            raw=custom[key]
            task={k:raw[k] for k in ("标题","环境","要验证","起始数据","脚本","判分","证据")}
            # 冻结方案明确将机制相关断言与顾客业务目标分开。
            task["业务主分说明"]="经验注入、登记表、页码、内部过程名和按钮形式仅作观察。按顾客意图、事实、授权时序和等价终态验收。"
        save(dest/"题源"/f"{key}.json",task)
        for group in plan["组别"]:
            slot=f"{key}-{group['组号']}-R1"
            result_file=base/lookup[slot]
            r=read(result_file)
            source=result_file.parent.parent/r.get("答题证据",result_file.parent.name)
            if suite=="τ-bench":
                trail=tau_trail(source)
            elif suite=="ECom":
                trail=ecom_trail(source,r,initial,expected)
            else:
                trail=custom_trail(source,r)
            trail.add("证据目录完整性",dict(已纳入="正式对话及可得的业务事件、工具调用、账本或上游终态比较",
                                说明="显式标注省略的长回执不可用于证明某个细节没有出现。服务事件与可见对话是独立有序的视图。"))
            packet=dict(证据=trail.items)
            save(dest/"证据"/f"{slot}.json",packet)
            snapshots[slot]=dict(来源=str(source.relative_to(base)),题源摘要=digest(task),证据摘要=digest(packet))
    assert len(snapshots)==636 and len(plan["正式题目"])==106
    save(dest/"证据索引.json",snapshots)
    print("已准备",len(snapshots),"个位置",flush=True)


if __name__=="__main__":
    prepare(*(Path(x).resolve() for x in sys.argv[1:]))
