"""统计按题排除、实际送达的经验、模型用量及三组逐题终评。"""
import argparse
from collections import Counter
from hashlib import sha256
import json
import os
from pathlib import Path

from six_business_evidence import read, save
from six_increment_context_report import customer_turns


def encoder(repo):
    import tiktoken
    cache = repo / ".venv/lib/python3.12/site-packages/litellm/litellm_core_utils/tokenizers"
    if not (cache / "fb374d419588a4632f3f557e76b4b70aebbca790").is_file():
        raise ValueError("缺少离线 o200k_base 词表")
    os.environ["TIKTOKEN_CACHE_DIR"] = str(cache)
    return tiktoken.get_encoding("o200k_base")


def audit(folder, bank, excluded, group, codec, turns):
    data = (bank / "snapshot.json").read_bytes()
    assert sha256(data).hexdigest() == excluded["快照指纹"]
    snap = json.loads(data)
    allowed = {c["id"]:c for c in snap["经验"]}
    assert set(allowed) == set(excluded["可用来源"])
    assert not (set(excluded["排除来源"]) & {s for sources in excluded["可用来源"].values() for s in sources})
    events = read(folder / "事件.json")
    if isinstance(events,dict):
        events = [e for session in events.values() for e in session]
    active = [e for e in events if e.get("stage") == "本轮主动经验已送达"]
    opens = [e for e in events if e.get("stage") == "读取经验页"]
    assert all(e["page"] in allowed and e["version"] == snap["目录指纹"] for e in opens)
    assert all(0 < len(e["hits"]) <= 2 and set(e["hits"]) <= allowed.keys() and
               e["bytes"] <= 400 and e["version"] == excluded["快照指纹"] for e in active)
    def records(name):
        return [json.loads(line) for line in (folder / name).open() if line.strip()]
    replies = {v["序"]:v for v in records("回包.jsonl") if v["角色"] == "客服"}
    totals = Counter()
    sent = []
    for row in records("请求.jsonl"):
        if row["角色"] != "客服" or row["序"] not in replies:
            continue
        response = replies[row["序"]]
        assert response["模型"] == "gpt-6.2-sol" and response["档位"] == "medium"
        totals["客服回包"] += 1
        totals["实收客服输入"] += response["用量"]["inputTokens"]
        totals["实收客服输出"] += response["用量"]["outputTokens"]
        messages = row["正文"]["messages"]
        for msg in messages:
            text = msg.get("content")
            if not isinstance(text,str):
                continue
            if msg["role"] == "system" and text.startswith("已验证经验目录"):
                totals["目录送达请求"] += 1
                totals["目录文本token"] += len(codec.encode_ordinary(text))
            elif "已验证经验正文：" in text and msg["role"] in ("tool","system"):
                totals["正文呈现次数"] += 1
                totals["正文文本token"] += len(codec.encode_ordinary(text))
            elif msg["role"] == "system" and text.startswith("本单账本、现行政策与顾客最新授权绝对优先"):
                ids = [k for k,c in allowed.items() if "〔"+c["名称"]+"〕" in text]
                assert 0 < len(ids) <= 2 and len(text.encode()) <= 400
                latest = next(m["content"] for m in reversed(messages) if m["role"] == "user")
                indices = [i for i,turn in enumerate(turns,1) if turn==latest]
                sent.append(dict(请求序=row["序"],顾客轮次候选=indices,命中=ids,字节=len(text.encode())))
                totals["注入字节"] += len(text.encode())
                totals["主动文本token"] += len(codec.encode_ordinary(text))
        for tool in row["正文"].get("tools",[]):
            if tool["function"]["name"] == "read_task_wiki":
                totals["目录工具描述token"] += len(codec.encode_ordinary(json.dumps(tool,ensure_ascii=False,separators=(",",":"))))
    assert len(sent) == len(active)
    assert sorted((sorted(v["命中"]),v["字节"]) for v in sent) == sorted((sorted(e["hits"]),e["bytes"]) for e in active)
    if group == "G7":
        assert not opens and not totals["目录送达请求"] and not totals["目录工具描述token"]
    else:
        assert not sent and (not allowed or totals["目录送达请求"] > 0)
    totals["主动送达次数"] = len(sent)
    totals["打开正文次数"] = len(opens)
    totals["经验材料token"] = sum(totals[k] for k in ("目录文本token","正文文本token","主动文本token","目录工具描述token"))
    return dict(统计=dict(totals),触发=sent,实读=[dict(页=e["page"],步=e.get("step")) for e in opens],
                快照指纹=excluded["快照指纹"],排除来源=excluded["排除来源"])


def run(repo, batch, archive, partial=False):
    codec = encoder(repo)
    out = batch / "执行"
    excluded = read(batch / "按题排除记录.json")
    audited = {}
    for p in sorted((out/"正式").glob("*/尝试*/结果.json")):
        slot = p.parent.parent.name
        q,group,_ = slot.rsplit("-",2)
        assert slot not in audited
        f = p.parent.parent / read(p).get("答题证据",p.parent.name)
        audited[slot] = audit(f,batch/"按题经验"/q,excluded[q],group,codec,customer_turns(f,q))
    if partial:
        print("已核验新增位置",len(audited))
        return
    assert len(audited)==212
    historical=read(archive/"逐题业务成绩.json")["questions"]
    old_metrics={r["位置"]:r["指标"] for r in read(archive/"执行/汇总/逐位置.json")}
    new_metrics={r["位置"]:r["指标"] for r in read(out/"汇总/逐位置.json")}
    final={r["位置"]:r["整题"] for r in read(out/"有效目标复核/逐位置复核依据.json")}
    conflicts=set(read(out/"业务终评/清单冲突题.json"))
    assert set(final)==audited.keys() and len(conflicts)==19
    indexes={}; scores={}
    for g in ("G2","G7p","G7"):
        rows=[]
        for q in historical:
            key=q["id"];slot=f"{key}-{g}-R1"
            score=q["scores"][g]["verdict"] if g=="G2" else final[slot]
            costs=(old_metrics if g=="G2" else new_metrics)[slot]
            rows.append(dict(题键=key,题集=q["suite"],清单冲突=key in conflicts,整题=score,
                             客服输入=costs["客服输入"],客服输出=costs["客服输出"],客服请求=costs["客服请求"]))
        indexes[g]={r["题键"]:r for r in rows}
        def summary(values):
            states=Counter(r["整题"] for r in values)
            return {"题数":len(values), **{k:states[k] for k in ("通过","未通过","证据不足")},
                    **{k:sum(r[k] for r in values) for k in ("客服输入","客服输出","客服请求")}}
        scores[g]={"全量":summary(rows),"非冲突":summary([r for r in rows if not r["清单冲突"]]),
                   "题集":{s:summary([r for r in rows if r["题集"]==s]) for s in sorted({r["题集"] for r in rows})}}
        if g!="G2":
            stats=[audited[f"{r['题键']}-{g}-R1"]["统计"] for r in rows]
            total=Counter()
            for stat in stats:
                total.update(stat)
            for field,label in (("主动送达次数","触发题数"),("打开正文次数","实读题数"),("目录送达请求","目录送达题数")):
                total[label]=sum(s.get(field,0)>0 for s in stats)
            assert total["实收客服输入"]==scores[g]["全量"]["客服输入"]
            scores[g]["经验"]=dict(total)
    pairs={}
    for left,right in [("G7p","G2"),("G7","G2"),("G7","G7p")]:
        a,b=indexes[left],indexes[right]
        pairs[left+"减"+right]={"救回":[k for k in a if a[k]["整题"]=="通过" and b[k]["整题"]!="通过"],
                              "退步":[k for k in a if a[k]["整题"]!="通过" and b[k]["整题"]=="通过"]}
    target=out/"增量验收"
    save(target/"三组318位置.json",indexes);save(target/"逐位置经验与用量.json",audited)
    save(target/"分组与配对.json",dict(分组=scores,配对=pairs))
    control=read(batch/"N23程序验收.json")
    assert all(control[n]["通过"] for n in ("B1","B2","B3","B4"))
    save(target/"验收回执.json",dict(实验=6,新增位置=len(audited),合表位置=sum(map(len,indexes.values())),
         峰值=read(out/"调度状态.json")["实际峰值"],分组={g:s["全量"] for g,s in scores.items()},N23=control,
         字段计数="经验材料按 o200k_base 计目录、工具定义、正文和主动提示的实际文本。实收客服输入另列。"))
    print("业务终评",{g:s["全量"]["通过"] for g,s in scores.items()})


if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    for name in ("repo","batch","archive"):
        parser.add_argument(name,type=Path)
    parser.add_argument("--部分",action="store_true")
    args=parser.parse_args()
    run(args.repo,args.batch,args.archive,args.部分)
