"use strict";
/* 04 Agent 执行追踪：106 题 × 6 组三栏真实执行流、时序交织、节点透视与结果总结 */

const trState = {
  step: 0,
  bottomTab: 0,
  timer: null,
  privacy: false,
  compareGroup: "",
  lastKey: ""
};

const TRACE_STAGES = [
  ["recv", "接收顾客消息", "customer"],
  ["prefetch", "服务端规则预查", "service"],
  ["context", "上下文构建", "service"],
  ["model", "模型决策", "model"],
  ["tool", "业务工具执行", "service"],
  ["needs", "多需求 / 预约等待", "service"],
  ["plan", "结构化拟案与预检", "service"],
  ["confirm", "顾客版本确认", "customer"],
  ["tx", "事务提交与落账", "storage"],
  ["reply", "客服最终答复", "model"]
];

function classifyEventStage(ev) {
  const s = ev.tool || ev.args?.operation || ev.stage || "";
  if (s === "接收消息") return "recv";
  if (ev.origin === "服务预算内查询" || ev.origin === "服务端" || s === "service_step") return "prefetch";
  if (s === "register_needs" || s.includes("booking_wait")) return "needs";
  if (s === "propose_plan" || s === "执行前检查" || s === "等待确认") return "plan";
  if (s === "用户确认" || s === "click_confirm") return "confirm";
  if (s === "业务工具执行") return "tx";
  return "tool";
}

/* 依据版本锚点、系统事件过滤与单调插值，把服务侧事件轮序和无轮序确认事件精确映射到 turns[ti] */
function mapEventsAndQueriesToTurns(track) {
  const turns = track.turns || [];
  const events = track.events || [];
  const queries = track.queries || [];

  const planTurnIdx = new Map();
  const confirmTurnIdx = new Map();
  const turnNumToIdx = new Map();
  const nonSysIndices = [];

  turns.forEach((t, ti) => {
    if (t.轮次 != null && !turnNumToIdx.has(t.轮次)) turnNumToIdx.set(t.轮次, ti);
    if (t.角色 !== "系统事件" && (t.轮次 ?? 0) > 0 && (!t.角色?.endsWith("操作") || t.回执)) nonSysIndices.push(ti);
    if (t.展示方案?.version != null && !planTurnIdx.has(t.展示方案.version)) {
      planTurnIdx.set(t.展示方案.version, ti);
    }
    const cv = t.确认版本 ?? t.回执?.version;
    if (cv != null && !confirmTurnIdx.has(cv)) {
      confirmTurnIdx.set(cv, ti);
    }
  });

  // 区分「按时序的工具请求（已使用对话轮次）」与「服务实际事件（使用服务接收序号）」
  const srvOrders = new Set();
  const srvGroups = new Map();
  for (const ev of events) {
    const isSeqReq = ev.origin === "顾客" && ev.stage === "click_confirm" && ev.args?.operation === undefined && ev.tool === undefined;
    const isDirectTurnIndexed = "args" in ev && !("stage" in ev && ["接收消息", "查询工具", "执行前检查", "等待确认", "用户确认", "业务工具执行"].includes(ev.stage));
    if (!isSeqReq && !isDirectTurnIndexed && ev.事件轮序 != null) {
      srvOrders.add(ev.事件轮序);
      if (!srvGroups.has(ev.事件轮序)) srvGroups.set(ev.事件轮序, []);
      srvGroups.get(ev.事件轮序).push(ev);
    }
  }

  const sortedOrders = [...srvOrders].sort((a, b) => a - b);
  const srvOrderToIdx = new Map();

  // 第一步：建立硬版本锚点（等待确认(v) -> 对应草案轮；业务工具执行(v) -> 对应确认/回执轮）
  for (const k of sortedOrders) {
    const grp = srvGroups.get(k);
    const waitEv = grp.find((e) => e.stage === "等待确认" && e.version != null);
    const execEv = grp.find((e) => e.stage === "业务工具执行" && e.version != null);
    if (turns[0]?.角色 && nonSysIndices[k - 1] != null) {
      srvOrderToIdx.set(k, nonSysIndices[k - 1]);
      continue;
    }
    if (waitEv && planTurnIdx.has(waitEv.version)) {
      srvOrderToIdx.set(k, planTurnIdx.get(waitEv.version));
    } else if (execEv && confirmTurnIdx.has(execEv.version)) {
      srvOrderToIdx.set(k, confirmTurnIdx.get(execEv.version));
    }
  }

  // 第二步：对未锚定的服务轮序，在相邻锚点之间单调插值（优先按非系统用户轮对齐）
  const hasGreeting = turns[0]?.轮次 === 0;
  if (!hasGreeting && sortedOrders.length && sortedOrders.every((k, idx) => k === idx + 1) && nonSysIndices.length >= sortedOrders.length) {
    // 自建客服格式：服务事件轮序 1,2,3... 直接对应第 1,2,3... 个非系统用户轮
    for (const k of sortedOrders) {
      if (!srvOrderToIdx.has(k)) {
        const candidate = nonSysIndices[k - 1];
        srvOrderToIdx.set(k, candidate);
      }
    }
  } else {
    for (let idx = 0; idx < sortedOrders.length; idx++) {
      const k = sortedOrders[idx];
      if (srvOrderToIdx.has(k)) continue;
      let prevIdx = -1,
        prevK = 0;
      for (let p = idx - 1; p >= 0; p--) {
        if (srvOrderToIdx.has(sortedOrders[p])) {
          prevK = sortedOrders[p];
          prevIdx = srvOrderToIdx.get(prevK);
          break;
        }
      }
      let nextIdx = turns.length,
        nextK = null;
      for (let n = idx + 1; n < sortedOrders.length; n++) {
        if (srvOrderToIdx.has(sortedOrders[n])) {
          nextK = sortedOrders[n];
          nextIdx = srvOrderToIdx.get(nextK);
          break;
        }
      }
      let guess;
      if (prevIdx >= 0) {
        guess = prevIdx + (k - prevK);
      } else if (nextK != null) {
        guess = nextIdx - (nextK - k);
      } else {
        guess = nonSysIndices[k - 1] ?? (hasGreeting ? k : k - 1);
      }
      const lo = prevIdx >= 0 ? prevIdx + 1 : hasGreeting && turns.length > 1 ? 1 : 0;
      const hi = nextIdx < turns.length ? Math.max(lo, nextIdx - 1) : Math.max(0, turns.length - 1);
      srvOrderToIdx.set(k, Math.max(lo, Math.min(hi, guess)));
    }
  }

  const confirmations = turns.map((t, i) => t.回执?.version != null ? i : -1).filter((i) => i >= 0);
  let confirmed = 0;
  // 第三步：归属每一条事件到精确的 turnIdx
  const eventsByTurn = turns.map(() => []);
  for (const ev of events) {
    let ti = null;
    if (ev.stage === "用户确认" && confirmations[confirmed] != null) {
      ti = confirmations[confirmed++];
    } else if (ev.stage === "用户确认" || ev.stage === "click_confirm" || ev.tool === "click_confirm" || (ev.事件轮序 == null && ev.version != null)) {
      const v = ev.version ?? ev.args?.version;
      if (v != null && confirmTurnIdx.has(v)) {
        ti = confirmTurnIdx.get(v);
      } else if (v != null && planTurnIdx.has(v)) {
        const pIdx = planTurnIdx.get(v);
        ti = pIdx + 1 < turns.length ? pIdx + 1 : pIdx;
      } else {
        ti = turns.findIndex((t) => t.确认版本 != null || t.回执 != null);
        if (ti < 0) ti = Math.max(0, turns.length - 1);
      }
    } else if (ev.事件轮序 != null) {
      const isSrvEvent = ["接收消息", "查询工具", "执行前检查", "等待确认", "用户确认", "业务工具执行"].includes(ev.stage);
      if (isSrvEvent && srvOrderToIdx.has(ev.事件轮序)) {
        ti = srvOrderToIdx.get(ev.事件轮序);
      } else if (turnNumToIdx.has(ev.事件轮序)) {
        ti = turnNumToIdx.get(ev.事件轮序);
      } else if (srvOrderToIdx.has(ev.事件轮序)) {
        ti = srvOrderToIdx.get(ev.事件轮序);
      }
    }
    if (ti == null || ti < 0 || ti >= turns.length) {
      ti = Math.max(0, turns.length - 1);
    }
    if (eventsByTurn[ti]) eventsByTurn[ti].push(ev);
  }

  // 第四步：优先把查询流水匹配到含同名工具事件的对应轮次，再兜底按服务/对话轮序归属
  const queriesByTurn = turns.map(() => []);
  const usedEvForQ = new Set();
  let lastMatchedTurn = 0;
  for (const q of queries) {
    let ti = null;
    for (let cand = lastMatchedTurn; cand < turns.length; cand++) {
      const hitIdx = eventsByTurn[cand].findIndex((ev, ei) => {
        const key = `${cand}-${ei}`;
        if (usedEvForQ.has(key)) return false;
        const evOrigin = ev.origin === "模型" ? "模型" : "服务";
        return (ev.tool || ev.stage) === q.工具 && evOrigin === q.来源;
      });
      if (hitIdx >= 0) {
        usedEvForQ.add(`${cand}-${hitIdx}`);
        ti = cand;
        lastMatchedTurn = cand;
        break;
      }
    }
    if (ti == null && q.用户轮 != null) {
      if (srvOrderToIdx.has(q.用户轮)) ti = srvOrderToIdx.get(q.用户轮);
      else if (turnNumToIdx.has(q.用户轮)) ti = turnNumToIdx.get(q.用户轮);
    }
    if (ti == null || ti < 0 || ti >= turns.length) {
      ti = nonSysIndices[0] ?? 0;
    }
    if (queriesByTurn[ti]) queriesByTurn[ti].push(q);
  }

  return { eventsByTurn, queriesByTurn };
}

function buildTraceTimeline(track, g) {
  const steps = [];
  const turns = track.turns || [];
  const modelSteps = track.modelSteps || [];
  const { eventsByTurn, queriesByTurn } = mapEventsAndQueriesToTurns(track);

  for (let ti = 0; ti < turns.length; ti++) {
    const t = turns[ti];
    const r = t.轮次 ?? ti;
    const isSysTurn = t.角色 === "系统事件";
    const evs = eventsByTurn[ti] || [];
    const qsTurn = queriesByTurn[ti] || [];
    const usedQ = new Set();

    const matchQuery = (toolKey, role) => {
      const originLabel = role === "model" ? "模型" : "服务";
      let m = qsTurn.find((q) => !usedQ.has(q) && q.工具 === toolKey && q.来源 === originLabel);
      if (!m) m = qsTurn.find((q) => !usedQ.has(q) && q.工具 === toolKey);
      if (m) usedQ.add(m);
      return m;
    };

    // 1. 顾客消息 / 系统事件
    if (t.原话) {
      steps.push({
        turnIdx: ti,
        turnNum: r,
        node: isSysTurn ? "tool" : t.确认版本 ? "confirm" : "recv",
        role: isSysTurn ? "service" : "customer",
        prov: "frozen",
        title: isSysTurn ? "系统环境事件" : t.确认版本 ? `第 ${r} 轮 · 顾客确认操作` : `第 ${r} 轮 · 顾客消息`,
        summary: (t.原话 || "").slice(0, 48),
        eid: t.eid,
        kind: "turn_in",
        data: t
      });
    }

    if (isSysTurn) {
      if (t.本轮账本变更?.length) {
        steps.push({
          turnIdx: ti,
          turnNum: r,
          node: "tx",
          role: "storage",
          prov: "frozen",
          title: "环境状态更新（账本变更）",
          summary: `变更 ${t.本轮账本变更.length} 个字段`,
          eid: t.eid,
          kind: "tx",
          data: t
        });
      }
      continue;
    }

    // 分组本轮事件：接收消息 / 预查 / 需求 / 模型的工具 / 预检等待 / 用户确认 / 业务执行
    const recvEvs = [],
      prefetchEvs = [],
      needsEvs = [],
      modelToolEvs = [],
      gateEvs = [],
      confirmEvs = [],
      execEvs = [];
    for (const ev of evs) {
      const node = classifyEventStage(ev);
      if (node === "recv") recvEvs.push(ev);
      else if (node === "prefetch") prefetchEvs.push(ev);
      else if (node === "needs") needsEvs.push(ev);
      else if (node === "plan") gateEvs.push(ev);
      else if (node === "confirm") confirmEvs.push(ev);
      else if (node === "tx") execEvs.push(ev);
      else modelToolEvs.push(ev);
    }

    const pushEventStep = (ev, forcedNode) => {
      const node = forcedNode || classifyEventStage(ev);
      const role = ev.origin === "顾客" || node === "confirm" ? "customer" : ev.origin === "模型" ? "model" : "service";
      const toolKey = ev.tool || ev.args?.operation || ev.stage || "事件";
      const qMatch = matchQuery(toolKey, role);
      const label = M.operations[toolKey] ? `${M.operations[toolKey]} (${toolKey})` : toolKey;
      steps.push({
        turnIdx: ti,
        turnNum: r,
        node,
        role,
        prov: "frozen",
        title: label,
        summary: ev.version != null ? `v${ev.version}` : qMatch?.毫秒 != null ? `耗时 ${qMatch.毫秒} ms` : ev.origin || "冻结事件",
        eid: ev.eid,
        kind: "event",
        data: { ev, query: qMatch }
      });
    };

    // 2. 接收消息与服务端预查
    recvEvs.forEach((ev) => pushEventStep(ev, "recv"));
    prefetchEvs.forEach((ev) => pushEventStep(ev, "prefetch"));

    // 3. 若本轮不是纯确认，插入上下文重建
    if (r > 0 && !t.确认版本 && !t.角色?.endsWith("操作") && !t.回执) {
      const strat = ["G2", "G5"].includes(g) ? "Context C" : g === "G1" ? "原生" : "Context A";
      steps.push({
        turnIdx: ti,
        turnNum: r,
        node: "context",
        role: "service",
        prov: "rebuilt",
        title: `构建上下文 (${strat})`,
        summary: "依据可见对话与草案重建窗口",
        eid: t.eid,
        kind: "context",
        data: { turnIdx: ti, strategy: strat }
      });
    }

    // 4. 模型决策与工具调用严格交织
    const mSteps = modelSteps.filter((ms) => (ms.turnIdx != null ? ms.turnIdx === ti : ms.轮次 === r));
    if (mSteps.length) {
      const usedToolIdx = new Set();
      mSteps.forEach((ms, mi) => {
        steps.push({
          turnIdx: ti,
          turnNum: r,
          node: "model",
          role: "model",
          prov: "frozen",
          title: `模型决策 #${mi + 1}`,
          summary: (ms.返回工具 || []).map((x) => M.operations[x.工具] || x.工具).join("、") || "生成回复文本",
          eid: ms.eid,
          kind: "model_call",
          data: ms
        });
        for (const rt of ms.返回工具 || []) {
          if (rt.工具 === "register_needs") {
            const ni = needsEvs.findIndex((e, idx) => !usedToolIdx.has("n" + idx));
            if (ni >= 0) {
              usedToolIdx.add("n" + ni);
              pushEventStep(needsEvs[ni], "needs");
            }
            continue;
          }
          if (rt.工具 === "propose_plan" || rt.工具 === "reply_with_booking_wait") continue;
          const evIdx = modelToolEvs.findIndex((e, idx) => !usedToolIdx.has("m" + idx) && (e.tool || e.args?.operation || e.stage) === rt.工具);
          if (evIdx >= 0) {
            usedToolIdx.add("m" + evIdx);
            pushEventStep(modelToolEvs[evIdx]);
          } else {
            const qMatch = matchQuery(rt.工具, "model");
            const label = M.operations[rt.工具] ? `${M.operations[rt.工具]} (${rt.工具})` : rt.工具;
            steps.push({
              turnIdx: ti,
              turnNum: r,
              node: "tool",
              role: "model",
              prov: "frozen",
              title: label,
              summary: qMatch?.毫秒 != null ? `耗时 ${qMatch.毫秒} ms` : "模型工具调用",
              eid: ms.eid,
              kind: "event",
              data: { ev: { tool: rt.工具, args: rt.参数, origin: "模型", eid: ms.eid }, query: qMatch }
            });
          }
        }
      });
      // 补足本轮未消费的模型事件/需求事件
      modelToolEvs.forEach((ev, idx) => {
        if (!usedToolIdx.has("m" + idx)) pushEventStep(ev);
      });
      needsEvs.forEach((ev, idx) => {
        if (!usedToolIdx.has("n" + idx)) pushEventStep(ev, "needs");
      });
    } else {
      // 未提供逐次模型调用时，保持原始事件顺序。
      const mixed = evs.filter((ev) => {
        const n = classifyEventStage(ev);
        return n === "tool" || n === "needs";
      });
      mixed.forEach((ev) => pushEventStep(ev));
    }

    // 补充本轮未匹配到服务事件的查询流水（属于该轮，不再堆到全剧末尾）
    for (const q of qsTurn.filter((x) => !usedQ.has(x))) {
      const label = M.operations[q.工具] ? `${M.operations[q.工具]} (${q.工具})` : q.工具;
      steps.push({
        turnIdx: ti,
        turnNum: r,
        node: q.来源 === "服务" ? "prefetch" : "tool",
        role: q.来源 === "服务" ? "service" : "model",
        prov: "frozen",
        title: label,
        summary: `${q.来源}查询${q.毫秒 != null ? " · " + q.毫秒 + " ms" : ""}`,
        eid: "流水",
        kind: "query",
        data: q
      });
    }

    // 5. 预检、等待确认与结构化草案展示
    gateEvs.forEach((ev) => pushEventStep(ev, "plan"));
    if (t.展示方案?.actions?.length && t.展示方案.phase === "待确认" && !t.回执) {
      steps.push({
        turnIdx: ti,
        turnNum: r,
        node: "plan",
        role: "service",
        prov: "frozen",
        title: `展示第 ${t.展示方案.version} 版办理草案`,
        summary: t.展示方案.actions.map((a) => M.operations[a.tool] || a.tool).join("、"),
        eid: t.eid,
        kind: "plan",
        data: t
      });
    }

    // 6. 客服可见答复（若本轮先展示方案再提示顾客核对，回复位于确认之前；若本轮是确认后执行，回复位于执行之后）
    const isPostConfirmTurn = Boolean(t.确认版本 || confirmEvs.length || execEvs.length || t.回执);
    if (!isPostConfirmTurn && t.答复) {
      steps.push({
        turnIdx: ti,
        turnNum: r,
        node: "reply",
        role: "model",
        prov: "frozen",
        title: `第 ${r} 轮 · 客服答复`,
        summary: (t.答复 || "").slice(0, 48),
        eid: t.eid,
        kind: "reply",
        data: t
      });
    }

    // 7. 用户确认 → 业务工具执行 → 事务执行回执/账本变更
    confirmEvs.forEach((ev) => pushEventStep(ev, "confirm"));
    if (t.确认版本 && !confirmEvs.length) {
      steps.push({
        turnIdx: ti,
        turnNum: r,
        node: "confirm",
        role: "customer",
        prov: "frozen",
        title: `顾客确认第 ${t.确认版本} 版`,
        summary: "版本授权通过",
        eid: t.eid,
        kind: "confirm",
        data: t
      });
    }
    execEvs.forEach((ev) => pushEventStep(ev, "tx"));
    if (t.回执 || t.本轮账本变更?.length) {
      steps.push({
        turnIdx: ti,
        turnNum: r,
        node: "tx",
        role: "storage",
        prov: "frozen",
        title: t.回执 ? `事务执行回执 (v${t.回执.version})` : "本轮账本变更",
        summary: t.本轮账本变更?.length ? `变更 ${t.本轮账本变更.length} 个字段` : t.回执?.allowed ? "落账成功" : "拦截",
        eid: t.eid,
        kind: "tx",
        data: t
      });
    }
    if (isPostConfirmTurn && t.答复) {
      steps.push({
        turnIdx: ti,
        turnNum: r,
        node: "reply",
        role: "model",
        prov: "frozen",
        title: `第 ${r} 轮 · 客服答复`,
        summary: (t.答复 || "").slice(0, 48),
        eid: t.eid,
        kind: "reply",
        data: t
      });
    }
  }

  if (!steps.length) {
    steps.push({ turnIdx: 0, turnNum: 0, node: "recv", role: "service", prov: "missing", title: "无步骤记录", summary: "当前分片未记录事件", eid: "—", kind: "empty", data: {} });
  }
  return steps;
}

function renderContextRebuild(track, turnIdx, g) {
  const turns = track.turns || [];
  const t = turns[turnIdx] || turns[0] || {};
  const earlier = turns.slice(0, turnIdx + 1).filter((x) => x.轮次 > 0 && x.角色 !== "系统事件");
  const strategy = ["G2", "G5"].includes(g) ? "C" : g === "G1" ? "原生" : "A";
  const ids = (s) => new Set((s || "").match(/〔(?:订单|编号)\d+〕|#?[\w-]*\d{4,}[\w-]*/g) || []);
  const needle = [...ids((t.原话 || "") + JSON.stringify(t.展示方案?.actions || []))];
  const older = earlier.slice(0, -3);
  const recovered = older.filter((u) => needle.some((id) => JSON.stringify(u).includes(id))).slice(-2);
  const marks = earlier.map((u, idx) => {
    const status = strategy !== "C" || idx >= earlier.length - 3 ? "保留" : recovered.includes(u) ? "编号回补" : "裁剪";
    return pill(`轮 ${u.轮次} · ${status}`, status === "裁剪" ? "na" : status === "编号回补" ? "service" : "model");
  });
  const inp = track.metrics?.客服输入 || 0,
    cached = track.metrics?.客服缓存输入 || 0,
    outp = track.metrics?.客服输出 || 0;
  const hitRate = inp ? ((100 * cached) / inp).toFixed(1) : "0.0";
  return `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
      <span>${pill("策略 " + strategy, strategy === "C" ? "service" : "model")} 依据可见顾客轮和活动草案推算</span>
      ${provBadge("rebuilt")}
    </div>
    <div class="kv-inline" style="margin-block:8px;">${marks.join("") || '<span class="note">开场白阶段，尚无历史用户轮。</span>'}</div>
    <div class="token-meter">
      <div class="token-meter-head"><span>累计输入 ${mono(fmt(inp))}</span><span>缓存命中 ${mono(fmt(cached) + " (" + hitRate + "%)")}</span><span>输出 ${mono(fmt(outp))}</span></div>
      <div class="track"><i class="role-service" style="width:${hitRate}%"></i></div>
    </div>`;
}

function renderTraceBusinessState(track, turnIdx) {
  const t = track.turns[turnIdx] || {};
  const { eventsByTurn } = mapEventsAndQueriesToTurns(track);
  const eventsUpto = [];
  for (let idx = 0; idx <= turnIdx; idx++) eventsUpto.push(...(eventsByTurn[idx] || []));
  const needs = eventsUpto.filter((e) => e.tool === "register_needs" && Array.isArray(e.回执)).at(-1)?.回执;
  const resolvedWait = eventsUpto.filter((e) => e.回执 && typeof e.回执 === "object" && "剩余等待" in e.回执).at(-1);
  const savedWait = eventsUpto.filter((e) => (e.tool === "reply_with_booking_wait" || e.tool === "record_booking_wait") && Array.isArray(e.args?.waits)).at(-1);
  const phaseLabel = t.回执?.allowed ? "完成" : t.确认版本 ? "已确认" : t.展示方案?.phase ?? "对话中";

  let waitHtml = '<p class="note">截至本轮无登记的预约等待项。</p>';
  if (resolvedWait) waitHtml = kvList(resolvedWait.回执);
  else if (savedWait) waitHtml = kvList(savedWait.args.waits);

  return `<p>phase ${pill(phaseLabel, phaseLabel === "完成" ? "pass" : phaseLabel === "待确认" ? "customer" : "model")} · version ${mono(t.回执?.version ?? t.确认版本 ?? t.展示方案?.version ?? 0)}</p>
    <h4>需求登记 needs</h4>
    ${needs ? table(["工具", "登记原话", "版本", "状态"], needs.map((r) => [mono(r.tool), esc(r.evidence), mono(r.source_revision), pill(r.status, statusRole(r.status))])) : '<p class="note">截至本轮未触发 register_needs 快照。</p>'}
    <h4>按单预约等待 scoped_wait</h4>
    ${waitHtml}`;
}

function renderStepInspector(step, track, g) {
  if (!step) return '<p class="note">无步骤信息。</p>';
  const head = `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
    <strong>${esc(step.title)}</strong>
    <div style="display:flex;gap:5px;align-items:center;">${provBadge(step.prov)}${mono(step.eid)}</div>
  </div>`;

  if (step.kind === "model_call") {
    const ms = step.data;
    return (
      head +
      kvList({
        模型配置: ms.模型 || M.verification?.实收模型配置?.[0]?.模型 || "未记录",
        ...(ms.用量 ? {
          输入Token: ms.用量.inputTokens, 其中缓存: ms.用量.cachedInputTokens, 输出Token: ms.用量.outputTokens,
          请求耗时: Number(ms.秒).toFixed(2) + " 秒", 轮次依据: ms.对齐
        } : {}),
        所属轮次: `第 ${step.turnNum} 轮`,
        末条输入角色: ms.末条输入角色 || "—",
        返回文本: ms.返回文本 || "（直接调用工具）"
      }) +
      box("模型返回工具动作", kvList(ms.返回工具 || [])) +
      (ms.调用索引 != null ? `<details data-request="${ms.调用索引}"><summary>完整输入、输出与用量 · 仅本地</summary><div></div></details>` :
        details("末条输入", `<div class="bubble-text">${esc(ms.末条输入 || "未记录")}</div>`))
    );
  }
  if (step.kind === "event") {
    const { ev, query } = step.data;
    return (
      head +
      kvList({
        工具或阶段: ev.tool || ev.stage,
        调用来源: ev.origin || (step.role === "service" ? "服务端" : "模型"),
        耗时: query?.毫秒 != null ? query.毫秒 + " ms" : "未单列耗时",
        输入参数: ev.args || query?.参数 || {},
        返回回执: ev.回执 ?? "当前事件未附完整回包"
      })
    );
  }
  if (step.kind === "query") return head + kvList(step.data);
  if (step.kind === "context") {
    return head + renderContextRebuild(track, step.data.turnIdx, g) + `<p class="note" style="margin-top:8px;">${provBadge("missing")} 注：完整底层系统 Prompt 原文未逐轮归档，此处仅基于冻结对话与草案重建窗口边界。</p>`;
  }
  if (step.kind === "plan") {
    const t = step.data;
    const prevPlan = (track.turns || []).slice(0, step.turnIdx).reverse().find((x) => x.展示方案?.actions?.length)?.展示方案;
    return (
      head +
      (t.展示方案 ? draft(t.展示方案, "", t.回执 ? "confirmed" : "") : kvList(t.ev || t)) +
      (prevPlan && t.展示方案 ? details(`对比上一版方案 (v${prevPlan.version})`, diffTable([["actions", prevPlan.actions, t.展示方案.actions]])) : "")
    );
  }
  if (step.kind === "tx") {
    const t = step.data;
    return head + (t.回执 ? box("事务执行回执", kvList(t.回执)) : "") + box("本轮账本变更 Diff", diffTable(t.本轮账本变更));
  }
  if (step.kind === "turn_in" || step.kind === "reply" || step.kind === "confirm") {
    const t = step.data;
    return (
      head +
      (t.角色 === "系统事件" ? `<div class="sys-banner">系统事件 · ${esc(t.原话)}</div>` : bubble(t.角色 || "顾客", t.原话, "customer")) +
      (t.答复 ? bubble("客服", t.答复, "model") : "")
    );
  }
  return head + kvList(step.data);
}

function renderSummaryCard(q, g, track, record) {
  const sc = score(q, g);
  const pass = sc.pass;
  const knownFail = !pass ? VERIFIED_FAILURES[q.id] : null;
  const goals = record?.goals || [];
  const failedGoals = goals.filter((x) => x.status === "未满足");
  const failedProc = Object.entries(record?.process || {}).filter(([, v]) => v[0] === "未满足");
  const passAlt = !pass ? groups.find((alt) => score(q, alt).pass) : null;

  return `<section class="ro-panel" style="border-color:${pass ? "var(--status-pass-bd)" : "var(--status-fail-bd)"};">
    <div class="ro-panel-head">
      <div>
        <h2>本题执行结果总结 · ${mono(q.id)} (${esc(g)}) ${verdict(sc.versions[4])}</h2>
        <p class="ro-panel-sub">${esc(caseTitle(q.id))}</p>
      </div>
      <div class="controls" style="margin:0;">
        ${!pass ? `<button type="button" class="ro-btn ro-btn-sm" id="tr-jump-last">定位最后一步</button>` : ""}
        ${passAlt ? `<a class="ro-btn ro-btn-sm ro-btn-primary" href="#trace?case=${encodeURIComponent(q.id)}&group=${encodeURIComponent(passAlt)}">查看通过组 (${esc(passAlt)}) 轨迹</a>` : ""}
        <a class="ro-btn ro-btn-sm" href="#analysis?sub=audit&case=${encodeURIComponent(q.id)}&group=${encodeURIComponent(g)}">查看完整判分证据</a>
      </div>
    </div>
    <div class="split">
      <div class="box">
        <h4>业务目标与过程核验（${mono(sc.counts[0] + "/" + sc.counts[1])} 达成）</h4>
        ${
          goals.length
            ? `<div class="stack">${goals.map((gl) => `<div>${verdict(gl.status)} ${mono(gl.id)} ${esc(gl.text)}<div class="note">${esc(gl.reason)}</div></div>`).join("")}</div>`
            : `<p class="note">公开脱敏版仅展示目标汇总：${mono(sc.counts[0] + "/" + sc.counts[1])} 达成（完整条款文本见本地完整版）。</p>`
        }
        ${!pass && knownFail ? `<div class="ro-receipt-card" style="margin-top:10px;background:var(--status-fail-bg);border-color:var(--status-fail-bd);color:var(--status-fail);"><strong>${esc(knownFail.badge)} · ${esc(knownFail.category)}</strong><div>${esc(knownFail.summary)}</div><div class="mono" style="margin-top:4px;">失败位置：${esc(knownFail.spot)}</div></div>` : ""}
        ${!pass && !knownFail && (failedGoals.length || failedProc.length) ? `<div class="ro-receipt-card" style="margin-top:10px;background:var(--status-fail-bg);border-color:var(--status-fail-bd);color:var(--status-fail);"><strong>未通过项定位</strong><div>未满足目标：${mono(failedGoals.map((x) => x.id).join("、") || "无")} · 未满足过程：${mono(failedProc.map(([k]) => k).join("、") || "无")}</div></div>` : ""}
      </div>
      <div class="box">
        <h4>冻结调用统计（来自逐位置成本）</h4>
        ${kvList({
          实验组: `${g} · ${D.groups[g]}`,
          模型调用记录: (track.modelSteps || []).length ? `已归档 ${track.modelSteps.length} 步模型交互（🟢 冻结实录）` : "未单列逐步模型指令（⚪ 仅存服务事件与工具轨迹）",
          客服请求次数: fmt(sc.cost.客服请求),
          输入Token: fmt(sc.cost.客服输入),
          缓存命中Token: fmt(sc.cost.客服缓存输入),
          输出Token: fmt(sc.cost.客服输出),
          服务发起查询: `${sc.cost.服务发起查询}（开场 ${sc.cost.服务开场查询} + 后续 ${sc.cost.服务后续查询}）`,
          模型发起查询: sc.cost.模型发起查询,
          本次耗时秒: sc.cost.本次用时秒
        })}
      </div>
    </div>
  </section>`;
}

views.trace = async () => {
  const stop = () => {
    clearInterval(trState.timer);
    trState.timer = null;
  };
  cleanup = stop;

  const q = qs.get(ctx.caseId) || questions[0];
  const g = ctx.group;
  const choices = D.local && !trState.privacy ? questions : questions.filter((item) => D.cases[item.id]);
  const qIndex = choices.findIndex((x) => x.id === q.id);
  const prevQ = choices[(qIndex - 1 + choices.length) % choices.length];
  const nextQ = choices[(qIndex + 1) % choices.length];

  let record = null,
    track = null,
    cmpTrack = null;

  if (D.local && !trState.privacy) {
    main.innerHTML = taskContextBar("trace") + panel("Agent 执行追踪", "正在按需加载冻结轨迹分片…", '<p class="note">读取中…</p>');
    bindTaskContextBar();
    try {
      const data = await chunk(q.suite);
      if (!main.isConnected) return;
      record = data[`${q.id}-${g}-R1`];
      track = unpackTrack(record);
      if (trState.compareGroup && trState.compareGroup !== g) {
        cmpTrack = unpackTrack(data[`${q.id}-${trState.compareGroup}-R1`]);
      }
    } catch (e) {
      main.innerHTML = taskContextBar("trace") + panel("Agent 执行追踪", "", `<p class="note">${esc(e.message)}</p>`);
      bindTaskContextBar();
      return;
    }
  } else if (D.cases[q.id]?.tracks?.[g]) {
    track = D.cases[q.id].tracks[g];
    if (trState.compareGroup && D.cases[q.id].tracks[trState.compareGroup]) {
      cmpTrack = D.cases[q.id].tracks[trState.compareGroup];
    }
  } else {
    main.innerHTML =
      taskContextBar("trace") +
      panel(
        "Agent 执行追踪",
        "当前为公开脱敏版（内嵌 6 道代表题的 G1/G2 完整轨迹；全部 106 题 × 6 组 = 636 份冻结轨迹保存在本地完整版）。",
        `<div class="controls">${D.local ? '<button class="ro-btn ro-btn-sm" id="show-full">切回本题完整轨迹</button>' : ""}
        ${Object.keys(D.cases).map((id) => `<a class="ro-btn ro-btn-sm" href="#trace?case=${encodeURIComponent(id)}&group=${g === "G1" ? "G1" : "G2"}">${mono(id)} ${esc(caseTitle(id))}</a>`).join("")}</div>`
      );
    const full = main.querySelector("#show-full");
    if (full) full.onclick = () => { trState.privacy = false; views.trace(); };
    bindTaskContextBar();
    return;
  }

  const steps = buildTraceTimeline(track, g);
  const curKey = `${q.id}-${g}-${trState.privacy}`;
  const curStepTurn = steps[trState.step]?.turnIdx ?? 0;
  const urlTurn = params.has("turn") ? Number(params.get("turn")) : null;
  if (curKey !== trState.lastKey || (urlTurn !== null && Number.isFinite(urlTurn) && urlTurn !== curStepTurn)) {
    trState.lastKey = curKey;
    if (ctx.turnNum > 0) {
        const targetIdx = steps.findIndex((s) => s.turnIdx === ctx.turnNum);
      trState.step = targetIdx >= 0 ? targetIdx : steps.length - 1;
    } else {
      trState.step = 0;
    }
  }
  if (trState.step >= steps.length) trState.step = steps.length - 1;

  const caseOpts = choices.map((x) => [x.id, `${x.id} · ${caseTitle(x.id)}`]);
  const groupOpts = (D.local && !trState.privacy ? groups : ["G1", "G2"]).map((k) => [k, `${k} · ${D.groups[k]}`]);

  const setStep = (nextIdx) => {
    trState.step = Math.max(0, Math.min(steps.length - 1, nextIdx));
    ctx.turnNum = steps[trState.step]?.turnIdx ?? 0;
    setUrlParams({ turn: ctx.turnNum });
  };

  const onKey = (e) => {
    if (["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) return;
    if (e.key === "ArrowLeft") {
      stop();
      setStep(trState.step - 1);
      draw();
    } else if (e.key === "ArrowRight") {
      stop();
      setStep(trState.step + 1);
      draw();
    } else if (e.key === " ") {
      e.preventDefault();
      togglePlay();
    }
  };
  addEventListener("keydown", onKey);
  cleanup = () => {
    stop();
    removeEventListener("keydown", onKey);
  };

  function togglePlay() {
    if (trState.timer) stop();
    else {
      if (trState.step >= steps.length - 1) setStep(0);
      trState.timer = setInterval(() => {
        if (trState.step + 1 >= steps.length - 1) stop();
        setStep(trState.step + 1);
        if (main.isConnected) draw();
        else stop();
      }, 1200);
    }
    draw();
  }

  function draw() {
    const cur = steps[trState.step];
    ctx.turnNum = cur.turnIdx ?? 0;
    const visitedNodes = new Set(steps.slice(0, trState.step + 1).map((s) => s.node));
    const curTurn = track.turns[cur.turnIdx] || track.turns[0] || {};
    const modelNotice = track.modelSteps?.length
      ? provBadge("frozen") + ` 最终对话 ${track.modelSteps.length} 次模型调用 · 点击模型决策查看详情`
      : provBadge("missing") + " 当前视角仅显示服务事件与工具轨迹";

    const topCtrls = `<div class="controls" style="justify-content:space-between;margin-top:0;">
      <div class="controls" style="margin:0;">
        ${formSelect("tr-case", "题目", caseOpts, q.id)}
        ${formSelect("tr-group", "实验组", groupOpts, g)}
        ${formSelect("tr-cmp", "对比组", [["", "关闭对比"], ...groupOpts.filter(([k]) => k !== g)], trState.compareGroup)}
        ${D.local && D.cases[q.id] ? `<button type="button" class="ro-btn ro-btn-sm" id="tr-priv">${trState.privacy ? "切回本地完整轨迹" : "切到脱敏视角"}</button>` : ""}
      </div>
      <div class="controls" style="margin:0;">
        <a class="ro-btn ro-btn-sm" href="#trace?case=${encodeURIComponent(prevQ.id)}&group=${encodeURIComponent(g)}">← 上一题 (${esc(prevQ.id)})</a>
        <a class="ro-btn ro-btn-sm" href="#trace?case=${encodeURIComponent(nextQ.id)}&group=${encodeURIComponent(g)}">下一题 (${esc(nextQ.id)}) →</a>
      </div>
    </div>
    <p class="note" style="margin:0 0 10px;">${modelNotice}</p>`;

    const timelineHtml = `<div class="ro-wb-col">
      <div class="ro-wb-head"><strong>执行时间线</strong><span class="mono">${steps.length} 步</span></div>
      <div class="ro-wb-body trace-timeline">
        ${steps
          .map(
            (st, idx) => `<button type="button" class="trace-step-btn" data-tr-step="${idx}" ${idx === trState.step ? 'aria-current="step"' : ""}>
              <div style="display:flex;justify-content:space-between;gap:4px;align-items:center;">
                <span>${pill(st.role === "customer" ? "顾客" : st.role === "model" ? "模型" : st.role === "storage" ? "账本" : "服务", st.role)}</span>
                ${provBadge(st.prov)}
              </div>
              <strong>${esc(st.title)}</strong>
              <small class="note">${esc(st.summary)}</small>
            </button>`
          )
          .join("")}
      </div>
    </div>`;

    const centerHtml = `<div class="ro-wb-col">
      <div class="ro-wb-head"><strong>当前工作流状态</strong>${pill("对话轮 " + (cur.turnNum ?? 0), "model")}</div>
      <div class="ro-wb-body">
        <div class="trace-stage-nodes">
          ${TRACE_STAGES.map(([nid, label, role]) => {
            const isAct = cur.node === nid;
            const isVis = visitedNodes.has(nid);
            return `<div class="trace-stage-node ${isVis ? "is-visited" : ""} ${isAct ? "is-active" : ""}">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:4px;">
                <span>${esc(label)}</span>${isAct ? pill("执行中", role) : ""}
              </div>
            </div>`;
          }).join("")}
        </div>
        <div class="box" style="background:var(--bg-subtle);">
          <h4 style="margin:0 0 8px;">当前轮可见对话与草案快照</h4>
          ${curTurn.角色 === "系统事件" ? `<div class="sys-banner">系统事件 · ${esc(curTurn.原话)}</div>` : bubble(curTurn.角色 || "顾客", curTurn.原话, "customer")}
          ${curTurn.答复 ? bubble("客服", curTurn.答复, "model") : ""}
          ${curTurn.展示方案 ? draft(curTurn.展示方案, "", curTurn.回执 ? "confirmed" : "") : ""}
        </div>
      </div>
    </div>`;

    const rightHtml = `<aside class="ro-wb-col">
      <div class="ro-wb-head"><strong>节点执行详情</strong>${mono(cur.eid)}</div>
      <div class="ro-wb-body">${renderStepInspector(cur, track, g)}</div>
    </aside>`;

    const playerBar = `<div class="box" style="margin-top:14px;">
      <div class="controls" style="justify-content:space-between;margin:0 0 8px;">
        <div class="controls" style="margin:0;">
          <button type="button" class="ro-btn ro-btn-sm" id="tr-first" ${trState.step === 0 ? "disabled" : ""}>|◀</button>
          <button type="button" class="ro-btn ro-btn-sm" id="tr-prev" ${trState.step === 0 ? "disabled" : ""}>上一步</button>
          <button type="button" class="ro-btn ro-btn-sm ro-btn-primary" id="tr-play">${trState.timer ? "暂停 (Space)" : "播放"}</button>
          <button type="button" class="ro-btn ro-btn-sm" id="tr-next" ${trState.step >= steps.length - 1 ? "disabled" : ""}>下一步</button>
          <button type="button" class="ro-btn ro-btn-sm" id="tr-last" ${trState.step >= steps.length - 1 ? "disabled" : ""}>▶|</button>
        </div>
        <span class="mono">步骤 ${trState.step + 1} / ${steps.length}</span>
      </div>
      <input id="tr-seek" type="range" min="1" max="${steps.length}" value="${trState.step + 1}" style="width:100%;">
    </div>`;

    const bottomPanes = [
      () =>
        box("查询流水与工具触发次数", `<div class="tool-pills" style="margin-bottom:10px;">${Object.entries(track.tools || {}).map(([k, v]) => pill(`${k} ×${v}`, v > 0 ? "service" : "na")).join("")}</div>` + table(["用户轮", "来源", "工具", "耗时", "参数"], (track.queries || []).map((x) => [mono(x.用户轮 ?? "—"), pill(x.来源, x.来源 === "服务" ? "service" : "model"), mono(x.工具), mono(x.毫秒 != null ? x.毫秒 + " ms" : "—"), kvList(x.参数)]))),
      () => `<div class="split">${box("需求与预约状态", renderTraceBusinessState(track, cur.turnIdx))}${box("重建上下文窗口", renderContextRebuild(track, cur.turnIdx, g))}</div>`,
      () => `<div class="stack">${box("当前轮账本变更", diffTable(curTurn.本轮账本变更))}${(track.final || []).map(([k, v]) => details(k, Array.isArray(v) ? diffTable(v) : kvList(v), true)).join("")}</div>`,
      () =>
        record
          ? `<div class="split">${box("顾客目标判定", table(["编号", "判定", "目标与依据"], record.goals.map((gl) => [mono(gl.id), verdict(gl.status), esc(gl.text) + `<div class="note">${esc(gl.reason)}</div>`])))}${box("过程与授权核验", table(["条款", "结论与说明"], Object.entries(record.process).map(([k, v]) => [mono(k), verdict(v[0]) + " " + esc(v[1])])))}</div>`
          : `<p class="note">详细条款文本仅在本地完整版展示。</p>`,
      () => raw({ play: track, evidence: record?.evidence || "脱敏精选视角未附完整 evidence" })
    ];

    const cmpCard = cmpTrack
      ? panel(
          `对照组参考：${trState.compareGroup} · ${D.groups[trState.compareGroup]}`,
          "快速对照同一道题在不同实验组下的结果、步数与调用成本。",
          table(
            ["对照项", `${g}（当前主看）`, `${trState.compareGroup}（对照）`],
            [
              ["整题终评", verdict(score(q, g).versions[4]), verdict(score(q, trState.compareGroup).versions[4])],
              ["对话步数", mono((track.turns || []).length), mono((cmpTrack.turns || []).length)],
              ["客服请求 / 输入", mono(`${fmt(track.metrics?.客服请求)} / ${fmt(track.metrics?.客服输入)}`), mono(`${fmt(cmpTrack.metrics?.客服请求)} / ${fmt(cmpTrack.metrics?.客服输入)}`)]
            ]
          )
        )
      : "";

    main.innerHTML =
      taskContextBar("trace") +
      panel(
        `Agent 执行追踪 · ${q.id}`,
        "严格按真实事件锚点对齐：左侧选择步骤，中间同步点亮工作流环节，右侧查看输入/参数/回执与数据来源标识。",
        topCtrls + `<div class="trace-grid">${timelineHtml}${centerHtml}${rightHtml}</div>` + playerBar
      ) +
      cmpCard +
      renderSummaryCard(q, g, track, record) +
      panel(
        "本题底层调用与证据明细",
        "可核对逐次客服请求、工具流水、终态账本差异与判分依据。",
        (track.modelSteps?.[0]?.调用索引 != null ? `<div class="note">最终对话 ${track.modelSteps.length} 次${track.前序调用 ? " · 另有 " + track.前序调用 + " 次前序调用，未混入本次回放" : ""}${track.排除误标 ? " · 冻结统计另含 " + track.排除误标.请求 + " 次误标为客服的模拟顾客请求，已排除原文" : ""}。原始请求含题目数据，仅保存在本机。</div>
        <details id="call-list"><summary>逐次客服输入、输出与用量</summary>
          ${Array.from({length: track.modelSteps.length + (track.前序调用 || 0)}, (_, i) =>
            `<details data-request="${i}"><summary>${i < (track.前序调用 || 0) ? "前序" : "最终对话"} · 调用 ${i + 1}</summary><div></div></details>`).join("")}
        </details>` : "") +
        segment("明细页签", ["完整调用记录", "业务状态与上下文", "账本变化", "判分结果", "原始 JSON"], trState.bottomTab) +
          `<div style="margin-top:12px;">${bottomPanes[trState.bottomTab]()}</div>`
      );

    for (const item of main.querySelectorAll("[data-request]")) {
      item.ontoggle = async () => {
        if (!item.open || !D.local || trState.privacy) return;
        const host = item.querySelector("div");
        host.textContent = "正在读取本地记录…";
        try {
          const calls = await chunk(`calls/${q.id}-${g}-R1`);
          if (!item.isConnected || !item.open || trState.privacy) return;
          const call = calls[Number(item.dataset.request)];
          if (!call) throw Error("此位置缺少调用记录");
          host.innerHTML = ["请求","消息","用量"].map((field, i) =>
            details(["完整请求（含上下文与工具定义）","模型原始输出","Token 明细"][i],
              `<pre class="mono">${esc(JSON.stringify(call[field], null, 2))}</pre>`, i > 0)).join("") +
              details("网关调用元数据", raw(Object.fromEntries(Object.entries(call).filter(([key]) => !["请求","消息","用量"].includes(key)))));
        } catch (err) { host.textContent = err.message + " 请双击本地完整版 HTML，或通过本机按题演示服务打开。"; }
      };
    }
    bindTaskContextBar();
    main.querySelector("#tr-case").onchange = (e) => {
      ctx.turnNum = 0;
      trState.step = 0;
      go("trace", { case: e.target.value, group: g, turn: 0 });
    };
    main.querySelector("#tr-group").onchange = (e) => {
      trState.step = 0;
      go("trace", { case: q.id, group: e.target.value, turn: ctx.turnNum });
    };
    main.querySelector("#tr-cmp").onchange = (e) => {
      trState.compareGroup = e.target.value;
      views.trace();
    };
    const privBtn = main.querySelector("#tr-priv");
    if (privBtn) {
      privBtn.onclick = () => {
        stop();
        trState.privacy = !trState.privacy;
        if (trState.privacy && !D.cases[q.id]?.tracks?.[ctx.group]) {
          ctx.group = "G2";
          setUrlParams({ group: "G2", turn: 0 });
          ctx.turnNum = 0;
        }
        trState.step = 0;
        views.trace();
      };
    }
    main.querySelectorAll("[data-tr-step]").forEach((btn) => {
      btn.onclick = () => {
        stop();
        setStep(Number(btn.dataset.trStep));
        draw();
      };
    });
    main.querySelector("#tr-first").onclick = () => { stop(); setStep(0); draw(); };
    main.querySelector("#tr-prev").onclick = () => { stop(); setStep(trState.step - 1); draw(); };
    main.querySelector("#tr-next").onclick = () => { stop(); setStep(trState.step + 1); draw(); };
    main.querySelector("#tr-last").onclick = () => { stop(); setStep(steps.length - 1); draw(); };
    main.querySelector("#tr-play").onclick = togglePlay;
    main.querySelector("#tr-seek").oninput = (e) => { stop(); setStep(Number(e.target.value) - 1); draw(); };
    const jumpLast = main.querySelector("#tr-jump-last");
    if (jumpLast) jumpLast.onclick = () => { stop(); setStep(steps.length - 1); draw(); };
    bindSegment("明细页签", (idx) => {
      trState.bottomTab = idx;
      draw();
    });

    const activeStepBtn = main.querySelector('.trace-step-btn[aria-current="step"]');
    if (activeStepBtn) activeStepBtn.scrollIntoView({ block: "nearest" });
  }

  draw();
};
