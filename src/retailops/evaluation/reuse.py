"""严格校验后复制开发集检查点到全量新目录，原生续跑只补缺失任务。"""
import random

from .environment import digest, read_json


def simulations(path):
    source = path / "native" / "zh-retail" / "results.json"
    raw = read_json(source)
    return raw.get("simulations") or [read_json(p) for p in sorted((source.parent / "simulations").glob("*.json"))]


def validate_reuse(source, target, source_sims):
    """校验配置、题目映射、每次试验种子与源结果完整性，不容许挑选成功题。"""
    for key in ("config", "effort", "upstream_commit", "split_digest", "num_trials", "environment"):
        if source.get(key) != target.get(key):
            raise ValueError("复用条件不一致：" + key)
    if source["split"] != "dev" or source["scope"] != "分组评测" or target["split"] != "all" or target["scope"] != "分组评测":
        raise ValueError("只允许完整开发集向完整50题扩展")
    source_map = dict(zip(source["task_ids"], source["local_task_ids"]))
    target_map = dict(zip(target["task_ids"], target["local_task_ids"]))
    if not source_map or any(target_map.get(k) != v for k, v in source_map.items()):
        raise ValueError("目标任务及本地化映射必须包含全部源任务")
    rng = random.Random(source["config"]["seed"])
    seeds = [rng.randint(0, 1000000) for _ in range(source["num_trials"])]
    expected = {(task, trial, seeds[trial]) for task in source["local_task_ids"] for trial in range(source["num_trials"])}
    observed = [(s["task_id"], s["trial"], s["seed"]) for s in source_sims]
    if len(observed) != len(set(observed)) or set(observed) != expected:
        raise ValueError("源结果任务、试次或种子不完整或重复，禁止选择性复用")
    if any((s.get("reward_info") or {}).get("reward") is None or s.get("termination_reason") in {"infrastructure_error", "unexpected_error", "agent_error", "user_error"} for s in source_sims):
        raise ValueError("源结果含未评分或基础设施失败，不能作为完整开发集复用")


def verify_reused_simulations(provenance, target_sims):
    indexed = {(s["task_id"], s["trial"]): s for s in target_sims}
    for record in provenance["simulations"]:
        actual = indexed.get((record["task_id"], record["trial"]))
        if actual is None or digest(actual) != record["sha256"]:
            raise ValueError("已复用轨迹缺失或被改写，禁止形成混合结果报告")
