"""只在 N20 两个合成账本比较执行事务边界；保留业务预检、授权和实际工具。"""
import asyncio
from contextlib import contextmanager
import json
from pathlib import Path
import sqlite3
import sys
from threading import local
from unittest.mock import patch


async def main(repo,batch):
    sys.path[:0]=[str(repo/"scripts"),str(repo)]
    import ecom_paired as ecom
    from six_checks import replay,rebuild
    from retailops.six_groups import activate
    from common import read_json,write_json
    import os
    os.umask(0o077)
    os.environ.update(OPENAI_API_BASE="http://offline/v1",OPENAI_API_KEY="offline")
    activate("G2")
    ecom.server.set_data=lambda _:None
    root=batch/"执行"/"程序回放"
    spec=next(r for r in read_json(next(batch.glob("*v2*.json")))["场景"] if r["编号"]=="N20")
    for index,case in enumerate(("正常","故障"),1):
        folder=root/f"N20-B{index}-OFF"
        if (folder/"事务核验.json").exists():
            continue
        if folder.exists():
            raise ValueError("保留既有程序尝试，请使用新目录核验")
        target=(folder/"business.db").resolve()
        active=local()
        counts=[]
        original_connection=ecom.Store.connection
        original_execute=ecom.Store.execute

        def execute(store,sid,version,request):
            active.measured=store.path.resolve()==target
            try:
                return original_execute(store,sid,version,request)
            finally:
                active.measured=False

        @contextmanager
        def connection(store,write=False):
            if not (getattr(active,"measured",False) and write and store.path.resolve()==target):
                with original_connection(store,write) as db:
                    yield db
                return
            db=sqlite3.connect(target,isolation_level=None)
            db.row_factory=sqlite3.Row
            observed=[]
            db.set_trace_callback(lambda sql:observed.append(sql.split()[0].upper()))
            try:
                yield db
            finally:
                counts.append(dict(显式事务语句=sum(op in ("BEGIN","COMMIT","ROLLBACK") for op in observed),写账语句=observed.count("UPDATE")))
                db.close()

        with patch.object(ecom.Store,"execute",execute),patch.object(ecom.Store,"connection",connection):
            await replay(spec,"C",case,folder)
        data=read_json(folder/"证据.json")
        assert counts and all(r["显式事务语句"]==0 for r in counts)
        assert all(data["检查"].values())
        write_json(folder/"事务核验.json",dict(改变="执行期模拟账本短连接采用逐语句提交",执行记录=counts,
            仍生效="服务先在内存副本执行全部动作，第二项失败发生于写回数据库之前；成功回执去重仍生效。"))
        if index==2:
            rebuild(folder,folder/"重建")
            assert all(r["原回执一致"] for r in read_json(folder/"重建/证据.json")["回放"])
    print("N20 两个事务隔离对照已完成")

if __name__=="__main__":
    asyncio.run(main(*(Path(v).resolve() for v in sys.argv[1:])))
