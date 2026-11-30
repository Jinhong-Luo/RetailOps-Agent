"""核对原版纯咨询入口的前缀、原生查询及每轮真实账本。"""
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from unittest.mock import patch


def main(repo,batch):
    sys.path[:0]=[str(repo/"scripts"),str(repo)]
    import ecom_paired as ecom
    from common import read_json,write_json
    from retailops.six_groups import activate
    from six_native_readonly import run
    from tau2.data_model.message import AssistantMessage,ToolCall
    activate("G1")
    os.environ.update(OPENAI_API_BASE="http://offline/v1",OPENAI_API_KEY="offline")
    cases=read_json(next(batch.glob("*v2*.json")))["场景"]
    verified=[]
    for spec in cases:
        if spec["类型"]!="客服对话" or any(r[0]!="顾客" for r in spec["脚本"]):
            continue
        received=[]
        def recorded(**params):
            msgs=params["messages"]
            received.append([m.model_dump(mode="json") for m in msgs])
            if msgs[-1].role=="user":
                if spec["环境"].startswith("ECom"):
                    name,args="get_user_info_tool",dict(user_id="合成顾客"+spec["编号"])
                else:
                    name,args="get_user_details",dict(user_id="synthetic_"+spec["编号"])
                return AssistantMessage.text("",tool_calls=[ToolCall(id="录制"+str(len(received)),name=name,arguments=args)])
            return AssistantMessage.text("已按当前账户核对。")
        with TemporaryDirectory() as tmp, patch("tau2.agent.llm_agent.generate",recorded):
            folder=Path(tmp)
            turns=run(spec,folder)
            assert len(turns)==len(spec["脚本"])
            assert read_json(folder/"初态.json")==read_json(folder/"终态.json")
            assert received and all("服务端记录的业务进度：" not in str(m) for req in received for m in req)
            for r in read_json(folder/"事件.json")["原生会话"]:
                assert r["stage"]=="查询工具" and r["result"]
            if spec["编号"]=="N07":
                first=[m["content"] for m in received[0] if m["role"]=="user"]
                assert first==[spec["起始数据"]["早期用户原话"],*spec["起始数据"]["无关前缀"],spec["脚本"][0][1]]
            verified.append(spec["编号"])
    assert len(verified)==11
    write_json(batch/"执行"/"原生纯咨询离线接入.json",dict(题号=verified,正式推理请求=0,实跑待调度=True))
    print("原版纯咨询离线验收",len(verified))

if __name__=="__main__":
    main(*(Path(p).resolve() for p in sys.argv[1:]))
