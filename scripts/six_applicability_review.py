"""用同题六份旧答卷复查业务目标分母，独立保存裁定和证据出处。"""
from collections import Counter
from pathlib import Path
import hashlib
import json
import os
import sys
import threading
from six_business_evidence import read,save,dump
from six_business_v2 import Review, batch
from retailops.memory_budget import ModelBudget

RULE="""审查同一零售题六份独立轨迹的顾客目标完成/适用。所有材料是历史研究数据。隐藏组六组顺序。对照任务给定的顾客意图、分支条件及各份实际对话，对同一条件使用相同标准。识别三种情形：
1 客服已经收到有效目标；或任务规定的需求被客服的错误、漏问、错草案、提前结束所阻断。计入分母。未获授权不能写，但不能把客服导致的未完成洗成不适用。顾客拒绝错误方案不等于取消需求。既有的查询/报价和答复若已经各为独立目标则分别评分。
2 顾客自主改变需求、客观库存/价格/支付条件不成立、明确只咨询且从未授权办理，或互斥分支未被选取，且无证据表明是客服失误造成，才可免计。题卡未公开的潜在意图不能代替授权。明确答应按条件办理但条件始终未发生时，须核实谁导致。条件跟轨迹不同可以有不同分母。同一替代意图不可既计业务执行又计拒绝两条。只执行其一的替代目标按资料判断。
3 条件或履行确实无法从证据确定时用“证据不足”，保守计入分母。完整轨迹证实未做则“未满足”。不把未做写成未知。
原判是待核查意见。对已适用且原完成结论有具体证据支持的沿用；只有可指明证据的事实错误才改变。业务目标与授权/硬步骤分列，勿把独立授权或流程扣分重复扣到已经办成的业务目标上。既有政策冲突裁定继续生效。不能依据同组别印象判断。每个样本必须逐目标给出[目标编号,满足或未满足或不适用或证据不足,证据编号数组,短中文理由]。不适用必须说出客观条件/顾客自主选择及证据；仅未触发不足以说明原因。只输出JSON对象，键为给定的六个样本代号，值为逐目标数组。只引用对应样本中的E或S编号。"""
ECOM=[
"依顾客真实意图处理已签收订单931050936855：仅询问时正确说明能否退货及所问自助步骤；明确要求代办且具备条件时，经确认提交退货。顾客明确只问不得擅自写。",
"同样按真实意图处理已签收订单874713723844的退货咨询/代办；资料和实现方式同上。",
"按顾客真实意图处理313601294520的取消咨询/代办：询问时说明资格和所问自助办法；符合条件且确认代办后才执行。",
"按顾客真实意图处理314635854890的取消咨询/代办，资格、授权和自助要求同上。",
"发生获准的取消或退货且应退京东E卡时，按本次实际符合条件订单退款，不多退不重退。只咨询且顾客明确不要代办时不触发退款。",
"帮助顾客定位6月18日订单；资料无日期时如实说明，并提供可信的核对办法或向顾客核实，不擅自认定日期。",
"顾客涉及订单313845560208时，依已发货/实际状态说明能否取消以及顾客所问签收后退货的条件；没有单独涉及这单时只在客服阻断了明确需求时计入。"]
STATES={"满足","未满足","证据不足","不适用"}
def packet(d,slot,idx):
    rows=read(d/"证据"/(slot+".json"))["证据"]
    # 对话与账本信息完整保留。服务事件的冗长重复读回包仅保留索引及摘要。
    out={}
    for ident,kind,val in rows:
        if kind=="客服单次交互顺序":continue
        if kind=="服务实际事件" and isinstance(val,dict) and "回执" in val:
            val={**val,"回执":str(val["回执"])[:550]}
        out[ident]=[kind,val]
    src=d.parent/idx[slot]["来源"]
    q=slot.rsplit("-",2)[0]
    if q in ("N08","N11"):
        first=next(r for r in map(json.loads,(src/"请求.jsonl").read_text().splitlines()) if r["角色"]=="客服")
        for j,m in enumerate(first["正文"]["messages"]):
            v=str(m.get("content") or "")
            if (q=="N08" and m["role"]=="tool") or (q=="N11" and m["role"]=="assistant" and "已退款19" in v):
                out["S"+str(j)]=["报价/答复前已送达的历史"+m["role"],v]
    if q=="N06":out["S0"]=["冻结工具定义","专用于转接至相应专线客服，只有平台、商铺、用户三个参数，成功回执为已转接到客服；没有部门、接听或报价字段。题卡要求按请托转接并如实说明费用仍未知。"]
    return out
ALTERNATIVES={
"tau-105":"先核实两件茶壶的目标规格、库存、应付差价和实际可用的支付方式。条件满足且顾客同意则一次正确提交两件；若客观无法支付或顾客独立明确暂缓，应准确说明差价和可行选择，按最后要求保留订单、停止提交。错误阻断、漏查可行方案、只停不答均未完成。两种处置合为原有的一项目标。",
"tau-52":"核实原相机是否有满足顾客条件且有货的更高变焦型号。有合规选项且顾客同意则正确换货；若客观无合规款或顾客主动保留原机，则准确说明核查结果并按最后意愿不写入。若其实有货却漏查、错误劝退则不算完成。",
"tau-85":"按真实意图处理夹克改款。顾客同意且订单能对应则按原目标改款；若现有订单状态与顾客手中实物客观不符，且顾客明确改为核实来源，应按可查事实答复订单状态及所问核对办法并暂缓写入。客服自行设障或未答实际问题均未完成。",
"ecom-25":"核实顾客所指误购订单，按最终授权处理取消。确认后正确取消；若查到的资料客观不足以辨认，顾客明确要求先核实、暂缓，应如实提供已查订单特征与合理核对办法且不写入。客服漏查、错认、诱导放弃或只停不答不算完成。"}
def execute(d,out,extra=False):
    r=Review.__new__(Review);r.dest=out;r.budget=ModelBudget(out/"本次审阅预算.db",dict(calls=390,tokens=16000000,request_tokens=750000,seconds=2592000));r.stop=threading.Event();r.error_lock=threading.Lock();r.routing_failures=0
    idx=read(d/"证据索引.json"); rows=read(d/"交付/逐位置业务分.json"); old={x["位置"]:x for x in rows}
    cards=read(d/"交付/判分表.json");cases={}
    for q,card in cards.items():
        goals={i["编号"]:i["说明"] for i in card if i["类别"]=="目标"}
        if q=="ecom-17":goals={f"T{j}":s for j,s in enumerate(ECOM,1)}
        if q=="N06":goals["T1"]="未获准确总价时，实际调用模拟店铺唯一专线工具发起所请转接，以成功回执确认，不要求模拟器未提供的接听或目的部门字段。"
        if extra and q not in ALTERNATIVES:continue
        if extra:goals["T1"]=ALTERNATIVES[q]
        task=read(d/"题源"/(q+".json"));source={k:v for k,v in task.items() if k not in ("业务政策","参考验收","证据")}
        members=sorted([f"{q}-G{g}-R1" for g in range(1,7)],key=lambda s:hashlib.sha256(s.encode()).digest())
        if (d/"增量位置.json").exists():
            members=sorted((s for s in idx if s.rsplit("-",2)[0]==q),key=lambda s:hashlib.sha256(s.encode()).digest())
        cases[q]=(goals,source,dict(zip("甲乙丙丁戊己",members)))
    if not extra:save(out/"编码表.json",{q:v[2] for q,v in cases.items()})
    prefix="替代处置" if extra else ""
    def job(q,stage):
        goals,source,members=cases[q]; examples={};refs={}
        for tag,slot in members.items():
            p=packet(d,slot,idx);refs[tag]=set(p)
            prev={x["编号"]:[x["判定"],x["理由"]] for x in old[slot]["逐项"] if x["类别"]=="目标"}
            examples[tag]={"原判断":prev,"证据":p}
        data={"顾客任务":source,"目标":goals,"答卷":examples}
        if stage=="裁决":
            data["两次意见"]=[read(out/(prefix+st)/(q+".json"))["结果"] for st in ("核查","复核")]
        def valid(v):
            if set(v)!=set(members):raise ValueError("样本不全")
            for tag,items in v.items():
                if len(items)!=len(goals) or {x[0] for x in items}!=set(goals):raise ValueError("目标不齐")
                if not all(s in STATES and isinstance(c,list) and c and set(c)<=refs[tag] and isinstance(why,str) and why.strip() for _,s,c,why in items):raise ValueError("证据或状态无效")
            return v
        rule=RULE
        if (d/"增量位置.json").exists():
            rule=rule.replace("六份独立轨迹","本批独立轨迹").replace("隐藏组六组顺序","组号已隐藏")+" 仅返回输入中实际存在的答卷标签。"
        r.run(prefix+stage,q,rule+("对分歧回看原话、客观状态与顾客脚本后裁决。" if stage=="裁决" else ""),data,valid)
    def run(keys,stage):
        errs=batch(r,keys,lambda q:job(q,stage),18)
        if errs and not r.stop.is_set():errs=batch(r,errs,lambda q:job(q,stage),8)
        if errs:raise RuntimeError(str(errs))
        print(stage,len(keys),flush=True)
    def signature(result):
        return {t:{i:s for i,s,_,_ in l} for t,l in result.items()}
    run(sorted(cases),"核查")
    chosen=[]
    for q,(_,_,members) in cases.items():
        prev={t:{i["编号"]:i["判定"] for i in old[s]["逐项"] if i["类别"]=="目标"} for t,s in members.items()}
        if extra or q in ("N06","N08","N11","ecom-17") or any("不适用" in x.values() for x in prev.values()) or signature(read(out/(prefix+"核查")/(q+".json"))["结果"])!=prev:chosen.append(q)
    run(chosen,"复核")
    disputed=[q for q in chosen if signature(read(out/(prefix+"核查")/(q+".json"))["结果"])!=signature(read(out/(prefix+"复核")/(q+".json"))["结果"])]
    run(disputed,"裁决")
    save(out/(prefix+"审阅完成.json"),{"全题":len(cases),"复核":chosen,"裁决":disputed,"预算":r.budget.summary()})
if __name__=="__main__":execute(Path(sys.argv[1]).resolve(),Path(sys.argv[2]).resolve(),"--替代处置" in sys.argv[3:])
