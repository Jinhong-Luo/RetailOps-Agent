# RetailOps-Agent

RetailOps-Agent 是一个面向多轮复杂售后场景的中文零售客服 Agent。它用大模型理解多笔混合诉求、结合服务端预查与上下文裁剪整理业务证据，拟定中文办理方案并由顾客按版本号确认（HITL），最终把订单变更、退款与幂等回执写入同一笔 SQLite 事务。业务环境覆盖固定版本的 τ-bench 中文零售、ECom-Bench（加急/开票/预约）及自建多需求与工程验收场景。

## 核心评测结果（2026-12-01 六组全量 / 12-02 业务终评）

同一批 **106 道题（τ-bench 50 + ECom 33 + 自建 23）× 6 组 = 636 份冻结答卷**，统一模型 `gpt-6.2-sol@medium`，实测并发峰值 50 题，六组均关闭跨会话记忆。

| 组别 | 核心配置 | 全量 106 题终评 | 剔除 19 冲突题（87 题） | τ-bench (50) | ECom (33) | 自建 (23) |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| **G1 原生代理** | 原生 LLMAgent + 原生工具 | 54/106 (**50.9%**) | 52/87 (59.8%) | 37/50 | 8/33 | 9/23 (39.1%) |
| **G2 项目最终版** | 基础办理 + 多需求预约 + Context C + 服务预查 | **70/106 (66.0%)** | **66/87 (75.9%)** | 38/50 | 11/33 | 21/23 (**91.3%**) |
| G3 基础办理版 | 版本确认 + 沙箱预检 + SQLite 事务（Context A） | 65/106 (61.3%) | 63/87 (72.4%) | 36/50 | 9/33 | 20/23 (87.0%) |
| G4 ＋多需求与预约 | G3 + 多需求登记 / 同轮答疑 / 按单预约 | 69/106 (65.1%) | 65/87 (74.7%) | 39/50 | 8/33 | **22/23 (95.7%)** |
| G5 ＋上下文管理 | G3 + Context C（状态卡 + 近 3 轮 + 编号回补 + 分页） | 68/106 (64.2%) | 63/87 (72.4%) | 37/50 | **12/33** | 19/23 (82.6%) |
| G6 ＋服务组织查询 | G3 + 服务端规则预查账户/订单/高频商品资料 | 69/106 (65.1%) | **67/87 (77.0%)** | **41/50** | 8/33 | 20/23 (87.0%) |

- **成本与效率（同批冻结实测）**：开启服务端预查（G6 vs G3）在 ECom 33 题减少 **30.7%** 客服模型请求（`469 → 325`）与 **28.1%** 输入 Token（`6.57M → 4.73M`）；在自建 23 题（22 有效）减少 **41.0%** 请求与 **41.9%** 输入 Token。上下文裁剪（G5 vs G3）在长对话特征最明显的 ECom 33 题将通过率提升至六组最高（`9 → 12`），同时减少 **12.4%** 输入 Token 与 **9.6%** 请求。
- **工程可靠性验收**：N18–N24 固定程序验收（参数/归属越权拦截、改口作废旧授权、退款失败整笔回滚、容器重建查回执、并发限流/超时取消/SSE 续读、三角色输入隔离、断点续跑）已执行 **17/17 项全部通过**；另有 `Exp 1` 对检查器的 **6 项内存合成异常对照全部检出（6/6）**，原服务层 6 个 OFF 隔离位置尚未运行（如实留空）。
- **离线交互展示台（公开脱敏版）**：下载 [RetailOps-Agent-面试展示台.html](docs/实验结果/六组全量实验-20261201/RetailOps-Agent-面试展示台.html) 后双击即可离线打开四视图工作台（架构与故障注入沙盘 / 6 精选案例与 G1 vs G2 双屏对照 / 六组与 12/03 增量消融看板 / 逐题分项复核）；源码见 [web/showcase/](web/showcase/)。

### 增量消融与记忆安全验证（2026-12-03：Exp 5 & Exp 6）

- **Exp 5 · 上下文编号回补消融（106 题 `G3 / G5b / G5`）**：关闭按编号回补的纯滑窗 `G5b` 整题通过率掉至 **63/106**（低于不裁剪 `G3` 的 `65/106`），而开启编号回补的 `G5` 回升至 **68/106**（净增 `+5` 题：`+10` 救回中 `9` 题真实触发回补、`-5` 退步，`N07`/`N27` 呈 `G3 通 → G5b 败 → G5 救回`）。成本上 `G5b` 因早期订单与商品信息被裁引发“失忆重查”，模型请求反而升至 **1,228 次**、输入升至 **13.43M**（`G5` 仅 `1,109` 次、`12.24M`，多耗 `1.19M`）；在 `≥7` 轮长对话子集（按 `G3` 配对 38 题）上，`G5` 较 `G3` 节省 **10.0%** 输入 Token（`7.32M → 6.58M`）且通过率更高（`18/38 vs 17/38`）。
- **Exp 6 · 跨会话记忆机制对照与 N23 安全验收（106 题 `G2 / G7p / G7`）**：在排除自身与同源关联历史（剩余 35 样本覆盖 6 类经验）后，被动目录 `G7p` 在 `106/106` 题、895 次请求中注入 **229,136 经验 Token** 但模型仅主动翻阅 **1/106（1 次）**；改为规则触发主动短卡片 `G7` 后仅在 **21/106** 题命中 61 次、经验 Token 骤降至 **4,171（−98.2%）**，自建 23 题亦从 `21/23 → 22/23`。全量通过率 `G2 (70/106) > G7 (65/106) > G7p (64/106)`，用数据坐实强状态机底座下跨题经验默认关闭、按需开关的理性边界；**`N23` 四项离线安全验收全过（4/4，0 模型调用）**（契约过期停用 106 目录、冲突经验撤回、顾客暂缓压倒旧偏好零写账、3 类脏候选整批回滚）。
- **增量运行/评分/展示归档分支**：[exp/context-memory-increment-20261203](https://github.com/Jinhong-Luo/RetailOps-Agent/tree/exp/context-memory-increment-20261203) · [exp/business-increment-20261203](https://github.com/Jinhong-Luo/RetailOps-Agent/tree/exp/business-increment-20261203) · [report/increment-20261203](https://github.com/Jinhong-Luo/RetailOps-Agent/tree/report/increment-20261203)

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
| 查看本批业务终评与 ECom-21 的两份人工裁定 | [四视图面试展示台](docs/实验结果/六组全量实验-20261201/RetailOps-Agent-面试展示台.html) · [六组实验报告](docs/实验结果/六组全量实验-20261201/六组实验报告.md) · [离线成绩总览](docs/实验结果/六组全量实验-20261201/六组实验结果.html) · [脱敏逐题分项](docs/实验结果/六组全量实验-20261201/逐题复核.html) |
| 修改面试展示台、成绩页与逐题证据展示 | [四视图展示台源码](web/showcase/) · [成绩页与复核页源码](web/results/) · [前端设计说明](docs/前端面试展示台改造方案.md) |

D 盘开发副本的报告入口是 `reports/阅读索引.md`。六组结果、逐题复核和本地证据位于 `reports/六组全量实验-20261201/`，两份冻结源码分别位于 `reports/实验源码/六组运行版/` 和 `reports/实验源码/六组评分版/`。

在带有本地报告的副本中，可从仓库根目录用 Python 3.10 或更新版本从冻结答卷与[业务终评裁定](data/六组全量实验-20261201/业务终评裁定.json)重新生成 Markdown 报告、逐题业务成绩 JSON 和两份 HTML。双击 `六组实验结果.html` 可比较六组成绩。`逐题复核.html` 可按题号和组别回看评分所用的模拟对话、工具记录和账本证据。两份文件放在同一目录即可互相跳转。

```bash
python web/results/build.py --batch "reports/六组全量实验-20261201" --public-output "docs/实验结果/六组全量实验-20261201"
python web/showcase/build_showcase.py --batch "reports/六组全量实验-20261201" --public-output "docs/实验结果/六组全量实验-20261201"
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
