"""从真实顾客轮次重放前缀，比较自主读页提示与一次重复查询提醒。"""
import asyncio
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
from unittest.mock import patch

from common import ROOT
from full_memory_build import OUT as HISTORY, RUN
from full_memory_pairs import gateway
from common import load_env, read_json, write_json
from wiki_experiment import ecom, httpx, setup, sha
from wiki_trials import canonical

OUT = RUN.parent/"RetailOps-Wiki提示词配对-01"
CUT = {40:5, 50:7, 31:8}
PROMPT = "当你准备再次用相同参数查询，或再次向顾客索取已经提供的信息时，先核对已有回执。如果仍不知道下一步怎么办，从目录中选最相关的一页，用 read_task_wiki 查阅。当前信息足以办理时，直接继续。"
LIMIT = dict(calls=300,tokens=4000000,request_tokens=350000,seconds=86400)


def digest(obj):
    return sha(json.dumps(obj,ensure_ascii=False,sort_keys=True).encode())


def signature(fn):
    name=fn["name"]
    args=fn["arguments"]
    args=json.loads(args) if isinstance(args,str) else args
    if name.startswith("get_") or name=="manage_order_tool" and args.get("action")=="查询":
        return name+":"+json.dumps(args,sort_keys=True,ensure_ascii=False)


def cloned_request(request,body):
    return httpx.Request(request.method,request.url,json=body,
        headers={k:v for k,v in request.headers.items() if k.lower()!="content-length"})


class Prefix(httpx.AsyncBaseTransport):
    cuts=CUT
    def __init__(self,case,arm,dst,check):
        self.case,self.arm,self.dst,self.check=case,arm,dst,check
        self.src=HISTORY/f"e{case}-开"
        self.traj=read_json(self.src/"trajectory.json")
        with sqlite3.connect((self.src/"business.db").as_uri()+"?mode=ro",uri=True) as db:
            h=json.loads(db.execute("select history from sessions").fetchone()[0])
        self.segments={}
        for m in h:
            if m["role"]=="user":
                segment=[]
                self.segments[m["content"]]=segment
            elif m["role"]=="assistant" and not any(c["id"].startswith("read_") for c in m.get("tool_calls") or []):
                segment.append(m)
        rows=[json.loads(s) for s in (self.src/"用量.jsonl").read_text().splitlines()]
        self.events=[r for r in rows]
        self.cursor=self.turn=self.step=0
        self.started=self.reminded=False
        self.target=httpx.AsyncHTTPTransport(retries=0)
        self.prefix_reads=[]
        self.executed=[]
        self.after=[]

    def trace(self,shop,name,args):
        key=signature(dict(name=name,arguments=args))
        if key:
            (self.executed if self.started else self.prefix_reads).append(key)

    def mock(self,msg):
        return httpx.Response(200,json={"choices":[{"message":msg}]})

    async def handle_async_request(self,request):
        body=json.loads(request.content)
        messages=body["messages"]
        service=any(m["role"]=="system" and "你是中文零售助手" in m["content"] for m in messages)
        if not self.started:
            expected=self.events[self.cursor]
            assert service==(expected["角色"]=="客服")
            self.cursor+=1
            if not service:
                self.turn+=1
                self.step=0
                tape=self.traj["customer"]
                assert tape[:len(messages)]==messages, "顾客收到的历史前缀不同"
                msg=tape[len(messages)]
                if self.turn==self.cuts[self.case]:
                    self.started=True
                return self.mock(msg)
            user=next(m["content"] for m in reversed(messages) if m["role"]=="user")
            msg=self.segments[user][self.step]
            self.step+=1
            assert [c["function"]["name"] for c in msg.get("tool_calls") or []]==expected["动作"]
            return self.mock(msg)
        if not self.after:
            assert service
            self.check_start(body)
        if service and self.arm!="旧":
            body["messages"][0]["content"]+="\n"+PROMPT
        response=await self.send(request,body)
        msg=response.json()["choices"][0]["message"]
        calls=msg.get("tool_calls") or []
        if service and self.arm=="提醒" and not self.reminded and calls:
            fn=calls[0]["function"]
            key=signature(fn)
            if key and key in self.prefix_reads+self.executed:
                self.reminded=True
                await response.aclose()
                messages.append(dict(role="system",content=f"此次拟调用的 {fn['name']} 与本会话已有查询参数相同。请结合已有回执重新决定：继续核实、直接办理或自行选择经验页。"))
                response=await self.send(request,body)
                msg=response.json()["choices"][0]["message"]
        self.after.append(dict(角色="客服" if service else "顾客",消息=msg))
        return response

    def check_start(self,body):
        with sqlite3.connect(self.dst/"business.db") as db:
            acct=db.execute("select uid,body from accounts order by uid").fetchall()
        stamp=digest([canonical(body["messages"]),body["tools"],acct,self.prefix_reads])
        write_json(self.dst/"起点.json",stamp)
        if self.check:
            raise SystemExit(0)
        assert stamp==read_json(OUT/f"预检-{self.case}-离线-开/起点.json"), "与离线基准的起点不一致"

    async def send(self,request,body):
        sent=cloned_request(request,body)
        response=await self.target.handle_async_request(sent)
        response.request=sent
        await response.aread()
        response.raise_for_status()
        return response

    async def aclose(self):
        await self.target.aclose()


async def one(case,arm,dst,check):
    src=HISTORY/f"e{case}-开"
    os.environ.update(RETAILOPS_WIKI_MODE="目录",RETAILOPS_WIKI_DIR=str(src/"wiki"))
    meter=Prefix(case,arm,dst,check)
    trace=ecom.Shop.trace
    def observe(shop,name,args):
        meter.trace(shop,name,args)
        return trace(shop,name,args)
    with patch.object(ecom.Shop,"trace",observe):
        result=await ecom.episode(case,0,"button",dst,context_mode="C",transport=meter)
    seen=set(meter.prefix_reads)
    repeated=0
    for k in meter.executed:
        repeated+=k in seen
        seen.add(k)
    rows=[json.loads(l) for l in (dst/"用量.jsonl").read_text().splitlines()]
    write_json(dst/"私有续跑.json",meter.after)
    result.update(起点=read_json(dst/"起点.json"),续跑业务查询=len(meter.executed),同参数再查=repeated,
                  提醒=meter.reminded,读页=sum(len(r["选页"]) for r in rows),正文送达=sum(r["正文"] for r in rows),
                  请求=len(rows),用量=sum(r["用量"] for r in rows))
    write_json(dst/"结果.json",result)


def execute(job):
    case,arm=job
    subprocess.run([sys.executable,__file__,"one",str(case),arm],check=True)


if __name__=="__main__":
    setup()
    load_env()
    os.environ.update(RETAILOPS_CODEX_BIN=str(RUN/"cli-stable/node_modules/.bin/codex"),OPENAI_API_BASE="http://127.0.0.1:1/v1",
                      OPENAI_API_KEY=os.environ["CODEX_BRIDGE_TOKEN"])
    OUT.mkdir(exist_ok=True)
    write_json(OUT/"预算配置.json",LIMIT)
    if sys.argv[1] in ("one","check"):
        check=sys.argv[1]=="check"
        case,arm=int(sys.argv[2]),sys.argv[3]
        dst=OUT/(("预检-" if check else "")+f"{case}-{arm}-开")
        dst.mkdir()
        if check:
            asyncio.run(one(case,arm,dst,True))
        else:
            with gateway(dst):
                asyncio.run(one(case,arm,dst,False))
    else:
        arms=("旧","新") if sys.argv[1]=="pairs" else ("提醒",)
        with ThreadPoolExecutor(max_workers=3) as pool:
            list(pool.map(execute,[(c,a) for a in arms for c in CUT if not (OUT/f"{c}-{a}-开/结果.json").exists()]))
