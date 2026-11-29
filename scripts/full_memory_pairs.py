"""独立账本、独立客服进程、同题两组，最多二十道题同时运行。"""
import asyncio
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
import json
import os
from pathlib import Path
import subprocess
import sys
import time

from common import ROOT, UPSTREAM, load_env, read_json, write_json
from full_memory_build import OUT, BATCH, LIMIT, RUN, SPLIT, catalog
from run_baseline import child_env, make_command
from wiki_experiment import ANSWER, ModelBudget, ecom, setup

SUITES = {"e":"ECom-Bench","t":"τ-bench","n":"新版自建"}


@contextmanager
def gateway(folder):
    node = Path.home()/".nvm/versions/node/v24.21.0/bin"
    proxy = "http://127.0.0.1:17897"
    env = dict(os.environ, PATH=str(node)+":"+os.environ["PATH"], HTTPS_PROXY=proxy, HTTP_PROXY=proxy,
               NO_PROXY="127.0.0.1,localhost", RETAILOPS_BRIDGE_MODEL=ANSWER)
    with (folder/"桥.log").open("a") as log:
        proc = subprocess.Popen([sys.executable,str(ROOT/"scripts/full_memory_gateway.py"),str(folder)],env=env,
                                stdout=log,stderr=log)
        try:
            for _ in range(150):
                if proc.poll() is not None:
                    raise RuntimeError("位置桥启动失败")
                if (folder/"端口").exists():
                    break
                time.sleep(.2)
            port = int((folder/"端口").read_text())
            os.environ.update(OPENAI_API_BASE=f"http://127.0.0.1:{port}/v1",OPENAI_API_KEY=os.environ["CODEX_BRIDGE_TOKEN"])
            yield
        finally:
            proc.terminate()
            proc.wait(timeout=20)


def tau(case,folder):
    cfg = read_json(ROOT/"configs/customer_button.json")
    cfg["agent_model"]=cfg["user_model"]=cfg["judge_override"]["model"]="openai/"+ANSWER
    cfg.update(num_trials=1,max_concurrency=1,max_retries=0,api_base=os.environ["OPENAI_API_BASE"])
    env = child_env(cfg)
    env.update(RETAILOPS_OFFICIAL_SERVICE="1",RETAILOPS_CUSTOMER_BUTTON="1",
               PYTHONPATH=os.pathsep.join(map(str,[ROOT/"scripts/full_memory_hook",ROOT/"runtime",ROOT,UPSTREAM/"src"])))
    with (folder/"原生.log").open("a") as stream:
        subprocess.run(make_command(cfg,"medium",[case],folder/"native"),cwd=UPSTREAM,env=env,
                       stdout=stream,stderr=stream,check=True)
    sim, = read_json(folder/"native/zh-retail/results.json")["simulations"]
    assert sim["task_id"].split("_")[0]==case
    return dict(score=sim["reward_info"]["reward"],termination=sim["termination_reason"])


def one(kind,case,arm):
    folder=OUT/f"{kind}{case}-{arm}"
    folder.mkdir()
    os.environ["RETAILOPS_WIKI_MODE"]="目录" if arm=="开" else "关闭"
    if arm=="开":
        catalog(SUITES[kind],case,folder/"wiki")
        os.environ["RETAILOPS_WIKI_DIR"]=str(folder/"wiki")
    with gateway(folder):
        if kind=="e":
            result=asyncio.run(ecom.episode(int(case),0,"button",folder,context_mode="C"))
        elif kind=="t":
            result=tau(case,folder)
        else:
            from full_memory_custom import run
            result=asyncio.run(run(case,folder))
    rows=[json.loads(s) for s in (folder/"用量.jsonl").read_text().splitlines()]
    assert rows and any(r["角色"]=="客服" for r in rows)
    result.update(请求=len(rows),用量=sum(r["用量"] for r in rows),正文送达=sum(r["正文"] for r in rows),
                  读页次数=sum(len(r["选页"]) for r in rows),目录送达=sum(r["目录"] for r in rows))
    write_json(folder/"结果.json",result)


def pair(job):
    kind,case=job
    offset = int(case.lstrip("N"))%2
    for arm in (("开","关") if offset else ("关","开")):
        folder=OUT/f"{kind}{case}-{arm}"
        if (folder/"结果.json").exists():
            continue
        if ModelBudget(OUT/"总预算.db", LIMIT).summary()["停止原因"]:
            return
        if folder.exists():
            raise RuntimeError("未完整位置需先核验："+folder.name)
        subprocess.run([sys.executable,__file__,kind,case,arm],check=True)


if __name__=="__main__":
    setup()
    load_env()
    os.environ["RETAILOPS_CODEX_BIN"]=str(RUN/"cli-stable/node_modules/.bin/codex")
    if len(sys.argv)==4:
        one(*sys.argv[1:])
    else:
        write_json(OUT/"预算配置.json",LIMIT)
        es=[("e",str(i)) for i in ecom.partition()["formal"]]
        ts=[("t",str(i)) for i in SPLIT["all_task_ids"]]
        ns=[("n",f"N{i:02d}") for i in range(1,17)]
        jobs=[x[i] for i in range(50) for x in (es,ts,ns) if i<len(x)]
        assert len(set(jobs))==99
        write_json(OUT/"排期.json",jobs)
        with ThreadPoolExecutor(max_workers=int(os.getenv("RETAILOPS_FULL_PARALLEL","20"))) as pool:
            list(pool.map(pair,jobs if len(sys.argv)==1 else [j for j in jobs if j[0] in sys.argv[1]]))
