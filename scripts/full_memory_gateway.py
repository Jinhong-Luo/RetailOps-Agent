"""每个答题进程独占回环桥，所有桥在发出推理前共用同一笔持久化预算。"""
import json
import os
import sys
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from model_bridge import codex_bridge
from retailops.memory_budget import ModelBudget


def serve(folder):
    limits = json.loads((folder.parent / "预算配置.json").read_bytes())
    budget = ModelBudget(folder.parent / "总预算.db",limits)
    original = codex_bridge.CodexSession.complete

    def complete(session,body,effort):
        if effort != "medium" or codex_bridge.MODEL != "gpt-6.2-sol":
            raise ValueError("答题模型或档位不符")
        messages = body["messages"]
        system = [m.get("content") or "" for m in messages if m["role"]=="system"]
        service = any("你是中文零售助手" in s for s in system)
        menu = any("已验证经验目录" in s for s in system)
        reads = [m.get("content") or "" for m in messages if m["role"]=="tool" and "已验证经验正文：" in str(m.get("content"))]
        if menu != (service and folder.name.endswith("-开")) or (reads and not menu):
            raise ValueError("组别或角色的目录隔离异常")
        role = "客服" if service else "裁判" if any("评分员" in s for s in system) else "顾客或原生裁判"
        try:
            call = budget.reserve(folder.name, dict(输入=body,包装预留=" "*30000))
        except RuntimeError as exc:
            raise ValueError(str(exc)) from exc
        try:
            msg, usage = original(session,body,effort)
        except Exception as exc:
            budget.finish(call,httpx.Response(502,text=str(exc)))
            raise
        budget.finish(call,httpx.Response(200,json={"usage":{"total_tokens":usage["totalTokens"] if usage else None}}))
        calls = [c["function"] for c in msg.get("tool_calls") or []]
        row = dict(序=call,角色=role,用量=usage["totalTokens"],目录=menu,正文=bool(reads),
                   动作=[f["name"] for f in calls],选页=[f["arguments"] for f in calls if f["name"]=="read_task_wiki"])
        with (folder/"用量.jsonl").open("a") as stream:
            print(json.dumps(row,ensure_ascii=False),file=stream)
        return msg,usage

    codex_bridge.CodexSession.complete = complete
    class Server(codex_bridge.BridgeServer):
        def __init__(self,args):
            super().__init__(args)
            tmp = folder / "端口.tmp"
            tmp.write_text(str(self.server_port))
            tmp.replace(folder/"端口")
    codex_bridge.BridgeServer = Server
    sys.argv = [__file__,"--port","0","--codex",os.environ["RETAILOPS_CODEX_BIN"],
                "--runtime-dir",str(folder/"桥运行"),"--timeout","180"]
    codex_bridge.main()


if __name__=="__main__":
    serve(Path(sys.argv[1]))
