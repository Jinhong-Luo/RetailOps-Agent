"""按原自建题输入重放无模型工程检查，隔离容器、模拟账本和盲读题面。"""
import asyncio
import importlib
import os
import sys
import time
from unittest.mock import patch

from common import ROOT, read_json, write_json
from full_memory_build import BATCH, OUT, catalog
from retailops.task_wiki import TaskWiki
from wiki_experiment import ecom, setup


async def main():
    sys.path.append(str(BATCH))
    replay=importlib.import_module("BC工程回放")
    queue=importlib.import_module("BC隔离与排队")
    recover=importlib.import_module("BC恢复回放")
    specs={s["编号"]:s for s in read_json(next(BATCH.glob("*新自建题库.json")))["场景"]}
    base=OUT/"工程回放"
    base.mkdir(exist_ok=True)
    setup()
    os.environ.update(OPENAI_API_BASE="http://127.0.0.1:18863/v1",OPENAI_API_KEY="offline-test")
    ecom.server.set_data=lambda _:None
    paths={"N17":["仅明细","附资金说明"],"N18":["正常","格式","归属","上游拒绝"],
           "N19":["原方案","改案"],"N20":["正常","故障"]}
    def pending(name):
        return not (base/name/"证据.json").exists()
    for case, names in paths.items():
        for name in names:
            key=f"{case}-C-{name}"
            if pending(key):
                await replay.replay(specs[case],"C",name,base/key)
    with patch.object(recover,"HERE",OUT),patch.object(recover.pilot,"ROOT",ROOT):
        if pending("N20-C-重建"):
            recover.rebuild("C")
        if pending("N24-C"):
            partial=base/"N24-C"
            if partial.exists():
                partial.rename(base/f"N24-未完成-{time.time_ns()}")
            def save_score(path,value):
                if path.name=="官方评分.json" and "运行器" in value:
                    value=dict(value,运行器提交=value["运行器"])
                write_json(path,value)
            with patch.object(recover.pilot,"write_json",save_score):
                recover.resume("C")
    for case, fn in [("N21",queue.pressure),("N22",queue.isolation)]:
        if pending(case+"-C"):
            dst=base/(case+"-C")
            if dst.exists():
                dst.rename(base/f"{case}-未完成-{time.time_ns()}")
            dst.mkdir(exist_ok=True)
            if case=="N22":
                async def mock_position(task,mode,memory,folder,budget,mock):
                    assert mock and not memory
                    folder.mkdir()
                    meter=queue.pilot.Meter(budget,folder,True)
                    return await ecom.episode(task,0,"button",folder,context_mode=mode,transport=meter.target)
                with patch.object(queue.pilot,"run_position",mock_position):
                    await fn(dst,"C")
            else:
                await fn(dst,"C")
    # 当前目录按批次发布，验证重放稳定和正文实读；整套源可信度及冲突撤回另列。
    dst=base/"N23-C"
    dst.mkdir(exist_ok=True)
    if pending("N23-C"):
        readers=[]
        for name in ("首次","重放"):
            catalog("新版自建","N23",dst/name)
            readers.append(TaskWiki(dst/name))
        first,second=readers
        checked=first.version==second.version and first.pages.keys()==second.pages.keys()
        assert checked and all(first.read(k)==second.read(k) for k in first.pages)
        write_json(dst/"证据.json",dict(重复发布目录一致=checked,已实际回读页数=len(first.pages),
                      完整符合=False,缺口="该批离线建库没有基于后续冲突事件撤回已发布条目的入口，题目要求的冲突及来源校验尚未完整满足。"))


if __name__=="__main__":
    asyncio.run(main())
