"use strict";
/* 二级页面：16 个技术模块统一 9 段式详情与机制模拟演练 */

const modSimState = {
  bookingStep: 0,
  ctxMode: 2,
  ctxRound: 8,
  txFault: 0,
  txRetry: false,
  exec: 2,
  wait: 1,
  rejected: false,
  genericStep: 0
};

function simBookingDemo() {
  const s = modSimState.bookingStep;
  const laneData = [
    ["政策咨询", "服务端", pill("同轮直接答复", "pass")],
    ["甲单预约", "顾客", s >= 1 ? pill("联系人已补齐，可拟案", "pass") : pill("待补联系人", "warn")],
    ["乙单预约", "安装方", pill("仍等上门钟点（check 拦截）", s >= 1 ? "fail" : "warn")]
  ];
  const needsRows = [
    ["search_policy / 回复", "仅询问", "同轮答复"],
    ["甲单 schedule_service_tool", s >= 1 ? "待确认" : "待补充", s >= 1 ? "已恢复拟案" : "缺联系人"],
    ["乙单 schedule_service_tool", "暂缓", "resolved=0（安装方待核）"]
  ];
  const msgs = [
    "register_needs 分别登记三项诉求，reply_with_booking_wait 写入甲/乙等待条件；若 propose_plan 遗漏同轮咨询会被 unanswered_question 拦截。",
    "顾客补充甲单联系人后，resolve_booking_wait 仅把甲单 resolved 置 1；乙单因提供方为安装方且未重新授权，booking_waits.check() 继续拦截。",
    "explain_wait() 自动向最终回复追加说明：乙单仍在等待安装方确认上门时间，防止客服误答已预约。"
  ];
  return `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
      <strong>多订单预约泳道演练</strong>${provBadge("sim")}
    </div>
    ${segment("预约演练", ["1. 登记诉求与等待", "2. 甲单补齐恢复", "3. 追述仍在等待项"], s)}
    <div class="split" style="margin-top:10px;">
      ${box("多订单泳道状态", table(["业务事项", "提供方", "当前状态"], laneData))}
      ${box("needs / scoped_wait 快照", table(["事项", "status", "说明"], needsRows))}
    </div>
    <p style="margin-top:10px;">${esc(msgs[s])}</p>`;
}

function roundBlocksHtml(mode, round) {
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
            ? "沿用当前草案订单及款式"
            : "普通对话轮";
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
  const meter = `<div class="token-meter">
    <div class="token-meter-head">
      <span>载荷示意估算：${mono(`送入 ${kept + recoveredCount} 轮`)} · ${mono(`裁剪 ${pruned} 轮`)} · ${mono(`编号回补 ${recoveredCount} 轮`)} · ${mono(`商品款式 ${variantsSent} 项`)}</span>
      <strong>${mono("≈ " + ratio + "%")} 相对 A 组满载</strong>
    </div>
    <div class="track"><i class="${mode === 2 ? "role-service" : "role-model"}" style="width:${ratio}%"></i></div>
    <small class="note">注：此处为机制原理示意估算；12-03 全量 106 题实测关闭回补会“失忆重查”多耗 1.19M 输入且掉至 63/106，≥7 轮长对话开启回补较全历史 G3 省输入 10.0%。</small>
  </div>`;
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

function simContextDemo() {
  return `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
      <strong>Context A / B / C 裁剪与编号回补原理演练</strong>${provBadge("sim")}
    </div>
    <div class="controls">
      ${segment("上下文策略", ["A 完整历史", "B 历史与状态", "C 状态与近期证据"], modSimState.ctxMode)}
      <label>顾客轮次 <input id="mod-ctx-round" type="range" min="1" max="8" value="${modSimState.ctxRound}"> <output id="mod-ctx-num" class="mono">${modSimState.ctxRound}/8</output></label>
    </div>
    <div id="mod-ctx-blocks">${roundBlocksHtml(modSimState.ctxMode, modSimState.ctxRound)}</div>`;
}

function simTxDemo() {
  const f = modSimState.txFault,
    r = modSimState.txRetry;
  const tests = [
    ["迟到版本", "修订中", "fail", "stale_confirmation", "确认未绑定当前待办版本", "旧版已作废，账本零写入。", "0 元变更"],
    ["漏退京东 E 卡", "待补充", "fail", "refund_scope", "取消或退货必须包含本单原路退款，顾客不同意时请暂停这笔业务", "整案被预检拦截，账本零写入。", "0 元变更"],
    ["第二步退款故障", r ? "完成" : "已确认", r ? "pass" : "warn", r ? "COMMIT" : "ROLLBACK", r ? "重试提交订单取消与关联退款" : "第二步退款失败，整笔事务回滚", r ? "余额 40.00 → 203.70 元，退款与回执各 1 份。" : "余额保持 40.00 元，订单维持原状。", r ? "40.00 → 203.70 元" : "40.00 → 40.00 元（回滚）"],
    ["丢响应与并发重试", "完成", r ? "fail" : "pass", r ? "key_conflict" : "replayed", r ? "该请求编号已绑定其他方案" : "同一版本重放原回执", "8 路并发请求仅入账 1 笔退款，后 7 路命中 receipts(sid, version) 唯一约束直接返回原回执。", "1 次入账 / 7 次重放"]
  ];
  const t = tests[f];
  const payload =
    f === 3 && !r
      ? { allowed: true, version: 2, replayed: true }
      : f === 2
        ? { transaction: t[3], ledger_balance: t[6] }
        : { code: t[3], reason: t[4] };
  return `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
      <strong>确认状态机与事务故障注入演练</strong>${provBadge("sim")}
    </div>
    <div class="state-chain">${["空闲", "修订中", "待补充", "待确认(v)", "已确认", "完成"].map((s) => pill(s, s === t[1] ? t[2] : "na")).join(" <span aria-hidden='true'>→</span> ")}</div>
    ${segment("故障注入", tests.map((x) => x[0]), f)}
    <div class="ro-inspector" aria-live="polite" style="margin-top:10px;">
      <p class="ro-eyebrow" style="color:#7ee3d0;margin-bottom:4px;">${f === 2 ? "SQLite BEGIN IMMEDIATE 事务" : "确定性拦截 / 幂等响应"}</p>
      <h3>${esc(t[3])} · 账本变化：${esc(t[6])}</h3>
      <pre class="mono">${esc(JSON.stringify(payload, null, 2))}</pre>
      <p>${esc(t[4])}。${esc(t[5])}</p>
    </div>
    ${f >= 2 ? `<div class="controls"><button type="button" class="ro-btn ro-btn-primary" id="mod-tx-retry">${r ? "复位场景" : f === 2 ? "解除故障并重试 /execute" : "模拟同 request_id 跨版本请求"}</button></div>` : ""}`;
}

function simServiceDemo() {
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
      const busy = idx < modSimState.exec;
      return `<div class="slot-cell ${busy ? "is-active" : ""}">执行位 #${idx + 1}<br><span class="mono">${busy ? "运行中" : "空闲"}</span></div>`;
    }),
    ...Array.from({ length: 6 }, (_, idx) => {
      const waiting = idx < modSimState.wait;
      return `<div class="slot-cell ${waiting ? "is-wait" : ""}">等待位 #${idx + 1}<br><span class="mono">${waiting ? "排队中" : "空位"}</span></div>`;
    }),
    ...(modSimState.rejected ? [`<div class="slot-cell is-reject">第 10 路请求<br><span class="mono">429 queue_full</span></div>`] : [])
  ].join("");
  return `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
      <strong>FastAPI 多会话并发限流与级联取消演练</strong>${provBadge("sim")}
    </div>
    <div class="controls">
      <button type="button" class="ro-btn ro-btn-primary ro-btn-sm" id="mod-slot-add">+ 模拟并发请求</button>
      <button type="button" class="ro-btn ro-btn-danger ro-btn-sm" id="mod-slot-cancel" ${modSimState.exec === 0 ? "disabled" : ""}>取消 1 号执行槽（X-Cancel-On-Disconnect）</button>
      <button type="button" class="ro-btn ro-btn-sm" id="mod-slot-reset">重置队列</button>
    </div>
    <div class="slot-grid">${slots}</div>
    <p class="note">${modSimState.rejected ? "队列已达 limit=9 上限，直接返回 429 queue_full 保护下游。" : `当前 ${modSimState.exec}/3 执行中，${modSimState.wait}/6 排队中；取消执行位后立即释放信号量并递补等待请求。`}</p>
    ${details("查看 10 个 FastAPI 端点契约清单", table(["方法", "路径", "关键参数", "防护机制"], rows.map(([a, b, c, d]) => [mono(a), mono(b), mono(c), d])))}`;
}

function simMemoryDemo() {
  const inc = M.increment;
  const g7pTok = inc?.经验?.[1]?.[5] || 229136;
  const g7Tok = inc?.经验?.[2]?.[5] || 4171;
  return `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
      <strong>跨会话经验注入与默认关闭取舍</strong>${provBadge("frozen")}
    </div>
    <div class="split">
      ${box("G7p 被动目录（106/106 送达，仅 1 次主动翻阅）", `<p class="mono">${fmt(g7pTok)} 经验 Token</p><p class="note">模型几乎不主动打开目录正文，白白占用窗口却仅通过 64/106。</p>`)}
      ${box("G7 规则触发主动短卡（21/106 命中）", `<p class="mono">${fmt(g7Tok)} 经验 Token ${pill("−98.2%", "service")}</p><p class="note">精准短卡省去冗余目录，自建 21→22/23，但全量 65/106 仍低于无记忆 G2 (70/106)，故常规默认关闭。</p>`)}
    </div>`;
}

function simGenericDemo(mod) {
  const stepIdx = Math.min(modSimState.genericStep, mod.steps.length - 1);
  return `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
      <strong>${esc(mod.name)} · 执行步骤交互走查</strong>${provBadge("sim")}
    </div>
    <div class="controls">${mod.steps.map((st, idx) => `<button type="button" class="ro-btn ro-btn-sm" data-gen-step="${idx}" aria-pressed="${idx === stepIdx}">第 ${idx + 1} 步</button>`).join("")}</div>
    <div class="box" style="background:var(--bg-subtle);">
      <p><strong>步骤 ${stepIdx + 1}：</strong>${esc(mod.steps[stepIdx])}</p>
      ${kvList(mod.ioSchema)}
    </div>`;
}

const FOCUS_HINTS = {
  paging: ["商品款式分页（find_variants）", "长回包默认只展示首屏 12 个款式并强制保留顾客点名款式；其余通过 find_variants(offset=12/24) 按需分页，显著压缩第 2–6 轮输入载荷。", "sec-demo"],
  card: ["服务端状态卡（Context B / C）", "置顶服务端实时维护的 needs / booking_waits / draft 摘要卡，不依赖长历史文本回忆业务状态。", "sec-demo"],
  recover: ["近期窗口 + 编号回补", "滑动窗口仅保留近 3 个用户轮，但当新消息或当前草案提到早期订单/商品编号时，自动回补至多 2 个历史相关轮，防止“失忆重查”。", "sec-demo"],
  memory: ["跨会话经验（默认关闭）", "展示 G7p 被动目录与 G7 主动短卡的 Token 差值（−98.2%）及常规默认关闭的实证依据。", "sec-demo"],
  trace: ["调用与服务事件轨迹", "展示 636 份冻结轨迹中的服务预查、模型调用、工具参数与回执证据。", "sec-effect"],
  tokens: ["Token 与查询分账", "按客服/顾客/服务查询/模型查询分角色核算请求与输入输出 Token。", "sec-effect"],
  scores: ["106 题六组终评", "涵盖 τ² 50 + ECom 33 + 自建 23 的五阶段严苛复核与双分母对照。", "sec-effect"],
  audit: ["逐题证据与人工裁定", "支持 E0XX 证据编号定位及 ECom-21 人工终评裁定溯源。", "sec-src"]
};

views.module = () => {
  const modId = params.get("id");
  const mod = MODULES.find((m) => m.id === modId) || MODULES[0];
  const focusKey = params.get("focus") || "";
  const focusInfo = FOCUS_HINTS[focusKey];
  const focusBanner = focusInfo
    ? `<div class="ro-receipt-card" style="margin-bottom:14px;"><strong>子模块聚焦 · ${esc(focusInfo[0])}</strong><div>${esc(focusInfo[1])}</div></div>`
    : "";

  const modSelector = formSelect(
    "mod-switch",
    "切换模块",
    MODULES.map((m) => [m.id, `${m.layer} · ${m.name}`]),
    mod.id
  );

  const anchors = [
    ["sec-intro", "模块介绍"],
    ["sec-flow", "工作流程"],
    ["sec-demo", "交互演练"],
    ["sec-effect", "实验效果"],
    ["sec-src", "源码与案例"]
  ];

  const stepFlow = `<div class="logic-flow-grid">${mod.steps
    .map(
      (st, idx) => `<div class="logic-node is-onpath">
        <span class="mono" style="font-size:11.5px;color:var(--brand);">步骤 0${idx + 1}</span>
        <div style="font-size:13px;font-weight:600;margin-top:4px;">${esc(st)}</div>
      </div>`
    )
    .join("")}</div>`;

  const demoHtml =
    mod.demoType === "booking"
      ? simBookingDemo()
      : mod.demoType === "context"
        ? simContextDemo()
        : mod.demoType === "tx"
          ? simTxDemo()
          : mod.demoType === "service"
            ? simServiceDemo()
            : mod.demoType === "memory"
              ? simMemoryDemo()
              : simGenericDemo(mod);

  const caseLinks = (arr, kind) =>
    arr.length
      ? arr
          .map((cid) => `<a class="ro-btn ro-btn-sm" href="#trace?case=${encodeURIComponent(cid)}&group=G2">${pill(kind === "pass" ? "通过" : "失败", kind)} ${mono(cid)} ${esc(caseTitle(cid))}</a>`)
          .join(" ")
      : '<span class="note">暂无列举</span>';

  main.innerHTML = `<div class="route-head">
      <div>
        <p class="ro-eyebrow"><a href="#overview">系统总览</a> / ${esc(mod.layer)} / ${esc(mod.name)}</p>
        <h1 style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">${esc(mod.name)} ${pill(ownershipLabel(mod.ownership), ownershipRole(mod.ownership))}</h1>
      </div>
      <div class="controls" style="margin:0;">${modSelector}<a class="ro-btn ro-btn-sm" href="#overview">← 返回架构图</a></div>
    </div>
    <div class="subnav-pills">${anchors.map(([aid, label]) => `<button type="button" data-anchor="${aid}">${esc(label)}</button>`).join("")}</div>
    ${focusBanner}

    <section class="ro-panel" id="sec-intro">
      <div class="ro-panel-head"><div><h2>01–03 · 设计动机、原版做法与个人实现</h2></div></div>
      <div class="charts">
        ${box("01 为什么需要这个模块", `<p>${esc(mod.why)}</p>`)}
        ${box("02 原版系统怎样处理", `<p>${esc(mod.baseline)}</p>`)}
        ${box("03 我的方法怎样实现", `<p>${esc(mod.impl)}</p>`)}
      </div>
    </section>

    <section class="ro-panel" id="sec-flow">
      <div class="ro-panel-head"><div><h2>04–05 · 具体执行流程图与输入输出结构</h2></div></div>
      <h3>04 具体执行流程</h3>
      ${stepFlow}
      <h3 style="margin-top:16px;">05 输入、输出与状态结构</h3>
      ${kvList(mod.ioSchema)}
    </section>

    <section class="ro-panel" id="sec-demo">
      <div class="ro-panel-head"><div><h2>06 · 交互式原理演练</h2></div></div>
      <div id="mod-demo-host">${demoHtml}</div>
    </section>

    <section class="ro-panel" id="sec-effect">
      <div class="ro-panel-head"><div><h2>07 · 实验结果及成本（严格区分独立消融与组合验收）</h2></div></div>
      <div class="split">
        ${box("实验口径说明", mod.ablation ? `<p>${pill("含独立消融", "pass")} ${esc(mod.ablation)}</p><p>${esc(mod.verificationNote)}</p>` : `<p>${pill("基础共用组件", "na")} ${esc(mod.verificationNote)}</p>`)}
        ${box("核心实证结论", `<p><strong>${esc(mod.summaryResult)}</strong></p><p class="note">验证依据：${esc(mod.tests)}</p>`)}
      </div>
    </section>

    <section class="ro-panel" id="sec-src">
      <div class="ro-panel-head"><div><h2>08–09 · 关联案例、源码位置与适用边界</h2></div></div>
      <div class="split">
        ${box("08 成功案例与失败案例", `<div class="stack"><div><strong>成功案例：</strong><div class="controls" style="margin-top:6px;">${caseLinks(mod.cases.pass, "pass")}</div></div><div><strong>失败 / 边界案例：</strong><div class="controls" style="margin-top:6px;">${caseLinks(mod.cases.fail, "fail")}</div></div></div>`)}
        ${box("09 源码位置、测试与适用边界", `<p><strong>源码入口：</strong>${mono(mod.src)}${mod.src_extra ? " · " + mono(mod.src_extra) : ""}</p><p><strong>测试来源：</strong>${esc(mod.tests)}</p><p><strong>适用边界：</strong>${esc(mod.limits)}</p>`)}
      </div>
    </section>`;

  main.querySelector("#mod-switch").onchange = (e) => go("module", { id: e.target.value });
  main.querySelectorAll("[data-anchor]").forEach((btn) => {
    btn.onclick = () => document.getElementById(btn.dataset.anchor)?.scrollIntoView({ behavior: "smooth", block: "start" });
  });

  function bindDemo() {
    const demoHost = main.querySelector("#mod-demo-host");
    bindSegment("预约演练", (i) => {
      modSimState.bookingStep = i;
      demoHost.innerHTML = simBookingDemo();
      bindDemo();
    });
    bindSegment("上下文策略", (i) => {
      modSimState.ctxMode = i;
      demoHost.innerHTML = simContextDemo();
      bindDemo();
    });
    const slider = demoHost.querySelector("#mod-ctx-round");
    if (slider) {
      slider.oninput = () => {
        modSimState.ctxRound = Number(slider.value);
        demoHost.querySelector("#mod-ctx-num").textContent = modSimState.ctxRound + "/8";
        demoHost.querySelector("#mod-ctx-blocks").innerHTML = roundBlocksHtml(modSimState.ctxMode, modSimState.ctxRound);
      };
    }
    bindSegment("故障注入", (i) => {
      modSimState.txFault = i;
      modSimState.txRetry = false;
      demoHost.innerHTML = simTxDemo();
      bindDemo();
    });
    const retry = demoHost.querySelector("#mod-tx-retry");
    if (retry) {
      retry.onclick = () => {
        modSimState.txRetry = !modSimState.txRetry;
        demoHost.innerHTML = simTxDemo();
        bindDemo();
      };
    }
    const addSlot = demoHost.querySelector("#mod-slot-add");
    if (addSlot) {
      addSlot.onclick = () => {
        if (modSimState.exec < 3) modSimState.exec++;
        else if (modSimState.wait < 6) modSimState.wait++;
        else modSimState.rejected = true;
        demoHost.innerHTML = simServiceDemo();
        bindDemo();
      };
    }
    const cancelSlot = demoHost.querySelector("#mod-slot-cancel");
    if (cancelSlot) {
      cancelSlot.onclick = () => {
        if (modSimState.exec > 0) {
          modSimState.exec--;
          if (modSimState.wait > 0) {
            modSimState.wait--;
            modSimState.exec++;
          }
          modSimState.rejected = false;
          demoHost.innerHTML = simServiceDemo();
          bindDemo();
        }
      };
    }
    const resetSlot = demoHost.querySelector("#mod-slot-reset");
    if (resetSlot) {
      resetSlot.onclick = () => {
        modSimState.exec = 2;
        modSimState.wait = 1;
        modSimState.rejected = false;
        demoHost.innerHTML = simServiceDemo();
        bindDemo();
      };
    }
    demoHost.querySelectorAll("[data-gen-step]").forEach((b) => {
      b.onclick = () => {
        modSimState.genericStep = Number(b.dataset.genStep);
        demoHost.innerHTML = simGenericDemo(mod);
        bindDemo();
      };
    });
  }
  bindDemo();
  if (focusInfo?.[2]) {
    setTimeout(() => document.getElementById(focusInfo[2])?.scrollIntoView({ behavior: "smooth", block: "start" }), 30);
  }
};
