"""在同一冻结规则下准备证据、完成业务终评并核查全部增量位置。"""
import argparse
import json
import os
from pathlib import Path
import subprocess
from time import time

from six_business_evidence import read, save


def run(batch, previous, repo, phase):
    scripts = Path(__file__).resolve().parent
    judge_python = repo / "runs/ecom-v1/venv/bin/python"
    tau_python = repo / ".venv/bin/python"
    review = batch / "执行/业务终评"
    final = batch / "执行/有效目标复核"
    env = dict(os.environ, PYTHONPATH=os.pathsep.join(map(str, (repo,repo/"runtime",repo/"scripts",scripts))),
               LITELLM_LOCAL_MODEL_COST_MAP="True", OPENBLAS_NUM_THREADS="1", OMP_NUM_THREADS="1",
               RETAILOPS_BRIDGE_MODEL="gpt-6.2-sol", PYTHONDONTWRITEBYTECODE="1", LOGURU_LEVEL="ERROR")
    plan = read(next(batch.glob("*排期.json")))
    expected = {r["位置"] for r in plan["正式对话位置"]}
    receipt = review / "准备验收.json"
    for dest in (review, final):
        (dest/"评分临时区").mkdir(parents=True,exist_ok=True)
    def execute(python, name, *args, extra_env=None):
        with (batch/"执行/业务终评日志.txt").open("a") as log:
            subprocess.run([str(python), str(scripts / name), *map(str,args)], cwd=repo,
                           env=extra_env or env, stdout=log, stderr=log, check=True)
    if not receipt.exists():
        execute(judge_python, "six_increment_evidence.py", batch, previous, repo)
        tau_env = {**env, "PYTHONPATH":env["PYTHONPATH"] + os.pathsep + str(repo/"vendor/tau2-bench/src")}
        execute(tau_python, "six_business_tau_ledger.py", review, extra_env=tau_env)
        index=read(review/"证据索引.json")
        assert set(index)==expected
        save(receipt,{"有效位置":len(index),"时间戳":time(),"评分器提交":subprocess.check_output(
            ["git","-C",str(scripts),"rev-parse","HEAD"],text=True).strip()})
    if set(read(review/"证据索引.json")) != expected:
        raise ValueError("证据索引与冻结排期不符")
    if phase == "prepare":
        return
    execute(judge_python, "six_business_v2.py", review, "--并发", 32)
    execute(judge_python, "six_business_ecom_policy.py", review)
    execute(judge_python, "six_business_report.py", review)
    execute(judge_python, "six_applicability_review.py", review, final)
    execute(judge_python, "six_applicability_review.py", review, final, "--替代处置")
    execute(judge_python, "six_applicability_report.py", review, final)
    rows = read(final/"逐位置复核依据.json")
    if len(rows)!=len(expected) or {r["位置"] for r in rows}!=expected:
        raise ValueError("有效目标复核有遗漏或重复位置")
    print("业务终评完成",len(rows),flush=True)


if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    for name in ("batch","previous","repo"):
        parser.add_argument(name,type=Path)
    parser.add_argument("phase",choices=("prepare","score"))
    args=parser.parse_args()
    run(args.batch,args.previous,args.repo,args.phase)
