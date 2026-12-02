let omitConflict = false;
const fmt = (n) => Number(n).toLocaleString("zh-CN");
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

function suiteChart(suite, rows) {
  const n = rows.length;
  const bars = groups
    .map((g) => {
      const count = totals(rows, g);
      const color = g === "G1" ? "#8b9e9a" : g === "G2" ? "var(--brand)" : "#5b948a";
      return `<a class="suite-bar-btn" style="text-decoration:none;color:inherit;" href="#audit?suite=${encodeURIComponent(suite)}&group=${g}" title="点击跳转至逐题复核查看 ${esc(suite)} ${g}"><strong class="mono">${g}</strong><span class="suite-bar-track"><i class="suite-bar-fill" style="width:${(100 * count) / n}%;background:${color};"></i></span><span class="mono">${count}/${n} · ${pct(count, n)}</span></a>`;
    })
    .join("");
  return box(suite + `（${n} 题）`, `<div class="suite-bars">${bars}</div>`);
}

function scoreBoard() {
  const rows = questions.filter((q) => !omitConflict || !Object.hasOwn(M.conflict, q.id));
  const split = ["τ-bench", "ECom", "自建客服"]
    .map((s) =>
      suiteChart(
        s,
        rows.filter((q) => q.suite === s)
      )
    )
    .join("");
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
        mono(sc.filter((s) => s.versions[4] === "证据不足").length),
        mono(sc.reduce((a, s) => a + s.counts[0], 0) + "/" + sc.reduce((a, s) => a + s.counts[1], 0))
      ]
    };
  });
  const totalPositions = questions.length * groups.length;
  const funnel = stages
    .map((s, i) => {
      const count = M.stages[i];
      const diff = i === 0 ? null : count - M.stages[i - 1];
      const badge =
        diff === null
          ? pill("冻结基线", "na")
          : pill((diff >= 0 ? "+" : "") + diff, diff > 0 ? "pass" : diff < 0 ? "warn" : "na");
      return `<a class="funnel-card" href="#audit?stage=${i}"><div style="display:flex;justify-content:space-between;align-items:center;gap:6px;"><span class="note">${esc(s)}</span>${badge}</div><strong class="mono">${count} / ${totalPositions}</strong><span class="mono">${pct(count, totalPositions)}</span><small class="note">${esc(stageNotes[i])}</small></a>`;
    })
    .join("");
  const legend = `<div class="suite-legend"><span><i class="legend-dot" style="background:#8b9e9a;"></i>G1 原生基线</span><span><i class="legend-dot" style="background:var(--brand);"></i>G2 项目最终版</span><span><i class="legend-dot" style="background:#5b948a;"></i>G3–G6 模块对照</span><span class="note">（点击任意题集柱条直接钻取至逐题复核）</span></div>`;
  return `${segment("分母", ["全量 106 题", "剔除 19 道政策冲突题"], Number(omitConflict))}${table(["组别", "整题通过", "通过率", "相对 G1 (Δ)", "未通过", "证据不足", "完成 / 适用目标"], summary)}${legend}<div class="charts">${split}</div>${details(
    "查看 ECom 19 题书面政策与参考动作冲突清单",
    table(
      ["题号", "与书面清单冲突的参考动作"],
      Object.entries(M.conflict).map(([id, v]) => [
        mono(id),
        esc(
          Object.entries(v)
            .map(([k, l]) => k + " · " + l)
            .join("、")
        )
      ])
    )
  )}<h3>五版评分演进（同批 636 份冻结答卷）</h3><p class="note">点击任意版本卡片，在逐题复核中查看相对上一阶段发生改判的题目。</p><div class="funnel-grid">${funnel}</div>`;
}

function costsPanel() {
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
      return box(
        s,
        `<p class="note">G3 → G6 · 计划 ${a.题数} 题，两组成本各计 ${a.有效} 个冻结有效位置。</p>${measures}`
      );
    })
    .join("");
  const totalLat = Number(H.latency[0]),
    bootLat = Number(H.latency[1]),
    genLat = Number(H.latency[2]);
  return `<div class="charts">${comparisons}</div><div class="controls">${formSelect(
    "cost-suite",
    "查询归属",
    Object.keys(M.aggregate).map((k) => [k, k]),
    "ECom"
  )}</div><div id="origin-chart"></div>${details(
    "模型角色分账",
    table(
      ["流水范围", "有用量请求", "输入", "缓存输入", "输出"],
      Object.entries(M.roleCost).map(([k, v]) => [
        esc(k),
        ...["有用量请求", "输入", "缓存输入", "输出"].map((f) => mono(fmt(v[f])))
      ])
    )
  )}<h3>服务验证 · 54 次模型往返，各阶段独立取中位数</h3>${table(["模型往返", "桥接启动", "模型生成", "服务侧业务工具执行"], [H.latency.map((v, i) => mono(v + (i === 3 ? " ms" : " s")))])}<div class="track" title="桥接启动与生成的相对耗时"><i class="role-service" style="width:${(100 * bootLat) / totalLat}%"></i><i class="role-model" style="width:${(100 * genLat) / totalLat}%"></i></div><div class="latency-legend"><span><i class="legend-dot" style="background:var(--role-model);"></i>模型生成 ${mono(genLat + "s (" + pct(genLat, totalLat) + ")")}</span><span><i class="legend-dot" style="background:var(--role-service);"></i>桥接启动 ${mono(bootLat + "s (" + pct(bootLat, totalLat) + ")")}</span><span class="note">服务侧写工具执行仅 ${mono(H.latency[3] + "ms (<0.01%)")}，工程开销几乎为零</span></div>`;
}

function origins() {
  const suite = document.querySelector("#cost-suite").value;
  document.querySelector("#origin-chart").innerHTML = table(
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
}

function historyCards() {
  const [n, p, c, o] = H.memory;
  return `<div class="cards">${box("τ-bench · 50 题冻结回归", `<p class="mono">${H.regression.map((v) => v + "/50").join(" → ")}</p><p>原生 → 简历旧完整版 → 冻结完整版。相对原生改善 ${H.improved}、退化 ${H.declined}、持平 ${50 - H.improved - H.declined}。</p><small>零售50题冻结结果.md · ${H.commit} · 首次有效官方评分；${H.regressionModel}。</small>`)}${box(
    "长会话 · A/B/C 输入预算",
    table(
      ["策略", "成功 / 试次", "输入 Token"],
      H.modes.map((r) => r.map(mono))
    ) +
      `<p>2 题各 3 次，C 较 A 减少 ${fmt(Number(H.modes[0][2].replaceAll(",", "")) - Number(H.modes[2][2].replaceAll(",", "")))} 个输入 Token（-26.2%）。六组短题集业务第二版 G5/G3 同过 ${M.paired[0]} 题，G5 多用 ${fmt(M.paired[1])} 个输入 Token。按本批终评重选，两组共同通过 ${questions.filter((q) => score(q, "G3").pass && score(q, "G5").pass).length} 题。</p><small>服务验证报告.md · 11 月 10 日 · ${esc(H.serviceModel)} medium</small>`
  )}${box("执行门禁 · 20 账户 × 5 场景", `<p>${mono(H.gates[0])} 违规执行 · ${mono(H.gates[1])} 合法误拦。${H.concurrency[0]} 路并发仅入账一次，历史写回放 ${mono(H.compatibility)} 一致。</p><p>政策检索独立 5 题，Top-3 命中 ${H.policy[0]}，回答引用 ${H.policy[1]}。</p><small>服务验证报告.md · 确定性执行及独立问答专项</small>`)}${box(
    "跨会话经验 · 99 题配对",
    table(
      ["题集", "关闭", "开启"],
      H.memorySuites.map((r) => r.map(esc))
    ) +
      `<p>${p}/${n} → ${p}/${n}。目录送达 ${c} 次，正文实读 ${o} 次，常规服务默认关闭。</p><small>跨会话记忆实验归档.md · 客服 gpt-6.2-sol medium，建库 gpt-6.2-astra low</small>`
  )}</div>`;
}

function matrixPill(val) {
  if (val === "C") return pill("C", "model");
  if (val === "开" || val.startsWith("开")) return pill(val, "pass");
  if (val === "关" || val.startsWith("关") || val === "A" || val === "原生") return pill(val, "na");
  return esc(val);
}

function memoryExperiment() {
  const v = M.increment;
  const scores = table(["配置","全量（106）","非冲突（87）","τ-bench（50）","ECom（33）","自建（23）"],
    v.业务.map(row => row.map(esc)));
  const turns = table(["按 G3 顾客轮数配对","G3","G5b 关闭回补","G5 开启回补"],v.回补分层.map(row=>row.map(esc)));
  const inputs = table(["配置","实际送达题数","主动触发题数","打开正文题数","客服输入 token","经验材料 token"],
    v.经验.map(row=>row.map(esc)));
  const pairs = table(["前组减后组","由未通过变为通过","由通过变为未通过"],
    v.配对.map(row=>row.map(esc)));
  return panel("上下文回补与跨会话经验","同一批 106 题，每种配置每题一次。G2、G3、G5 复用冻结记录。其他组按相同业务规则重新评定。",
    scores + "<h3>编号回补</h3>" + turns + "<h3>跨会话经验</h3>" + inputs +
    "<p>实际送达指被动目录或主动短卡进入了客服请求。经验材料按 o200k_base 分词，客服输入取自真实回包。</p>" + pairs +
    "<h3>N23 离线检查</h3><p>契约过期停用、经验冲突撤回、本单授权优先、含敏感字段的整批更新回滚，四项均通过。原程序表另列 17/23，六项合成对照单列。</p>", "increment");
}

views.metrics = () => {
  const passedProg = M.program.filter((r) => r.状态 === "通过").length;
  const failedProg = M.program.filter((r) => r.状态 === "未通过").length;
  const unrunProg = M.program.filter((r) => r.状态 === "未运行").length;
  const program = M.program.map((r) => [
    mono(r.位置) + `<br><small class="note">${esc(programTopics[r.题号] || r.题号)}</small>`,
    esc(r.条件),
    esc(r.配置),
    pill(r.状态, r.状态 === "通过" ? "pass" : r.状态 === "未通过" ? "fail" : "na"),
    Object.entries(r.核验)
      .map(([k, v]) => pill(k + " " + (v ? "✓" : "×"), v ? "pass" : "fail"))
      .join(" ") || '<span class="note">—（未运行留空）</span>'
  ]);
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
  main.innerHTML = `<div class="route-head"><div><p class="ro-eyebrow">冻结批次 · 2026-12-01</p><h1>实验与指标</h1></div>${pill(D.date + " 终评", "service")}</div>${panel(
    "六组消融设计",
    "同题、同模型、同业务事实。G2 为最终版，G4、G5、G6 分别与 G3 配对。",
    table(
      ["组别", "上下文", "多需求与预约", "上下文裁剪", "服务查询", "跨会话记忆", "对照目的"],
      matrixRows
    ) +
      `<p style="margin-top:10px;">${questions.length} 题 × ${groups.length} 组，峰值 ${D.peak} 题。三角色输入隔离，独立复核 ${M.reviewed} 个位置，仲裁 ${M.arbitration} 个位置，人工裁定 ${Object.keys(D.decisions).length} 个位置。</p>${details(
        "实收模型与服务覆盖规则",
        table(
          ["角色", "模型", "档位", "核验请求"],
          M.verification.实收模型配置.map((r) => [esc(r.角色), mono(r.模型), mono(r.档位), mono(r.请求)])
        ) +
          `<p>${esc(M.verification.覆盖.开场.join("、"))}</p>` +
          table(
            ["同轮工具", "匹配规则"],
            M.verification.覆盖.同轮产品问题.map((r) => [mono(r.工具), esc(r.匹配规则)])
          )
      )}`
  )}${panel("整题终评与题集拆分", "12 月 2 日业务终评，整题按目标、授权及过程共同判定。", '<div id="score-board"></div>', "scores")}${memoryExperiment()}${panel("服务组织查询的成本", "12 月 1 日冻结成本，比较 G3 与 G6 的客服模型请求和输入 Token。", costsPanel(), "costs")}${panel("工程可靠性程序验收", "独立 23 个程序位置，未运行如实保留在表内。", `<div class="program-summary">${pill(passedProg + " 项通过", "pass")}${pill(failedProg + " 项失败", failedProg ? "fail" : "na")}${pill(unrunProg + " 项隔离对照未运行", "na")}</div>` + table(["位置 / 模块", "条件", "配置", "状态", "逐项核验"], program), "program")}${panel("简历指标溯源", "独立批次、样本与评分方式见各卡片。", historyCards(), "history")}`;
  function draw() {
    document.querySelector("#score-board").innerHTML = scoreBoard();
    bindSegment("分母", (i) => {
      omitConflict = !!i;
      draw();
    });
  }
  draw();
  origins();
  document.querySelector("#cost-suite").onchange = origins;
};
