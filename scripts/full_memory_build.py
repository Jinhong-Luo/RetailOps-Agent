"""从历史开发流水现场提炼跨题经验，按目标剔除同题与同一零售实体组。"""
import asyncio
import json
import os
import re
from pathlib import Path

from c62_followup import RUN
from common import ROOT
from note_effort import BATCH, extra
from wiki_build import check_text, generate
from wiki_experiment import BUILD, ModelBudget, bridge, position, read_json, setup, sha, write_json

OUT = RUN.parent / "RetailOps-全量自主选读-01"
LIMIT = dict(calls=5000, tokens=60000000, request_tokens=500000, seconds=7*86400)
SOURCE = {"ECom-Bench": (8, 21, 27, 32, 40, 50), "τ-bench": (11, 23, 65, 70, 105, 107)}
SPLIT = read_json(ROOT / "data/splits.json")
PROMPT = """从一题的历史客服流水和官方总分提炼一条可迁移经验。成功时找有凭据的省问、省查方法，失败时只总结可定位的失误，有充分证据才给建议，否则跳过。勿复述题号、账号、姓名、商品、地址、金额、日期、订单编号、客户原话或历史授权。只返回JSON，字段为标题（不超18字）、适用（不超36字）、例外（不超36字）、正文（不超180字）、依据（事件序号整数数组）；没有可靠方法时正文留空。"""

def trace(suite, case):
    if suite == "ECom-Bench":
        return extra(BATCH, case)
    folder = position(BATCH, suite, case)
    sims = read_json(folder / "native/zh-retail/results.json")["simulations"]
    rows = []
    for m in sims[0]["messages"]:
        text = m.get("content") or ""
        rows.append(dict(序=len(rows), 角色=m["role"], 摘要=re.sub(r"[\w.+-]+@[\w.-]+|[A-Za-z0-9_-]*\d{3,}[A-Za-z0-9_-]*","〔标识〕",text)[:850],
                         动作=[c.get("name") or c.get("function",{}).get("name") for c in m.get("tool_calls") or []]))
    return rows


async def build():
    scores = {(r["题集"],str(r["题号"])):r["分数"] for r in read_json(BATCH/"本批进度.json")["位置"]
              if r["上下文"]=="C" and r["类型"]=="公开正式"}
    notes = {}
    for suite, cases in SOURCE.items():
        for case in cases:
            key = ("e" if suite=="ECom-Bench" else "t")+str(case)
            rows = trace(suite, case)
            note = await generate(OUT, "总结-"+key, PROMPT, dict(评分=scores[suite,str(case)],流水=rows), ModelBudget(OUT/"总预算.db", LIMIT))
            if not note["正文"]:
                continue
            assert note["依据"] and all(type(i) is int and 0<=i<len(rows) for i in note["依据"])
            for field in ("标题","适用","例外","正文"):
                check_text(note[field])
            notes[key] = dict(note, 题集=suite, 题号=case)
    write_json(OUT/"本批笔记.json",notes)


def catalog(suite,case,dst):
    banned = {str(case)}
    if suite=="τ-bench":
        banned.update(next(set(g["task_ids"]) for g in SPLIT["groups"] if str(case) in g["task_ids"]))
    dst.mkdir()
    pages = {}
    for key,note in read_json(OUT/"本批笔记.json").items():
        if note["题集"] == suite and str(note["题号"]) in banned:
            continue
        text = note["正文"]+"\n例外："+note["例外"]
        (dst/(key+".md")).write_text(text)
        pages[key]=dict(适用=note["标题"]+"。"+note["适用"],例外=note["例外"],sha256=sha(text.encode()))
    assert pages
    write_json(dst/"manifest.json",dict(pages=pages))


if __name__=="__main__":
    setup()
    OUT.mkdir(exist_ok=True)
    os.environ["RETAILOPS_CODEX_BIN"]=str(RUN/"cli-stable/node_modules/.bin/codex")
    with bridge(OUT,BUILD,18887):
        asyncio.run(build())
