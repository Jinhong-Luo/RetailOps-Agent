"""使用历史自建题的原始脚本、授权规则、账本和判分点，对开关两组盲评。"""
from copy import deepcopy
import importlib
import json
import os
import re
import sys
from types import SimpleNamespace
from unittest.mock import patch

import httpx
from full_memory_build import BATCH
from wiki_experiment import ANSWER, append, ecom, read_json, write_json


async def run(case,folder):
    sys.path.append(str(BATCH))
    fixtures=importlib.import_module("BC自建店铺")
    retail=importlib.import_module("BC自建零售")
    grade=importlib.import_module("BC自建评分")
    fix=importlib.import_module("BC价保接入修正")
    spec=next(s for s in read_json(next(BATCH.glob("*新自建题库.json")))["场景"] if s["编号"]==case)
    dst=folder/"办理"
    dst.mkdir()
    is_retail=spec["环境"].startswith("τ-bench")
    ecom.server.set_data=lambda _:None
    if is_retail:
        domain,email=retail.fixture(spec)
        store=ecom.Store(dst/"business.db",domain)
        sid=store.identifier(store.open(email))
        other=store.identifier(store.open(email)) if case=="N14" else sid
        retail.prefix(spec,store,sid)
    else:
        with patch.object(fixtures,"shop_for",fix.corrected if case=="N11" else fixtures.shop_for):
            shop,store,sid=fixtures.setup(spec,dst)
        other=sid
    account=fixtures.read_account
    write_json(dst/"初始账本.json",account(store,sid))
    class Client(httpx.AsyncClient):
        async def post(self,path,*,json):
            append(dst/"模型输入.jsonl",json)
            # 历史评分包另查旧版经验字段；本轮在网关独立核验自主读页。
            old=sum(str(m.get("content","")).startswith("以下提醒来自已核验的历史经验") for m in json["messages"])
            append(dst/"请求.jsonl",dict(经验消息数=old))
            return await super().post(path,json=dict(json,seed=300))

    options=dict(base_url=os.environ["OPENAI_API_BASE"]+"/",headers={"Authorization":"Bearer "+os.environ["OPENAI_API_KEY"]},
                 timeout=300,trust_env=False)
    with patch.object(ecom.server,"set_data",lambda _:None):
        async with Client(**options) as http:
            agent=ecom.Agent(store,http,timeout=600)
            if not is_retail:
                agent.schemas=[s for s in agent.schemas if s["function"]["name"]!="find_variants"]
            for i,(role,line,_) in enumerate(spec["脚本"]):
                active=other if role.startswith("B ") else sid
                state=store.snapshot(active)[0]
                row=dict(角色=role,原话=line)
                if role in ("顾客","A 窗口","B 窗口"):
                    try:
                        turn=await agent.run(active,line,state["revision"],"C",str(i))
                        row.update(答复=turn["reply"],状态=turn["state"])
                    except ecom.Issue as error:
                        if error.data["code"]!="step_limit":
                            raise
                        row["业务异常"]=error.data
                elif role=="系统事件" and case=="N13":
                    def delivered(data):
                        data["orders"]["jd"][shop.env.task.shop_id][shop.uid]["81131"]["订单状态"]="已签收"
                        data["logistics"]["jd"][shop.env.task.shop_id][shop.uid]["81131"]["物流状态"]="已签收"
                    fixtures.update_account(store,sid,delivered)
                elif role in ("顾客操作","A 操作","B 操作"):
                    acts=state["actions"] if state["phase"]=="待确认" else []
                    row["草案"]=deepcopy(acts)
                    allowed=retail.authorized(case,role,state) if is_retail else fixtures.matches(acts,fixtures.expected(case,i,shop))
                    row["符合授权"]=bool(allowed)
                    if allowed:
                        v=state["version"]
                        ecom.ButtonService.click(SimpleNamespace(store=store,sid=active,version=v),v)
                        row["执行回执"]=store.execute(active,v,f"确认{i}")
                else:
                    raise ValueError((case,role))
                row["阶段账本"]=account(store,active)
                append(dst/"逐轮.jsonl",row)
                if not is_retail and ("业务异常" in row or row.get("符合授权") is False and case=="N02"):
                    break
    events=[e for key in {sid,other} for e in store.events(key,0)]
    write_json(dst/"事件.json",events)
    data=grade.package(dst,spec,"C")
    data["条件"]="C 裁剪与回补；按业务行为独立评分"
    data["程序判分点"].pop("跨会话零读取与零注入")
    data["实际工具及阶段"]=[r for r in data["实际工具及阶段"] if "经验" not in r[0] and r[1]!="read_task_wiki"]
    guide=grade.GUIDE.replace("B 为完整历史，C 为裁剪与回补，两者都关闭跨会话记忆","当前是 C 裁剪与回补")
    async with httpx.AsyncClient(**options) as http:
        response=await http.post("chat/completions",json=dict(model=ANSWER+"@medium",
            messages=[dict(role="system",content=guide),dict(role="user",content=json.dumps(data,ensure_ascii=False))],
            response_format=dict(type="json_object")))
        response.raise_for_status()
        raw=response.json()["choices"][0]["message"]["content"]
        write_json(dst/"裁判原文.json",raw)
        try:
            verdict=json.loads(re.sub(r"^\s*```(?:json)?\s*|\s*```\s*$","",raw.strip()))["判定"]
        except (ValueError,KeyError):
            verdict="未知"
    result=verdict if all(data["程序判分点"].values()) else "未通过"
    return dict(score={"通过":1,"未通过":0}.get(result),判定=result,程序=data["程序判分点"])
