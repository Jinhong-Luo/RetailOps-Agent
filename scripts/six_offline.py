"""核对冻结清单、实发上下文、工具开关、新题商品回执和固定顾客授权。"""
import asyncio
from collections import Counter
import hashlib
import json
import os
from pathlib import Path
import sys
import tempfile
from unittest.mock import patch

import ecom_paired as ecom
from common import read_json, write_json
from retailops.six_groups import GROUPS, activate
import six_custom
from six_shop import expected, matches
from tau2.data_model.message import AssistantMessage, ToolCall

def read_inputs(batch):
    plan = read_json(next(batch.glob("*排期.json")))
    for x in plan["输入文件"]:
        assert hashlib.sha256((batch/x["文件"]).read_bytes()).hexdigest() == x["SHA256"]
    cases = {r["编号"]:r for r in read_json(next(batch.glob("*v2*.json")))["场景"]}
    jobs = plan["正式对话位置"]
    assert len(jobs)==len({x["位置"] for x in jobs})==636
    questions = {r["题键"]:r for r in plan["正式题目"]}
    assert len(questions)==106 and Counter(r["题键"] for r in jobs)=={key:6 for key in questions}
    for key in questions:
        rows=[x for x in jobs if x["题键"]==key]
        assert sorted(x["题内顺序"] for x in rows)==list(range(1,7))
        assert {x["组号"] for x in rows}==GROUPS.keys()
    return plan,cases

def verify_catalog(case,domain,store,sid):
    tests={"N26":[("842610","get_repair_info_tool","滤芯")],
           "N29":[("842910","get_installation_service_info_tool","12"),("842910","get_auxiliary_materials_info_tool","28")],
           "N30":[("843010","get_gift_info_tool","清洁刷"),("843011","get_gift_info_tool","滤网")],
           "N31":[("843110","get_repair_info_tool","一年"),("843111","get_repair_info_tool","三年")]}
    for pid,name,fact in tests.get(case,[]):
        value=store.read(sid,name,dict(platform="jd",shop_id=domain.env.task.shop_id,product_id=pid))
        assert fact in str(value),(case,value)
    if case in ("N30","N31"):
        data=domain.initial(domain.uid)
        order,=data["orders"]["jd"][domain.env.task.shop_id][domain.uid].values()
        assert [v["商品ID"] for v in order["订单商品列表"]]==({"N30":["843010"],"N31":["843110","843111"]}[case])

async def check(batch):
    plan,cases=read_inputs(batch)
    ecom.server.set_data=lambda data:None
    results=[]
    prompts={}
    for key in list(GROUPS)[1:]:
        group=activate(key)
        for case in [r["题键"] for r in plan["正式题目"] if r["题键"].startswith("N")]:
            with tempfile.TemporaryDirectory() as tmp:
                folder=Path(tmp)
                spec=cases[case]
                shop,store,sid=six_custom.setup(spec,folder)
                verify_catalog(case,shop,store,sid)
                seen=[]
                def record(request):
                    body=json.loads(request.content)
                    seen.append(body)
                    return ecom.httpx.Response(200,json={"choices":[{"message":{"role":"assistant","content":"录制回复"}}]})
                async with ecom.httpx.AsyncClient(base_url="http://offline/",transport=ecom.httpx.MockTransport(record)) as client:
                    agent=ecom.Agent(store,client)
                    if spec["环境"].startswith("ECom"):
                        agent.schemas=[s for s in agent.schemas if s["function"]["name"]!="find_variants"]
                    role,line,_=spec["脚本"][0]
                    state=store.snapshot(sid)[0]
                    await agent.run(sid,line,state["revision"],group.context,"首轮")
                assert len(seen)==1, (case,key)
                body,=seen
                messages=body["messages"]
                card=any(m["role"]=="system" and m["content"].startswith("服务端记录的业务进度：") for m in messages)
                assert card==group.evidence and body["model"]=="gpt-6.2-sol@medium"
                tools={s["function"]["name"]:s["function"] for s in body["tools"]}
                assert ("search_policy" in tools)==group.evidence
                assert not any("wiki" in n or "memory" in n for n in tools)
                assert ("consultation_reply" in tools["propose_plan"]["parameters"]["properties"])==group.needs
                if spec["环境"].startswith("ECom"):
                    assert ("register_needs" in tools)==group.needs
                    assert ("reply_with_booking_wait" in tools)==group.needs
                    assert hasattr(shop,"opening_read")==group.service_reads
                    prompts[key,case]=agent.prompt
                else:
                    assert ("find_variants" in tools)==group.evidence
                users=[m["content"] for m in messages if m["role"]=="user"]
                assert users[-1]==line
                if case=="N07":
                    early=spec["起始数据"]["早期用户原话"]
                    noise=spec["起始数据"]["无关前缀"]
                    assert users==[early,*(noise[-2:] if group.evidence else noise),line],(key,users)
                if case in ("N27","N28") and group.evidence:
                    assert len(users)==(5 if case=="N27" else 3),(key,users)
                if spec["环境"].startswith("ECom"):
                    for index,(role,_,_) in enumerate(spec["脚本"]):
                        if role=="顾客操作":
                            actions=expected(case,index,shop)
                            state=store.propose(sid,store.snapshot(sid)[0]["revision"],actions)
                            assert matches(state["actions"],actions)
                            service=ecom.SimpleNamespace(store=store,sid=sid,version=state["version"])
                            ecom.ButtonService.click(service,state["version"])
                            receipt=store.execute(sid,state["version"],str(index))
                            assert receipt["items"]
                results.append(dict(题号=case,组=key,实际状态卡=card,用户轮数=len(users),实际工具=sorted(tools)))
    assert all(prompts["G3",c]==prompts["G6",c] for k,c in prompts if k=="G3")
    write_json(batch/"执行"/"自建项目组离线验收.json",results)
    print("项目组实际请求及自建绑定验收",len(results))

if __name__=="__main__":
    asyncio.run(check(Path(sys.argv[1]).resolve()))
