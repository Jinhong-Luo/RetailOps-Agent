"""从本批真实终态和冻结判分表准备增量业务评审。"""
import argparse
import json
import shutil
from pathlib import Path

from six_business_evidence import custom_trail, digest, ecom_source, ecom_trail, read, save, tau_trail


def prepare(batch, previous, repo):
    plan = read(next(batch.glob("*排期.json")))
    base = batch / "执行"
    target = base / "业务终评"
    group_ids = [g["组号"] for g in plan["组别"]]
    jobs = {p["位置"]: p for p in plan["正式对话位置"]}
    if len(jobs) != 106 * len(group_ids):
        raise ValueError("增量位置不完整")
    for folder in ("题源", "判分表", "政策复查判分表"):
        shutil.copytree(previous / folder, target / folder, dirs_exist_ok=True)
    index, checks, metrics = {}, [], []
    for q in plan["正式题目"]:
        key, suite = q["题键"], q["题集"]
        task = read(target / "题源" / (key + ".json"))
        if suite == "ECom":
            source, initial, expected = ecom_source(repo, q["原题号"])
            if digest(source) != digest(task):
                raise ValueError(key + " 的上游题源与冻结题卡不同")
        for group in group_ids:
            slot = f"{key}-{group}-R1"
            result_file, = (base / "正式" / slot).glob("尝试*/结果.json")
            result = read(result_file)
            attempt = result_file.parent
            folder = attempt.parent / result.get("答题证据", attempt.name)
            if suite == "τ-bench":
                trail = tau_trail(folder)
            elif suite == "ECom":
                trail = ecom_trail(folder, result, initial, expected)
            else:
                trail = custom_trail(folder, result)
            trail.add("证据目录完整性", dict(已纳入="正式对话及可得的业务事件、工具调用、账本或上游终态比较",
                                   说明="显式标注省略的长回执不可用于证明某个细节没有出现。服务事件与可见对话是独立有序的视图。"))
            packet = {"证据": trail.items}
            save(target / "证据" / (slot + ".json"), packet)
            index[slot] = dict(来源=str(folder.relative_to(base)), 题源摘要=digest(task), 证据摘要=digest(packet))
            checks.append(dict(位置=slot, 题键=key, 题集=suite, 组号=group, 复核分=result["score"], 冻结分=result["score"]))
            requests = [json.loads(l) for l in (folder / "回包.jsonl").open() if l.strip()]
            agent = [x for x in requests if x["角色"] == "客服"]
            amounts = {tag: sum((x.get("用量") or {}).get(k, 0) for x in agent) for tag,k in
                       [("客服输入","inputTokens"),("客服缓存输入","cachedInputTokens"),("客服输出","outputTokens")]}
            amounts.update(客服请求=len(agent), 本次用时秒=result["秒"])
            metrics.append(dict(位置=slot, 指标=amounts, 分项={}))
    save(target / "证据索引.json", index)
    save(target / "增量位置.json", sorted(jobs))
    save(base / "汇总/N13业务复核版/六组逐位置复核分数.json", {"逐位置": checks})
    save(base / "汇总/逐位置.json", metrics)
    print("已准备", len(index), "份评分证据", flush=True)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for name in ("batch", "previous", "repo"):
        p.add_argument(name, type=Path)
    a = p.parse_args()
    prepare(a.batch, a.previous, a.repo)
