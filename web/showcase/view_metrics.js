let omitConflict = false;
const fmt = (n) => Number(n).toLocaleString("zh-CN");
function suiteChart(suite, rows) {
  const n = rows.length;
  const bars = groups
    .map((g, i) => {
      const count = totals(rows, g);
      return `<g transform="translate(0,${i * 28})"><text x="0" y="15">${g}</text><rect x="27" y="3" width="122" height="13" rx="3" fill="var(--bg-muted)"/><rect x="27" y="3" width="${(122 * count) / n}" height="13" rx="3" fill="var(--${g === "G1" ? "role-model" : g === "G2" ? "role-service" : "border-strong"})"/><text x="156" y="15">${count}/${n} · ${pct(count, n)}</text></g>`;
    })
    .join("");
  return box(
    suite,
    `<svg viewBox="0 0 269 168" width="100%" role="img" aria-label="${esc(suite)} 各组终评通过数" class="mono" style="fill:var(--ink-primary);font-size:12px">${bars}</svg>`
  );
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
  const summary = groups.map((g) => {
    const sc = rows.map((q) => score(q, g));
    const pass = sc.filter((s) => s.pass).length;
    return [
      mono(g) + " " + esc(D.groups[g]),
      mono(pass + "/" + rows.length),
      mono(pct(pass, rows.length)),
      mono(sc.filter((s) => s.versions[4] === "未通过").length),
      mono(sc.filter((s) => s.versions[4] === "证据不足").length),
      mono(sc.reduce((a, s) => a + s.counts[0], 0) + "/" + sc.reduce((a, s) => a + s.counts[1], 0))
    ];
  });
  return `${segment("分母", ["全量 106 题", "剔除 19 道政策冲突题"], Number(omitConflict))}${table(["组别", "整题通过", "通过率", "未通过", "证据不足", "完成 / 适用目标"], summary)}<div class="charts">${split}</div>${details(
    "查看 ECom 冲突清单与参考动作",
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
  )}<h3>五版评分演进</h3><p>每阶段均为六组共 636 份答卷。点击阶段查看相对上一阶段结论变化的题目。</p><div class="controls">${stages.map((s, i) => `<a class="ro-btn" href="#audit?stage=${i}">${s} ${mono(M.stages[i])}</a>`).join(" → ")}</div>`;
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
  )}<h3>服务验证 · 54 次模型往返，各阶段独立取中位数</h3>${table(["模型往返", "桥接启动", "模型生成", "服务侧工具执行"], [H.latency.map((v, i) => mono(v + (i === 3 ? " ms" : " s")))])}<div class="track" title="桥接启动与生成的相对耗时"><i class="role-service" style="width:${(100 * H.latency[1]) / H.latency[0]}%"></i><i class="role-model" style="width:${(100 * H.latency[2]) / H.latency[0]}%"></i></div>`;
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
      return [
        mono(g),
        `<div class="track"><i class="role-service" style="width:${(100 * s) / all}%"></i><i class="role-model" style="width:${(100 * m) / all}%"></i></div>`,
        pill(`${x.服务开场查询 || 0} + ${x.服务后续查询 || 0} = ${s}`, "service"),
        pill(m, "model"),
        mono(v.有效 + "/" + v.题数)
      ];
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
      `<p>2 题各 3 次，C 较 A 减少 ${fmt(Number(H.modes[0][2].replaceAll(",", "")) - Number(H.modes[2][2].replaceAll(",", "")))} 个输入 Token。六组短题集业务第二版 G5/G3 同过 ${M.paired[0]} 题，G5 多用 ${fmt(M.paired[1])} 个输入 Token。按本批终评重选，两组共同通过 ${questions.filter((q) => score(q, "G3").pass && score(q, "G5").pass).length} 题。</p><small>服务验证报告.md · 11 月 10 日 · ${esc(H.serviceModel)} medium</small>`
  )}${box("执行门禁 · 20 账户 × 5 场景", `<p>${mono(H.gates[0])} 违规执行 · ${mono(H.gates[1])} 合法误拦。${H.concurrency[0]} 路并发仅入账一次，历史写回放 ${mono(H.compatibility)} 一致。</p><p>政策检索独立 5 题，Top-3 命中 ${H.policy[0]}，回答引用 ${H.policy[1]}。</p><small>服务验证报告.md · 确定性执行及独立问答专项</small>`)}${box(
    "跨会话经验 · 99 题配对",
    table(
      ["题集", "关闭", "开启"],
      H.memorySuites.map((r) => r.map(esc))
    ) +
      `<p>${p}/${n} → ${p}/${n}。目录送达 ${c} 次，正文实读 ${o} 次，常规服务默认关闭。</p><small>跨会话记忆实验归档.md · 客服 gpt-6.2-sol medium，建库 gpt-6.2-astra low</small>`
  )}</div>`;
}
views.metrics = () => {
  const program = M.program.map((r) => [
    mono(r.位置),
    esc(r.条件),
    esc(r.配置),
    pill(r.状态, r.状态 === "通过" ? "pass" : "na"),
    Object.entries(r.核验)
      .map(([k, v]) => pill(k + " " + (v ? "✓" : "×"), v ? "pass" : "fail"))
      .join(" ") || "—"
  ]);
  main.innerHTML = `<div class="route-head"><div><p class="ro-eyebrow">冻结批次 · 2026-12-01</p><h1>实验与指标</h1></div>${pill(D.date + " 终评", "service")}</div>${panel(
    "六组消融设计",
    "同题、同模型、同业务事实。G2 为最终版，G4、G5、G6 分别与 G3 配对。",
    table(
      ["组别", "上下文", "多需求与预约", "上下文裁剪", "服务查询", "跨会话记忆", "对照目的"],
      M.matrix.map((r) => [...r.slice(0, 5), "关", r[5]].map(esc))
    ) +
      `<p>${questions.length} 题 × ${groups.length} 组，峰值 ${D.peak} 题。三角色输入隔离，独立复核 ${M.reviewed} 个位置，仲裁 ${M.arbitration} 个位置，人工裁定 ${Object.keys(D.decisions).length} 个位置。</p>${details(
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
  )}${panel("整题终评与题集拆分", "12 月 2 日业务终评，整题按目标、授权及过程共同判定。", '<div id="score-board"></div>', "scores")}${panel("服务组织查询的成本", "12 月 1 日冻结成本，比较 G3 与 G6 的客服模型请求和输入 Token。", costsPanel(), "costs")}${panel("工程可靠性程序验收", "独立 23 个程序位置，未运行保留在表内。", table(["位置", "条件", "配置", "状态", "逐项核验"], program), "program")}${panel("简历指标溯源", "独立批次、样本与评分方式见各卡片。", historyCards(), "history")}`;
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
