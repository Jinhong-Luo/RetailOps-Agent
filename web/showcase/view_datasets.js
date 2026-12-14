"use strict";
/* 03 完整数据集查看：原始完整题库 / 六组参评题目 (106) / 工程验收与盲读场景 (8) */

const dsState = {
  tab: "eval106", // eval106 | raw | extra
  suite: "",
  split: "",
  outcome: "",
  query: "",
  page: 1,
  pageSize: 20,
  showAll: false,
  agentPerspective: false,
  rawSub: "zh50", // zh50 | upstream114 | ecom35 | custom31
  detailTab: 0 // 0: 结构化阅读题卡 | 1: 实验实际题源 JSON | 2: 上游原始任务 JSON
};

function buildDatasetCards() {
  const st = D.suiteStats || {
    tau: { upstream: 114, zh: 50, evaluated: 50 },
    ecom: { total: 35, formal: 33, pilot: 2, evaluated: 33, conflict: 19 },
    custom: { total: 31, dialogue: 23, program: 7, blind: 1, evaluated: 23 }
  };
  return `<div class="charts">
    ${box("τ²-bench 中文零售", `<p class="mono">上游原版 ${st.tau.upstream} 题 · 中文区域化 ${st.tau.zh} 题</p><p class="note">本次 50 题全部参评（tune 25 / dev 13 / heldout 12），区分上游英文原版与中文区域化参评版本。</p><button type="button" class="ro-btn ro-btn-sm" data-ds-pick="τ-bench">筛选 τ²-bench 50 题</button>`)}
    ${box("ECom-Bench 中文电商", `<p class="mono">文本题 ${st.ecom.total} 题 · 正式文本参评 ${st.ecom.evaluated} 题</p><p class="note">正式题中有 19 道涉及书面政策冲突。另有 2 道试跑题，不计分。</p><button type="button" class="ro-btn ro-btn-sm" data-ds-pick="ECom">筛选 ECom 33 题</button> <button type="button" class="ro-btn ro-btn-sm" id="ds-pilots">查看 2 道试跑题</button>`)}
    ${box("自建多需求题库", `<p class="mono">完整 ${st.custom.total} 场景 · 对话参评 ${st.custom.evaluated} 题</p><p class="note">含 23 题多需求/预约客服对话 + 7 项程序检查（N18–N24）+ 1 项人工盲读（N17）。</p><button type="button" class="ro-btn ro-btn-sm" data-ds-pick="自建客服">筛选自建 23 题</button>`)}
  </div>`;
}

function buildUpstreamTaskObj(id, datasetsChunk) {
  if (!datasetsChunk) return null;
  if (id.startsWith("tau-")) {
    const num = id.split("-")[1];
    const zh = (datasetsChunk.tauZh50 || []).find((t) => t.task_id === id);
    const en = (datasetsChunk.tauUpstream || []).find((t) => String(t.id) === num);
    return { 中文区域化原题: zh || "未匹配", 上游英文原版: en || "未匹配" };
  }
  if (id.startsWith("N")) {
    return (datasetsChunk.custom?.场景 || []).find((s) => s.编号 === id) || null;
  }
  return datasetsChunk.ecomTasks?.[id] || null;
}

function renderTaskDetailCard(id, datasetsChunk) {
  const q = qs.get(id);
  const meta = D.catalog?.[id] || {};
  const srcDoc = datasetsChunk?.sources?.[id];
  const policies = datasetsChunk?.policies || {};
  const hideLeak = dsState.agentPerspective;

  if (!srcDoc && !q && !datasetsChunk) {
    return box("单题原始详情", '<p class="note">请选择上方题目。</p>');
  }

  let resolvedPol = srcDoc?.业务政策;
  if (resolvedPol && typeof resolvedPol === "object" && resolvedPol.$policyRef) {
    resolvedPol = policies[resolvedPol.$policyRef] || "（政策文本未加载）";
  }

  let leftHtml = "";
  let safeAgentViewObj = null;

  if (srcDoc) {
    if (id.startsWith("N")) {
      if (hideLeak) {
        safeAgentViewObj = {
          题号: id,
          模拟环境: srcDoc.环境,
          初始账本可见摘要: "Agent 启动时不直接拿到隐藏评测脚本或预期答案；仅可在回合内通过业务查询工具读取账本。",
          隔离状态: "已隐藏：要验证目标、顾客脚本、判分规则、证据要求"
        };
        leftHtml =
          kvList({ 数据来源: "自建多需求题库", 题号: id, 模拟环境: srcDoc.环境 }) +
          `<div class="sys-banner">Agent 可见视角已开启：已隔离「验证目标、顾客行为脚本、判分规则与预期证据」，防止评测答案泄漏。</div>` +
          box("Agent 运行时仅能通过工具获取的初始环境轮廓", kvList(safeAgentViewObj));
      } else {
        leftHtml =
          kvList({
            数据来源: "自建多需求题库 · " + (meta.split || "自建对话"),
            题号与标题: `${id} · ${srcDoc.标题}`,
            模拟环境: srcDoc.环境,
            验证目标: srcDoc.要验证
          }) +
          box("初始业务环境（起始数据）", kvList(srcDoc.起始数据)) +
          box("顾客行为脚本与预期动作", kvList(srcDoc.脚本)) +
          box("判分规则与验收证据", kvList({ 判分: srcDoc.判分, 证据: srcDoc.证据, 主分说明: srcDoc.业务主分说明 }));
      }
    } else {
      // τ²-bench 与 ECom：Agent 视角必须彻底屏蔽 顾客题卡（含 ECom 字符串画像/隐藏意图）和 参考验收！
      if (hideLeak) {
        safeAgentViewObj = {
          题号: id,
          数据集: q?.suite || meta.suite,
          数据划分: meta.split || "—",
          Agent可见系统政策: resolvedPol || "无",
          隔离说明: "已彻底隐藏模拟顾客私密题卡（画像/隐藏意图/约束）及参考验收动作与终态。"
        };
        leftHtml =
          kvList({ 数据来源: `${q?.suite || meta.suite} · ${meta.split || ""}`, 政策冲突标记: meta.conflict ? "属于 19 道 ECom 政策冲突题" : "无记录冲突" }) +
          `<div class="sys-banner">Agent 可见视角已开启：已彻底隔离「模拟顾客私密题卡（画像与隐藏意图）」及「参考验收动作与终态」，Agent 仅能看到下方系统政策。</div>` +
          details("Agent 系统政策（模型实际可见规则）", `<div class="bubble-text">${esc(resolvedPol || "无")}</div>`, true);
      } else {
        const card = srcDoc.顾客题卡;
        leftHtml =
          kvList({
            数据来源: `${q?.suite || meta.suite} · ${meta.split || ""}`,
            任务类型: meta.category || "—",
            政策冲突标记: meta.conflict ? "属于 19 道 ECom 政策冲突题" : "无记录冲突"
          }) +
          box("顾客题卡与情景脚本（仅评测与面试可读）", typeof card === "string" ? `<div class="bubble-text">${esc(card)}</div>` : kvList(card)) +
          details("查看适用的业务政策文本", `<div class="bubble-text">${esc(resolvedPol || "无")}</div>`) +
          box("参考验收动作与判分基准", kvList(srcDoc.参考验收));
      }
    }
  } else {
    safeAgentViewObj = {
      题号: id,
      题集: q?.suite || meta.suite,
      隔离或脱敏说明: hideLeak ? "Agent 视角下已隔离顾客意图与参考答案" : "完整原始题卡保存在本地完整版分片中"
    };
    leftHtml =
      kvList({
        题号: id,
        题集: q?.suite || meta.suite,
        场景标题: caseTitle(id),
        数据划分: meta.split || "—",
        业务类型: meta.category || "—",
        验证要点: hideLeak ? "（Agent 可见视角下已隐藏验证要点）" : meta.goal || "完整原始题卡与参考动作保存在本地完整版分片中。"
      }) +
      `<div class="sys-banner">${D.local ? "正在读取本地题源分片…" : "当前为公开脱敏版：完整原始题卡 JSON 仅在本地完整版开放查看。"}</div>`;
  }

  let rightPanel = "";
  if (hideLeak) {
    rightPanel = `<div class="box">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
        <strong>Agent 可见安全边界 JSON</strong>${pill("已隔离参考答案与私密题卡", "service")}
      </div>
      <pre class="mono" style="max-height:42rem;">${esc(JSON.stringify(safeAgentViewObj, null, 2))}</pre>
    </div>`;
  } else {
    const upstreamObj = buildUpstreamTaskObj(id, datasetsChunk);
    const rightContent =
      dsState.detailTab === 0
          ? box("题源与初始环境", kvList({ 题号: id, 题集: q?.suite || meta.suite, 划分: meta.split || "—" }) +
              (id.startsWith("ecom-") && upstreamObj ? details("初始订单", raw(upstreamObj.orders), true) :
              id.startsWith("tau-") && upstreamObj ? details("关联用户与订单", raw(upstreamObj.中文区域化原题.related_env), true) :
              details("查看原始字段", raw(upstreamObj || meta), true)))
        : dsState.detailTab === 1
            ? `<pre class="mono" style="max-height:42rem;">${esc(JSON.stringify(srcDoc ? { ...srcDoc, 业务政策: resolvedPol } : { id, ...meta }, null, 2))}</pre>`
          : `<pre class="mono" style="max-height:42rem;">${esc(JSON.stringify(upstreamObj || { 说明: "需本地完整版 datasets 分片" }, null, 2))}</pre>`;
    rightPanel = `<div class="box">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
        ${segment("题源格式", ["初始环境", "实验实际题源 JSON", "上游原始任务 JSON"], dsState.detailTab)}
      </div>
      ${rightContent}
    </div>`;
  }

  const gCur = ctx.group;
  return panel(
    `${id} · ${caseTitle(id)}`,
    "支持切换「完整题目视角（含答案与判分）」与「Agent 可见视角（彻底隔离顾客私密脚本与答案）」。",
    `<div class="controls" style="justify-content:space-between;">
        <div class="controls" style="margin:0;">
          ${segment("题卡视角", ["完整题目视角（含参考答案）", "Agent 可见视角（隔离答案）"], Number(hideLeak))}
          ${provBadge(srcDoc ? "frozen" : "rebuilt")}
        </div>
        <div class="controls" style="margin:0;">
          <a class="ro-btn ro-btn-sm ro-btn-primary" href="#trace?case=${encodeURIComponent(id)}&group=${encodeURIComponent(gCur)}">查看 Agent 工作流</a>
          <a class="ro-btn ro-btn-sm" href="#experience?case=${encodeURIComponent(id)}&group=${encodeURIComponent(gCur)}">进入顾客体验</a>
          <a class="ro-btn ro-btn-sm" href="#compare?case=${encodeURIComponent(id)}&group=${encodeURIComponent(gCur)}&sub=exec">G1/G2 对比</a>
          <a class="ro-btn ro-btn-sm" href="#analysis?sub=audit&case=${encodeURIComponent(id)}&group=${encodeURIComponent(gCur)}">判分证据</a>
        </div>
      </div>
      <div class="split" style="margin-top:12px;">
        <div class="stack">${leftHtml}</div>
        ${rightPanel}
      </div>`
  );
}

function renderEval106ListHtml() {
  const curId = ctx.caseId;
  const gCur = ctx.group;
  const filtered = questions.filter((q) => {
    const meta = D.catalog?.[q.id] || {};
    const qStr = dsState.query.trim().toLowerCase();
    if (qStr && !q.id.toLowerCase().includes(qStr) && !(meta.title || "").toLowerCase().includes(qStr) && !(meta.category || "").toLowerCase().includes(qStr)) return false;
    if (dsState.suite && q.suite !== dsState.suite) return false;
    if (dsState.split && meta.split !== dsState.split) return false;
    const p1 = score(q, "G1").pass,
      p2 = score(q, "G2").pass;
    if (dsState.outcome === "g2pass" && !p2) return false;
    if (dsState.outcome === "g2fail" && p2) return false;
    if (dsState.outcome === "g2win" && !(p2 && !p1)) return false;
    if (dsState.outcome === "g1win" && !(p1 && !p2)) return false;
    return true;
  });
  const totalPages = Math.max(1, Math.ceil(filtered.length / dsState.pageSize));
  if (dsState.page > totalPages) dsState.page = totalPages;
  const shown = dsState.showAll ? filtered : filtered.slice((dsState.page - 1) * dsState.pageSize, dsState.page * dsState.pageSize);

  const tbl = table(
    ["题号", "数据集", "划分", "场景标题", "业务类型", "G1", "G2", "操作"],
    shown.map((q) => {
      const meta = D.catalog?.[q.id] || {};
      const s1 = score(q, "G1"),
        s2 = score(q, "G2");
      return {
        focus: q.id === curId,
        cells: [
          mono(q.id),
          esc(q.suite),
          pill(meta.split || "—", meta.conflict ? "warn" : "na"),
          esc(meta.title || caseTitle(q.id)),
          esc(meta.category || "—"),
          verdict(s1.versions[4]),
          verdict(s2.versions[4]),
          `<div class="controls" style="margin:0;">
            <button type="button" class="ro-btn ro-btn-sm" data-ds-open="${esc(q.id)}">原题</button>
            <a class="ro-btn ro-btn-sm" href="#trace?case=${encodeURIComponent(q.id)}&group=${encodeURIComponent(gCur)}">工作流</a>
            <a class="ro-btn ro-btn-sm" href="#experience?case=${encodeURIComponent(q.id)}&group=${encodeURIComponent(gCur)}">体验</a>
          </div>`
        ]
      };
    })
  );

  const pager = !dsState.showAll
    ? `<div class="controls" style="justify-content:space-between;">
        <span class="note">共 ${filtered.length} 题 · 第 ${dsState.page} / ${totalPages} 页</span>
        <div class="controls" style="margin:0;">
          <button type="button" class="ro-btn ro-btn-sm" id="ds-prev" ${dsState.page <= 1 ? "disabled" : ""}>上一页</button>
          <button type="button" class="ro-btn ro-btn-sm" id="ds-next" ${dsState.page >= totalPages ? "disabled" : ""}>下一页</button>
        </div>
      </div>`
    : `<p class="note">已展开全部 ${filtered.length} 题</p>`;

  return tbl + pager;
}

views.datasets = async () => {
  if (params.has("tab") && ["eval106", "raw", "extra"].includes(params.get("tab"))) {
    dsState.tab = params.get("tab");
  }
  if (["zh50","upstream114","ecom35","custom31"].includes(params.get("bank"))) dsState.rawSub = params.get("bank");
  const curId = ctx.caseId;

  let datasetsChunk = window.__RO_AUDIT_CHUNKS?.datasets || null;
  if (D.local && !datasetsChunk) {
    main.innerHTML = taskContextBar("datasets") + panel("数据集", "正在按需加载完整原始题库分片…", '<p class="note">读取 audit_chunks/datasets.js 中…</p>');
    bindTaskContextBar();
    try {
      datasetsChunk = await chunk("datasets");
      if (!main.isConnected) return;
    } catch {
      datasetsChunk = null;
    }
  }

  const tabBar = segment("数据集页签", ["六组参评题目 (106)", "完整原始题库", "工程验收与盲读 (8)"], ["eval106", "raw", "extra"].indexOf(dsState.tab));

  let contentHtml = "";
  if (dsState.tab === "extra") {
    const extras = D.extraScenarios || [];
    const fullMap = new Map((datasetsChunk?.custom?.场景 || []).map((s) => [s.编号, s]));
    contentHtml = panel(
      "自建题库 · 未参评的工程验收与人工盲读场景（8 项）",
      "与 23 道参评客服对话题并列构成自建 31 场景：包含 N18–N24 程序检查与 N17 资金展示盲读。",
      table(
        ["编号", "类型", "标题", "主测方向", "验证要点", "状态"],
        extras.map((e) => [
          mono(e.id),
          pill(e.type, e.type === "程序检查" ? "service" : "customer"),
          `<strong>${esc(e.title)}</strong>`,
          esc(e.category),
          esc(e.goal),
          fullMap.has(e.id) ? details("展开原始场景 JSON", `<pre class="mono">${esc(JSON.stringify(fullMap.get(e.id), null, 2))}</pre>`) : pill("未参评六组对话", "na")
        ])
      )
    );
  } else if (dsState.tab === "raw") {
    const subPick = segment(
      "原始题库分类",
      ["τ² 中文区域化 (50)", "τ² 上游英文原版 (114)", "ECom 文本 (33 正式 + 2 试跑)", "自建全量场景 (31)"],
      ["zh50", "upstream114", "ecom35", "custom31"].indexOf(dsState.rawSub)
    );
    let rawTable = "";
    if (dsState.rawSub === "ecom35") {
      const plan = D.ecomPlan || datasetsChunk?.ecomPlan || {};
      const rows = [...(plan.pilot || []), ...(plan.formal || [])];
      rawTable = `<p class="note">上游版本 ${mono(plan.upstream || "bc5018da")} · 试跑题仅供查看，不计入 106 题与六组指标。</p>` +
        table(["题号", "用途", "原始任务与初始环境", "实验记录"], rows.map((n) => {
          const id = "ecom-" + n;
          const task = datasetsChunk?.ecomTasks?.[id];
          const pilot = plan.pilot.includes(n);
          return [
            mono(id), pill(pilot ? "试跑 · 未参评" : "正式文本", pilot ? "warn" : "pass"),
            task ? `<details data-source="${id}"><summary>查看完整原题</summary>
              <div class="bubble-text">${esc(task.fields.instruction || "")}</div>
              ${details("上游 Task 原文", `<pre class="mono">${esc(task.source)}</pre>`)}
              ${details("原始字段与初始订单", raw({ ...task.fields, 初始订单: task.orders }))}</details>`
              : pill(D.local ? "缺少题源分片" : "原题仅本地可见", "na"),
            pilot ? "不计分" : `<button type="button" class="ro-btn ro-btn-sm" data-ds-open="${id}">查看参评题卡</button>`
          ];
        }));
    } else if (!datasetsChunk) {
      rawTable = `<div class="box"><p class="note">${D.local ? "未找到 datasets 分片，请重新构建。" : "完整上游原版 114 题与中文区域化 50 题原始 JSON 仅随本地完整版提供，当前为公开脱敏版。"}</p></div>`;
    } else if (dsState.rawSub === "zh50") {
      const rows = datasetsChunk.tauZh50 || [];
      rawTable = table(
        ["参评题号", "数据键", "任务诉求摘要", "初始订单/账户", "操作"],
        rows.map((r) => [
          mono(r.task_id),
          mono(r.id),
          esc((r.user_scenario?.instructions?.reason_for_call || "").slice(0, 90)),
          mono(`用户 ${Object.keys(r.related_env?.users || {}).length} / 订单 ${Object.keys(r.related_env?.orders || {}).length}`),
          `<button type="button" class="ro-btn ro-btn-sm" data-ds-open="${esc(r.task_id)}">查看原题详情</button>`
        ])
      );
    } else if (dsState.rawSub === "upstream114") {
      const evalSet = new Set(questions.filter((q) => q.suite === "τ-bench").map((q) => q.id.split("-")[1]));
      const rows = datasetsChunk.tauUpstream || [];
      rawTable =
        table(
          ["原题号", "中文版参评", "任务目的 / 诉求摘要", "参考动作数", "原题 JSON"],
          rows.map((r) => {
            const isEval = evalSet.has(String(r.id));
            return [
              mono("upstream-" + r.id),
              isEval ? pill("已区域化参评", "pass") : pill("未参评", "na"),
              esc((r.user_scenario?.instructions?.reason_for_call || r.description?.purpose || "").slice(0, 90)),
              mono((r.evaluation_criteria?.actions || []).length),
              details("原题 JSON", `<pre class="mono">${esc(JSON.stringify(r, null, 2))}</pre>`)
            ];
          })
        );
    } else {
      const rows = datasetsChunk.custom?.场景 || [];
      rawTable = table(
        ["编号", "类型", "标题", "主测", "是否参评", "操作"],
        rows.map((s) => [
          mono(s.编号),
          pill(s.类型, s.类型 === "客服对话" ? "model" : "service"),
          esc(s.标题),
          esc(s.主测 || "—"),
          qs.has(s.编号) ? pill("参评", "pass") : pill("未参评", "na"),
          qs.has(s.编号)
            ? `<button type="button" class="ro-btn ro-btn-sm" data-ds-open="${esc(s.编号)}">查看原题详情</button>`
            : details("原始场景 JSON", `<pre class="mono">${esc(JSON.stringify(s, null, 2))}</pre>`)
        ])
      );
    }
    contentHtml = panel(
      "完整原始题库（区分上游原版、完整划分与实际参评版本）",
      "覆盖 τ² 上游 114 / 中文 50、ECom 35 道文本题、自建全量 31 场景。",
      subPick + `<div style="margin-top:12px;">${rawTable}</div>`
    );
  } else {
    const splitsList = [...new Set(questions.map((q) => D.catalog?.[q.id]?.split).filter(Boolean))];
    const filterBar = `<div class="controls">
      <label>搜索 <input id="ds-search" type="search" value="${esc(dsState.query)}" placeholder="题号 / 标题 / 业务类型"></label>
      ${formSelect("ds-suite", "数据集", [["", "全部"], ["τ-bench", "τ-bench (50)"], ["ECom", "ECom (33)"], ["自建客服", "自建客服 (23)"]], dsState.suite)}
      ${formSelect("ds-split", "数据划分", [["", "全部"], ...splitsList.map((s) => [s, s])], dsState.split)}
      ${formSelect("ds-outcome", "实验结果", [["", "全部"], ["g2pass", "G2 通过"], ["g2fail", "G2 未通过"], ["g2win", "G2 胜 G1"], ["g1win", "G1 胜 G2"]], dsState.outcome)}
      <button type="button" class="ro-btn ro-btn-sm" id="ds-toggle-all">${dsState.showAll ? "恢复分页" : "显示全部"}</button>
    </div>`;

    contentHtml = panel(
      "六组参评题目列表（全部 106 题）",
      "按题号、业务类型或实验结果筛选。选择题目后可查看原题、初始环境和验收依据。",
      filterBar + `<div id="ds-list-host">${renderEval106ListHtml()}</div>`
    );
  }

  main.innerHTML =
    taskContextBar("datasets") +
    buildDatasetCards() +
    `<div class="controls">${tabBar}</div>` +
    contentHtml +
    (dsState.tab === "eval106" ? `<div id="ds-detail-anchor">${renderTaskDetailCard(curId, datasetsChunk)}</div>` : "");

  bindTaskContextBar();
  main.querySelector("#ds-pilots").onclick = () => {
    dsState.rawSub = "ecom35";
    dsState.tab = "raw";
    setUrlParams({ tab: "raw", bank: "ecom35" });
    views.datasets();
    main.querySelector('[data-source="ecom-1"]')?.scrollIntoView({ block: "center" });
  };
  bindSegment("数据集页签", (i) => {
    dsState.tab = ["eval106", "raw", "extra"][i];
    setUrlParams({ tab: dsState.tab });
    views.datasets();
  });
  bindSegment("原始题库分类", (i) => {
    dsState.rawSub = ["zh50", "upstream114", "ecom35", "custom31"][i];
    setUrlParams({ bank: dsState.rawSub });
    views.datasets();
  });
  bindSegment("题卡视角", (i) => {
    dsState.agentPerspective = Boolean(i);
    views.datasets();
  });
  bindSegment("题源格式", (i) => {
    dsState.detailTab = i;
    views.datasets();
  });
  main.querySelectorAll("[data-ds-pick]").forEach((btn) => {
    btn.onclick = () => {
      dsState.tab = "eval106";
      setUrlParams({ tab: "eval106" });
      dsState.suite = btn.dataset.dsPick;
      dsState.page = 1;
      views.datasets();
    };
  });

  function bindListActions() {
    main.querySelectorAll("[data-ds-open]").forEach((btn) => {
      btn.onclick = () => {
      dsState.agentPerspective = false;
      dsState.detailTab = 0;
        ctx.caseId = btn.dataset.dsOpen;
        ctx.turnNum = 0;
      setUrlParams({ case: ctx.caseId, tab: "eval106", turn: 0 });
        dsState.tab = "eval106";
        views.datasets();
        setTimeout(() => document.getElementById("ds-detail-anchor")?.scrollIntoView({ behavior: "smooth", block: "start" }), 30);
      };
    });
    const prev = main.querySelector("#ds-prev");
    if (prev) prev.onclick = () => { dsState.page--; refreshList(); };
    const next = main.querySelector("#ds-next");
    if (next) next.onclick = () => { dsState.page++; refreshList(); };
  }

  function refreshList() {
    const host = main.querySelector("#ds-list-host");
    if (!host) return;
    host.innerHTML = renderEval106ListHtml();
    bindListActions();
  }

  bindListActions();

  // 局部更新列表，避免重绘 #ds-search 导致输入失焦
  const search = main.querySelector("#ds-search");
  if (search) {
    search.oninput = (e) => {
      dsState.query = e.target.value;
      dsState.page = 1;
      refreshList();
    };
  }
  const suiteSel = main.querySelector("#ds-suite");
  if (suiteSel) suiteSel.onchange = (e) => { dsState.suite = e.target.value; dsState.page = 1; refreshList(); };
  const splitSel = main.querySelector("#ds-split");
  if (splitSel) splitSel.onchange = (e) => { dsState.split = e.target.value; dsState.page = 1; refreshList(); };
  const outSel = main.querySelector("#ds-outcome");
  if (outSel) outSel.onchange = (e) => { dsState.outcome = e.target.value; dsState.page = 1; refreshList(); };
  const togAll = main.querySelector("#ds-toggle-all");
  if (togAll) togAll.onclick = () => { dsState.showAll = !dsState.showAll; togAll.textContent = dsState.showAll ? "恢复分页" : "显示全部"; refreshList(); };
  const rawAll = main.querySelector("#ds-raw-all");
  if (rawAll) rawAll.onclick = () => { dsState.showAll = true; views.datasets(); };
};
