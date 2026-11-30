"""从原始可见请求、回执中定位配对得分变化题的首个可证实分歧。"""
import json
from pathlib import Path
from six_report import lines
from common import read_json,write_json


def sequence(folder):
    requests={r["序"]:r for r in lines(folder/"请求.jsonl")}
    output=[]
    service_seen=set()
    for row in lines(folder/"回包.jsonl"):
        if row["角色"]=="评分":
            continue
        body=requests[row["序"]]["正文"]
        if row["角色"]=="客服":
            for m in body["messages"]:
                for call in m.get("tool_calls",[]) or []:
                    ident=call.get("id","")
                    if not ident.startswith("read_") or ident in service_seen:
                        continue
                    service_seen.add(ident)
                    fn=call["function"]
                    output.append(dict(角色="服务",工具=fn["name"],参数=json.loads(fn["arguments"]),请求序=row["序"]))
        answer=row["消息"]
        for call in answer.get("tool_calls",[]) or []:
            fn=call["function"]
            output.append(dict(角色=row["角色"],工具=fn["name"],参数=json.loads(fn["arguments"]),请求序=row["序"]))
        if answer.get("content"):
            output.append(dict(角色=row["角色"],话语=answer["content"],请求序=row["序"]))
    return output


def first(left,right):
    for i in range(max(len(left),len(right))):
        a=left[i] if i<len(left) else None
        b=right[i] if i<len(right) else None
        def payload(v):
            return {k:x for k,x in v.items() if k!="请求序"} if v else None
        if payload(a)!=payload(b):
            return dict(对齐序号=i+1,改动组=a,参照组=b)
    return None


def audit(batch):
    root=batch/"执行"/"正式"
    dst=batch/"执行"/"汇总"
    scores={r["位置"]:r for r in read_json(dst/"逐位置.json")}
    matches=read_json(dst/"配对及差值.json")
    cache={};result=[]
    for suite,pairs in matches.items():
        if suite=="ECom 指定商品资料":
            continue
        for name,info in pairs.items():
            a,b=name.split("/")
            for sign in ("仅改动组过","仅参照组过"):
                for key in info["题号"].get(sign,[]):
                    ids=[key+"-"+g+"-R1" for g in (a,b)]
                    for pos in ids:
                        if pos not in cache:
                            cache[pos]=sequence(root/scores[pos]["答题目录"])
                    result.append(dict(题集=suite,比较=name,题号=key,方向=sign,位置=ids,
                                       首个可见分歧=first(cache[ids[0]],cache[ids[1]])))
    write_json(dst/"逐题可见分歧.json",result)
    return len(result)

if __name__=="__main__":
    import sys
    print("已复查的变化对",audit(Path(sys.argv[1]).resolve()))
