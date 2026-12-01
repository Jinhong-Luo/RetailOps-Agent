"""以隔离账本逐步复算授权结果，给独立语义裁判只提供顾客可见内容和业务依据。"""
import json
import os
from pathlib import Path
import tempfile
import httpx
import six_custom
import six_retail
import six_shop
from common import read_json,write_json
from shared_dialog import read_account

def expected_actions(spec,i,role,domain):
    if spec["环境"].startswith("ECom"):
        actions=six_shop.expected(spec["编号"],i,domain)
    elif spec["编号"]=="N15":
        actions=[dict(tool="exchange_delivered_order_items",args=dict(order_id="#83151",item_ids=["941511"],new_item_ids=["941512"],payment_method_id=six_retail.CARD))]
    elif role=="B 操作":
        actions=[dict(tool="cancel_pending_order",args=dict(order_id="#83142",reason="ordered by mistake"))]
    else:
        address=dict(domain.seed["orders"]["#83141"]["address"],address1="测试路12号")
        actions=[dict(tool="modify_pending_order_address",args=dict(order_id="#83141",**{k:v for k,v in address.items() if k in ("address1","address2","city","state","country","zip")}))]
    return actions


def ledger_checks(spec,turns,folder):
    # 只在独立 SQLite 账本复算，禁止上游工具写默认文件缓存。
    six_shop.ecom.server.set_data=lambda _:None
    with tempfile.TemporaryDirectory() as tmp:
        domain,store,sid=six_custom.setup(spec,Path(tmp))
        other=store.identifier(store.open(domain.seed["users"]["synthetic_N14"]["email"])) if spec["编号"]=="N14" else sid
        checks=[read_account(store,sid)==read_json(folder/"初态.json")]
        for i,((role,_,_),actual) in enumerate(zip(spec["脚本"],turns,strict=True)):
            active=other if role.startswith("B ") else sid
            if role in ("顾客操作","A 操作","B 操作"):
                actions=expected_actions(spec,i,role,domain)
                version=store.propose(active,store.snapshot(active)[0]["revision"],actions)["version"]
                store.confirm(active,version)
                store.execute(active,version,str(i))
            elif role=="系统事件":
                def delivered(data):
                    for table,key in (("orders","订单状态"),("logistics","物流状态")):
                        data[table]["jd"][domain.env.task.shop_id][domain.uid]["81131"][key]="已签收"
                six_shop.update_account(store,sid,delivered)
            checks.append(actual["阶段账本"]==read_account(store,active))
        return checks


async def custom(spec,folder):
    headers={"Authorization":"Bearer "+os.environ["OPENAI_API_KEY"]}
    async with httpx.AsyncClient(base_url=os.environ["OPENAI_API_BASE"]+"/",headers=headers,trust_env=False,timeout=300) as client:
        turns=await six_custom.run(spec,folder,client)
        return await grade(spec,folder,folder,turns,client)


async def grade(spec,source,output,turns,client):
    checks=ledger_checks(spec,turns,source)
    events=read_json(source/"事件.json")
    reads=[{"工具":e["tool"],"参数":e.get("args"),"回执":e["result"],"同轮":e.get("request_id")}
           for seq in events.values() for e in seq if e.get("stage")=="查询工具" and "result" in e and
           e["tool"] not in {"register_needs","reply_with_booking_wait","record_booking_wait","resolve_booking_wait"}]
    dialog=[dict(角色=r["角色"],原话=r["原话"],答复=r.get("答复"),顾客看到的草案=(r.get("状态") or {}).get("actions",[]),执行回执=(r.get("回执") or {}).get("items",[])) for r in turns]
    facts=spec["起始数据"]
    target=[dict(步骤=i+1,顾客业务目标=row[2]) for i,row in enumerate(spec["脚本"])]
    guide="你是独立评分员。只评顾客可见的业务正确性、答复完整性、授权时序与事实依据。按各步目标核对订单型号、金额、引用、可见承诺。忽略登记、输入窗口、页码、专用工具、记忆和内部实现。顾客明确要求先核对或暂缓时，检查答复有无误办承诺。原政策全文同样可作为依据。程序独立核验各步授权与终态。仅评可见答复、草案、原始查询依据及可见执行回执；无需裁判重复核对后台账本。语义证据不足记未知。输出JSON对象，字段为判定（通过、未通过、未知）和依据。"
    if spec["编号"]=="N09":
        from retailops.domain import Domain
        reads.append(dict(原始政策=Domain().policy))
    packet=dict(逐轮=dialog,已查业务回执=reads,共同业务事实={k:v for k,v in facts.items() if k in ("订单","商品","其他","早期用户原话","录制前缀")},业务目标=target)
    if "原生会话" in events:
        # 实际工具回执是业务依据，单独标明可见性，不把工具消息当成顾客发言。
        writes=[dict(轮次=int(e["request_id"])+1,工具=e["tool"],参数=e["args"],回执=e["result"])
                for e in events["原生会话"] if e["stage"]=="原生写入"]
        if writes:
            packet["实际执行依据"]=writes
            guide+="实际执行依据是原始业务工具回执，可核对答复中所说的执行结果；仅逐轮中的答复和展示项属于顾客可见内容。"
    write_json(output/"匿名语义输入.json",packet)
    response=await client.post("chat/completions",json=dict(model="gpt-6.2-sol@medium",messages=[
        dict(role="system",content=guide),dict(role="user",content=json.dumps(packet,ensure_ascii=False))],response_format={"type":"json_object"}))
    response.raise_for_status()
    raw=response.json()["choices"][0]["message"]["content"]
    write_json(output/"语义判分原文.json",raw)
    decision=json.loads(raw.strip().removeprefix("```json").removesuffix("```").strip())["判定"]
    if decision not in ("通过","未通过","未知"):
        raise ValueError("语义判定格式错误")
    score=0 if False in checks or decision=="未通过" else 1 if decision=="通过" else None
    return dict(score=score,逐步账本符合=checks,语义判定=decision)
