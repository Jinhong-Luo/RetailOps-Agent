"""在本机为展示台创建隔离测试会话。只复用项目服务和冻结题的初始环境。"""
import argparse
import json
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[2]
BATCH = ROOT / "reports/六组全量实验-20261201"
FIXTURES = ROOT / "reports/实验源码/六组运行版/scripts"


def prepare():
    import site
    site.addsitedir(str(ROOT / "runs/showcase-win"))
    sys.path[:0] = [str(ROOT / name) for name in ("src", "scripts", "runtime")]
    sys.path.extend([str(FIXTURES), str(ROOT / "runs/showcase-mcp"), str(ROOT / "runs/showcase-deps")])
    os.environ.update(RETAILOPS_UI_DIR=str(BATCH), LITELLM_LOCAL_MODEL_COST_MAP="True",
                      OPENAI_AGENTS_DISABLE_TRACING="1", LANGCHAIN_TRACING_V2="false")
    from retailops.core.six_groups import activate
    from retailops.adapters.tau_bench.domain import Domain
    from retailops.adapters.sqlite import Store
    activate("G2")
    datasets = json.loads((BATCH / "audit_chunks/datasets.json").read_bytes())
    local = {x["编号"]: x for x in datasets["custom"]["场景"]}
    zh = {x["task_id"]: x for x in datasets["tauZh50"]}
    retail = Domain()

    class DemoStore(Store):
        def open(self, email):
            self.token = super().open(email)
            return self.token

    def create(key, folder):
        if key not in datasets["sources"]:
            raise ValueError("只允许参评题")
        if key in zh:
            user, = zh[key]["related_env"]["users"].values()
            store = DemoStore(folder / "business.db", retail)
            store.open(user["email"])
            return store
        import ecom_paired as ecom
        # 上游工具仅操作本会话的临时账本，禁止向上游初始文件回写。
        ecom.server.set_data = lambda data: None
        ecom.Store = DemoStore
        if key in local:
            import six_retail
            import six_shop
            spec = local[key]
            if spec["环境"].startswith("ECom"):
                return six_shop.setup(spec, folder)[1]
            domain, email = six_retail.fixture(spec)
            store = DemoStore(folder / "business.db", domain)
            sid = store.identifier(store.open(email))
            six_retail.prefix(spec, store, sid)
            return store
        env = ecom.MockStoryEnv(task_index=int(key.split("-")[1]), console_verbose=ecom.RunLogger(False))
        shop = ecom.Shop(env)
        ecom.enable_refund(shop)
        ecom.enable_product(shop)
        shop.scoped_waits = True
        store = DemoStore(folder / "business.db", shop)
        store.open(shop.uid)
        return store

    return datasets["sources"], create


def dashboard(folder, keys, create):
    from fastapi import HTTPException, Request
    from fastapi.responses import FileResponse, JSONResponse
    from retailops.api.application import create_app
    from retailops.core.agent import Agent
    from uuid import uuid4
    app = create_app(path=folder / "generic.db")
    origin_hosts = {"localhost", "127.0.0.1", "::1"}
    allowed = {f"{key}-G{g}-R1.js" for key in keys for g in range(1, 7)}

    @app.middleware("http")
    async def local_only(request: Request, call_next):
        origin = request.headers.get("origin")
        if request.url.hostname not in origin_hosts or (origin and origin != str(request.base_url).rstrip("/")):
            return JSONResponse({"reason": "仅限本机同源访问"}, status_code=403)
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        response.headers["Cross-Origin-Resource-Policy"] = "same-origin"
        return response

    @app.get("/audit_chunks/calls/{name}")
    async def calls(name: str):
        if name not in allowed:
            raise HTTPException(404)
        return FileResponse(BATCH / "audit_chunks/calls" / name)

    @app.post("/demo/{key}")
    async def start(key: str):
        if key not in keys:
            raise HTTPException(404, "仅支持参评题")
        if app.state.agent.active:
            raise HTTPException(409, "请等待上轮答复或取消生成")
        work = folder / uuid4().hex
        work.mkdir()
        store = create(key, work)
        agent = Agent(store, app.state.agent.client, timeout=120)
        if hasattr(store.domain, "uid"):
            agent.schemas = [s for s in agent.schemas if s["function"]["name"] != "find_variants"]
        app.state.store, app.state.agent = store, agent
        return {"token": store.token, "case": key}

    return app


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="仅检查全部题目初始化，不发送模型请求")
    args = parser.parse_args()
    keys, create = prepare()
    with TemporaryDirectory(dir=ROOT / "runs") as temp:
        folder = Path(temp)
        if args.check:
            for key in keys:
                work = folder / key
                work.mkdir()
                store = create(key, work)
                state = store.snapshot(store.identifier(store.token))[0]
                assert "revision" in state
            print("独立初始化通过", len(keys))
        else:
            import uvicorn
            if urlparse(os.getenv("RETAILOPS_BRIDGE_URL", "http://127.0.0.1:18863/v1/")).hostname not in {"localhost", "127.0.0.1", "::1"}:
                raise ValueError("展示模式仅接受本机模型桥")
            print("打开 http://127.0.0.1:8014/#experience?case=N13&group=G2&mode=live 选择题目。按 Ctrl+C 结束。")
            uvicorn.run(dashboard(folder, keys, create), host="127.0.0.1", port=8014, access_log=False)
