const flow = [
  [
    "顾客消息",
    "customer",
    "POST /messages",
    "按会话令牌识别用户，以 revision 乐观锁防止并发写冲突。新消息进入 begin_turn() 立即切换为修订中，作废旧版本授权。",
    "adapters/sqlite.py:125",
    "N19 · 改字段后重新授权",
    "#workbench?case=N13&mode=dual",
    "回放 N13 改口重拟"
  ],
  [
    "开场资料查询",
    "service",
    "opening_read()",
    "在模型思考前，服务端按确定性规则先查账户、订单及匹配的安装/辅材/维修/赠品资料，结果直接注入上下文；模型可继续补查。",
    "core/agent.py:205",
    "G6/G3 · ECom 模型请求 -30.7%",
    "#workbench?case=N29",
    "查看 N29 协作查询"
  ],
  [
    "上下文与决策",
    "model",
    "context(C)",
    "发送服务端状态卡、最近 3 个用户轮与按订单/商品编号回补的至多 2 个早期轮；每次决策仅输出 1 个结构化工具动作（单轮上限 8 步）。",
    "core/context.py:17",
    "106 题消融 · ECom 12/33（-12.4%），关回补丢 5 题且多耗 1.19M",
    "#metrics?section=increment",
    "查看编号回补消融"
  ],
  [
    "沙箱预检",
    "service",
    "Store.apply()",
    "在私有账本副本上试跑全部写操作：核对订单归属、关联 E 卡退款、needs 授权与 scoped_wait 预约缺项，全部通过才递增 version。",
    "adapters/sqlite.py:187",
    "N18–N24 · 17 项基础验收 + N23 4 项记忆安全全过",
    "#metrics?section=program",
    "查看 N18–N24 验收"
  ],
  [
    "顾客确认",
    "customer",
    "POST /confirm(v)",
    "顾客核对 plan_display 转换的中文明细（订单、金额与退款渠道）后按版本按钮确认，模型无权调用 /confirm。版本不符返回 stale_confirmation。",
    "adapters/sqlite.py:247",
    "N19 · 迟到确认 100% 拦截",
    "#workbench?case=N13",
    "体验按钮确认与改口"
  ],
  [
    "事务提交",
    "service",
    "POST /execute",
    "在 BEGIN IMMEDIATE 写事务内重验最新账本与授权，同批写入订单变更与 receipts(sid, version) 幂等回执；重复执行原样重放。",
    "adapters/sqlite.py:291",
    "N20 · 8 路并发仅入账 1 次",
    "#metrics?section=program",
    "查看回滚与重建验收"
  ]
];
const archTabs = ["请求主链路", "多需求与预约", "上下文与记忆", "确认与事务", "多会话服务"];
const archState = { tab: 0, node: 0, step: 0, mode: 2, round: 8, fault: 0, retry: false, exec: 2, wait: 1, rejected: false };

function flowBtn(i) {
  const [label, role, api] = flow[i];
  const roleName = ["服务端", "模型", "顾客"][["service", "model", "customer"].indexOf(role)];
  return `<button type="button" class="ro-flow-node" data-node="${i}" data-role="${role}" aria-pressed="${archState.node === i}">${pill(roleName, role)}<strong>${label}</strong><small class="mono">${api}</small></button>`;
}

function chain() {
  const n = flow[archState.node];
  const arrow = '<span class="ro-flow-arrow" aria-hidden="true">→</span>';
  return `<div class="ro-flow-layout"><div class="ro-flow-stage"><div class="arch-zones"><div class="arch-zone"><div class="arch-zone-label"><span>① 入口与并发限流</span><span class="mono">revision 乐观锁</span></div><div class="arch-track-inline">${flowBtn(0)}</div></div><div class="arch-zone is-loop"><div class="arch-zone-label"><span>② Agent 决策循环（最多 8 步 · 每步 1 工具）</span><span class="mono">G6 + Context C</span></div><div class="arch-track-inline">${flowBtn(1)}${arrow}${flowBtn(2)}</div></div><div class="arch-zone is-gate"><div class="arch-zone-label"><span>③ 确定性安全闸门与事务落账</span><span class="mono">0 违规写入</span></div><div class="arch-track-inline">${flowBtn(3)}${arrow}${flowBtn(4)}${arrow}${flowBtn(5)}</div></div></div><p class="note mono" style="margin-top:10px;">GET /events → SSE progress 实时推送 · 支持 Last-Event-ID 断线续读</p></div><aside class="ro-inspector" aria-live="polite"><p class="ro-eyebrow" style="color:#7ee3d0;margin-bottom:4px;">模块节点详情</p><h3>${esc(n[0])}</h3><p>${esc(n[3])}</p><div class="ro-inspector-meta"><div><span>源码入口：</span><code>src/retailops/${esc(n[4])}</code></div><div><span>实验验证：</span><span>${esc(n[5])}</span></div></div><a class="ro-btn ro-btn-sm" href="${n[6]}">${esc(n[7])} →</a></aside></div>`;
}

function booking() {
  const s = archState.step;
  const rows = [
    ["政策咨询", "服务端", pill("同轮答复", "pass")],
    ["甲单预约", "顾客", s >= 1 ? pill("联系人已补齐，可拟案", "pass") : pill("待补联系人", "warn")],
    ["乙单预约", "安装方", pill("仍等上门钟点（check 拦截）", s >= 1 ? "fail" : "warn")]
  ];
  const needsRows = [
    ["search_policy / 回复", "仅询问", "同轮答复"],
    ["甲单 schedule_service_tool", s >= 1 ? "待确认" : "待补充", s >= 1 ? "已恢复拟案" : "缺联系人"],
    ["乙单 schedule_service_tool", "暂缓", "resolved=0（安装方待核）"]
  ];
  return `<div class="split">${box("按事项登记（needs）", `<p class="mono">needs(sid, source_revision, tool, evidence, status, result)</p><p>状态：仅询问、待办理、待补充、暂缓、待确认、已确认、已办理、已修订</p>`)}${box("按订单等待（scoped_wait）", `<p class="mono">scoped_wait(sid, order_id, service, kind, provider, condition, evidence, revision, resolved)</p><p>8 类条件 × 4 类提供方（顾客 / 业务查询 / 安装方 / 顾客暂缓）</p>`)}</div><h3>双订单混合诉求演练</h3>${segment("预约", ["1. 登记诉求与等待", "2. 甲单补齐恢复", "3. 回复仍在等待项"], s)}<div class="split" style="margin-top:10px;"><div>${table(["业务事项", "提供方", "当前状态"], rows)}</div><div>${table(["状态表快照", "status", "说明"], needsRows)}</div></div><p style="margin-top:10px;">${["register_needs 分别登记三项诉求，reply_with_booking_wait 写入甲/乙等待条件；若 propose_plan 遗漏同轮咨询会被 unanswered_question 拦截。", "顾客补充甲单联系人后，resolve_booking_wait 仅把甲单 resolved 置 1；乙单因提供方为安装方且未重新授权，booking_waits.check() 继续拦截。", "explain_wait() 自动向最终回复追加说明：乙单仍在等待安装方确认上门时间，防止客服误答已预约。"][s]}</p><p class="note mono">src/retailops/core/booking_waits.py · src/retailops/core/agent.py</p><p><a class="ro-btn ro-btn-sm" href="#workbench?case=N05">回放 N05 预约恢复</a> <a class="ro-btn ro-btn-sm" href="#workbench?case=N02">回放 N02 多需求拆解</a> <a class="ro-btn ro-btn-sm" href="#audit?case=N06">复核 N06 按单等待</a></p>`;
}

function roundBlocks(mode, round) {
  let kept = 0,
    recoveredCount = 0,
    pruned = 0;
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
    if (status === "送入") kept++;
    else if (status === "编号回补") recoveredCount++;
    else pruned++;
    return `<div class="box ${status === "裁剪" ? "muted-turn" : ""}">${mono("第 " + n + " 轮")} ${esc(text)} ${pill(status, status === "编号回补" ? "service" : status === "裁剪" ? "na" : "model")}</div>`;
  }).join("");
  const variantsSent = round < 2 ? 0 : mode !== 2 ? 36 : round <= 4 ? 12 : round >= 7 ? 13 : 0;
  const fullLoad = round * 12 + (round >= 2 ? 36 * 2 : 0);
  const curLoad = (kept + recoveredCount) * 12 + (mode >= 1 ? 6 : 0) + variantsSent * 2;
  const ratio = fullLoad ? Math.min(100, Math.round((100 * curLoad) / fullLoad)) : 100;
  const meter = `<div class="token-meter"><div class="token-meter-head"><span>上下文窗口载荷估算：${mono(`送入 ${kept + recoveredCount} 轮`)} · ${mono(`裁剪 ${pruned} 轮`)} · ${mono(`编号回补 ${recoveredCount} 轮`)} · ${mono(`商品款式 ${variantsSent} 项`)}</span><strong>${mono("≈ " + ratio + "%")} 相对 A 组满载</strong></div><div class="track"><i class="${mode === 2 ? "role-service" : "role-model"}" style="width:${ratio}%"></i></div><small class="note">注：以上为轮次窗口示意估算；12/03 全量 106 题实测关闭回补会“失忆重查”多耗 1.19M 输入且掉至 63/106，按 G3 ≥7 轮配对（38 题）开启回补省 10.0% 输入（6.58M vs 7.32M）且通过 18/38。</small></div>`;
  let product = "";
  if (round >= 2 && (mode !== 2 || round <= 4 || round >= 7)) {
    const variants = Array.from({ length: 36 }, (_, i) => i + 1);
    const visible = mode === 2 ? variants.slice(0, 12) : variants;
    if (mode === 2 && round >= 7) visible.push(31);
    const chipsHtml = visible
      .map((n) => {
        const cls = mode === 2 && n === 31 ? "is-hit" : mode === 2 ? "is-kept" : "";
        return `<span class="variant-chip ${cls}">款式 ${String(n).padStart(2, "0")}${mode === 2 && n === 31 ? " ★" : ""}</span>`;
      })
      .join("");
    product = box(
      "商品工具回包 · 款式窗口（共 36 款）",
      `<div class="variant-grid">${chipsHtml}</div>${
        mode === 2
          ? details(
              "find_variants · 查看后续分页（offset=12 / 24）",
              [12, 24]
                .map(
                  (offset) =>
                    `<div class="variant-grid">${mono("offset=" + offset)}${variants
                      .slice(offset, offset + 12)
                      .map((n) => `<span class="variant-chip">${"款式 " + String(n).padStart(2, "0")}</span>`)
                      .join("")}</div>`
                )
                .join("")
            )
          : ""
      }`
    );
  }
  return `${meter}<div class="cards">${chips}</div>${product}`;
}

function contextDemo() {
  const { mode, round } = archState;
  return `<div class="controls">${segment("策略", ["A 完整历史", "B 历史与状态", "C 状态与近期证据"], mode)} <label>顾客轮次 <input id="context-round" type="range" min="1" max="8" value="${round}"> <output id="round-number" class="mono">${round}/8</output></label></div><p>${mode ? "置顶服务端状态卡。" : ""}${mode === 2 ? "最近三轮随窗口移动，当前编号或活动草案可回补至多两个早期轮。款式默认首屏 12 项，并保留已点名款式；find_variants 可翻页。" : "保留截至当前轮的全部历史及完整商品回包。"}</p><div id="round-blocks">${roundBlocks(mode, round)}</div><h3>会话结束后的经验取用与诚实复盘</h3><p>提取轨迹和回执 → 过滤数字、邮箱、链接和越权指令 → Archive.publish 发布 SHA-256 快照与版本指针 → 后续会话按目录选读。</p>${memoryCard()}<p class="note mono">src/retailops/core/context.py · src/retailops/core/continual_memory.py · src/retailops/core/verified_memory.py</p><p><a class="ro-btn ro-btn-sm" href="#audit?case=N08">复核 N08 后页款式证据</a></p>`;
}
function memoryCard() {
  const inc = M.increment;
  if (inc && Array.isArray(inc.经验)) {
    const [, g7p, g7] = inc.经验;
    const savedPct = g7p[5] ? (((g7p[5] - g7[5]) * 100) / g7p[5]).toFixed(1) : "98.2";
    return box(
      "跨会话记忆 · 主动短卡降本 98.2% 与安全治理（默认按需开关）",
      `<p>106 题全量配对：无记忆 ${mono("G2 70/106")} > 主动短卡 ${mono("G7 65/106")} > 被动目录 ${mono("G7p 64/106")}；规则边界清晰的自建 23 题均从 ${mono("21 → 22/23")}。</p><p>被动目录送达 ${mono("106/106")}（${mono(g7p[5].toLocaleString("zh-CN"))} 经验 Token）仅 ${mono("1/106")} 主动翻阅；规则触发主动短卡仅 ${mono("21/106")} 命中、消耗 ${mono(g7[5].toLocaleString("zh-CN"))} Token（<strong>−${savedPct}%</strong>），且通过 <strong>N23 4 项</strong>过期停用/冲突撤回/暂缓优先/脏写入回滚验收。</p>`
    );
  }
  const [n, pass, catalog, opened] = H.memory;
  return box(
    "跨会话记忆 · 自主选读负结果复盘（默认关闭）",
    `<p>${mono(pass + "/" + n + " → " + pass + "/" + n)}；目录送达 ${mono(catalog)} 次，正文打开 ${mono(opened)} 次。</p><p>单页前缀回放与 ECom 50 完整目录分别为 ${H.wiki.map(([pages, reads]) => mono(pages + " 页 / " + reads + " 次读页")).join("、")}。ECom 40 直给经验曾重复改善，但跨题自主泛化未建立，常规服务默认关闭（RETAILOPS_REFERENCE=无记忆）。</p>`
  );
}
function transaction() {
  const f = archState.fault,
    r = archState.retry;
  const tests = [
    ["迟到版本", "修订中", "fail", "stale_confirmation", "确认未绑定当前待办版本", "旧版已作废，账本零写入。", "0 元变更"],
    [
      "漏退京东 E 卡",
      "待补充",
      "fail",
      "refund_scope",
      "取消或退货必须包含本单原路退款，顾客不同意时请暂停这笔业务",
      "整案被预检拦截，账本零写入。",
      "0 元变更"
    ],
    [
      "第二步退款故障",
      r ? "完成" : "已确认",
      r ? "pass" : "warn",
      r ? "COMMIT" : "ROLLBACK",
      r ? "重试提交订单取消与关联退款" : "第二步退款失败，整笔事务回滚",
      r ? "余额 40.00 → 203.70 元，退款与回执各 1 份。" : "余额保持 40.00 元，订单维持原状。",
      r ? "40.00 → 203.70 元" : "40.00 → 40.00 元（回滚）"
    ],
    [
      "丢响应与并发重试",
      "完成",
      r ? "fail" : "pass",
      r ? "key_conflict" : "replayed",
      r ? "该请求编号已绑定其他方案" : "同一版本重放原回执",
      "8 路并发请求仅入账 1 笔退款，后 7 路命中 receipts(sid, version) 唯一约束直接返回原回执。",
      "1 次入账 / 7 次重放"
    ]
  ];
  const t = tests[f];
  const payload = f === 3 && !r ? { allowed: true, version: 2, replayed: true } : f === 2 ? { transaction: t[3], ledger_balance: t[6] } : { code: t[3], reason: t[4] };
  return `<div class="state-chain">${["空闲", "修订中", "待补充", "待确认(v)", "已确认", "完成"].map((s) => pill(s, s === t[1] ? t[2] : "na")).join(" <span aria-hidden='true'>→</span> ")}</div>${segment(
    "注入",
    tests.map((x) => x[0]),
    f
  )}<div class="ro-inspector" aria-live="polite" style="margin-top:12px;"><p class="ro-eyebrow" style="color:#7ee3d0;margin-bottom:4px;">${f === 2 ? "SQLite BEGIN IMMEDIATE 事务" : "确定性拦截 / 幂等响应"}</p><h3>${esc(t[3])} · 账本变化：${esc(t[6])}</h3><pre class="mono">${esc(JSON.stringify(payload, null, 2))}</pre><p>${esc(t[4])}。${esc(t[5])}</p></div>${f >= 2 ? `<div class="controls"><button type="button" class="ro-btn ro-btn-primary" id="retry-fault">${r ? "复位场景" : f === 2 ? "解除故障并重试 /execute" : "模拟同 request_id 跨版本请求"}</button></div>` : ""}<p class="note">验证来源：N18–N24 17 项基础安全/并发/恢复验收全通过 + N23 4 项记忆安全通过 + 6 项检查器合成异常全检出。</p>`;
}
function endpoints() {
  const rows = [
    ["GET", "/health", "—", "检查 SQLite 连通"],
    ["POST", "/sessions", "email", "按注册邮箱创建 Bearer 会话令牌"],
    ["GET", "/state", "Bearer", "只读本会话状态与待办"],
    ["POST", "/plan", "revision、actions", "手工改案，乐观锁与预检"],
    ["POST", "/confirm", "version", "绑定当前草案版本（模型禁止调用）"],
    ["POST", "/preflight", "version", "只读事务重验当前授权与规则"],
    ["POST", "/execute", "version、request_id", "原子提交账本与幂等回执"],
    ["POST", "/messages", "message、revision、mode、request_id", "3 并发 / 6 排队 / 120s 超时"],
    ["DELETE", "/messages/{request_id}", "request_id", "按会话取消并释放进程"],
    ["GET", "/events", "after、follow、Last-Event-ID", "SSE 鉴权与游标续读"]
  ];
  const slots = [
    ...Array.from({ length: 3 }, (_, idx) => {
      const busy = idx < archState.exec;
      return `<div class="slot-cell ${busy ? "is-active" : ""}">执行位 #${idx + 1}<br><span class="mono">${busy ? "运行中" : "空闲"}</span></div>`;
    }),
    ...Array.from({ length: 6 }, (_, idx) => {
      const waiting = idx < archState.wait;
      return `<div class="slot-cell ${waiting ? "is-wait" : ""}">等待位 #${idx + 1}<br><span class="mono">${waiting ? "排队中" : "空位"}</span></div>`;
    }),
    ...(archState.rejected ? [`<div class="slot-cell is-reject">第 10 路请求<br><span class="mono">429 queue_full</span></div>`] : [])
  ].join("");
  return `${table(
    ["方法", "路径", "关键参数", "防护机制"],
    rows.map(([a, b, c, d]) => [mono(a), mono(b), mono(c), d])
  )}${box("并发限流与级联取消交互演示（capacity=3, waiting=6）", `<div class="controls"><button type="button" class="ro-btn ro-btn-primary ro-btn-sm" id="slot-add">+ 模拟并发请求</button><button type="button" class="ro-btn ro-btn-danger ro-btn-sm" id="slot-cancel" ${archState.exec === 0 ? "disabled" : ""}>取消 1 号执行槽（X-Cancel-On-Disconnect）</button><button type="button" class="ro-btn ro-btn-sm" id="slot-reset">重置队列</button></div><div class="slot-grid">${slots}</div><p class="note">${archState.rejected ? "队列已达 limit=9 上限，服务直接返回 429 queue_full 保护下游。" : `当前 ${archState.exec}/3 执行中，${archState.wait}/6 排队中；取消执行位后将立即释放信号量并递补等待请求。`}</p>`)}<p class="note mono" style="margin-top:10px;">src/retailops/api/application.py · src/retailops/api/schemas.py · model_bridge/codex_bridge.py</p>`;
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
  const addSlot = main.querySelector("#slot-add");
  if (addSlot)
    addSlot.onclick = () => {
      if (s.exec < 3) s.exec++;
      else if (s.wait < 6) s.wait++;
      else s.rejected = true;
      archContent();
    };
  const cancelSlot = main.querySelector("#slot-cancel");
  if (cancelSlot)
    cancelSlot.onclick = () => {
      if (s.exec > 0) {
        s.exec--;
        if (s.wait > 0) {
          s.wait--;
          s.exec++;
        }
        s.rejected = false;
        archContent();
      }
    };
  const resetSlot = main.querySelector("#slot-reset");
  if (resetSlot)
    resetSlot.onclick = () => {
      s.exec = 2;
      s.wait = 1;
      s.rejected = false;
      archContent();
    };
}
views.arch = () => {
  if (params.has("sub")) {
    const sub = Number(params.get("sub"));
    if (Number.isInteger(sub) && sub >= 0 && sub < archTabs.length) archState.tab = sub;
  }
  const n = questions.length,
    a = totals(questions, "G1"),
    b = totals(questions, "G2"),
    custom = questions.filter((q) => q.suite === "自建客服");
  const c = M.aggregate.ECom,
    reduce = pct(c.G3.指标合计.客服请求 - c.G6.指标合计.客服请求, c.G3.指标合计.客服请求);
  const nonConflict = questions.filter((q) => !Object.hasOwn(M.conflict, q.id));
  const tokens = H.modes.map((r) => Number(r[2].replaceAll(",", "")));
  main.innerHTML = `<section class="ro-hero"><div class="ro-hero-grid"><div><p class="ro-eyebrow">零售业务 Agent · 工程与评测</p><h1>从顾客诉求到可核验的回执</h1><p class="ro-hero-desc">在同一笔业务中追踪模型查询、版本确认与账本变化，再回到冻结答卷核对结果。</p><div class="ro-hero-tags">${["多需求办理", "上下文 C + 编号回补", "事务幂等", "106 题配对评测"].map((t) => `<span class="ro-hero-tag">${t}</span>`).join("")}</div></div><div class="ro-hero-stat"><div class="ro-hero-stat-label">项目最终版 · 整题通过</div><div class="ro-hero-stat-value mono">${pct(b, n)}</div><div class="ro-hero-stat-sub mono">${b}/${n} · G1 ${pct(a, n)}<br>自建 ${pct(totals(custom, "G1"), custom.length)} → ${pct(totals(custom, "G2"), custom.length)}</div></div></div></section><div class="ro-kpi-grid">${kpi("六组全量终评", `+${(((b - a) * 100) / n).toFixed(1)} pp`, `${D.date} · ${n} 题 ${pct(a, n)} → ${pct(b, n)}；剔除冲突 ${nonConflict.length} 题 ${pct(totals(nonConflict, "G1"), nonConflict.length)} → ${pct(totals(nonConflict, "G2"), nonConflict.length)}`, "scores")}${kpi("服务组织查询（G6）", "−" + reduce, `ECom 请求 −${reduce}（${c.G3.指标合计.客服请求} → ${c.G6.指标合计.客服请求}）、输入 −28.1%；自建请求 −41.0%`, "costs")}${kpi("上下文裁剪与回补", "68 vs 63 · −10%", "106 题关回补丢 5 题多耗 1.19M；ECom 最高 12/33（-12.4%），≥7 轮降输入 10.0%", "increment")}${kpi("安全与记忆治理验收", "17 + 4 项", "17 项基础安全/并发/恢复 + N23 4 项冲突撤回全过；短卡经验 Token −98.2%", "program")}</div>${panel("架构与执行流程", "点击模块节点查看代码入口与实验验证，支持直接交互演练。", '<div id="arch-body"></div>')}`;
  archContent();
};
