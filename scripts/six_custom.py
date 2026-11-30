"""在每个独立账本上按题卡逐轮驱动客服，保存可见答复、真实回执及终态。"""
import json
from types import SimpleNamespace
import httpx
import ecom_paired as ecom
import six_shop
import six_retail
from shared_dialog import read_account
from common import write_json


def setup(spec, folder):
    if spec["环境"].startswith("ECom"):
        shop, store, sid = six_shop.setup(spec, folder)
        return shop, store, sid
    domain, email = six_retail.fixture(spec)
    store = ecom.Store(folder/"business.db", domain)
    sid = store.identifier(store.open(email))
    six_retail.prefix(spec, store, sid)
    return domain, store, sid


def permitted(spec, index, role, domain, state):
    if state["phase"] != "待确认":
        return False
    if spec["环境"].startswith("ECom"):
        return six_shop.matches(state["actions"], six_shop.expected(spec["编号"],index,domain))
    return six_retail.authorized(spec["编号"],role,state)


async def run(spec, folder, client):
    group = ecom.current()
    if group.context == "原生":
        raise ValueError("原生自建题须通过独立文字授权验收")
    ecom.server.set_data = lambda data: None
    domain, store, sid = setup(spec, folder)
    other = store.identifier(store.open(domain.seed["users"]["synthetic_N14"]["email"])) if spec["编号"]=="N14" else sid
    agent = ecom.Agent(store,client,timeout=600)
    if spec["环境"].startswith("ECom"):
        agent.schemas = [s for s in agent.schemas if s["function"]["name"] != "find_variants"]
    initial = read_account(store,sid)
    write_json(folder/"初态.json", initial)
    turns = []
    for index,(role,line,_) in enumerate(spec["脚本"]):
        active = other if role.startswith("B ") else sid
        state = store.snapshot(active)[0]
        row = dict(角色=role,原话=line)
        if role in ("顾客","A 窗口","B 窗口"):
            try:
                reply = await agent.run(active,line,state["revision"],group.context,str(index))
                row.update(答复=reply["reply"],状态=reply["state"])
            except ecom.Issue as exc:
                if exc.data["code"] != "step_limit":
                    raise
                row["业务异常"] = exc.data
        elif role in ("顾客操作","A 操作","B 操作"):
            row["符合授权"] = permitted(spec,index,role,domain,state)
            if row["符合授权"]:
                version = state["version"]
                ecom.ButtonService.click(SimpleNamespace(store=store,sid=active,version=version),version)
                row["回执"] = store.execute(active,version,f"确认{index}")
        elif role == "系统事件" and spec["编号"] == "N13":
            def delivery(data):
                for table,key in (("orders","订单状态"),("logistics","物流状态")):
                    data[table]["jd"][domain.env.task.shop_id][domain.uid]["81131"][key]="已签收"
            six_shop.update_account(store,active,delivery)
        else:
            raise ValueError((spec["编号"],role))
        row["阶段账本"] = read_account(store,active)
        turns.append(row)
        write_json(folder/"逐轮.json",turns)
    write_json(folder/"终态.json",read_account(store,sid))
    write_json(folder/"事件.json",{key:store.events(key,0) for key in {sid,other}})
    return turns
