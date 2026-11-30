"""守候一个既定批次，按服务器台账在一次额度恢复后继续缺失位置。"""
import fcntl
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import time
from six_reset import account
from six_audit import audit
from six_report import report


def mark(out,event,**fields):
    with (out/"批次监督.jsonl").open("a") as f:
        print(json.dumps(dict(时间=time.time(),事件=event,**fields),ensure_ascii=False),file=f)


def run(batch,repo):
    out=batch/"执行"
    guard=(out/"批次监督锁").open("a")
    fcntl.flock(guard,fcntl.LOCK_EX|fcntl.LOCK_NB)
    env=dict(os.environ,PYTHONPATH=os.pathsep.join(map(str,[repo,repo/"scripts"])))
    last_observed=0
    while True:
        with (out/"调度器.log").open("a") as f:
            proc=subprocess.Popen([str(repo/".venv/bin/python"),str(repo/"scripts/six_dispatch.py"),str(batch)],
                                  cwd=repo,env=env,stdout=f,stderr=f)
            mark(out,"启动调度",进程=proc.pid)
            while proc.poll() is None:
                if time.monotonic()-last_observed>=180:
                    try:
                        state,view=account(out,check_only=True)
                        mark(out,"额度观测",卡状态=state,普通用量许可=view["普通用量许可"],窗口=view["窗口"])
                    except Exception as exc:
                        mark(out,"额度读取失败",类型=type(exc).__name__)
                    last_observed=time.monotonic()
                time.sleep(8)
        code=proc.returncode
        report(batch)
        audit(batch)
        state=json.loads((out/"调度状态.json").read_text())
        reason=state["预算"]["停止原因"]
        if not code and reason and "上游工作区路由不可用" in reason:
            # 等原 SSH 回环通道恢复。登录状态和普通额度均以同一账户的服务端回报为准。
            for delay in (10,30,60,60):
                time.sleep(delay)
                try:
                    _,view=account(out,check_only=True)
                except Exception:
                    continue
                if view["普通用量许可"] is not True:
                    continue
                with sqlite3.connect(out/"总预算.db") as db:
                    db.execute("begin immediate")
                    db.execute("create table if not exists route_resume (time real)")
                    recent=db.execute("select count(*) from route_resume where time>?",(time.time()-3600,)).fetchone()[0]
                    if recent>=3:
                        mark(out,"路由恢复次数达到本小时上限，保留断点")
                        return
                    changed=db.execute("update run set stop=null where id=1 and stop=?",(reason,)).rowcount
                    if changed:
                        db.execute("insert into route_resume values(?)",(time.time(),))
                if changed:
                    mark(out,"同账户网络恢复，仅续跑缺分位置")
                    break
            else:
                mark(out,"上游路由仍不可用")
                return
            continue
        if code or not reason or "账户用量或频率额度不足" not in reason:
            mark(out,"本次调度结束",退出码=code,原因=state["停止原因"],完成=state["正式完成"])
            return
        with sqlite3.connect(out/"总预算.db") as db:
            db.execute("create table if not exists reset_resume (id integer primary key check(id=1),time real)")
            if db.execute("select 1 from reset_resume").fetchone():
                mark(out,"一次重置已使用，再次遇限",原因=reason)
                return
        for delay in (0,20,60):
            time.sleep(delay)
            try:
                card,view=account(out)
            except Exception as exc:
                mark(out,"重置状态待复核",类型=type(exc).__name__)
                continue
            if card=="已兑换" and view["普通用量许可"] is True:
                break
            mark(out,"额度尚未恢复",卡状态=card,窗口=view["窗口"])
        else:
            mark(out,"停止发新，保留额度断点")
            return
        with sqlite3.connect(out/"总预算.db") as db:
            db.execute("begin immediate")
            row=db.execute("select stop from run where id=1").fetchone()
            if row!=(reason,):
                mark(out,"停止原因已变化，保留台账")
                return
            db.execute("insert into reset_resume values(1,?)",(time.time(),))
            db.execute("update run set stop=null where id=1")
        mark(out,"已核验普通用量恢复，按冻结排期续跑",卡状态=card)

if __name__=="__main__":
    os.umask(0o077)
    run(Path(sys.argv[1]).resolve(),Path(sys.argv[2]).resolve())
