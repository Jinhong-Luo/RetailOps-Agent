"""使用上游原始reward汇总；缺失和失败不移出分母。"""
import argparse
import json
from pathlib import Path

from common import ROOT, write_json
from retailops.evaluation.scoring import load_run, select, summarize, verify_transport


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("run_dirs", nargs="+", type=Path)
    parser.add_argument("--output", type=Path, default=ROOT / "reports" / "baseline-summary.json")
    args = parser.parse_args()
    rows = [load_run(p) for p in args.run_dirs]
    report = {"runs": rows, "selection": select(rows), "description": "官方中文零售50题中的指定集合；不代表整个tau基准。完整运行前没有成绩结论。"}
    write_json(args.output, report)
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
