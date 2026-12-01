"""从服务器原始位置证据生成三题集配对结果、同过题差值和批次成本。"""
import argparse
from collections import Counter,defaultdict
import json
from pathlib import Path
import sqlite3
from common import read_json,write_json


def lines(path):
    if not path.is_file():
        return []
    with path.open(encoding="utf8") as f:
        return [json.loads(s) for s in f if s.endswith("\n") and s.strip()]


def meter(attempt):
    counts=Counter()
    first=None
    for row in lines(attempt/"回包.jsonl"):
        role=row["角色"]
        usage=row["用量"]
        for label,field in (("输入","inputTokens"),("输出","outputTokens"),("缓存输入","cachedInputTokens")):
            counts[role+label]+=usage.get(field,0)
        counts[role+"请求"]+=1
        counts[role+"等待秒"]+=row["秒"]
        if role=="客服" and first is None:
            first=usage["inputTokens"]
    if first is not None:
        counts["首个客服输入"]=first
    return counts


def position(root,row):
    key=row["位置"]
    candidates=list((root/key).glob("尝试*/结果.json"))
    if len(candidates)>1:
        raise ValueError("重复评分："+key)
    if not candidates:
        return {"位置":key,"评分":None}
    path,=candidates
    result=read_json(path)
    folder=path.parent
    assert result["位置"]==key
    answer=folder.parent/result.get("答题证据",folder.name)
    usage=meter(answer)
    if answer!=folder:
        for k in list(usage):
            if k.startswith("评分"):
                del usage[k]
        usage.update(meter(folder))
    if "评分证据" in result:
        # 同一轨迹经统一修订重评，位置指标采用最终评分，批次总成本另含首评。
        for k in list(usage):
            if k.startswith("评分"):
                del usage[k]
        usage.update(meter(root.parent/result["评分证据"]))
    events=read_json(answer/"事件.json") if (answer/"事件.json").exists() else []
    # 原生组从模型回包提取工具调用，其事件按步编号记录。
    if row["组号"]=="G1":
        events=[]
    if isinstance(events,dict):
        events=[e for seq in events.values() for e in seq]
    reads=[]
    def is_query(name,args):
        return name.startswith(("get_","list_","compare_","search_","find_","transfer_")) or args.get("action") in ("查询","信息查询","余额查询")
    turns={}
    for e in sorted(events,key=lambda v:v["time_ns"]):
        req=e.get("request_id")
        if req is not None and e["stage"] in ("接收消息","请求排队") and req not in turns:
            turns[req]=len(turns)+1
        name=e.get("tool","")
        args=e.get("args",{})
        if e["stage"] not in ("查询工具","工具被拦截") or not is_query(name,args):
            continue
        origin="服务" if e.get("origin")=="服务预算内查询" else "模型"
        turn=turns.get(req)
        opening=turn==1 and (name in ("get_user_info_tool","get_user_orders_info_tool") or (origin=="服务" and name=="manage_order_tool" and args.get("action")=="查询"))
        reads.append(dict(工具=name,来源=origin,阶段="开场资料" if opening else "业务答疑",用户轮=turn,参数=args,毫秒=e.get("duration_ms")))
    raw=lines(answer/"回包.jsonl")
    native_calls=[]
    for r in raw:
        if r["角色"]!="客服":
            continue
        for call in r["消息"].get("tool_calls",[]):
            fn=call["function"]
            try:
                args=json.loads(fn["arguments"])
            except (KeyError,ValueError):
                continue
            if is_query(fn["name"],args):
                native_calls.append((fn["name"],args))
    if row["组号"]=="G1":
        reads=[dict(工具=n,来源="模型",阶段="模型选取",参数=a) for n,a in native_calls]
    measures=dict(usage)
    measures["服务发起查询"]=sum(e["来源"]=="服务" for e in reads)
    measures["模型发起查询"]=len(native_calls)
    measures["服务开场查询"]=sum(e["来源"]=="服务" and e["阶段"]=="开场资料" for e in reads)
    measures["服务后续查询"]=measures["服务发起查询"]-measures["服务开场查询"]
    for label in ("输入","输出","请求"):
        measures["答题"+label]=usage["顾客"+label]+usage["客服"+label]
    if answer==folder:
        measures["本次用时秒"]=result["秒"]
    else:
        measures["补评用时秒"]=result["秒"]
    features={n:sum(c["function"]["name"]==n for r in raw if r["角色"]=="客服" for c in r["消息"].get("tool_calls",[]))
              for n in ("register_needs","reply_with_booking_wait","resolve_booking_wait","search_policy","find_variants")}
    return dict(位置=key,评分=result["score"],分项={k:result[k] for k in ("action","search","output") if k in result},
                指标=measures,工具实际触发=features,查询流水=reads,来源=str(path.relative_to(root)),答题目录=str(answer.relative_to(root)))


def paired(keys,a,b,data):
    tally=Counter()
    changes=defaultdict(list)
    deltas=defaultdict(list)
    for key in keys:
        left=data[key,a];right=data[key,b]
        x,y=left["评分"],right["评分"]
        label=("至少一方未知" if x is None or y is None else
               {(1,1):"双方过",(1,0):"仅改动组过",(0,1):"仅参照组过",(0,0):"双方失败"}[x,y])
        tally[label]+=1
        changes[label].append(key)
        if label=="双方过":
            for k in left["指标"].keys() & right["指标"].keys():
                deltas[k].append([key,round(left["指标"][k]-right["指标"][k],3)])
    return dict(计划=len(keys),有效配对=len(keys)-tally["至少一方未知"],净增=tally["仅改动组过"]-tally["仅参照组过"],
                分类=dict(tally),题号=dict(changes),同过逐题指标差=dict(deltas))


def report(batch):
    out=batch/"执行"
    plan=read_json(next(batch.glob("*排期.json")))
    data={(x["题键"],x["组号"]):position(out/"正式",x) for x in plan["正式对话位置"]}
    with sqlite3.connect(f"file:{out/'总预算.db'}?mode=ro",uri=True) as conn:
        costs=conn.execute("select count(*),coalesce(sum(used),0),coalesce(sum(case when used is null then reserved else 0 end),0) from calls").fetchone()
    cost_groups=defaultdict(Counter)
    seen=set()
    for base in ("连通","正式","评分复核"):
        for file in (out/base).glob("*/*/回包.jsonl"):
            for r in lines(file):
                if r["序"] in seen:
                    raise ValueError("请求序号重复")
                seen.add(r["序"])
                group=cost_groups[base+"/"+r["角色"]]
                group["有用量请求"]+=1
                for name,field in (("总token","totalTokens"),("输入","inputTokens"),("输出","outputTokens"),("缓存输入","cachedInputTokens")):
                    group[name]+=r["用量"].get(field,0)
    events=lines(out/"调度.jsonl")
    peak=max([e["在途不同题"] for e in events]+[0])
    total=sum(v["评分"] is not None for v in data.values())
    tables={}; groups={}
    text=["# 六组实验进度与配对结果","",f"已取得有效正式分数 {total}/636。按调度日志，在途不同题实测峰值为 {peak}，上限 50。批次共预留 {costs[0]} 次请求，已回报 {costs[1]} token，未结预留 {costs[2]} token。",""]
    for suite in ("τ-bench","ECom","自建客服","ECom 指定商品资料"):
        keys=[q["题键"] for q in plan["正式题目"] if q["题集"]==suite or (suite=="ECom 指定商品资料" and q.get("官方指定商品资料查询"))]
        groups[suite]={}
        text.extend(["## "+suite,"","|组别|通过|有效成绩|计划|","|---|---:|---:|---:|"])
        for g in plan["组别"]:
            name=g["组号"]
            valid=[data[q,name] for q in keys if data[q,name]["评分"] is not None]
            passed=sum(r["评分"] for r in valid)
            sums=Counter()
            for r in valid:
                sums.update(r["指标"])
            groups[suite][name]=dict(题数=len(keys),有效=len(valid),通过=passed,指标合计=dict(sums))
            text.append(f"|{name}|{passed}|{len(valid)}|{len(keys)}|")
        text+=["","|比较|有效配对|双方过|仅改动组过|仅参照组过|双方失败|至少一方未知|净增|","|---|---:|---:|---:|---:|---:|---:|---:|"]
        tables[suite]={}
        for a,b in plan["预定比较"]:
            v=paired(keys,a,b,data);tables[suite][a+"/"+b]=v
            t=v["分类"]
            text.append("|"+ "|".join(map(str,[a+"/"+b,v["有效配对"],*(t.get(k,0) for k in ("双方过","仅改动组过","仅参照组过","双方失败","至少一方未知")),v["净增"]]))+"|")
        text.append("")
    text.append("费用按桥接请求记账。缓存输入计入输入。每组每题一次，τ 包含历史调优和开发题。")
    dest=out/"汇总";dest.mkdir(exist_ok=True)
    write_json(dest/"逐位置.json",list(data.values()))
    write_json(dest/"配对及差值.json",tables)
    write_json(dest/"批次角色成本.json",dict(cost_groups))
    write_json(dest/"组别成本.json",groups)
    (dest/"六组配对进度.md").write_text("\n".join(text),encoding="utf8")
    return total

if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("batch",type=Path)
    print("有效位置",report(parser.parse_args().batch.resolve()))
