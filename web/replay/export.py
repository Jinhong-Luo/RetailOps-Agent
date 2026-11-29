"""在冻结批次所在机器只读生成两条会话的脱敏展示数据。"""
import json
import re
import sqlite3
import sys
from pathlib import Path


def read(path):
    return json.loads(path.read_text(encoding="utf8"))


def unpack(value):
    if isinstance(value, str):
        try:
            parsed=json.loads(value)
            if isinstance(parsed,str) and parsed!=value and parsed.startswith(("{","[")):
                return unpack(parsed)
            return parsed
        except ValueError:
            pass
    return value


def sanitized(data, account):
    aliases = {}
    counts = {}

    def alias(value, kind):
        if value not in aliases:
            counts[kind] = counts.get(kind, 0) + 1
            aliases[value] = f"〔{kind}{counts[kind]}〕"
        return aliases[value]

    def scan(obj):
        if isinstance(obj, list):
            for row in obj:
                scan(row)
        elif isinstance(obj, dict):
            for k, v in obj.items():
                if isinstance(v, str) and len(v.strip()) >= 2:
                    for pattern, kind in [(r"address|地址", "地址"), (r"phone|mobile|电话|手机", "电话"),
                                          (r"姓名$|^(name|user_name|username|real_name|contact|contact_name|customer_name|receiver_name|收件人|联系人)$","联系人")]:
                        if re.search(pattern, k, re.I):
                            alias(v, kind)
                            break
                scan(v)
    scan(account.get("users_info", {}))
    for group in data["groups"]:
        for item in group["items"]:
            scan(item["data"].get("参数",{}))
            scan(item["data"].get("返回",{}))
    known=sorted(aliases, key=len, reverse=True)
    patterns=[(r"cnjd[A-Za-z0-9_]+","账户"),(r"(?<![A-Za-z0-9])[a-f0-9]{24,}(?![A-Za-z0-9])","店铺"),(r"[A-Z]{1,8}[-_]?\d{5,}[A-Za-z0-9_-]*","编号"),
                          (r"[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}","邮箱"),(r"(?<!\d)1[3-9]\d{9}(?!\d)","电话"),
                          (r"\d{7,}","编号")]
    def clean(obj):
        if isinstance(obj,list):
            return [clean(x) for x in obj]
        if isinstance(obj,dict):
            return {clean(k):clean(v) for k,v in obj.items()}
        if isinstance(obj,str):
            obj=re.sub(r"(尾号(?:是|为)?\s*)\d{4}",r"\1〔已隐藏〕",obj)
            for value in known:
                obj=obj.replace(value,aliases[value])
            for pattern,kind in patterns:
                obj=re.sub(pattern,lambda m:alias(m.group(),kind),obj)
        return obj
    return clean(data)


def export(root, case):
    run = root / "整题" / f"{case}-新"
    trace = read(run / "trajectory.json")
    result = read(run / "结果.json")
    rows = [json.loads(s) for s in (run/"请求.jsonl").read_text().splitlines()]
    replies = [json.loads(s) for s in (run/"私有回复.jsonl").read_text().splitlines()]
    with sqlite3.connect((run/"business.db").resolve().as_uri()+"?mode=ro", uri=True) as db:
        history = json.loads(db.execute("select history from sessions").fetchone()[0])
        account = json.loads(db.execute("select body from accounts").fetchone()[0])
        receipts = {v:json.loads(b) for v,b in db.execute("select version,body from receipts")}
        events = [(i,json.loads(b)) for i,b in db.execute("select id,body from events order by id")]
    returns = {m["tool_call_id"]:unpack(m["content"]) for m in [*history,*trace["customer"]]
               if m["role"]=="tool"}
    calls = [(c["id"], c["function"]) for m in history for c in m.get("tool_calls",[])]
    transcript = trace["session"]
    groups = [{"user":None,"reply":transcript[0]["content"],"items":[]}]
    for m in transcript[1:]:
        if m["role"]=="user":
            groups.append({"user":m["content"],"reply":None,"items":[]})
        else:
            assert groups[-1]["reply"] is None
            groups[-1]["reply"]=m["content"]
    requests = []
    turn = 0
    for row, msg in zip(rows,replies,strict=True):
        if row["角色"]=="顾客":
            turn += 1
        functions = msg.get("tool_calls") or []
        output = {"文本":msg.get("content"),"工具":[{"名称":c["function"]["name"],"参数":unpack(c["function"]["arguments"])} for c in functions]}
        detail = {"请求序号":row["序"],"角色":row["角色"],"模型":row["模型"],"档位":row["档位"],"用量":row["用量"],
                  "目录":row["目录"],"正文":row["正文"],"模型输出":output,"完整输入":"本批未留存逐字请求体"}
        item = {"kind":"model","name":row["角色"]+"模型请求","data":detail}
        if row["角色"]=="顾客":
            groups[turn]["items"].append(item)
            for c in functions:
                groups[turn]["items"].append({"kind":"tool","name":c["function"]["name"],"data":{"调用方":"模拟顾客","参数":unpack(c["function"]["arguments"]),"返回":returns[c["id"]]}})
        else:
            requests.append((turn,item,[c["id"] for c in functions]))
    assert turn==len(groups)-1
    ordinary = iter(i for i,g in enumerate(groups) if i and g["reply"] and "顾客已点击确认" not in g["user"])
    reqs=iter(requests)
    executed=[]
    remaining=dict(calls)
    pending=[]
    def tool(t,cid,origin,source):
        f=remaining.pop(cid)
        data={"调用方":origin,"参数":unpack(f["arguments"]),"返回":returns[cid],"来源":source}
        groups[t]["items"].append({"kind":"tool","name":f["name"],"data":data})
        if f["name"] in {a["function"]["name"] for a in trace["tools"]}:
            executed.append(f["name"])
    for eid,e in events:
        stage=e["stage"]
        source=f"business.db · 事件 {eid}"
        if stage=="接收消息":
            turn=next(ordinary)
        if stage=="用户确认":
            turn+=1
            assert "顾客已点击确认" in groups[turn]["user"]
        items=groups[turn]["items"]
        if stage=="模型往返":
            t,item,ids=next(reqs)
            assert t==turn and item["data"]["用量"]==e["usage"]
            if item["data"]["正文"]:
                items.append({"kind":"memory","name":"注入经验正文","data":{"送入请求":item["data"]["请求序号"],"方式":"直接注入","位置":"基础系统提示之后","来源":f"页-{case}-新/guide.md"}})
            item["data"].update({"耗时毫秒":e["duration_ms"],"来源":source})
            items.append(item)
            assert not pending
            pending.extend(ids)
        elif stage=="查询工具" and e.get("origin")=="服务预算内查询":
            cid=next(iter(remaining))
            assert remaining[cid]["name"]==e["tool"]
            tool(turn,cid,"业务服务自动查询",source)
        elif stage=="查询工具":
            cid=pending.pop(0)
            assert remaining[cid]["name"]==e["tool"]
            tool(turn,cid,"客服模型",source+" · 会话历史")
        elif stage=="业务工具执行":
            for entry in receipts[e["version"]]["items"]:
                items.append({"kind":"write","name":entry["tool"],"data":{"调用方":"业务服务","版本":e["version"],"参数":entry["args"],"返回":entry["result"],"来源":source+" · receipts"}})
                executed.append(entry["tool"])
        elif stage not in ("模型往返","查询工具"):
            items.append({"kind":"event","name":stage,"data":{"来源":source,**{k:e[k] for k in ("step","version","duration_ms","code") if k in e}}})
            if stage=="输出解析" and pending and remaining[pending[0]]["name"]=="propose_plan":
                tool(turn,pending.pop(0),"客服模型",source+" · 会话历史")
    assert not pending and not remaining and next(reqs,None) is None
    assert executed==[a["function"]["name"] for a in trace["tools"]]
    note=(root/f"页-{case}-新"/"guide.md").read_text().strip()
    return sanitized(dict(id=str(case),title="预约周六上门安装" if case==40 else "订单加急后申请开票",
                          groups=groups,note=note,score={k:result[k] for k in ("score","action","search","output")}),account)


if __name__=="__main__":
    print(json.dumps([export(Path(sys.argv[1]),case) for case in (40,50)],ensure_ascii=True))
