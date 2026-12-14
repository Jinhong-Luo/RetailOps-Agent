"use strict";
/* 02 方案对比：G1 原生适配 vs G2 完整方案（架构 / 同题执行 / 能力 / 结果） */

const cmpState = {
  sub: "arch",
  activeArchIdx: 0,
  step: 0,
  alignMode: "turn", // turn | phase
  timer: null,
  bucket: "g2win",
  lastCase: ""
};

function renderCompareArch() {
  const n = questions.length,
    g1 = totals(questions, "G1"),
    g2 = totals(questions, "G2");
  const header = `<div class="split" style="margin-bottom:12px;">
    <div class="box" style="background:var(--role-baseline-bg);border-color:var(--role-baseline-bd);">
      <div style="display:flex;justify-content:space-between;align-items:center;"><strong>G1 原生适配</strong>${pill(g1 + "/" + n + " · " + pct(g1, n), "baseline")}</div>
      <p class="note" style="margin-top:4px;">保留基准原版对话历史、原生工具校验与直接调用路径。</p>
    </div>
    <div class="box" style="background:var(--role-service-bg);border-color:var(--role-service-bd);">
      <div style="display:flex;justify-content:space-between;align-items:center;"><strong>G2 完整方案</strong>${pill(g2 + "/" + n + " · " + pct(g2, n) + " (+" + (g2 - g1) + " 题)", "pass")}</div>
      <p class="note" style="margin-top:4px;">集成服务预查 + Context C + 多需求/预约 + 拟案预检与事务确认。</p>
    </div>
  </div>`;

  const rows = COMPARE_ARCH_ROWS.map(
    (r, idx) => `<div class="compare-arch-row ${cmpState.activeArchIdx === idx ? "is-active" : ""}" data-cmp-row="${idx}">
      <div><small class="note">原版 G1</small><div>${esc(r.g1)}</div></div>
      <div class="compare-mid">${esc(r.key)}<br><small class="note">${esc(r.label)}</small></div>
      <div><small class="note" style="color:var(--brand);">当前版 G2</small><div>${esc(r.g2)}</div></div>
    </div>`
  ).join("");

  const active = COMPARE_ARCH_ROWS[cmpState.activeArchIdx];
  const detail = `<div class="ro-inspector" style="margin-top:12px;">
    <p class="ro-eyebrow" style="color:#7ee3d0;margin-bottom:4px;">点击行查看工程差异说明 · ${esc(active.label)}</p>
    <h3>${esc(active.key)} 改造解析</h3>
    <p>${esc(active.diff)}</p>
  </div>`;

  return header + `<div class="stack">${rows}</div>` + detail;
}

function summarizeTurnAction(turn) {
  if (!turn) return "—";
  if (turn.展示方案?.actions?.length) {
    return "拟案 v" + turn.展示方案.version + ": " + turn.展示方案.actions.map((a) => M.operations[a.tool] || a.tool).join("、");
  }
  if (turn.回执) return `回执 v${turn.回执.version} (${turn.回执.allowed ? "成功" : "拦截"})`;
  if (turn.本轮账本变更?.length) return `账本变更 ${turn.本轮账本变更.length} 项`;
  return turn.角色 === "系统事件" ? "系统事件：" + (turn.原话 || "").slice(0, 28) : "对话答复";
}

function turnBusinessPhase(turn) {
  if (!turn) return 0;
  if (turn.回执 || turn.确认版本 || turn.本轮账本变更?.length) return 2;
  if (turn.展示方案?.actions?.length) return 1;
  if ((turn.原话 || "").includes("###STOP###")) return 3;
  return 0;
}

function findBusinessDiverge(g1Track, g2Track) {
  const maxLen = Math.max(g1Track.turns.length, g2Track.turns.length);
  for (let i = 0; i < maxLen; i++) {
    const t1 = g1Track.turns[i],
      t2 = g2Track.turns[i];
    const sig1 = JSON.stringify([t1?.展示方案?.actions || null, t1?.回执?.results || null, t1?.本轮账本变更 || null]);
    const sig2 = JSON.stringify([t2?.展示方案?.actions || null, t2?.回执?.results || null, t2?.本轮账本变更 || null]);
    if (sig1 !== sig2) return i;
  }
  for (let i = 0; i < maxLen; i++) {
    const t1 = g1Track.turns[i],
      t2 = g2Track.turns[i];
    if ((t1?.答复 || "") !== (t2?.答复 || "")) return i;
  }
  return 0;
}

function renderCompareCapabilities() {
  return table(
    ["核心能力", "G1 原生适配", "G2 完整方案", "模块详情"],
    COMPARE_CAPABILITIES.map(([cap, g1v, g2v, mid]) => [
      `<strong>${esc(cap)}</strong>`,
      pill(g1v, "baseline"),
      pill(g2v, "pass"),
      `<a class="ro-btn ro-btn-sm" href="#module?id=${encodeURIComponent(mid)}">查看模块 →</a>`
    ])
  );
}

function renderCompareResults() {
  const suites = ["τ-bench", "ECom", "自建客服"];
  const rows = suites.map((s) => {
    const sub = questions.filter((q) => q.suite === s);
    const a = totals(sub, "G1"),
      b = totals(sub, "G2");
    const d = b - a;
    return [
      `<strong>${esc(s)}</strong>（${sub.length} 题）`,
      mono(`${a}/${sub.length} (${pct(a, sub.length)})`),
      mono(`${b}/${sub.length} (${pct(b, sub.length)})`),
      pill((d >= 0 ? "+" : "") + d + " 题", d > 0 ? "pass" : d < 0 ? "fail" : "na")
    ];
  });
  const totalA = totals(questions, "G1"),
    totalB = totals(questions, "G2");
  rows.push({
    focus: true,
    cells: [
      `<strong>总体（${questions.length} 题）</strong>`,
      mono(`${totalA}/${questions.length} (${pct(totalA, questions.length)})`),
      mono(`${totalB}/${questions.length} (${pct(totalB, questions.length)})`),
      pill(`+${totalB - totalA} 题 (+${(((totalB - totalA) * 100) / questions.length).toFixed(1)} pp)`, "pass")
    ]
  });

  const buckets = {
    bothPass: questions.filter((q) => score(q, "G1").pass && score(q, "G2").pass),
    g2win: questions.filter((q) => !score(q, "G1").pass && score(q, "G2").pass),
    g1win: questions.filter((q) => score(q, "G1").pass && !score(q, "G2").pass),
    bothFail: questions.filter((q) => !score(q, "G1").pass && !score(q, "G2").pass)
  };
  const meta = [
    ["bothPass", "两组都通过", "pass"],
    ["g2win", "原版失败 · 当前版通过", "service"],
    ["g1win", "原版通过 · 当前版失败", "fail"],
    ["bothFail", "两组都失败", "na"]
  ];
  const cards = `<div class="outcome-quad">${meta
    .map(
      ([k, label, role]) => `<button type="button" class="outcome-card" data-cmp-bucket="${k}" aria-pressed="${cmpState.bucket === k}">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
          <span style="font-size:13px;font-weight:650;">${esc(label)}</span>${pill(buckets[k].length + " 题", role)}
        </div>
        <small class="note">点击查看该分类全部题目</small>
      </button>`
    )
    .join("")}</div>`;

  const list = buckets[cmpState.bucket] || buckets.g2win;
  const gCur = ctx.group;
  const listTable = table(
    ["题号", "题集", "场景", "G1 原版", "G2 当前版", "快捷跳转"],
    list.map((q) => {
      const s1 = score(q, "G1"),
        s2 = score(q, "G2");
      return [
        mono(q.id),
        esc(q.suite),
        esc(caseTitle(q.id)),
        `${verdict(s1.versions[4])} ${mono(s1.counts[0] + "/" + s1.counts[1])}`,
        `${verdict(s2.versions[4])} ${mono(s2.counts[0] + "/" + s2.counts[1])}`,
        `<div class="controls" style="margin:0;">
          <a class="ro-btn ro-btn-sm" href="#trace?case=${encodeURIComponent(q.id)}&group=${encodeURIComponent(gCur)}">执行追踪</a>
          <a class="ro-btn ro-btn-sm" href="#experience?case=${encodeURIComponent(q.id)}&group=${encodeURIComponent(gCur)}">顾客体验</a>
          <a class="ro-btn ro-btn-sm" href="#analysis?sub=audit&case=${encodeURIComponent(q.id)}&group=${encodeURIComponent(gCur)}">判分证据</a>
        </div>`
      ];
    })
  );

  return table(["数据集", "G1 原生适配", "G2 完整方案", "净变化"], rows) + cards + `<div style="margin-top:14px;">${listTable}</div>`;
}

views.compare = async () => {
  if (params.has("sub")) cmpState.sub = params.get("sub");
  const stop = () => {
    clearInterval(cmpState.timer);
    cmpState.timer = null;
  };
  cleanup = stop;

  const caseId = ctx.caseId;
  const q = qs.get(caseId) || questions[0];

  const subTabs = [
    ["arch", "架构对比"],
    ["exec", "同题执行对比"],
    ["cap", "能力对比"],
    ["res", "结果对比"]
  ];
  const tabHtml = `<div class="subnav-pills">${subTabs
    .map(([k, label]) => `<button type="button" data-cmp-sub="${k}" aria-pressed="${cmpState.sub === k}">${esc(label)}</button>`)
    .join("")}</div>`;

  main.innerHTML =
    taskContextBar("compare") +
    panel("原版（G1）与当前版（G2）方案对比", "直观回答：在原版基础上改了什么、同题执行哪里分歧、以及带来多少净收益与代价。", tabHtml + '<div id="cmp-body" style="margin-top:14px;"></div>');

  bindTaskContextBar();
  main.querySelectorAll("[data-cmp-sub]").forEach((b) => {
    b.onclick = () => {
      stop();
      cmpState.sub = b.dataset.cmpSub;
      setUrlParams({ sub: cmpState.sub });
      views.compare();
    };
  });

  const body = main.querySelector("#cmp-body");
  if (cmpState.sub === "arch") {
    body.innerHTML = renderCompareArch();
    body.querySelectorAll("[data-cmp-row]").forEach((row) => {
      row.onclick = () => {
        cmpState.activeArchIdx = Number(row.dataset.cmpRow);
        views.compare();
      };
    });
    return;
  }
  if (cmpState.sub === "cap") {
    body.innerHTML = renderCompareCapabilities();
    return;
  }
  if (cmpState.sub === "res") {
    body.innerHTML = renderCompareResults();
    body.querySelectorAll("[data-cmp-bucket]").forEach((btn) => {
      btn.onclick = () => {
        cmpState.bucket = btn.dataset.cmpBucket;
        views.compare();
      };
    });
    return;
  }

  let tracks = D.cases[q.id]?.tracks ? { ...D.cases[q.id].tracks } : null;
  const prov = "frozen";
  if (D.local) {
    body.innerHTML = '<p class="note">正在读取本题 G1 / G2 冻结执行轨迹…</p>';
    try {
      const data = await chunk(q.suite);
      if (!body.isConnected) return;
      tracks = {
        G1: unpackTrack(data[`${q.id}-G1-R1`]),
        G2: unpackTrack(data[`${q.id}-G2-R1`])
      };
    } catch (e) {
      if (!tracks) {
        body.innerHTML = `<p class="note">${esc(e.message)}</p>`;
        return;
      }
    }
  } else if (!tracks) {
    body.innerHTML = `<div class="box"><p class="note">公开脱敏版内嵌 6 道代表性案例（N13、N02、N05、N29、tau-32、ecom-21）的 G1/G2 完整轨迹；当前选中题 ${mono(q.id)} 完整轨迹保存在本地完整版。</p><div class="controls">${Object.keys(D.cases).map((id) => `<a class="ro-btn ro-btn-sm" href="#compare?case=${encodeURIComponent(id)}&group=${encodeURIComponent(ctx.group)}&sub=exec">${mono(id)} ${esc(caseTitle(id))}</a>`).join("")}</div></div>`;
    return;
  }

  const g1t = tracks.G1,
    g2t = tracks.G2;
  const maxTurns = Math.max(g1t.turns.length, g2t.turns.length);
  const divergeIdx = findBusinessDiverge(g1t, g2t);
  const urlTurn = params.has("turn") ? Number(params.get("turn")) : null;
  if (cmpState.lastCase !== q.id || (urlTurn !== null && Number.isFinite(urlTurn) && urlTurn !== cmpState.step)) {
    cmpState.lastCase = q.id;
    cmpState.step = ctx.turnNum > 0 ? Math.min(maxTurns - 1, ctx.turnNum) : 0;
  }
  if (cmpState.step >= maxTurns) cmpState.step = maxTurns - 1;

  const caseOpts = (D.local ? questions : questions.filter((x) => D.cases[x.id])).map((x) => [x.id, `${x.id} · ${caseTitle(x.id)}`]);

  function drawExec() {
    ctx.turnNum = cmpState.step;
    const s1 = score(q, "G1"),
      s2 = score(q, "G2");
    const renderTurnList = (tr, upto) =>
      tr.turns
        .slice(0, upto + 1)
        .map((t, idx) => {
          const isDiv = idx === divergeIdx;
          const isCur = idx === Math.min(upto, tr.turns.length - 1);
          return `<div class="turn-block ${isCur ? "is-active" : "is-past"} ${isDiv ? "is-diverge" : ""}" data-cmp-step="${idx}">
            <div class="turn-divider">
              <span>${t.轮次 === 0 ? "开场" : "第 " + t.轮次 + " 轮"} · ${esc(summarizeTurnAction(t))}</span>
              ${isDiv ? pill("关键分歧轮", "warn") : ""}
            </div>
            ${t.角色 === "系统事件" ? `<div class="sys-banner">系统事件 · ${esc(t.原话)}</div>` : bubble(t.角色 || "顾客", t.原话, "customer")}
            ${bubble("客服", t.答复, "model")}
            ${t.展示方案 ? draft(t.展示方案, "", t.回执 ? "confirmed" : "") : ""}
            ${t.回执 ? `<div class="ro-receipt-card">执行回执 v${esc(t.回执.version)} · ${t.回执.allowed ? "成功落账" : "拦截"}</div>` : ""}
          </div>`;
        })
        .join("");

    const phaseNames = ["① 信息查询与核实", "② 拟案与预检", "③ 确认与事务执行", "④ 结束与最终结果"];
    const renderPhaseView = () => {
      return `<div class="stack" style="margin-top:12px;">${phaseNames
        .map((pname, pIdx) => {
          const g1Items = g1t.turns.filter((t) => turnBusinessPhase(t) === pIdx);
          const g2Items = g2t.turns.filter((t) => turnBusinessPhase(t) === pIdx);
          const renderBox = (items, emptyMsg) =>
            items.length
              ? items.map((t) => `<div class="box" style="padding:9px 11px;"><strong>${t.轮次 === 0 ? "开场" : "第 " + t.轮次 + " 轮"}</strong> · ${esc(summarizeTurnAction(t))}<div class="note">${esc((t.答复 || t.原话 || "").slice(0, 80))}</div></div>`).join("")
              : `<p class="note">${emptyMsg}</p>`;
          return box(pname, `<div class="split"><div class="stack">${renderBox(g1Items, "G1 本阶段无对应步骤")}</div><div class="stack">${renderBox(g2Items, "G2 本阶段无对应步骤")}</div></div>`);
        })
        .join("")}</div>`;
    };

    const costSummary = table(
      ["对照指标", "G1 原版", "G2 当前版"],
      [
        ["业务终评", `${verdict(s1.versions[4])} ${mono(s1.counts[0] + "/" + s1.counts[1])}`, `${verdict(s2.versions[4])} ${mono(s2.counts[0] + "/" + s2.counts[1])}`],
        ["客服请求 / 输入 Token", mono(`${fmt(s1.cost.客服请求)} 次 / ${fmt(s1.cost.客服输入)}`), mono(`${fmt(s2.cost.客服请求)} 次 / ${fmt(s2.cost.客服输入)}`)],
        ["服务查询 / 模型查询", mono(`${s1.cost.服务发起查询} / ${s1.cost.模型发起查询}`), mono(`${s2.cost.服务发起查询} / ${s2.cost.模型发起查询}`)]
      ]
    );

    const alignSwitch = segment("对齐方式", ["按轮次对齐", "按业务阶段对齐"], cmpState.alignMode === "turn" ? 0 : 1);

    body.innerHTML = `<div class="controls" style="justify-content:space-between;">
        <div class="controls" style="margin:0;">
          ${formSelect("cmp-case-sel", "切换对比题目", caseOpts, q.id)}
          ${alignSwitch}
          ${provBadge(prov)}
        </div>
        <div class="controls" style="margin:0;">
          <button type="button" class="ro-btn ro-btn-sm" id="cmp-prev" ${cmpState.step === 0 || cmpState.alignMode === "phase" ? "disabled" : ""}>上一步</button>
          <button type="button" class="ro-btn ro-btn-sm" id="cmp-next" ${cmpState.step >= maxTurns - 1 || cmpState.alignMode === "phase" ? "disabled" : ""}>下一步</button>
          <button type="button" class="ro-btn ro-btn-sm ro-btn-primary" id="cmp-auto" ${cmpState.alignMode === "phase" ? "disabled" : ""}>${cmpState.timer ? "暂停播放" : "同步播放"}</button>
          <button type="button" class="ro-btn ro-btn-sm" id="cmp-div">定位关键业务分歧（第 ${divergeIdx + 1} 步）</button>
          <button type="button" class="ro-btn ro-btn-sm" id="cmp-end">查看最终状态</button>
        </div>
      </div>
      ${costSummary}
      ${
        cmpState.alignMode === "phase"
          ? renderPhaseView()
          : `<div class="split" style="margin-top:12px;">
              <div class="box">
                <div class="ro-wb-head" style="margin:-13px -14px 12px;"><strong>G1 原版执行轨迹</strong>${verdict(s1.versions[4])}</div>
                <div class="chat-feed">${renderTurnList(g1t, cmpState.step)}</div>
              </div>
              <div class="box">
                <div class="ro-wb-head" style="margin:-13px -14px 12px;"><strong>G2 当前版执行轨迹</strong>${verdict(s2.versions[4])}</div>
                <div class="chat-feed">${renderTurnList(g2t, cmpState.step)}</div>
              </div>
            </div>`
      }`;

    body.querySelector("#cmp-case-sel").onchange = (e) => {
      ctx.turnNum = 0;
      cmpState.step = 0;
      go("compare", { case: e.target.value, group: ctx.group, sub: "exec", turn: 0 });
    };
    bindSegment("对齐方式", (i) => {
      stop();
      cmpState.alignMode = i === 0 ? "turn" : "phase";
      drawExec();
    });
    body.querySelector("#cmp-prev").onclick = () => {
      stop();
      cmpState.step = Math.max(0, cmpState.step - 1);
      setUrlParams({ turn: cmpState.step });
      drawExec();
    };
    body.querySelector("#cmp-next").onclick = () => {
      stop();
      cmpState.step = Math.min(maxTurns - 1, cmpState.step + 1);
      setUrlParams({ turn: cmpState.step });
      drawExec();
    };
    body.querySelector("#cmp-div").onclick = () => {
      stop();
      cmpState.alignMode = "turn";
      cmpState.step = divergeIdx;
      setUrlParams({ turn: cmpState.step });
      drawExec();
    };
    body.querySelector("#cmp-end").onclick = () => {
      stop();
      cmpState.alignMode = "turn";
      cmpState.step = maxTurns - 1;
      setUrlParams({ turn: cmpState.step });
      drawExec();
    };
    body.querySelector("#cmp-auto").onclick = () => {
      if (cmpState.timer) {
        stop();
        drawExec();
      } else {
        if (cmpState.step >= maxTurns - 1) cmpState.step = 0;
        cmpState.timer = setInterval(() => {
          if (cmpState.step + 1 >= maxTurns - 1) stop();
          else cmpState.step++;
          setUrlParams({ turn: cmpState.step });
          if (body.isConnected) drawExec();
          else stop();
        }, 1400);
        drawExec();
      }
    };
    body.querySelectorAll("[data-cmp-step]").forEach((el) => {
      el.onclick = () => {
        stop();
        cmpState.step = Number(el.dataset.cmpStep);
        setUrlParams({ turn: cmpState.step });
        drawExec();
      };
    });
  }
  drawExec();
};
