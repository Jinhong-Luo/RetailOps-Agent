"""业务状态的 JSON 编码与事件耗时。"""
import json
import time


def dump(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True)


def elapsed(start):
    return round((time.perf_counter() - start) * 1000, 3)
