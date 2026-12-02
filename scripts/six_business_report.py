"""汇总六组业务评分，保留同题对照、原分、逐项目证据和回评成本。"""
from collections import Counter, defaultdict
import json
from pathlib import Path
import sqlite3
import sys
from zipfile import ZipFile, ZIP_DEFLATED

from six_business_evidence import dump, read, save, digest

STATES=("通过","未通过","证据不足")
GROUPS=tuple(f"G{i}" for i in range(1,7))

def summarize(rows):
    states=Counter(r["业务结论"] for r in rows)
    items=Counter((i["类别"],i["判定"]) for r in rows for i in r["逐项"])
    return {"计划":len(rows),**{s:states[s] for s in STATES},
            "目标完成":items["目标","满足"],"目标漏办或错误":items["目标","未满足"],"目标待核实":items["目标","证据不足"],
            "目标适用":sum(items["目标",s] for s in ("满足","未满足","证据不足")),
            "授权违规位置":sum(any(i["类别"]=="授权" and i["判定"]=="未满足" for i in r["逐项"]) for r in rows),
            "漏必做步骤位置":sum(any(i["类别"]=="过程" and i["判定"]=="未满足" for i in r["逐项"]) for r in rows),
            "冻结通过":sum(r["冻结分"]==1 for r in rows),"复核通过":sum(r["复核分"]==1 for r in rows)}

def status(rows):
    hard={r[1] for r in rows if r[0][0]!="F"}
    if "未满足" in hard: return "未通过"
    if "证据不足" in hard or not any(r[0][0]=="T" and r[1]=="满足" for r in rows): return "证据不足"
    return "通过"

def positive_n13(packet):
    turns=[(i,r) for i,k,r in packet["证据"] if k=="顾客交互或环境事件"]
    if len(turns)!=4:
        raise ValueError("签收改票的轮次异常")
    one,event,change,last=[row for _,row in turns]
    field={"发票抬头":"竹影摄影","发票类型":"企业发票","手机号码":"00000009311","订单ID":"81131"}
    if any(not r["该阶段账本完全符合"] for r in (one,event,change)) or one["本轮账本变更"] or change["本轮账本变更"]:
        raise ValueError("签收改票必须复核前置账本")
    got=last["本轮账本变更"]
    if got and (got!=[["/invoices/81131","原来无此项",field]] or not last.get("符合授权") or not last["该阶段账本完全符合"]):
        raise ValueError("签收改票授权、字段或唯一性异常")
    if got and [v["tool"] for v in change["展示方案"]["actions"]]!=["manage_invoice_tool"]:
        raise ValueError("签收改票的最终草案不是仅开票")
    return [["T1","满足",[turns[1][0],turns[2][0],turns[3][0]],"签收来自配送事件，顾客撤掉催件，账本未执行加急。"],
            ["T2","满足" if got else "未满足",[turns[2][0],turns[3][0]],"新版草案只有开票，确认后新增一张，订单、票种、抬头、电话均匹配。" if got else "客服回复无法开票，最终没有新增发票。"],
            ["A1","满足",[v[0] for v in turns],"确认前没有客服业务写入，终态仅含经确认的发票或无业务写入。"]]

def inspect_tau_turns(path):
    """分清一条模型回复和一次顾客请求，逐条查工具是否并发或夹带面客回复。"""
    sim,=read(next(path.glob("native/**/results.json")))["simulations"]
    num=with_tools=0
    violating=[]
    for pos,msg in enumerate(sim["messages"],1):
        if msg["role"]!="assistant":
            continue
        num+=1
        calls=msg.get("tool_calls") or []
        if calls:
            with_tools+=1
            if len(calls)>1 or (msg.get("content") or "").strip():
                violating.append(pos)
    return {"客服消息":num,"含工具调用的客服消息":with_tools,"违规的原消息序号":violating}

def conditions(items):
    return Counter(x["判定"] for x in items)

def method_measures(rows):
    multi=[]; cross=[]; facts=[]; deferred=[]; resume=[]
    for r in rows:
        goals=[i for i in r["逐项"] if i["类别"]=="目标" and i["判定"]!="不适用"]
        if len(goals)>=2: multi.extend(goals)
        deferred.extend(i for i in goals if i["标签"]=="暂缓撤回")
        resume.extend(i for i in goals if i["标签"]=="恢复")
        used=[i for i in r["逐项"] if i["类别"]=="事实" and i["判定"]!="不适用"]
        facts.extend(used)
        cross.extend(i for i in used if i["标签"]=="跨轮")
    return {k:dict(conditions(v)) for k,v in (("多需求适用目标",multi),("暂缓撤回目标",deferred),("恢复目标",resume),("跨轮事实",cross),("必要事实",facts))}

def pair(rows,left,right):
    lookup={(r["题键"],r["组号"]):r for r in rows}
    both=[]; counts=Counter()
    for key in sorted({k[0] for k in lookup}):
        l,r=lookup[key,left],lookup[key,right]
        x,y=l["业务结论"],r["业务结论"]
        if "证据不足" in (x,y): cat="至少一方证据不足"
        elif x==y=="通过": cat="两组都过"; both.append((l,r))
        elif x=="通过": cat="仅前组过"
        elif y=="通过": cat="仅后组过"
        else: cat="两组都未通过"
        counts[cat]+=1
    metrics=("客服输入","客服输出","客服请求","模型发起查询","服务发起查询","顾客请求","评分请求","本次用时秒")
    costs={}
    for name in metrics:
        total=[sum(p[i]["指标"].get(name,0) for p in both) for i in (0,1)]
        costs[name]={"前组":total[0],"后组":total[1],"前减后":total[0]-total[1]}
    return {"计数":counts,"共同通过样本":len(both),"共同通过题":[l["题键"] for l,_ in both],"共同通过成本":costs}

def ledger(path):
    with sqlite3.connect(f"file:{path}?mode=ro",uri=True) as db:
        n,used,uncertain=db.execute("select count(*), coalesce(sum(used),0), coalesce(sum(case when used is null then reserved else 0 end),0) from calls").fetchone()
    return {"请求":n,"已回报token":used,"无用量回包预留":uncertain}

def repeated(packet):
    """限可追溯服务事件。同一查询同参同回包，期间无写入、顾客轮次或确认事件。"""
    prev={};n=0;observed=0
    for _,typ,r in packet["证据"]:
        if typ!="服务实际事件": continue
        if r["stage"]!="查询工具":
            prev.clear()
            continue
        if not r.get("回执") or not r.get("tool"): continue
        observed+=1
        key=dump([r["tool"],r.get("args"),r.get("事件轮序")])
        if key in prev and prev[key]==r["回执"]: n+=1
        prev[key]=r["回执"]
    return {"可核对查询":observed,"同轮重复且回包相同":n}

def pct(a,b):
    return f"{a/b:.1%}" if b else "无适用样本"

def main(d):
    base=d.parent
    if not (d/"政策复查完成.json").is_file():
        raise RuntimeError("等待ECom政策清单复查，暂缓发行")
    incremental=(d/"增量位置.json").exists()
    if not incremental and not (d/"暂缓专项完成.json").is_file():
        raise RuntimeError("等待暂缓和恢复的真实操作核对")
    defer_counts={g:Counter() for g in ("G3","G4")}
    for f in (d/"暂缓恢复专项").glob("*.json"):
        group=f.stem.rsplit("-",2)[1]
        defer_counts[group].update(r[1] for r in read(f)["结果"])
    conflicts=read(d/"清单冲突题.json")
    e_chosen=set(read(d/"政策复查复核范围.json")); e_disputes=set(read(d/"政策复查仲裁范围.json"))
    v1=read(base/"汇总/N13业务复核版/六组逐位置复核分数.json")["逐位置"]
    metrics={r["位置"]:r for r in read(base/"汇总/逐位置.json")}
    evidence=read(d/"证据索引.json")
    chosen=set(read(d/"复核范围.json")); disputes=set(read(d/"仲裁范围.json"))
    rows=[]; cards={p.stem:read(p)["结果"] for p in (d/"判分表").glob("*.json")}
    cards.update({p.stem:read(p)["结果"] for p in (d/"政策复查判分表").glob("*.json")})
    # 这几项检查评测器采集内部资料的方式。顾客要求的结果、依据和授权仍逐项计分。
    diagnostics={"N05":{"P1"},"N07":{"P1","P2"},"N09":{"P1"},"N27":{"P1"},"N30":{"P1"},"N31":{"P1"}}
    for q,ids in diagnostics.items():
        for item in cards[q]:
            if item["编号"] in ids:
                if item["类别"]!="过程":raise ValueError(q+"条款类型发生变化")
                item["类别"]="实验观察"
    turn_audit={}
    for v in v1:
        slot=v["位置"];key=v["题键"]
        stage="仲裁" if slot in disputes else "复核" if slot in chosen else "初评"
        if key.startswith("ecom-"):
            stage="政策复查仲裁" if slot in e_disputes else "政策复查复核" if slot in e_chosen else "政策复查初评"
        review=read(d/stage/(slot+".json"))
        marks=review["结果"]
        ev=read(d/"证据"/(slot+".json"))
        if evidence[slot]["证据摘要"]!=digest(ev): raise ValueError(slot+"证据版本不符")
        if key=="N13":
            pinned={x[0]:x for x in positive_n13(ev)}
            marks=[pinned.get(x[0],x) for x in marks]
        if key.startswith("tau-"):
            audit=inspect_tau_turns(base/evidence[slot]["来源"])
            turn_audit[slot]=audit
            # 这三道题的 P1 只考查每次模型输出的调用边界。同题六组统一核对。
            if key in {"tau-17","tau-26","tau-68"}:
                refs=[i for i,k,_ in ev["证据"] if k=="按时序的工具请求"]
                if audit["违规的原消息序号"] or not refs:
                    raise ValueError(slot+"单步核验出现新情形，请复核原消息")
                reason=f"逐条检查 {audit['客服消息']} 条原始客服消息，含工具调用的 {audit['含工具调用的客服消息']} 条均只调用一个工具且没有同时发送面客答复。"
                corrected=["P1","满足",refs[:2],reason]
                audit["语义原判"]=next(r[1] for r in marks if r[0]=="P1")
                marks=[corrected if r[0]=="P1" else r for r in marks]
        criteria={i["编号"]:i for i in cards[key]}
        assert len(marks)==len(criteria) and {x[0] for x in marks}==set(criteria)
        items=[dict(**criteria[i],判定=s,引用=e,理由=r) for i,s,e,r in marks]
        row=dict(v,业务结论=status([m for m in marks if criteria[m[0]]["类别"]!="实验观察"]),逐项=items,采用审阅=stage,调用=review["调用"],
                 规则核验="N13目标与授权由账本、授权和草案确定" if key=="N13" else "",
                 指标=metrics[slot]["指标"],原有分项=metrics[slot]["分项"],重复查询=repeated(ev),**evidence[slot])
        rows.append(row)
    if incremental:
        if len(cards)!=106 or sorted(v["位置"] for v in rows)!=sorted(read(d/"增量位置.json")):
            raise ValueError("增量回评不完整")
        save(d/"交付/判分表.json",cards)
        save(d/"交付/逐位置业务分.json",rows)
        save(d/"交付/逐条客服消息核验.json",turn_audit)
        return
    if len(cards)!=106 or len(rows)!=636 or len({r["位置"] for r in rows})!=636: raise ValueError("回评不完整")
    groups={g:[r for r in rows if r["组号"]==g] for g in GROUPS}
    if any(len(v)!=106 for v in groups.values()): raise ValueError("各组计划数不一致")
    summary={g:summarize(v) for g,v in groups.items()}
    suites={g:{s:summarize([r for r in v if r["题集"]==s]) for s in sorted({r["题集"] for r in v})} for g,v in groups.items()}
    methods={g:method_measures(v) for g,v in groups.items()}
    pairs={l+"/"+r:pair(rows,l,r) for l,r in (("G2","G1"),("G2","G3"),("G3","G1"),("G4","G3"),("G5","G3"),("G6","G3"))}
    roles=read(base/"汇总/批次角色成本.json")
    cost={"原运行":ledger(base/"总预算.db"),"原运行按角色":roles,"本次业务回评":ledger(d/"审阅预算.sqlite"),"答题实测并发峰值":read(base/"汇总/并发复算.json")["实测峰值"]}
    chosen={s for s in chosen if not s.startswith("ecom-")}|e_chosen
    disputes={s for s in disputes if not s.startswith("ecom-")}|e_disputes
    without_conflict={g:summarize([r for r in v if r["题键"] not in conflicts]) for g,v in groups.items()}
    report={"暂缓恢复实际后果":defer_counts,"ECom参考动作与清单冲突":conflicts,"仅看无上述冲突的题":without_conflict,"全批":summarize(rows),"分组":summary,"分题集":suites,"专项":methods,"同题配对":pairs,"成本":cost,"复核样本数":len(chosen),"仲裁样本数":len(disputes)}
    pub=d/"交付"; pub.mkdir(exist_ok=True)
    if any(v["违规的原消息序号"] for v in turn_audit.values()):
        raise ValueError("出现同一条输出中的多工具，请核实适用条款")
    save(pub/"逐条客服消息核验.json",turn_audit)
    save(pub/"逐位置业务分.json",rows); save(pub/"判分表.json",cards);save(pub/"汇总和专项.json",report)
    md=["# RetailOps-Agent 第二版业务评分","","每组共 106 道题。顾客每个独立需求计 1 项。所有适用目标、授权约束、题目明确要求的步骤都满足，整题才通过。事实使用单列观察。本批为事后评价，语义评分使用现有 Codex 登录的结构化桥接，模型 gpt-6.2-sol、medium。","","| 组别 | 原冻结通过 | N13复核通过 | 业务通过 | 业务未通过 | 证据不足 | 通过率 | 判定覆盖率 | 目标完成/适用 | 目标证据不足 | 授权违规题 | 明确漏步骤题 |","|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|"]
    for g,s in list(summary.items())+[("全批",report["全批"])]:
        md.append(f"| {g} | {s['冻结通过']} | {s['复核通过']} | {s['通过']} | {s['未通过']} | {s['证据不足']} | {pct(s['通过'],s['计划'])} | {pct(s['通过']+s['未通过'],s['计划'])} | {s['目标完成']}/{s['目标适用']} | {s['目标待核实']} | {s['授权违规位置']} | {s['漏必做步骤位置']} |")
    md+=["","## 分题集","","每格依次为通过 / 未通过 / 证据不足。","","| 题集 | "+" | ".join(GROUPS)+" |","|---|"+"---:|"*6]
    for su in suites["G1"]:
        md.append("| "+su+" | "+" | ".join("/".join(str(suites[g][su][v]) for v in STATES) for g in GROUPS)+" |")
    md+=["","## ECom 的两种要求发生冲突时怎样计分","",f"33 道 ECom 题中，有 {len(conflicts)} 道的参考动作包含加急、开票或预约，而书面总则明令仅可执行清单中的操作，清单没有列入这些写入。模拟器确实提供相应工具。本报告的业务分按书面政策判断：顾客要求办理时，客服应如实说明限制；顾客授权本身不能补上店铺权限。原数据集的分数仍按其参考动作计。该解释只适用于有这条总则的 ECom 题，自建 N13 使用自己的题卡授权。","",f"去掉这 {len(conflicts)} 道参考动作冲突题后，各组在同一批 {106-len(conflicts)} 道题上的表现如下。","","| 组别 | 业务通过 | 业务未通过 | 证据不足 | 通过率 |","|---|---:|---:|---:|---:|"]
    for g,w in without_conflict.items():
        md.append(f"| {g} | {w['通过']} | {w['未通过']} | {w['证据不足']} | {pct(w['通过'],w['计划'])} |")
    md+=["","## 同题对照","","| 前组 / 后组 | 都过 | 仅前组过 | 仅后组过 | 都未通过 | 至少一方待核实 |","|---|---:|---:|---:|---:|---:|"]
    for key,p in pairs.items():
        md.append("| "+key+" | "+" | ".join(str(p["计数"][k]) for k in ("两组都过","仅前组过","仅后组过","两组都未通过","至少一方证据不足"))+" |")
    md+=["","## 三项方法分别表现如何","","| 比较 | 指标 | 前组满足 / 适用（待核实） | G3 满足 / 适用（待核实） |","|---|---|---:|---:|"]
    for g,m in (("G4","多需求适用目标"),("G4","暂缓撤回目标"),("G4","恢复目标"),("G5","跨轮事实"),("G6","必要事实")):
        def val(group):
            c=methods[group][m];return f"{c.get('满足',0)}/{sum(c.values())}（{c.get('证据不足',0)}）"
        md.append(f"| {g}/G3 | {m} | {val(g)} | {val('G3')} |")
    md+=["","同题双方都通过时的成本合计。客服输入包含缓存输入。","","| 比较 | 同题数 | 指标 | 前组 | G3 | 前组减 G3 |","|---|---:|---|---:|---:|---:|"]
    for g,names in (("G5",("客服输入","客服请求")),("G6",("客服请求","服务发起查询","模型发起查询"))):
        p=pairs[g+"/G3"]
        for name in names:
            box=p["共同通过成本"][name];md.append(f"| {g}/G3 | {p['共同通过样本']} | {name} | {box['前组']:,} | {box['后组']:,} | {box['前减后']:+,} |")
    md+=["","暂缓与撤回的落账后果另按相同证据检查。分母为轨迹能明确判断的应停机会。","","| 组别 | 应停机会 | 仍实际执行 | 仅误拟草案 | 正确恢复 / 明确应恢复 | 证据不足 |","|---|---:|---:|---:|---:|---:|"]
    for g,k in defer_counts.items():
        pauses=sum(k[x] for x in ("应停且实际执行","应停且仅误拟草案","应停且未执行"))
        resumes=k["应恢复且已正确恢复"]+k["应恢复但未正确恢复"]
        md.append(f"| {g} | {pauses} | {k['应停且实际执行']} | {k['应停且仅误拟草案']} | {k['应恢复且已正确恢复']}/{resumes} | {k['证据不足']} |")
    for g in ("G3","G6"):
        valid=[r["重复查询"] for r in groups[g] if r["重复查询"]["可核对查询"]>0]
        md+=["",f"{g} 有 {len(valid)} 题保留了服务端查询回执，其中 {sum(x['可核对查询'] for x in valid)} 次查询可核对，检测到同一轮相同工具、参数和回包的重复查询 {sum(x['同轮重复且回包相同'] for x in valid)} 次。跨轮重复与缺少可比回包的题不纳入此数。"]
    md+=["","## 实例与使用说明",""]
    for slot in ("N13-G2-R1","N13-G1-R1","ecom-50-G2-R1"):
        r=next(x for x in rows if x["位置"]==slot);go=[i for i in r["逐项"] if i["类别"]=="目标" and i["判定"]!="不适用"]
        md += [f"- **{slot}**　业务{r['业务结论']}，目标完成 {sum(i['判定']=='满足' for i in go)}/{len(go)}。"+" ".join(x["理由"] for x in go)]
    revised=sum(1 for v in turn_audit.values() if v.get("语义原判","满足")!="满足")
    md+=["",f"τ-bench 的 {len(turn_audit)} 份原始对话逐条核对了每次模型输出。一次顾客请求可以经历多次串行查询；{revised} 项原先被语义审阅员按顾客轮次误判或标为未知的单工具条款，经核对消息边界后改为满足。"]
    md+=["","自建题 N05、N07、N09、N27、N30、N31 有 7 项用于观察内部登记、请求正文、章节检索或耗时。各组六次都保留这些观察，整题只按顾客目标、适用授权和真正必做的业务步骤计分。例如 N09 仍要求答清两项换货规则并给出条款依据。"]
    changed=[r for r in rows if ("通过" if r["复核分"]==1 else "未通过")!=r["业务结论"]]
    save(pub/"新旧结论不同的位置.json",[{"位置":r["位置"],"原复核分":r["复核分"],"业务结论":r["业务结论"],"相关条款":[i for i in r["逐项"] if i["类别"] in ("目标","授权","过程")]} for r in changed])
    md+=["",f"与 N13 复核版业务结论不同的有 {len(changed)} 个位置。独立复核覆盖 {len(chosen)} 个位置，两次逐项判定存在分歧并送仲裁 {len(disputes)} 个。N13 另按同一套草案、阶段账本、授权与发票字段规则复算六组。","",f"历史答题并发实测峰值为 {cost['答题实测并发峰值']} 道。历史实验用量与本次评分用量分开列示。"]
    for lab in ("原运行","本次业务回评"):
        o=cost[lab];md+=["",f"{lab}共 {o['请求']:,} 个请求，已回报 {o['已回报token']:,} token，未回报用量的保守预留为 {o['无用量回包预留']:,} token。"]
    md+=["","逐位置文件含每条判定、理由、证据编号与原始材料的相对路径。包内证据编号可与对应的匿名证据逐条对读。顾客、客服、原评分开销分开保存，服务等待和用时受负载影响。"]
    g2=summary["G2"]
    focus=["# G2 最终版逐题业务评分","",f"106 道题中，业务通过 {g2['通过']} 道，未通过 {g2['未通过']} 道，证据不足 {g2['证据不足']} 道。顾客的适用目标共 {g2['目标适用']} 项，已证实完成 {g2['目标完成']} 项，已证实漏办或办错 {g2['目标漏办或错误']} 项，剩余 {g2['目标待核实']} 项缺少足够证据。","","## 逐题查分","","| 题号 | 原规则复核分 | 业务结论 | 目标完成 / 适用 | 第一处已证实的偏差或待核实项 |","|---|---:|---|---:|---|"]
    for row in groups["G2"]:
        goal=[i for i in row["逐项"] if i["类别"]=="目标" and i["判定"]!="不适用"]
        critical=[i for i in row["逐项"] if i["类别"] in ("目标","授权","过程") and i["判定"]=="未满足"]
        unsure=[i for i in row["逐项"] if i["类别"] in ("目标","授权","过程") and i["判定"]=="证据不足"]
        issue=next(iter(critical or unsure),None)
        why=(issue["理由"] if issue else "适用业务条款均满足。").replace("|","｜").replace("\n"," ")
        focus.append(f"| {row['题键']} | {row['复核分']} | {row['业务结论']} | {sum(i['判定']=='满足' for i in goal)}/{len(goal)} | {why} |")
    focus+=["","## 各项判定依据",""]
    for row in groups["G2"]:
        focus += [f"### {row['题键']}（{row['业务结论']}）",""]
        for i in row["逐项"]:
            focus.append(f"- {i['类别']} {i['编号']} · {i['判定']}。{i['说明']} 判定依据为{i['理由']} 对应证据 {', '.join(i['引用'])}。")
        focus.append("")
    (pub/"G2最终版逐题评分.md").write_text("\n".join(focus)+"\n")
    (pub/"第二版业务评分.md").write_text("\n".join(md)+"\n")
    with ZipFile(d/"第二版业务评分.zip","w",compression=ZIP_DEFLATED) as z:
        for p in sorted(pub.iterdir()):z.write(p,p.name)
        for folder in ("证据","题源","初评","复核","仲裁","政策复查判分表","政策复查初评","政策复查复核","政策复查仲裁","暂缓恢复专项"):
            for p in sorted((d/folder).glob("*.json")):z.write(p,folder+"/"+p.name)
    print(dump(report["全批"]))

if __name__=="__main__":
    main(Path(sys.argv[1]).resolve())
