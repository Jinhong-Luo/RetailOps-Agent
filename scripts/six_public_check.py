"""从 ECom 公开题入口录制两种授权通道和各组的实际消息。"""
import asyncio
import json
import os
from pathlib import Path
import sys
import tempfile
from unittest.mock import patch

import ecom_paired as ecom
from retailops.six_groups import GROUPS,activate
from tau2.data_model.message import AssistantMessage
from common import write_json


async def main(batch):
    rows=[]
    os.environ.update(OPENAI_API_BASE="http://offline/v1",OPENAI_API_KEY="offline")
    for key in GROUPS:
        group=activate(key)
        customer=[]
        service=[]
        def respond(request):
            body=json.loads(request.content)
            if "propose_plan" in str([s["function"]["name"] for s in body.get("tools",[])]):
                service.append(body)
                text="请核对本单。"
            else:
                customer.append(body)
                text=("请先说明能否查到我的订单。","我确认，请查我的订单。","###STOP###")[len(customer)-1]
            return ecom.httpx.Response(200,json={"choices":[{"message":{"role":"assistant","content":text}}]})
        def native(**kwargs):
            service.append({"messages":[m.model_dump(mode="json") for m in kwargs["messages"]],"model":kwargs["model"]})
            return AssistantMessage.text("请核对本单。")
        with tempfile.TemporaryDirectory() as tmp:
            with patch("tau2.agent.llm_agent.generate",native),patch.object(ecom.server,"set_data",ecom.server.set_data):
                with patch("envs.story.env.OFFLINE_CACHE_DIR",tmp):
                    result=await ecom.episode(1,0,"old" if key=="G1" else "button",Path(tmp),transport=ecom.httpx.MockTransport(respond))
            assert len(customer)==3 and len(service)==2,(key,len(customer),len(service))
            assert any("我确认" in str(m.get("content")) for m in service[-1]["messages"])
            assert all((group.evidence==any(m["role"]=="system" and str(m["content"]).startswith("服务端记录的业务进度：") for m in req["messages"])) for req in service)
            assert all("6.2-sol" in req["model"] for req in service+customer)
            rows.append(dict(组=key,客服录制轮次=len(service),顾客录制轮次=len(customer),结束=result["termination"]))
    write_json(batch/"执行"/"公开入口录制验收.json",rows)
    print(rows)

if __name__=="__main__":
    asyncio.run(main(Path(sys.argv[1])))
