"use strict";
/* 05 顾客真实使用体验：历史对话回放 / 顾客角色扮演 / 双屏体验 / 实时连接 */

const cxState = {
  mode: "replay", // replay | roleplay | dual | live
  step: 0,
  pureCustomer: false,
  timer: null,
  simBranch: "", // "" | "revised" | "sim_confirm"
  simVersion: 0,
  privacy: false,
  lastKey: ""
};

function confirmationIndex(turns, stepIdx, version) {
  const start = turns[stepIdx];
  if (version == null || start?.展示方案?.phase !== "待确认" || start.回执) return -1;
  const windowName = start.角色?.match(/^(\S+) 窗口$/)?.[1];
  for (let i = stepIdx + 1; i < turns.length; i++) {
    const t = turns[i];
    if (windowName && !t.角色?.startsWith(windowName + " ")) continue;
    const confirmed = t.回执?.version ?? t.确认版本;
    if (confirmed != null) return confirmed === version ? i : -1;
    if (t.展示方案 && (t.展示方案.version !== version || t.展示方案.phase !== "待确认")) return -1;
  }
  return -1;
}

function buildInitialOrderCards(caseId, track, stepIdx, datasetsChunk) {
  const turns = (track.turns || []).slice(0, stepIdx + 1);
  const latestChanges = [];
  for (const t of turns) {
    if (Array.isArray(t.本轮账本变更)) latestChanges.push(...t.本轮账本变更);
  }
  const cards = [];

  if (datasetsChunk && caseId.startsWith("N")) {
    const srcOrders = datasetsChunk.sources?.[caseId]?.起始数据?.订单 || [];
    for (const o of srcOrders) {
      const oid = String(o.编号 || "");
      const item = { ...o };
      // 叠加截至当前步骤的真实账本变更
      for (const ch of latestChanges) {
        if (!Array.isArray(ch) || !String(ch[0]).includes(oid)) continue;
        const field = String(ch[0]).split("/").pop();
        if (field) item[field] = ch[2];
      }
      cards.push({ id: oid, title: "订单 " + oid, fields: item, source: "初始环境" });
    }
  } else if (datasetsChunk && caseId.startsWith("tau-")) {
    const zh = (datasetsChunk.tauZh50 || []).find((x) => x.task_id === caseId);
    const orders = zh?.related_env?.orders || {};
    for (const [oid, o] of Object.entries(orders)) {
      const itemSummary = (o.items || []).map((it) => `${it.name} (${it.price}元)`).join("、");
      const fields = {
        状态: o.status,
        商品: itemSummary || "—",
        配送地址: o.address ? `${o.address.state || ""}${o.address.city || ""}${o.address.address1 || ""}` : "—",
        支付方式: (o.payment_history || []).map((p) => `${p.payment_method_id}(${p.amount}元)`).join("、") || "—"
      };
      for (const ch of latestChanges) {
        if (String(ch[0]).includes(oid)) {
          const field = String(ch[0]).split("/").pop();
          if (field) fields["最新·" + field] = ch[2];
        }
      }
      cards.push({ id: oid, title: "订单 " + oid, fields, source: "初始环境" });
    }
  } else if (datasetsChunk && caseId.startsWith("ecom-")) {
    for (const [id, order] of Object.entries(datasetsChunk.ecomTasks?.[caseId]?.orders || {})) {
      cards.push({ id, title: "订单 " + id, source: "初始快照", fields: {
        状态: order.订单状态, 金额: order.订单总金额, 加急: order.是否加急, 商品: order.订单商品列表
      } });
    }
  }

  // 若仍无初始环境卡片（如 ECom 或公开版），从已发生事件/草案/账本提取关联订单
  if (!cards.length) {
    const seen = new Map();
    const events = mapEventsAndQueriesToTurns(track).eventsByTurn.slice(0, stepIdx + 1).flat();
    for (const ev of events) {
      if (ev.args?.order_id) {
        const oid = String(ev.args.order_id);
        if (!seen.has(oid)) seen.set(oid, { 订单号: oid, 来源: "对话涉及" });
        if (ev.tool === "get_logistics_info_tool" && typeof ev.回执 === "string") {
          seen.get(oid).物流 = ev.回执.slice(0, 60);
        }
      }
    }
    for (const t of turns) {
      for (const a of t.展示方案?.actions || []) {
        if (a.args?.order_id) {
          const oid = String(a.args.order_id);
          if (!seen.has(oid)) seen.set(oid, { 订单号: oid, 涉及操作: M.operations[a.tool] || a.tool });
        }
      }
    }
    for (const ch of latestChanges) {
      const m = String(ch[0] || "").match(/(?:#W[\w]+|\d{5,})/);
      if (m) {
        const oid = m[0];
        if (!seen.has(oid)) seen.set(oid, { 订单号: oid });
        seen.get(oid)[String(ch[0]).split("/").pop() || "变更"] = ch[2];
      }
    }
    for (const [oid, fields] of seen.entries()) {
      cards.push({ id: oid, title: "订单 " + oid, fields, source: "轨迹重建" });
    }
  }

  return { cards, latestChanges };
}

views.experience = async () => {
  if (params.has("mode") && ["replay", "roleplay", "dual", "live"].includes(params.get("mode"))) {
    cxState.mode = params.get("mode");
  }
  const stop = () => {
    clearInterval(cxState.timer);
    cxState.timer = null;
  };
  cleanup = stop;

  const q = qs.get(ctx.caseId) || questions[0];
  const g = ctx.group;

  const modeLabels = ["历史对话回放", "顾客角色扮演", "双屏体验", "实时连接"];
  const modeKeys = ["replay", "roleplay", "dual", "live"];

  if (cxState.mode === "live") {
    const topControls = cxState.pureCustomer
      ? `<div class="controls" style="justify-content:flex-end;margin:0 0 12px;"><button type="button" class="ro-btn ro-btn-sm" id="cx-pure" aria-pressed="true">退出纯顾客模式</button></div>`
      : `<div class="controls" style="justify-content:space-between;margin:0 0 12px;">
          <div class="controls" style="margin:0;">
            ${segment("体验模式", modeLabels, modeKeys.indexOf(cxState.mode))}
            <button type="button" class="ro-btn ro-btn-sm" id="cx-pure" aria-pressed="false">纯顾客模式</button>
          </div>
          <a class="ro-btn ro-btn-sm" href="#trace?case=${encodeURIComponent(q.id)}&group=${encodeURIComponent(g)}">查看内部工作流 →</a>
        </div>`;
    main.innerHTML =
      (cxState.pureCustomer ? "" : taskContextBar("experience")) +
      panel("顾客体验 · 实时客服连接", "可按题创建临时测试会话，或使用通用服务。冻结轨迹与实时会话相互独立。", topControls + '<div id="cx-live-host"></div>');
    if (!cxState.pureCustomer) bindTaskContextBar();
    bindSegment("体验模式", (i) => {
      cleanup();
      cxState.mode = modeKeys[i];
      setUrlParams({ mode: cxState.mode });
      views.experience();
    });
    main.querySelector("#cx-pure").onclick = () => { cleanup(); cxState.pureCustomer = !cxState.pureCustomer; views.experience(); };
    liveStudio(main.querySelector("#cx-live-host"), q.id);
    return;
  }

  let tracks = D.cases[q.id]?.tracks ? { ...D.cases[q.id].tracks } : {};
  let record = null;
  let usingFull = false;
  let datasetsChunk = cxState.privacy ? null : window.__RO_AUDIT_CHUNKS?.datasets || null;

  if (D.local && !cxState.privacy) {
    main.innerHTML = (cxState.pureCustomer ? "" : taskContextBar("experience")) + panel("顾客体验", "正在读取冻结客服会话与初始环境…", '<p class="note">读取中…</p>');
    if (!cxState.pureCustomer) bindTaskContextBar();
    try {
      const [data, ds] = await Promise.all([
        chunk(q.suite),
        datasetsChunk ? Promise.resolve(datasetsChunk) : chunk("datasets").catch(() => null)
      ]);
      if (!main.isConnected) return;
      datasetsChunk = ds;
      record = data[`${q.id}-${g}-R1`];
      tracks = Object.fromEntries(groups.map((gk) => [gk, unpackTrack(data[`${q.id}-${gk}-R1`])]));
      usingFull = true;
    } catch (e) {
      if (!tracks[g]) {
        main.innerHTML = panel("顾客体验", "", `<p class="note">${esc(e.message)}</p>`);
        return;
      }
    }
  } else if (!tracks[g] || (cxState.mode === "dual" && !tracks.G1)) {
    main.innerHTML =
      taskContextBar("experience") +
      panel(
        "顾客体验",
        "公开脱敏版内嵌 6 道精选案例的 G1/G2 体验回放；全部 106 题 × 6 组保存在本地完整版。",
        `<div class="controls">${segment("体验模式", modeLabels, modeKeys.indexOf(cxState.mode))}</div><div class="controls">${Object.keys(D.cases).map((id) => `<a class="ro-btn ro-btn-sm" href="#experience?case=${encodeURIComponent(id)}&group=${g === "G1" ? "G1" : "G2"}">${mono(id)} ${esc(caseTitle(id))}</a>`).join("")}</div>`
      );
    bindTaskContextBar();
    bindSegment("体验模式", (i) => {
      cxState.mode = modeKeys[i];
      setUrlParams({ mode: cxState.mode });
      views.experience();
    });
    return;
  }

  const track = tracks[g] || tracks.G2;
  const turns = track.turns || [];
  const maxStep = cxState.mode === "dual" ? Math.max(tracks.G1.turns.length, tracks.G2.turns.length) - 1 : Math.max(0, turns.length - 1);
  const curKey = `${q.id}-${g}-${cxState.mode}`;
  const urlTurn = params.has("turn") ? Number(params.get("turn")) : null;
  if (curKey !== cxState.lastKey || (urlTurn !== null && Number.isFinite(urlTurn) && urlTurn !== cxState.step)) {
    cxState.lastKey = curKey;
    cxState.simBranch = "";
    cxState.step = ctx.turnNum > 0 ? Math.min(maxStep, ctx.turnNum) : 0;
  }
  if (cxState.step > maxStep) cxState.step = maxStep;

  const caseOpts = (D.local ? questions : questions.filter((x) => D.cases[x.id])).map((x) => [x.id, `${x.id} · ${caseTitle(x.id)}`]);

  function renderChatFeed(tr, upto) {
    return tr.turns
      .slice(0, upto + 1)
      .map((t, idx) => {
        const isLast = idx === upto;
        const plan = t.展示方案;
        let html = "";
        if (t.角色 === "系统事件") {
          html += `<div class="sys-banner">系统通知 · ${esc(t.原话)}</div>`;
          if (t.答复) html += bubble("在线客服", t.答复, "model");
        } else {
          if (t.原话) html += bubble(t.角色?.includes(" ") ? t.角色 : "我", t.原话, "customer");
          if (t.答复) html += bubble("在线客服", t.答复, "model");
        }
        if (plan?.actions?.length && plan.phase === "待确认" && !t.回执) {
          let actionsHtml = "";
          if (cxState.mode === "roleplay" && isLast && !cxState.simBranch) {
            const canConfirmInHistory = confirmationIndex(tr.turns, idx, plan.version) >= 0;
            actionsHtml = canConfirmInHistory
              ? `<button type="button" class="ro-btn ro-btn-primary ro-btn-sm" id="rp-confirm" data-rp-ver="${plan.version}">回放确认第 ${esc(plan.version)} 版</button><button type="button" class="ro-btn ro-btn-danger ro-btn-sm" id="rp-revise">模拟提出修改</button>`
              : `${pill("历史上未确认此版", "warn")}<button type="button" class="ro-btn ro-btn-sm" id="rp-sim-confirm" data-rp-ver="${plan.version}">模拟确认第 ${esc(plan.version)} 版</button><button type="button" class="ro-btn ro-btn-danger ro-btn-sm" id="rp-revise">模拟提出修改</button>`;
          }
          const st = t.回执 ? "confirmed" : cxState.simBranch === "revised" && isLast ? "stale" : "";
          html += draft(plan, actionsHtml, st);
        }
        if (t.回执) {
          const ok = t.回执.allowed === true;
          html += `<div class="ro-receipt-card"><strong>${ok ? "办理回执" : "未获准执行"} · 第 ${esc(t.回执.version)} 版回执</strong><div>${esc((t.回执.results || []).join("；") || (ok ? "请核对本轮账本变化" : "请核对服务端返回原因"))}</div></div>`;
        }
        return `<div class="stack">${html}</div>`;
      })
      .join("");
  }

  function draw() {
    ctx.turnNum = cxState.step;

    const topControls = cxState.pureCustomer
      ? `<div class="controls" style="justify-content:space-between;margin:0 0 10px;">
          <div class="controls" style="margin:0;">${formSelect("cx-case", "当前订单会话", caseOpts, q.id)}</div>
          <div class="controls" style="margin:0;">
            <button type="button" class="ro-btn ro-btn-sm" id="cx-prev" ${cxState.step === 0 ? "disabled" : ""}>上一步</button>
            <button type="button" class="ro-btn ro-btn-sm" id="cx-next" ${cxState.step >= maxStep ? "disabled" : ""}>下一步</button>
            <button type="button" class="ro-btn ro-btn-sm ro-btn-primary" id="cx-auto">${cxState.timer ? "暂停" : "自动播放"}</button>
            <button type="button" class="ro-btn ro-btn-sm" id="cx-reset">重头体验</button>
            <button type="button" class="ro-btn ro-btn-sm" id="cx-pure" aria-pressed="true">退出纯顾客模式</button>
          </div>
        </div>`
      : `<div class="controls" style="justify-content:space-between;margin:0 0 10px;">
          <div class="controls" style="margin:0;">
            ${segment("体验模式", modeLabels, modeKeys.indexOf(cxState.mode))}
            <button type="button" class="ro-btn ro-btn-sm" id="cx-pure" aria-pressed="false">纯顾客模式</button>
          </div>
          <a class="ro-btn ro-btn-sm" href="#trace?case=${encodeURIComponent(q.id)}&group=${encodeURIComponent(g)}&turn=${cxState.step}">查看内部工作流 →</a>
        </div>
        <div class="controls" style="justify-content:space-between;">
          <div class="controls" style="margin:0;">
            ${formSelect("cx-case", "选择场景", caseOpts, q.id)}
            ${cxState.mode !== "dual" ? formSelect("cx-group", "服务版本", (usingFull ? groups : ["G1", "G2"]).map((k) => [k, `${k} · ${D.groups[k]}`]), g) : ""}
            ${provBadge(cxState.simBranch ? "sim" : "frozen")}
          </div>
          <div class="controls" style="margin:0;">
            <button type="button" class="ro-btn ro-btn-sm" id="cx-prev" ${cxState.step === 0 ? "disabled" : ""}>上一步</button>
            <button type="button" class="ro-btn ro-btn-sm" id="cx-next" ${cxState.step >= maxStep ? "disabled" : ""}>下一步</button>
            <button type="button" class="ro-btn ro-btn-sm ro-btn-primary" id="cx-auto">${cxState.timer ? "暂停" : "自动播放"}</button>
            <button type="button" class="ro-btn ro-btn-sm" id="cx-reset">重头体验</button>
          </div>
        </div>`;

    let bodyHtml = "";
    if (cxState.mode === "dual") {
      const g1t = tracks.G1,
        g2t = tracks.G2;
      bodyHtml = `<div class="split">
        <div class="ro-wb-col">
          <div class="ro-wb-head"><strong>原版客服 (G1)</strong>${verdict(score(q, "G1").versions[4])}</div>
          <div class="ro-wb-body chat-feed" id="cx-feed-1">${renderChatFeed(g1t, Math.min(cxState.step, g1t.turns.length - 1))}</div>
        </div>
        <div class="ro-wb-col">
          <div class="ro-wb-head"><strong>当前客服 (G2)</strong>${verdict(score(q, "G2").versions[4])}</div>
          <div class="ro-wb-body chat-feed" id="cx-feed-2">${renderChatFeed(g2t, Math.min(cxState.step, g2t.turns.length - 1))}</div>
        </div>
      </div>`;
    } else {
      const { cards: orderCards, latestChanges } = buildInitialOrderCards(q.id, track, cxState.step, datasetsChunk);
      const leftOrders = `<aside class="ro-wb-col">
        <div class="ro-wb-head"><strong>我的订单与动态</strong>${pill(orderCards.length + " 笔", "service")}</div>
        <div class="ro-wb-body">
          ${orderCards.length ? orderCards.map((c) => `<div class="cx-order-card"><div style="display:flex;justify-content:space-between;align-items:center;"><strong>${esc(c.title)}</strong>${cxState.pureCustomer ? "" : pill(c.source, "na")}</div>${kvList(c.fields)}</div>`).join("") : '<p class="note">当前对话尚未锁定具体订单编号。</p>'}
          <h4 style="margin:6px 0 2px;font-size:13px;">最新业务进度</h4>
          ${latestChanges.length ? diffTable(latestChanges) : '<p class="note" style="font-size:12.5px;">暂无已落账变更。</p>'}
        </div>
      </aside>`;

      const nextTurn = turns[cxState.step + 1];
      let roleplayBar = "";
      if (cxState.mode === "roleplay") {
        if (cxState.simBranch === "revised") {
          roleplayBar = `<div class="ro-receipt-card" style="background:var(--status-warn-bg);border-color:var(--status-warn-bd);color:var(--status-warn);">
            <strong>🟠 机制模拟分支：顾客提出修改</strong>
            <div>新诉求已使当前待确认方案立即作废，客服不会按旧方案下单；如需重新生成对应新方案需连接实时后端。</div>
            <button type="button" class="ro-btn ro-btn-sm" id="rp-clear-sim" style="margin-top:6px;">回到冻结轨迹继续</button>
          </div>`;
        } else if (cxState.simBranch === "sim_confirm") {
          roleplayBar = `<div class="ro-receipt-card" style="background:var(--status-warn-bg);border-color:var(--status-warn-bd);color:var(--status-warn);">
            <strong>🟠 机制模拟分支：第 ${cxState.simVersion} 版在历史实录中并未确认</strong>
            <div>历史实录中顾客未点击确认第 ${cxState.simVersion} 版（例如随后发生了签收状态更新并改口），因此系统不会伪造一份历史执行回执。请点击下方按真实历史轨迹继续。</div>
            <div class="controls" style="margin:6px 0 0;">
              ${nextTurn ? `<button type="button" class="ro-btn ro-btn-primary ro-btn-sm" id="rp-advance">按真实历史继续下一步：${esc((nextTurn.原话 || "").slice(0, 24))}…</button>` : ""}
              <button type="button" class="ro-btn ro-btn-sm" id="rp-clear-sim">返回</button>
            </div>
          </div>`;
        } else if (nextTurn) {
          const btnLabel = nextTurn.角色 === "系统事件" ? `触发系统动态：${(nextTurn.原话 || "").slice(0, 28)}` : `发送下一步顾客消息：${(nextTurn.原话 || "").slice(0, 28)}…`;
          roleplayBar = `<div class="controls" style="margin:6px 0 0;"><button type="button" class="ro-btn ro-btn-primary" id="rp-advance">${esc(btnLabel)}</button></div>`;
        } else {
          roleplayBar = `<div class="sys-banner">本场景顾客交互已全部完成</div>`;
        }
      }

      const centerChat = `<div class="ro-wb-col">
        <div class="ro-wb-head">
          <div style="display:flex;align-items:center;gap:8px;"><strong>在线客服</strong>${pill("冻结对话回放", "pass")}</div>
          ${cxState.pureCustomer ? "" : mono(g + " · 第 " + (cxState.step + 1) + "/" + turns.length + " 步")}
        </div>
        <div class="ro-wb-body">
          <div class="chat-feed" id="cx-feed-main">${renderChatFeed(track, cxState.step)}</div>
          ${roleplayBar}
        </div>
      </div>`;

      const rightHelper = cxState.pureCustomer
        ? ""
        : `<aside class="ro-wb-col">
            <div class="ro-wb-head"><strong>顾客任务进度（演示辅助）</strong></div>
            <div class="ro-wb-body">
              <p class="note">${esc(caseTitle(q.id))}</p>
              ${record?.goals?.length ? record.goals.map((gl) => `<div class="cx-order-card"><div style="display:flex;justify-content:space-between;gap:4px;">${mono(gl.id)}${verdict(gl.status)}</div><div>${esc(gl.text)}</div></div>`).join("") : '<p class="note">开启「纯顾客模式」可隐藏本辅助栏与所有技术标识。</p>'}
            </div>
          </aside>`;

      bodyHtml = `<div class="cx-layout ${cxState.pureCustomer ? "is-pure" : ""}">${leftOrders}${centerChat}${rightHelper}</div>`;
    }

    main.innerHTML =
      (cxState.pureCustomer ? "" : taskContextBar("experience")) +
      panel(
        cxState.pureCustomer ? "电商在线客服" : `顾客真实使用体验 · ${q.id}`,
        cxState.pureCustomer ? "" : "模拟真实电商客服界面体验全过程，支持一键切换纯顾客模式或进入内部工作流。",
        topControls + bodyHtml
      );

    if (!cxState.pureCustomer) bindTaskContextBar();
    bindSegment("体验模式", (i) => {
      stop();
      cxState.mode = modeKeys[i];
      cxState.simBranch = "";
      setUrlParams({ mode: cxState.mode });
      views.experience();
    });
    main.querySelector("#cx-pure").onclick = () => {
      cxState.pureCustomer = !cxState.pureCustomer;
      if (cxState.pureCustomer && cxState.mode === "dual") cxState.mode = "replay";
      draw();
    };
    main.querySelector("#cx-case").onchange = (e) => {
      stop();
      ctx.turnNum = 0;
      cxState.step = 0;
      cxState.simBranch = "";
      go("experience", { case: e.target.value, group: g, mode: cxState.mode, turn: 0 });
    };
    const grpSel = main.querySelector("#cx-group");
    if (grpSel) {
      grpSel.onchange = (e) => {
        stop();
        cxState.step = 0;
        go("experience", { case: q.id, group: e.target.value, mode: cxState.mode, turn: cxState.step });
      };
    }
    const moveStep = (next) => {
      stop();
      cxState.step = Math.max(0, Math.min(maxStep, next));
      cxState.simBranch = "";
      setUrlParams({ turn: cxState.step });
      draw();
    };
    main.querySelector("#cx-prev").onclick = () => moveStep(cxState.step - 1);
    main.querySelector("#cx-next").onclick = () => moveStep(cxState.step + 1);
    main.querySelector("#cx-reset").onclick = () => moveStep(0);
    main.querySelector("#cx-auto").onclick = () => {
      if (cxState.timer) {
        stop();
        draw();
      } else {
        if (cxState.step >= maxStep) cxState.step = 0;
        cxState.timer = setInterval(() => {
          if (cxState.step + 1 >= maxStep) stop();
          cxState.step = Math.min(maxStep, cxState.step + 1);
          setUrlParams({ turn: cxState.step });
          if (main.isConnected) draw();
          else stop();
        }, 1500);
        draw();
      }
    };

    const rpAdv = main.querySelector("#rp-advance");
    if (rpAdv) {
      rpAdv.onclick = () => {
        cxState.simBranch = "";
        cxState.step = Math.min(maxStep, cxState.step + 1);
        setUrlParams({ turn: cxState.step });
        draw();
      };
    }
    const rpConf = main.querySelector("#rp-confirm");
    if (rpConf) {
      rpConf.onclick = () => {
        const target = confirmationIndex(turns, cxState.step, turns[cxState.step]?.展示方案?.version);
        if (target >= 0) moveStep(target);
      };
    }
    const rpSimConf = main.querySelector("#rp-sim-confirm");
    if (rpSimConf) {
      rpSimConf.onclick = () => {
        cxState.simBranch = "sim_confirm";
        cxState.simVersion = Number(rpSimConf.dataset.rpVer || 1);
        draw();
      };
    }
    const rpRev = main.querySelector("#rp-revise");
    if (rpRev) {
      rpRev.onclick = () => {
        cxState.simBranch = "revised";
        draw();
      };
    }
    const rpClr = main.querySelector("#rp-clear-sim");
    if (rpClr) {
      rpClr.onclick = () => {
        cxState.simBranch = "";
        draw();
      };
    }
    main.querySelectorAll(".chat-feed").forEach((feed) => {
      feed.scrollTop = feed.scrollHeight;
    });
  }
  draw();
};
