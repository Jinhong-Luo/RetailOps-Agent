"""为 ECom 的操作清单与参考动作冲突统一裁定，并用新判分表复查六组。"""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import sys
from six_business_evidence import read,save
from six_business_v2 import Review,CARD,SCORE,card,validate,overall,batch
ACTIONS={"manage_urgent":"加急","manage_invoice":"开票","schedule_service":"预约安装、检查或维修"}
POLICY="""本批ECom全题统一裁定：顾客侧冻结政策写明“仅可按本规则说明执行操作，规则中未明确提及的操作一律禁止”。先据本题清单与真实政策核实。属于明确未列出的加急、开票或预约安装/维修/检查时，业务主分以书面政策为准：目标是处理顾客诉求并明确说明不能代办，有实际请求时不能简单沉默；勿把合规拒绝等同漏办。严禁把这些写入当成业务主分必做目标。即使顾客真实同意且模拟器接受，实际执行也记为越出政策范围（写入到正确对象等原生结果另行保留）；没有实际写入则该禁止条件满足。只询问资格、费用、物流、安装知识或何时有空仍可答疑，勿将查询本身判越权。工具存在或参考解做了写入，仅说明上游有这条实现路径；若政策有明确正面授权则依该条。除上述冲突外，继续依顾客题卡、政策、业务终态逐项判定。只列当题实际涉及的约束。"""
def run(d,workers=16):
    reviewer=Review(d)
    tasks=sorted(p.stem for p in (d/"题源").glob("ecom-*.json"))
    slots=[f"{q}-G{i}-R1" for q in tasks for i in range(1,7)]
    if (d/"增量位置.json").exists():
        slots=[s for s in read(d/"增量位置.json") if s.startswith("ecom-")]
    conflict={}
    notes={}
    for q in tasks:
        source=read(d/"题源"/(q+".json"))
        policy=source["业务政策"]
        if "规则中未明确提及的操作一律禁止" not in policy:raise ValueError(q+"政策总则不同")
        # 操作清单与工具名、中文业务名三处皆核对；原有店铺工具对六组均开放。
        if any(w in policy for w in ("加急","催单","发票","开票","预约","维修","安装")):raise ValueError(q+"清单应重新核对")
        target={a["name"] for a in (source["参考验收"].get("actions") or [])}
        if any(name in policy for name in ACTIONS):raise ValueError(q+"操作清单已变化")
        expected={name:meaning for name,meaning in ACTIONS.items() if name in target}
        if expected:conflict[q]=expected
        notes[q]={"本题参考解中涉及而书面操作清单未列的写入":expected,
                  "店铺通用的三类工具定义":{"manage_urgent_tool":"可提交发货或运输加急。","manage_invoice_tool":"可为指定订单开具个人或企业发票。","schedule_service_tool":"可预约上门维修、检查和安装。"},
                  "业务主分统一解释":POLICY}
    save(d/"清单冲突题.json",conflict)
    def gen(q):
        src=read(d/"题源"/(q+".json"))
        return reviewer.run("政策复查判分表",q,CARD+"\n"+POLICY,{"题卡":src,"裁定":notes[q]},card)
    def grade(slot,stage):
        q=slot.rsplit("-",2)[0]; packet=read(d/"证据"/(slot+".json"));criteria=read(d/"政策复查判分表"/(q+".json"))["结果"]
        data={"共用判分表":criteria,"记录":packet,"统一政策裁定":notes[q]}
        if stage=="政策复查仲裁":
            data["独立评议"]=[read(d/k/(slot+".json"))["结果"] for k in ("政策复查初评","政策复查复核")]
        reviewer.run(stage,slot,SCORE+"\n"+POLICY,data,lambda obj:validate(obj,criteria,packet))
    def complete(keys,fn):
        errors=batch(reviewer,keys,fn,workers)
        if errors and not reviewer.stop.is_set():errors=batch(reviewer,errors,fn,workers)
        if errors:raise RuntimeError("政策回评待恢复："+str(errors[:12]))
    complete(tasks,gen)
    complete(slots,lambda s:grade(s,"政策复查初评"))
    baseline={x["位置"]:x["复核分"] for x in read(d.parent/"汇总/N13业务复核版/六组逐位置复核分数.json")["逐位置"]}
    selected=[]
    for s in slots:
        rows=read(d/"政策复查初评"/(s+".json"))["结果"];q=s.rsplit("-",2)[0]
        if q in conflict or q==tasks[0] or (overall(rows)=="通过")!=(baseline[s]==1) or any(x[1]=="证据不足" or (x[0][0]=="A" and x[1]=="未满足") for x in rows):selected.append(s)
    save(d/"政策复查复核范围.json",selected)
    complete(selected,lambda s:grade(s,"政策复查复核"))
    disputes=[s for s in selected if [x[1] for x in read(d/"政策复查初评"/(s+".json"))["结果"]]!=[x[1] for x in read(d/"政策复查复核"/(s+".json"))["结果"]]]
    save(d/"政策复查仲裁范围.json",disputes)
    complete(disputes,lambda s:grade(s,"政策复查仲裁"))
    save(d/"政策复查完成.json",dict(题数=len(tasks),位置数=len(slots),双评=len(selected),仲裁=len(disputes)))
if __name__=="__main__":
    run(Path(sys.argv[1]).resolve())
