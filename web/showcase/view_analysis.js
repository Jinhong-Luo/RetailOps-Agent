"use strict";
/* 06 实验分析：总览 / 六组消融与任意配对 / 调用成本 / 上下文与记忆 / 工程验收 / 失败分析 / 逐题评分 */

const anState = {
  sub: "overview", // overview | ablation | costs | context | program | failures | audit
  omitConflict: false,
  pairA: "G3",
  pairB: "G5",
  pairSuite: "",
  pairBucket: "",
  failGroup: "G2",
  failCat: "",
  auditOther: "",
  auditQuick: 0,
  auditQuery: "",
  auditSuite: "",
  auditOutcome: "",
  auditStage: -1,
  auditPairFilter: "", // "" | "Aonly" | "Bonly"
  auditPairBucket: "", // "" | "short" | "long"
  auditPassFilter: false,
  evMode: {}
};

const stageNotes = [
  "各题集原始脚本冻结成绩",
  "N13 自建题三份答卷复核改判",
  "按书面政策、授权与必做步骤严格评判",
  "统一顾客撤回/客观不可办的适用分母",
  "纳入 ECom-21 两份实证人工裁定"
];
const programTopics = {
  N18: "参数与归属拦截",
  N19: "改案重授权",
  N20: "事务回滚与容器重建",
  N21: "并发取消与 SSE 续读",
  N22: "三角色隔离",
  N24: "断点与配置签名"
};

function matrixPill(val) {
  if (val === "C") return pill("C", "model");
  if (val === "开" || val.startsWith("开")) return pill(val, "pass");
  if (val === "关" || val.startsWith("关") || val === "A" || val === "原生") return pill(val, "na");
  return esc(val);
}

function suiteChart(suite, rows) {
  const n = rows.length;
  const bars = groups
    .map((g) => {
      const count = totals(rows, g);
      const color = g === "G1" ? "var(--role-baseline)" : g === "G2" ? "var(--brand)" : "#5b948a";
      return `<button type="button" class="suite-bar-btn" data-drill-suite="${esc(suite)}" data-drill-group="${g}" title="点击钻取查看 ${esc(suite)} ${g}">
        <strong class="mono">${g}</strong>
        <span class="suite-bar-track"><i class="suite-bar-fill" style="width:${(100 * count) / n}%;background:${color};"></i></span>
        <span class="mono">${count}/${n} · ${pct(count, n)}</span>
      </button>`;
    })
    .join("");
  return box(suite + `（${n} 题）`, `<div class="suite-bars">${bars}</div>`);
}

function renderAnalysisOverview() {
  const rows = questions.filter((q) => !anState.omitConflict || !Object.hasOwn(M.conflict, q.id));
  const g1Pass = totals(rows, "G1");
  const summary = groups.map((g) => {
    const sc = rows.map((q) => score(q, g));
    const pass = sc.filter((s) => s.pass).length;
    const rate = rows.length ? (100 * pass) / rows.length : 0;
    const deltaVal = rows.length ? ((pass - g1Pass) * 100) / rows.length : 0;
    const deltaCell =
      g === "G1"
        ? pill("基线", "na")
        : pill((deltaVal >= 0 ? "+" : "") + deltaVal.toFixed(1) + " pp", deltaVal > 0 ? "pass" : deltaVal < 0 ? "fail" : "na");
    return {
      focus: g === "G2",
      cells: [
        mono(g) + " " + esc(D.groups[g]),
        mono(pass + "/" + rows.length),
        `<div class="ro-bar-wrap"><div class="ro-bar-track"><i class="ro-bar-fill" style="width:${rate.toFixed(1)}%"></i></div><span class="mono">${pct(pass, rows.length)}</span></div>`,
        deltaCell,
        mono(sc.filter((s) => s.versions[4] === "未通过").length),
        mono(sc.reduce((a, s) => a + s.counts[0], 0) + "/" + sc.reduce((a, s) => a + s.counts[1], 0))
      ]
    };
  });

  const split = ["τ-bench", "ECom", "自建客服"]
    .map((s) => suiteChart(s, rows.filter((q) => q.suite === s)))
    .join("");

  const g2Wins = questions.filter((q) => !score(q, "G1").pass && score(q, "G2").pass);
  const g1Wins = questions.filter((q) => score(q, "G1").pass && !score(q, "G2").pass);
  const pubDelta =
    totals(questions.filter((q) => q.suite !== "自建客服"), "G2") -
    totals(questions.filter((q) => q.suite !== "自建客服"), "G1");
  const cusDelta =
    totals(questions.filter((q) => q.suite === "自建客服"), "G2") -
    totals(questions.filter((q) => q.suite === "自建客服"), "G1");

  const totalPos = questions.length * groups.length;
  const funnel = stages
    .map((s, i) => {
      const count = M.stages[i];
      const diff = i === 0 ? null : count - M.stages[i - 1];
      const badge = diff === null ? pill("冻结基线", "na") : pill((diff >= 0 ? "+" : "") + diff, diff > 0 ? "pass" : diff < 0 ? "warn" : "na");
      return `<button type="button" class="funnel-card" data-drill-stage="${i}" style="text-align:left;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;"><span class="note">${esc(s)}</span>${badge}</div>
        <strong class="mono">${count} / ${totalPos}</strong>
        <span class="mono">${pct(count, totalPos)}</span>
        <small class="note">${esc(stageNotes[i])}</small>
      </button>`;
    })
    .join("");

  return `<div class="split" style="margin-bottom:14px;">
      ${box("G1 → G2 业务效果变化", `<div class="program-summary">${pill("改善 " + g2Wins.length + " 题", "pass")}${pill("退步 " + g1Wins.length + " 题", "fail")}${pill("公开题净增 +" + pubDelta, "service")}${pill("自建题净增 +" + cusDelta, "service")}</div><p class="note">所有数值均可点击下方题集柱条直接钻取到对应逐题证据。</p>`)}
      ${box("分母敏感度口径切换", segment("分母", ["全量 106 题", "剔除 19 道 ECom 政策冲突 (87 题)"], Number(anState.omitConflict)) + `<p class="note" style="margin-top:8px;">非冲突可比子集下 G2 达 ${mono(totals(questions.filter((q) => !Object.hasOwn(M.conflict, q.id)), "G2") + "/87 (75.9%)")}，G1 为 52/87 (59.8%)。</p>`)}
    </div>
    ${table(["组别", "整题通过", "通过率", "相对 G1 (Δ)", "未通过", "完成 / 适用目标"], summary)}
    <div class="charts" style="margin-top:14px;">${split}</div>
    <h3 style="margin-top:18px;">五版评分演进（同批 636 份冻结答卷）</h3>
    <div class="funnel-grid">${funnel}</div>`;
}

function renderAblationPanel() {
  const matrixRows = M.matrix.map((r) => ({
    focus: r[0].startsWith("G2"),
    cells: [
      mono(r[0].split(" ")[0]) + " " + esc(r[0].split(" ").slice(1).join(" ")),
      matrixPill(r[1]),
      matrixPill(r[2]),
      matrixPill(r[3]),
      matrixPill(r[4]),
      pill("关", "na"),
      esc(r[5])
    ]
  }));

  const suites = ["τ-bench", "ECom", "自建客服"];
  const clickableMatrix = table(
    ["实验组", ...suites, "全量 106 题"],
    groups.map((g) => {
      const cells = suites.map((s) => {
        const sub = questions.filter((q) => q.suite === s);
        const pass = totals(sub, g);
        return `<button type="button" class="ro-btn ro-btn-sm mono" data-drill-suite="${esc(s)}" data-drill-group="${g}" data-drill-pass="1">${pass}/${sub.length}</button>`;
      });
      const allPass = totals(questions, g);
      return {
        focus: g === "G2",
        cells: [
          mono(g) + " · " + esc(D.groups[g]),
          ...cells,
          `<button type="button" class="ro-btn ro-btn-sm mono" data-drill-suite="" data-drill-group="${g}" data-drill-pass="1">${allPass}/${questions.length} (${pct(allPass, questions.length)})</button>`
        ]
      };
    })
  );

  // 任意两组配对分析
  const pairedRows = questions.filter((q) => {
    if (anState.pairSuite && q.suite !== anState.pairSuite) return false;
    if (anState.pairBucket) {
      const req = score(q, anState.pairA).cost.客服请求 || 0;
      if (anState.pairBucket === "short" && req > 8) return false;
      if (anState.pairBucket === "long" && req <= 8) return false;
    }
    return true;
  });

  const bothPass = pairedRows.filter((q) => score(q, anState.pairA).pass && score(q, anState.pairB).pass);
  const onlyA = pairedRows.filter((q) => score(q, anState.pairA).pass && !score(q, anState.pairB).pass);
  const onlyB = pairedRows.filter((q) => !score(q, anState.pairA).pass && score(q, anState.pairB).pass);
  const bothFail = pairedRows.filter((q) => !score(q, anState.pairA).pass && !score(q, anState.pairB).pass);

  const validCostRows = pairedRows.filter((q) => (score(q, anState.pairA).cost.客服请求 || 0) > 0 && (score(q, anState.pairB).cost.客服请求 || 0) > 0);
  const sumCost = (arr, g, key) => arr.reduce((acc, q) => acc + (score(q, g).cost[key] || 0), 0);
  const reqA = sumCost(validCostRows, anState.pairA, "客服请求"),
    reqB = sumCost(validCostRows, anState.pairB, "客服请求");
  const inA = sumCost(validCostRows, anState.pairA, "客服输入"),
    inB = sumCost(validCostRows, anState.pairB, "客服输入");
  const qryA = sumCost(validCostRows, anState.pairA, "模型发起查询") + sumCost(validCostRows, anState.pairA, "服务发起查询");
  const qryB = sumCost(validCostRows, anState.pairB, "模型发起查询") + sumCost(validCostRows, anState.pairB, "服务发起查询");

  const passA = bothPass.length + onlyA.length;
  const passB = bothPass.length + onlyB.length;

  const pairHtml = box(
    "任意两组配对分析器（基于 636 份冻结位置实时计算）",
    `<div class="controls">
      ${formSelect("pair-a", "实验组 A（基线）", groups.map((g) => [g, g + " · " + D.groups[g]]), anState.pairA)}
      ${formSelect("pair-b", "实验组 B（对比）", groups.map((g) => [g, g + " · " + D.groups[g]]), anState.pairB)}
      ${formSelect("pair-suite", "数据集", [["", "全部 106 题"], ...suites.map((s) => [s, s])], anState.pairSuite)}
      ${formSelect("pair-bucket", "交互规模（按 A 组请求数）", [["", "全部规模"], ["short", "轻量 (≤8 次请求)"], ["long", "长程 (>8 次请求)"]], anState.pairBucket)}
    </div>
    <div class="outcome-quad">
      <div class="outcome-card"><span>共同通过</span><strong class="mono">${bothPass.length} 题</strong></div>
      <div class="outcome-card"><span>仅 ${esc(anState.pairA)} 通过（B 退步）</span><strong class="mono" style="color:var(--status-fail);">${onlyA.length} 题</strong></div>
      <div class="outcome-card"><span>仅 ${esc(anState.pairB)} 通过（B 改善）</span><strong class="mono" style="color:var(--status-pass);">${onlyB.length} 题</strong></div>
      <div class="outcome-card"><span>共同失败</span><strong class="mono">${bothFail.length} 题</strong></div>
    </div>
    <div style="margin-top:12px;">
      ${table(
        ["配对指标（有效配对分母）", anState.pairA, anState.pairB, "差值 (B − A)"],
        [
          [`整题通过率 (${pairedRows.length} 题)`, mono(`${passA}/${pairedRows.length} (${pct(passA, pairedRows.length)})`), mono(`${passB}/${pairedRows.length} (${pct(passB, pairedRows.length)})`), pill(`${passB - passA >= 0 ? "+" : ""}${passB - passA} 题`, passB >= passA ? "pass" : "fail")],
          [`模型请求数 (有效成本 ${validCostRows.length}/${pairedRows.length})`, mono(fmt(reqA)), mono(fmt(reqB)), mono(`${reqB - reqA >= 0 ? "+" : ""}${fmt(reqB - reqA)} (${reqA ? (((reqB - reqA) * 100) / reqA).toFixed(1) + "%" : "—"})`)],
          [`客服输入 Token (有效成本 ${validCostRows.length}/${pairedRows.length})`, mono(fmt(inA)), mono(fmt(inB)), mono(`${inB - inA >= 0 ? "+" : ""}${fmt(inB - inA)} (${inA ? (((inB - inA) * 100) / inA).toFixed(1) + "%" : "—"})`)],
          [`总查询次数 (服务+模型)`, mono(fmt(qryA)), mono(fmt(qryB)), mono(`${qryB - qryA >= 0 ? "+" : ""}${fmt(qryB - qryA)}`)]
        ]
      )}
    </div>
    <div class="controls">
      <button type="button" class="ro-btn ro-btn-primary ro-btn-sm" id="pair-go-gain" ${onlyB.length === 0 ? "disabled" : ""}>查看改善题目 (${onlyB.length} 题) →</button>
      <button type="button" class="ro-btn ro-btn-danger ro-btn-sm" id="pair-go-drop" ${onlyA.length === 0 ? "disabled" : ""}>查看退步题目 (${onlyA.length} 题) →</button>
    </div>`
  );

  return `<div class="stack">
    ${box("六组实验开关控制矩阵", table(["组别", "上下文", "多需求与预约", "上下文裁剪", "服务查询", "跨会话记忆", "对照目的"], matrixRows) + details("实收模型与服务规则配置", table(["角色", "模型", "档位", "核验请求"], M.verification.实收模型配置.map((r) => [esc(r.角色), mono(r.模型), mono(r.档位), mono(r.请求)]))))}
    ${box("六组 × 三题集可钻取成绩矩阵（点击任意数字进入对应题目）", clickableMatrix)}
    ${pairHtml}
  </div>`;
}

function renderCostsScatterSvg() {
  const pts = groups.map((g) => {
    const pass = totals(questions, g);
    const rate = (100 * pass) / questions.length;
    const tokM = questions.reduce((acc, q) => acc + (score(q, g).cost.客服输入 || 0), 0) / 1e6;
    return { g, rate, tokM, pass };
  });
  const minX = 11.5,
    maxX = 16.5,
    minY = 48,
    maxY = 70;
  const W = 540,
    H_svg = 210,
    padL = 44,
    padR = 24,
    padT = 20,
    padB = 34;
  const sx = (x) => padL + ((x - minX) / (maxX - minX)) * (W - padL - padR);
  const sy = (y) => H_svg - padB - ((y - minY) / (maxY - minY)) * (H_svg - padT - padB);
  const circles = pts
    .map((p) => {
      const cx = sx(p.tokM).toFixed(1),
        cy = sy(p.rate).toFixed(1);
      const fill = p.g === "G2" ? "#087F6C" : p.g === "G1" ? "#475569" : "#3b5bdb";
      return `<circle cx="${cx}" cy="${cy}" r="${p.g === "G2" ? 7 : 5.5}" fill="${fill}" opacity="0.9"></circle>
        <text x="${Number(cx) + 9}" y="${Number(cy) + 4}" font-size="11.5" font-family="monospace" fill="#172B3A">${p.g} (${p.rate.toFixed(1)}%, ${p.tokM.toFixed(2)}M)</text>`;
    })
    .join("");
  return `<svg class="svg-chart" viewBox="0 0 ${W} ${H_svg}" role="img" aria-label="六组输入 Token 与通过率散点图">
    <line x1="${padL}" y1="${H_svg - padB}" x2="${W - padR}" y2="${H_svg - padB}" stroke="#bacac3" />
    <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${H_svg - padB}" stroke="#bacac3" />
    <text x="${W / 2}" y="${H_svg - 6}" text-anchor="middle" font-size="11" fill="#667d7a">全量 106 题客服输入 Token (Millions)</text>
    <text x="14" y="${H_svg / 2}" text-anchor="middle" transform="rotate(-90 14 ${H_svg / 2})" font-size="11" fill="#667d7a">整题通过率 (%)</text>
    ${circles}
  </svg>`;
}

function renderCostsPanel() {
  const change = (a, b) => "−" + pct(a - b, a);
  const comparisons = ["ECom", "ECom 指定商品资料", "自建客服"]
    .map((s) => {
      const { G3: a, G6: b } = M.aggregate[s];
      const measures = ["客服请求", "客服输入"]
        .map((k) => {
          const base = a.指标合计[k],
            target = b.指标合计[k];
          return `<div>${esc(k)} ${mono(fmt(base) + " → " + fmt(target))} ${pill(change(base, target), "service")}<div class="track"><i class="role-service" style="width:${(100 * target) / base}%"></i></div></div>`;
        })
        .join("");
      return box(s, `<p class="note">G3 → G6 · 计划 ${a.题数} 题，两组有效成本 ${a.有效} 题。</p>${measures}`);
    })
    .join("");
  const totalLat = Number(H.latency[0]),
    bootLat = Number(H.latency[1]),
    genLat = Number(H.latency[2]);
  return `<div class="charts">${comparisons}</div>
    <div class="split" style="margin-top:14px;">
      ${box("效果与成本联合散点图（六组全量）", renderCostsScatterSvg())}
      ${box("查询来源拆解（按题集）", `<div class="controls" style="margin-top:0;">${formSelect("cost-suite", "题集", Object.keys(M.aggregate).map((k) => [k, k]), "ECom")}</div><div id="origin-chart"></div>`)}
    </div>
    ${details("模型角色分账与 54 次模型往返耗时中位数", table(["流水范围", "有用量请求", "输入", "缓存输入", "输出"], Object.entries(M.roleCost).map(([k, v]) => [esc(k), ...["有用量请求", "输入", "缓存输入", "输出"].map((f) => mono(fmt(v[f])))])) + table(["模型往返", "桥接启动", "模型生成", "服务侧写工具执行"], [H.latency.map((v, i) => mono(v + (i === 3 ? " ms" : " s")))]))}`;
}

function renderContextMemoryPanel() {
  const v = M.increment;
  if (!v) return '<p class="note">缺少增量消融数据。</p>';
  const cfgNote = {
    G3: "基础版（Context A 全历史）",
    G5b: "G3 + Context C（关闭编号回补）",
    G5: "G3 + Context C（开启编号回补）",
    G2: "项目最终版（无跨会话记忆）",
    G7p: "G2 + 被动经验目录",
    G7: "G2 + 规则触发主动短卡片"
  };
  const scoreRows = v.业务.map(([cfg, total, nonConf, tau, ecom, custom]) => {
    const rate = (100 * total) / 106;
    return {
      focus: cfg === "G2" || cfg === "G5",
      cells: [
        mono(cfg) + ` <small class="note">${esc(cfgNote[cfg] || "")}</small>`,
        `<div class="ro-bar-wrap"><div class="ro-bar-track"><i class="ro-bar-fill" style="width:${rate.toFixed(1)}%"></i></div><span class="mono">${total}/106 (${rate.toFixed(1)}%)</span></div>`,
        mono(`${nonConf}/87`),
        mono(`${tau}/50`),
        mono(`${ecom}/33`),
        mono(`${custom}/23`)
      ]
    };
  });
  const rp = v.回补配对;
  const leftCard = box(
    "Exp 5 · 编号回补防“失忆重查”",
    `<div class="program-summary">${pill(`G5 68 vs G5b 63 (+${rp.净增})`, "pass")}${pill(`+${rp.救回} 救回 / −${rp.退步} 退步`, "service")}</div>` +
      table(["按 G3 轮数", "G3", "G5b 关回补", "G5 开回补"], v.回补分层.map(([b, c3, c5b, c5]) => [mono(b + " 轮"), mono(c3), mono(c5b), pill(c5, b === "≥7" ? "pass" : "na")])) +
      table(["配置", "总请求", "全量输入", "≥7 轮请求 / 输入", "≥7 轮通过"], v.回补成本.map(([n, ra, ia, rl, il, pl]) => [esc(n), mono(fmt(ra)), mono(fmt(ia)), mono(`${fmt(rl)} / ${fmt(il)}`), pill(pl, n.startsWith("G5 ") ? "pass" : "na")])) +
      `<p class="note">关回补后在早期订单/商品上反复追问，请求反而从 ${mono("1,109 → 1,228")}、输入暴涨 ${mono("+1.19M")}（N07、N27 典型救回）。</p>`
  );
  const rightCard = box(
    "Exp 6 · 主动短卡降 98.2% 经验 Token 与默认关闭",
    `<div class="program-summary">${pill("经验 Token −98.2%", "service")}${pill("被动目录仅 1/106 翻阅", "warn")}${pill("自建 21 → 22/23", "pass")}</div>` +
      table(["配置", "送达", "主动触发", "打开正文", "总输入 Token", "经验材料 Token"], v.经验.map(([cfg, d, tr, op, it, et]) => [mono(cfg), mono(d + "/106"), pill(tr + " 题", tr > 0 ? "service" : "na"), pill(op + " 题", op > 0 ? "warn" : "na"), mono(fmt(it)), cfg === "G2" ? mono("0") : mono(fmt(et))])) +
      table(["同题配对差值", "改善（+）", "退步（−）"], v.配对.map(([l, g, d]) => [mono(l), pill("+" + g, "pass"), pill("−" + d, "fail")])) +
      `<p class="note">强状态机 G2 下跨题泛化仍弱于无记忆（65 vs 70/106），常规服务默认关闭。</p>`
  );
  return (
    table(["配置与策略定位", "全量 106 题通过率", "非冲突 (87)", "τ-bench (50)", "ECom (33)", "自建 (23)"], scoreRows) +
    `<div class="split" style="margin-top:14px;">${leftCard}${rightCard}</div>` +
    details("展开早期 11 月独立专题归档（与 12 月全量口径分开）", `<p class="note">τ-bench 50 题回归 ${H.regression.join(" → ")}；长会话 6/6 试次 C 较 A 减 26.2% 输入 Token；跨会话 99 题配对 ${H.memory[1]}/${H.memory[0]} → ${H.memory[1]}/${H.memory[0]}。</p>`)
  );
}

function renderProgramPanel() {
  const passedProg = M.program.filter((r) => r.状态 === "通过").length;
  const unrunProg = M.program.filter((r) => r.状态 === "未运行").length;
  const program = M.program.map((r) => [
    mono(r.位置) + `<br><small class="note">${esc(programTopics[r.题号] || r.题号)}</small>`,
    esc(r.条件),
    esc(r.配置),
    pill(r.状态, r.状态 === "通过" ? "pass" : r.状态 === "未通过" ? "fail" : "na"),
    Object.entries(r.核验).map(([k, v]) => pill(k + " " + (v ? "✓" : "×"), v ? "pass" : "fail")).join(" ") || '<span class="note">—（未运行留空）</span>'
  ]);
  const sec = M.increment?.安全补验;
  return `<div class="program-summary">${pill(passedProg + " 项原程序通过", "pass")}${pill("N23 4/4 通过", "pass")}${pill("检查器 6/6 检出", "service")}${pill(unrunProg + " 项原 OFF 未运行", "na")}</div>` +
    table(["位置 / 模块", "条件", "配置", "状态", "逐项核验"], program) +
    (sec ? `<div class="split" style="margin-top:14px;">${box("N23 · 记忆安全与冲突撤回（4/4）", table(["检查项", "保护场景", "实测回执", "判定"], sec.N23.map(([id, s, d, ok]) => [mono(id), esc(s), esc(d), verdict(ok ? "通过" : "未通过")])))}${box("Exp 1 · 检查器合成异常检出（6/6）", table(["对应位置", "注入篡改场景", "事实对比"], sec.合成对照.明细.map(([p, e, df]) => [mono(p), esc(e), mono(df)])))}</div>` : "");
}

function classifyFailure(q, g) {
  if (anState.failGroup === "G2" && VERIFIED_FAILURES[q.id]) {
    return { kind: VERIFIED_FAILURES[q.id].category, verified: true, note: VERIFIED_FAILURES[q.id].summary };
  }
  const sc = score(q, g);
  if (Object.hasOwn(M.conflict, q.id)) return { kind: "原始业务规则冲突", verified: false, note: "位于 ECom 19 题政策冲突清单内" };
  const procFail = Object.entries(sc.checks.process || {}).filter(([, v]) => v === "未满足").map(([k]) => k);
  if (procFail.length) return { kind: "授权或过程要求未满足", verified: false, note: "过程核验未满足：" + procFail.join("、") };
  if (sc.counts[0] < sc.counts[1]) return { kind: "存在未完成顾客目标（待人工细查）", verified: false, note: `仅完成 ${sc.counts[0]}/${sc.counts[1]} 项适用目标` };
  return { kind: "待分析状态", verified: false, note: "进入执行追踪或逐题证据核对具体细节" };
}

function renderFailuresPanel() {
  const g = anState.failGroup;
  const failed = questions.filter((q) => !score(q, g).pass);
  const classified = failed.map((q) => ({ q, ...classifyFailure(q, g) }));
  const cats = {};
  for (const item of classified) cats[item.kind] = (cats[item.kind] || 0) + 1;

  const verifiedCards = Object.entries(VERIFIED_FAILURES).map(([id, info]) =>
    box(`${id} · ${info.category}`, `<p>${pill(info.badge, "pass")} ${esc(info.summary)}</p><p class="note">失败位置：${esc(info.spot)}</p><div class="controls" style="margin-bottom:0;"><a class="ro-btn ro-btn-sm ro-btn-primary" href="#trace?case=${encodeURIComponent(id)}&group=${encodeURIComponent(info.group)}">定位执行追踪</a><a class="ro-btn ro-btn-sm" href="#analysis?sub=audit&case=${encodeURIComponent(id)}&group=${encodeURIComponent(info.group)}">查看判分证据</a></div>`)
  ).join("");

  const shown = classified.filter((x) => !anState.failCat || x.kind === anState.failCat);

  return `<div class="controls" style="margin-top:0;">
      ${formSelect("fail-group", "查看失败实验组", groups.map((k) => [k, `${k} · ${D.groups[k]} (${questions.filter((q) => !score(q, k).pass).length} 题失败)`]), g)}
      ${formSelect("fail-cat", "按归因筛选", [["", `全部 (${failed.length} 题)`], ...Object.entries(cats).map(([k, v]) => [k, `${k} (${v})`])], anState.failCat)}
    </div>
    <h3>已核实典型失败归因（已确认依据）</h3>
    <div class="charts" style="margin-bottom:16px;">${verifiedCards}</div>
    <h3>${esc(g)} 全部未通过题目明细（共 ${shown.length} 题 · 明确区分已确认依据与自动信号分类）</h3>
    ${table(
      ["题号", "题集", "归因类别", "依据标识", "目标达成", "说明", "钻取"],
      shown.map(({ q, kind, verified, note }) => {
        const sc = score(q, g);
        return [
          mono(q.id),
          esc(q.suite),
          esc(kind),
          pill(verified ? "已确认依据" : "信号归类 / 待核", verified ? "pass" : "warn"),
          mono(sc.counts[0] + "/" + sc.counts[1]),
          esc(note),
          `<div class="controls" style="margin:0;"><a class="ro-btn ro-btn-sm" href="#trace?case=${encodeURIComponent(q.id)}&group=${g}">追踪</a><a class="ro-btn ro-btn-sm" href="#analysis?sub=audit&case=${encodeURIComponent(q.id)}&group=${g}">证据</a></div>`
        ];
      })
    )}`;
}

function auditEvidence([id, kind, v]) {
  let body;
  if (kind === "顾客原话" || kind === "客服可见答复")
    body = bubble(kind, v, kind === "顾客原话" ? "customer" : "model");
  else if (kind === "顾客交互或环境事件")
    body =
      (v.角色 === "系统事件" ? `<div class="sys-banner">系统事件 · ${esc(v.原话)}</div>` : bubble(v.角色, v.原话, "customer")) +
      bubble("客服", v.答复, "model") +
      draft(v.展示方案) +
      (v.回执 ? details("版本回执", kvList(v.回执)) : "") +
      diffTable(v.本轮账本变更);
  else if (kind.includes("账本") || kind.includes("终态的具体差异"))
    body = Array.isArray(v) ? diffTable(v) : Object.entries(v || {}).map(([k, x]) => details(k, Array.isArray(x) && x.every((r) => Array.isArray(r) && r.length === 3) ? diffTable(x) : kvList(x))).join("");
  else if (kind.includes("工具") || kind === "客服单次交互顺序" || kind === "服务实际事件") {
    const role = v?.调用者 === "user" || v?.stage === "用户确认" ? "customer" : kind.includes("回执") || v?.origin === "服务预算内查询" ? "service" : "model";
    body = pill(role === "customer" ? "顾客" : role === "service" ? "服务端" : "模型", role) + details(v?.工具 || v?.tool || v?.stage || kind, kvList(v));
  } else body = kvList(v);
  return `<article class="box"><h4>${mono(id)} · ${esc(kind)}</h4>${body}${raw(v)}</article>`;
}

function renderAuditPanel() {
  const validSuites = ["τ-bench", "ECom", "自建客服"];
  const quickNames = ["全部 106 题", "G2 胜 G1", "G1 胜 G2", "G4 ≠ G3", "G6 ≠ G3", "ECom 冲突题", "含人工裁定"];
  const byDecision = (q) => groups.some((g) => Object.hasOwn(D.decisions, `${q.id}-${g}-R1`));
  const pass = (q, g) => score(q, g).pass;
  const rules = [
    () => true,
    (q) => pass(q, "G2") && !pass(q, "G1"),
    (q) => pass(q, "G1") && !pass(q, "G2"),
    (q) => pass(q, "G4") !== pass(q, "G3"),
    (q) => pass(q, "G6") !== pass(q, "G3"),
    (q) => Object.hasOwn(M.conflict, q.id),
    byDecision
  ];
  const group = ctx.group;
  const id = qs.has(ctx.caseId) ? ctx.caseId : "N13";

  const rows = questions.filter((q) => {
    if (!q.id.toLowerCase().includes(anState.auditQuery.toLowerCase())) return false;
    if (anState.auditSuite && q.suite !== anState.auditSuite) return false;
    if (anState.auditOutcome && score(q, group).versions[4] !== anState.auditOutcome) return false;
    if (anState.auditPassFilter && !pass(q, group)) return false;
    if (anState.auditPairFilter === "Aonly" && !(pass(q, anState.pairA) && !pass(q, anState.pairB))) return false;
    if (anState.auditPairFilter === "Bonly" && !(!pass(q, anState.pairA) && pass(q, anState.pairB))) return false;
    if (anState.auditPairFilter && anState.auditPairBucket) {
      const req = score(q, anState.pairA).cost.客服请求 || 0;
      if (anState.auditPairBucket === "short" && req > 8) return false;
      if (anState.auditPairBucket === "long" && req <= 8) return false;
    }
    if (!rules[anState.auditQuick](q)) return false;
    if (anState.auditStage > 0 && !groups.some((g) => score(q, g).versions[anState.auditStage] !== score(q, g).versions[anState.auditStage - 1])) return false;
    return true;
  });
  const activeId = rows.some((q) => q.id === id) ? id : rows[0]?.id;
  if (activeId) ctx.caseId = activeId;

  const bucketText = anState.auditPairBucket === "short" ? " · 轻量 (≤8 次请求)" : anState.auditPairBucket === "long" ? " · 长程 (>8 次请求)" : "";
  const pairNotice = anState.auditPairFilter
    ? `<div class="controls">${pill(`当前联动配对过滤：${anState.auditPairFilter === "Bonly" ? anState.pairB + " 胜 " + anState.pairA : anState.pairA + " 胜 " + anState.pairB}${bucketText}`, "service")}<button type="button" class="ro-btn ro-btn-sm" id="audit-clear-pair">清除配对过滤</button></div>`
    : "";

  const matrixHtml = `<div id="quick" class="ro-quick-filters">${segment("快捷筛选", quickNames, anState.auditQuick)}</div>
    ${pairNotice}
    <div class="controls">
      <label>题号 <input id="audit-query" type="search" value="${esc(anState.auditQuery)}" placeholder="N13 / tau-32"></label>
      ${formSelect("audit-suite", "题集", [["", "全部"], ...validSuites.map((k) => [k, k])], anState.auditSuite)}
      ${formSelect("audit-group", "主组", groups.map((g) => [g, g + " · " + D.groups[g]]), group)}
      ${formSelect("audit-outcome", "终评", [["", "全部"], ...D.verdicts.map((k) => [k, k])], anState.auditOutcome)}
      ${formSelect("audit-stage", "评分变化", [["-1", "全部"], ...stages.map((s, i) => [String(i), i ? s + "改判" : "冻结原分"])], String(anState.auditStage))}
    </div>
    <p class="note">${mono(rows.length + " / " + questions.length)} 题 · 点击任意格查看对应位置</p>
    <div class="audit-list">${table(
      ["题号", ...groups],
      rows.map((q) => [
        mono(q.id),
        ...groups.map((g) => {
          const s = score(q, g),
            v = s.versions[4],
            cls = { 通过: "pass", 未通过: "fail", 证据不足: "warn" }[v] || "na";
          return `<button type="button" class="matrix-btn is-${cls}" aria-pressed="${q.id === activeId && g === group}" data-aud-id="${q.id}" data-aud-g="${g}">${esc(v)} ${mono(s.counts[0] + "/" + s.counts[1])}</button>`;
        })
      ])
    )}</div>
    <div id="audit-detail" style="margin-top:16px;"></div>`;
  return matrixHtml;
}

views.analysis = async () => {
  if (params.has("sub")) anState.sub = params.get("sub");
  if (params.has("suite")) anState.auditSuite = params.get("suite");
  if (params.has("stage")) anState.auditStage = Number(params.get("stage"));

  const n = questions.length,
    g1 = totals(questions, "G1"),
    g2 = totals(questions, "G2");

  const kpiTop = `<div class="ro-kpi-grid">
    <div class="ro-kpi-card"><div class="ro-kpi-head">参评题目</div><div class="ro-kpi-value mono">${n}</div><div class="ro-kpi-foot">τ² 50 + ECom 33 + 自建 23</div></div>
    <div class="ro-kpi-card"><div class="ro-kpi-head">冻结答卷</div><div class="ro-kpi-value mono">${n * groups.length}</div><div class="ro-kpi-foot">同题同模型 6 组全量配对</div></div>
    <div class="ro-kpi-card"><div class="ro-kpi-head">G2 通过率</div><div class="ro-kpi-value mono">${pct(g2, n)}</div><div class="ro-kpi-foot">${g2}/${n} 整题通过（非冲突 66/87）</div></div>
    <div class="ro-kpi-card"><div class="ro-kpi-head">相比 G1 净提升</div><div class="ro-kpi-value mono">+${(((g2 - g1) * 100) / n).toFixed(1)} pp</div><div class="ro-kpi-foot">净增 +${g2 - g1} 题（改善 24 · 退步 8）</div></div>
  </div>`;

  const subDefs = [
    ["overview", "实验总览"],
    ["ablation", "六组消融"],
    ["costs", "调用成本"],
    ["context", "上下文与记忆"],
    ["program", "工程验收"],
    ["failures", "失败分析"],
    ["audit", "逐题评分"]
  ];
  const subBar = `<div class="subnav-pills">${subDefs
    .map(([k, label]) => `<button type="button" data-an-sub="${k}" aria-pressed="${anState.sub === k}">${esc(label)}</button>`)
    .join("")}</div>`;

  let inner = "";
  if (anState.sub === "overview") inner = renderAnalysisOverview();
  else if (anState.sub === "ablation") inner = renderAblationPanel();
  else if (anState.sub === "costs") inner = renderCostsPanel();
  else if (anState.sub === "context") inner = renderContextMemoryPanel();
  else if (anState.sub === "program") inner = renderProgramPanel();
  else if (anState.sub === "failures") inner = renderFailuresPanel();
  else inner = renderAuditPanel();

  main.innerHTML =
    taskContextBar("audit") +
    kpiTop +
    panel(
      "实验指标与对比分析",
      "从六组全量结论出发，支持任意两组配对、调用成本权衡、上下文/记忆消融、失败定位与逐题原始证据核查。",
      subBar + `<div id="an-body" style="margin-top:14px;">${inner}</div>`
    );

  bindTaskContextBar();
  main.querySelectorAll("[data-an-sub]").forEach((btn) => {
    btn.onclick = () => {
      anState.sub = btn.dataset.anSub;
      setUrlParams({ sub: anState.sub, suite: "", stage: "" });
      views.analysis();
    };
  });

  bindSegment("分母", (i) => {
    anState.omitConflict = Boolean(i);
    views.analysis();
  });

  main.querySelectorAll("[data-drill-suite]").forEach((btn) => {
    btn.onclick = () => {
      anState.sub = "audit";
      anState.auditSuite = btn.dataset.drillSuite;
      ctx.group = btn.dataset.drillGroup || "G2";
      anState.auditPassFilter = btn.dataset.drillPass === "1";
      anState.auditPairFilter = "";
      anState.auditPairBucket = "";
      setUrlParams({ sub: "audit", suite: anState.auditSuite, group: ctx.group });
      views.analysis();
    };
  });
  main.querySelectorAll("[data-drill-stage]").forEach((btn) => {
    btn.onclick = () => {
      anState.sub = "audit";
      anState.auditStage = Number(btn.dataset.drillStage);
      anState.auditPairFilter = "";
      anState.auditPairBucket = "";
      setUrlParams({ sub: "audit", stage: anState.auditStage });
      views.analysis();
    };
  });

  // 消融配对绑定
  for (const [selId, key] of [
    ["#pair-a", "pairA"],
    ["#pair-b", "pairB"],
    ["#pair-suite", "pairSuite"],
    ["#pair-bucket", "pairBucket"]
  ]) {
    const el = main.querySelector(selId);
    if (el) el.onchange = (e) => { anState[key] = e.target.value; views.analysis(); };
  }
  const goGain = main.querySelector("#pair-go-gain");
  if (goGain) goGain.onclick = () => {
    anState.sub = "audit";
    anState.auditPairFilter = "Bonly";
    anState.auditPairBucket = anState.pairBucket;
    anState.auditSuite = anState.pairSuite;
    anState.auditQuick = 0;
    anState.auditOutcome = "";
    anState.auditStage = -1;
    anState.auditPassFilter = false;
    ctx.group = anState.pairB;
    setUrlParams({ sub: "audit", suite: anState.auditSuite, group: ctx.group });
    views.analysis();
  };
  const goDrop = main.querySelector("#pair-go-drop");
  if (goDrop) goDrop.onclick = () => {
    anState.sub = "audit";
    anState.auditPairFilter = "Aonly";
    anState.auditPairBucket = anState.pairBucket;
    anState.auditSuite = anState.pairSuite;
    anState.auditQuick = 0;
    anState.auditOutcome = "";
    anState.auditStage = -1;
    anState.auditPassFilter = false;
    ctx.group = anState.pairA;
    setUrlParams({ sub: "audit", suite: anState.auditSuite, group: ctx.group });
    views.analysis();
  };

  // 成本来源表
  const costSel = main.querySelector("#cost-suite");
  if (costSel) {
    const drawOrigins = () => {
      const suite = costSel.value;
      main.querySelector("#origin-chart").innerHTML = table(
        ["组别", "服务 / 模型 查询占比", "开场 + 后续", "模型查询", "有效 / 计划"],
        groups.map((g) => {
          const v = M.aggregate[suite][g],
            x = v.指标合计,
            s = x.服务发起查询 || 0,
            m = x.模型发起查询 || 0,
            all = s + m || 1;
          return {
            focus: g === "G2" || g === "G6",
            cells: [
              mono(g),
              `<div class="track"><i class="role-service" style="width:${(100 * s) / all}%"></i><i class="role-model" style="width:${(100 * m) / all}%"></i></div>`,
              pill(`${x.服务开场查询 || 0} + ${x.服务后续查询 || 0} = ${s}`, "service"),
              pill(m, "model"),
              mono(v.有效 + "/" + v.题数)
            ]
          };
        })
      );
    };
    costSel.onchange = drawOrigins;
    drawOrigins();
  }

  // 失败筛选绑定
  const fgSel = main.querySelector("#fail-group");
  if (fgSel) fgSel.onchange = (e) => { anState.failGroup = e.target.value; anState.failCat = ""; views.analysis(); };
  const fcSel = main.querySelector("#fail-cat");
  if (fcSel) fcSel.onchange = (e) => { anState.failCat = e.target.value; views.analysis(); };

  // 逐题评分绑定
  if (anState.sub === "audit") {
    bindSegment("快捷筛选", (i) => { anState.auditQuick = i; anState.auditPassFilter = false; views.analysis(); });
    const clrPair = main.querySelector("#audit-clear-pair");
    if (clrPair) clrPair.onclick = () => { anState.auditPairFilter = ""; anState.auditPairBucket = ""; views.analysis(); };
    const qInp = main.querySelector("#audit-query");
    if (qInp) {
      qInp.oninput = (e) => {
        const pos = e.target.selectionStart ?? e.target.value.length;
        anState.auditQuery = e.target.value;
        views.analysis();
        const nextInp = main.querySelector("#audit-query");
        if (nextInp) {
          nextInp.focus();
          try { nextInp.setSelectionRange(pos, pos); } catch {}
        }
      };
    }
    const sSel = main.querySelector("#audit-suite");
    if (sSel) sSel.onchange = (e) => { anState.auditSuite = e.target.value; views.analysis(); };
    const gSel = main.querySelector("#audit-group");
    if (gSel) gSel.onchange = (e) => { ctx.group = e.target.value; if (anState.auditOther === ctx.group) anState.auditOther = ""; views.analysis(); };
    const oSel = main.querySelector("#audit-outcome");
    if (oSel) oSel.onchange = (e) => { anState.auditOutcome = e.target.value; views.analysis(); };
    const stSel = main.querySelector("#audit-stage");
    if (stSel) stSel.onchange = (e) => { anState.auditStage = Number(e.target.value); views.analysis(); };

    main.querySelectorAll("[data-aud-g]").forEach((b) => {
      b.onclick = () => {
        ctx.caseId = b.dataset.audId;
        ctx.group = b.dataset.audG;
        if (anState.auditOther === ctx.group) anState.auditOther = "";
        views.analysis();
      };
    });

    // 加载当前题目与组别的详细评分证据
    const detailEl = main.querySelector("#audit-detail");
    const q = qs.get(ctx.caseId);
    if (detailEl && q) {
      const g = ctx.group;
      const other = anState.auditOther;
      const gs = other ? [g, other] : [g];
      detailEl.innerHTML = box(
        `${q.id} · ${q.suite} · 逐题评分证据`,
        `<div class="controls">
          ${formSelect("aud-other", "对比组", [["", "关闭"], ...groups.filter((k) => k !== g).map((k) => [k, k + " · " + D.groups[k]])], other)}
          <button type="button" class="ro-btn ro-btn-sm" id="aud-cmp-g12">对比 G1 vs G2</button>
          <a class="ro-btn ro-btn-sm ro-btn-primary" href="#trace?case=${encodeURIComponent(q.id)}&group=${encodeURIComponent(g)}">在执行追踪中打开</a>
          <a class="ro-btn ro-btn-sm" href="#experience?case=${encodeURIComponent(q.id)}&group=${encodeURIComponent(g)}">在顾客体验中打开</a>
        </div><div id="aud-records">读取证据中…</div>`
      );
      detailEl.querySelector("#aud-other").onchange = (e) => { anState.auditOther = e.target.value; views.analysis(); };
      detailEl.querySelector("#aud-cmp-g12").onclick = () => { ctx.group = "G2"; anState.auditOther = "G1"; views.analysis(); };

      let data = {};
      if (D.local) {
        try {
          data = await chunk(q.suite);
          if (!detailEl.isConnected) return;
        } catch (e) {
          detailEl.querySelector("#aud-records").textContent = e.message;
          return;
        }
      }
      const recHost = detailEl.querySelector("#aud-records");
      recHost.className = other ? "split" : "stack";
      recHost.innerHTML = gs
        .map((gk) => {
          const rec = data[`${q.id}-${gk}-R1`];
          const sc = score(q, gk);
          const alt = other ? score(q, gk === g ? other : g) : null;
          const decision = D.decisions[`${q.id}-${gk}-R1`];
          let html = box(
            `${gk} · ${D.groups[gk]}`,
            `<p>${verdict(sc.versions[4])} ${mono(sc.counts[0] + "/" + sc.counts[1])} 目标</p>` +
              table(["评分阶段", "结论"], stages.map((st, idx) => [esc(st), verdict(sc.versions[idx])])) +
              details("位置成本明细", kvList(sc.cost))
          );
          for (const key of ["goals", "process"]) {
            const items = sc.checks[key],
              altItems = alt?.checks[key] || {};
            const ids = new Set([...Object.keys(items), ...Object.keys(altItems)]);
            html += box(
              key === "goals" ? "顾客目标" : "授权与过程",
              table(
                ["条款", "判定", "依据"],
                Array.from(ids, (k) => {
                  const delta = alt && items[k] !== altItems[k];
                  const goal = rec?.goals.find((v) => v.id === k);
                  const proc = rec?.process[k];
                  return [
                    mono(k),
                    `<span class="${delta ? "different" : ""}">${verdict(items[k] ?? "无此项")}${delta ? " · 差异" : ""}</span>`,
                    goal ? esc(goal.text) + `<p>${esc(goal.reason)}</p>` + (goal.refs || []).map((r) => `<button type="button" class="ro-btn ro-btn-sm mono" data-ev-ref="${esc(r)}" data-ev-g="${gk}">${esc(r)}</button>`).join(" ") : proc ? esc(proc[1]) : D.local ? "—" : "公开脱敏"
                  ];
                })
              )
            );
          }
          if (decision) {
            html += box("人工终评 · " + decision.归因, `<p>${verdict(decision.原整题)} → ${verdict(decision.整题)}</p><p>${esc(decision.依据)}</p><p class="mono">${esc(decision.引用.join("、"))}</p>`);
          }
          if (rec) {
            const curEvMode = anState.evMode[gk] ?? 0;
            html += details("原始核验", kvList(rec.checks)) +
              box("冻结证据检视", `<div class="controls">${segment("证据模式-" + gk, ["关键对话与账本速览", "按编号单条查看"], curEvMode)}</div><div id="ev-single-${gk}" ${curEvMode === 1 ? "" : "hidden"}><label>证据编号 <select data-ev-sel="${gk}">${rec.evidence.map(([ref, k]) => `<option value="${esc(ref)}">${esc(ref + " · " + k)}</option>`).join("")}</select></label></div><div id="ev-box-${gk}" class="stack"></div>`);
          }
          return `<section class="stack">${html}</section>`;
        })
        .join("");

      const keyKinds = new Set(["顾客原话", "客服可见答复", "顾客交互或环境事件", "实际发生的账本变更", "与参考终态的具体差异", "确定性终态比对"]);
      const drawEv = (gk, ref) => {
        const rec = data[`${q.id}-${gk}-R1`];
        if (!rec) return;
        const boxEl = recHost.querySelector("#ev-box-" + gk);
        const single = recHost.querySelector("#ev-single-" + gk);
        const mv = anState.evMode[gk] ?? 0;
        single.hidden = mv !== 1;
        if (mv === 0) {
          const picked = rec.evidence.filter((e) => keyKinds.has(e[1]));
          boxEl.innerHTML = (picked.length ? picked : rec.evidence).map(auditEvidence).join("");
        } else {
          const sel = recHost.querySelector(`[data-ev-sel="${gk}"]`);
          const targetRef = ref || sel.value;
          sel.value = targetRef;
          const item = rec.evidence.find((e) => e[0] === targetRef) || rec.evidence[0];
          if (item) boxEl.innerHTML = auditEvidence(item);
        }
      };
      gs.forEach((gk) => {
        if (!data[`${q.id}-${gk}-R1`]) return;
        drawEv(gk);
        bindSegment("证据模式-" + gk, (idx) => {
          anState.evMode[gk] = idx;
          recHost.querySelectorAll(`[data-choice="证据模式-${gk}"]`).forEach((btn, i) => btn.setAttribute("aria-pressed", String(i === idx)));
          drawEv(gk);
        });
        const sel = recHost.querySelector(`[data-ev-sel="${gk}"]`);
        if (sel) sel.onchange = () => drawEv(gk, sel.value);
      });
      recHost.querySelectorAll("[data-ev-ref]").forEach((b) => {
        b.onclick = () => {
          const gk = b.dataset.evG;
          anState.evMode[gk] = 1;
          recHost.querySelectorAll(`[data-choice="证据模式-${gk}"]`).forEach((btn, i) => btn.setAttribute("aria-pressed", String(i === 1)));
          drawEv(gk, b.dataset.evRef);
        };
      });
    }
  }
};
