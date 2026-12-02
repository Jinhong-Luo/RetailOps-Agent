"""按题集解析冻结证据；公开精选只导出核准的字段与去标识文本。"""

import json
import re
from collections import Counter

CASES = {
    "N13": "签收后撤回催件，改开企业发票",
    "N02": "同轮咨询与多需求拆解",
    "N05": "预约钟点等待与重新授权恢复",
    "N29": "同型号两类商品资料查询",
    "tau-32": "多订单退换货与政策检索",
    "ecom-21": "物流时间核验与合理暂缓",
}
PUBLIC_ARGS = {
    "tool",
    "operation",
    "action",
    "order_id",
    "item_ids",
    "new_item_ids",
    "product_id",
    "amount",
    "quantity",
    "version",
    "service_type",
    "invoice_type",
    "service_time",
    "refund_reason",
    "payment_method_id",
    "phase",
    "reason",
    "status",
    "user_id",
    "shop_id",
}


def unpack(value):
    if isinstance(value, str) and value.startswith(("{", "[")):
        try:
            return json.loads(value)
        except ValueError:
            pass
    return value


def replay(record, cost):
    turns, events, queries, final = [], [], [dict(q) for q in cost["查询流水"]], []
    pending = None
    for eid, kind, value in record["evidence"]:
        if kind == "顾客交互或环境事件":
            turn = {
                k: value[k]
                for k in (
                    "角色",
                    "原话",
                    "答复",
                    "展示方案",
                    "轮次",
                    "回执",
                    "本轮账本变更",
                )
                if k in value
            }
            turns.append(dict(turn, eid=eid))
        elif kind == "顾客原话":
            turn = {
                "轮次": sum("原话" in t for t in turns) + 1,
                "原话": value,
                "eid": eid,
            }
            confirm_match = re.search(r"(?:已点击)?确认第\s*(\d+)\s*版", value)
            if confirm_match:
                turn["确认版本"] = int(confirm_match[1])
            turns.append(turn)
        elif kind == "客服可见答复":
            if not turns or "答复" in turns[-1]:
                turns.append({"轮次": 0, "eid": eid})
            turn = turns[-1]
            turn["答复"] = value
            version = re.search(r"第\s*(\d+)\s*版", value)
            if version:
                actions = pending
                bracket = value.find("[{")
                if bracket >= 0:
                    try:
                        actions, _ = json.JSONDecoder().raw_decode(value[bracket:])
                    except ValueError:
                        pass
                if actions:
                    turn["展示方案"] = {
                        "version": int(version[1]),
                        "phase": "待确认",
                        "actions": actions,
                    }
            pending = None
        elif kind == "按时序的工具请求":
            args = value["参数"]
            if args.get("operation") == "propose_plan":
                pending = unpack(args.get("arguments", {})).get("actions")
            events.append(
                dict(
                    stage=value["工具"],
                    args=args,
                    eid=eid,
                    origin="顾客" if value["调用者"] == "user" else "模型",
                    事件轮序=turns[-1]["轮次"] if turns else None,
                )
            )
        elif kind == "按时序的工具回执" and events:
            events[-1]["回执"] = value
        elif kind == "客服单次交互顺序":
            for tool in value.get("返回工具", []):
                args = tool.get("参数", {})
                if tool.get("工具") == "propose_plan" and args.get("actions"):
                    # ECom 把交互序列另存，按同一动作涉及的订单和版本回复定位。
                    ids = [
                        str(a["args"]["order_id"])
                        for a in args["actions"]
                        if "order_id" in a["args"]
                    ]
                    for t in turns:
                        reply = t.get("答复", "")
                        version = re.search(r"第\s*(\d+)\s*版", reply)
                        if (
                            version
                            and ids
                            and all(i in reply for i in ids)
                            and not t.get("展示方案")
                        ):
                            t["展示方案"] = {
                                "version": int(version[1]),
                                "phase": "待确认",
                                "actions": args["actions"],
                            }
                            break
        elif kind == "服务实际事件":
            events.append(dict(value, eid=eid))
        elif kind in (
            "实际发生的账本变更",
            "冻结模拟器内独立重放的账本差异",
            "与参考终态的具体差异",
            "确定性终态比对",
        ):
            final.append([kind, value])
    return dict(
        turns=turns,
        events=events,
        queries=queries,
        final=final,
        tools=cost["工具实际触发"],
        metrics=cost["指标"],
    )


def packed_replay(record, cost):
    """分片只存一份大回包，回放字段用证据编号引用原件。"""
    track = replay(record, cost)
    indices = {}

    def key(value):
        return json.dumps(value, ensure_ascii=False, separators=(",", ":"))

    for eid, _, value in record["evidence"]:
        for field, obj in [
            (None, value),
            *((value.items()) if isinstance(value, dict) else []),
        ]:
            if isinstance(obj, (str, list, dict)):
                encoded = key(obj)
                if len(encoded) > 70:
                    indices[encoded] = [eid, field]

    def pack(obj):
        if isinstance(obj, (str, list, dict)):
            ref = indices.get(key(obj))
            if ref:
                return {"$ref": ref}
        if isinstance(obj, list):
            return [pack(v) for v in obj]
        if isinstance(obj, dict):
            return {k: pack(v) for k, v in obj.items()}
        return obj

    return pack(track)


class Aliases:
    """同一道题的两个组共用别名。结构化工具输出只保留专门投影的字段。"""

    def __init__(self, synthetic=False):
        self.synthetic = synthetic
        self.values = {}
        self.counts = Counter()

    def add(self, value, label):
        if isinstance(value, str) and value and value not in self.values:
            self.counts[label] += 1
            self.values[value] = f"〔{label}{self.counts[label]}〕"
        return self.values.get(value) if isinstance(value, str) else None

    def scan(self, obj):
        obj = unpack(obj)
        if isinstance(obj, list):
            for v in obj:
                self.scan(v)
        elif isinstance(obj, dict):
            for k, v in obj.items():
                if isinstance(v, str) and len(v) > 1:
                    for pattern, label in [
                        (
                            r"详细地址|address[12]?$|省份|城市|区县|地区|^city$|^zip$",
                            "地址",
                        ),
                        (r"电话|手机|phone", "电话"),
                        (r"姓名|联系人|^user_name$", "顾客"),
                        (r"用户ID|user_id|shop_id|店铺ID", "账户"),
                        (r"订单ID|order_id", "订单"),
                        (r"payment_method_id", "支付渠道"),
                    ]:
                        if re.search(pattern, k, re.I) and not (
                            self.synthetic
                            and (
                                v.startswith(("合成店", "合成顾客"))
                                or (label == "订单" and re.fullmatch(r"\d{5}", v))
                                or (label == "电话" and re.fullmatch(r"0000\d+", v))
                            )
                        ):
                            self.add(v, label)
                            break
                self.scan(v)
            if "last_name" in obj and "first_name" in obj:
                self.add(obj["last_name"] + obj["first_name"], "顾客")
                self.add(obj["last_name"] + "女士", "顾客")

    def text(self, s):
        for value in sorted(self.values, key=len, reverse=True):
            s = s.replace(value, self.values[value])
        # 自由对话可能提到尚未提交给工具的新地址、运单和尾号。
        patterns = [
            (r"[\u4e00-\u9fff]{2,12}府\d+栋[A-Z]座\d+单元\d+", "地址"),
            (
                r"(?:中国)?[\u4e00-\u9fff]{2,4}省[\u4e00-\u9fff]{2,5}市[\u4e00-\u9fff]{2,5}区",
                "地区",
            ),
            (r"[\u4e00-\u9fff]{2,8}(?:中转站|分拣站)", "站点"),
            (r"(?i)cnjd[^\s，。、“”\"/]+|[\w.+-]+@[\w.-]+", "账户"),
            (r"(?i)(?:#?W|JD|gift_card_|credit_card_)\d{4,}", "编号"),
            (r"尾号\s*\d{4}", "支付尾号"),
            (r"(?<!\d)1[3-9]\d{9}(?!\d)", "电话"),
        ]
        if self.synthetic:
            patterns.append((r"(?<![0-9])(?!0000)\d{8,}", "编号"))
        else:
            patterns.append((r"\d{6,}", "编号"))
        for pattern, label in patterns:
            s = re.sub(pattern, lambda m: self.add(m[0], label), s)
        return s

    def clean(self, obj):
        if isinstance(obj, str):
            return self.text(obj)
        if isinstance(obj, list):
            return [self.clean(v) for v in obj]
        if isinstance(obj, dict):
            return {self.text(k): self.clean(v) for k, v in obj.items()}
        return round(obj, 3) if isinstance(obj, float) else obj


def public_case(task, tracks):
    synthetic = task.startswith("N")
    aliases = Aliases(synthetic=synthetic)
    for track in tracks.values():
        aliases.scan(track)
    for track in tracks.values():
        for event in track["events"]:
            response = event.pop("回执", None)
            if synthetic and (
                event.get("tool")
                in (
                    "register_needs",
                    "resolve_booking_wait",
                    "reply_with_booking_wait",
                    "record_booking_wait",
                )
                or event.get("stage") == "预约等待"
            ):
                if response is not None:
                    event["回执"] = response
            elif response is not None:
                event["回执"] = "已记录；公开版省略工具原始回包"
            if not synthetic:
                event["args"] = {
                    k: v for k, v in event.get("args", {}).items() if k in PUBLIC_ARGS
                }
        for q in track["queries"]:
            q["参数"] = {k: v for k, v in q.get("参数", {}).items() if k in PUBLIC_ARGS}
        for t in track["turns"]:
            reply = t.get("答复", "")
            if "[{" in reply and ("回执" in reply or t.get("展示方案")):
                t["答复"] = reply.split("[{", 1)[0].rstrip("：")
            if "回执" in t:
                t["回执"] = {
                    k: v
                    for k, v in t["回执"].items()
                    if k in ("allowed", "version", "request_id", "replayed")
                }
        if not synthetic:
            for entry in track["final"]:
                if isinstance(entry[1], dict) and "参考与实际的差异" in entry[1]:
                    entry[1] = entry[1]["参考与实际的差异"]
                if isinstance(entry[1], list):
                    # 描述字段路径和实际业务状态，复合账户及支付记录均不公开。
                    entry[1] = [
                        [
                            r[0],
                            *[
                                v
                                if v is None
                                or isinstance(v, (int, bool, float))
                                or (
                                    isinstance(v, str)
                                    and v
                                    in (
                                        "pending",
                                        "cancelled",
                                        "delivered",
                                        "return requested",
                                    )
                                )
                                else "〔已脱敏〕"
                                for v in r[1:3]
                            ],
                        ]
                        for r in entry[1]
                        if isinstance(r, list) and len(r) == 3
                    ]
    return aliases.clean(tracks)


def extract(audit, costs):
    cases = {}
    for task, title in CASES.items():
        tracks = {}
        for g in ("G1", "G2"):
            pos = f"{task}-{g}-R1"
            tracks[g] = replay(audit[pos], costs[pos])
            if not tracks[g]["turns"]:
                raise ValueError("精选轨迹缺失 " + pos)
        cases[task] = dict(title=title, tracks=public_case(task, tracks))
    return cases
