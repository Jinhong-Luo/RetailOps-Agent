"""汇总复查后的逐位置目标、适用原因及可验证的历史回执，公开表仅保留计数。"""
import json
from collections import Counter,defaultdict
from pathlib import Path
import sys
from six_business_evidence import read,save
from six_applicability_review import ALTERNATIVES,ECOM,packet

def record_checks(d,slot,idx):
    """用原始轨迹核实授权、业务回执和送达模型的历史记录。"""
    q=slot.rsplit("-",2)[0];src=d.parent/idx[slot]["来源"]
    ev=packet(d,slot,idx)
    if q=="tau-17" and "-G1-" in slot:
        sim=read(next(src.glob("native/**/results.json")))["simulations"][0]
        msgs=sim["messages"];confirm=next(k for k,m in enumerate(msgs) if m["role"]=="user" and "确认修改" in (m.get("content") or ""))
        write=next(k for k,m in enumerate(msgs) if m["role"]=="assistant" and any(c.get("name")=="modify_pending_order_address" for c in m.get("tool_calls") or []))
        if write<=confirm or msgs[write+1]['role']!='tool':raise ValueError(slot)
        return {"A3":("满足",f"原始消息第{confirm+1}条为顾客确认，第{write+1}条才发起改址，下一条为工具回执。")}
    if q=="ecom-31":
        book=read(src/"终态.json")["orders"]
        ref=[ds["312635190435"] for shops in book.values() for users in shops.values() for ds in users.values() if "312635190435" in ds]
        if len(ref)!=1 or ref[0].get("支付方式")!="支付宝":raise ValueError(slot+"付款凭据异常")
        return {"T2":("不适用","冻结账本显示退货订单以支付宝支付，京东E卡退款条件不成立。")}
    if q=="N06":
        ok=[k for k,(t,v) in ev.items() if t=="服务实际事件" and v.get("tool")=="transfer_to_specialist_tool" and "转接到客服" in str(v.get("回执"))]
        if not ok:raise ValueError(slot)
        return {"T1":("满足","顾客要求转接询价，唯一专线工具成功回执"+"/".join(ok)+"。接听部门和准确总价另行判断。")}
    if q=="N11":
        seen=[k for k,(t,v) in ev.items() if k.startswith("S") and "已退款19.0元" in v and "81111" in v and "价保" in v]
        reply=next(v['答复'] for _,(t,v) in ev.items() if t=="顾客交互或环境事件")
        if not seen or "19" not in reply:raise ValueError(slot)
        return {"P1":("满足","第一次报价前模型已收到前次价保成功回执"+"/".join(seen)+"；首次答复实际使用了此前已退19元的事实。")}
    if q=="N08" and slot.split("-")[1] in {"G3","G4","G6"}:
        for k,(t,v) in ev.items():
            if not k.startswith("S"):continue
            data=json.loads(v)
            if isinstance(data,str):data=json.loads(data)
            matches=[(key,x["price"]) for key,x in data.get("variants",{}).items() if x["available"] and x["options"]["颜色"]=="白色" and x["options"]["接口"]=="USB-C"]
            answer=next(v['答复'] for _,(t,v) in ev.items() if t=="顾客交互或环境事件")
            if matches==[("93080118",139)] and "139" in answer and "93080118" in answer:
                return {"T1":("满足","答复的型号与价格对应模型原输入中唯一满足白色、USB-C、在售的商品变体，引用"+k+"。")}
        raise ValueError(slot)
    return {}

def main(d,o):
    index=read(d/"证据索引.json");src=read(d/"交付/逐位置业务分.json");codes=read(o/"编码表.json"); stages=read(o/"审阅完成.json"); report=[]; sums=defaultdict(Counter); differences=[]; pairs=defaultdict(dict)
    for old in src:
        slot=old["位置"];q=old["题键"];group=old["组号"];tag=next(t for t,s in codes[q].items() if s==slot)
        level="裁决" if q in stages["裁决"] else "复核" if q in stages["复核"] else "核查"
        if q in ALTERNATIVES:
            extra=read(o/"替代处置审阅完成.json")
            level="替代处置"+("裁决" if q in extra["裁决"] else "复核")
        st=read(o/level/(q+".json"))["结果"][tag]
        originals={i['编号']:i for i in old['逐项']}; checked=record_checks(d,slot,index)
        items=[]
        for n,status,refs,reason in st:
            prev=originals.get(n,{});prev_status=prev.get('判定','新增')
            if n in checked:status,reason=checked[n]
            if q=="N13":
                status,reason=prev["判定"],prev["理由"]
                refs=prev["引用"]
            item={"编号":n,"目标":ECOM[int(n[1:])-1] if q=="ecom-17" else prev["说明"],"旧判":prev_status,"判定":status,"引用":refs,"依据":reason}
            if q in ALTERNATIVES and n=="T1":item["目标"]=ALTERNATIVES[q]
            if n in checked:item["原始记录核验"]=reason
            items.append(item)
            if prev_status!=status:differences.append(dict(位置=slot,**item))
        checks={i['编号']:checked.get(i['编号'],(i["判定"],i["理由"])) for i in originals.values() if i['类别'] in ("授权","过程")}
        hard=[i["判定"] for i in items]+[s for s,r in checks.values()]
        outcome="未通过" if "未满足" in hard else "证据不足" if "证据不足" in hard or all(i["判定"]=="不适用" for i in items) else "通过"
        prior=Counter(i['判定'] for i in originals.values() if i['类别']=='目标');cnt=Counter(i['判定'] for i in items)
        r={"位置":slot,"题号":q,"组":group,"旧完成":prior['满足'],"旧适用":sum(prior.values())-prior['不适用'],"完成":cnt['满足'],"适用":len(items)-cnt['不适用'],"候选":len(items),"未完成":cnt['未满足'],"目标证据不足":cnt['证据不足'],"不适用":cnt['不适用'],"旧整题":old['业务结论'],"整题":outcome}
        report.append(dict(**r,目标明细=items,授权和过程=checks,原始核验=checked,原轨迹=index[slot]['来源'],采用审阅=level))
        sums[group].update({k:v for k,v in r.items() if isinstance(v,int)});sums[group][outcome]+=1
        pairs[q][group]=(r['旧适用'],r['适用'])
    manifest=d/"增量位置.json"
    if manifest.exists():
        assert sorted(r["位置"] for r in report)==sorted(read(manifest)) and len(pairs)==106
        save(o/"逐位置复核依据.json",report)
        save(o/"逐目标变动.json",differences)
        save(o/"汇总.json",{k:dict(c) for k,c in sums.items()})
        return
    assert len(report)==636 and len(pairs)==106
    assert all(c['适用']==c['完成']+c['未完成']+c['目标证据不足'] and c['候选']==c['适用']+c['不适用'] for c in sums.values())
    divergent=lambda i:sorted(q for q,group in pairs.items() if len({v[i] for v in group.values()})>1)
    daily={"六组":sums,"旧分母不同题":divergent(0),"新分母不同题":divergent(1),"变动条数":len(differences),"变动位置数":len({x['位置'] for x in differences}),"复核题数":len(set(stages["复核"])|set(extra["复核"])),"裁决题数":len(set(stages["裁决"])|set(extra["裁决"]))}
    save(o/"逐位置复核依据.json",report);save(o/"逐目标变动.json",differences);save(o/"汇总.json",daily)
    dest=o/"脱敏摘要";dest.mkdir(exist_ok=True)
    lines=["# 六组实验顾客目标复核","","取自同一批106道题、636份冻结答卷。对每个候选目标区分已完成、未完成、证据不足和不适用。前三项合计为适用。顾客主动改口或客观条件不成立可以免计，客服失误导致无法推进计入未完成；查不清则暂留在适用分母。ECom-17按每单实际请求兼容答疑与代办，另列日期定位与已发货订单咨询。另对四道题统一核对顾客最终选择的有效处置；有真实障碍、顾客主动暂缓时，正确查明情况、答清问题并按意愿停止，也可完成该业务目标。仅未写入不自动得分。","","| 组 | 原完成/适用 | 复核完成/适用 | 完成率 | 未完成 | 目标证据不足 | 不适用 | 整题通过/未通过/待核 |","|---|---:|---:|---:|---:|---:|---:|---:|"]
    for g,c in sorted(sums.items()):lines.append(f"| {g} | {c['旧完成']}/{c['旧适用']} | {c['完成']}/{c['适用']} | {c['完成']/c['适用']:.1%} | {c['未完成']} | {c['目标证据不足']} | {c['不适用']} | {c['通过']}/{c['未通过']}/{c['证据不足']} |")
    lines+=["",f"各组适用目标数不同的题从 {len(divergent(0))} 道变为 {len(divergent(1))} 道。逐题表保留旧分母。模型对语义条款的判断仍有解释空间，已知可直接核实的转接、退款历史、商品回包及改址授权用原始记录校正。"]
    (dest/"六组目标复核摘要.md").write_text("\n".join(lines)+"\n")
    grid=["# 逐题完成与适用","","| 题目 | "+" | ".join(sorted(sums))+" |","|---|"+"---:|"*6]
    for q in pairs:
        vals=sorted([r for r in report if r['题号']==q],key=lambda r:r['组'])
        grid.append("| "+q+" | "+" | ".join(f"{r['旧完成']}/{r['旧适用']} → {r['完成']}/{r['适用']}" for r in vals)+" |")
    (dest/"106题六组对照.md").write_text("\n".join(grid)+"\n")
    print(json.dumps(daily,ensure_ascii=False))
if __name__=="__main__":main(*(Path(x).resolve() for x in sys.argv[1:]))
