"""依据实体关联与任务模板生成固定分组；运行前应人工核查模板覆盖。"""
import argparse
import hashlib

from common import ROOT, UPSTREAM, read_json, verify_upstream, write_json
from retailops.evaluation.splits import build_splits


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=str, default=str(ROOT / "data" / "splits.json"))
    args = parser.parse_args()
    lock = verify_upstream()
    data = UPSTREAM / "data" / "tau2"
    subset = read_json(data / "task_subsets" / "retail_50.json")
    regional = read_json(data / "multilingual" / "zh" / "regional" / "retail.json")
    result = build_splits(regional["tasks"], regional["metadata"], subset["task_ids"])
    result["upstream_commit"] = lock["commit"]
    result["regional_lf_sha256"] = hashlib.sha256((data / "multilingual" / "zh" / "regional" / "retail.json").read_bytes().replace(b"\r\n", b"\n")).hexdigest()
    write_json(args.output, result)
    print(result["counts"])


if __name__ == "__main__":
    main()
