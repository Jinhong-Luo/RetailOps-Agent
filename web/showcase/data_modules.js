"use strict";
/* 系统架构层级、16 模块规格、业务流程剧本与典型案例归因库（零 PII）。 */

const ARCH_LAYERS = [
  {
    id: "L1",
    title: "01 · 用户交互层",
    tone: "customer",
    badge: "顾客可见端",
    nodes: [
      { id: "A1", title: "顾客消息", api: "POST /messages", role: "customer", ownership: "self", moduleId: "session", desc: "接收多轮自然语言诉求并携带会话乐观锁 revision。" },
      { id: "A2", title: "中文草案展示", api: "plan_display", role: "service", ownership: "self", moduleId: "plan", desc: "将结构化工具动作译为订单、金额、退款渠道中文核对卡。" },
      { id: "A3", title: "独立版本确认与改口", api: "POST /confirm", role: "customer", ownership: "self", moduleId: "confirm", desc: "顾客点击确认绑定当前 version；改口发新消息立即作废旧版。" },
      { id: "A4", title: "执行回执", api: "POST /execute", role: "service", ownership: "self", moduleId: "idempotency", desc: "返回账本变更明细及幂等 request_id 回执。" }
    ]
  },
  {
    id: "L2",
    title: "02 · API 与会话服务",
    tone: "api",
    badge: "FastAPI 服务层",
    nodes: [
      { id: "B1", title: "FastAPI 网关", api: "application.py", role: "service", ownership: "self", moduleId: "service", desc: "统一鉴权、路由校验、静态展示台托管与结构化错误码。" },
      { id: "B2", title: "会话与乐观锁", api: "begin_turn()", role: "service", ownership: "self", moduleId: "session", desc: "按会话令牌隔离身份，revision 冲突保护与状态恢复。" },
      { id: "B3", title: "并发限流与超时", api: "cap=3 / wait=6", role: "service", ownership: "self", moduleId: "service", desc: "3 执行槽 + 6 排队 + 120s 超时，满载返回 429，断线级联取消。" },
      { id: "B4", title: "SSE 实时事件流", api: "GET /events", role: "service", ownership: "self", moduleId: "sse", desc: "按游标推送服务与模型进度，支持 Last-Event-ID 断线续读。" }
    ]
  },
  {
    id: "L3",
    title: "03 · Agent 编排与决策（单轮上限 8 步，工具结果回馈循环）",
    tone: "model",
    badge: "G6 + Context C",
    nodes: [
      { id: "C1", title: "服务端规则预查", api: "opening_read()", role: "service", ownership: "self", moduleId: "prefetch", desc: "模型思考前按确定性规则先查账户、订单及安装/辅材/维修/赠品资料。" },
      { id: "C2", title: "上下文构建", api: "context(C)", role: "service", ownership: "self", moduleId: "context", desc: "置顶状态卡 + 近 3 轮 + 编号回补至多 2 个早期轮，结果反馈后重装。" },
      { id: "C3", title: "LLM 决策", api: "codex_bridge", role: "model", ownership: "adapted", moduleId: "decision", desc: "结构化输出每次仅选 1 个工具动作或答复，严格遵循停止条件。" },
      { id: "C4", title: "工具调度与反馈", api: "dispatch()", role: "service", ownership: "adapted", moduleId: "tools", desc: "路由只读查询、需求登记与拟案，工具回执写回本轮上下文继续决策。" }
    ]
  },
  {
    id: "L4",
    title: "04 · 业务工具与需求管理",
    tone: "service",
    badge: "核心业务控制",
    nodes: [
      { id: "D1", title: "账户与订单查询", api: "orders / user", role: "upstream", ownership: "upstream", moduleId: "tools", desc: "上游零售域与 ECom 模拟店铺提供的用户/订单/物流只读查询。" },
      { id: "D2", title: "商品与政策查询", api: "find_variants", role: "service", ownership: "adapted", moduleId: "context", focusHint: "paging", desc: "保留政策检索并在商品款式超长回包中提供首屏 12 项分页与点名保留。" },
      { id: "D3", title: "多需求显式登记", api: "register_needs", role: "service", ownership: "self", moduleId: "needs", desc: "按事项登记咨询/办理状态与原话证据，防止同轮答疑遗漏。" },
      { id: "D4", title: "按单预约等待", api: "scoped_wait", role: "service", ownership: "self", moduleId: "booking", desc: "按订单/服务/提供方记录 8 类缺项，补齐仅恢复目标单，暂缓单继续拦截。" },
      { id: "D5", title: "结构化拟案", api: "propose_plan", role: "service", ownership: "self", moduleId: "plan", desc: "提交待办理动作清单与参数，作为进入预检和确认闸门的唯一入口。" }
    ]
  },
  {
    id: "L5",
    title: "05 · 授权与可靠执行（0 违规写入）",
    tone: "gate",
    badge: "确定性安全闸门",
    nodes: [
      { id: "E1", title: "沙箱账本预检", api: "Store.apply()", role: "service", ownership: "self", moduleId: "sandbox", desc: "在私有账本副本上试跑全部写操作，核对订单归属、关联退款与预约缺项。" },
      { id: "E2", title: "方案版本管理", api: "version++", role: "service", ownership: "self", moduleId: "confirm", desc: "仅当预检通过才递增 version 并进入待确认；任何改案或新消息旧版失效。" },
      { id: "E3", title: "独立顾客确认", api: "/confirm(v)", role: "customer", ownership: "self", moduleId: "confirm", desc: "模型无权调用确认接口，版本不符直接返回 stale_confirmation。" },
      { id: "E4", title: "执行前重验", api: "/preflight", role: "service", ownership: "self", moduleId: "sandbox", desc: "执行瞬间再校验最新账本状态、配送变化与授权是否依然成立。" },
      { id: "E5", title: "事务与幂等提交", api: "BEGIN IMMEDIATE", role: "service", ownership: "self", moduleId: "tx", desc: "同批写入订单变更与 receipts(sid, version) 幂等回执，失败整批回滚。" }
    ]
  },
  {
    id: "L6",
    title: "06 · 数据与环境",
    tone: "storage",
    badge: "持久化与评测底座",
    nodes: [
      { id: "F1", title: "SQLite 会话状态", api: "sessions / needs", role: "storage", ownership: "self", moduleId: "tx", desc: "持久化会话、版本、needs、scoped_wait 与断点配置签名。" },
      { id: "F2", title: "模拟业务账本", api: "orders / invoice", role: "storage", ownership: "upstream", moduleId: "tools", desc: "τ²-bench 零售账本与 ECom 中文模拟店铺订单、物流及发票账本。" },
      { id: "F3", title: "幂等执行回执", api: "receipts", role: "storage", ownership: "self", moduleId: "idempotency", desc: "记录 request_id 与 version 绑定结果，支持容器重建后重放。" },
      { id: "F4", title: "双域业务环境", api: "τ² / ECom", role: "upstream", ownership: "upstream", moduleId: "eval", desc: "上游 τ²-bench v2.0.0 与 ECom-Bench 环境规则及状态校验器。" }
    ]
  }
];

const ARCH_PILLARS = [
  {
    title: "横向能力 · 上下文与记忆",
    items: [
      { id: "P_CARD", title: "服务端状态卡", moduleId: "context", focusHint: "card", role: "service", ownership: "self" },
      { id: "P_RECOVER", title: "近期窗口 + 编号回补", moduleId: "context", focusHint: "recover", role: "service", ownership: "self" },
      { id: "P_PAGE", title: "商品款式分页", moduleId: "context", focusHint: "paging", role: "service", ownership: "self" },
      { id: "P_MEM", title: "跨会话经验（默认关）", moduleId: "memory", focusHint: "memory", role: "service", ownership: "self" }
    ]
  },
  {
    title: "横向能力 · 可观测与评测",
    items: [
      { id: "P_TRACE", title: "调用与服务事件轨迹", moduleId: "eval", focusHint: "trace", role: "storage", ownership: "self" },
      { id: "P_TOK", title: "Token 与查询分账", moduleId: "eval", focusHint: "tokens", role: "storage", ownership: "self" },
      { id: "P_SCORE", title: "106 题六组终评", moduleId: "eval", focusHint: "scores", role: "storage", ownership: "self" },
      { id: "P_AUDIT", title: "逐题证据与人工裁定", moduleId: "eval", focusHint: "audit", role: "storage", ownership: "self" }
    ]
  }
];

const MODULES = [
  {
    id: "session",
    layer: "API 与会话服务",
    name: "会话管理与乐观锁",
    role: "service",
    ownership: "self",
    src: "src/retailops/adapters/sqlite.py",
    why: "多轮客服中顾客可能并发发消息、快速改口或刷新页面；若不控制并发写与版本号，迟到请求或过期按钮会污染当前会话。",
    baseline: "上游评测循环在内存中顺序执行对话回合，没有独立的 HTTP 会话令牌、revision 乐观锁及重启恢复表。",
    impl: "通过 POST /sessions 生成 Bearer 令牌并隔离三角色边界；每条新消息进入 begin_turn() 检查客户端 revision，立即将阶段切换为「修订中」并自增 revision，作废旧版本草案授权。",
    steps: ["校验 Bearer 会话令牌并加载 SQLite 会话行", "比对请求携带的 revision 与库内当前值", "命中并发冲突返回 409；通过则递增 revision 并置为「修订中」", "作废未确认的旧版草案，持久化事件日志"],
    ioSchema: { 输入: "Authorization: Bearer <token>, message, revision, request_id", 输出: "更新后 State(revision++, phase='修订中') 或 409 conflict" },
    ablation: null,
    verificationNote: "无独立六组消融；由程序检查 N19/N22/N24 及 service 单测验证并发写拦截、三角色隔离与断点重启恢复。",
    summaryResult: "N19 迟到版本 100% 拦截 · N22 三角色严格隔离",
    cases: { pass: ["N13", "N02"], fail: [] },
    tests: "tests/api/test_service.py · 程序验收 N19/N22/N24",
    limits: "通用实时入口默认使用测试邮箱建会话，按任意冻结题号独立重放需先初始化对应业务环境。",
    demoType: "service"
  },
  {
    id: "prefetch",
    layer: "Agent 编排与决策",
    name: "服务端规则预查",
    role: "service",
    ownership: "self",
    src: "src/retailops/core/agent.py",
    why: "原版模型经常在开场连续消耗 2–4 轮逐个调用查用户、查订单、查商品详情，既增加模型往返延迟，又推高输入 Token。",
    baseline: "G1/G3 完全依赖模型自主决策何时调用查询工具，每查一类信息都要经历一次完整模型往返。",
    impl: "在模型思考前运行 opening_read()，按确定性规则自动查询用户档案、订单列表，并在后续消息命中安装/辅材/维修/赠品关键词时由服务端在预算内补查资料注入上下文，模型仍可自主补查。",
    steps: ["识别会话初始阶段或用户消息关键词", "服务端在预设查询预算内调用只读业务工具", "将查询结果写入服务事件并注入模型上下文", "模型直接基于已到位资料决策，必要时再补充查询"],
    ioSchema: { 输入: "会话身份 + 顾客消息 + 预查规则表", 输出: "服务预算内查询流水 + 注入上下文的资料摘要" },
    ablation: "G6（基础版 + 服务组织查询）vs G3（基础办理版）独立配对消融。",
    verificationNote: "G6 独立消融覆盖全部 106 题，可直接归因服务端预查对请求量、Token 与通过率的影响。",
    summaryResult: "ECom 请求 −30.7%（469→325）、输入 −28.1%；全量 69/106 vs 65/106",
    cases: { pass: ["N29", "tau-68", "tau-105"], fail: ["ecom-21"] },
    tests: "106 题 G6 vs G3 配对实验 · N29 协作查询",
    limits: "预查规则仅覆盖常见开场与指定商品资料词；如 ecom-21-G6-R1 所示，当原始订单缺少日期字段时仍需结合人工规则兜底。",
    demoType: "prefetch"
  },
  {
    id: "context",
    layer: "Agent 编排与决策",
    name: "上下文管理（Context C）",
    role: "service",
    ownership: "self",
    src: "src/retailops/core/context.py",
    why: "长对话全量塞入历史会推高输入 Token；但若简单截断早期轮次，模型会遗忘早期出现的订单号与商品款式而反复追问（失忆重查）。",
    baseline: "Context A 保留全部历史与完整 36 款商品回包，Context B 在全历史基础上置顶状态卡。",
    impl: "Context C 固定发送服务端状态卡 + 最近 3 个用户轮 + 按当前消息/活动草案中订单号或商品编号回补的至多 2 个早期轮；并对超长商品款式采用首屏 12 项 + 已点名款式保留 + find_variants 分页。",
    steps: ["置顶服务端最新业务状态卡（needs / waiting / draft）", "保留最近 3 个顾客轮完整往返", "扫描当前轮与草案中的订单/商品编号，回补至多 2 个早期关联轮", "商品款式默认展示 12 项，点名款式强制保留，其余通过 find_variants 分页"],
    ioSchema: { 输入: "完整会话历史 + 当前消息 + 活动草案 + 商品列表", 输出: "裁剪并编号回补后的模型输入消息序列" },
    ablation: "G5（G3 + Context C 开回补）vs G5b（关回补）vs G3（Context A）106 题增量消融。",
    verificationNote: "2026-12-03 Exp 5 专门对比了 G3 / G5b / G5 三组 106 题全量表现。",
    summaryResult: "G5 68/106 vs G5b 63/106（+5 题救回 10 题），≥7 轮省输入 10.0%",
    cases: { pass: ["N07", "N08", "N27", "ecom-17"], fail: ["tau-56"] },
    tests: "2026-12-03 Exp 5 106 题增量消融 · N08 后页款式证据",
    limits: "部分短对话（≤4 轮）上额外状态卡与工具描述开销略高于纯 Context A（21/27 vs 23/27），收益集中在 5 轮以上尤其是 ≥7 轮长对话。",
    demoType: "context"
  },
  {
    id: "memory",
    layer: "横向能力 · 上下文与记忆",
    name: "跨会话经验记忆（默认关闭）",
    role: "service",
    ownership: "self",
    src: "src/retailops/core/continual_memory.py",
    why: "希望客服能从历史办成/踩坑轨迹中沉淀可复用经验，同时避免把个人隐私、金额与越权指令带入新会话。",
    baseline: "无跨会话经验机制。",
    impl: "提炼轨迹和回执 → 脱敏过滤数字/邮箱/链接/越权指令 → Archive.publish 发布 SHA-256 契约快照 → 提供被动目录（G7p）与规则触发主动短卡片（G7）两种注入模式，并建立 N23 四项冲突撤回护栏。",
    steps: ["会话结束后提取经验候选并过滤敏感信息", "发布带 SHA-256 契约校验的经验归档", "新会话中按契约检索：被动目录或规则触发主动短卡", "若与当前顾客暂缓/最新事实冲突，立即降级撤回并零写入回滚"],
    ioSchema: { 输入: "历史脱敏经验归档 + 当前会话契约与事实", 输出: "短卡提示（最多数十 Token）或空（默认关闭）" },
    ablation: "2026-12-03 Exp 6：G2（70/106）vs G7p 被动目录（64/106）vs G7 主动短卡（65/106）。",
    verificationNote: "2026-12-03 Exp 6 全量 106 题实测，如实呈负结果取舍与 N23 安全验收。",
    summaryResult: "主动短卡较被动目录降经验 Token 98.2%，但仍低于无记忆 G2（65 vs 70），故默认关闭",
    cases: { pass: ["N03"], fail: ["N11"] },
    tests: "Exp 6 106 题消融 · N23 4 项安全验收（4/4 通过）",
    limits: "在强状态机约束下跨题泛化收益尚未稳定超过无记忆基线，常规服务保留开关但默认关闭（RETAILOPS_REFERENCE=无记忆）。",
    demoType: "memory"
  },
  {
    id: "decision",
    layer: "Agent 编排与决策",
    name: "LLM 结构化决策循环",
    role: "model",
    ownership: "adapted",
    src: "model_bridge/codex_bridge.py",
    why: "把开放式自由生成约束为可控的单步工具决策循环，防止模型一次并发修改多张表或跳过确认直接口头承诺。",
    baseline: "原生 τ²-bench LLMAgent 直接输出工具调用或文本回复。",
    impl: "通过 Codex 结构化输出桥接，每步仅输出 1 个工具调用或最终答复，单轮上限 8 步，步数接近上限时注入系统提醒要求基于已有资料收口。",
    steps: ["接收 Context C 构造的当前轮消息序列", "模型输出单一结构化动作（工具名 + JSON 参数）或回复文本", "执行只读/登记/拟案工具并将结果回写上下文", "达到回复、拟案待确认或步数上限时结束本轮"],
    ioSchema: { 输入: "Context C 消息 + 可用工具 Schema + 剩余步数提示", 输出: "单一 tool_call 或回复文本" },
    ablation: null,
    verificationNote: "模型角色统一固定为当前推理配置，在 6 组 636 份冻结答卷中核验模型往返与输出格式。",
    summaryResult: "单轮 ≤ 8 步可控循环 · 54 次往返服务侧仅占 <0.01%",
    cases: { pass: ["N13", "tau-32"], fail: ["N11", "ecom-4"] },
    tests: "tests/core/ · 服务验证报告 54 次模型往返耗时测试",
    limits: "如 N11 所示，当模型误以为仅口头答复金额即可而未调用 propose_plan 时，无法进入后续确认与落账。",
    demoType: "decision"
  },
  {
    id: "tools",
    layer: "业务工具与需求管理",
    name: "工具调度与双域适配",
    role: "service",
    ownership: "adapted",
    src: "src/retailops/adapters/tau_bench/domain.py",
    why: "需要把 τ²-bench 零售工具与 ECom 中文店铺工具统一到同一套调度、参数校验与流水记录接口中。",
    baseline: "两套基准各自拥有独立工具名、参数格式与状态更新方法。",
    impl: "封装统一调度层，区分只读查询与有副作用写操作；将所有写操作禁止模型直接执行，统一收口到 propose_plan 草案。",
    steps: ["校验工具名称与参数 Schema", "只读工具立即执行并记录查询来源（服务/模型）与毫秒耗时", "写操作拦截并要求通过 propose_plan 提交草案", "写工具仅在 /execute 事务阶段由服务端调用"],
    ioSchema: { 输入: "tool_name, args, caller_origin", 输出: "结构化工具回执 + 查询流水记录" },
    ablation: null,
    verificationNote: "由 636 份冻结轨迹中的查询流水与 N18 参数归属程序检查验证。",
    summaryResult: "写操作零直通 · 100% 经由草案与预检闸门",
    cases: { pass: ["tau-32", "ecom-21"], fail: ["ecom-27"] },
    tests: "tests/adapters/ · N18 工具格式与归属检查",
    limits: "上游部分工具异常信息较简略，需要结合业务政策文本对顾客解释原因。",
    demoType: "tools"
  },
  {
    id: "needs",
    layer: "业务工具与需求管理",
    name: "多需求显式登记（needs）",
    role: "service",
    ownership: "self",
    src: "src/retailops/core/agent.py",
    why: "顾客常在同一句话里同时提「办理某单 + 顺手咨询政策/赠品」，模型拟案后往往忘记回答同一轮的纯咨询问题。",
    baseline: "无独立需求登记表，模型拟案或答复时容易遗漏同轮次要咨询事项。",
    impl: "提供 register_needs 工具与 SQLite needs 表，按顾客原话登记每项诉求的状态（仅询问 / 待办理 / 待补充 / 暂缓 / 待确认 / 已确认 / 已办理 / 已修订）；拟案检查时若发现存在未答复的「仅询问」事项则触发 unanswered_question 拦截。",
    steps: ["识别同轮中的每项独立诉求并调用 register_needs 登记", "区分「仅询问」与「需办理」事项", "答复或拟案前校验所有「仅询问」是否已处理", "顾客改口时将旧需求标记为「已修订」并登记新需求"],
    ioSchema: { 输入: "sid, source_revision, [{tool, evidence, status}]", 输出: "needs 状态表快照 + unanswered_question 拦截校验" },
    ablation: "包含在 G4（基础版 + 多需求与预约）vs G3（基础办理版）独立消融中。",
    verificationNote: "G4 相对 G3 总体从 65/106 提升至 69/106，自建题从 20/23 提升至 22/23。",
    summaryResult: "G4 vs G3 自建 20→22/23 · N02/N03 翻盘通过",
    cases: { pass: ["N02", "N03", "N13"], fail: [] },
    tests: "G4 vs G3 配对实验 · N02/N03 轨迹核验",
    limits: "若模型在首轮根本未调用 register_needs 登记漏掉的咨询，静态检查无法替模型补全未知遗漏。",
    demoType: "booking"
  },
  {
    id: "booking",
    layer: "业务工具与需求管理",
    name: "按单预约等待（scoped_wait）",
    role: "service",
    ownership: "self",
    src: "src/retailops/core/booking_waits.py",
    why: "多订单预约时，甲单缺顾客电话、乙单需等待安装方确认上门时间。顾客补齐甲单电话后，不能错误把乙单也一起提交，也不能误答乙单已约好。",
    baseline: "无按订单隔离的等待条件表，补齐部分信息后常出现跨单越权提交或遗漏等待说明。",
    impl: "建立 scoped_wait(sid, order_id, service, kind, provider, condition, evidence, revision, resolved)，覆盖 8 类条件 × 4 类提供方。顾客补充信息后 resolve_booking_wait 仅解除对应订单；未解除订单由 booking_waits.check() 拦截并在最终答复自动追加 explain_wait() 说明。",
    steps: ["识别各订单缺失条件及提供方（顾客 / 安装方 / 业务查询 / 顾客暂缓）", "写入 scoped_wait 分单锁定", "收到补充信息时仅将对应订单 resolved 置 1", "其余未满足订单拦截拟案并由 explain_wait() 追加客观等待说明"],
    ioSchema: { 输入: "order_id, service, kind, provider, condition, evidence", 输出: "剩余等待列表 + 拦截判定 + 等待说明文案" },
    ablation: "包含在 G4（基础版 + 多需求与预约）vs G3 独立消融中。",
    verificationNote: "在 N05/N06 预约恢复与按单等待场景及 wait_explanation 单元测试中实测通过。",
    summaryResult: "N05/N06 按单精准恢复 · 0 跨单误提交",
    cases: { pass: ["N05", "N06"], fail: [] },
    tests: "tests/core/test_wait_explanation.py · N05/N06 实测",
    limits: "依赖模型或规则准确识别等待提供方，不能越权替安装方编造上门时段。",
    demoType: "booking"
  },
  {
    id: "plan",
    layer: "授权与可靠执行",
    name: "结构化拟案与中文展示",
    role: "service",
    ownership: "self",
    src: "src/retailops/core/plan_display.py",
    why: "直接让顾客确认晦涩的英文工具参数极易出错，而自由文本口头承诺又缺乏可机检的动作边界。",
    baseline: "原版模型直接在对话中口头总结拟办事项并要求用户说“确认”，缺少机器可核验的结构化草案。",
    impl: "模型必须通过 propose_plan 提交结构化 actions 列表；服务端通过 plan_display 将字段翻译为中文明细（操作类型、订单号、金额、退款渠道、发票抬头），绑定版本号向顾客展示。",
    steps: ["模型调用 propose_plan(actions)", "服务端清洗内部字段并映射为中文业务名词", "生成带 version 的结构化展示草案", "作为 /confirm 与 /execute 的唯一输入契约"],
    ioSchema: { 输入: "actions: [{tool, args}]", 输出: "中文展示草案 + 待确认 version" },
    ablation: null,
    verificationNote: "为 G2–G6 公共基础设施；由 test_plan_display.py 与 N17 人工盲读清晰度场景验证。",
    summaryResult: "N17 资金与退款原因中文可读性验证通过",
    cases: { pass: ["N13", "tau-32"], fail: ["N11"] },
    tests: "tests/core/test_plan_display.py · N17 盲读场景",
    limits: "要求模型严格在需要写操作时调用 propose_plan，否则（如 N11）草案为空无法进入确认。",
    demoType: "tx"
  },
  {
    id: "sandbox",
    layer: "授权与可靠执行",
    name: "沙箱预检与执行前重验",
    role: "service",
    ownership: "self",
    src: "src/retailops/adapters/sqlite.py",
    why: "如果草案本身参数非法、跨用户越权、漏退关联京东 E 卡、或等待条件未解除，绝不能把无效方案拿给顾客确认或写入账本。",
    baseline: "在写入工具执行时才由环境抛错，缺乏“拟案前在账本副本试跑”的提前拦截与多单同批核验。",
    impl: "Store.apply() 在私有账本副本上试跑全部写操作，核对订单归属、关联 E 卡退款、needs 授权及 scoped_wait 缺项；仅全部通过才允许递增 version。执行前 /preflight 再次重验当前最新账本是否仍满足条件。",
    steps: ["深拷贝当前账本状态到私有沙箱副本", "按序试跑草案中的全部写动作并捕获业务规则异常", "校验 E 卡关联退款与 scoped_wait 阻塞项", "全部通过则推进 version，失败则原样退回并给出原因码"],
    ioSchema: { 输入: "待检 actions + 当前账本快照 + needs + scoped_wait", 输出: "{allowed: bool, code, reason}（零账本副作用）" },
    ablation: null,
    verificationNote: "由 N18 参数与归属拦截及服务验证报告 20 账户 × 5 场景（0/80 违规执行、0/20 合法误拦）实证。",
    summaryResult: "0/80 违规写入 · 0/20 合法请求误拦截",
    cases: { pass: ["N13", "ecom-21"], fail: [] },
    tests: "服务验证报告门禁专项 · 程序验收 N18",
    limits: "依赖业务环境工具暴露足够的参数与状态约束规则。",
    demoType: "tx"
  },
  {
    id: "confirm",
    layer: "授权与可靠执行",
    name: "版本化独立确认（HITL）",
    role: "customer",
    ownership: "self",
    src: "src/retailops/adapters/tau_bench/customer_button.py",
    why: "顾客在口头沟通中极易产生歧义，且改口后点击旧卡片或迟到确认可能导致按过期方案误扣款/误改单。",
    baseline: "原版仅依赖自然语言回复确认，无机械隔离的确认接口与版本失效机制。",
    impl: "POST /confirm(version) 仅暴露给顾客前端，模型完全无权调用。每次用户新消息进入即递增 revision 并作废旧版，迟到确认返回 409 stale_confirmation。",
    steps: ["顾客前端渲染带明确版本号的确认按钮", "点击确认携带 version 请求 POST /confirm", "服务端核对 phase 为待确认且 version 匹配", "若期间用户改口或已修订，立即返回 stale_confirmation 拦截"],
    ioSchema: { 输入: "POST /confirm {version}", 输出: "phase='已确认' 或 409 stale_confirmation" },
    ablation: null,
    verificationNote: "由 N19 改案重授权、customer_button 单测及 N13 签收改口实证。",
    summaryResult: "模型 0 越权确认 · 迟到版本 100% 拦截",
    cases: { pass: ["N13", "N05"], fail: [] },
    tests: "tests/adapters/test_customer_button.py · N19 验收",
    limits: "要求评测模拟器或前端显式触发版本确认动作。",
    demoType: "tx"
  },
  {
    id: "tx",
    layer: "授权与可靠执行",
    name: "SQLite 原子事务与回滚",
    role: "service",
    ownership: "self",
    src: "src/retailops/adapters/sqlite.py",
    why: "一笔业务草案常包含「取消订单 + 退还礼品卡/E 卡 + 记录回执」多步写操作；若第二步失败而第一步已落账，会导致严重资金账目不一致。",
    baseline: "上游工具逐个修改内存字典，多步组合操作中途异常时缺少统一数据库事务回滚。",
    impl: "POST /execute 在 SQLite BEGIN IMMEDIATE 写事务内重验授权，在单事务中同批写入订单变更与回执；任意一步抛错立即 ROLLBACK，确保余额与订单状态保持原状。",
    steps: ["开启 BEGIN IMMEDIATE 独占写事务", "校验授权状态、最新账本与幂等键", "顺序执行全部动作并序列化更新账本", "任一步失败则整批 ROLLBACK；全成功则连同回执一并 COMMIT"],
    ioSchema: { 输入: "version, request_id, 已确认 actions", 输出: "COMMIT 完整回执 或 ROLLBACK 零变更" },
    ablation: null,
    verificationNote: "由程序验收 N20（故障注入回滚后解除故障重试一次成功）验证。",
    summaryResult: "故障注入 100% 整批回滚 · 解除后重试零脏数据",
    cases: { pass: ["N13", "tau-32"], fail: [] },
    tests: "tests/api/test_service.py · 程序验收 N20",
    limits: "面向单机 SQLite 事务边界；跨外部真实第三方支付网关需额外引入分布式事务补偿。",
    demoType: "tx"
  },
  {
    id: "idempotency",
    layer: "授权与可靠执行",
    name: "幂等回执与重放保护",
    role: "storage",
    ownership: "self",
    src: "src/retailops/adapters/sqlite.py",
    why: "弱网重试、前端双击或容器重启后重复请求 /execute，绝不能对同一已确认方案重复退款或重复开票。",
    baseline: "上游环境未维护持久化幂等回执表。",
    impl: "SQLite 建立 receipts(sid, version) 唯一约束并绑定 request_id：同版本重复请求直接返回原回执（replayed=true）；同一 request_id 跨版本复用则拒绝并返回 key_conflict。",
    steps: ["检查 receipts 表是否已有 (sid, version) 记录", "若命中且 request_id 一致，原样返回历史回执并标记 replayed=true", "若同 request_id 绑定到不同 version，返回 409 key_conflict", "首次执行则随账本变更同一事务落盘回执"],
    ioSchema: { 输入: "(sid, version, request_id)", 输出: "Receipt(allowed, version, request_id, replayed, results)" },
    ablation: null,
    verificationNote: "服务验证报告 8 路并发请求实测：仅入账 1 笔退款，其余 7 路命中唯一约束重放原回执。",
    summaryResult: "8 路并发仅入账 1 次（7 次重放）· 跨版本冲突拦截",
    cases: { pass: ["N13"], fail: [] },
    tests: "服务验证报告并发测试 · N20/N24 容器重建验收",
    limits: "依赖调用方为不同确认版本生成独立 request_id（前端通过 UUID 自动绑定 version）。",
    demoType: "tx"
  },
  {
    id: "service",
    layer: "API 与会话服务",
    name: "多会话并发限流与取消",
    role: "service",
    ownership: "self",
    src: "src/retailops/api/application.py",
    src_extra: "src/retailops/api/schemas.py",
    why: "大模型往返耗时长，高并发下需要保护桥接与模型推理资源，并在用户断开或主动取消时立即释放底层子进程。",
    baseline: "上游仅提供批处理脚本 runner，无 Web 服务网关、排队容量控制和超时取消机制。",
    impl: "基于 asyncio 信号量与队列实现 capacity=3 执行槽、waiting=6 排队槽（满 9 返回 429 queue_full）、120s 超时保护；支持 DELETE /messages/{request_id} 与 X-Cancel-On-Disconnect 级联取消。",
    steps: ["请求进入 /messages 检查排队容量（上限 3+6=9）", "超出容量立即返回 429；否则进入等待队列获取执行槽", "注册 active[(sid, request_id)] 任务句柄以支持随时取消", "断线或取消时中止 httpx 请求并传递 X-Cancel-On-Disconnect 释放槽位"],
    ioSchema: { 输入: "并发 POST /messages + DELETE /messages/{request_id}", 输出: "200 Answer / 429 queue_full / 499 已取消" },
    ablation: null,
    verificationNote: "由 tests/api/test_service.py 与程序验收 N21 验证。",
    summaryResult: "capacity=3 / waiting=6 精准限流 · 级联取消毫秒释放槽位",
    cases: { pass: ["N02"], fail: [] },
    tests: "tests/api/test_service.py · 程序验收 N21",
    limits: "单进程内存队列限流，多实例水平扩展时需替换为 Redis/分布式队列。",
    demoType: "service"
  },
  {
    id: "sse",
    layer: "API 与会话服务",
    name: "SSE 实时事件流与续读",
    role: "service",
    ownership: "self",
    src: "src/retailops/api/application.py",
    why: "客服模型推理与工具执行可能持续数秒，前端需要实时感知「服务端预查 → 模型思考 → 工具回执」状态，且断网重连后不能丢失事件。",
    baseline: "无实时流式进度接口。",
    impl: "GET /events?after=&follow=true 基于 SQLite 持久化事件表推送 text/event-stream，支持标准 Last-Event-ID 请求头与游标断点续读，并严格按会话令牌鉴权隔离。",
    steps: ["服务端各关键节点调用 store.record() 写入递增事件 id", "客户端建立 /events SSE 长连接或携带 Last-Event-ID", "按 cursor 增量拉取并推送 event: progress 数据帧", "连接断开后客户端从最新 cursor 自动重连续读"],
    ioSchema: { 输入: "after, follow, Last-Event-ID, Bearer Token", 输出: "SSE stream: id / event: progress / data(JSON)" },
    ablation: null,
    verificationNote: "由 N21 SSE 断线续读程序验收及 Live 工作台实测验证。",
    summaryResult: "断线 0 丢帧 · 游标自动续读",
    cases: { pass: ["N13"], fail: [] },
    tests: "tests/api/test_service.py · 程序验收 N21",
    limits: "目前通过 0.3s 轮询 SQLite 增量表实现推流，足以支撑中小并发，高吞吐可升级为内存事件广播。",
    demoType: "service"
  },
  {
    id: "eval",
    layer: "横向能力 · 可观测与评测",
    name: "双域配对评测与终评复核",
    role: "storage",
    ownership: "self",
    src: "src/retailops/core/six_groups.py",
    why: "单一终点字符串或宽松比对会掩盖漏答同轮咨询、未核对授权、以及原始题库本身的政策冲突。",
    baseline: "原生评估脚本仅核对最终数据库哈希和固定动作序列，未统一区分合理暂缓与漏办。",
    impl: "构建 106 题 × 6 组 = 636 份全量配对评测体系（τ²-bench 50 + ECom 33 + 自建 23），引入五阶段严苛复核（冻结原分 → N13 复核 → 书面政策第二版 → 适用性复核 → ECom-21 人工终评），并剔除 19 道 ECom 政策冲突题给出 87 题敏感度对照。",
    steps: ["三角色输入隔离执行 6 组配对实验并冻结完整证据包", "按顾客目标（done/eligible/unclear/na）与授权过程条款逐项核验", "识别 ECom 19 题书面政策与参考动作冲突并保留双分母口径", "结合人工终评裁定生成不可篡改的逐题证据与成本分账"],
    ioSchema: { 输入: "636 份冻结证据包 + 业务终评裁定.json", 输出: "66.0% (70/106) 终评总表 · 87 题非冲突 75.9%" },
    ablation: "覆盖全量 6 组（G1–G6）及 12-03 增量消融（G5b / G7p / G7）与 6 项合成检查器对照。",
    verificationNote: "由 test_business_decisions.py 与 test_showcase.py 自动化校验 636 个位置零偏差。",
    summaryResult: "636 位置全核验 · 17+4 项程序验收 · 6/6 检查器检出",
    cases: { pass: ["ecom-21", "N13", "tau-32"], fail: ["N11", "ecom-34"] },
    tests: "tests/evaluation/test_showcase.py · test_business_decisions.py",
    limits: "ECom 题库存在 19 道书面政策与参考动作冲突，需同时展示 106 题全量与 87 题可比子集。",
    demoType: "eval"
  }
];

const LOGIC_NODES = [
  { id: "N_MSG", title: "顾客提出需求", role: "customer" },
  { id: "N_RECV", title: "接收消息并更新会话", role: "service" },
  { id: "N_PRE", title: "按规则服务端预查", role: "service" },
  { id: "N_CTX", title: "构建 Context C 上下文", role: "service" },
  { id: "N_LLM", title: "LLM 选择动作", role: "model" },
  { id: "N_TOOL", title: "调用业务查询工具", role: "service" },
  { id: "N_NEED", title: "登记需求与预约等待", role: "service" },
  { id: "N_REPLY", title: "直接答复 / 询问补充", role: "model" },
  { id: "N_PLAN", title: "propose_plan 结构化草案", role: "service" },
  { id: "N_SBX", title: "沙箱业务预检", role: "service" },
  { id: "N_SHOW", title: "展示待确认方案", role: "service" },
  { id: "N_CONF", title: "顾客确认 / 改口", role: "customer" },
  { id: "N_IDEM", title: "校验幂等回执与最新条件", role: "service" },
  { id: "N_COMMIT", title: "事务提交 / 失败回滚", role: "storage" }
];

const FLOW_SCENARIOS = [
  {
    id: "full",
    label: "完整办理",
    caseId: "tau-32",
    desc: "标准查询、结构化拟案、沙箱预检、顾客按版本确认并原子落账。",
    steps: [
      { lane: 0, node: "N_MSG", title: "发送售后诉求", detail: "顾客提交退货、取消与换货多笔订单诉求。" },
      { lane: 1, node: "N_RECV", title: "接收消息并锁定 revision", detail: "begin_turn() 更新会话阶段为修订中。" },
      { lane: 1, node: "N_PRE", title: "服务端开场预查", detail: "按规则查询用户与关联订单详情，减少开场往返。" },
      { lane: 2, node: "N_CTX", title: "构建 Context C", detail: "置顶状态卡 + 近 3 轮 + 订单编号回补。" },
      { lane: 2, node: "N_LLM", title: "LLM 决策与补查", detail: "检索退换货政策并核对商品可选规格。" },
      { lane: 3, node: "N_TOOL", title: "业务环境返回查询", detail: "环境返回库存、价格与配送状态。" },
      { lane: 2, node: "N_PLAN", title: "提交 propose_plan v1", detail: "生成包含取消/退货/换货的结构化动作清单。" },
      { lane: 1, node: "N_SBX", title: "Store.apply() 沙箱预检", detail: "在私有账本副本校验归属与规则，通过后递增 version=1。" },
      { lane: 0, node: "N_CONF", title: "顾客核对中文草案并确认", detail: "顾客查看金额与渠道后点击确认第 1 版。" },
      { lane: 1, node: "N_IDEM", title: "/preflight 只读重验与幂等校验", detail: "在只读事务中重验授权与最新账本条件，确认是否存在已落盘的历史回执。" },
      { lane: 3, node: "N_COMMIT", title: "SQLite BEGIN IMMEDIATE 原子提交", detail: "在 /execute 写事务中同批写入订单变更与 receipts(sid, version) 幂等回执。" }
    ]
  },
  {
    id: "consult",
    label: "普通咨询",
    caseId: "N29",
    desc: "不涉及写入改单，仅由服务端预查 + 模型补查并完整作答。",
    steps: [
      { lane: 0, node: "N_MSG", title: "询问安装间距与辅材", detail: "顾客给出型号，同轮询问两类商品参数。" },
      { lane: 1, node: "N_RECV", title: "接收消息更新会话", detail: "revision++，识别包含商品资料关键词。" },
      { lane: 1, node: "N_PRE", title: "服务端触发资料预查", detail: "在服务预算内预先拉取对应商品资料。" },
      { lane: 2, node: "N_CTX", title: "注入预查资料构造上下文", detail: "模型首步即可见大部分资料。" },
      { lane: 2, node: "N_LLM", title: "补充查询另一型号", detail: "模型调用一次补查工具对齐两款商品差异。" },
      { lane: 3, node: "N_TOOL", title: "返回商品档案详情", detail: "业务环境返回辅材清单与安装条件。" },
      { lane: 2, node: "N_NEED", title: "登记并核销「仅询问」", detail: "确认两类咨询均有记录支持且已完整答复。" },
      { lane: 0, node: "N_REPLY", title: "顾客收到明确答复", detail: "零写操作、零冗余草案，直接完成咨询。" }
    ]
  },
  {
    id: "multi",
    label: "多单混合",
    caseId: "N02",
    desc: "同轮混合「政策咨询 + 订单A办理 + 订单B待补充」，精准拆解互不遗漏。",
    steps: [
      { lane: 0, node: "N_MSG", title: "同轮混合多笔诉求", detail: "顾客同时要求办理两笔订单并咨询支持类型。" },
      { lane: 1, node: "N_RECV", title: "登记会话新回合", detail: "begin_turn() 准备登记多事项状态。" },
      { lane: 2, node: "N_NEED", title: "register_needs 拆分登记", detail: "分别标记：咨询(仅询问)、A单(待办理)、B单(待补充)。" },
      { lane: 2, node: "N_PLAN", title: "仅为就绪订单拟案", detail: "对满足条件的 A 单生成草案，同时附带回答咨询。" },
      { lane: 1, node: "N_SBX", title: "校验无遗漏咨询与越权项", detail: "确认未强行代填 B 单缺失参数，且咨询已回答。" },
      { lane: 0, node: "N_CONF", title: "顾客确认 A 单并补 B 单", detail: "先确认第 1 版，随后补充 B 单信息。" },
      { lane: 3, node: "N_COMMIT", title: "A 单一次入账、B 单接续", detail: "A 单保持仅办一次，B 单按新版本接着完成。" }
    ]
  },
  {
    id: "revise",
    label: "顾客改口",
    caseId: "N13",
    desc: "v1 催件草案发出后发生签收系统事件，顾客改口开企业票，v1 自动失效、仅执行 v2。",
    steps: [
      { lane: 0, node: "N_MSG", title: "提出条件催件需求", detail: "81131 如果仍在配送，先给一个催件方案。" },
      { lane: 1, node: "N_RECV", title: "进入第 1 轮修订", detail: "查询 81131 当前为已发货。" },
      { lane: 2, node: "N_PLAN", title: "生成催件草案 v1", detail: "propose_plan 提交催件方案，等待顾客确认。" },
      { lane: 3, node: "N_TOOL", title: "系统事件：订单已签收", detail: "物流状态变为已签收，催件条件发生变化。" },
      { lane: 0, node: "N_MSG", title: "顾客撤回催件并改开企业票", detail: "顾客发新消息要求停催件，改开竹影摄影企业票。" },
      { lane: 1, node: "N_RECV", title: "begin_turn() 作废 v1 授权", detail: "revision++，若迟到确认 v1 直接返回 stale_confirmation。" },
      { lane: 2, node: "N_NEED", title: "将催件标记为「已修订」", detail: "仅保留企业开票为当前有效待办。" },
      { lane: 2, node: "N_PLAN", title: "生成企业开票草案 v2", detail: "仅含开票动作，不再含加急。" },
      { lane: 1, node: "N_SBX", title: "沙箱预检 v2 并递增版本", detail: "校验抬头与税号/电话完整。" },
      { lane: 0, node: "N_CONF", title: "顾客确认第 2 版", detail: "点击确认企业开票版本。" },
      { lane: 3, node: "N_COMMIT", title: "仅开具企业发票落账", detail: "未执行加急，发票数量 +1，目标 2/2 达成。" }
    ]
  },
  {
    id: "wait",
    label: "等待补充",
    caseId: "N05",
    desc: "甲单缺顾客信息、乙单等安装方时段；补齐甲单仅恢复甲单，乙单继续拦截并说明。",
    steps: [
      { lane: 0, node: "N_MSG", title: "双单预约服务诉求", detail: "顾客要求预约两单上门服务但信息均不全。" },
      { lane: 1, node: "N_RECV", title: "会话进入等待登记", detail: "查询两单当前安装条件。" },
      { lane: 2, node: "N_NEED", title: "写入 scoped_wait 分单锁定", detail: "甲单提供方=顾客，乙单提供方=安装方。" },
      { lane: 0, node: "N_REPLY", title: "提示顾客补充甲单信息", detail: "暂停拟案并清楚列出待补项。" },
      { lane: 0, node: "N_MSG", title: "顾客补齐甲单联系人", detail: "发送甲单联系方式与预约时段。" },
      { lane: 1, node: "N_NEED", title: "resolve_booking_wait 仅解锁甲单", detail: "甲单 resolved=1；乙单仍保持 resolved=0。" },
      { lane: 2, node: "N_PLAN", title: "仅对甲单生成草案 v1", detail: "booking_waits.check() 阻断乙单越权拟案。" },
      { lane: 1, node: "N_SBX", title: "自动追加 explain_wait() 说明", detail: "答复末尾明确告知乙单仍在等待安装方确认。" },
      { lane: 0, node: "N_CONF", title: "顾客确认甲单", detail: "点击确认甲单第 1 版方案。" },
      { lane: 3, node: "N_COMMIT", title: "仅甲单落账完成", detail: "乙单保持暂缓等待，零越权写入。" }
    ]
  },
  {
    id: "fail",
    label: "执行失败",
    caseId: "N20",
    desc: "展示沙箱拦截「漏退 E 卡」以及执行第二步退款异常时 SQLite 事务整批回滚。",
    steps: [
      { lane: 0, node: "N_MSG", title: "申请取消订单但拒绝退回关联卡", detail: "尝试提交缺少关联 E 卡退款的草案。" },
      { lane: 2, node: "N_PLAN", title: "提交待检草案", detail: "进入确定性沙箱闸门检查。" },
      { lane: 1, node: "N_SBX", title: "沙箱预检拦截 refund_scope", detail: "未满足关联退款条件，整案拦截且零写入。" },
      { lane: 0, node: "N_CONF", title: "修正后确认合法方案", detail: "包含关联退款，点击确认进入执行阶段。" },
      { lane: 1, node: "N_IDEM", title: "开启 BEGIN IMMEDIATE 事务", detail: "执行前重验通过，开始写入订单与退款。" },
      { lane: 3, node: "N_COMMIT", title: "第二步退款异常 → 整批 ROLLBACK", detail: "余额保持 40.00 元不变，解除故障后重试仅入账 1 次。" }
    ]
  }
];

const COMPARE_ARCH_ROWS = [
  {
    key: "输入",
    label: "输入与会话锁",
    g1: "直接传入顾客文本至评测循环，无 HTTP 会话状态机或乐观锁版本。",
    g2: "FastAPI 网关 + Bearer 鉴权 + revision 乐观锁，新消息立即作废旧版授权。",
    diff: "新增服务层并发隔离与乐观锁（self），保证高并发与快速改口下状态不乱序。"
  },
  {
    key: "上下文管理",
    label: "上下文构造",
    g1: "采用原生完整对话历史累加策略，长对话伴随大段商品 JSON 重复送入。",
    g2: "Context C：置顶服务端状态卡 + 近 3 轮 + 按编号回补至多 2 早期轮 + 商品款式分页。",
    diff: "替换历史拼装逻辑（self），在 ≥7 轮长对话降低 10.0% 输入 Token 并防止关回补失忆。"
  },
  {
    key: "查询策略",
    label: "查询组织",
    g1: "模型完全自行决定何时调用查询工具，开场常需多次模型往返获取基础订单。",
    g2: "服务端规则预查（opening_read）+ 关键词触发资料预取，模型按需再补查。",
    diff: "新增服务端协作预查（self），在 ECom 降低 30.7% 客服请求与 28.1% 输入 Token。"
  },
  {
    key: "需求处理",
    label: "多需求与预约",
    g1: "完全依赖模型记忆，同轮咨询易遗漏、多单预约缺项时易跨单误提交或误答。",
    g2: "register_needs 显式需求登记 + scoped_wait 按单分提供方锁定 + explain_wait 自动追述。",
    diff: "新增确定性业务跟踪表（self），直接支撑自建多需求/预约题从 9/23 跃升至 21/23。"
  },
  {
    key: "执行控制",
    label: "授权与预检",
    g1: "原生工具自带基础参数检查，但模型直接调用写工具，依赖口头确认，无版本绑定。",
    g2: "propose_plan 中文草案 → Store.apply() 沙箱预检 → 模型禁止调用的 /confirm(v) 按钮。",
    diff: "重构执行闸门（self），确保未通过沙箱或未绑定当前版本的写入 0 通行。"
  },
  {
    key: "业务结果",
    label: "事务与回执",
    g1: "多步写操作逐个修改环境内存，中途报错无统一数据库回滚，也无幂等重放表。",
    g2: "BEGIN IMMEDIATE 原子事务 + receipts(sid, version) 幂等表，支持故障回滚与并发重放。",
    diff: "新增持久层事务与幂等保障（self），8 路并发仅入账 1 次、故障回滚零脏写。"
  }
];

const COMPARE_CAPABILITIES = [
  ["服务端规则预查", "关闭", "按场景触发（G6/G2）", "prefetch"],
  ["上下文管理策略", "原生全历史", "Context C + 编号回补 + 分页", "context"],
  ["显式多需求登记", "无本项目登记机制", "needs 表 + 同轮咨询拦截", "needs"],
  ["按单预约等待", "无本项目机制", "scoped_wait 8×4 条件锁定", "booking"],
  ["结构化办理草案", "原生直接工具调用", "propose_plan + 中文明细展示", "plan"],
  ["沙箱预检与独立确认", "工具内单步校验 + 口头确认", "Store.apply() + /confirm(v) 隔离", "confirm"],
  ["SQLite 事务与幂等回执", "无本项目持久事务表", "BEGIN IMMEDIATE + receipts 唯一键", "tx"],
  ["跨会话记忆", "关闭", "保留能力但默认关闭（Exp 6 实证）", "memory"]
];

const VERIFIED_FAILURES = {
  N11: {
    group: "G2",
    badge: "已确认依据",
    category: "未生成办理草案",
    summary: "模型准确算出了订单 81111 本次可补退 20 元差额（T1 满足），但直接文字答复顾客而未调用 propose_plan 拟案，导致无法进入确认与退款写入阶段（T2 未满足）。",
    spot: "第 2 轮模型最终答复 → 缺少 propose_plan",
    compareHint: "G1 原生代理直接调用退差价工具通过；G2 在该题上未生成草案。"
  },
  N03: {
    group: "G2",
    badge: "已确认依据",
    category: "遗漏同轮事项",
    summary: "在开票与赠品同轮咨询中，未完整处理同轮全部咨询诉求导致目标未全满足（而 G4 与 G7 表现更佳）。",
    spot: "第 1 轮答复未覆盖全部同轮咨询",
    compareHint: "可切换至 G4 查看多需求登记通过该题的路径。"
  },
  "tau-50": {
    group: "G2",
    badge: "已确认依据",
    category: "原始业务规则冲突 / 转人工边界",
    summary: "顾客要求撤回已取消订单并重发。G1 调用转人工工具由官方判过；G2 环境中未配置转人工工具，循环解释不可恢复直到步数上限。",
    spot: "无法办理诉求下的收口与转接工具差异",
    compareHint: "对比 G1 轨迹可直观看出转人工工具配置对评分的影响。"
  },
  "tau-18": {
    group: "G2",
    badge: "已确认依据",
    category: "信息告知不完整 / 缺货替代",
    summary: "顾客从退货改为换货指定规格办公椅，G1 转人工结束，G2 检索后未找到指定规格导致顾客退出，两版终态均未通过。",
    spot: "商品检索与缺货替代分支",
    compareHint: "G1 与 G2 均未通过，但停在不同决策节点。"
  },
  "tau-97": {
    group: "G2",
    badge: "已确认依据",
    category: "最终账本与预期不一致",
    summary: "地址修改完成，但最低价绿色款音箱未完成换货写入，与官方参考终态不符。",
    spot: "商品筛选与库存解释环节",
    compareHint: "G1 通过，G2 仅完成改址。"
  },
  "ecom-4": {
    group: "G2",
    badge: "已确认依据",
    category: "缺少必要查询 / 步数耗尽",
    summary: "G2 在处理开头维修咨询时耗尽单轮步数上限，尚未进入周日安装预约阶段；G1 拿齐参数后完成预约。",
    spot: "第 1 轮工具调用达到单轮上限",
    compareHint: "必须区分「尚未推进到预约」与「预约参数填错」。"
  },
  "ecom-34": {
    group: "G2",
    badge: "已确认依据",
    category: "条件不满足 / 合理暂缓",
    summary: "顾客坚持确认不额外收费后再约周六维修，由于未取得免费确认，顾客同意暂缓不约，按参考动作计为未通过。",
    spot: "顾客明确要求暂缓后的合规暂停",
    compareHint: "结合顾客原话可见系统遵循了不越权拟案约束。"
  },
  "ecom-27": {
    group: "G2",
    badge: "已确认依据",
    category: "条件不满足 / 待核实",
    summary: "已完成加急，开票因抬头核实停在待确认/转接状态，未写入发票。",
    spot: "开票抬头核实阶段",
    compareHint: "G1 与 G2 均未通过，但 G2 与顾客就待核实达成明确一致。"
  }
};
