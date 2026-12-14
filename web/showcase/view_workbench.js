const loading = new Map();
let privacyView = true;

function chunk(suite) {
  if (!D.local) return Promise.reject(Error("公开版仅提供条款编号和判定。"));
  if (window.__RO_AUDIT_CHUNKS?.[suite]) return Promise.resolve(window.__RO_AUDIT_CHUNKS[suite]);
  if (loading.has(suite)) return loading.get(suite);
  const file = { "τ-bench": "tau", ECom: "ecom", 自建客服: "custom" }[suite];
  const job = new Promise((ok, no) => {
    const s = document.createElement("script");
    s.src = `audit_chunks/${file}.js`;
    s.onload = () => {
      const data = window.__RO_AUDIT_CHUNKS?.[suite];
      data ? ok(data) : no(Error("分片缺少题集"));
    };
    s.onerror = () => no(Error("读取失败，请将 audit_chunks 文件夹与本页放在同一目录后重试。"));
    document.head.append(s);
  }).finally(() => loading.delete(suite));
  loading.set(suite, job);
  return job;
}

function unpackTrack(record) {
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

function structured(v) {
  return kvList(v);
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

function positionStats(q, g) {
  const { versions, counts, cost } = score(q, g);
  return `<p>${verdict(versions[4])} ${mono(counts[0] + "/" + counts[1])} 目标</p><p class="mono">客服请求 ${fmt(cost.客服请求)} · 输入 ${fmt(cost.客服输入)} Token<br>服务查询 ${cost.服务发起查询} · 模型查询 ${cost.模型发起查询}</p>`;
}

function pairBars(q) {
  const a = score(q, "G1"),
    b = score(q, "G2");
  const rows = ["客服请求", "客服输入", "模型发起查询", "服务发起查询"].map((k) => {
    const values = [a.cost[k], b.cost[k]],
      max = Math.max(...values, 1);
    return [
      esc(k),
      ...values.map(
        (v) =>
          `${mono(fmt(v))}<div class="track"><i class="${k === "服务发起查询" ? "role-service" : "role-model"}" style="width:${(100 * v) / max}%"></i></div>`
      )
    ];
  });
  return box(
    q.id + " · 同题位置对比",
    table(
      ["指标", "G1 原生代理", "G2 项目最终版"],
      [
        [
          "终评与目标",
          ...[a, b].map((s) => verdict(s.versions[4]) + " " + mono(s.counts[0] + "/" + s.counts[1]))
        ],
        ...rows
      ]
    )
  );
}

function timedEvents(track, n) {
  const rows = track.events.filter((e) => e.事件轮序 === n || e.事件轮序 == null);
  const queries = track.queries.filter((q) => q.用户轮 === n || q.用户轮 == null);
  const used = new Set();
  function row(title, role, body) {
    const label = role === "customer" ? "顾客确认" : role === "model" ? "模型发起" : "服务端";
    return `<details><summary>${pill(label, role)} ${esc(title)}</summary>${body}</details>`;
  }
  const out = rows.map((e) => {
    const role =
      e.origin === "顾客" || e.stage === "用户确认"
        ? "customer"
        : e.origin === "模型"
          ? "model"
          : "service";
    const match = queries.find(
      (q) =>
        !used.has(q) && q.工具 === (e.tool || e.stage) && q.来源 === (role === "model" ? "模型" : "服务")
    );
    if (match) used.add(match);
    const toolKey = e.tool || e.stage;
    const toolLabel = M.operations[toolKey] ? `${M.operations[toolKey]} (${toolKey})` : toolKey;
    return row(
      (e.事件轮序 == null ? "未标轮次 · " : "") + toolLabel + (match?.毫秒 != null ? " · " + match.毫秒 + " ms" : ""),
      role,
      kvList({ 参数: e.args || match?.参数 || {}, 回执: e.回执 ?? "该事件未附回包", 证据: e.eid })
    );
  });
  for (const q of queries.filter((q) => !used.has(q))) {
    const toolLabel = M.operations[q.工具] ? `${M.operations[q.工具]} (${q.工具})` : q.工具;
    out.push(
      row(
        (q.用户轮 == null ? "流水未标轮次 · " : "") + toolLabel + (q.毫秒 != null ? " · " + q.毫秒 + " ms" : ""),
        q.来源 === "服务" ? "service" : "model",
        kvList(q.参数)
      )
    );
  }
  return out.join("") || '<p class="note">此轮没有冻结的查询或服务事件。</p>';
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

function trackState(track, index) {
  const t = track.turns[index],
    plan = t.展示方案;
  const events = track.events.filter((e) => e.事件轮序 != null && e.事件轮序 <= t.轮次);
  const needs = events.filter((e) => e.tool === "register_needs" && Array.isArray(e.回执)).at(-1)?.回执;
  const resolvedWait = events
    .filter((e) => e.回执 && typeof e.回执 === "object" && "剩余等待" in e.回执)
    .at(-1);
  const savedWait = events
    .filter(
      (e) =>
        (e.tool === "reply_with_booking_wait" || e.tool === "record_booking_wait") &&
        Array.isArray(e.args?.waits)
    )
    .at(-1);
  const heldNeed = needs?.find((r) => r.tool === "schedule_service_tool" && r.status === "暂缓");
  const revision = needs?.at(-1)?.source_revision;
  const phaseLabel = t.回执?.allowed ? "完成" : t.确认版本 ? "已确认" : plan?.phase ?? "对话中";

  let waitHtml = '<p class="note">本轮暂无登记的预约等待条件。</p>';
  if (resolvedWait) {
    const pending = resolvedWait.回执.剩余等待 || [];
    const ready = resolvedWait.回执.已无登记缺项 || [];
    waitHtml = `${ready.length ? `<p>${pill("已解除等待", "pass")} ${mono(JSON.stringify(ready))}</p>` : ""}${pending.length ? kvList(pending) : '<p class="note">当前已无剩余等待项。</p>'}`;
  } else if (savedWait) {
    waitHtml = kvList(savedWait.args.waits);
  } else if (heldNeed || (t.答复 || "").includes("仍在等待")) {
    waitHtml = `<div class="kv-list"><div class="kv-row"><span class="kv-key">状态</span><div class="kv-val">${pill("暂缓 / 等待确认", "warn")}</div></div><div class="kv-row"><span class="kv-key">依据原话</span><div class="kv-val">${esc(heldNeed?.evidence || "回复提示正在等待安装方确认上门时间")}</div></div></div>`;
  }

  const toolPills = Object.entries(track.tools || {})
    .map(([k, v]) => pill(`${k} ×${v}`, v > 0 ? "service" : "na"))
    .join("");

  return `<p>phase ${pill(phaseLabel, phaseLabel === "完成" ? "pass" : phaseLabel === "待确认" ? "customer" : "model")} · version ${mono(t.回执?.version ?? t.确认版本 ?? plan?.version ?? 0)} · ${mono("source_revision " + (revision ?? "—"))}</p><h4>需求登记 needs</h4>${
    needs
      ? table(
          ["工具", "登记原话", "版本", "状态"],
          needs.map((r) => [
            mono(r.tool),
            `<div class="truncate-cell" title="${esc(r.evidence)}">${esc(r.evidence)}</div>`,
            mono(r.source_revision),
            pill(r.status, statusRole(r.status))
          ])
        )
      : '<p class="note">本轮无可核验登记快照。</p>'
  }<h4>按单等待 booking_waits</h4>${waitHtml}<h4>整位置工具触发</h4><div class="tool-pills">${toolPills}</div>`;
}

function contextWindow(track, index, g) {
  const t = track.turns[index],
    earlier = track.turns.slice(0, index + 1).filter((x) => x.轮次 > 0);
  const strategy = ["G2", "G5"].includes(g) ? "C" : g === "G1" ? "原生" : "A";
  const ids = (s) => new Set((s || "").match(/〔(?:订单|编号)\d+〕|#?[\w-]*\d{4,}[\w-]*/g) || []);
  const needle = [...ids((t.原话 || "") + JSON.stringify(t.展示方案?.actions || []))];
  const older = earlier.slice(0, -3);
  const recovered = older.filter((u) => needle.some((id) => JSON.stringify(u).includes(id))).slice(-2);
  const marks = earlier.map((u, idx) => {
    const status =
      strategy !== "C" || idx >= earlier.length - 3 ? "保留" : recovered.includes(u) ? "编号回补" : "裁剪";
    return pill(
      `轮 ${u.轮次} · ${status}`,
      status === "裁剪" ? "na" : status === "编号回补" ? "service" : "model"
    );
  });
  const inp = track.metrics.客服输入 || 0,
    cached = track.metrics.客服缓存输入 || 0,
    outp = track.metrics.客服输出 || 0;
  const hitRate = inp ? ((100 * cached) / inp).toFixed(1) : "0.0";
  return `<p>${pill("策略 " + strategy, strategy === "C" ? "service" : "model")} 依据可见顾客轮和当前草案重建窗口。</p><div class="kv-inline" style="margin-block:8px;">${marks.join("") || '<span class="note">当前为开场白，尚未进入顾客轮。</span>'}</div><div class="token-meter"><div class="token-meter-head"><span>累计输入 ${mono(fmt(inp))}</span><span>缓存命中 ${mono(fmt(cached) + " (" + hitRate + "%)")}</span><span>输出 ${mono(fmt(outp))}</span></div><div class="track"><i class="role-service" style="width:${hitRate}%"></i></div></div>`;
}

function confirmEvidence(track, turnIndex, plan) {
  const v = plan?.version;
  const later = track.turns.slice(turnIndex + 1).find((u) => u.回执?.version === v);
  if (later) {
    return {
      note: `对应冻结轨迹第 ${later.轮次} 轮执行回执（version=${v}）`,
      diff: later.本轮账本变更 || []
    };
  }
  const confirmTurn = track.turns.slice(turnIndex + 1).find((u) => u.确认版本 === v);
  const ledgerEntry = track.final.find(([k]) => k === "实际发生的账本变更");
  const verdictEntry = track.final.find(([k]) => k === "确定性终态比对");
  const allChanges = Array.isArray(ledgerEntry?.[1]) ? ledgerEntry[1] : [];
  const orderIds = (plan?.actions || []).map((a) => a.args?.order_id).filter(Boolean);
  const matched =
    orderIds.length && allChanges.length
      ? allChanges.filter((row) => Array.isArray(row) && orderIds.some((oid) => String(row[0]).includes(oid)))
      : [];
  const diff = matched.length ? matched : allChanges;
  return {
    note: confirmTurn
      ? `对应冻结轨迹第 ${confirmTurn.轮次} 轮顾客点击确认第 ${v} 版，终态账本变更如下：`
      : "依据冻结终态账本比对记录：",
    diff,
    verdict: !diff.length ? verdictEntry?.[1] : null
  };
}

function ledgerPane(track, index) {
  const t = track.turns[index];
  let html = diffTable(t.本轮账本变更);
  if (index === track.turns.length - 1 || t.确认版本) {
    for (const [kind, v] of track.final) {
      html += details(kind, Array.isArray(v) ? diffTable(v) : kvList(v));
    }
  }
  return html;
}

views.workbench = async () => {
  const caseId = qs.has(params.get("case")) ? params.get("case") : "N13",
    q = qs.get(caseId);
  const requested = groups.includes(params.get("group")) ? params.get("group") : "G2";
  const mode = params.get("mode") === "dual" ? 1 : params.get("mode") === "live" ? 2 : 0;
  const modeBar = segment("模式", ["离线精选剧场", "G1 vs G2 双屏对照", "连接本地 FastAPI"], mode);
  main.innerHTML = `<div class="route-head"><div><p class="ro-eyebrow">顾客交互与执行证据</p><h1>交互工作台</h1></div></div>${modeBar}<div id="studio"></div>`;
  bindSegment("模式", (i) =>
    go("workbench", { case: caseId, group: requested, mode: ["single", "dual", "live"][i] })
  );
  const studio = main.querySelector("#studio");
  if (mode === 2) {
    liveStudio(studio);
    return;
  }

  let tracks = D.cases[caseId]?.tracks ? { ...D.cases[caseId].tracks } : {};
  let usingFull = false;
  const needFull = D.local && !privacyView;

  if (needFull && window.__RO_AUDIT_CHUNKS?.[q.suite]) {
    const cached = window.__RO_AUDIT_CHUNKS[q.suite];
    tracks = Object.fromEntries(groups.map((g) => [g, unpackTrack(cached[`${caseId}-${g}-R1`])]));
    usingFull = true;
  } else if (!tracks[requested] || (mode === 1 && !tracks.G1)) {
    if (!D.local) {
      studio.textContent = "该位置的完整回放保存在本地版。";
      return;
    }
    if (privacyView) {
      studio.textContent = "本题或当前实验组没有脱敏回放。";
      const showLocal = document.createElement("button");
      showLocal.className = "ro-btn ro-btn-sm";
      showLocal.textContent = "允许显示本地完整记录";
      showLocal.onclick = () => {
        privacyView = false;
        views.workbench();
      };
      studio.append(showLocal);
      return;
    }
    studio.textContent = "正在读取本题集的冻结轨迹…";
    try {
      const data = await chunk(q.suite);
      tracks = Object.fromEntries(groups.map((g) => [g, unpackTrack(data[`${caseId}-${g}-R1`])]));
      usingFull = true;
    } catch (e) {
      studio.textContent = e.message;
      return;
    }
    if (!studio.isConnected) return;
  }

  const active = mode === 1 ? ["G1", "G2"] : [requested],
    focus = mode === 1 ? "G2" : requested;
  let track = tracks[focus];
  let count = Math.max(...active.map((g) => tracks[g].turns.length));
  if (!count) {
    studio.textContent = "此位置缺少可逐轮回放的对话。";
    return;
  }
  let i = 0,
    tab = 0,
    timer,
    simulation = {},
    transition;
  const stop = () => {
    clearInterval(timer);
    timer = null;
  };
  const onKey = (e) => {
    if (["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) return;
    if (e.key === "ArrowLeft") change(i - 1);
    else if (e.key === "ArrowRight") change(i + 1);
    else if (e.key === " ") {
      e.preventDefault();
      toggleAuto();
    }
  };
  addEventListener("keydown", onKey);
  cleanup = () => {
    stop();
    clearTimeout(transition);
    removeEventListener("keydown", onKey);
  };

  function calcDiverge() {
    if (mode !== 1) return -1;
    const maxLen = Math.max(...active.map((g) => tracks[g].turns.length));
    return Array.from({ length: maxLen }, (_, j) => j).find((j) => {
      const content = (g) => {
        const t = tracks[g].turns[j];
        return JSON.stringify([t?.原话, t?.答复, t?.展示方案, t?.本轮账本变更]);
      };
      return content("G1") !== content("G2");
    });
  }
  let first = calcDiverge();

  function change(j) {
    clearTimeout(transition);
    i = Math.max(0, Math.min(j, count - 1));
    simulation = {};
    draw();
  }
  function toggleAuto() {
    if (timer) stop();
    else {
      if (i === count - 1) i = 0;
      timer = setInterval(() => {
        if (i + 1 >= count - 1) stop();
        change(i + 1);
      }, 1600);
    }
    draw();
  }

  function renderTurn(g, idx, isLast) {
    const t = tracks[g].turns[idx];
    if (!t) return "";
    const sim = isLast ? simulation[g] : "";
    const plan = t.展示方案;
    const isDiverge = mode === 1 && idx === first;
    let body = "";
    if (t.角色 === "系统事件") {
      body += `<div class="sys-banner">系统事件 · ${esc(t.原话)}</div>`;
      if (t.答复) body += bubble("客服", t.答复, "model");
    } else {
      if (t.原话) body += bubble(t.角色 || "顾客", t.原话, "customer");
      if (t.答复) body += bubble("客服", t.答复, "model");
    }
    if (plan?.actions?.length) {
      if (isLast) {
        const buttons = `<button type="button" class="ro-btn ro-btn-primary ro-btn-sm" data-sim="confirm" data-g="${g}" ${sim ? "disabled" : ""}>确认执行第 ${esc(plan.version)} 版方案</button><button type="button" class="ro-btn ro-btn-danger ro-btn-sm" data-sim="stale" data-g="${g}" ${sim ? "disabled" : ""}>模拟顾客改口</button><button type="button" class="ro-btn ro-btn-sm" data-sim="reset" data-g="${g}">复位</button>`;
        body += draft(plan, buttons, sim);
      } else {
        body += draft(plan, "", "confirmed");
      }
    }
    if (isLast && sim) {
      if (sim === "running") body += pill("正在执行沙箱预检与事务提交…", "service");
      if (sim === "stale")
        body += `<div class="ro-receipt-card" style="background:var(--status-fail-bg);border-color:var(--status-fail-bd);color:var(--status-fail);"><strong>安全拦截 · stale_confirmation</strong><div>新消息进入 begin_turn() 后会话切为修订中，第 ${esc(plan?.version)} 版按钮立即作废，账本零写入。</div></div>`;
      if (sim === "confirmed") {
        const ev = confirmEvidence(tracks[g], idx, plan);
        body += `<div class="ro-receipt-card"><strong>离线模拟回执 · version=${esc(plan?.version)} · replayed=false</strong><div>${esc(ev.note)}</div>${ev.diff.length ? diffTable(ev.diff) : ev.verdict ? kvList(ev.verdict) : ""}</div>`;
      }
    }
    if (t.回执) body += details("冻结执行回执", kvList(t.回执));
    const divLabel = t.轮次 === 0 ? "开场" : `第 ${t.轮次} 轮`;
    return `<article class="turn-block ${isLast ? "is-active" : "is-past"}${isDiverge ? " is-diverge" : ""}" data-jump-turn="${idx}"><div class="turn-divider"><span>${esc(divLabel)} · ${mono(t.eid)}</span>${isDiverge ? pill("首次分歧轮", "warn") : !isLast ? '<span class="note">点击回跳到此轮</span>' : ""}</div>${body}</article>`;
  }

  function playColumn(g) {
    const gTurns = tracks[g].turns;
    const maxIdx = Math.min(i, gTurns.length - 1);
    const curTurn = gTurns[maxIdx];
    const phase =
      simulation[g] === "confirmed" || curTurn?.回执?.allowed
        ? ["完成", "pass"]
        : simulation[g] === "stale"
          ? ["修订中", "fail"]
          : curTurn?.展示方案
            ? [curTurn.展示方案.phase || "待确认", "customer"]
            : ["对话中", "model"];
    const strat = ["G2", "G5"].includes(g) ? "策略 C" : g === "G1" ? "原生" : "策略 A";
    const m = tracks[g].metrics || {};
    const bar = `<div class="session-bar"><div class="session-bar-group"><strong>${esc(g + " · " + D.groups[g])}</strong>${pill(phase[0], phase[1])}${pill(strat, strat === "策略 C" ? "service" : "na")}</div><div class="session-bar-group mono"><span>v${curTurn?.展示方案?.version ?? curTurn?.回执?.version ?? 0}</span><span>请求 ${fmt(m.客服请求 || 0)}</span><span>输入 ${fmt(m.客服输入 || 0)}</span></div></div>`;
    const feedHtml = Array.from({ length: maxIdx + 1 }, (_, idx) => renderTurn(g, idx, idx === maxIdx)).join("");
    const endNote = i >= gTurns.length ? `<div class="sys-banner">该组回放已于第 ${gTurns.length} 步结束</div>` : "";
    return `<section class="stack">${bar}<div class="chat-feed">${feedHtml}${endNote}</div></section>`;
  }

  function draw() {
    track = tracks[focus];
    const j = Math.min(i, track.turns.length - 1),
      t = track.turns[j];
    const panes = [
      () => trackState(track, j),
      () => contextWindow(track, j, focus),
      () => timedEvents(track, t.轮次),
      () => {
        if (simulation[focus] === "confirmed" && t.展示方案) {
          const ev = confirmEvidence(track, j, t.展示方案);
          return (
            pill("同版本确认后账本变更", "pass") +
            (ev.diff.length ? diffTable(ev.diff) : ev.verdict ? kvList(ev.verdict) : ledgerPane(track, j))
          );
        }
        return ledgerPane(track, j);
      }
    ];
    const groupOptions = D.local && usingFull ? groups : ["G1", "G2"];
    const privacyBtn =
      D.local && D.cases[caseId]
        ? `<button type="button" class="ro-btn ro-btn-sm" id="toggle-privacy">${privacyView ? "切换到完整本地证据" : "切换到脱敏展示视角"}</button>`
        : "";
    const divergeBtn =
      mode === 1 && first >= 0
        ? `<button type="button" class="ro-btn ro-btn-sm" id="jump-diverge">跳到首次分歧（第 ${esc(tracks.G2.turns[first]?.轮次 ?? first + 1)} 轮）</button>`
        : "";
    studio.innerHTML = `${mode === 1 ? pairBars(q) : ""}<div class="ro-workbench"><aside class="ro-wb-col"><div class="ro-wb-head"><strong>精选案例库</strong>${pill("6 题", "service")}</div><div class="ro-wb-body case-list">${Object.entries(
      D.cases
    )
      .map(
        ([id, c]) =>
          `<button type="button" class="ro-btn case" aria-current="${id === caseId}" data-case="${id}"><strong>${esc(id)}</strong><span>${esc(c.title)}</span></button>`
      )
      .join("")}</div></aside><div class="ro-wb-col"><div class="ro-wb-head"><strong>${esc(caseId)} · 顾客交互</strong>${usingFull ? pill("完整本地轨迹", "service") : pill("脱敏精选视角", "na")}</div><div class="ro-wb-body"><div class="controls">${
      mode === 0
        ? formSelect(
            "play-group",
            "回放组",
            groupOptions.map((g) => [g, g]),
            focus
          )
        : ""
    }${privacyBtn}${divergeBtn}<a class="ro-btn ro-btn-sm" href="#audit?case=${caseId}&group=${focus}">复核本题</a>${caseId === "N29" ? `<a class="ro-btn ro-btn-sm" href="#audit?case=N29&group=G6">核对 G6 查询归属</a>` : ""}</div><div class="controls"><button type="button" class="ro-btn ro-btn-sm" id="prev" ${i === 0 ? "disabled" : ""}>← 上一步</button><button type="button" class="ro-btn ro-btn-sm" id="next" ${i === count - 1 ? "disabled" : ""}>下一步 →</button><button type="button" class="ro-btn ro-btn-sm" id="auto">${timer ? "暂停 (Space)" : "自动播放"}</button><button type="button" class="ro-btn ro-btn-sm" id="end">跳到最终态</button><span class="mono" style="margin-left:auto;">${i + 1} / ${count}</span></div><input id="seek" type="range" min="1" max="${count}" value="${i + 1}" style="width:100%"><div class="${mode === 1 ? "split" : "stack"}">${active.map(playColumn).join("")}</div></div></div><aside class="ro-wb-col"><div class="ro-wb-head"><strong>Agent 内核透视</strong>${pill(focus, "model")}</div><div class="ro-wb-body">${segment("透视", ["业务状态", "上下文", "事件与工具", "账本 Diff"], tab)}${panes[tab]()}</div></aside></div>`;

    studio.querySelectorAll(".chat-feed").forEach((feed) => {
      const act = feed.querySelector(".turn-block.is-active");
      if (act) feed.scrollTop = Math.max(0, act.offsetTop - feed.offsetTop - 12);
    });
    studio.querySelectorAll(".turn-block.is-past").forEach((block) => {
      block.onclick = (ev) => {
        if (ev.target.closest("button,a,summary,details")) return;
        stop();
        change(Number(block.dataset.jumpTurn));
      };
    });
    studio.querySelectorAll("[data-case]").forEach(
      (b) =>
        (b.onclick = () =>
          go("workbench", { case: b.dataset.case, group: focus, mode: mode ? "dual" : "single" }))
    );
    const sel = studio.querySelector("#play-group");
    if (sel) sel.onchange = () => go("workbench", { case: caseId, group: sel.value });
    const priv = studio.querySelector("#toggle-privacy");
    if (priv)
      priv.onclick = () => {
        privacyView = !privacyView;
        if (privacyView && !["G1", "G2"].includes(requested)) {
          go("workbench", { case: caseId, group: "G2", mode: mode ? "dual" : "single" });
        } else {
          views.workbench();
        }
      };
    const divBtn = studio.querySelector("#jump-diverge");
    if (divBtn)
      divBtn.onclick = () => {
        stop();
        change(first);
      };
    bindSegment("透视", (n) => {
      tab = n;
      draw();
    });
    studio.querySelector("#prev").onclick = () => change(i - 1);
    studio.querySelector("#next").onclick = () => change(i + 1);
    studio.querySelector("#end").onclick = () => {
      stop();
      change(count - 1);
    };
    studio.querySelector("#seek").oninput = (e) => change(+e.target.value - 1);
    studio.querySelector("#auto").onclick = toggleAuto;
    studio.querySelectorAll("[data-sim]").forEach(
      (b) =>
        (b.onclick = () => {
          stop();
          clearTimeout(transition);
          const g = b.dataset.g,
            cmd = b.dataset.sim;
          simulation[g] = cmd === "confirm" ? "running" : cmd === "reset" ? "" : "stale";
          if (cmd === "confirm")
            transition = setTimeout(() => {
              simulation[g] = "confirmed";
              draw();
            }, 260);
          draw();
        })
    );
  }
  draw();

  if (needFull && !usingFull) {
    chunk(q.suite)
      .then((data) => {
        if (!studio.isConnected || privacyView) return;
        tracks = Object.fromEntries(groups.map((g) => [g, unpackTrack(data[`${caseId}-${g}-R1`])]));
        usingFull = true;
        count = Math.max(...active.map((g) => tracks[g].turns.length));
        first = calcDiverge();
        draw();
      })
      .catch(() => {});
  }
};
