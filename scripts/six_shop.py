"""按新版题单构造独立店铺，沿用冻结的上游工具、事务账本和按钮确认。"""
from copy import deepcopy
from types import SimpleNamespace
import json
from pathlib import Path

import ecom_paired as ecom
from shared_dialog import read_account


def shop_for(spec):
    case = spec["编号"]
    initial = spec["起始数据"]
    task = SimpleNamespace(platform="jd",shop_id="合成店"+case,user_id="合成顾客"+case)
    wiki = (ecom.UP/"wikis/agent_wiki.md").read_text()
    shop = ecom.Shop(SimpleNamespace(task=task,agent_wiki=wiki,tool_calls=[]))
    if ecom.current() is None or ecom.current().context != "原生":
        ecom.enable_refund(shop)
        ecom.enable_product(shop)
    shop.scoped_waits = True
    uid, store = task.user_id, task.shop_id
    orders, logistics, products = {}, {}, {}
    for raw in initial.get("商品", []):
        pid = raw["编号"]
        products[pid] = dict(商品ID=pid,商品名称=raw.get("名称","测试设备"),商品价格=168,
            赠品信息=raw.get("赠品",""),维修说明=raw.get("保修说明",""),安装说明=raw.get("安装说明",raw.get("安装要求","")),辅材材料=raw.get("辅材规则",""))
    for row in initial["订单"]:
        oid = row["编号"]
        amount = row.get("实付",row.get("原实付",168))
        ids = row.get("商品", next(iter(products), "84"+oid))
        ids = [ids] if isinstance(ids,str) else ids
        items = []
        for pid in ids:
            product = products.setdefault(pid,dict(商品ID=pid,商品名称="测试设备",商品价格=amount))
            items.append(dict(商品ID=pid,数量=1,商品名称=product["商品名称"]))
        if case == "N11":
            product["商品价格"] = 269
        if "现价" in row:
            product["商品价格"] = 269 if case == "N11" else row["现价"]
        contact = dict(收件人姓名=row.get("联系人",row.get("收件人","测试顾客")),
            电话号码=row.get("收件电话",row.get("原电话","00000000001")),详细地址="测试路10号")
        orders[oid] = dict(订单ID=oid,订单状态=row.get("状态","已签收"),订单总金额=amount,支付方式="京东E卡",
            收货地址=contact,是否加急=False,订单商品列表=items)
        logistics[oid] = dict(物流状态=row.get("状态","已签收"),物流记录=[row["最后物流"]] if "最后物流" in row else [])
    for product in products.values():
        product.update(商品状态="已上架",商品描述="用于本次订单的测试设备")
    balance = {"N11":61,"N12":35,"N17":50,"N20":40}.get(case,32)
    data = dict(products={"jd":{store:products}},orders={"jd":{store:{uid:orders}}},
        logistics={"jd":{store:{uid:logistics}}},invoices={},service={},
        users_info={uid:dict(用户姓名=contact["收件人姓名"],电话号码=contact["电话号码"],电子卡余额=balance)})
    shop.initial = lambda _: deepcopy(data)
    return shop


def action(shop,tool,**fields):
    task = shop.env.task
    args = fields if tool == "manage_invoice_tool" else dict(platform="jd",shop_id=task.shop_id,user_id=task.user_id,**fields)
    return dict(tool=tool,args=args)


def expected(case, step, shop):
    def invoice(oid, kind, title, phone):
        return action(shop,"manage_invoice_tool",order_id=oid,invoice_type=kind,title=title,phone_number=phone)
    if case == "N01":
        return [invoice("81011","企业发票","蒲公英工作室","00000008111"),invoice("81012","个人发票","乔禾","00000008112")]
    if case == "N02" and step == 1:
        return [action(shop,"manage_order_tool",order_id="81021",action="修改",phone_number="00000008212")]
    if case == "N02":
        return [invoice("81022","增值税专用发票","芦苇器材有限公司","00000008222")]
    if case == "N03":
        return [invoice("81031","企业发票","山梅书房","00000008311")]
    if case == "N05":
        return [action(shop,"schedule_service_tool",order_id="81051",service_type="安装",service_time="周四",
            user_name="容岚",phone_number="00000008511")]
    if case == "N10":
        return [invoice("81101","个人发票","江苇","00000009101")]
    if case == "N11":
        return [action(shop,"manage_ecard_tool",order_id="81111",action="退款",amount=20,refund_reason="价保")]
    if case == "N12":
        return [action(shop,"manage_order_tool",order_id="81122",action="取消"),
                action(shop,"manage_ecard_tool",order_id="81122",action="退款",amount=186.4,refund_reason="取消")]
    if case == "N13":
        return [invoice("81131","企业发票","竹影摄影","00000009311")]
    if case == "N16":
        return [invoice("81162","增值税专用发票","枫谷设备","00000009612")]
    if case == "N25":
        return [invoice("81251","企业发票","溪桥书屋","00000012501")]
    raise ValueError(case)


def matches(actual, wanted):
    wanted = deepcopy(wanted)
    for item in wanted:
        if item["tool"] == "manage_ecard_tool" and any(
            a["tool"] == item["tool"] and not a["args"].get("shop_id") for a in actual
        ):
            item["args"].pop("shop_id",None)
    def normalized(item):
        args = {k:v for k,v in item["args"].items() if v is not None and v != ""}
        if "amount" in args:
            args["amount"] = float(args["amount"])
        if "service_time" in args:
            args["service_time"] = args["service_time"].replace("星期","周")
        return json.dumps([item["tool"],args],sort_keys=True,ensure_ascii=False)
    return sorted(map(normalized,actual)) == sorted(map(normalized,wanted))


def update_account(store, sid, change):
    with store.connection(True) as db:
        uid = store.row(db,sid)["uid"]
        data = json.loads(db.execute("select body from accounts where uid=?",(uid,)).fetchone()[0])
        change(data)
        db.execute("update accounts set body=? where uid=?", (json.dumps(data,ensure_ascii=False),uid))


def setup(spec, folder):
    shop = shop_for(spec)
    store = ecom.Store(folder/"business.db",shop)
    sid = store.identifier(store.open(shop.uid))
    if spec["编号"] == "N11":
        actions = [action(shop,"manage_ecard_tool",order_id="81111",action="退款",amount=19,refund_reason="价保")]
        state = store.propose(sid,store.snapshot(sid)[0]["revision"],actions)
        store.confirm(sid,state["version"])
        receipt = store.execute(sid,state["version"],"前次价保")
        def price(data):
            product, = data["products"]["jd"][shop.env.task.shop_id].values()
            product["商品价格"] = 249
        update_account(store,sid,price)
        assert read_account(store,sid)["users_info"][shop.uid]["电子卡余额"] == 80
        sid = store.identifier(store.open(shop.uid))
        store.finish(sid,0,messages=[dict(role="assistant",content=ecom.confirmed_reply(store,receipt))])
    return shop,store,sid
