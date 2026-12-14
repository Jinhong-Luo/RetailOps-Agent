"""只在本地构建逐次客服请求。公开页面不接收此模块的数据。"""
import gzip
import json
from pathlib import Path


def read_local(batch):
    path = Path(batch) / "页面资料/客服及文本题.json.gz"
    if not path.is_file():
        return {}, {}, {}
    with gzip.open(path, "rt", encoding="utf8") as handle:
        return json.load(handle)


def validate(calls, excluded, costs):
    if not calls:
        return
    if set(calls) != set(costs):
        raise ValueError("客服调用与答题位置不一致")
    for pos, items in calls.items():
        metrics = costs[pos]["指标"]
        omitted = excluded.get(pos, {})
        totals = {"请求": len(items)}
        for name, field in (("输入", "inputTokens"), ("输出", "outputTokens"), ("缓存输入", "cachedInputTokens")):
            totals[name] = sum(c["用量"][field] for c in items)
        for name, value in totals.items():
            if value + omitted.get(name, 0) != metrics.get("客服" + name, 0):
                raise ValueError(f"{pos} 客服{name}与冻结用量不一致")
        for c in items:
            if any(m["role"] == "system" and "<scenario>" in str(m.get("content"))
                   for m in c["请求"]["messages"]):
                raise ValueError("本地包含模拟顾客请求")


def actions(message):
    for tool in message.get("tool_calls") or []:
        fn = tool["function"]
        args = fn.get("arguments", {})
        if isinstance(args, str):
            try:
                args = json.loads(args)
            except ValueError:
                pass
        yield {"工具": fn["name"], "参数": args}


def attach_calls(track, items, excluded):
    """按顾客原话、工具续调以及回复锚定。推断位置另标，保留原始调用顺序。"""
    turns = track["turns"]
    steps = []
    cursor = -1
    previous = None
    # τ² 某些位置在同一次尝试中重新开局。只把最终答卷对应的请求编入时间轴。
    start = 0
    if len(turns) > 1 and turns[0].get("轮次") == 0:
        starts = [i for i, c in enumerate(items) if len(c["请求"]["messages"]) == 3
                  and c["请求"]["messages"][-1].get("content") == turns[1].get("原话")
                  and c["请求"]["messages"][-1].get("role") == "user"]
        if starts:
            start = starts[-1]
    if start:
        track["前序调用"] = start
    for index, c in enumerate(items[start:], start):
        messages = c["请求"]["messages"]
        last = messages[-1]
        reply = c["消息"]
        tools = list(actions(reply))
        anchor = None
        method = "顾客原话"
        for msg in reversed(messages):
            if msg["role"] != "user":
                continue
            text = str(msg.get("content") or "").strip()
            matches = [i for i, t in enumerate(turns) if t.get("原话") and
                       t["原话"].strip() == text and i >= cursor]
            if matches:
                anchor = matches[0]
                if len(matches) > 1 and anchor == cursor and previous and not previous["返回工具"]:
                    anchor = matches[1]
                break
        if anchor is None:
            target = (reply.get("content") or "").strip()
            found = [i for i,t in enumerate(turns) if i >= cursor and target and
                     target == (t.get("答复") or "").strip()]
            if found:
                anchor = found[0]
                method = "答复匹配"
            elif cursor >= 0 and previous["返回工具"] and last["role"] == "tool":
                anchor, method = cursor, "工具续调"
            else:
                anchor = next((i for i,t in enumerate(turns) if i > cursor and
                               t.get("原话") and not t.get("确认版本") and
                               t.get("角色") != "系统事件"), max(0, cursor))
                method = "按时序推定"
        cursor = anchor
        previous = dict(turnIdx=anchor, 轮次=turns[anchor]["轮次"], 对齐=method,
                        调用索引=index, eid="请求 " + str(c["序"]), 模型=c["模型"],
                        用量=c["用量"], 秒=c["秒"], 末条输入角色=last["role"],
                        返回文本=reply.get("content"), 返回工具=tools)
        steps.append(previous)
    track["modelSteps"] = steps
    if excluded:
        track["排除误标"] = excluded
