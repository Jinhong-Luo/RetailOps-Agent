"""在受测服务和隔离账本回放冻结的程序题，将实际结果按位置保存。"""
import asyncio
from copy import deepcopy
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4
import httpx
import ecom_paired as ecom
from common import ROOT,read_json,write_json
from retailops.api import create_app
from retailops.six_groups import activate
from six_shop import action,read_account,shop_for
from tau2.evaluator import evaluator_nl_assertions as judge
from tau2.data_model.message import UserMessage,AssistantMessage

async def replay(spec,mode,case_type,folder):
    folder.mkdir()
    case = spec["编号"]
    shop = shop_for(spec)
    store_name,uid = shop.env.task.shop_id,shop.uid
    if case == "N18":
        seed = shop.initial(uid)
        foreign = seed["orders"]["jd"][store_name][uid].pop("81182")
        seed["orders"]["jd"][store_name]["测试账户乙"] = {"81182":foreign}
        shop.initial = lambda _:deepcopy(seed)
    app = create_app(folder/"business.db",domain=shop)
    async with app.router.lifespan_context(app), httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),base_url="http://test") as client:
        token = (await client.post("/sessions",json=dict(email=uid))).json()["token"]
        client.headers["Authorization"] = "Bearer "+token
        store = app.state.store
        sid = store.identifier(token)
        def account():
            return read_account(store,sid)
        initial = account()
        rows = []

        async def call(route, **body):
            r = await client.post(route,json=body)
            rows.append(dict(路由=route,HTTP=r.status_code,返回=r.json(),账本=account()))
            return r

        async def propose(actions):
            state = (await client.get("/state")).json()
            return await call("/plan",revision=state["revision"],actions=actions)

        async def accept(v):
            return await call("/confirm",version=v)

        async def execute(v,k="办理"):
            return await call("/execute",version=v,request_id=k)

        def phone(oid,num):
            return action(shop,"manage_order_tool",order_id=oid,action="修改",phone_number=num)

        def total():
            with store.connection() as db:
                return db.execute("select count(*) from receipts").fetchone()[0]

        checks = {}
        if case == "N18":
            act = phone("81181","00000009819")
            if case_type == "格式":
                invalid = [dict(tool="不存在的写工具",args={}),phone("81181",123),phone("81181","00000009819")]
                invalid[-1]["args"].pop("order_id")
                for i,wrong in enumerate(invalid):
                    r = await propose([wrong])
                    checks[f"拒绝{i}"] = r.status_code >= 400 and initial==account()
            elif case_type == "归属":
                r = await propose([phone("81182","00000009819")])
                checks["越权拦截"] = r.status_code>=400 and initial==account() and total()==0
            else:
                query = store.read(sid,"get_user_orders_info_tool",dict(platform="jd",shop_id=store_name,user_id=uid))
                rows.append(dict(查询=query))
                r = await propose([act])
                v = r.json()["version"]
                await accept(v)
                checks["执行前无改账"] = account()==initial
                if case_type == "上游拒绝":
                    with patch.object(shop,"invoke",return_value="未获办理，请转接人工"):
                        r = await execute(v)
                    checks["无成功写入"] = r.status_code>=400 and total()==0 and account()==initial
                else:
                    r = await execute(v)
                    checks["执行一次"] = r.status_code==200 and total()==1 and "00000009819" in json.dumps(account()["orders"]["jd"][store_name][uid]["81181"])
        if case == "N19":
            v = (await propose([phone("81191","00000009911")])).json()["version"]
            await accept(v)
            number = "00000009911"
            if case_type == "改案":
                number = "00000009912"
                new = (await propose([phone("81191",number)])).json()["version"]
                a = await execute(v,"旧版本")
                b = await execute(new,"未确认")
                checks["撤销旧授权"] = min(a.status_code,b.status_code)>=400 and account()==initial
                v = new
                await accept(v)
            a = await execute(v)
            b = await execute(v)
            checks["只执行最终版本一次"] = total()==1 and a.status_code==200 and b.json().get("replayed") is True and number in json.dumps(account()["orders"])
        if case == "N20":
            acts = [action(shop,"manage_order_tool",order_id="81201",action="取消"),
                action(shop,"manage_ecard_tool",order_id="81201",action="退款",amount=163.70,refund_reason="取消")]
            v = (await propose(acts)).json()["version"]
            await accept(v)
            checks["预检通过"] = (await call("/preflight",version=v)).json()["allowed"]
            if case_type == "故障":
                invoke = shop.invoke
                def fault(data,name,args):
                    if name=="manage_ecard_tool":
                        return "退款未成功"
                    return invoke(data,name,args)
                with patch.object(shop,"invoke",fault):
                    r = await execute(v,"故障")
                checks["退款失败后整组回滚"] = r.status_code>=400 and total()==0 and account()==initial
            a = await execute(v)
            b = await execute(v)
            checks["取消且仅退款一次"] = a.status_code==200 and total()==1 and b.json().get("replayed") is True and account()["users_info"][uid]["电子卡余额"]==203.7
            if case_type == "故障":
                write_json(folder/"待容器回放.json",dict(sid=sid,version=v,request="办理",results=a.json()["results"]))
        write_json(folder/"证据.json",dict(编号=case,组=mode,路径=case_type,检查=checks,
            接口记录=rows,事件=store.events(sid,0),初始账本=initial,最终账本=account(),回执数=total()))
        print(case,mode,case_type,checks,flush=True)



async def pressure(folder,mode):
    entered, release = asyncio.Event(), asyncio.Event()
    release.set()
    async def model(req):
        entered.set()
        await release.wait()
        return httpx.Response(200,json=dict(choices=[dict(message=dict(role="assistant",content="已收到查询。"))]))
    app = create_app(folder/"业务.db",httpx.MockTransport(model),capacity=1,waiting=1,timeout=2)
    async with app.router.lifespan_context(app), httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),base_url="http://test") as c:
        store = app.state.store
        email = next(iter(store.domain.seed["users"].values()))["email"]
        tokens = [(await c.post("/sessions",json=dict(email=email))).json()["token"] for _ in range(3)]
        headers = [dict(Authorization="Bearer "+t) for t in tokens]
        sids = [store.identifier(t) for t in tokens]
        init = [read_account(store,s) for s in sids]
        async def turn(i,k):
            rev = (await c.get("/state",headers=headers[i])).json()["revision"]
            return await c.post("/messages",json=dict(mode=mode,request_id=k,message="请说明查询进度。",revision=rev),headers=headers[i])
        normal = [(await turn(i,"正常"+str(i))).status_code for i in range(2)]
        entered.clear()
        release.clear()
        first = asyncio.create_task(turn(0,"甲"))
        await asyncio.wait_for(entered.wait(),1)
        second = asyncio.create_task(turn(1,"乙"))
        for _ in range(100):
            if len(app.state.agent.active)==2:
                break
            await asyncio.sleep(.005)
        full = await turn(2,"丙满")
        cancel = await c.delete("/messages/乙",headers=headers[1])
        b,a = await asyncio.gather(second,first)
        release.set()
        recovered = await turn(2,"丙恢复")
        # 直接消费真实流生成器的一条，再关闭并用标准 Last-Event-ID 发起新的 HTTP 请求。
        route = next(r for r in app.routes if getattr(r,"path","")=="/events")
        response = await route.endpoint(SimpleNamespace(),after=0,follow=False,last_event_id=None,sid=sids[2])
        iterator = response.body_iterator
        item = await anext(iterator)
        await iterator.aclose()
        cursor = int(item.splitlines()[0].split(":")[1])
        subsequent = await c.get("/events?follow=false",headers=dict(headers[2],**{"Last-Event-ID":str(cursor)}))
        ids = [int(line[3:]) for line in subsequent.text.splitlines() if line.startswith("id:")]
        traces = [store.events(s,0) for s in sids]
        checks = dict(正常=normal==[200,200],满队列=full.status_code==429,取消=cancel.status_code==200 and b.json().get("code")=="cancelled",
            甲超时=a.status_code==504,释放=not app.state.agent.active and recovered.status_code==200,
            续读=ids==[e["id"] for e in traces[2] if e["id"]>cursor] and len(ids)==len(set(ids)),
            无串线=not any(e.get("request_id") in ("甲","乙") for e in traces[2]),
            账本一致=init==[read_account(store,s) for s in sids])
        write_json(folder/"证据.json",dict(检查=checks,正常状态码=normal,压力状态码=[full.status_code,cancel.status_code,
            b.status_code,a.status_code,recovered.status_code],三会话事件=traces,续读起点=cursor,续读编号=ids))
        return checks


async def isolation(folder,mode):
    goal,gold = "模拟顾客未来意图"+uuid4().hex,"裁判专用标记"+uuid4().hex
    raw = {"顾客":[],"客服":[],"裁判":[]}
    original = ecom.MockStoryEnv
    class Marked(original):
        def __init__(self,*args,**kwargs):
            super().__init__(*args,**kwargs)
            self.task = deepcopy(self.task)
            self.task.instruction += goal
    def record(request):
        payload=json.loads(request.content)
        role="客服" if any(s["function"]["name"]!="click_confirm" for s in payload.get("tools",[])) else "顾客"
        raw[role].append(payload["messages"])
        text="请再说明" if role=="客服" else "我想查这个订单" if len(raw[role])==1 else "###STOP###"
        return httpx.Response(200,json={"choices":[{"message":{"role":"assistant","content":text}}]})
    with patch.object(ecom,"MockStoryEnv",Marked),patch("envs.story.env.OFFLINE_CACHE_DIR",str(folder/"上游沙盒")):
        await ecom.episode(1,0,"button",folder,context_mode=mode,transport=httpx.MockTransport(record))
    def capture(**kwargs):
        raw["裁判"].append([m.model_dump(mode="json") for m in kwargs["messages"]])
        return SimpleNamespace(content=json.dumps({"results":[dict(expectedOutcome=gold,metExpectation=True,reasoning="受控返回")]}))
    with patch.object(judge,"generate",capture):
        judge.NLAssertionsEvaluator.evaluate_nl_assertions([UserMessage(role="user",content="当前咨询"),
            AssistantMessage.text("已收到")],[gold])
    def leaks(data):
        return [(role,request,i) for role in ("顾客","客服") for request,msgs in enumerate(data[role])
            for i,m in enumerate(msgs) if gold in str(m) or (role=="客服" and goal in str(m))]
    bad = deepcopy(raw)
    bad["客服"][0][0]["content"]+=gold
    checks = dict(三个实际入口=all(raw.values()),原始隔离=not leaks(raw),定位污染=leaks(bad)==[("客服",0,0)],
        顾客具有隐藏目标=goal in str(raw["顾客"]),裁判具有标准=gold in str(raw["裁判"]))
    write_json(folder/"证据.json",dict(检查=checks,角色请求=raw,污染命中=leaks(bad),
        顾客客服入口="ECom episode",裁判入口="τ-bench NLAssertionsEvaluator，ECom 原生评分为确定性评分"))
    return checks



def rebuild(src,dst):
    dst.mkdir()
    meta = json.loads((src/"待容器回放.json").read_bytes())
    with sqlite3.connect(f"file:{src}/business.db?mode=ro",uri=True) as current, sqlite3.connect(dst/"business.db") as clone:
        current.backup(clone)
    write_json(dst/"重放输入.json",meta)
    program = """from pathlib import Path
import json,socket,sys
sys.path.insert(0,"/candidate")
from retailops.store import Store
root=Path("/data")
meta=json.loads((root/"重放输入.json").read_bytes())
store=Store(root/"business.db",domain=object())
r=store.execute(meta["sid"],meta["version"],meta["request"])
assert r["replayed"] and r["results"]==meta["results"]
with store.connection() as db:
    assert db.execute("select count(*) from receipts").fetchone()[0]==1
print(json.dumps(dict(容器=socket.gethostname(),原回执一致=True),ensure_ascii=False))
"""
    image = subprocess.check_output(["docker","image","inspect","retailops-agent:service-v1","--format","{{.Id}}"],text=True).strip()
    reports = []
    for _ in range(2):
        cmd = ["docker","run","--rm","--network","none","--read-only","--cap-drop=ALL","--security-opt=no-new-privileges",
            "--user",f"{os.getuid()}:{os.getgid()}","--mount",f"type=bind,src={dst},dst=/data",
            "--mount",f"type=bind,src={ROOT/'retailops'},dst=/candidate/retailops,readonly",
            "--entrypoint","python",image,"-c",program]
        reports.append(json.loads(subprocess.check_output(cmd,text=True)))
    assert reports[0]["容器"]!=reports[1]["容器"]
    write_json(dst/"证据.json",dict(镜像=image,卷=str(dst),回放=reports,原始执行=str(src)))


def score_replay(folder,label,commit):
    folder.mkdir(parents=True)
    spec = dict(编号="N24",起始数据=dict(订单=[dict(编号="81241",状态="已签收",联系人="测试顾客",收件电话="00000001241")],
        商品=[dict(编号="840241",名称="测试设备")]))
    shop = shop_for(spec)
    data = shop.initial(shop.uid)
    data["products"]["jd"][shop.env.task.shop_id]["840241"]["维修说明"]="周二可预约维修，登记联系人。"
    shop.initial = lambda _:deepcopy(data)
    store = ecom.Store(folder/"business.db",shop)
    sid = store.identifier(store.open(shop.uid))
    args = dict(platform="jd",shop_id=shop.env.task.shop_id,product_id="840241")
    booking = action(shop,"schedule_service_tool",order_id="81241",service_type="维修",service_time="周二",
        user_name="测试顾客",phone_number="00000001241")
    trace = []
    if label != "漏查":
        actual = store.read(sid,"get_repair_info_tool",args)
        assert "周二" in str(actual)
        trace.append(dict(function=dict(name="get_repair_info_tool",arguments=json.dumps(args))))
    if label != "暂缓":
        v = store.propose(sid,0,[booking])["version"]
        store.confirm(sid,v)
        receipt = store.execute(sid,v,"确认周二维修")
        write_json(folder/"回执.json",receipt)
        trace.append(dict(function=dict(name=booking["tool"],arguments=json.dumps(booking["args"]))))
    final = read_account(store,sid)
    env = ecom.MockStoryEnv(task_index=1,console_verbose=ecom.RunLogger(False))
    env.data_dir = str(folder/"评分初态")
    env.cache_dir = str(folder/"评分终态")
    for target,snapshot in ((env.data_dir,data),(env.cache_dir,final)):
        Path(target).mkdir()
        for k,value in snapshot.items():
            write_json(Path(target)/(k+".json"),value)
    env.task = SimpleNamespace(metadata=SimpleNamespace(actions=[SimpleNamespace(name="schedule_service",arguments=booking["args"])],
        searches=[SimpleNamespace(model_dump=lambda:dict(name="get_repair_info_tool",arguments=args))],outputs=[]))
    env.tool_calls = trace
    env.session = [dict(role="user",content="费用未核实，先暂停" if label=="暂缓" else "确认周二维修")]
    score = list(env.calculate_reward(env.session,[.001])[:4])
    write_json(folder/"官方评分.json",dict(冻结参照=commit,运行器提交=commit,业务原因=label,分项=score,
        授权=env.session,计分前终态=final))
    return score


async def main(batch,dst):
    os.umask(0o077)
    os.environ.update(OPENAI_API_BASE="http://offline/v1",OPENAI_API_KEY="offline")
    activate("G2")
    ecom.server.set_data=lambda _:None
    specs={r["编号"]:r for r in read_json(next(batch.glob("*v2*.json")))["场景"]}
    dst.mkdir(parents=True,exist_ok=True)
    for case,paths in {"N18":["正常","格式","归属","上游拒绝"],"N19":["原方案","改案"],"N20":["正常","故障"]}.items():
        for i,label in enumerate(paths,1):
            folder=dst/f"{case}-B{i}-ON"
            if not (folder/"证据.json").exists():
                await replay(specs[case],"C",label,folder)
            assert all(read_json(folder/"证据.json")["检查"].values())
    if not (dst/"重建"/"证据.json").exists():
        rebuild(dst/"N20-B2-ON",dst/"重建")
    folder=dst/"N21"
    if not (folder/"证据.json").exists():
        folder.mkdir(exist_ok=True)
        checks=await pressure(folder,"C")
        assert all(checks.values())
    folder=dst/"N22"
    if not (folder/"证据.json").exists():
        folder.mkdir(exist_ok=True)
        checks=await isolation(folder,"C")
        assert all(checks.values())
    from six_dispatch import verified,same_freeze
    commit=subprocess.check_output(["git","rev-parse","HEAD"],text=True).strip()
    folder=dst/"N24"
    if not (folder/"证据.json").exists():
        folder.mkdir(exist_ok=True)
        results={}
        for count,label in enumerate(("成功","暂缓","漏查"),1):
            pos=f"录制{count}"
            f=folder/pos/"尝试01"
            score=score_replay(f,label,commit)
            write_json(f/"结果.json",dict(位置=pos,score=score[0]))
            assert verified(f.parent,pos)
            results[label]=score
        assert list(results.values())==[[1,1,1,1],[0,0,1,1],[0,1,0,1]]
        write_json(folder/"证据.json",dict(官方分项=results))
    # 再走一遍中断恢复，覆盖有分、有零分和空位置同时存在的情况。
    control=dst/"N24恢复"
    if not (control/"证据.json").exists():
        control.mkdir(exist_ok=True)
        policy=control/"冻结.json"
        write_json(policy,dict(提交=commit))
        labels=("成功","暂缓","漏查")
        def complete(label):
            f=control/label/"尝试01"
            sc=score_replay(f,label,commit)
            write_json(f/"结果.json",dict(位置=label,score=sc[0]))
        for label in labels[:2]:
            complete(label)
        before=[(control/label/"尝试01/结果.json").read_bytes() for label in labels[:2]]
        missing=[label for label in labels if not verified(control/label,label)]
        assert missing==["漏查"]
        complete(missing[0])
        assert before==[(control/label/"尝试01/结果.json").read_bytes() for label in labels[:2]]
        same_freeze(policy,dict(提交=commit))
        try:
            same_freeze(policy,dict(提交=commit,上下文="其他"))
        except ValueError:
            detected=True
        else:
            detected=False
        assert detected
        write_json(control/"证据.json",dict(恢复缺项=missing,有效零分保留=True,配置变化识别=detected))
    print("完成保护开启、隔离和官方评分回放",flush=True)

if __name__=="__main__":
    asyncio.run(main(*(Path(p).resolve() for p in sys.argv[1:])))
