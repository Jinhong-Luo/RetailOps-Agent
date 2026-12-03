"use strict";
const D = JSON.parse(document.querySelector("#bundle").textContent),
  M = D.metrics,
  H = M.history;
const groups = Object.keys(D.groups),
  questions = D.questions,
  qs = new Map(questions.map((q) => [q.id, q]));
const main = document.querySelector("#main"),
  views = {},
  stages = ["冻结原分", "N13 复核", "业务第二版", "适用性复核", "人工终评"];
const edition = D.local ? "本地完整版" : "公开脱敏版";
const tourSteps = [
  {
    title: "1. 项目总览与核心指标",
    time: "30 秒",
    view: "arch",
    q: { sub: 0 },
    tip: "点出多轮零售客服定位、106 题六组终评（G1 50.9% → G2 66.0%，自建 39.1% → 91.3%）及 4 张简历对齐 KPI 卡。"
  },
  {
    title: "2. HITL 确认与 SQLite 事务沙盘",
    time: "60 秒",
    view: "arch",
    q: { sub: 3 },
    tip: "依次点击「迟到版本 / 漏退京东 E 卡 / 第二步退款故障 / 8 路并发重放」，直观展示确定性门禁如何拦住模型误操作。"
  },
  {
    title: "3. N13 工作台 G1 vs G2 双屏对照",
    time: "60 秒",
    view: "workbench",
    q: { case: "N13", mode: "dual" },
    tip: "回放签收撤回催件改开企业票，现场点击「确认执行第 2 版」与「模拟顾客改口」，对比右侧业务状态与账本 Diff。"
  },
  {
    title: "4. 六组消融、Exp 5 编号回补与 Exp 6 记忆对比",
    time: "60 秒",
    view: "metrics",
    q: { section: "increment" },
    tip: "先在 #scores 看全量 106 题（50.9% → 66.0%）与非冲突 87 题（75.9%），再到 #increment 展示 Exp 5 关回补掉分+多耗 1.19M，以及 Exp 6 主动短卡降 98.2% 经验 Token 与默认关闭取舍。"
  },
  {
    title: "5. 逐题证据排错与 N18–N24/N23 安全护栏",
    time: "30 秒",
    view: "audit",
    q: { case: "ecom-21", group: "G2" },
    tip: "用快捷筛选定位翻转题并开启对比组看逐项判定，随后点 #metrics?section=program 说明 17 项基础验收 + N23 4 项记忆冲突撤回全通过。"
  }
];
const tour = { open: false, step: 0 };
let route,
  params,
  cleanup = () => {};
function esc(v) {
  return String(v ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]
  );
}
function mono(v) {
  return `<span class="mono">${esc(v)}</span>`;
}
function pill(v, role = "na") {
  return `<span class="ro-pill ro-pill-${role}">${esc(v)}</span>`;
}
function verdict(v) {
  return pill(
    v,
    { 通过: "pass", 满足: "pass", 未满足: "fail", 未通过: "fail", 证据不足: "warn" }[v] || "na"
  );
}
function table(head, rows, focusIndex = -1) {
  const body = rows
    .map((r, idx) => {
      const isFocus = (r && !Array.isArray(r) && r.focus) || idx === focusIndex;
      const cells = Array.isArray(r) ? r : r.cells;
      return `<tr${isFocus ? ' class="is-focus"' : ""}>${cells.map((v) => `<td>${v}</td>`).join("")}</tr>`;
    })
    .join("");
  return `<div class="ro-table-scroll"><table class="ro-table"><thead><tr>${head.map((v) => `<th>${esc(v)}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table></div>`;
}
function boldEscaped(escaped) {
  return escaped.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
}
function renderMarkdownLite(text) {
  const lines = esc(text ?? "").split(/\r?\n/);
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const isRow = (s) => /^\|.+\|$/.test(s.trim());
    const isSep = (s) => /^\|(?:\s*:?-+:?\s*\|)+$/.test(s.trim());
    if (i + 1 < lines.length && isRow(lines[i]) && isSep(lines[i + 1])) {
      const parseRow = (s) =>
        s
          .trim()
          .slice(1, -1)
          .split("|")
          .map((c) => boldEscaped(c.trim()));
      const headers = parseRow(lines[i]);
      i += 2;
      const bodyRows = [];
      while (i < lines.length && isRow(lines[i])) {
        bodyRows.push(parseRow(lines[i]));
        i++;
      }
      out.push(
        `<table class="md-table"><thead><tr>${headers.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${bodyRows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table>`
      );
      continue;
    }
    const buf = [];
    while (i < lines.length && !(i + 1 < lines.length && isRow(lines[i]) && isSep(lines[i + 1]))) {
      buf.push(boldEscaped(lines[i]));
      i++;
    }
    out.push(`<div class="bubble-text">${buf.join("\n")}</div>`);
  }
  return out.join("");
}
function kvList(obj) {
  if (obj === null || obj === undefined) return mono("空");
  if (typeof obj !== "object") return mono(obj);
  if (Array.isArray(obj)) {
    if (!obj.length) return '<span class="note">无</span>';
    if (obj.every((x) => x === null || typeof x !== "object")) {
      return obj.length <= 12
        ? `<div class="kv-inline">${obj.map((x) => pill(x === null ? "空" : x, "na")).join("")}</div>`
        : mono(obj.join("、"));
    }
    return `<div class="stack">${obj.map((x) => kvList(x)).join("")}</div>`;
  }
  const entries = Object.entries(obj);
  if (!entries.length) return '<span class="note">空对象</span>';
  return `<div class="kv-list">${entries
    .map(
      ([k, v]) =>
        `<div class="kv-row"><span class="kv-key">${esc(M.fields[k] || k)}</span><div class="kv-val">${kvList(v)}</div></div>`
    )
    .join("")}</div>`;
}
function panel(title, sub, html, id = "") {
  return `<section class="ro-panel" id="${id}"><div class="ro-panel-head"><div><h2>${esc(title)}</h2><p class="ro-panel-sub">${esc(sub)}</p></div></div>${html}</section>`;
}
function box(title, body) {
  return `<article class="box"><h3>${esc(title)}</h3>${body}</article>`;
}
function details(label, body) {
  return `<details><summary>${esc(label)}</summary>${body}</details>`;
}
function raw(v) {
  return details("查看原始 JSON", `<pre class="mono">${esc(JSON.stringify(v, null, 2))}</pre>`);
}
function formSelect(id, label, entries, value) {
  return `<label>${esc(label)} <select id="${id}">${entries.map(([k, v]) => `<option value="${esc(k)}" ${k === value ? "selected" : ""}>${esc(v)}</option>`).join("")}</select></label>`;
}
function segment(key, labels, index) {
  return `<div class="ro-segmented" aria-label="${esc(key)}">${labels.map((l, i) => `<button type="button" data-choice="${esc(key)}" data-index="${i}" aria-pressed="${index === i}">${esc(l)}</button>`).join("")}</div>`;
}
function bindSegment(key, fn) {
  main
    .querySelectorAll(`[data-choice="${key}"]`)
    .forEach((b) => (b.onclick = () => fn(Number(b.dataset.index))));
}
function score(q, g) {
  const [versions, counts, values, checks] = q.scores[g];
  return {
    versions: versions.map((i) => D.verdicts[i]),
    pass: versions[4] === 0,
    counts,
    checks,
    cost: Object.fromEntries(D.costKeys.map((k, i) => [k, values[i]]))
  };
}
function totals(rows, g) {
  return rows.filter((q) => score(q, g).pass).length;
}
function pct(x, n) {
  return n ? ((100 * x) / n).toFixed(1) + "%" : "—";
}
function go(view, values = {}) {
  const search = new URLSearchParams(values).toString();
  location.hash = view + (search ? "?" + search : "");
}
function renderTour() {
  const bar = document.querySelector("#tour-bar");
  const toggle = document.querySelector("#tour-toggle");
  if (!bar || !toggle) return;
  toggle.setAttribute("aria-pressed", String(tour.open));
  bar.hidden = !tour.open;
  if (!tour.open) {
    bar.innerHTML = "";
    return;
  }
  const s = tourSteps[tour.step];
  const dots = tourSteps
    .map(
      (st, idx) =>
        `<button type="button" class="tour-dot" data-tour-dot="${idx}" aria-label="${esc(st.title)}" ${idx === tour.step ? 'aria-current="step"' : ""}></button>`
    )
    .join("");
  bar.innerHTML = `<div class="tour-bar-inner"><div class="tour-meta"><div class="tour-title-row"><span class="tour-step-badge">第 ${tour.step + 1}/${tourSteps.length} 步 · ${esc(s.time)}</span><strong>${esc(s.title)}</strong></div><p class="tour-tip">建议口播：${esc(s.tip)}</p></div><div class="tour-actions"><div class="tour-dots">${dots}</div><button type="button" class="ro-btn ro-btn-sm" id="tour-prev" ${tour.step === 0 ? "disabled" : ""}>上一步</button><button type="button" class="ro-btn ro-btn-sm ro-btn-primary" id="tour-next">${tour.step === tourSteps.length - 1 ? "完成导览" : "下一步"}</button><button type="button" class="ro-btn ro-btn-sm" id="tour-close">关闭</button></div></div>`;
  bar.querySelector("#tour-prev").onclick = () => jumpTour(tour.step - 1);
  bar.querySelector("#tour-next").onclick = () => {
    if (tour.step >= tourSteps.length - 1) {
      tour.open = false;
      renderTour();
    } else jumpTour(tour.step + 1);
  };
  bar.querySelector("#tour-close").onclick = () => {
    tour.open = false;
    renderTour();
  };
  bar.querySelectorAll("[data-tour-dot]").forEach((b) => {
    b.onclick = () => jumpTour(Number(b.dataset.tourDot));
  });
}
function jumpTour(idx) {
  tour.step = Math.max(0, Math.min(tourSteps.length - 1, idx));
  tour.open = true;
  const s = tourSteps[tour.step];
  renderTour();
  go(s.view, s.q);
}
function renderRoute() {
  cleanup();
  cleanup = () => {};
  let [name, search] = location.hash.slice(1).split("?");
  route = Object.hasOwn(views, name) ? name : "arch";
  params = new URLSearchParams(search);
  document
    .querySelectorAll(".ro-tab")
    .forEach((a) => a.setAttribute("aria-current", a.hash === "#" + route ? "page" : "false"));
  document.querySelector("#edition").textContent = edition;
  renderTour();
  views[route]();
  window.scrollTo(0, 0);
  const target = document.getElementById(params.get("section"));
  if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
}
addEventListener("DOMContentLoaded", () => {
  const toggle = document.querySelector("#tour-toggle");
  if (toggle) {
    toggle.onclick = () => {
      if (tour.open) {
        tour.open = false;
        renderTour();
      } else {
        jumpTour(tour.step);
      }
    };
  }
  renderRoute();
});
addEventListener("hashchange", renderRoute);
