const flow = [
  [
    "顾客消息",
    "customer",
    "POST /messages",
    "按会话令牌识别用户，以 revision 检查并发写入。新消息先撤销旧版本授权。",
    "adapters/sqlite.py:125",
    "N19 · 改字段后重新授权"
  ],
  [
    "开场资料查询",
    "service",
    "opening_read()",
    "服务先查账户、订单及匹配的商品资料。模型可继续补查。",
    "core/agent.py:205",
    "G6/G3 · 同题成本对照"
  ],
  [
    "上下文与决策",
    "model",
    "context(C)",
    "把状态、近期用户轮与关联编号交给模型，每次决策产生一个结构化工具步骤。",
    "core/context.py:17",
    "长会话 · 三种策略各 6/6"
  ],
  [
    "沙箱预检",
    "service",
    "Store.apply()",
    "在账本副本核验订单归属、退款去向、需求授权和预约缺项，全部满足后才生成草案。",
    "adapters/sqlite.py:187",
    "N18 · 参数与归属检查"
  ],
  [
    "顾客确认",
    "customer",
    "POST /confirm(v)",
    "按中文明细复核订单、金额及支付渠道。只有当前版本可获得授权。",
    "adapters/sqlite.py:247",
    "N19 · 迟到确认拦截"
  ],
  [
    "事务提交",
    "service",
    "POST /execute",
    "事务内重验全部操作，同时保存账本和回执。重复执行按会话与版本取回原回执。",
    "adapters/sqlite.py:291",
    "N20 · 回滚、重试及重建"
  ]
];
const archTabs = ["请求主链路", "多需求与预约", "上下文与记忆", "确认与事务", "多会话服务"];
const archState = { tab: 0, node: 0, step: 0, mode: 2, round: 8, fault: 0, retry: false };
function chain() {
  const n = flow[archState.node];
  return `<div class="ro-flow-layout"><div class="ro-flow-stage"><div class="ro-flow-track">${flow.map(([label, role, api], i) => `<button class="ro-flow-node" data-node="${i}" data-role="${role}" aria-pressed="${archState.node === i}">${pill(["服务端", "模型", "顾客"][["service", "model", "customer"].indexOf(role)], role)}<strong>${label}</strong><small class="mono">${api}</small></button>`).join("")}</div><p class="note mono">GET /events → progress → Last-Event-ID 断点续读</p></div><aside class="ro-inspector"><h3>${n[0]}</h3><p>${n[3]}</p><div class="ro-inspector-meta"><code>src/retailops/${n[4]}</code><span>${n[5]}</span></div></aside></div>`;
}
function booking() {
  const s = archState.step;
  return `<div class="split">${box("按事项登记", `<p class="mono">needs(sid, source_revision, tool, evidence, status, result)</p><p>仅询问、待办理、待补充、暂缓、待确认、已确认、已办理、已修订</p>`)}${box("按订单等待", `<p class="mono">scoped_wait(sid, order_id, service, kind, provider, condition, evidence, revision, resolved)</p><p>日期、钟点、费用、空间、墙体、联系人、办理授权、其他。提供方可为顾客、业务查询、安装方或顾客暂缓。</p>`)}</div><h3>双订单演练</h3>${segment("预约", ["登记诉求", "甲单补齐", "回复等待事项"], s)}${table(
    ["事项", "提供方", "当前状态"],
    [
      ["政策咨询", "服务端", "同轮答复"],
      ["甲单预约", "顾客", s ? "联系人已补齐，可拟案" : "待补联系人"],
      ["乙单预约", "安装方", "仍等上门钟点"]
    ]
  )}<p>${["register_needs 登记三项诉求。reply_with_booking_wait 记录缺项；propose_plan 遗漏同轮咨询会触发 unanswered_question。", "resolve_booking_wait 仅解除甲单，booking_waits.check() 继续拦截乙单。", "explain_wait() 追加提示：乙单仍在等待安装方确认上门时间。"][s]}</p><small class="mono">src/retailops/core/booking_waits.py · src/retailops/core/agent.py</small><p><a href="#workbench?case=N05">回放 N05 预约恢复</a> · <a href="#audit?case=N06">复核 N06 按单等待</a></p>`;
}
function roundBlocks(mode, round) {
  const chips = Array.from({ length: round }, (_, idx) => {
    const n = idx + 1,
      recent = n > round - 3,
      recovered = mode === 2 && round >= 7 && n === 2;
    const text =
      n === 2
        ? "演示单甲 · 商品 36 款"
        : n === 7
          ? "再次引用演示单甲与款式 31"
          : n === 8
            ? "沿用当前草案的订单及款式"
            : "顾客轮";
    const status = mode !== 2 || recent ? "送入" : recovered ? "编号回补" : "裁剪";
    return `<div class="box ${status === "裁剪" ? "muted-turn" : ""}">${mono("第 " + n + " 轮")} ${esc(text)} ${pill(status, status === "编号回补" ? "service" : status === "裁剪" ? "na" : "model")}</div>`;
  }).join("");
  let product = "";
  if (round >= 2 && (mode !== 2 || round <= 4 || round >= 7)) {
    const variants = Array.from({ length: 36 }, (_, i) => i + 1),
      label = (n) => mono("款式 " + String(n).padStart(2, "0"));
    const selected = mode === 2 ? variants.slice(0, 12) : variants;
    if (mode === 2 && round >= 7) selected.push(31);
    product = box(
      "商品工具回包 · 模拟款式编号",
      `<p>${selected.map(label).join(" · ")}</p>${
        mode === 2
          ? details(
              "find_variants · 查看后续分页",
              [12, 24]
                .map(
                  (offset) =>
                    `<p>${mono("offset=" + offset)} · ${variants
                      .slice(offset, offset + 12)
                      .map(label)
                      .join(" · ")}</p>`
                )
                .join("")
            )
          : ""
      }`
    );
  }
  return `<div class="cards">${chips}</div>${product}`;
}

function contextDemo() {
  const { mode, round } = archState;
  return `${segment("策略", ["A 完整历史", "B 历史与状态", "C 状态与近期证据"], mode)} <label>顾客轮次 <input id="context-round" type="range" min="1" max="8" value="${round}"> <output id="round-number" class="mono">${round}/8</output></label><p>${mode ? "置顶服务端状态卡。" : ""}${mode === 2 ? "最近三轮随窗口移动，当前编号或活动草案可回补至多两个早期轮。款式默认首屏 12 项，并保留已点名款式；find_variants 可翻页。" : "保留截至当前轮的全部历史及完整商品回包。"}</p><div id="round-blocks">${roundBlocks(mode, round)}</div><h3>会话结束后的经验取用</h3><p>提取轨迹和回执 → 过滤数字、邮箱、链接和越权指令 → Archive.publish 发布 SHA-256 快照与版本指针 → 后续会话按目录选读。</p>${memoryCard()}<small class="mono">core/context.py · core/continual_memory.py · core/verified_memory.py</small><p><a href="#audit?case=N08">复核 N08 后页款式证据</a></p>`;
}
function memoryCard() {
  const [n, pass, catalog, opened] = H.memory;
  return box(
    "跨会话记忆 · 自主选读",
    `<p>${mono(pass + "/" + n + " → " + pass + "/" + n)}；目录送达 ${mono(catalog)} 次，正文打开 ${mono(opened)} 次。</p><p>单页前缀回放与 ECom 50 完整目录分别为 ${H.wiki.map(([pages, reads]) => mono(pages + " 页 / " + reads + " 次读页")).join("、")}。ECom 40 直给经验曾重复改善，跨题收益尚未建立，常规服务默认关闭。</p>`
  );
}
function transaction() {
  const f = archState.fault,
    r = archState.retry;
  const tests = [
    ["迟到版本", "修订中", "stale_confirmation", "确认未绑定当前待办版本", "旧版已作废，账本零写入。"],
    [
      "漏退京东 E 卡",
      "待补充",
      "refund_scope",
      "取消或退货必须包含本单原路退款，顾客不同意时请暂停这笔业务",
      "整案被预检拦截，账本零写入。"
    ],
    [
      "第二步退款故障",
      r ? "完成" : "已确认",
      r ? "COMMIT" : "ROLLBACK",
      r ? "重试提交订单与退款" : "退款失败，回滚整个事务",
      r ? "余额 203.70 元，退款与回执各一份。" : "余额 40.00 元，订单保持原状。"
    ],
    [
      "丢响应与并发重试",
      "完成",
      r ? "key_conflict" : "replayed",
      r ? "该请求编号已绑定其他方案" : "同一版本重放原回执",
      "8 路请求共一笔退款，后 7 路取得已有回执。"
    ]
  ];
  const t = tests[f];
  return `<p>${["空闲", "修订中", "待补充", "待确认(v)", "已确认", "完成"].map((s) => pill(s, s === t[1] ? "customer" : "na")).join(" → ")}</p>${segment(
    "注入",
    tests.map((t) => t[0]),
    f
  )}<div class="ro-inspector" aria-live="polite"><h3>${f === 2 ? "事务状态" : "服务响应"} · ${esc(t[2])}</h3><p class="mono">${esc(JSON.stringify(f === 3 && !r ? { replayed: true } : f === 2 ? { transaction: t[2] } : { code: t[2], reason: t[3] }))}</p><p>${t[3]}。${t[4]}</p></div>${f >= 2 ? `<button class="ro-btn" id="retry-fault">${r ? "复位" : f === 2 ? "解除故障并重试" : "跨版本复用请求号"}</button>` : ""}<p class="note">交互模拟 · 验证来源：固定程序 N18–N20、服务执行门禁专题及 ${esc(H.faults.slice(0, 5).join("、"))}。</p>`;
}
function endpoints() {
  const rows = [
    ["GET", "/health", "—", "检查 SQLite 连通"],
    ["POST", "/sessions", "email", "按注册邮箱创建令牌"],
    ["GET", "/state", "Bearer", "只读本会话"],
    ["POST", "/plan", "revision、actions", "版本乐观锁与预检"],
    ["POST", "/confirm", "version", "绑定当前草案"],
    ["POST", "/preflight", "version", "重验当前授权"],
    ["POST", "/execute", "version、request_id", "原子提交与幂等"],
    ["POST", "/messages", "message、revision、mode、request_id", "容量与超时控制"],
    ["DELETE", "/messages/{request_id}", "request_id", "按会话取消"],
    ["GET", "/events", "after、follow、Last-Event-ID", "鉴权、游标续读"]
  ];
  return `${table(
    ["方法", "路径", "关键参数", "防护"],
    rows.map(([a, b, c, d]) => [mono(a), mono(b), mono(c), d])
  )}<p>3 个执行位 → 6 个等待位 → 队满返回 429 queue_full。120 秒超时返回 504；取消沿桥接头 X-Cancel-On-Disconnect 释放模型进程。重启后通过 Docker 数据卷查回执。</p><small class="mono">api/application.py · api/schemas.py · model_bridge/codex_bridge.py</small>`;
}
function kpi(label, value, foot, id) {
  return `<a class="ro-kpi-card" href="#metrics?section=${id}"><div class="ro-kpi-head">${label}</div><div class="ro-kpi-value mono">${value}</div><div class="ro-kpi-foot">${foot}</div></a>`;
}
function archContent() {
  const s = archState;
  document.querySelector("#arch-body").innerHTML =
    segment("架构", archTabs, s.tab) + [chain, booking, contextDemo, transaction, endpoints][s.tab]();
  for (const [key, k] of [
    ["架构", "tab"],
    ["预约", "step"],
    ["策略", "mode"],
    ["注入", "fault"]
  ])
    bindSegment(key, (i) => {
      s[k] = i;
      s.retry = false;
      archContent();
    });
  main.querySelectorAll("[data-node]").forEach(
    (b) =>
      (b.onclick = () => {
        s.node = +b.dataset.node;
        archContent();
      })
  );
  const slider = main.querySelector("#context-round");
  if (slider)
    slider.oninput = () => {
      s.round = +slider.value;
      main.querySelector("#round-number").textContent = s.round + "/8";
      main.querySelector("#round-blocks").innerHTML = roundBlocks(s.mode, s.round);
    };
  const retry = main.querySelector("#retry-fault");
  if (retry)
    retry.onclick = () => {
      s.retry = !s.retry;
      archContent();
    };
}
views.arch = () => {
  const n = questions.length,
    a = totals(questions, "G1"),
    b = totals(questions, "G2"),
    custom = questions.filter((q) => q.suite === "自建客服");
  const c = M.aggregate.ECom,
    reduce = pct(c.G3.指标合计.客服请求 - c.G6.指标合计.客服请求, c.G3.指标合计.客服请求);
  const nonConflict = questions.filter((q) => !Object.hasOwn(M.conflict, q.id));
  const tokens = H.modes.map((r) => Number(r[2].replaceAll(",", "")));
  main.innerHTML = `<section class="ro-hero"><div class="ro-hero-grid"><div><p class="ro-eyebrow">零售业务 Agent · 工程与评测</p><h1>从顾客诉求到可核验的回执</h1><p class="ro-hero-desc">在同一笔业务中追踪模型查询、版本确认与账本变化，再回到冻结答卷核对结果。</p><div class="ro-hero-tags">${["多需求办理", "上下文 C", "事务幂等", "配对评测"].map((t) => `<span class="ro-hero-tag">${t}</span>`).join("")}</div></div><div class="ro-hero-stat"><div class="ro-hero-stat-label">项目最终版 · 整题通过</div><div class="ro-hero-stat-value mono">${pct(b, n)}</div><div class="ro-hero-stat-sub mono">${b}/${n} · G1 ${pct(a, n)}<br>自建 ${pct(totals(custom, "G1"), custom.length)} → ${pct(totals(custom, "G2"), custom.length)}</div></div></div></section><div class="ro-kpi-grid">${kpi("六组全量终评", `+${(((b - a) * 100) / n).toFixed(1)} pp`, `${D.date} · ${n} 题 ${pct(a, n)} → ${pct(b, n)}；剔除冲突 ${nonConflict.length} 题 ${pct(totals(nonConflict, "G1"), nonConflict.length)} → ${pct(totals(nonConflict, "G2"), nonConflict.length)}`, "scores")}${kpi("长会话输入 Token", "−" + pct(tokens[0] - tokens[2], tokens[0]), "服务验证 · 2 题 × 3 次，各组 6/6", "history")}${kpi("服务组织查询", "−" + reduce, `12 月 1 日 ECom 33 题 · ${c.G3.指标合计.客服请求} → ${c.G6.指标合计.客服请求}；自建 ${M.aggregate.自建客服.G6.有效}/${M.aggregate.自建客服.G6.题数} 个有效位置`, "costs")}${kpi("确定性违规执行", H.gates[0], "服务验证 · 20 账户，合法误拦 " + H.gates[1], "program")}</div>${panel("架构与执行流程", "点击节点可查看服务、模型和顾客在该步骤的职责。", '<div id="arch-body"></div>')}`;
  archContent();
};
