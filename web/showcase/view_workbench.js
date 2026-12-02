const loading = new Map();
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
  if (Array.isArray(v)) return v.length ? `<div class="stack">${v.map(structured).join("")}</div>` : "无";
  if (v && typeof v === "object")
    return table(
      ["字段", "值"],
      Object.entries(v).map(([k, x]) => [esc(M.fields[k] || k), structured(x)])
    );
  return mono(v === null ? "空" : v);
}
function diffTable(rows) {
  if (!Array.isArray(rows) || !rows.length) return '<p class="note">该记录未列出字段变化。</p>';
  return table(
    ["字段路径", "原值", "新值"],
    rows
      .filter(Array.isArray)
      .map(([k, a, b]) => [
        mono(k),
        `<div class="diff-old">${structured(a)}</div>`,
        `<div class="diff-new">${structured(b)}</div>`
      ])
  );
}
function bubble(who, text, role) {
  if (!text) return "";
  return `<div class="ro-chat-msg ${role === "customer" ? "is-user" : "is-agent"}"><div class="ro-chat-who">${pill(who, role)}</div><div class="ro-chat-bubble bubble-text">${esc(text)}</div></div>`;
}
function draft(plan, actions = "", status = "") {
  if (!plan?.actions?.length) return "";
  return `<div class="ro-draft-card ${status === "stale" ? "is-stale" : ""}"><div class="ro-draft-head"><strong>第 ${mono(plan.version)} 版办理草案</strong>${pill(status === "stale" ? "已失效" : plan.phase || "待确认", "customer")}</div>${plan.actions.map((a) => box(M.operations[a.tool] || a.tool, structured(Object.fromEntries(Object.entries(a.args || {}).filter(([k]) => !["platform", "shop_id", "user_id"].includes(k)))))).join("")}<div class="ro-draft-actions">${actions}</div></div>`;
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
    return details(
      title,
      `${pill(role === "customer" ? "顾客确认" : role === "model" ? "模型发起" : "服务端", role)}${body}`
    );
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
    return row(
      (e.事件轮序 == null ? "未标轮次 · " : "") +
        (e.tool || e.stage) +
        (match?.毫秒 != null ? " · " + match.毫秒 + " ms" : ""),
      role,
      structured({ 参数: e.args || match?.参数 || {}, 回执: e.回执 ?? "该事件未附回包", 证据: e.eid })
    );
  });
  for (const q of queries.filter((q) => !used.has(q)))
    out.push(
      row(
        (q.用户轮 == null ? "流水未标轮次 · " : "") +
          q.工具 +
          (q.毫秒 != null ? " · " + q.毫秒 + " ms" : ""),
        q.来源 === "服务" ? "service" : "model",
        structured(q.参数)
      )
    );
  return out.join("") || '<p class="note">此轮没有冻结的查询或服务事件。</p>';
}
function trackState(track, index) {
  const t = track.turns[index],
    plan = t.展示方案;
  const events = track.events.filter((e) => e.事件轮序 != null && e.事件轮序 <= t.轮次);
  const needs = events.filter((e) => e.tool === "register_needs" && Array.isArray(e.回执)).at(-1)?.回执;
  const wait = events.filter((e) => e.回执 && typeof e.回执 === "object" && "剩余等待" in e.回执).at(-1);
  const revision = needs?.at(-1)?.source_revision;
  return `<p>phase ${mono(t.回执?.allowed ? "完成" : (plan?.phase ?? "未记录"))} · version ${mono(t.回执?.version ?? plan?.version ?? "未记录")} · ${mono("source_revision " + (revision ?? "未记录"))}</p><h4>需求登记 needs</h4>${
    needs
      ? table(
          ["工具", "来源版本", "登记状态"],
          needs.map((r) => [mono(r.tool), mono(r.source_revision), esc(r.status)])
        )
      : "本轮无可核验登记快照。"
  }<h4>按单等待 booking_waits</h4>${wait ? structured(wait.回执.剩余等待) : "本轮无可核验等待表快照。"}<h4>整位置工具触发</h4>${structured(track.tools)}`;
}
function contextWindow(track, index, g) {
  const t = track.turns[index],
    earlier = track.turns.slice(0, index + 1).filter((x) => x.轮次 > 0);
  const strategy = ["G2", "G5"].includes(g) ? "C" : g === "G1" ? "原生" : "A";
  const ids = (s) => new Set((s || "").match(/〔(?:订单|编号)\d+〕|#?[\w-]*\d{4,}[\w-]*/g) || []);
  const needle = [...ids((t.原话 || "") + JSON.stringify(t.展示方案?.actions || []))];
  const older = earlier.slice(0, -3);
  const recovered = older.filter((u) => needle.some((id) => JSON.stringify(u).includes(id))).slice(-2);
  const marks = earlier.map((u, i) => {
    const status =
      strategy !== "C" || i >= earlier.length - 3 ? "保留" : recovered.includes(u) ? "编号回补" : "裁剪";
    return pill(
      `轮 ${u.轮次} · ${status}`,
      status === "裁剪" ? "na" : status === "编号回补" ? "service" : "model"
    );
  });
  return `<p>${pill("策略 " + strategy, "model")} 依据可见顾客轮和当前草案重建窗口。冻结包未记录的模型输入细节保持未知。</p><p>${marks.join(" ")}</p><p class="mono">位置累计 · 输入 ${fmt(track.metrics.客服输入)} / 输出 ${fmt(track.metrics.客服输出)} / 缓存输入 ${fmt(track.metrics.客服缓存输入 || 0)} Token</p>`;
}
function ledgerPane(track, index) {
  const t = track.turns[index];
  let html = diffTable(t.本轮账本变更);
  if (index === track.turns.length - 1)
    for (const [kind, v] of track.final) {
      html += details(kind, Array.isArray(v) ? diffTable(v) : structured(v));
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
  let tracks = D.cases[caseId]?.tracks || {};
  if (!tracks[requested] || (D.local && params.get("source") === "audit") || (mode === 1 && !tracks.G1)) {
    if (!D.local) {
      studio.textContent = "该位置的完整回放保存在本地版。";
      return;
    }
    studio.textContent = "正在读取本题集的冻结轨迹…";
    try {
      const data = await chunk(q.suite);
      tracks = Object.fromEntries(groups.map((g) => [g, unpackTrack(data[`${caseId}-${g}-R1`])]));
    } catch (e) {
      studio.textContent = e.message;
      return;
    }
    if (!studio.isConnected) return;
  }
  const active = mode === 1 ? ["G1", "G2"] : [requested],
    focus = mode === 1 ? "G2" : requested,
    track = tracks[focus];
  const count = Math.max(...active.map((g) => tracks[g].turns.length));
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
  cleanup = () => {
    stop();
    clearTimeout(transition);
  };
  const first =
    mode === 1
      ? Array.from({ length: count }, (_, j) => j).find((j) => {
          const content = (g) => {
            const t = tracks[g].turns[j];
            return JSON.stringify([t?.原话, t?.答复, t?.展示方案, t?.本轮账本变更]);
          };
          return content("G1") !== content("G2");
        })
      : -1;
  function change(j) {
    clearTimeout(transition);
    i = Math.max(0, Math.min(j, count - 1));
    simulation = {};
    draw();
  }
  function playColumn(g) {
    const t = tracks[g].turns[i];
    if (!t) return box(g + " · " + D.groups[g], "该组回放已结束。");
    const sim = simulation[g],
      plan = t.展示方案;
    const buttons = `<button class="ro-btn ro-btn-primary" data-sim="confirm" data-g="${g}" ${sim ? "disabled" : ""}>确认执行第 ${esc(plan?.version)} 版方案</button><button class="ro-btn ro-btn-danger" data-sim="stale" data-g="${g}" ${sim ? "disabled" : ""}>模拟顾客改口</button><button class="ro-btn" data-sim="reset" data-g="${g}">复位</button>`;
    const later = tracks[g].turns.slice(i + 1).find((u) => u.回执?.version === plan?.version);
    let result = "";
    if (sim === "running") result = pill("正在模拟预检", "service");
    if (sim === "stale") result = pill("stale_confirmation · 修订中，零写入", "fail");
    if (sim === "confirmed")
      result = `<div class="ro-receipt-card">离线模拟回执 · version=${esc(plan?.version)} · replayed=false。${later ? "冻结轨迹中同版本的实际账本差异见下表。" : "冻结轨迹未提供此版本的对应账本差异。"}${later ? diffTable(later.本轮账本变更) : ""}</div>`;
    return `<section class="box ${i === first ? "different" : ""}"><h3>${esc(g + " · " + D.groups[g])}</h3>${i === first ? pill("首次可见轨迹分歧", "warn") : ""}<p>${mono(t.eid)} · ${t.轮次 === 0 ? "开场" : "第 " + esc(t.轮次) + " 轮"}</p>${bubble(t.角色 || "顾客", t.原话, t.角色 === "系统事件" ? "service" : "customer")}${bubble("客服", t.答复, "model")}${draft(plan, buttons, sim)}${result}${t.回执 ? details("冻结执行回执", structured(t.回执)) : ""}</section>`;
  }
  function draw() {
    const j = Math.min(i, track.turns.length - 1),
      t = track.turns[j];
    const panes = [
      () => trackState(track, j),
      () => contextWindow(track, j, focus),
      () => timedEvents(track, t.轮次),
      () => {
        const linked =
          simulation[focus] === "confirmed" &&
          track.turns.slice(j + 1).find((u) => u.回执?.version === t.展示方案?.version);
        return linked
          ? pill("同版本冻结回执的账本变更", "pass") + diffTable(linked.本轮账本变更)
          : ledgerPane(track, j);
      }
    ];
    const groupOptions = D.local ? groups : ["G1", "G2"];
    studio.innerHTML = `${mode === 1 ? pairBars(q) : ""}<div class="ro-workbench"><aside class="ro-wb-col"><div class="ro-wb-head"><strong>精选案例库</strong>${pill("6 题", "service")}</div><div class="ro-wb-body case-list">${Object.entries(
      D.cases
    )
      .map(
        ([id, c]) =>
          `<button class="ro-btn case" aria-current="${id === caseId}" data-case="${id}"><strong>${esc(id)}</strong><span>${esc(c.title)}</span></button>`
      )
      .join(
        ""
      )}</div></aside><div class="ro-wb-col"><div class="ro-wb-head"><strong>${esc(caseId)} · 顾客交互</strong></div><div class="ro-wb-body"><div class="controls">${
      mode === 0
        ? formSelect(
            "play-group",
            "回放组",
            groupOptions.map((g) => [g, g]),
            focus
          )
        : ""
    }<a href="#audit?case=${caseId}&group=${focus}">复核本题</a>${caseId === "N29" ? `<a href="#audit?case=N29&group=G6">核对 G6 查询归属</a>` : ""}</div><div class="controls"><button class="ro-btn" id="prev" ${i === 0 ? "disabled" : ""}>上一步</button><button class="ro-btn" id="next" ${i === count - 1 ? "disabled" : ""}>下一步</button><button class="ro-btn" id="auto">${timer ? "暂停" : "逐轮自动播放"}</button><button class="ro-btn" id="end">最终态</button></div><label>回放进度 ${mono(i + 1 + " / " + count)} <input id="seek" type="range" min="1" max="${count}" value="${i + 1}"></label><div class="${mode === 1 ? "split" : "stack"}">${active.map(playColumn).join("")}</div></div></div><aside class="ro-wb-col"><div class="ro-wb-head"><strong>Agent 内核透视</strong>${pill(focus, "model")}</div><div class="ro-wb-body">${segment("透视", ["业务状态", "上下文", "事件与工具", "账本 Diff"], tab)}${panes[tab]()}</div></aside></div>`;
    studio
      .querySelectorAll("[data-case]")
      .forEach(
        (b) =>
          (b.onclick = () =>
            go("workbench", { case: b.dataset.case, group: focus, mode: mode ? "dual" : "single" }))
      );
    const sel = studio.querySelector("#play-group");
    if (sel) sel.onchange = () => go("workbench", { case: caseId, group: sel.value });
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
    studio.querySelector("#auto").onclick = () => {
      if (timer) stop();
      else {
        if (i === count - 1) i = 0;
        timer = setInterval(() => {
          if (i + 1 >= count - 1) stop();
          change(i + 1);
        }, 1400);
      }
      draw();
    };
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
            }, 300);
          draw();
        })
    );
  }
  draw();
};
