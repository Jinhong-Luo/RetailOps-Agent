"""只读取实际位置文件、原生评分和总账，汇总配对翻转与同过题用量。"""
import importlib
import json
from pathlib import Path
import sqlite3
import sys
from unittest.mock import patch

from full_memory_build import BATCH, OUT, SPLIT
from common import read_json, write_json


def review(case,arm,result):
    if case not in ("N03","N04") or result["score"] is not None:
        return result["score"]
    sys.path.append(str(BATCH))
    helper=importlib.import_module("BC查询回执复核")
    root=OUT/"原题回执补核"
    key=case+"-"+arm
    inp=root/"自建店铺实跑"/key
    inp.parent.mkdir(parents=True,exist_ok=True)
    if not inp.exists():
        inp.symlink_to(OUT/("n"+key)/"办理",target_is_directory=True)
    dst=root/"自建对话评分"/key
    dst.mkdir(parents=True,exist_ok=True)
    write_json(dst/"判分.json",dict(程序核验=result["程序"],最终判定=result["判定"]))
    with patch.object(helper,"ROOT",root):
        helper.check(case,arm)
    return 1 if read_json(dst/"回执补核.json")["判定"]=="通过" else None


def compare(positions):
    known=[p for p in positions if all(p.get(a,{}).get("score") is not None for a in ("开","关"))]
    both=[p for p in known if p["开"]["score"]==p["关"]["score"]==1]
    return dict(计划=len(positions),完整配对=len(known),关通过=sum(p["关"]["score"]==1 for p in known),
                开通过=sum(p["开"]["score"]==1 for p in known),
                纠错=sum(p["关"]["score"]==0 and p["开"]["score"]==1 for p in known),
                退化=sum(p["关"]["score"]==1 and p["开"]["score"]==0 for p in known),
                同过=len(both),同过位置用量含原生评分={a:sum(p[a]["位置用量含原生评分"] for p in both) for a in ("关","开")},
                自读题数=sum(p.get("开",{}).get("读页次数",0)>0 for p in positions))


def main():
    jobs=read_json(OUT/"排期.json")
    detail={}
    with sqlite3.connect(OUT/"总预算.db") as db:
        stats={role:dict(请求=n,已记用量=used,未结预留=pending) for role,n,used,pending in db.execute(
            "select role,count(*),coalesce(sum(used),0),sum(case when used is null then reserved else 0 end) from calls group by role")}
        stop=db.execute("select stop from run").fetchone()[0]
    for kind,case in jobs:
        key=kind+case
        detail[key]={}
        for arm in ("关","开"):
            dst=OUT/(key+"-"+arm)
            if not (dst/"结果.json").exists():
                continue
            result=read_json(dst/"结果.json")
            usage=[json.loads(s) for s in (dst/"用量.jsonl").read_text().splitlines()]
            assert len(usage)==result["请求"] and sum(r["用量"] for r in usage)==result["用量"]
            assert stats[dst.name]["已记用量"]==result["用量"]
            if stats[dst.name]["未结预留"] or result.get("termination") in ("user_error","agent_error","timeout"):
                continue
            if arm=="开":
                pages=read_json(dst/"wiki/manifest.json")["pages"]
                assert key not in pages
                if kind=="t":
                    related=next(g["task_ids"] for g in SPLIT["groups"] if case in g["task_ids"])
                    assert not any("t"+i in pages for i in related)
                assert result["目录送达"]>0
            else:
                assert not (result["目录送达"] or result["正文送达"] or result["读页次数"])
            if kind=="n":
                result["首判"]=result["score"]
                result["score"]=review(case,arm,result)
            result["位置用量含原生评分"]=sum(r["用量"] for r in usage if r["角色"]!="裁判")
            result["客服用量"]=sum(r["用量"] for r in usage if r["角色"]=="客服")
            result["独立自建评分用量"]=sum(r["用量"] for r in usage if r["角色"]=="裁判")
            result["选择页"]=[v for r in usage for v in r["选页"]]
            detail[key][arm]=result
    groups={name:compare([v for k,v in detail.items() if k.startswith(prefix)]) for prefix,name in
            (("e","ECom"),("t","τ-bench"),("n","自建对话"))}
    tau_splits={s:compare([detail["t"+i] for i in ids]) for s,ids in SPLIT["splits"].items()}
    notes=read_json(OUT/"本批笔记.json")
    history={(r["题集"],str(r["题号"])):r["分数"] for r in read_json(BATCH/"本批进度.json")["位置"]
             if r["类型"]=="公开正式" and r["上下文"]=="C"}
    costs={stage:{field:sum(v[field] for k,v in stats.items() if k.startswith("总结-")==build)
                  for field in ("请求","已记用量","未结预留")} for stage,build in (("建库",True),("答题及评分",False))}
    out=dict(总览=groups,历史分组=tau_splits,成本=costs,停止原因=stop,有效位置=sum(map(len,detail.values())),
             来源={k:dict(来源=n["题集"],题号=n["题号"],历史分数=history[n["题集"],str(n["题号"])],
                     标题=n["标题"]) for k,n in notes.items()},逐题=detail)
    write_json(OUT/"脱敏汇总.json",out)
    print(json.dumps({k:v for k,v in out.items() if k not in ("逐题","来源","历史分组")},ensure_ascii=False))


if __name__=="__main__":
    main()
