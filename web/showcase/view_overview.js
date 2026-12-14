"use strict";
/* 01 系统总览：全栈系统架构图（含个人贡献高亮）+ 业务执行流程图（逻辑分支 & 四泳道） */

const ovState = {
  sub: "arch",
  archMode: "full", // simple | full | contrib
  zoom: 1,
  selectedNode: "C2",
  flowId: "revise",
  flowStep: 0,
  flowView: "lane", // lane | logic
  flowTimer: null
};

function ownershipLabel(own) {
  return own === "self" ? "个人新增实现" : own === "adapted" ? "工程适配改造" : "上游基准已有";
}

function ownershipRole(own) {
  return own === "self" ? "service" : own === "adapted" ? "model" : "upstream";
}

function findNodeMeta(nodeId) {
  for (const layer of ARCH_LAYERS) {
    const found = layer.nodes.find((n) => n.id === nodeId);
    if (found) return { ...found, layerTitle: layer.title };
  }
  for (const p of ARCH_PILLARS) {
    const found = p.items.find((n) => n.id === nodeId);
    if (found) return { ...found, layerTitle: p.title };
  }
  return null;
}

function findModule(moduleId) {
  return MODULES.find((m) => m.id === moduleId) || MODULES[0];
}

function renderArchDiagram() {
  const modeIdx = ["simple", "full", "contrib"].indexOf(ovState.archMode);
  const modeBar = segment("架构模式", ["简洁模式", "完整模式", "个人贡献模式"], Math.max(0, modeIdx));
  const zoomCtrls = `<div class="controls" style="margin:0;">
    <button type="button" class="ro-btn ro-btn-sm" id="arch-zoom-out">缩小</button>
    <span class="mono" style="font-size:12px;">${Math.round(ovState.zoom * 100)}%</span>
    <button type="button" class="ro-btn ro-btn-sm" id="arch-zoom-in">放大</button>
    <button type="button" class="ro-btn ro-btn-sm" id="arch-zoom-reset">复位</button>
  </div>`;

  const boardCls = `arch-board ${ovState.archMode === "simple" ? "is-simple" : ""} ${ovState.archMode === "contrib" ? "is-contrib" : ""}`;
  const layersHtml = ARCH_LAYERS.map((layer) => {
    const nodesHtml = layer.nodes
      .map((n) => {
        const cls = n.ownership === "upstream" ? "is-upstream" : "is-self";
        const selected = ovState.selectedNode === n.id;
        return `<button type="button" class="arch-node ${cls}" data-arch-node="${n.id}" data-role="${n.role}" aria-pressed="${selected}">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:4px;">
            <small class="mono">${esc(n.api)}</small>
            ${ovState.archMode === "contrib" && n.ownership !== "upstream" ? pill(n.ownership === "self" ? "自研" : "改造", "service") : ""}
          </div>
          <strong>${esc(n.title)}</strong>
          <small class="arch-node-desc">${esc(n.desc)}</small>
        </button>`;
      })
      .join("");
    return `<div class="arch-layer" data-tone="${layer.tone}">
      <div class="arch-layer-head"><span>${esc(layer.title)}</span><span class="mono">${esc(layer.badge)}</span></div>
      <div class="arch-node-row">${nodesHtml}</div>
    </div>`;
  }).join("");

  const pillarsHtml = ARCH_PILLARS.map(
    (p) => `<div class="arch-pillar">
      <h4>${esc(p.title)}</h4>
      ${p.items
        .map(
          (item) => `<button type="button" class="arch-node is-self" data-arch-node="${item.id}" data-role="${item.role}" aria-pressed="${ovState.selectedNode === item.id}" style="flex:none;">
            <strong>${esc(item.title)}</strong>
            <small class="arch-node-desc">点击预览机制与数据</small>
          </button>`
        )
        .join("")}
    </div>`
  ).join("");

  const node = findNodeMeta(ovState.selectedNode);
  const mod = node ? findModule(node.moduleId) : null;
  const drawer =
    node && mod
      ? `<aside class="ro-inspector" aria-live="polite">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <span class="ro-eyebrow" style="color:#7ee3d0;margin:0;">${esc(node.layerTitle)}</span>
            <button type="button" class="ro-btn ro-btn-sm" id="close-drawer" style="padding:2px 8px;">×</button>
          </div>
          <h3>${esc(node.title)}</h3>
          <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px;">
            ${pill(ownershipLabel(node.ownership), ownershipRole(node.ownership))}
            ${pill(mod.layer, mod.role)}
          </div>
          <p><strong>解决的问题：</strong>${esc(mod.why)}</p>
          <p><strong>实现机制：</strong>${esc(mod.impl)}</p>
          <div class="ro-inspector-meta">
            <div><span>源码入口：</span><code>${esc(mod.src)}</code></div>
            <div><span>实证结果：</span><span>${esc(mod.summaryResult)}</span></div>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:12px;">
            <a class="ro-btn ro-btn-sm" href="#module?id=${encodeURIComponent(mod.id)}${node.focusHint ? "&focus=" + encodeURIComponent(node.focusHint) : ""}">进入模块详情 →</a>
            ${mod.cases.pass[0] ? `<a class="ro-btn ro-btn-sm" href="#trace?case=${encodeURIComponent(mod.cases.pass[0])}&group=G2">查看真实案例 (${esc(mod.cases.pass[0])})</a>` : ""}
          </div>
        </aside>`
      : "";

  const legend = `<div class="suite-legend" style="margin-top:12px;">
    <span>图例：</span>
    ${pill("顾客交互", "customer")}
    ${pill("服务端确定性", "service")}
    ${pill("大模型决策", "model")}
    ${pill("上游基准能力", "upstream")}
    ${pill("数据与评测存储", "storage")}
    <span class="note">点击任意架构节点可预览详情或进入二级模块页</span>
  </div>`;

  return `<div class="controls" style="justify-content:space-between;">${modeBar}${zoomCtrls}</div>
    <div class="arch-canvas-wrap ${drawer ? "" : "no-drawer"}">
      <div class="arch-canvas">
        <div class="${boardCls}" style="transform:scale(${ovState.zoom});width:${ovState.zoom < 1 ? 100 / ovState.zoom : 100}%;">
          <div class="arch-layers">${layersHtml}</div>
          <div class="arch-pillars">${pillarsHtml}</div>
        </div>
      </div>
      ${drawer}
    </div>
    ${legend}`;
}

function renderBusinessFlow() {
  const sc = FLOW_SCENARIOS.find((s) => s.id === ovState.flowId) || FLOW_SCENARIOS[0];
  if (ovState.flowStep >= sc.steps.length) ovState.flowStep = sc.steps.length - 1;
  const cur = sc.steps[ovState.flowStep];
  const scenarioBtns = FLOW_SCENARIOS.map(
    (s) => `<button type="button" class="ro-btn ro-btn-sm" data-flow-sc="${s.id}" aria-pressed="${s.id === sc.id}">${esc(s.label)}</button>`
  ).join("");
  const viewSwitch = segment("流程呈现", ["四泳道执行图", "逻辑决策全貌"], ovState.flowView === "lane" ? 0 : 1);

  const laneNames = [
    ["顾客", "customer"],
    ["服务端与会话", "service"],
    ["Agent 与模型", "model"],
    ["业务环境 / 账本", "storage"]
  ];
  const lanesHtml = `<div class="swimlane-grid">${laneNames
    .map(([name, role], laneIdx) => {
      const items = sc.steps
        .map((st, idx) => ({ ...st, idx }))
        .filter((st) => st.lane === laneIdx)
        .map((st) => {
          const cls = st.idx === ovState.flowStep ? "is-active" : st.idx < ovState.flowStep ? "is-done" : "";
          return `<button type="button" class="swim-step ${cls}" data-flow-jump="${st.idx}" style="text-align:left;width:100%;">
            <div style="display:flex;justify-content:space-between;gap:4px;font-size:11.5px;">
              <span class="mono">步骤 ${st.idx + 1}</span>
              ${st.idx === ovState.flowStep ? pill("当前", role) : ""}
            </div>
            <strong>${esc(st.title)}</strong>
          </button>`;
        })
        .join("");
      return `<div class="swimlane-col">
        <div class="swimlane-head"><span>${esc(name)}</span>${pill(sc.steps.filter((x) => x.lane === laneIdx).length + " 步", role)}</div>
        ${items || '<p class="note" style="font-size:12px;">本场景无直接步骤</p>'}
      </div>`;
    })
    .join("")}</div>`;

  const pathNodes = new Set(sc.steps.map((s) => s.node));
  const logicHtml = `<div class="logic-flow-grid">${LOGIC_NODES.map((n, i) => {
    const onPath = pathNodes.has(n.id);
    const isCur = cur.node === n.id;
    return `<div class="logic-node ${onPath ? "is-onpath" : ""} ${isCur ? "is-current" : ""}">
      <div style="display:flex;justify-content:space-between;gap:6px;margin-bottom:4px;">
        <span class="mono" style="font-size:11px;">${String(i + 1).padStart(2, "0")}</span>
        ${pill(n.role === "customer" ? "顾客" : n.role === "model" ? "模型" : n.role === "storage" ? "账本" : "服务", n.role)}
      </div>
      <strong style="font-size:13px;">${esc(n.title)}</strong>
    </div>`;
  }).join("")}</div>`;

  return `<div class="controls" style="justify-content:space-between;">
      <div class="controls" style="margin:0;"><span>执行场景：</span>${scenarioBtns}</div>
      ${viewSwitch}
    </div>
    <div class="box" style="background:var(--bg-subtle);margin-top:8px;">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
        <div><strong>${esc(sc.label)}</strong> ${provBadge("sim")} · 对应案例 ${mono(sc.caseId)}（${esc(caseTitle(sc.caseId))}）<p class="note" style="margin:4px 0 0;">以下为用于解释流转原理的机制演示；如需核对真实冻结记录请点击右侧「查看真实轨迹」。${esc(sc.desc)}</p></div>
        <div class="controls" style="margin:0;">
          <button type="button" class="ro-btn ro-btn-sm" id="flow-prev" ${ovState.flowStep === 0 ? "disabled" : ""}>上一步</button>
          <button type="button" class="ro-btn ro-btn-sm" id="flow-next" ${ovState.flowStep === sc.steps.length - 1 ? "disabled" : ""}>下一步</button>
          <button type="button" class="ro-btn ro-btn-sm ro-btn-primary" id="flow-auto">${ovState.flowTimer ? "暂停演示" : "自动演示"}</button>
          <button type="button" class="ro-btn ro-btn-sm" id="flow-reset">重新开始</button>
          ${qs.has(sc.caseId) ? `<a class="ro-btn ro-btn-sm" href="#trace?case=${encodeURIComponent(sc.caseId)}&group=G2">查看真实轨迹 →</a>` : `<a class="ro-btn ro-btn-sm" href="#module?id=tx">查看事务沙盘 →</a>`}
        </div>
      </div>
    </div>
    ${ovState.flowView === "lane" ? lanesHtml : logicHtml}
    <div class="ro-inspector" style="margin-top:12px;" aria-live="polite">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
        <span class="ro-eyebrow" style="color:#7ee3d0;margin:0;">当前执行责任方 · ${esc(laneNames[cur.lane][0])}（第 ${ovState.flowStep + 1} / ${sc.steps.length} 步）</span>
        ${provBadge("sim")}
      </div>
      <h3>${esc(cur.title)}</h3>
      <p>${esc(cur.detail)}</p>
    </div>`;
}

views.overview = () => {
  if (params.has("sub")) ovState.sub = params.get("sub") === "flow" ? "flow" : "arch";
  if (params.has("archMode") && ["simple", "full", "contrib"].includes(params.get("archMode"))) {
    ovState.archMode = params.get("archMode");
  }

  const stopFlow = () => {
    clearInterval(ovState.flowTimer);
    ovState.flowTimer = null;
  };
  cleanup = stopFlow;

  const n = questions.length,
    a = totals(questions, "G1"),
    b = totals(questions, "G2");
  const custom = questions.filter((q) => q.suite === "自建客服");
  const nonConf = questions.filter((q) => !Object.hasOwn(M.conflict, q.id));

  const kpiStrip = `<div class="ro-kpi-grid">
    <a class="ro-kpi-card" href="#datasets"><div class="ro-kpi-head">参评题库规模 ${pill("三题集", "service")}</div><div class="ro-kpi-value mono">${n} 道题</div><div class="ro-kpi-foot">τ²-bench 50 + ECom 33 + 自建客服 23（原始共 198 题/场景）</div></a>
    <a class="ro-kpi-card" href="#analysis?sub=audit"><div class="ro-kpi-head">冻结答卷矩阵 ${pill("6 组配对", "model")}</div><div class="ro-kpi-value mono">${n * groups.length} 份</div><div class="ro-kpi-foot">每题 × 6 组完整对话、调用轨迹与五阶段人工终评核验</div></a>
    <a class="ro-kpi-card" href="#analysis?sub=ablation"><div class="ro-kpi-head">核心消融提升 ${pill("G1 → G2", "pass")}</div><div class="ro-kpi-value mono">+${(((b - a) * 100) / n).toFixed(1)} pp</div><div class="ro-kpi-foot">总通过率 ${pct(a, n)} → ${pct(b, n)}；自建多需求 ${pct(totals(custom, "G1"), custom.length)} → ${pct(totals(custom, "G2"), custom.length)}</div></a>
    <a class="ro-kpi-card" href="#analysis"><div class="ro-kpi-head">项目最终版通过 ${pill("G2 终评", "pass")}</div><div class="ro-kpi-value mono">${b}/${n} (${pct(b, n)})</div><div class="ro-kpi-foot">剔除 19 道 ECom 政策冲突后可比子集 ${totals(nonConf, "G2")}/${nonConf.length} (${pct(totals(nonConf, "G2"), nonConf.length)})</div></a>
  </div>`;

  const hero = `<section class="ro-hero">
    <div class="ro-hero-grid">
      <div>
        <p class="ro-eyebrow">多轮零售客服 Agent · 系统架构与实证展示台</p>
        <h1>从顾客提出诉求到可核验的业务落账</h1>
        <p class="ro-hero-desc">将自然语言对话约束为可预检、可改口、可回滚、可逐题审计的确定性工程流水线：覆盖服务端预查、Context C、多需求与预约管理、版本化确认与 SQLite 原子事务。</p>
        <div class="ro-hero-tags">
          <span class="ro-hero-tag">6 层工程架构</span>
          <span class="ro-hero-tag">16 个可钻取技术模块</span>
          <span class="ro-hero-tag">106 题 × 6 组冻结追踪</span>
          <span class="ro-hero-tag">17+4 项工程安全验收</span>
        </div>
      </div>
      <div class="ro-hero-stat">
        <div class="ro-hero-stat-label">项目最终版（G2）整题通过</div>
        <div class="ro-hero-stat-value mono">${b}/${n} · ${pct(b, n)}</div>
        <div class="ro-hero-stat-sub mono">较原生 G1 (${a}/${n}) 净胜 +${b - a} 题<br>0 违规写入 · 8 路并发 1 次入账</div>
      </div>
    </div>
  </section>`;

  const body = `<div id="ov-stage"></div>`;
  main.innerHTML =
    hero +
    kpiStrip +
    panel(
      "系统总览",
      "切换「系统架构图」了解全局模块分工与个人贡献；切换「业务执行流程图」动态演示不同场景下请求如何流转。",
      body,
      "overview-panel",
      segment("总览视图", ["系统架构图", "业务执行流程图"], ovState.sub === "arch" ? 0 : 1)
    );

  function drawStage() {
    const host = main.querySelector("#ov-stage");
    host.innerHTML = ovState.sub === "arch" ? renderArchDiagram() : renderBusinessFlow();
    bindSegment("总览视图", (idx) => {
      stopFlow();
      ovState.sub = idx === 0 ? "arch" : "flow";
      setUrlParams({ sub: ovState.sub });
      main.querySelectorAll('[data-choice="总览视图"]').forEach((b, k) => b.setAttribute("aria-pressed", String(k === idx)));
      drawStage();
    });
    if (ovState.sub === "arch") {
      bindSegment("架构模式", (idx) => {
        ovState.archMode = ["simple", "full", "contrib"][idx];
        setUrlParams({ archMode: ovState.archMode });
        drawStage();
      });
      host.querySelectorAll("[data-arch-node]").forEach((btn) => {
        btn.onclick = () => {
          ovState.selectedNode = btn.dataset.archNode;
          drawStage();
        };
      });
      const closeBtn = host.querySelector("#close-drawer");
      if (closeBtn) {
        closeBtn.onclick = () => {
          ovState.selectedNode = null;
          drawStage();
        };
      }
      host.querySelector("#arch-zoom-in").onclick = () => {
        ovState.zoom = Math.min(1.25, +(ovState.zoom + 0.1).toFixed(2));
        drawStage();
      };
      host.querySelector("#arch-zoom-out").onclick = () => {
        ovState.zoom = Math.max(0.75, +(ovState.zoom - 0.1).toFixed(2));
        drawStage();
      };
      host.querySelector("#arch-zoom-reset").onclick = () => {
        ovState.zoom = 1;
        drawStage();
      };
    } else {
      bindSegment("流程呈现", (idx) => {
        ovState.flowView = idx === 0 ? "lane" : "logic";
        drawStage();
      });
      host.querySelectorAll("[data-flow-sc]").forEach((btn) => {
        btn.onclick = () => {
          stopFlow();
          ovState.flowId = btn.dataset.flowSc;
          ovState.flowStep = 0;
          drawStage();
        };
      });
      host.querySelectorAll("[data-flow-jump]").forEach((btn) => {
        btn.onclick = () => {
          stopFlow();
          ovState.flowStep = Number(btn.dataset.flowJump);
          drawStage();
        };
      });
      const sc = FLOW_SCENARIOS.find((s) => s.id === ovState.flowId) || FLOW_SCENARIOS[0];
      host.querySelector("#flow-prev").onclick = () => {
        stopFlow();
        ovState.flowStep = Math.max(0, ovState.flowStep - 1);
        drawStage();
      };
      host.querySelector("#flow-next").onclick = () => {
        stopFlow();
        ovState.flowStep = Math.min(sc.steps.length - 1, ovState.flowStep + 1);
        drawStage();
      };
      host.querySelector("#flow-reset").onclick = () => {
        stopFlow();
        ovState.flowStep = 0;
        drawStage();
      };
      host.querySelector("#flow-auto").onclick = () => {
        if (ovState.flowTimer) {
          stopFlow();
          drawStage();
        } else {
          if (ovState.flowStep >= sc.steps.length - 1) ovState.flowStep = 0;
          ovState.flowTimer = setInterval(() => {
            if (ovState.flowStep + 1 >= sc.steps.length) stopFlow();
            else ovState.flowStep++;
            if (host.isConnected) drawStage();
            else stopFlow();
          }, 1300);
          drawStage();
        }
      };
    }
  }
  drawStage();
};
