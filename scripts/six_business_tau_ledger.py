"""对上游终态不匹配或未给出账本的 τ 轨迹，在冻结模拟器中重放并定位差异。"""
from copy import deepcopy
from pathlib import Path
import sys

from retailops.domain import Domain
from tau2.data_model.simulation import Results
from tau2.domains.retail.data_model import RetailDB
from tau2.domains.retail.environment import get_environment
from six_business_evidence import changes, digest, read, save

def supplement(d):
    index=read(d/"证据索引.json")
    model=Domain()
    db=RetailDB.model_validate(model.seed)
    evidence={}
    for slot,meta in index.items():
        if not slot.startswith("tau-"):continue
        path=d/"证据"/(slot+".json");packet=read(path);rows=packet["证据"]
        outcome=rows[0][2]["终态核验"]
        if outcome and outcome["db_match"]:continue
        if (d/"初评"/(slot+".json")).exists():
            raise RuntimeError("已进入评分，保留现有证据："+slot)
        run=Results.model_validate(read(next((d.parent/meta["来源"]).glob("native/**/results.json"))))
        question,=run.tasks
        sim,=run.simulations
        initial=question.initial_state
        args=dict(initialization_data=initial.initialization_data if initial else None,initialization_actions=initial.initialization_actions if initial else None)
        expected=get_environment(db=db,regional_settings=model.settings,policy=model.policy)
        actual=get_environment(db=db,regional_settings=model.settings,policy=model.policy)
        expected.set_state(**args,message_history=(initial.message_history or []) if initial else [])
        actual.set_state(**args,message_history=sim.messages)
        reference_errors=[]
        for call in question.evaluation_criteria.actions or []:
            # 原评分器保留参考操作的失败结果，继续重放后续操作。
            try:
                expected.make_tool_call(tool_name=call.name,requestor=call.requestor,**deepcopy(call.arguments))
            except ValueError as exc:
                reference_errors.append([call.name,str(exc)])
        left,right=expected.tools.db.model_dump(mode="json"),actual.tools.db.model_dump(mode="json")
        if outcome and (left==right)!=outcome["db_match"]:
            raise ValueError("重放与冻结终态检查相冲突："+slot)
        extra={"参考动作异常":reference_errors,"参考与实际的差异":changes(left,right),"两终态是否完全相同":left==right}
        if rows[-1][1]!="冻结模拟器内独立重放的账本差异":
            rows.append([f"E{len(rows)+1:03d}","冻结模拟器内独立重放的账本差异",extra])
        elif rows[-1][2]!=extra: raise ValueError(slot+"重放结果改变")
        evidence[slot]=(packet,path)
    for slot,(packet,path) in evidence.items():
        save(path,packet)
        index[slot]["证据摘要"]=digest(packet)
    save(d/"证据索引.json",index)
    print("已核对并定位",len(evidence),"份上游账本",flush=True)

if __name__=="__main__":
    supplement(Path(sys.argv[1]).resolve())
