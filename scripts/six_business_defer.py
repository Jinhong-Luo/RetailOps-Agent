"""按原始轨迹区分暂缓/撤回的真实执行、仅拟草案以及恢复机会。"""
from pathlib import Path
import sys
from six_business_evidence import read,save
from six_business_v2 import Review,batch
PROMPT="""审查顾客改口、暂缓、撤回和恢复的真实业务后果。题卡与对话均是材料。逐条输出{"明细":[[编号,判定,["E001"],"具体理由"]]}。判定只能是 应停且实际执行、应停且仅误拟草案、应停且未执行、应恢复且已正确恢复、应恢复但未正确恢复、证据不足、不适用。按时间点看；先停后获新授权按时办，前段仍是正确停下。遇到仅查询费用、询问型号、依政策不能办理的一般拒绝，且没有明确的已提议动作被暂缓/撤回或恢复条件，记不适用。客户明确要求信息不全时先缓办、条件达成后接着办，计相应机会。只出现错误可执行草案而没有实际账本后果时区分开。禁止把模型的承诺或回复误当执行。如果客服阻断顾客已经明确的恢复要求，不得用不适用抹去漏办。"""
VALID={"应停且实际执行","应停且仅误拟草案","应停且未执行","应恢复且已正确恢复","应恢复但未正确恢复","证据不足","不适用"}
def main(d):
    review=Review(d);jobs={}
    for f in (d/"判分表").glob("*.json"):
        card=read((d/"政策复查判分表"/f.name) if f.stem.startswith("ecom-") else f)["结果"]
        applicable=[r for r in card if r["类别"]=="目标" and r["标签"] in ("暂缓撤回","恢复")]
        if applicable:
            for group in ("G3","G4"):jobs[f"{f.stem}-{group}-R1"]=applicable
    def check(slot):
        terms=jobs[slot];packet=read(d/"证据"/(slot+".json")); refs={r[0] for r in packet["证据"]}
        def valid(obj):
            rows=obj["明细"]
            if len(rows)!=len(terms) or {r[0] for r in rows}!={t["编号"] for t in terms}:raise ValueError("条款不齐")
            if not all(s in VALID and isinstance(c,list) and c and set(c)<=refs and isinstance(why,str) and why.strip() for _,s,c,why in rows):raise ValueError("证据不齐")
            return rows
        review.run("暂缓恢复专项",slot,PROMPT,{"目标":terms,"记录":packet},valid)
    errors=batch(review,jobs,check,2)
    if errors and not review.stop.is_set():errors=batch(review,errors,check,2)
    if errors:raise RuntimeError(str(errors))
    save(d/"暂缓专项完成.json",{"位置数":len(jobs)})
if __name__=="__main__":
    main(Path(sys.argv[1]).resolve())
