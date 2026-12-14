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
  if (!v) return "";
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

  const rp = v.回补配对 || { 净增: 5, 救回: 10, 退步: 5, 触发回补题数: 56, 救回中触发回补: 9, 典型长前缀: ["N07", "N27"] };
  const turnRows = v.回补分层.map(([bucket, c3, c5b, c5]) => [
    mono(bucket + " 轮"),
    mono(c3),
    mono(c5b),
    pill(c5, bucket === "≥7" ? "pass" : "na")
  ]);
  const costRows = (v.回补成本 || []).map(([name, reqAll, inAll, reqLong, inLong, passLong]) => {
    const maxIn = 13432430;
    const isGood = name.startsWith("G5 ");
    const barCls = isGood ? "role-service" : "role-model";
    return {
      focus: isGood,
      cells: [
        esc(name),
        mono(fmt(reqAll)),
        `${mono(fmt(inAll))}<div class="track"><i class="${barCls}" style="width:${((100 * inAll) / maxIn).toFixed(1)}%"></i></div>`,
        mono(`${fmt(reqLong)} 次 / ${fmt(inLong)}`),
        pill(passLong, isGood ? "pass" : "na")
      ]
    };
  });

  const [, g7pExp, g7Exp] = v.经验;
  const expMax = Math.max(g7pExp[5], 1);
  const expRows = v.经验.map(([cfg, deliv, trig, opened, inTok, expTok]) => ({
    focus: cfg === "G7",
    cells: [
      mono(cfg),
      mono(`${deliv}/106`),
      pill(`${trig} 题`, trig > 0 ? "service" : "na"),
      pill(`${opened} 题`, opened > 0 ? "warn" : "na"),
      mono(fmt(inTok)),
      cfg === "G2"
        ? mono("0")
        : `${mono(fmt(expTok))} ${cfg === "G7" ? pill("−98.2%", "service") : pill("目录冗余", "warn")}<div class="track"><i class="${cfg === "G7" ? "role-service" : "role-model"}" style="width:${Math.max(2, (100 * expTok) / expMax).toFixed(1)}%"></i></div>`
    ]
  }));
  const pairRows = v.配对.map(([label, gain, drop]) => [
    mono(label),
    pill("+" + gain, gain > 0 ? "pass" : "na"),
    pill("−" + drop, drop > 0 ? "fail" : "na")
  ]);

  const leftCard = box(
    "Exp 5 · 保留近三轮，比较编号回补开关",
    `<div class="program-summary">${pill(`G5 68 vs G5b 63 (+${rp.净增})`, "pass")}${pill(`+${rp.救回} 救回 / −${rp.退步} 退步`, "service")}${pill(`${rp.救回中触发回补}/${rp.救回} 救回真实触发回补`, "model")}</div>` +
      table(["按 G3 轮数", "G3", "G5b 关回补", "G5 开回补"], turnRows) +
      table(["配置", "总请求", "全量输入 Token", "≥7 轮请求 / 输入", "≥7 轮通过"], costRows) +
      `<p class="note">关闭回补后，客服请求数变化为 ${mono("1,109 → 1,228")}，输入变化为 ${mono("+1.19M")}（${mono("N07")}、${mono("N27")} 呈现 G3 通过 → G5b 失败 → G5 救回）；≥7 轮长对话开启回补较全历史 G3 省输入 ${mono("10.0%")}（${mono("6.58M vs 7.32M")}）。</p>`
  );
  const rightCard = box(
    "Exp 6 · 主动短卡降 98.2% 经验 Token 与诚实负结果",
    `<div class="program-summary">${pill("经验 Token −98.2%", "service")}${pill("被动目录仅 1/106 翻阅", "warn")}${pill("自建 21 → 22/23", "pass")}</div>` +
      table(["配置", "送达", "主动触发", "打开正文", "总输入 Token", "经验材料 Token"], expRows) +
      table(["同题配对差值", "改善（+）", "退步（−）"], pairRows) +
      `<p class="note">排除自身及同源历史后剩 35 个历史样本（6 类）。经验文本从 229,136 降至 4,171 Token，降幅只针对经验部分。短卡组全量通过数仍低于关闭组（${mono("65 vs 70/106")}），因此常规服务保留能力但默认关闭。</p>`
  );

  return panel(
    "2026-12-03 增量消融：编号回补（Exp 5）与跨会话记忆（Exp 6）",
    "同一批 106 题全量配对对照（G2/G3/G5 复用冻结记录，G5b/G7p/G7 各运行一次并按统一终评口径判定，exp-token 按 o200k_base 分词）。",
    table(["配置与策略定位", "全量 106 题通过率", "非冲突 (87)", "τ-bench (50)", "ECom (33)", "自建 (23)"], scoreRows) +
      `<div class="split" style="margin-top:14px;">${leftCard}${rightCard}</div>`,
    "increment"
  );
}

function programExtras() {
  const sec = M.increment?.安全补验;
  if (!sec) return "";
  const n23Box = box(
    "N23 · 跨会话记忆安全与冲突撤回（4/4 通过 · 0 模型调用）",
    table(
      ["检查项", "保护场景", "实测回执", "判定"],
      sec.N23.map(([id, scene, detail, ok]) => [mono(id), esc(scene), esc(detail), pill(ok ? "通过" : "未通过", ok ? "pass" : "fail")])
    )
  );
  const syn = sec.合成对照;
  const synDetails = details(
    `Exp 1 · 独立检查器合成异常对照（${syn.检出异常数}/${syn.样例数} 检出异常 · 与原程序分别统计）`,
    `<p class="note">不改动真实服务层，直接在内存事实副本注入篡改并校验检查器非空壳；原 23 项表内 6 个「未运行」服务层 OFF 位置计数增量为 ${mono(syn.原方案OFF增量)}。</p>` +
      table(
        ["对应位置", "注入篡改场景", "事实对比"],
        syn.明细.map(([pos, err, diff]) => [mono(pos), esc(err), mono(diff)])
      )
  );
  return `<div class="stack" style="margin-top:14px;">${n23Box}${synDetails}</div>`;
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
  main.innerHTML = `<div class="route-head"><div><p class="ro-eyebrow">冻结批次 · 2026-12-01 + 12-03 增量消融</p><h1>实验与指标</h1><p class="note">业务终评每题每组一轮。G1 到 G2 改善 24 题，退步 8 题。公开题 45/83 → 49/83，自建题 9/23 → 21/23。<br>G6 在 τ² 中未触发服务查询。ECom 请求下降 30.7%，通过题数从 9 降至 8。自建题成本按 22 个有效位置计算。</p></div>${pill(D.date + " 终评 + 12-03 增量", "service")}</div>${panel(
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
  )}${panel("整题终评与题集拆分", "12 月 2 日业务终评，整题按目标、授权及过程共同判定。", '<div id="score-board"></div>', "scores")}${memoryExperiment()}${panel("服务组织查询的成本", "12 月 1 日冻结成本，比较 G3 与 G6 的客服模型请求和输入 Token。", costsPanel(), "costs")}${panel("工程可靠性程序验收", "23 个原程序位置（17 项通过，6 项 OFF 对照未运行如实留空）+ N23 4 项记忆安全全通过 + Exp 1 检查器合成对照。", `<div class="program-summary">${pill(passedProg + " 项原程序通过", "pass")}${pill("N23 4/4 通过", "pass")}${pill("检查器 6/6 检出", "service")}${pill(unrunProg + " 项原 OFF 未运行", "na")}</div>` + table(["位置 / 模块", "条件", "配置", "状态", "逐项核验"], program) + programExtras(), "program")}${panel("早期历史专题归档（11 月独立批次）", "为避免与 12 月全量口径混淆，旧批次已默认折叠。", details("展开早期历史专题归档（11 月独立批次，供对照追溯）", historyCards()), "history")}`;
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
