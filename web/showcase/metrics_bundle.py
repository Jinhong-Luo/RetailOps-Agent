"""读取冻结成绩、逐位置成本和独立专题，校验后构建展示数据。"""

import re
from collections import Counter
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from web.results import build as results
from src.retailops.core.plan_display import FIELDS, OPERATIONS

STAGES = ("frozen", "n13", "previous", "reviewed", "verdict")
COST = (
    "客服输入",
    "客服输出",
    "客服缓存输入",
    "客服请求",
    "服务发起查询",
    "模型发起查询",
    "服务开场查询",
    "服务后续查询",
    "客服等待秒",
    "本次用时秒",
)


def require(value, message):
    if not value:
        raise ValueError(message)


def capture(text, pattern):
    match = re.search(pattern, text)
    require(match, "专题原文缺少预期字段：" + pattern)
    return match.groups()


def history(reports):
    def read(name):
        return (reports / name).read_text(encoding="utf-8")

    service = read("服务验证报告.md")
    memory = read("专题实验/跨会话记忆实验归档.md")
    folder = "专题实验/八模块/b2cf403/"
    regression = read(folder + "零售50题冻结结果.md")
    rows = re.findall(r"\| tau-\d+ \| ([01]) \| ([01]) \| ([01]) \|", regression)
    require(len(rows) == 50, "历史回归分母异常")
    totals = [sum(map(int, column)) for column in zip(*rows)]
    require(totals == [36, 44, 45], "历史回归总分异常")
    modes = re.findall(r"\| ([ABC]) [^|]+ \| (\d+/\d+) \| ([\d,]+) \|", service)
    require(len(modes) == 3, "长对照缺组")
    latency = capture(
        service,
        r"模型往返中位数 ([\d.]+) 秒，其中桥接会话启动中位数 ([\d.]+) 秒、生成阶段中位数 ([\d.]+) 秒。服务侧业务工具执行中位数 ([\d.]+) 毫秒",
    )
    gates = capture(
        service, r"违规执行率 \*\*(\d+/\d+)\*\*，合法请求误拦截率 \*\*(\d+/\d+)"
    )
    wiki = read("专题实验/wiki对照.html")
    return dict(
        regression=totals,
        commit=capture(regression, r"冻结服务为 .([a-f0-9]{40})")[0][:7],
        regressionModel="原冻结表未列模型档位",
        improved=sum(c > a for a, b, c in rows),
        declined=sum(c < a for a, b, c in rows),
        modes=modes,
        latency=latency,
        serviceModel=capture(service, r"实际模型为 .([^ ]+?).、强度为 .(\w+)")[0],
        gates=gates,
        concurrency=capture(service, r"发出 (\d+) 个请求，(\d+) 个取得已有回执"),
        compatibility=capture(service, r"逐字段一致 \*\*(\d+/\d+)")[0],
        policy=capture(
            service, r"前三位 \*\*(\d+/\d+)\*\*，模型回答引用预期章节 \*\*(\d+/\d+)"
        ),
        memory=capture(
            memory,
            r"(\d+) 道题逐题对照，开启自主选读和关闭各办成 (\d+) 道。开组客服收到目录 (\d+) 次，打开正文 (\d+) 次",
        ),
        memorySuites=re.findall(
            r"\| (ECom 正式文本|τ-bench 中文零售|自建客服对话) \| (\d+/\d+) \| (\d+/\d+)",
            memory,
        ),
        wiki=re.findall(r"(\d+) 个候选页 <span>／</span> (\d+) 次主动读取", wiki),
        faults=[
            line.split(" | ")[0][2:]
            for line in read(folder + "离线专题.md").splitlines()
            if line.startswith("| D")
        ],
    )


def collect(batch):
    batch = batch.resolve()
    summary = batch / "执行/汇总"
    read = results.read
    data = read(batch / "逐题业务成绩.json")
    rebuilt, audit = results.collect(
        batch, ROOT / "data" / batch.name / "业务终评裁定.json"
    )
    require(data == rebuilt, "逐位置证据与冻结终评表不一致")
    costs = results.by_position(read(summary / "逐位置.json"))
    require(costs.keys() == audit.keys() and len(audit) == 636, "成本与证据位置不一致")
    checks = results.decisions.public_checks(audit, results.GOALS)
    special = read(batch / "执行/业务评价第二版/交付/汇总和专项.json")
    conflict = special["ECom参考动作与清单冲突"]
    questions = data["questions"]
    require(
        len(conflict) == 19
        and set(conflict) <= {q["id"] for q in questions if q["suite"] == "ECom"},
        "冲突子集异常",
    )
    stages = [
        sum(s[key] == "通过" for q in questions for s in q["scores"].values())
        for key in STAGES
    ]
    require(stages == [439, 442, 390, 394, 395], "五阶段汇总异常")
    require(
        Counter(s["verdict"] for q in questions for s in q["scores"].values())
        == {"通过": 395, "未通过": 241},
        "终评计数异常",
    )
    require(
        [
            sum(
                q["scores"][g]["verdict"] == "通过"
                for q in questions
                if q["id"] not in conflict
            )
            for g in data["groups"]
        ]
        == [52, 66, 63, 65, 63, 67],
        "非冲突子集成绩异常",
    )
    aggregate = read(summary / "组别成本.json")
    design = (batch / "RetailOps-Agent 六组全量实验交接方案.md").read_text(
        encoding="utf-8"
    )
    matrix = [
        line.strip("| ").replace("**", "").split(" | ")
        for line in design.splitlines()
        if re.match(r"\| G[1-6] ", line)
    ]
    require(len(matrix) == 6, "实验设计缺少组别")
    subset = set(
        "ecom-" + n
        for n in re.findall(r"\d+", capture(design, r"题号为 ([\d、]+)。")[0])
    )
    for suite, groups in aggregate.items():
        for g, row in groups.items():
            ids = [
                q["id"]
                for q in questions
                if q["suite"] == suite
                or (suite == "ECom 指定商品资料" and q["id"] in subset)
            ]
            require(len(ids) == row["题数"], "成本分母不一致")
            ids = [i for i in ids if costs[f"{i}-{g}-R1"]["评分"] is not None]
            require(len(ids) == row["有效"], "冻结有效成本分母不符")
            for k in COST[:8]:
                require(
                    sum(costs[f"{i}-{g}-R1"]["指标"].get(k, 0) for i in ids)
                    == row["指标合计"].get(k, 0),
                    f"{suite}/{g}/{k} 成本不一致",
                )
    program = read(summary / "程序23位置.json")
    require(len(results.by_position(program)) == 23, "程序检查分母异常")
    paired = special["同题配对"]["G5/G3"]
    for g, label in [("G5", "前组"), ("G3", "后组")]:
        require(
            sum(costs[f"{i}-{g}-R1"]["指标"]["客服输入"] for i in paired["共同通过题"])
            == paired["共同通过成本"]["客服输入"][label],
            "配对成本异常",
        )
    increment = read(ROOT / "data/增量实验-20261203/展示成绩.json")
    require([r[0] for r in increment["业务"]] == ["G3", "G5b", "G5", "G2", "G7p", "G7"], "增量组别不完整")
    require(len(increment["回补分层"]) == 3 and len(increment["配对"]) == 3, "增量分层或配对不完整")
    metrics = dict(
        increment=increment,
        conflict=conflict,
        stages=stages,
        matrix=matrix,
        aggregate=aggregate,
        program=[{k: v for k, v in r.items() if k != "证据"} for r in program],
        roleCost=read(summary / "批次角色成本.json"),
        verification=read(summary / "服务查询与模型核验.json"),
        reviewed=special["复核样本数"],
        arbitration=special["仲裁样本数"],
        paired=[paired["共同通过样本"], paired["共同通过成本"]["客服输入"]["前减后"]],
        history=history(batch.parent),
        fields=FIELDS,
        operations=OPERATIONS,
    )
    return data, metrics, costs, audit, checks
