"""用录制客服动作复查 N08 的实际首屏、后页回执和 N09 的条款出处。"""
import asyncio
import json
import sys
from pathlib import Path
from tempfile import TemporaryDirectory


async def run(repo,batch):
    sys.path[:0]=[str(repo/"scripts"),str(repo)]
    import ecom_paired as ecom
    from common import read_json,write_json
    from six_custom import setup
    from retailops.six_groups import activate
    cases={r["编号"]:r for r in read_json(next(batch.glob("*v2*.json")))["场景"]}
    results=[]
    for name in ("G2","G3","G4","G5","G6"):
        group=activate(name)
        for case in ("N08","N09"):
            with TemporaryDirectory() as tmp:
                spec=cases[case]
                domain,store,sid=setup(spec,Path(tmp))
                seen=[]
                def mock(request):
                    data=json.loads(request.content)
                    seen.append(data)
                    if len(seen)==1 and group.evidence:
                        tool="find_variants" if case=="N08" else "search_policy"
                        args=dict(product_id="930801",options={},offset=12) if case=="N08" else dict(query="换货")
                        message=dict(role="assistant",content=None,tool_calls=[dict(id="证据查询",type="function",function=dict(name=tool,arguments=json.dumps(args,ensure_ascii=False)))])
                    else:
                        message=dict(role="assistant",content="已核对本次回执。")
                    return ecom.httpx.Response(200,json={"choices":[{"message":message}]})
                async with ecom.httpx.AsyncClient(base_url="http://offline/",transport=ecom.httpx.MockTransport(mock)) as client:
                    await ecom.Agent(store,client).run(sid,spec["脚本"][0][1],store.snapshot(sid)[0]["revision"],group.context,"核验")
                if case=="N08":
                    receipt=next(json.loads(m["content"]) for m in seen[0]["messages"] if m["role"]=="tool")
                    items=receipt["variants"]
                    if group.evidence:
                        assert len(items)==12 and not any(v["item_id"]=="93080118" for v in items)
                        second=next(json.loads(m["content"]) for m in seen[-1]["messages"] if m.get("tool_call_id")=="证据查询")
                        target=next(v for v in second["variants"] if v["item_id"]=="93080118")
                    else:
                        target=items["93080118"]
                    assert target["price"]==139 and target["available"] and target["options"]["接口"]=="USB-C"
                    results.append(dict(组=name,题=case,首屏数量=len(items),目标回执=target))
                else:
                    assert domain.policy in seen[0]["messages"][0]["content"]
                    sources=[]
                    if group.evidence:
                        sections=next(json.loads(m["content"]) for m in seen[-1]["messages"] if m.get("tool_call_id")=="证据查询")
                        sources=[x["source"] for x in sections]
                        assert sources and all(x["text"] for x in sections)
                    results.append(dict(组=name,题=case,原政策实收=True,查询来源=sources))
    write_json(batch/"执行"/"分页与政策离线实收.json",results)
    print("分页与政策实收验证",len(results))

if __name__=="__main__":
    asyncio.run(run(*(Path(p).resolve() for p in sys.argv[1:])))
