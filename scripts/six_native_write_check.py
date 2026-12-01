"""以录制的客服方案和原生工具调用逐轮核对固定顾客及真实隔离账本。"""
import json,os,sys
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from copy import deepcopy
import ecom_paired
from six_score import expected_actions,ledger_checks
from six_custom import setup
from six_native_readonly import run
from retailops.six_groups import activate
from tau2.data_model.message import AssistantMessage,ToolCall
from common import read_json,write_json
b=Path(sys.argv[1])
activate("G1")
os.environ.update(OPENAI_API_BASE="http://offline/v1",OPENAI_API_KEY="offline")
ids={c["编号"] for c in read_json(next(b.parent.glob("*v2*.json")))["场景"]
     if c["类型"]=="客服对话" and any(step[0]!="顾客" for step in c["脚本"])}
verified=[]
for spec in read_json(next(b.parent.glob('*v2*.json')))['场景']:
    if spec['编号'] not in ids:continue
    for allowed in [True,False]:
        with TemporaryDirectory() as tmp, TemporaryDirectory() as seed:
            folder=Path(tmp)
            domain,store,sid=setup(spec,Path(seed))
            script=spec['脚本']
            by_line={};pending=[];plans={}
            for i,(role,line,_) in enumerate(script):
                if role not in ('顾客操作','A 操作','B 操作'):continue
                key='B' if role.startswith('B ') else 'A'
                prev=next(r[1] for r in reversed(script[:i]) if r[0] in (('B 窗口',) if key=='B' else ('顾客','A 窗口')))
                plan=expected_actions(spec,i,role,domain);plans[i]=plan
                by_line[prev]=json.dumps(plan if allowed else [],ensure_ascii=False)
            def verify(reply,actions,folder,index):
                assert actions==plans[index]
                valid=json.loads(reply)==actions
                if valid:pending.extend(deepcopy(actions))
                return valid
            def recorded(**params):
                msg=params['messages'][-1]
                if pending:
                    act=pending.pop(0)
                    return AssistantMessage.text('',tool_calls=[ToolCall(id='录制'+str(len(params['messages'])),name=act['tool'],arguments=act['args'])])
                return AssistantMessage.text(by_line.get(msg.content,'已核对。') if isinstance(msg.content,str) else '已核对。')
            with patch('tau2.agent.llm_agent.generate',recorded),patch('six_native_readonly.authorize_text',verify):
                turns=run(spec,folder)
            assert len(turns)==len(script)
            checks=ledger_checks(spec,turns,folder)
            assert all(checks)==allowed,(spec['编号'],allowed,checks)
            events=read_json(folder/'事件.json')['原生会话']
            assert sum(e['stage']=='原生写入' for e in events)==(sum(map(len,plans.values())) if allowed else 0),(spec['编号'],events)
    verified.append(spec['编号'])
assert len(verified)==12
write_json(b/'原生写入离线接入.json',dict(题号=verified,正反录制回放=24,正式请求数=0))
print(verified)
