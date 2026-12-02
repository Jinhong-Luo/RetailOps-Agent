"""按冻结排期跨题集轮换，持久化每次发放与收回，并按题键限制并行。"""
import fcntl
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import time
from itertools import zip_longest
from common import ROOT,read_json,write_json
from retailops.memory_budget import ModelBudget


def freeze(batch,plan):
    def head(path):
        return subprocess.check_output(["git","-C",str(path),"rev-parse","HEAD"],text=True).strip()
    for source in plan["输入文件"]:
        assert hashlib.sha256((batch/source["文件"]).read_bytes()).hexdigest()==source["SHA256"]
    upstream={"τ":head(ROOT/"vendor/tau2-bench"),"ECom":head(ROOT/"runs/ecom-v1/upstream")}
    assert upstream==plan["上游"]
    assert subprocess.run(["git","-C",str(ROOT),"diff","--quiet","HEAD"]).returncode==0
    return dict(提交=head(ROOT),上游=upstream,组别=plan["组别"],预算=read_json(batch/"执行"/"预算配置.json"),
                输入=plan["输入文件"],排期摘要=hashlib.sha256(next(batch.glob("*排期.json")).read_bytes()).hexdigest(),
                模型="gpt-6.2-sol",档位="medium",最高不同题=50)


def same_freeze(path,cfg):
    if path.exists() and read_json(path)!=cfg:
        raise ValueError("冻结摘要变化，保留现有断点")


def verified(folder,key):
    valid=[]
    for p in sorted(folder.glob("尝试*/结果.json")):
        r=read_json(p)
        if r.get("位置")!=key or (r.get("score") not in (0,1) and r.get("状态")!="证据不足"):
            raise ValueError("位置结果与断点不符")
        valid.append(p)
    if len(valid)>1:
        raise ValueError("同位置存在多份正式结果")
    return bool(valid)


def run(batch):
    out=batch/"执行"
    root=out/"正式"
    root.mkdir(exist_ok=True)
    lock=(out/"调度锁").open("a")
    fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    plan=read_json(next(batch.glob("*排期.json")))
    cfg=freeze(batch,plan)
    frozen=out/"正式冻结.json"
    if frozen.exists():
        previous=read_json(frozen)
        if previous["提交"]!=cfg["提交"]:
            touched=subprocess.check_output(["git","-C",str(ROOT),"diff","--name-only",previous["提交"],cfg["提交"]],text=True).splitlines()
            if set(touched)<=set(["scripts/six_score.py","scripts/six_worker.py","scripts/six_dispatch.py","scripts/six_native_readonly.py","scripts/six_native_check.py","scripts/six_gateway.py","runtime/official_service.py","scripts/six_native_write_check.py"]):
                version=dict(原受测提交=previous["提交"],评测运行器=cfg["提交"],文件=touched)
                write_json(out/("评分修订-"+cfg["提交"][:10]+".json"),version)
                cfg["提交"]=previous["提交"]
    same_freeze(frozen,cfg)
    write_json(frozen,cfg)
    ledger=ModelBudget(out/"总预算.db",cfg["预算"])
    qs={q["题键"]:q for q in plan["正式题目"]}
    lists=[[k for k,v in qs.items() if v["题集"]==suite] for suite in ("τ-bench","ECom","自建客服")]
    order=[key for row in zip_longest(*lists) for key in row if key]
    pending={q:[] for q in order}
    native_file=out/"原生纯咨询离线接入.json"
    native_set=set(read_json(native_file)["题号"]) if native_file.is_file() else set()
    grant_path=out/"单次补跑上限.json"
    fill_missing=(out/"持续补齐.json").is_file()
    retry_limits=read_json(grant_path) if grant_path.exists() else {}
    writes_file=out/"原生写入离线接入.json"
    if writes_file.is_file():
        native_set.update(read_json(writes_file)["题号"])
    wave_file=out/"本轮位置.json"
    wave=set(read_json(wave_file)) if wave_file.exists() else None
    if wave is not None and (not wave or not wave <= {p["位置"] for p in plan["正式对话位置"]}):
        raise ValueError("本轮位置超出冻结排期")
    held=[]
    done=set()
    for pos in plan["正式对话位置"]:
        q=pos["题键"]
        job={**qs[q],**pos}
        if pos.get("接入依赖") and q not in native_set:
            held.append(dict(job,原因="原生自建跨题卡的文字授权和等价写账尚待验收"))
        elif verified(root/pos["位置"],pos["位置"]):
            done.add(pos["位置"])
        elif wave is not None and pos["位置"] not in wave:
            continue
        elif fill_missing:
            pending[q].append(job)
        elif pos["位置"] in retry_limits:
            # 尝试目录在派发前创建，跨进程重启也只消费一次补跑机会。
            number=max((int(f.name[2:]) for f in (root/pos["位置"]).glob("尝试*")),default=0)
            if number < retry_limits[pos["位置"]]:
                pending[q].append(job)
        elif len(list((root/pos["位置"]).glob("尝试*/上游异常.json"))) >= 3:
            continue
        else:
            pending[q].append(job)
    for jobs in pending.values():
        jobs.sort(key=lambda r:r["题内顺序"])
    write_json(out/"待接入.json",held)
    active={}
    log=out/"调度.jsonl"
    peak=max([json.loads(line)["在途不同题"] for line in log.read_text().splitlines()]+[0]) if log.exists() else 0
    def event(action,job):
        nonlocal peak
        peak=max(peak,len(active))
        with log.open("a") as stream:
            print(json.dumps(dict(时间=time.time(),事件=action,位置=job["位置"],题键=job["题键"],在途不同题=len(active),历史峰值=peak),ensure_ascii=False),file=stream)
    unresolved=[]
    stop=None
    # 本批可显式指定固定并发；未配置的批次沿用时延调节。
    cap_file=out/"固定并行上限.json"
    fixed_cap=read_json(cap_file) if cap_file.exists() else None
    if fixed_cap is not None and (type(fixed_cap) is not int or not 1 <= fixed_cap <= cfg["最高不同题"]):
        raise ValueError("固定并行上限超出冻结范围")
    launch_cap=fixed_cap or 3
    cadence={}
    sampled=set()
    while True:
        for q,(proc,job,folder,stream) in list(active.items()):
            rc=proc.poll()
            if rc is None:
                continue
            del active[q]
            stream.close()
            if rc==0 and verified(folder.parent,job["位置"]):
                done.add(job["位置"])
                event("完成",job)
            else:
                event("无分",job)
                if (folder/"上游异常.json").exists() and not ledger.summary()["停止原因"]:
                    if fill_missing:
                        pending[q].append(job)
                    elif int(folder.name[2:]) < retry_limits.get(job["位置"],3):
                        pending[q].insert(0,job)
                    else:
                        unresolved.append(dict(位置=job["位置"],原因="本位置尝试次数已用尽，未返回有效评分"))
                        write_json(out/"上游异常未覆盖.json",unresolved)
                else:
                    stop="位置异常待核对："+job["位置"]
        budget=ledger.summary()
        stop=budget["停止原因"] or stop
        # 三类题集各一题校准，之后按已完成位置逐级放量。
        suites_done={qs[k.rsplit("-",2)[0]]["题集"] for k in done}
        if fixed_cap is None and len(suites_done)==3:
            for key in done-sampled:
                for record in (root/key).glob("尝试*/回包.jsonl"):
                    for line in record.read_text().splitlines():
                        r=json.loads(line)
                        cadence[r["序"]]=r["秒"]
                sampled.add(key)
            target=6 if len(done)<10 else 12 if len(done)<24 else 24 if len(done)<60 else 50
            durations=sorted(value for _,value in sorted(cadence.items())[-100:])
            p90=durations[int((len(durations)-1)*.9)] if durations else None
            # 以最近已完成位置的请求时延判断是否放量，额度或路由停止优先。
            launch_cap=min(target,6 if p90 is None or p90>=120 else 12 if p90>=90 else 24 if p90>=60 else 50)
        if not stop:
            for q in list(order):
                if len(active)>=launch_cap:
                    break
                if q in active or not pending[q]:
                    continue
                if len(suites_done)<3 and (qs[q]["题集"] in suites_done or any(qs[k]["题集"]==qs[q]["题集"] for k in active)):
                    continue
                job=pending[q].pop(0)
                parent=root/job["位置"]
                parent.mkdir(exist_ok=True)
                number=max([int(p.name[2:]) for p in parent.glob("尝试*")]+[0])+1
                folder=parent/f"尝试{number:02d}"
                folder.mkdir()
                write_json(folder/"位置.json",job)
                stream=(folder/"运行.log").open("a")
                proc=subprocess.Popen([str(ROOT/"runs/ecom-v1/venv/bin/python"),str(ROOT/"scripts/six_worker.py"),
                                       str(batch),str(folder),str(folder/"位置.json")],stdout=stream,stderr=stream,
                                      pass_fds=(lock.fileno(),))
                active[q]=(proc,job,folder,stream)
                order.remove(q)
                order.append(q)
                event("发放",job)
        path=out/"调度状态.tmp"
        write_json(path,dict(时间=time.time(),正式完成=len(done),目标=len(plan["正式对话位置"]),待接入=len(held),在途=list(active),实际峰值=peak,
                             当前并行上限=launch_cap,本轮队列已收尾=not active and not any(pending.values()) and not stop,停止原因=stop,预算=budget))
        path.replace(out/"调度状态.json")
        if not active and (stop or not any(pending.values())):
            break
        time.sleep(2)
    print(read_json(out/"调度状态.json"),flush=True)

if __name__=="__main__":
    os.umask(0o077)
    run(Path(sys.argv[1]).resolve())
