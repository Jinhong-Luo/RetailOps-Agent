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
    raw_model_items, initial_check = [], None
    pending = None
    for eid, kind, value in record["evidence"]:
        if kind == "初态对照":
            initial_check = dict(eid=eid, value=value)
        elif kind == "顾客交互或环境事件":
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
            matches = list(re.finditer(r"第\s*(\d+)\s*版", value))
            version = matches[-1] if matches else None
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
            raw_model_items.append((eid, value))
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

    # 以冻结的服务事件校正自然语言中的旧版引用、否定确认和重复草案。
    waits = [e for e in events if e["stage"] == "等待确认"]
    if raw_model_items:
        valid = {e["事件轮序"]: e["version"] for e in waits}
        for t in turns:
            if "展示方案" in t and t["轮次"] not in valid:
                t.pop("展示方案")
            elif t.get("展示方案"):
                t["展示方案"]["version"] = valid[t["轮次"]]
    elif turns and "角色" not in turns[0]:
        plans = [t["展示方案"] for t in turns if t.get("展示方案")]
        if len(plans) == len(waits):
            for plan, wait in zip(plans, waits):
                plan["version"] = wait["version"]
    approved = [e["version"] for e in events if e["stage"] == "用户确认"]
    for t in turns:
        version = t.pop("确认版本", None)
        if version is not None and version in approved:
            t["确认版本"] = version
            approved.remove(version)
    # 将 ECom 另存的模型单次交互顺序按预算重置切分并锚定到实际对话轮次。
    model_steps = []
    if raw_model_items:
        rounds = []
        cur = []
        prev_rem = None
        prev_reply = False
        for eid, item in raw_model_items:
            m = re.search(r"还可决策(\d+)步", item.get("末条输入") or "")
            rem = int(m[1]) if m else None
            new_round = False
            if cur:
                if rem is not None and prev_rem is not None:
                    if rem >= prev_rem:
                        new_round = True
                elif item.get("本次末条输入角色") == "user" or prev_reply:
                    new_round = True
            if new_round:
                rounds.append(cur)
                cur = []
            cur.append((eid, item))
            prev_rem = rem
            prev_reply = bool(item.get("返回文本"))
        if cur:
            rounds.append(cur)

        ti = 0
        for rd in rounds:
            r_text = (rd[-1][1].get("返回文本") or "").strip()
            is_plan = any(
                t.get("工具") == "propose_plan"
                for _, st in rd
                for t in (st.get("返回工具") or [])
            )
            found = None
            for j in range(ti, len(turns)):
                t = turns[j]
                if t.get("轮次", 0) == 0:
                    continue
                rep = (t.get("答复") or "").strip()
                if r_text and rep.startswith(r_text[:15]):
                    found = j
                    break
                if is_plan and t.get("展示方案"):
                    found = j
                    break
            if found is None:
                for j in range(ti, len(turns)):
                    t = turns[j]
                    if t.get("轮次", 0) > 0 and t.get("答复") and not t.get("确认版本"):
                        found = j
                        break
            if found is not None:
                ti = found + 1
                target_idx = found
            else:
                target_idx = max(0, min(ti - 1, len(turns) - 1)) if turns else 0
            target_turn = turns[target_idx]["轮次"] if turns else 1
            for eid, item in rd:
                model_steps.append(
                    {
                        "轮次": target_turn,
                        "turnIdx": target_idx,
                        "末条输入角色": item.get("本次末条输入角色"),
                        "末条输入": item.get("末条输入"),
                        "返回工具": item.get("返回工具"),
                        "返回文本": item.get("返回文本"),
                        "eid": eid,
                    }
                )

    return dict(
        turns=turns,
        events=events,
        queries=queries,
        final=final,
        modelSteps=model_steps,
        initialCheck=initial_check,
        tools=cost["工具实际触发"],
        metrics=cost["指标"],
    )


def packed_replay(record, cost, calls=None, excluded=None):
    """分片只存一份大回包，回放字段用证据编号引用原件。"""
    track = replay(record, cost)
    if calls is not None:
        from local_evidence import attach_calls
        attach_calls(track, calls, excluded)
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
        track.pop("modelSteps", None)
        track.pop("initialCheck", None)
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


_TAU_ACTION_ZH = {
    "cancel_pending_order": "取消待处理订单",
    "modify_pending_order_address": "修改待处理订单地址",
    "modify_pending_order_items": "修改待处理订单商品",
    "modify_pending_order_payment": "修改待处理订单支付",
    "modify_user_address": "修改默认地址",
    "return_delivered_order_items": "已签收退货",
    "exchange_delivered_order_items": "已签收换货",
}


def public_catalog(questions, custom_v2, splits, ecom_plan, conflict, sched_rows):
    """生成 106 道参评题及 8 个未参评自建场景的严格脱敏索引目录。"""
    custom_map = {s["编号"]: s for s in custom_v2.get("场景", [])}
    sched_map = {r["题键"]: r for r in sched_rows}
    tau_split = {}
    for split_name, ids in splits.get("splits", {}).items():
        for raw_id in ids:
            tau_split[str(raw_id)] = split_name
    tau_features = splits.get("task_features", {})
    ecom_formal = set(ecom_plan.get("formal", []))
    ecom_pilot = set(ecom_plan.get("pilot", []))

    catalog = {}
    for q in questions:
        qid = q["id"]
        suite = q["suite"]
        if qid in CASES:
            short_title = CASES[qid]
        else:
            short_title = ""

        if suite == "自建客服":
            s = custom_map[qid]
            catalog[qid] = {
                "suite": suite,
                "title": s["标题"],
                "split": "自建对话",
                "category": s.get("主测") or s.get("类型") or "多需求业务",
                "env": s.get("环境") or "ECom 中文模拟店铺",
                "conflict": False,
                "goal": s.get("要验证") or "",
            }
        elif suite == "τ-bench":
            num = qid.split("-", 1)[1]
            feats = tau_features.get(num, {})
            actions = feats.get("actions", [])
            write_labels = []
            for act in actions:
                zh = _TAU_ACTION_ZH.get(act)
                if zh and zh not in write_labels:
                    write_labels.append(zh)
            category = " / ".join(write_labels) if write_labels else "零售查询与政策咨询"
            catalog[qid] = {
                "suite": suite,
                "title": short_title or f"τ-bench #{num} · {category}",
                "split": tau_split.get(num, "unknown"),
                "category": category,
                "env": "τ²-bench 中文零售",
                "conflict": False,
                "goal": "",
            }
        else:
            num = int(qid.split("-", 1)[1])
            s_row = sched_map.get(qid, {})
            is_prod = bool(s_row.get("官方指定商品资料查询"))
            split_label = "正式文本" if num in ecom_formal else "试跑"
            category = "指定商品资料与多轮售后" if is_prod else "多轮电商客服"
            catalog[qid] = {
                "suite": suite,
                "title": short_title or f"ECom #{num} · {category}",
                "split": split_label,
                "category": category,
                "env": "ECom 中文模拟店铺",
                "conflict": qid in conflict,
                "goal": "",
            }

    extra_scenarios = [
        {
            "id": s["编号"],
            "title": s["标题"],
            "type": s["类型"],
            "category": s.get("主测") or s["类型"],
            "env": s.get("环境") or "",
            "goal": s.get("要验证") or "",
        }
        for s in custom_v2.get("场景", [])
        if s["编号"] not in catalog
    ]

    suite_stats = {
        "tau": {"upstream": 114, "zh": 50, "evaluated": 50},
        "ecom": {
            "total": len(ecom_formal) + len(ecom_pilot),
            "formal": len(ecom_formal),
            "pilot": len(ecom_pilot),
            "evaluated": 33,
            "conflict": len(conflict),
        },
        "custom": {
            "total": len(custom_v2.get("场景", [])),
            "dialogue": sum(1 for s in custom_v2.get("场景", []) if s.get("类型") == "客服对话"),
            "program": sum(1 for s in custom_v2.get("场景", []) if s.get("类型") == "程序检查"),
            "blind": sum(1 for s in custom_v2.get("场景", []) if s.get("类型") == "人工盲读"),
            "evaluated": 23,
        },
    }
    return catalog, extra_scenarios, suite_stats
