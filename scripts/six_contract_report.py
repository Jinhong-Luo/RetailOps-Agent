"""冻结服务组织查询的实际覆盖和三类角色已回报的型号、档位。"""
import ast
import hashlib
from itertools import chain
from pathlib import Path
import sys

from common import write_json
from six_report import lines


def build(repo,batch):
    out=batch/"执行"
    text=(repo/"scripts/ecom_paired.py").read_text()
    tree=ast.parse(text)
    questions=next(ast.literal_eval(s.value) for s in tree.body if isinstance(s,ast.Assign)
                   and any(isinstance(t,ast.Name) and t.id=="PRODUCT_QUESTIONS" for t in s.targets))
    names={"opening_read","consultation_read","product_questions","exchange_activity"}
    source={s.name:ast.get_source_segment(text,s) for s in tree.body if isinstance(s,ast.FunctionDef) and s.name in names}
    rows={}
    for f in chain((out/"正式").glob("*/*/回包.jsonl"),(out/"连通").glob("*/*/回包.jsonl")):
        for r in lines(f):
            cfg=(r["角色"],r["模型"],r["档位"])
            record=rows.setdefault(cfg,dict(角色=cfg[0],模型=cfg[1],档位=cfg[2],请求=0,首次请求序=r["序"]))
            record["请求"]+=1
            record["首次请求序"]=min(record["首次请求序"],r["序"])
    assert all(m=="gpt-6.2-sol" and e=="medium" for _,m,e in rows)
    result=dict(覆盖=dict(开场=["get_user_info_tool","get_user_orders_info_tool","manage_order_tool 查询"],
                同轮产品问题=[dict(工具=n,匹配规则=q) for n,q in questions],
                其他=["换货成功回执关联的原购/换入赠品查询","京东E卡使用规则与限制查询","店铺优惠折扣查询"]),
                实际实现摘要={k:hashlib.sha256(v.encode()).hexdigest() for k,v in source.items()},
                实收模型配置=list(rows.values()),采样参数已施加=False,跨会话记忆=False)
    dest=out/"汇总";dest.mkdir(exist_ok=True)
    write_json(dest/"服务查询与模型核验.json",result)
    print([(r["角色"],r["请求"]) for r in rows.values()])

if __name__=="__main__":
    build(*(Path(s).resolve() for s in sys.argv[1:]))
