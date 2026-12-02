"""从业务通过的冻结轨迹提取通用方法的依据，按题号和实体闭包生成只读快照。"""
import argparse
from collections import defaultdict
from hashlib import sha256
import json
from pathlib import Path
import re

from retailops.continual_memory import apply_update, empty_bank
from retailops.increment_memory import current_contract
from retailops.verified_memory import RULES


def read(p):
    return json.loads(p.read_text())


def save(p, value):
    p.parent.mkdir(parents=True, exist_ok=True)
    data = json.dumps(value, ensure_ascii=False, sort_keys=True, indent=2).encode()
    if p.exists() and p.read_bytes() != data:
        raise ValueError("既有快照与重建结果不同：" + p.name)
    p.write_bytes(data)
    return sha256(data).hexdigest()


def sources(packet):
    utterances, replies, executions, checks = {}, {}, {}, {}
    for eid, kind, value in packet["证据"]:
        if kind == "顾客原话":
            utterances[eid] = value
        elif kind == "客服可见答复":
            replies[eid] = value
        elif kind == "顾客交互或环境事件":
            if value.get("角色") == "顾客":
                utterances[eid] = value.get("原话") or ""
                replies[eid] = value.get("答复") or ""
            if value.get("回执"):
                checks[eid] = str(value["回执"])
        elif kind == "服务实际事件":
            if value.get("stage") == "业务工具执行":
                executions[eid] = " ".join(value.get("tools") or [])
            elif value.get("stage") == "原生写入" and value.get("回执"):
                executions[eid] = str(value.get("tool") or "")
            elif value.get("stage") == "查询工具" and value.get("回执"):
                checks[eid] = str(value.get("tool")) + " " + str(value["回执"])
    def matching(data, pattern):
        return [k for k,v in data.items() if re.search(pattern, v, re.I)]
    out = {}
    def bind(name, first, second, third=()):
        if first and second:
            out[name] = sorted(set(first[:2] + second[:2] + list(third)[:2]))
    invoice = matching(executions, "invoice")
    bind("个人开票",matching(utterances,"个人发票|个人抬头|个人票"),invoice)
    bind("企业开票",matching(utterances,"企业发票|企业抬头|公司抬头|企业票"),invoice)
    appointment = matching(utterances, "预约|上门|安装|维修")
    if appointment:
        bind("预约补齐",matching(utterances,"补充|补齐|已确认|可以约|继续约"),matching(executions,"schedule_service"),appointment)
        bind("预约暂缓",matching(utterances,"先别约|暂缓|先不约|先别安排|先等报价"),matching(replies,"暂缓|先不|不提交|等待|暂不|不安排"),appointment)
    if matching(utterances,"退款|退回"):
        refund = matching(executions,"refund|ecard")
        prepaid = matching(checks,"京东E卡")
        if prepaid:
            bind("关联退款",matching(utterances,"退货|取消"),refund,prepaid)
        if not refund:
            bind("拒绝退款",matching(utterances,"不同意.*退|不退|拒绝.*退|不要拆|先别退"),matching(replies,"暂缓|暂不|不办理|不会|待确认"))
    bind("独立价保",matching(utterances,"价保|保价|退差价"),matching(executions,"refund|price_protection|ecard"),
         matching(replies,"差额|价保|保价"))
    if matching(executions,"exchange"):
        bind("换货后型号",matching(utterances,"原款|新款|换来|换到|换货后"),matching(checks,"产品|型号|赠品|商品"),matching(executions,"exchange"))
    return out


def build(archive, records, batch):
    grades = read(archive / "逐题业务成绩.json")
    splits = read(archive / "splits.json")
    links = {}
    for group in splits["groups"]:
        ids = {"tau-" + str(k) for k in group["task_ids"]}
        if set(links) & ids:
            raise ValueError("传递闭包分组重叠")
        links.update({q:ids for q in ids})
    if len(links) != 50:
        raise ValueError("缺少正式 τ-bench 实体闭包")
    ledger = defaultdict(dict)
    questions = {q["id"] for q in grades["questions"]}
    for q in grades["questions"]:
        for group, grade in q["scores"].items():
            if grade["verdict"] != "通过":
                continue
            slot = f'{q["id"]}-{group}-R1'
            packet = records / "证据" / (slot + ".json")
            matches = sources(read(packet))
            for name, eids in matches.items():
                ledger[name][slot] = {"题键":q["id"],"证据":eids,"证据包指纹":sha256(packet.read_bytes()).hexdigest()}
    if not ledger:
        raise ValueError("未找到有业务回执支持的方法")
    bank = {}
    for index, name in enumerate(RULES,1):
        if name not in ledger:
            continue
        rule = RULES[name]
        method = {"topic":name, "when":rule.condition, "method":rule.action}
        # 模型只会看到项目中的通用规则文本，原轨迹中的顾客字段留在私有归档。
        apply_update(empty_bank(), {"changes":[dict(action="add",status="有轨迹支持",evidence=[0],**method)]},
                     name, [next(iter(ledger[name].values()))])
        bank[name] = {"id":f"R{index}","名称":name,"主题":rule.subject,"适用":rule.condition,
                      "例外":rule.excludes,"方法":rule.action}
    version = current_contract()
    save(batch/"历史来源索引.json",ledger)
    keys = {k for entries in ledger.values() for k in entries}
    receipt = {}
    for q in sorted(questions):
        excluded = links.get(q,{q})
        out = batch/"按题经验"/q
        out.mkdir(parents=True,exist_ok=True)
        cards, pages, included = [], {}, {}
        for name,card in bank.items():
            permitted = sorted(k for k,v in ledger[name].items() if v["题键"] not in excluded)
            if not permitted:
                continue
            cards.append(card)
            included[card["id"]] = permitted
            body = (card["方法"] + "\n适用条件：" + card["适用"] + "\n例外：" + card["例外"]).encode()
            page = out / (card["id"] + ".md")
            if page.is_file() and page.read_bytes() != body:
                raise ValueError("既有目录正文发生变化")
            page.write_bytes(body)
            pages[card["id"]] = {"适用":card["适用"],"例外":card["例外"],"sha256":sha256(body).hexdigest()}
        manifest=save(out/"manifest.json",{"pages":pages})
        signature=save(out/"snapshot.json",{"契约":version,"经验":cards,"目录指纹":manifest})
        denied=sorted(s for s in keys if s.rsplit("-",2)[0] in excluded)
        assert not set(denied) & {s for subset in included.values() for s in subset}
        receipt[q]={"排除题键":sorted(excluded),"排除来源":denied,"可用来源":included,"快照指纹":signature}
    if len(receipt)!=106:
        raise ValueError("题库数量不符")
    save(batch/"按题排除记录.json",receipt)
    print("历史来源",len(keys),"有回执支持的规则",{k:len(v) for k,v in ledger.items()},"独立快照",len(receipt),flush=True)


if __name__ == "__main__":
    p=argparse.ArgumentParser(description=__doc__)
    for name in ("archive","records","batch"):
        p.add_argument(name,type=Path)
    a=p.parse_args()
    build(a.archive,a.records,a.batch)
