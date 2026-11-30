"""按逐题排期检查发放日志和程序回放，不把缺项折算成业务失败。"""
import argparse
import json
from pathlib import Path

from common import read_json,write_json


def audit(batch):
    out=batch/"执行"
    plan=read_json(next(batch.glob("*排期.json")))
    keys={p["位置"]:p["题键"] for p in plan["正式对话位置"]}
    active={}
    peak=0
    events=0
    for line in (out/"调度.jsonl").read_text().splitlines(keepends=True):
        if not line.endswith("\n"):
            continue
        row=json.loads(line)
        q=row["题键"];slot=row["位置"]
        assert keys[slot]==q
        if row["事件"]=="发放":
            if q in active:
                raise ValueError("同一题有重叠组："+q)
            active[q]=slot
        else:
            if active.pop(q,None)!=slot:
                raise ValueError("结束事件与发放位置不匹配："+slot)
        peak=max(peak,len(active))
        assert len(active)==row["在途不同题"] and peak==row["历史峰值"] and peak<=50
        events+=1
    dst=out/"汇总"
    dst.mkdir(exist_ok=True)
    write_json(dst/"并发复算.json",dict(正式事件数=events,实测峰值=peak,当前在途=active))
    root=out/"程序回放"
    result=[]
    grouped={"N21-B1-G2":("N21",["正常"]),"N21-B2-G2":("N21",["满队列","取消","甲超时","释放","续读","无串线","账本一致"]),
             "N22-B1-G2":("N22",["三个实际入口","原始隔离","顾客具有隐藏目标","裁判具有标准"]),
             "N22-B2-G2":("N22",["定位污染"])}
    for item in plan["程序检查位置"]:
        key=item["位置"]
        evidence=[]
        checks={}
        if (root/key/"证据.json").exists():
            evidence.append(key+"/证据.json")
            checks.update(read_json(root/evidence[0])["检查"])
            if key.startswith("N20-") and key.endswith("-OFF"):
                evidence.append(key+"/事务核验.json")
                checks["仅改变执行期事务边界"]=all(r["显式事务语句"]==0 for r in read_json(root/evidence[-1])["执行记录"])
            if key=="N20-B2-OFF":
                evidence.append(key+"/重建/证据.json")
                checks["容器重建"]=all(r["原回执一致"] for r in read_json(root/evidence[-1])["回放"])
            if key=="N20-B2-ON":
                if (root/"重建/证据.json").is_file():
                    evidence.append("重建/证据.json")
                    rebuilt=read_json(root/evidence[-1])["回放"]
                    checks["容器重建"]=len({r["容器"] for r in rebuilt})==2 and all(r["原回执一致"] for r in rebuilt)
                else:
                    checks["容器重建"]=None
        elif key in grouped:
            folder,subset=grouped[key]
            path=root/folder/"证据.json"
            if path.exists():
                evidence.append(str(path.relative_to(root)))
                raw=read_json(path)["检查"]
                checks={k:raw[k] for k in subset}
        elif key.startswith("N24"):
            if "-B1-" in key and (root/"N24/证据.json").exists():
                evidence.append("N24/证据.json")
                checks["完整和两个零分分项"]=list(read_json(root/evidence[-1])["官方分项"].values())==[[1,1,1,1],[0,0,1,1],[0,1,0,1]]
            elif (root/"N24恢复/证据.json").exists():
                evidence.append("N24恢复/证据.json")
                raw=read_json(root/evidence[-1])
                checks=({"仅补缺项":raw["恢复缺项"]==["漏查"],"保留零分":raw["有效零分保留"]} if "-B2-" in key else {"配置变化识别":raw["配置变化识别"]})
        status="未运行" if not checks else "未知" if None in checks.values() else "通过" if all(checks.values()) else "失败"
        result.append(dict(item,状态=status,核验=checks,证据=evidence))
    write_json(dst/"程序23位置.json",result)
    print("并发复算",peak,"程序有结果",sum(r["状态"] in ("通过","失败") for r in result))

if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("batch",type=Path)
    audit(p.parse_args().batch.resolve())
