"""仅在指定实验账户的普通额度耗尽时兑换一次，所有重试沿用同一幂等键。"""
import argparse
import hashlib
import json
from pathlib import Path
import sqlite3
import time
from uuid import uuid4


def snapshot(raw):
    limit=(raw.get("rateLimitsByLimitId") or {}).get("codex") or raw.get("rateLimits") or {}
    account=raw.get("accountId")
    return dict(账户摘要=hashlib.sha256(account.encode()).hexdigest() if account else None,
                普通用量许可=raw.get("ordinaryUsageAllowed"),
                可用卡=(raw.get("rateLimitResetCredits") or {}).get("availableCount"),
                已达限制类型=limit.get("rateLimitReachedType"),
                窗口={k:limit[k] for k in ("primary","secondary") if limit.get(k)})


def exhausted(view,confirmed_rejection):
    full=any(w.get("usedPercent",-1)>=100 for w in view["窗口"].values())
    return full and (view["普通用量许可"] is False or
                     (view["普通用量许可"] is None and confirmed_rejection))


def handle(out,rpc,confirmed_rejection=False,observe_only=False):
    auth=json.loads((out/"重置卡授权.json").read_text())
    if auth.get("最多张数")!=1 or auth.get("本批一次授权") is not True:
        raise ValueError("本批缺少一次性重置授权")
    view=snapshot(rpc("account/rateLimits/read",{}))
    if not view["账户摘要"]:
        raise ValueError("当前账户身份未能核对")
    path=out/"重置卡执行.db"
    with sqlite3.connect(path,timeout=30) as db:
        db.execute("begin immediate")
        db.execute("create table if not exists redemption (id integer primary key check(id=1),account text,request text,status text,before_json text,after_json text)")
        db.execute("create table if not exists history (time real,status text,snapshot text)")
        db.execute("insert or ignore into redemption values(1,?,?,?,null,null)",(view["账户摘要"],str(uuid4()),"待触发"))
        account,key,status=db.execute("select account,request,status from redemption").fetchone()
        if account!=view["账户摘要"]:
            raise ValueError("额度账户与本批初始账户不符")
        safe={k:v for k,v in view.items() if k!="账户摘要"}
        db.execute("insert into history values(?,?,?)",(time.time(),status,json.dumps(safe,ensure_ascii=False)))
        if status in ("已兑换","无可用卡") or observe_only:
            return status,safe
        if status!="发起兑换" and not exhausted(view,confirmed_rejection):
            return status,safe
        if status!="发起兑换" and view["可用卡"]==0:
            return "无可用卡",safe
        db.execute("update redemption set status='发起兑换',before_json=coalesce(before_json,?) where id=1",(json.dumps(safe,ensure_ascii=False),))
    # 先持久化本次唯一请求，再调用官方接口，断线也不能产生第二个逻辑请求。
    result=rpc("account/rateLimitResetCredit/consume",{"idempotencyKey":key})["outcome"]
    final={"reset":"已兑换","alreadyRedeemed":"已兑换","nothingToReset":"待触发","noCredit":"无可用卡"}[result]
    with sqlite3.connect(path,timeout=30) as db:
        db.execute("update redemption set status=? where id=1 and status!='已兑换'",(final,))
        db.execute("insert into history values(?,?,?)",(time.time(),result,"{}"))
    after=snapshot(rpc("account/rateLimits/read",{}))
    if after["账户摘要"]!=account:
        raise ValueError("兑换后账户身份未能核对")
    after.pop("账户摘要")
    with sqlite3.connect(path,timeout=30) as db:
        db.execute("update redemption set after_json=? where id=1",(json.dumps(after,ensure_ascii=False),))
    return final,after


def account(out,check_only=False):
    import os
    from model_bridge.codex_bridge import CodexSession
    limits=out/"总预算.db"
    with sqlite3.connect(f"file:{limits}?mode=ro",uri=True) as db:
        stop=db.execute("select stop from run where id=1").fetchone()[0]
    with CodexSession(os.environ["RETAILOPS_CODEX_BIN"],out/"额度查询",30) as session:
        return handle(out,session.rpc,bool(stop and "账户用量" in stop),check_only)


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("batch",type=Path)
    parser.add_argument("--observe",action="store_true")
    args=parser.parse_args()
    print(account(args.batch.resolve()/"执行",args.observe),flush=True)
