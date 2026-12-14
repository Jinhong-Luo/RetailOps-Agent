"use strict";
const D = JSON.parse(document.querySelector("#bundle").textContent),
  M = D.metrics,
  H = M.history;
const groups = Object.keys(D.groups),
  questions = D.questions,
  qs = new Map(questions.map((q) => [q.id, q]));
const main = document.querySelector("#main"),
  views = {},
  stages = ["冻结原分", "N13 复核", "业务第二版", "适用性复核", "人工终评"];
const edition = D.local ? "本地完整版" : "公开脱敏版";

const ctx = {
  caseId: "N13",
  group: "G2",
  cmp: "G1",
  turnNum: 0,
  navState: "expanded",
  tourMode: "free",
  tourStep: 0
};

const quickCaseList = [
  ["N13", "顾客改口重拟"],
  ["N02", "多单混合办理"],
  ["N11", "价保失败复盘"],
  ["N05", "预约等待恢复"],
  ["tau-32", "复杂退换售后"],
  ["ecom-21", "物流人工裁定"]
];

const tourConfigs = {
  fast3: {
    label: "3 分钟快览",
    steps: [
      {
        title: "系统架构总览与个人贡献",
        time: "0:00–0:30",
        view: "overview",
        q: { sub: "arch", archMode: "contrib" },
        tip: "展示 6 层全栈架构并点亮个人贡献模块：说明哪些是上游基准已有能力，哪些是自建的需求登记、版本确认与 SQLite 事务护栏。"
      },
      {
        title: "原版 G1 与当前版 G2 方案差异",
        time: "0:30–1:00",
        view: "compare",
        q: { sub: "arch" },
        tip: "直观对比 G1 原生代理 (54/106 · 50.9%) 与 G2 完整方案 (70/106 · 66.0%) 的六大维度改造，突出自建题 9/23 → 21/23 的提升。"
      },
      {
        title: "N13 顾客真实使用体验",
        time: "1:00–1:45",
        view: "experience",
        q: { case: "N13", group: "G2", mode: "roleplay" },
        tip: "以纯顾客视角演示 N13：先请求催件方案 v1 → 物流签收通知 → 顾客撤回催件并改为企业开票 → 核对 v2 方案按钮确认。"
      },
      {
        title: "N13 内部执行、版本确认与落账",
        time: "1:45–2:30",
        view: "trace",
        q: { case: "N13", group: "G2" },
        tip: "切换到 N13 的 Agent 执行追踪：沿时间线展示需求登记修订、v1 失效、v2 预检与确认后 SQLite 发票写入回执。"
      },
      {
        title: "六组实验结果与诚实局限",
        time: "2:30–3:00",
        view: "analysis",
        q: { sub: "overview" },
        tip: "展示 106 题六组终评、87 题非冲突口径 (75.9%)、G6 服务预查降 30.7% 请求以及跨会话记忆默认关闭的原因。"
      }
    ]
  },
  tech10: {
    label: "10 分钟技术展示",
    steps: [
      {
        title: "项目介绍与系统架构总览",
        time: "1 分钟",
        view: "overview",
        q: { sub: "arch", archMode: "full" },
        tip: "完整介绍 01 用户交互 → 02 FastAPI 会话 → 03 Agent 决策 → 04 业务工具 → 05 授权事务 → 06 数据环境及双侧支柱。"
      },
      {
        title: "原版与当前方法架构对照",
        time: "1 分钟",
        view: "compare",
        q: { sub: "arch" },
        tip: "对比原生工具调用与结构化拟案/独立确认/事务执行链路，并结合 N13 对比轨迹定位关键分歧。"
      },
      {
        title: "完整数据集与答案隔离设计",
        time: "1 分钟",
        view: "datasets",
        q: { case: "N13" },
        tip: "说明 τ²-bench (114/50)、ECom-Bench (53/33) 与自建题库 (31/23) 构成，切换「完整题目视角」与「Agent 可见视角」验证无数据泄漏。"
      },
      {
        title: "多轮 Agent 工作流（N02 / N05）",
        time: "2 分钟",
        view: "trace",
        q: { case: "N02", group: "G2" },
        tip: "在执行追踪中展示同轮咨询与多需求登记 (N02)、以及按单预约等待与恢复 (N05) 的真实轨迹与工具调用。"
      },
      {
        title: "版本确认、沙箱预检与事务幂等",
        time: "2 分钟",
        view: "module",
        q: { id: "tx" },
        tip: "进入确认与事务模块详情，现场演练迟到版本拦截、漏退 E 卡拦截、第二步退款故障回滚与 8 路并发幂等重放。"
      },
      {
        title: "上下文管理与服务端预查优化",
        time: "1 分钟",
        view: "analysis",
        q: { sub: "context" },
        tip: "结合 Exp 5 编号回补消融（关回补丢 5 题多耗 1.19M；≥7 轮省 10.0%）与 G6 预查（ECom 请求 −30.7%）讲清成本权衡。"
      },
      {
        title: "六组消融与任意两组配对对比",
        time: "1 分钟",
        view: "analysis",
        q: { sub: "ablation" },
        tip: "在六组消融中动态对比 G3 vs G4 / G5 / G6 与 G1 vs G2 的净胜题与成本差异，并展示 17+4 项工程安全验收。"
      },
      {
        title: "N11 价保失败复盘与证据定位",
        time: "1 分钟",
        view: "trace",
        q: { case: "N11", group: "G2" },
        tip: "定位 N11 失败位置：模型算对 20 元差额但未调用 propose_plan 拟案，再一键对比 G1 成功轨迹与逐题判分证据。"
      }
    ]
  }
};

let route = "overview",
  params = new URLSearchParams(),
  cleanup = () => {};

function esc(v) {
  return String(v ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]
  );
}
function mono(v) {
  return `<span class="mono">${esc(v)}</span>`;
}
function fmt(n) {
  return Number(n || 0).toLocaleString("zh-CN");
}
function pill(v, role = "na") {
  return `<span class="ro-pill ro-pill-${role}">${esc(v)}</span>`;
}
function verdict(v) {
  return pill(
    v,
    { 通过: "pass", 满足: "pass", 未满足: "fail", 未通过: "fail", 证据不足: "warn" }[v] || "na"
  );
}
function provBadge(kind) {
  const map = {
    frozen: ["冻结实录", "prov-frozen"],
    rebuilt: ["记录重建", "prov-rebuilt"],
    sim: ["机制模拟", "prov-sim"],
    missing: ["未记录", "prov-missing"]
  };
  const [label, cls] = map[kind] || map.missing;
  return `<span class="prov-badge ${cls}"><i class="prov-dot"></i>${label}</span>`;
}
function table(head, rows, focusIndex = -1) {
  const body = rows
    .map((r, idx) => {
      const isFocus = (r && !Array.isArray(r) && r.focus) || idx === focusIndex;
      const cells = Array.isArray(r) ? r : r.cells;
      return `<tr${isFocus ? ' class="is-focus"' : ""}>${cells.map((v) => `<td>${v}</td>`).join("")}</tr>`;
    })
    .join("");
  return `<div class="ro-table-scroll"><table class="ro-table"><thead><tr>${head.map((v) => `<th>${esc(v)}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table></div>`;
}
function boldEscaped(escaped) {
  return escaped.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
}
function renderMarkdownLite(text) {
  const lines = esc(text ?? "").split(/\r?\n/);
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const isRow = (s) => /^\|.+\|$/.test(s.trim());
    const isSep = (s) => /^\|(?:\s*:?-+:?\s*\|)+$/.test(s.trim());
    if (i + 1 < lines.length && isRow(lines[i]) && isSep(lines[i + 1])) {
      const parseRow = (s) =>
        s
          .trim()
          .slice(1, -1)
          .split("|")
          .map((c) => boldEscaped(c.trim()));
      const headers = parseRow(lines[i]);
      i += 2;
      const bodyRows = [];
      while (i < lines.length && isRow(lines[i])) {
        bodyRows.push(parseRow(lines[i]));
        i++;
      }
      out.push(
        `<table class="md-table"><thead><tr>${headers.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${bodyRows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table>`
      );
      continue;
    }
    const buf = [];
    while (i < lines.length && !(i + 1 < lines.length && isRow(lines[i]) && isSep(lines[i + 1]))) {
      buf.push(boldEscaped(lines[i]));
      i++;
    }
    out.push(`<div class="bubble-text">${buf.join("\n")}</div>`);
  }
  return out.join("");
}
function kvList(obj) {
  if (obj === null || obj === undefined) return mono("空");
  if (typeof obj !== "object") return mono(obj);
  if (Array.isArray(obj)) {
    if (!obj.length) return '<span class="note">无</span>';
    if (obj.every((x) => x === null || typeof x !== "object")) {
      return obj.length <= 12
        ? `<div class="kv-inline">${obj.map((x) => pill(x === null ? "空" : x, "na")).join("")}</div>`
        : mono(obj.join("、"));
    }
    return `<div class="stack">${obj.map((x) => kvList(x)).join("")}</div>`;
  }
  const entries = Object.entries(obj);
  if (!entries.length) return '<span class="note">空对象</span>';
  return `<div class="kv-list">${entries
    .map(
      ([k, v]) =>
        `<div class="kv-row"><span class="kv-key">${esc(M.fields[k] || k)}</span><div class="kv-val">${kvList(v)}</div></div>`
    )
    .join("")}</div>`;
}
function panel(title, sub, html, id = "", actions = "") {
  return `<section class="ro-panel" id="${id}"><div class="ro-panel-head"><div><h2>${esc(title)}</h2>${sub ? `<p class="ro-panel-sub">${esc(sub)}</p>` : ""}</div>${actions ? `<div class="controls" style="margin:0;">${actions}</div>` : ""}</div>${html}</section>`;
}
function box(title, body, extra = "") {
  return `<article class="box"><h3>${esc(title)}</h3>${body}${extra}</article>`;
}
function details(label, body, open = false) {
  return `<details${open ? " open" : ""}><summary>${esc(label)}</summary>${body}</details>`;
}
function raw(v) {
  return details("查看原始 JSON", `<pre class="mono">${esc(JSON.stringify(v, null, 2))}</pre>`);
}
function formSelect(id, label, entries, value) {
  return `<label>${esc(label)} <select id="${id}">${entries.map(([k, v]) => `<option value="${esc(k)}" ${k === value ? "selected" : ""}>${esc(v)}</option>`).join("")}</select></label>`;
}
function segment(key, labels, index) {
  return `<div class="ro-segmented" aria-label="${esc(key)}">${labels.map((l, i) => `<button type="button" data-choice="${esc(key)}" data-index="${i}" aria-pressed="${index === i}">${esc(l)}</button>`).join("")}</div>`;
}
function bindSegment(key, fn) {
  main
    .querySelectorAll(`[data-choice="${key}"]`)
    .forEach((b) => (b.onclick = () => fn(Number(b.dataset.index))));
}
function diffTable(rows) {
  if (!Array.isArray(rows) || !rows.length) return '<p class="note">本轮账本无变更。</p>';
  return table(
    ["字段路径", "原值", "新值"],
    rows
      .filter(Array.isArray)
      .map(([k, a, b]) => [
        mono(k),
        `<div class="diff-old">${kvList(a)}</div>`,
        `<div class="diff-new">${kvList(b)}</div>`
      ])
  );
}
function bubble(who, text, role) {
  if (!text) return "";
  return `<div class="ro-chat-msg ${role === "customer" ? "is-user" : "is-agent"}"><div class="ro-chat-who">${pill(who, role)}</div><div class="ro-chat-bubble">${renderMarkdownLite(text)}</div></div>`;
}
function draft(plan, actions = "", status = "") {
  if (!plan?.actions?.length) return "";
  const cards = plan.actions
    .map((a) => {
      const cleanArgs = Object.fromEntries(
        Object.entries(a.args || {}).filter(([k]) => !["platform", "shop_id", "user_id"].includes(k))
      );
      return box(M.operations[a.tool] || a.tool, kvList(cleanArgs));
    })
    .join("");
  const badge =
    status === "stale"
      ? pill("已失效", "fail")
      : status === "confirmed"
        ? pill("已执行", "pass")
        : pill(plan.phase || "待确认", "customer");
  return `<div class="ro-draft-card ${status === "stale" ? "is-stale" : ""}"><div class="ro-draft-head"><strong>第 ${mono(plan.version)} 版办理草案</strong>${badge}</div><div class="stack">${cards}</div>${actions ? `<div class="ro-draft-actions">${actions}</div>` : ""}</div>`;
}
function statusRole(status) {
  return (
    {
      已办理: "pass",
      待办理: "model",
      待确认: "customer",
      已确认: "pass",
      待补充: "warn",
      暂缓: "warn",
      仅询问: "na",
      已修订: "na"
    }[status] || "na"
  );
}
function score(q, g) {
  const [versions, counts, values, checks] = q.scores[g];
  return {
    versions: versions.map((i) => D.verdicts[i]),
    pass: versions[4] === 0,
    counts,
    checks,
    cost: Object.fromEntries(D.costKeys.map((k, i) => [k, values[i]]))
  };
}
function totals(rows, g) {
  return rows.filter((q) => score(q, g).pass).length;
}
function pct(x, n) {
  return n ? ((100 * x) / n).toFixed(1) + "%" : "—";
}
function caseTitle(id) {
  return D.catalog?.[id]?.title || D.cases?.[id]?.title || id;
}

/* 按需分片加载器（支持 tau / ecom / custom / datasets） */
const loadingChunks = new Map();
function chunk(name) {
  if (!D.local) return Promise.reject(Error("当前为公开脱敏版，完整题源与 636 份冻结轨迹保存在本地完整版。"));
  if (window.__RO_AUDIT_CHUNKS?.[name]) return Promise.resolve(window.__RO_AUDIT_CHUNKS[name]);
  if (loadingChunks.has(name)) return loadingChunks.get(name);
  const file = { "τ-bench": "tau", ECom: "ecom", 自建客服: "custom", datasets: "datasets" }[name] || name;
  const job = new Promise((ok, no) => {
    const s = document.createElement("script");
    s.src = `audit_chunks/${file}.js`;
    s.onload = () => {
      const data = window.__RO_AUDIT_CHUNKS?.[name];
      data ? ok(data) : no(Error("分片缺少内容：" + name));
    };
    s.onerror = () => no(Error("读取分片失败，请将 audit_chunks 文件夹放在当前目录后重试。"));
    document.head.append(s);
  }).finally(() => loadingChunks.delete(name));
  loadingChunks.set(name, job);
  return job;
}
function unpackTrack(record) {
  if (!record) return null;
  const evidence = new Map(record.evidence.map(([id, , value]) => [id, value]));
  function unpack(v) {
    if (Array.isArray(v)) return v.map(unpack);
    if (v && typeof v === "object") {
      if (Object.hasOwn(v, "$ref")) {
        const [id, k] = v.$ref;
        return k === null ? evidence.get(id) : evidence.get(id)[k];
      }
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, unpack(x)]));
    }
    return v;
  }
  return unpack(record.play);
}

/* 跨页同题上下文同步与跳转 */
function setUrlParams(updates = {}) {
  for (const [k, v] of Object.entries(updates)) {
    if (v === "" || v === undefined || v === null) params.delete(k);
    else params.set(k, String(v));
  }
  const search = params.toString();
  const nextHash = "#" + route + (search ? "?" + search : "");
  if (location.hash !== nextHash) history.replaceState(null, "", nextHash);
}

function go(view, values = {}) {
  const merged = { ...values };
  if (["datasets", "trace", "experience", "compare", "analysis"].includes(view)) {
    if (!("case" in merged) && ctx.caseId) merged.case = ctx.caseId;
    if (!("group" in merged) && ctx.group) merged.group = ctx.group;
    if (!("turn" in merged) && ["trace", "experience", "compare"].includes(view)) {
      merged.turn = ctx.turnNum;
    }
  }
  const clean = Object.fromEntries(Object.entries(merged).filter(([, v]) => v !== "" && v !== undefined && v !== null));
  const search = new URLSearchParams(clean).toString();
  location.hash = view + (search ? "?" + search : "");
}

function taskContextBar(activeTab) {
  const id = ctx.caseId;
  const q = qs.get(id);
  const meta = D.catalog?.[id] || {};
  const g = ctx.group;
  const sc = q ? score(q, g) : null;
  const links = [
    ["datasets", "原始题目", { case: id, group: g }],
    ["experience", "顾客体验", { case: id, group: g, turn: ctx.turnNum, mode: "replay" }],
    ["trace", "Agent 工作流", { case: id, group: g, turn: ctx.turnNum }],
    ["compare", "方案对比", { case: id, group: g, sub: "exec", turn: ctx.turnNum }],
    ["audit", "判分证据", { case: id, group: g, sub: "audit" }]
  ];
  return `<div class="ro-task-bar">
    <div class="ro-task-bar-info">
      <strong>${mono(id)}</strong>
      <span>${esc(caseTitle(id))}</span>
      ${q ? pill(q.suite, "na") : ""}
      ${meta.conflict ? pill("含政策冲突", "warn") : ""}
      ${sc ? verdict(sc.versions[4]) + " " + mono(sc.counts[0] + "/" + sc.counts[1]) : ""}
      <label class="note" style="font-size:12px;">实验组
        <select id="ctx-group-sel">${groups.map((k) => `<option value="${k}" ${k === g ? "selected" : ""}>${k} · ${esc(D.groups[k])}</option>`).join("")}</select>
      </label>
    </div>
    <div class="ro-task-bar-links">
      ${links
        .map(([key, label, qobj]) => {
          const targetView = key === "audit" ? "analysis" : key;
          const isCur = activeTab === key;
          return `<button type="button" class="ro-btn ro-btn-sm" data-ctx-jump="${targetView}" data-ctx-q='${esc(JSON.stringify(qobj))}' ${isCur ? 'aria-current="page"' : ""}>${esc(label)}</button>`;
        })
        .join("")}
    </div>
  </div>`;
}

function bindTaskContextBar() {
  const sel = main.querySelector("#ctx-group-sel");
  if (sel) {
    sel.onchange = () => {
      ctx.group = sel.value;
      const next = new URLSearchParams(params);
      next.set("group", ctx.group);
      location.hash = route + "?" + next.toString();
    };
  }
  main.querySelectorAll("[data-ctx-jump]").forEach((btn) => {
    btn.onclick = () => go(btn.dataset.ctxJump, JSON.parse(btn.dataset.ctxQ));
  });
}

function renderSidebarQuickCases() {
  const host = document.querySelector("#side-quick-cases");
  if (!host) return;
  host.innerHTML =
    `<div class="ro-side-label">快速案例</div>` +
    quickCaseList
      .map(([id, label]) => {
        const cur = id === ctx.caseId;
        const target = ["trace", "experience", "datasets", "compare"].includes(route) ? route : "trace";
        return `<a class="ro-side-case ${cur ? "is-current" : ""}" href="#${target}?case=${encodeURIComponent(id)}&group=${encodeURIComponent(ctx.group)}"><span>${mono(id)}</span><span>${esc(label)}</span></a>`;
      })
      .join("");
}

function applyShellState() {
  const shell = document.querySelector("#ro-shell");
  if (!shell) return;
  shell.classList.toggle("is-collapsed", ctx.navState === "collapsed");
  shell.classList.toggle("is-hidden-nav", ctx.navState === "hidden");
  const hideBtn = document.querySelector("#nav-hide");
  if (hideBtn) {
    hideBtn.setAttribute("aria-pressed", String(ctx.navState === "hidden"));
    hideBtn.textContent = ctx.navState === "hidden" ? "退出全屏" : "全屏";
  }
}

function renderTour() {
  const bar = document.querySelector("#tour-bar");
  const modeSel = document.querySelector("#tour-mode");
  if (modeSel) modeSel.value = ctx.tourMode;
  if (!bar) return;
  if (ctx.tourMode === "free" || !tourConfigs[ctx.tourMode]) {
    bar.hidden = true;
    bar.innerHTML = "";
    return;
  }
  const cfg = tourConfigs[ctx.tourMode];
  const steps = cfg.steps;
  if (ctx.tourStep >= steps.length) ctx.tourStep = 0;
  const s = steps[ctx.tourStep];
  bar.hidden = false;
  const dots = steps
    .map(
      (st, idx) =>
        `<button type="button" class="tour-dot" data-tour-dot="${idx}" aria-label="${esc(st.title)}" ${idx === ctx.tourStep ? 'aria-current="step"' : ""}></button>`
    )
    .join("");
  bar.innerHTML = `<div class="tour-bar-inner"><div class="tour-meta"><div class="tour-title-row"><span class="tour-step-badge">${esc(cfg.label)} · ${ctx.tourStep + 1}/${steps.length} · ${esc(s.time)}</span><strong>${esc(s.title)}</strong></div><p class="tour-tip">讲解提示：${esc(s.tip)}</p></div><div class="tour-actions"><div class="tour-dots">${dots}</div><button type="button" class="ro-btn ro-btn-sm" id="tour-prev" ${ctx.tourStep === 0 ? "disabled" : ""}>上一步</button><button type="button" class="ro-btn ro-btn-sm ro-btn-primary" id="tour-next">${ctx.tourStep === steps.length - 1 ? "完成导览" : "下一步"}</button><button type="button" class="ro-btn ro-btn-sm" id="tour-close">自由浏览</button></div></div>`;
  bar.querySelector("#tour-prev").onclick = () => jumpTour(ctx.tourStep - 1);
  bar.querySelector("#tour-next").onclick = () => {
    if (ctx.tourStep >= steps.length - 1) {
      ctx.tourMode = "free";
      renderTour();
    } else jumpTour(ctx.tourStep + 1);
  };
  bar.querySelector("#tour-close").onclick = () => {
    ctx.tourMode = "free";
    renderTour();
  };
  bar.querySelectorAll("[data-tour-dot]").forEach((b) => {
    b.onclick = () => jumpTour(Number(b.dataset.tourDot));
  });
}

function jumpTour(idx) {
  const cfg = tourConfigs[ctx.tourMode];
  if (!cfg) return;
  ctx.tourStep = Math.max(0, Math.min(cfg.steps.length - 1, idx));
  const s = cfg.steps[ctx.tourStep];
  renderTour();
  go(s.view, s.q);
}

const legacyRoutes = {
  arch: ["overview", {}],
  workbench: ["experience", {}],
  metrics: ["analysis", {}],
  audit: ["analysis", { sub: "audit" }]
};

function renderRoute() {
  cleanup();
  cleanup = () => {};
  let [name, search] = location.hash.slice(1).split("?");
  params = new URLSearchParams(search);
  if (Object.hasOwn(legacyRoutes, name)) {
    const [target, extra] = legacyRoutes[name];
    for (const [k, v] of Object.entries(extra)) {
      if (!params.has(k)) params.set(k, v);
    }
    name = target;
  }
  route = Object.hasOwn(views, name) ? name : "overview";
  const reqCase = params.get("case");
  if (reqCase && (qs.has(reqCase) || reqCase.startsWith("N"))) {
    if (reqCase !== ctx.caseId) ctx.turnNum = 0;
    ctx.caseId = reqCase;
  }
  const reqGroup = params.get("group");
  if (reqGroup && groups.includes(reqGroup)) ctx.group = reqGroup;
  if (params.has("turn")) {
    const t = Number(params.get("turn"));
    if (Number.isSafeInteger(t) && t >= 0) ctx.turnNum = t;
  }

  document.querySelectorAll(".ro-side-link").forEach((a) => {
    const active = a.dataset.route === route || (route === "module" && a.dataset.route === "overview");
    a.setAttribute("aria-current", active ? "page" : "false");
  });
  document.querySelector("#edition").textContent = edition;
  applyShellState();
  renderSidebarQuickCases();
  renderTour();
  views[route]();
  window.scrollTo(0, 0);
  const target = document.getElementById(params.get("section"));
  if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
}

addEventListener("DOMContentLoaded", () => {
  const collapseBtn = document.querySelector("#nav-collapse");
  if (collapseBtn) {
    collapseBtn.onclick = () => {
      ctx.navState = ctx.navState === "collapsed" ? "expanded" : "collapsed";
      applyShellState();
    };
  }
  const hideBtn = document.querySelector("#nav-hide");
  if (hideBtn) {
    hideBtn.onclick = () => {
      ctx.navState = ctx.navState === "hidden" ? "expanded" : "hidden";
      applyShellState();
    };
  }
  const modeSel = document.querySelector("#tour-mode");
  if (modeSel) {
    modeSel.onchange = () => {
      ctx.tourMode = modeSel.value;
      ctx.tourStep = 0;
      if (ctx.tourMode === "free") renderTour();
      else jumpTour(0);
    };
  }
  renderRoute();
});
addEventListener("hashchange", renderRoute);
