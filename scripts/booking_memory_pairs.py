"""在原版安装题上对照关闭、持续直给与按当前业务进度送达一次。"""
import asyncio
from concurrent.futures import ThreadPoolExecutor
import json
import os
import re
import subprocess
import sys

from c62_followup import RUN
from note_effort import BATCH, NEW, extra
from wiki_build import check_text, generate
from wiki_experiment import BUILD
from wiki_experiment import ANSWER, FULL_LIMIT, Meter, ModelBudget, append, bridge, ecom, httpx, read_json, setup, sha, write_json

BATCH_DIR = RUN.parent / "RetailOps-安装按需-01"
CASES = (40, 31, 35)
ARMS = ("关", "直给", "按需")
PAGES = {"安装": 40, "物流": 32, "开票": 50}


async def summarize():
    budget = ModelBudget(BATCH_DIR / "总结.db", dict(calls=3, tokens=180000, request_tokens=120000, seconds=86400))
    pages = {}
    for name, case in PAGES.items():
        source = extra(BATCH, case)
        note = await generate(BATCH_DIR, "现场总结-" + name, NEW, source, budget)
        assert note["依据"] and all(type(i) is int and 0 <= i < len(source) for i in note["依据"])
        text = "\n".join(k + "：" + check_text(note[k]) for k in ("触发", "下一步", "推进", "例外"))
        pages[name] = dict(正文=text, 指纹=sha(text.encode()), 来源=case)
    write_json(BATCH_DIR / "本批新页.json", pages)


def choose(messages):
    """只查看最近用户需求、服务端业务进度及客服已收到回包的查询。"""
    users = [m["content"] for m in messages if m["role"] == "user"]
    if not users:
        return
    latest = users[-1]
    state = next((json.loads(m["content"].split("：", 1)[1]) for m in messages
                  if m["role"] == "system" and m["content"].startswith("服务端记录的业务进度：")), {})
    if state.get("actions") or re.search("先不约|不用约|取消预约|暂时不约|只想咨询", latest):
        return
    calls = {c["id"]: c["function"]["name"] for m in messages for c in m.get("tool_calls") or []}
    reads = {calls.get(m.get("tool_call_id")) for m in messages if m["role"] == "tool"}
    if "发票" in latest and "抬头" in latest:
        return "开票", "顾客核对发票抬头"
    if re.search("物流|运单|包裹", latest) and re.search("重复|还是|一直|没更新", latest):
        return "物流", "顾客反馈物流进度未更新"
    topic = " ".join(users[-2:])
    if ("安装" in topic and re.search("预约|约.{0,4}(上门|周|星期)|安排.{0,4}上门", latest)
            and reads & {"get_installation_service_info_tool", "get_auxiliary_materials_info_tool",
                         "manage_order_tool", "get_user_orders_info_tool", "get_user_info_tool"}):
        return "安装", "已有相关查询，顾客谈及安装预约，尚无待确认方案"


class PageMeter(Meter):
    def __init__(self, folder, arm):
        super().__init__(ModelBudget(BATCH_DIR / "预算.db", FULL_LIMIT), folder, ANSWER, "medium")
        self.arm = arm
        self.sent = False
        self.pages = {}
        for name, entry in read_json(BATCH_DIR / "本批新页.json").items():
            assert sha(entry["正文"].encode()) == entry["指纹"]
            self.pages[name] = entry["正文"]

    async def handle_async_request(self, request):
        body = json.loads(request.content)
        messages = body["messages"]
        pick = None
        if any(m["role"] == "system" and "你是中文零售助手" in m["content"] for m in messages):
            if self.arm == "直给":
                pick = ("安装", "持续直给")
            elif self.arm == "按需" and not self.sent:
                pick = choose(messages)
        if pick:
            name, reason = pick
            messages.insert(1, dict(role="system", content="已验证经验正文：" + self.pages[name]))
            request = httpx.Request(request.method, request.url, json=body,
                                    headers={k:v for k,v in request.headers.items() if k.lower() != "content-length"})
        response = await super().handle_async_request(request)
        if pick:
            self.sent = True
            reply = response.json()["choices"][0]["message"]
            append(self.folder / "送达.jsonl", dict(位置内请求=self.count, 页=name, 原因=reason,
                   随后动作=[c["function"]["name"] for c in reply.get("tool_calls") or []] or ["回复"]))
        return response


async def one(case, arm):
    folder = BATCH_DIR / f"{case}-{arm}"
    folder.mkdir()
    meter = PageMeter(folder, arm)
    result = await ecom.episode(case, 0, "button", folder, context_mode="C", transport=meter)
    rows = [json.loads(line) for line in (folder / "请求.jsonl").read_text().splitlines()]
    assert all(not row["正文"] for row in rows if row["角色"] != "客服")
    result.update(请求=len(rows), 用量=sum(row["用量"]["total_tokens"] for row in rows),
                  正文送达=sum(row["正文"] for row in rows))
    write_json(folder / "结果.json", result)


def run_case(case):
    offset = CASES.index(case)
    for arm in ARMS[offset:] + ARMS[:offset]:
        if not (BATCH_DIR / f"{case}-{arm}" / "结果.json").exists():
            subprocess.run([sys.executable, __file__, str(case), arm], check=True)


if __name__ == "__main__":
    setup()
    os.environ.update(RETAILOPS_WIKI_MODE="关闭", RETAILOPS_CODEX_BIN=str(RUN / "cli-stable/node_modules/.bin/codex"))
    if len(sys.argv) == 3:
        asyncio.run(one(int(sys.argv[1]), sys.argv[2]))
    else:
        BATCH_DIR.mkdir(exist_ok=True)
        assert set(CASES) <= set(ecom.partition()["formal"])
        with bridge(BATCH_DIR, BUILD, 18887):
            asyncio.run(summarize())
        with bridge(BATCH_DIR, ANSWER, 18887), ThreadPoolExecutor(max_workers=3) as pool:
            list(pool.map(run_case, CASES))
