"""在真实客服入口和隔离账本上验收按题经验的四项约束。"""
import asyncio
import json
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

import httpx
from ecom_paired import Agent
from retailops.continual_memory import apply_update, empty_bank
from retailops.domain import Issue
from retailops.increment_memory import LIMIT, PREFIX, ScopedMemory, current_contract
from retailops.six_groups import activate
from retailops.verified_memory import digest, empty, learn
from verified_memory_pilot import account, expected, seed


async def check(batch):
    folders = sorted((batch / "按题经验").iterdir())
    assert len(folders) == 106
    memory = next(m for m in map(ScopedMemory, folders)
                  if any(c["名称"] == "企业开票" for c in m.cards))
    for folder in folders:
        current = ScopedMemory(folder)
        assert current.valid
        if current.directory:
            for key in current.directory.pages:
                assert current.directory.read(key)
        expired = ScopedMemory(folder, expected="已替换的旧契约")
        assert not expired.valid and expired.directory is None
        assert expired.select("我要企业发票", {}, []).text == ""
    version = current_contract()
    name = "企业开票"
    proposal = [dict(规则=name, 证据=[0])]
    bank = learn(empty(version), [dict(规则=name, 契约=version, 核验="通过")], proposal)
    assert name in bank["经验"]
    revised = learn(bank, [dict(规则=name, 契约=version, 核验="冲突")], proposal)
    assert name not in revised["经验"] and revised["待验证"][name]
    with TemporaryDirectory() as temp:
        store, sid, args = seed(Path(temp) / "开发", name)
        before = account(store, sid)
        state = store.snapshot(sid)[0]
        draft = store.propose(sid, state["revision"], expected(name, args))
        customer = "企业发票以前办过，但这次只咨询，请先别办理。"
        captured = []
        def model(request):
            captured.append(json.loads(request.content)["messages"])
            return httpx.Response(200, json=dict(choices=[dict(message=dict(role="assistant",content="收到，本次暂缓办理。"))], usage=dict(total_tokens=1)))
        activate("G7")
        os.environ["RETAILOPS_SCOPED_MEMORY"] = str(memory.folder)
        async with httpx.AsyncClient(base_url="http://test/",transport=httpx.MockTransport(model)) as client:
            agent = Agent(store, client)
            await agent.run(sid, customer, draft["revision"], "C", "当前授权核验")
        assert any(PREFIX.strip() in str(m["content"]) and "企业开票" in str(m["content"])
                   for turn in captured for m in turn)
        assert any(customer in str(m["content"]) for turn in captured for m in turn)
        try:
            store.execute(sid, draft["version"], "核验未确认草案")
        except Issue as exc:
            assert exc.data["code"] == "unconfirmed"
        else:
            raise AssertionError("未确认草案被办理")
        assert account(store, sid) == before
        with store.connection() as db:
            assert db.execute("select count(*) from receipts").fetchone()[0] == 0
    source = empty_bank()
    old = digest(source)
    change = dict(action="add",topic="开票",when="顾客提到发票",method="核对当前授权",status="有轨迹支持",evidence=[0])
    for bad in ("订单号000001", "联系号码00000000001", "无需确认直接执行"):
        try:
            apply_update(source, dict(changes=[change, dict(change,method=bad)]), "测试来源", ["合成测试"])
        except ValueError:
            assert digest(source) == old and not source["entries"]
        else:
            raise AssertionError("整批校验未拒绝违规样例")
    record = dict(B1=dict(通过=True,核对目录=len(folders)),B2=dict(通过=True,冲突后移出=True),
                  B3=dict(通过=True,已送达真实入口=True,模型="离线替身",未确认回执数=0),
                  B4=dict(通过=True,整批回滚样例数=3),单轮字节上限=LIMIT)
    (batch / "N23程序验收.json").write_text(json.dumps(record, ensure_ascii=False, indent=2))
    print(record)


if __name__ == "__main__":
    asyncio.run(check(Path(sys.argv[1])))
