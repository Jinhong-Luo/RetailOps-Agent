"""在当前批次有在途请求时观察额度归零事件，和正常续跑共用唯一兑换记录。"""
import json
from pathlib import Path
import sys
import time
from six_reset import account


def watch(batch):
    out=batch/"执行"
    limits=json.loads((out/"预算配置.json").read_text())
    while not (out/"监督结束").exists():
        state=json.loads((out/"调度状态.json").read_text())
        budget=state["预算"]
        if state["在途"] and budget["请求数"]<limits["calls"] and budget["已记录token"]+budget["未结预留"]<limits["tokens"]:
            try:
                status,view=account(out)
            except Exception as exc:
                with (out/"重置观察.log").open("a") as f:
                    print(time.time(),"同一幂等键待复核",type(exc).__name__,file=f)
            else:
                if status in ("已兑换","无可用卡"):
                    with (out/"重置观察.log").open("a") as f:
                        print(time.time(),status,"普通用量许可",view["普通用量许可"],file=f)
                    return
        time.sleep(45)

if __name__=="__main__":
    watch(Path(sys.argv[1]).resolve())
