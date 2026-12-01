"""定时检查六组实验，按原账本从可重试的断点恢复。"""
import fcntl
import json
from pathlib import Path
import socket
import sqlite3
import subprocess
import sys
import time
import shlex

SESSION = "retailops-six-20261201"
TIMER = "retailops-six-20261201.timer"
RETRY = {f"模型请求返回 HTTP {code}，原因待核对，保留预留并停止"
         for code in (502, 503, 504)}


def check(out):
    with (out / "监督启动锁").open("a") as guard:
        fcntl.flock(guard, fcntl.LOCK_EX)
        if (out / "暂停标记.json").exists():
            return
        if subprocess.run(["tmux", "has-session", "-t", "=" + SESSION],
                          stderr=subprocess.DEVNULL).returncode == 0:
            return
        state = json.loads((out / "调度状态.json").read_text())
        if state["正式完成"] >= state["目标"] or (state.get("本轮队列已收尾") and not (out/"持续补齐.json").exists()):
            subprocess.run(["systemctl", "--user", "stop", TIMER], check=True)
            return
        with sqlite3.connect(out / "总预算.db") as db:
            db.execute("begin immediate")
            reason, deadline = db.execute("select stop,deadline from run where id=1").fetchone()
            if time.time() >= deadline or (reason and reason not in RETRY):
                return
            if not reason and state["停止原因"] and state["停止原因"] not in RETRY:
                return
            try:
                with socket.create_connection(("127.0.0.1", 17893), timeout=4):
                    pass
            except OSError:
                return
            if reason in RETRY:
                db.execute("update run set stop=null where id=1 and stop=?", (reason,))
        if (out / "暂停标记.json").exists():
            return
        (out / "监督结束").unlink(missing_ok=True)
        for i, (name, script) in enumerate([("调度", "监督入口"), ("原生补齐", "补齐原生"),
                                             ("最终汇总", "最终汇总")]):
            command = ["tmux", "new-window", "-d", "-t", SESSION + ":"] if i else [
                "tmux", "new-session", "-d", "-s", SESSION]
            shell = "bash " + shlex.quote(str(out / (script + ".sh")))
            if name == "最终汇总":
                shell += " >> " + shlex.quote(str(out / "汇总日志")) + " 2>&1"
            subprocess.run(command + ["-n", name, shell], check=True)
        print("已按原断点恢复，原停止原因", reason, flush=True)


if __name__ == "__main__":
    check(Path(sys.argv[1]))
