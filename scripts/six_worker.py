"""每个进程仅处理一个位置和一次尝试。正式零分由上游评分器返回。"""
import asyncio
from contextlib import contextmanager
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
import time
from unittest.mock import patch

from common import ROOT, UPSTREAM, read_json, write_json
from retailops.six_groups import activate
from run_baseline import child_env, make_command


@contextmanager
def gateway(batch,folder,suite):
    node=Path.home()/".nvm/versions/node/v24.21.0/bin"
    token=secrets.token_urlsafe(32)
    os.environ.update(CODEX_BRIDGE_TOKEN=token,OPENAI_API_KEY=token)
    env=dict(os.environ,PATH=str(node)+":"+os.environ["PATH"],RETAILOPS_BRIDGE_MODEL="gpt-6.2-sol",
             RETAILOPS_CODEX_BIN=os.environ.get("RETAILOPS_CODEX_BIN",str(node/"codex")))
    if proxy := os.environ.get("RETAILOPS_BATCH_PROXY"):
        env.update(HTTPS_PROXY=proxy,HTTP_PROXY=proxy,NO_PROXY="127.0.0.1,localhost")
    with (folder/"桥.log").open("a") as log:
        proc=subprocess.Popen([sys.executable,str(ROOT/"scripts/six_gateway.py"),str(batch),str(folder),suite],
                              env=env,stdout=log,stderr=log)
        try:
            for _ in range(200):
                if proc.poll() is not None:
                    raise RuntimeError("位置桥启动失败")
                if (folder/"端口").exists():
                    break
                time.sleep(.1)
            port=int((folder/"端口").read_text())
            os.environ["OPENAI_API_BASE"]=f"http://127.0.0.1:{port}/v1"
            yield
        finally:
            proc.terminate()
            proc.wait(timeout=20)


def tau(task,key,folder):
    cfg=read_json(ROOT/"configs/customer_button.json")
    cfg["agent_model"]=cfg["user_model"]=cfg["judge_override"]["model"]="openai/gpt-6.2-sol"
    cfg.update(num_trials=1,max_concurrency=1,max_retries=0,api_base=os.environ["OPENAI_API_BASE"])
    if key=="G1":
        cfg["agent"]="llm_agent"
        cfg.pop("user",None)
    env=child_env(cfg)
    env.update(RETAILOPS_SIX_TIMING="1",RETAILOPS_OFFICIAL_SERVICE=str(int(key!="G1")),RETAILOPS_CUSTOMER_BUTTON=str(int(key!="G1")),
               RETAILOPS_ALIGNED_TRACE=str(folder/"事件.json"),LITELLM_LOCAL_MODEL_COST_MAP="True",
               PYTHONPATH=os.pathsep.join(map(str,[ROOT/"runtime",ROOT,UPSTREAM/"src"])))
    with (folder/"原生.log").open("a") as log:
        subprocess.run(make_command(cfg,"medium",[task],folder/"native"),cwd=UPSTREAM,env=env,stdout=log,stderr=log,check=True)
    sim,=read_json(folder/"native/zh-retail/results.json")["simulations"]
    if sim["task_id"].split("_")[0]!=task:
        raise ValueError("上游题号不符")
    if sim["termination_reason"]=="infrastructure_error" or not sim["messages"] or sim.get("reward_info") is None:
        info=sim.get("info") or {}
        write_json(folder/"上游异常.json",dict(终止=sim["termination_reason"],轨迹条数=len(sim["messages"]),
                                            异常类型=info.get("error_type"),题号=task))
        raise RuntimeError("上游未返回有效评分")
    if sim["termination_reason"] in ("agent_error","user_error","error"):
        raise ValueError("原生轨迹异常终止")
    return dict(score=sim["reward_info"]["reward"],termination=sim["termination_reason"])


def main(batch,folder,job):
    os.umask(0o077)
    spec=read_json(job)
    key=spec["组号"]
    group=activate(key)
    if group.memory != "关闭":
        root=(batch/"按题经验").resolve()
        memory_folder=(root/spec["题键"]).resolve()
        if memory_folder.parent!=root or not (memory_folder/"snapshot.json").is_file():
            raise ValueError("缺少本题独立的脱敏记忆快照")
        os.environ["RETAILOPS_SCOPED_MEMORY"]=str(memory_folder)
    suite=spec["题集"]
    begin=time.monotonic()
    with gateway(batch,folder,suite):
        if suite=="τ-bench":
            result=tau(str(spec["原题号"]),key,folder)
        elif suite.startswith("ECom"):
            import ecom_paired as ecom
            with patch("envs.story.env.OFFLINE_CACHE_DIR",str(folder/"上游沙盒")):
                result=asyncio.run(ecom.episode(int(spec["原题号"]),0,"old" if key=="G1" else "button",folder,context_mode=group.context))
        else:
            from six_score import custom,grade
            import httpx
            cases=read_json(next(batch.glob("*v2*.json")))["场景"]
            case=next(r for r in cases if r["编号"]==spec["题键"])
            sources=[f.parent for f in sorted(folder.parent.glob("尝试*/终态.json")) if f.parent!=folder and (f.parent/"事件.json").exists() and (f.parent/"逐轮.json").exists()]
            if sources:
                source=sources[0]
                async def rescore():
                    async with httpx.AsyncClient(base_url=os.environ["OPENAI_API_BASE"]+"/",trust_env=False,timeout=300,
                            headers={"Authorization":"Bearer "+os.environ["OPENAI_API_KEY"]}) as client:
                        return await grade(case,source,folder,read_json(source/"逐轮.json"),client)
                result=asyncio.run(rescore())
                result["答题证据"]=source.name
            elif key=="G1":
                from six_native_readonly import run as native
                turns=native(case,folder)
                async def grade_native():
                    async with httpx.AsyncClient(base_url=os.environ["OPENAI_API_BASE"]+"/",trust_env=False,timeout=300,
                            headers={"Authorization":"Bearer "+os.environ["OPENAI_API_KEY"]}) as client:
                        return await grade(case,folder,folder,turns,client)
                result=asyncio.run(grade_native())
            else:
                result=asyncio.run(custom(case,folder))
    if (folder/"异常.jsonl").exists():
        raise RuntimeError("本次有模型异常，保留整次轨迹以供复核")
    if result["score"] is None and result.get("语义判定")=="未知":
        result["状态"]="证据不足"
    elif result["score"] not in (0,1):
        raise ValueError("尚无可核验评分")
    result.update(位置=spec["位置"],秒=time.monotonic()-begin)
    dest=folder/"结果.tmp"
    write_json(dest,result)
    dest.replace(folder/"结果.json")

if __name__=="__main__":
    import httpx
    batch,folder,job=(Path(p).resolve() for p in sys.argv[1:])
    try:
        main(batch,folder,job)
    except Exception as exc:
        # 原生对话、文字授权核对和独立评分共用同一套传输异常记账。
        # 保留原始异常；调度器只在账本仍允许时重试。
        status=getattr(exc,"status_code",None)
        if isinstance(exc,httpx.HTTPStatusError):
            status=exc.response.status_code
        if isinstance(exc,httpx.TransportError) or status in (502,503,504):
            write_json(folder/"上游异常.json",dict(终止="infrastructure_error",异常类型=type(exc).__name__,HTTP状态=status))
        raise
