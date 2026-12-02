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
function table(head, rows) {
  return `<div class="ro-table-scroll"><table class="ro-table"><thead><tr>${head.map((v) => `<th>${esc(v)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((v) => `<td>${v}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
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
  views[route]();
  window.scrollTo(0, 0);
  const target = document.getElementById(params.get("section"));
  if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
}
addEventListener("DOMContentLoaded", renderRoute);
addEventListener("hashchange", renderRoute);
