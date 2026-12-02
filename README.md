# RetailOps-Agent

RetailOps-Agent 是一个中文零售客服。它用模型理解需求、查询商品和拟定办理方案，由顾客确认具体版本，再把订单变更与回执写入同一笔 SQLite 事务。业务工具和中文零售数据来自固定版本的 τ-bench。

## 从一笔订单读代码

| 想了解的环节 | 从这里读 |
| --- | --- |
| 顾客发来消息，接口怎样找到会话 | [HTTP 路由与服务装配](src/retailops/api/application.py) · [请求和响应字段](src/retailops/api/schemas.py) |
| 客服怎样追问、查工具、准备草案 | [Agent.dialog](src/retailops/core/agent.py) · [各模式如何选取历史](src/retailops/core/context.py) |
| 订单、商品和政策从哪里来 | [τ-bench 零售工具与归属校验](src/retailops/adapters/tau_bench/domain.py) |
| 顾客在确认前看到了什么 | [中文办理明细](src/retailops/core/plan_display.py) · [模拟顾客确认按钮](src/retailops/adapters/tau_bench/customer_button.py) |
| 改口、重复提交或服务重启后怎样办理 | [Store.propose、confirm、execute](src/retailops/adapters/sqlite.py) · [事务、并发与恢复测试](tests/api/test_service.py) |
| 同一批题怎样分组、对照和计分 | [题集和评分](src/retailops/evaluation/) · [基准评测说明](docs/基准评测.md) |

服务实现集中在 `src/retailops/`。日常开发从 `api/`、`core/`、`adapters/` 阅读，这三个目录的职责划分借鉴了 [Parlant 的源码布局](https://github.com/emcie-co/parlant/tree/develop/src/parlant)。`scripts/` 保留可直接运行的命令，`runtime/sitecustomize.py` 供上游评测子进程加载，`model_bridge/` 是可独立运行的模型桥。测试按同样的业务边界组织在 `tests/`。

## 六组实验与离线页面

六组在同一批 106 道题上各完成一轮。日常开发从主线业务实现与页面源码进入。复现历史实验时，使用当批的完整运行版与评分版，题集适配、调度和复核脚本均按原提交保存。

| 要做的事 | 入口 |
| --- | --- |
| 阅读 G2 的分组开关、办理与预约逻辑 | [六组配置](src/retailops/core/six_groups.py) · [客服处理](src/retailops/core/agent.py) · [订单预约条件](src/retailops/core/booking_waits.py) · [ECom 模拟商铺](scripts/ecom_paired.py) |
| 查看当批如何运行原生代理及各业务组 | [冻结运行源码](https://github.com/Jinhong-Luo/RetailOps-Agent/tree/87a0330b009a82d67291e50dfe6cd745ca82494c) |
| 查看业务评价、目标适用性以及正式评分如何复核 | [冻结评分源码](https://github.com/Jinhong-Luo/RetailOps-Agent/tree/094fdccaecf45c4c7edd00cbe0aeaf861a0de341/scripts) |
| 查看本批业务终评与 ECom-21 的两份人工裁定 | [六组实验报告](docs/实验结果/六组全量实验-20261201/六组实验报告.md) · [离线成绩总览](docs/实验结果/六组全量实验-20261201/六组实验结果.html) · [脱敏逐题分项](docs/实验结果/六组全量实验-20261201/逐题复核.html) |
| 修改成绩页、筛选器和逐题证据展示 | [页面与生成器](web/results/) |

D 盘开发副本的报告入口是 `reports/阅读索引.md`。六组结果、逐题复核和本地证据位于 `reports/六组全量实验-20261201/`，两份冻结源码分别位于 `reports/实验源码/六组运行版/` 和 `reports/实验源码/六组评分版/`。

在带有本地报告的副本中，可从仓库根目录用 Python 3.10 或更新版本从冻结答卷与[业务终评裁定](data/六组全量实验-20261201/业务终评裁定.json)重新生成 Markdown 报告、逐题业务成绩 JSON 和两份 HTML。双击 `六组实验结果.html` 可比较六组成绩。`逐题复核.html` 可按题号和组别回看评分所用的模拟对话、工具记录和账本证据。两份文件放在同一目录即可互相跳转。

```bash
python web/results/build.py --batch "reports/六组全量实验-20261201" --public-output "docs/实验结果/六组全量实验-20261201"
```

公开分项页提供条款编号和判定，D 盘逐题复核页还可回看顾客对话、工具回执和业务账本。裁定后的成绩属于项目业务评价，第一个评分版本可查看各题集的冻结原分。

已归档的批次包含生成页面所需的补充证据。若从实验服务器的原始记录重新提取这部分材料，可先运行 `web/results/export_supplement.py`，通过 `--batch` 指定完整批次，`--scoring-source` 指定上表的冻结评分源码目录。

## 在仓库根目录运行

服务器使用 Python 3.12 或 3.13。以下命令按已冻结的实测依赖创建 `.venv`，同时获取上游源码和中文数据，需要系统能调用 `uv`。

```bash
python3 scripts/bootstrap.py --environment measured-snapshot
.venv/bin/python -m unittest discover -s tests -v
.venv/bin/python -m unittest discover -s model_bridge -v
.venv/bin/python -m uvicorn retailops.api:app --host 127.0.0.1 --port 8000 --no-access-log
```

启动后可打开 `http://127.0.0.1:8000/docs`，从 `POST /sessions` 开始试用。生成客服答复还需要配置模型桥。安装选项、模拟账户、环境变量与容器用法见[零售服务](docs/零售服务.md)和[模型桥说明](model_bridge/README.md)。

## 评测与实验资料

`data/` 保存冻结题目与分组，`configs/` 保存模型、预算与上下文条件，`requirements/measured.txt` 是实测环境的依赖快照。常规客服默认使用 `RETAILOPS_REFERENCE=无记忆`，会话内的需求、方案版本和回执仍随办理过程保存。

`reports/` 是本地实验报告目录，`runs/` 保存每次运行的轨迹、日志和数据库，两者都由 Git 忽略。D 盘开发副本的报告入口是 `reports/阅读索引.md`。三层记忆和离线回放可以按各自的冻结版本阅读。[三层 Wiki 实现](https://github.com/Jinhong-Luo/RetailOps-Agent/blob/878707897c25effa225cbdbd50e3566b968eb1cd/retailops/task_wiki.py) · [客服逐请求回放](https://github.com/Jinhong-Luo/RetailOps-Agent/tree/7fc74885f14cd97edccf1aac6fa195a274717bf7/web/replay)

## 编号回补与跨会话经验

106 道同题客服实验中，关闭编号回补的 G5b 通过 63 题，开启回补的冻结 G5 通过 68 题。独立的跨会话经验对照中，G2 无经验通过 70 题，G7p 被动目录通过 64 题，G7 主动短卡通过 65 题。两组使用相同的按题过滤经验库。新增 N23 四项离线检查均通过，原程序表仍按 17/23 列示。逐题口径和成本见展示台的增量实验表。
