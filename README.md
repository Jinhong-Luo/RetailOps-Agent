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
