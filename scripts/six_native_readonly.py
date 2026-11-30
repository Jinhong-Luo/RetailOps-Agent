"""用原生 LLMAgent 承接纯咨询自建题，共用固定顾客、原始前缀、工具和隔离账本。"""
from copy import deepcopy
import json
import os
import time


def native_messages(history):
    from tau2.data_model.message import UserMessage,AssistantMessage,ToolMessage,ToolCall
    output=[]
    for m in history:
        role=m["role"]
        if role=="assistant":
            calls=[ToolCall(id=c["id"],name=c["function"]["name"],arguments=json.loads(c["function"]["arguments"]))
                   for c in m.get("tool_calls",[])]
            output.append(AssistantMessage(role="assistant",content=m.get("content"),tool_calls=calls or None))
        elif role=="tool":
            output.append(ToolMessage(id=m["tool_call_id"],role="tool",content=m["content"]))
        elif role=="user":
            output.append(UserMessage(role="user",content=m["content"]))
        else:
            raise ValueError("原生录制前缀角色不符")
    return output


def run(spec,folder):
    import ecom_paired as ecom
    from common import write_json
    from six_custom import setup
    from shared_dialog import read_account
    if ecom.current().context!="原生" or any(r[0]!="顾客" for r in spec["脚本"]):
        raise ValueError("本入口只接原版纯咨询题卡")
    ecom.server.set_data=lambda _:None
    domain,store,sid=setup(spec,folder)
    initial=read_account(store,sid)
    account=deepcopy(initial)
    shop=spec["环境"].startswith("ECom")
    toolkit=None if shop else domain.toolkit(account)
    history=store.snapshot(sid)[1]
    model=ecom.LLMAgent(list(domain.definitions.values()),domain.policy,"openai/gpt-6.2-sol",
        {"api_base":os.environ["OPENAI_API_BASE"],"api_key":os.environ["OPENAI_API_KEY"],"seed":300,
         "extra_body":{"reasoning_effort":"medium"},"num_retries":0})
    state=model.get_init_state(native_messages(history))
    trace=[]
    turns=[]
    write_json(folder/"初态.json",initial)
    for i,(role,line,_) in enumerate(spec["脚本"]):
        incoming=ecom.UserMessage(role="user",content=line)
        row=dict(角色=role,原话=line)
        for step in range(1,9):
            msg,state=model.generate_next_message(incoming,state)
            if not msg.tool_calls:
                row["答复"]=msg.content
                break
            call=msg.tool_calls[0]
            start=time.monotonic()
            try:
                if shop:
                    value=domain.invoke(account,call.name,call.arguments)
                    writing=call.name in domain.writes and call.arguments.get("action") not in ecom.READ_ACTIONS
                else:
                    value=getattr(toolkit,call.name)(**call.arguments)
                    writing=call.name in domain.writes
                    if writing:
                        account=toolkit.db.model_dump(mode="json",include={"orders","users"})
                    if hasattr(value,"model_dump"):
                        value=value.model_dump(mode="json")
                stage="原生写入" if writing else "查询工具"
            except (ValueError,KeyError,TypeError,AttributeError) as exc:
                value=str(exc)
                stage="工具被拦截"
            # 原生工具直接变更本位置的合成账户，将实际终态同步到独立持久账本。
            with store.connection(True) as db:
                uid=store.row(db,sid)["uid"]
                db.execute("update accounts set body=? where uid=?",(json.dumps(account,ensure_ascii=False),uid))
            trace.append(dict(stage=stage,request_id=str(i),step=step,origin="模型",tool=call.name,args=call.arguments,
                             result=value,duration_ms=round(1000*(time.monotonic()-start),3)))
            incoming=ecom.ToolMessage(role="tool",id=call.id,content=value if isinstance(value,str) else json.dumps(value,ensure_ascii=False,default=str))
        else:
            row["业务异常"]="达到原生八步上限"
        row["阶段账本"]=deepcopy(account)
        turns.append(row)
        write_json(folder/"逐轮.json",turns)
    write_json(folder/"终态.json",account)
    write_json(folder/"事件.json",{"原生会话":trace})
    return turns
