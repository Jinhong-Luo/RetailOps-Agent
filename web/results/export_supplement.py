"""从正式评分版提取逐题结论实际引用的补充证据，供离线页面使用。"""
import argparse
import json
from pathlib import Path
import sys


def export(batch, scoring_source):
    # packet 与当时评分员读取的材料共用，只导出最终判分实际引用的补充项。
    sys.path[:0] = [str(scoring_source / "scripts"), str(scoring_source)]
    from six_applicability_review import packet

    execution = batch / "执行"
    old = execution / "业务评价第二版"
    latest = execution / "适用性复核-20261202/逐位置复核依据.json"
    index = json.loads((old / "证据索引.json").read_text(encoding="utf-8"))
    output = {}
    for row in json.loads(latest.read_text(encoding="utf-8")):
        references = {ref for goal in row["目标明细"] for ref in goal["引用"] if ref.startswith("S")}
        if references:
            position = row["位置"]
            records = packet(old, position, index)
            output[position] = [[ref, *records[ref]] for ref in sorted(references)]
    path = batch / "页面资料/补充评分证据.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(output, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--batch", required=True, type=Path, help="服务器上的完整冻结批次")
    parser.add_argument("--scoring-source", required=True, type=Path, help="冻结评分源码工作树")
    args = parser.parse_args()
    export(args.batch.resolve(), args.scoring_source.resolve())
