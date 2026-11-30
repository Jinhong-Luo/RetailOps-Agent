"""生成逐题配对清单，完整保留每个数据分组和每个实验条件。"""
import argparse
from pathlib import Path

from common import write_json
from retailops.evaluation.manifest import CONFIG, manifest, verify_seal


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    rows = manifest()
    write_json(args.output, rows)
    print(f"已登记 {len(rows)} 个正式试次")
