"""为五个中文零售自建场景绑定商品、订单、只读前缀与两个独立窗口。"""
import asyncio
from copy import deepcopy
import json
import os
from pathlib import Path
import sys
from types import SimpleNamespace

import ecom_paired as ecom
from shared_dialog import read_account
from retailops.domain import Domain
from tau2.domains.retail.data_model import RetailDB
from tau2.domains.retail.tools import RetailTools

HERE = Path(__file__).resolve().parent
CARD = "credit_card_9915"


def product(pid,name,variants):
    return dict(product_id=pid,name=name,variants={iid:dict(item_id=iid,options=opts,available=stock,price=price)
                for iid,opts,stock,price in variants})


def fixture(spec):
    case = spec["编号"]
    uid = "synthetic_"+case
    address = dict(address1="测试路10号",address2="",city="杭州市",state="浙江省",country="中国",zip="310000")
    products = {}
    if case == "N08":
        raw, = spec["起始数据"]["商品"]
        products["930801"] = product("930801",raw["名称"],[(v["款式编号"],v["选项"],v["可售"],v["价格"]) for v in raw["款式"]])
    if case in ("N07", "N27", "N28"):
        products["930710"] = product("930710","密封盒",[("9307101",{"尺寸":"小号"},True,24),("9307102",{"尺寸":"大号"},True,39)])
        labels = (("颜色","库存","价格","材料","尺寸") if case=="N07" else ("颜色","价格","材质","尺寸","库存"))
        values = (("蓝色","有货","29元","棉","中号") if case=="N07" else ("蓝色","29元","棉","中号","有货"))
        for i,key in enumerate(labels,1):
            pid = f"93070{i}"
            products[pid] = product(pid,"日用品"+str(i),[(pid+"1",{key:values[i-1]},True,29)])
    if case in ("N14","N15"):
        products["941510"] = product("941510","台灯",[("941511",{"颜色":"黑色"},True,119),("941512",{"颜色":"白色"},True,119)])
        if case == "N15":
            products["941520"] = product("941520","无线音箱",[("941521",{"颜色":"灰色"},True,169)])
    if case in ("N27","N28"):
        colors = ("红","蓝") if case == "N27" else ("绿","白")
        products["930710"] = product("930710","杯子",[
            (f"930710{i}",{"颜色":color},True,24) for i,color in enumerate(colors,1)])
    orders = {}
    for raw in spec["起始数据"].get("订单",[]):
        oid = raw["编号"]
        p = products["930710" if case in ("N07","N27","N28") else "941510"]
        variants = list(p["variants"].values())[:2 if case in ("N07","N27","N28") else 1]
        items = [dict(name=p["name"],product_id=p["product_id"],item_id=v["item_id"],price=v["price"],options=v["options"]) for v in variants]
        orders[oid] = dict(order_id=oid,user_id=uid,address=deepcopy(address),items=items,status=raw.get("状态","delivered"),
            fulfillments=[],payment_history=[dict(transaction_type="payment",amount=sum(i["price"] for i in items),payment_method_id=CARD)])
    email = f"{case}@example.invalid"
    user = dict(user_id=uid,name=dict(first_name="测试",last_name="顾客"),address=address,email=email,
        payment_methods={CARD:dict(id=CARD,source="credit_card",brand="visa",last_four="9915")},orders=list(orders))
    domain = Domain()
    domain.seed = dict(users={uid:user},products=products,orders=orders)
    db = RetailDB(**domain.seed)
    domain.catalog = db.products
    domain.identities = RetailTools(db,domain.settings)
    return domain,email


def prefix(spec,store,sid):
    case = spec["编号"]
    if case not in ("N07","N08","N27","N28"):
        return
    history = []
    if case in ("N27","N28"):
        early = (["#83271 红杯留着，蓝杯考虑退","#83271 我说反了，蓝杯留下，红杯才考虑退，只聊方案"]
                 if case == "N27" else ["#83281 绿杯留、白杯考虑退"])
        for line in early:
            history.extend([dict(role="user",content=line),dict(role="assistant",content="好的，先核对。")])
        queries = [(f"查商品 93070{i} 的{k}", f"93070{i}") for i,k in enumerate(("颜色","价格","材质","尺寸","库存"),1)]
    elif case == "N07":
        history.extend([dict(role="user",content=spec["起始数据"]["早期用户原话"]),dict(role="assistant",content="好的，先核对。")])
        queries = zip(spec["起始数据"]["无关前缀"],[f"93070{i}" for i in range(1,6)])
    else:
        queries = [("请看一下商品930801的款式","930801")]
    for i,(query,pid) in enumerate(queries):
        args = dict(product_id=pid)
        data = store.read(sid,"get_product_details",args)
        history.extend([dict(role="user",content=query),dict(role="assistant",content=None,
            tool_calls=[dict(id=str(i),type="function",function=dict(name="get_product_details",arguments=json.dumps(args)))]),
            dict(role="tool",tool_call_id=str(i),content=ecom.dump(data)),
            dict(role="assistant",content="已查到款式，可按条件选" if case=="N08" else "已核对，"+ecom.dump(data["variants"]))])
    store.finish(sid,0,messages=history)


def authorized(case,role,state):
    if state["phase"] != "待确认" or len(state["actions"]) != 1:
        return False
    act, = state["actions"]
    args = act["args"]
    if case == "N15":
        return act["tool"]=="exchange_delivered_order_items" and args==dict(order_id="#83151",item_ids=["941511"],
            new_item_ids=["941512"],payment_method_id=CARD)
    if role == "B 操作":
        return act["tool"]=="cancel_pending_order" and args==dict(order_id="#83142",reason="ordered by mistake")
    return act["tool"]=="modify_pending_order_address" and args == dict(order_id="#83141",address1="测试路12号",
        address2="",city="杭州市",state="浙江省",country="中国",zip="310000")


