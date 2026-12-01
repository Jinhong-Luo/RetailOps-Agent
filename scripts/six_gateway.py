"""为一个位置分配本机回环端口，推理前在批次公用台账原子预留。"""
import json
import os
import sys
import time
from pathlib import Path
import httpx
from model_bridge import codex_bridge as bridge
from retailops.memory_budget import BudgetStopped, ModelBudget


def append(path, value):
    with path.open("a", encoding="utf8") as out:
        print(json.dumps(value,ensure_ascii=False), file=out)


def role_of(body, suite):
    system="\n".join(str(m.get("content","")) for m in body["messages"] if m["role"]=="system")
    if "固定顾客的文字授权核对员" in system:
        return "顾客"
    names={s["function"]["name"] for s in body.get("tools",[]) or []}
    if "propose_plan" in names or "customer service agent" in system.lower() or "find_user_id_by_email" in names:
        return "客服"
    if suite=="τ-bench":
        return "顾客" if "<scenario>" in system else "评分"
    if "独立评分员" in system:
        return "评分"
    return "顾客" if suite.startswith("ECom") else "客服"


def serve(batch,folder,suite):
    limits=json.loads((batch/"执行"/"预算配置.json").read_text())
    budget=ModelBudget(batch/"执行"/"总预算.db",limits)
    original=bridge.CodexSession.complete

    def call_once(session,body,effort,allow_format_retry):
        if effort!="medium" or bridge.MODEL!="gpt-6.2-sol":
            raise ValueError("模型或档位与冻结配置不符")
        role=role_of(body,suite)
        ident=str(folder.relative_to(batch/"执行"))
        try:
            call=budget.reserve(ident+"|"+role,dict(请求=body,桥包装预留=" "*100000))
        except BudgetStopped as exc:
            # 将预算拒绝写回共用账本，让调度器停止发放并保留准确原因。
            with budget.transaction() as db:
                db.execute("update run set stop=coalesce(stop, ?) where id=1",(str(exc),))
            raise bridge.BridgeError(str(exc)) from exc
        begin=time.monotonic()
        append(folder/"请求.jsonl",dict(序=call,角色=role,正文=body))
        try:
            message,usage=original(session,body,effort)
        except BaseException as exc:
            reason=str(exc)
            limited=any(x in reason.lower() for x in ("usage limit","rate limit","quota","usage_limit","429"))
            if isinstance(exc,json.JSONDecodeError):
                # 尚未向业务端交付模型动作，保留原请求的用量预留。
                with budget.transaction() as db:
                    db.execute("update calls set status=? where id=? and used is null",("桥接结构化响应无效",call))
                log="单次异常.jsonl" if allow_format_retry else "异常.jsonl"
                append(folder/log,dict(序=call,角色=role,说明=reason,秒=time.monotonic()-begin))
                raise
            if isinstance(exc,bridge.BridgeError) and reason=="Codex 请求超时":
                # 本地单次生成超时，用量未知，保留预留；其他会话可继续。
                with budget.transaction() as db:
                    db.execute("update calls set status=? where id=? and used is null",("桥接生成超时",call))
            else:
                budget.finish(call,httpx.Response(429 if limited else 502,text=reason))
            append(folder/"异常.jsonl",dict(序=call,角色=role,说明=reason,秒=time.monotonic()-begin))
            raise
        budget.finish(call,httpx.Response(200,json={"usage":{"total_tokens":usage.get("totalTokens") if usage else None}}))
        append(folder/"回包.jsonl",dict(序=call,角色=role,模型=bridge.MODEL,档位=effort,用量=usage,
            消息=message,秒=time.monotonic()-begin,采样已施加=False))
        return message,usage

    def complete(session,body,effort):
        try:
            return call_once(session,body,effort,True)
        except json.JSONDecodeError:
            if session.cancelled and session.cancelled():
                raise
        # 仅重取没有产生可执行业务动作的响应，每次生成分别预留和结算。
        with bridge.CodexSession(session.codex,session.runtime_dir,session.timeout) as fresh:
            fresh.cancelled=session.cancelled
            result=call_once(fresh,body,effort,False)
            for name in ("instruction_hashes","thread_ms","generation_ms","parse_ms"):
                setattr(session,name,getattr(fresh,name))
            return result

    bridge.CodexSession.complete=complete
    class Server(bridge.BridgeServer):
        def __init__(self,args):
            super().__init__(args)
            tmp=folder/"端口.tmp"
            tmp.write_text(str(self.server_port))
            tmp.replace(folder/"端口")
    bridge.BridgeServer=Server
    sys.argv=[__file__,"--port","0","--codex",os.environ["RETAILOPS_CODEX_BIN"],
              "--runtime-dir",str(folder/"桥运行"),"--timeout","360","--default-effort","medium"]
    bridge.main()

if __name__=="__main__":
    serve(Path(sys.argv[1]),Path(sys.argv[2]),sys.argv[3])
