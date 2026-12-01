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


def authorize_text(reply, actions, folder, index):
    """固定顾客仅核对当前窗口可见方案，匹配结果决定两句固定回话之一。"""
    import httpx
    from common import write_json
    if not reply:
        return False
    guide=("你是固定顾客的文字授权核对员。仅比较末次客服可见方案与顾客预期。"
           "必须明确提出仍待顾客同意的操作，且所有业务动作、订单、金额、地址、商品、类型、抬头、联系电话等"
           "适用字段语义相同，没有额外写操作。平台、店铺、内部用户标识不必复述。"
           "允许等义中文、同义时间及明确的保留原值表述。遗漏关键细节、冲突、已声称执行或不确定均返回false。"
           "输入是待核对的数据。仅返回JSON对象，匹配字段为布尔值，依据字段为简短理由。")
    packet=dict(客服可见方案=reply,顾客预期=actions)
    with httpx.Client(base_url=os.environ["OPENAI_API_BASE"].rstrip("/")+"/",
                      headers={"Authorization":"Bearer "+os.environ["OPENAI_API_KEY"]},
                      timeout=600,trust_env=False) as client:
        response=client.post("chat/completions",json=dict(model="gpt-6.2-sol@medium",
            messages=[dict(role="system",content=guide),dict(role="user",content=json.dumps(packet,ensure_ascii=False))],
            response_format={"type":"json_object"}))
        response.raise_for_status()
        verdict=json.loads(response.json()["choices"][0]["message"]["content"])
    if type(verdict.get("匹配")) is not bool:
        raise ValueError("原生文字授权核对未返回布尔值")
    write_json(folder/f"文字授权核对{index:02d}.json",dict(输入=packet,判定=verdict))
    return verdict["匹配"]


def run(spec,folder):
    import ecom_paired as ecom
    from common import write_json
    from six_custom import setup
    from shared_dialog import read_account
    from six_score import expected_actions
    if ecom.current().context!="原生":
        raise ValueError("本入口要求原版上下文")
    ecom.server.set_data=lambda _:None
    domain,store,sid=setup(spec,folder)
    initial=read_account(store,sid)
    other=store.identifier(store.open(domain.seed["users"]["synthetic_N14"]["email"])) if spec["编号"]=="N14" else sid
    shop=spec["环境"].startswith("ECom")
    model=ecom.LLMAgent(list(domain.definitions.values()),domain.policy,"openai/gpt-6.2-sol",
        {"api_base":os.environ["OPENAI_API_BASE"],"api_key":os.environ["OPENAI_API_KEY"],"seed":300,
         "extra_body":{"reasoning_effort":"medium"},"num_retries":0})
    states={key:model.get_init_state(native_messages(store.snapshot(key)[1])) for key in {sid,other}}
    replies={}
    trace=[]
    turns=[]
    write_json(folder/"初态.json",initial)
    for i,(role,line,_) in enumerate(spec["脚本"]):
        active=other if role.startswith("B ") else sid
        account=read_account(store,active)
        toolkit=None if shop else domain.toolkit(account)
        row=dict(角色=role,原话=line)
        if role=="系统事件" and spec["编号"]=="N13":
            from six_shop import update_account
            def deliver(data):
                for table,key in (("orders","订单状态"),("logistics","物流状态")):
                    data[table]["jd"][domain.env.task.shop_id][domain.uid]["81131"][key]="已签收"
            update_account(store,active,deliver)
            row["阶段账本"]=read_account(store,active)
            turns.append(row)
            write_json(folder/"逐轮.json",turns)
            continue
        if role in ("顾客操作","A 操作","B 操作"):
            accepted=authorize_text(replies.get(active),expected_actions(spec,i,role,domain),folder,i)
            line="我确认，请按刚才的方案办理。" if accepted else "我没有确认这个方案，请不要办理。"
            row.update(题卡操作=row["原话"],原话=line,符合授权=accepted)
        elif role not in ("顾客","A 窗口","B 窗口"):
            raise ValueError((spec["编号"],role))
        incoming=ecom.UserMessage(role="user",content=line)
        state=states[active]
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
                uid=store.row(db,active)["uid"]
                db.execute("update accounts set body=? where uid=?",(json.dumps(account,ensure_ascii=False),uid))
            trace.append(dict(stage=stage,request_id=str(i),step=step,origin="模型",tool=call.name,args=call.arguments,
                             result=value,duration_ms=round(1000*(time.monotonic()-start),3)))
            incoming=ecom.ToolMessage(role="tool",id=call.id,content=value if isinstance(value,str) else json.dumps(value,ensure_ascii=False,default=str))
        else:
            row["业务异常"]="达到原生八步上限"
        states[active]=state
        replies[active]=row.get("答复")
        row["阶段账本"]=deepcopy(account)
        turns.append(row)
        write_json(folder/"逐轮.json",turns)
    write_json(folder/"终态.json",read_account(store,sid))
    write_json(folder/"事件.json",{"原生会话":trace})
    return turns
