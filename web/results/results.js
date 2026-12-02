"use strict";
const byId = (id) => document.getElementById(id);
const scores = JSON.parse(byId("score-data").textContent);
const isReview = document.body.dataset.mode === "review";
const decisions = scores.decisions || {};
const groups = Object.keys(scores.groups);
const questions = new Map(scores.questions.map((question) => [question.id, question]));
const all = scores.questions.flatMap((question) => Object.values(question.scores));
const stages = [["frozen", "冻结原分"], ["n13", "N13 复核后"], ["previous", "业务评分第二版"], ["reviewed", "目标适用性复核"]];
if (Object.keys(decisions).length) stages.push(["verdict", "业务终评"]);
const styles = {"通过": "pass", "满足": "pass", "未通过": "fail", "未满足": "fail",
                "证据不足": "unknown", "不适用": "na"};
const display = new Intl.NumberFormat("zh-CN");
let selected;
let audits;

function element(tag, value, className) {
  const node = document.createElement(tag);
  if (value !== undefined) node.textContent = value;
  if (className) node.className = className;
  return node;
}
function pill(status) {
  return element("span", status, "pill " + (styles[status] || "na"));
}
function percentage(number, total) {
  return total ? (100 * number / total).toFixed(1) + "%" : "—";
}
function summarize(rows) {
  const totals = {pass: 0, fail: 0, unknown: 0, done: 0, eligible: 0};
  const keys = {"通过": "pass", "未通过": "fail", "证据不足": "unknown"};
  for (const row of rows) {
    totals[keys[row.verdict]]++;
    totals.done += row.done;
    totals.eligible += row.eligible;
  }
  return totals;
}
function card(label, value, context) {
  const result = element("div", undefined, "metric");
  result.append(element("p", label), element("strong", value), element("small", context));
  return result;
}
function overview() {
  const totals = summarize(all);
  const finalGroup = summarize(scores.questions.map((q) => q.scores.G2));
  if (scores.decisionDate) byId("edition").textContent = "零售客服实验 · " + scores.decisionDate + " 业务终评";
  byId("scope").textContent = questions.size + " 道题 × " + groups.length
    + " 组。每个位置对应一份冻结答卷，实际并发峰值为 " + scores.peak + " 道不同题。";
  byId("overall-pass").textContent = totals.pass + " / " + all.length;
  byId("overall-rate").textContent = "整题通过率 " + percentage(totals.pass, all.length);
  byId("metrics").append(
    card("G2 最终版通过", finalGroup.pass + " / " + questions.size, "整题通过率 " + percentage(finalGroup.pass, questions.size)),
    card("顾客目标完成", display.format(totals.done) + " / " + display.format(totals.eligible), "六组适用目标合计"),
    card("整题证据不足", totals.unknown + " 份", "另外 " + totals.fail + " 份计为未通过")
  );
  for (const group of groups) {
    const rows = scores.questions.map((q) => q.scores[group]);
    const counts = summarize(rows);
    const tr = element("tr", undefined, group === "G2" ? "focus-row" : "");
    const label = element("th", group);
    label.scope = "row";
    label.append(element("span", scores.groups[group], "group-name"));
    const rate = element("td");
    const box = element("div", undefined, "barbox");
    const track = element("span", undefined, "track");
    track.setAttribute("aria-hidden", "true");
    const bar = element("i");
    bar.style.width = percentage(counts.pass, rows.length);
    track.append(bar);
    box.append(track, element("span", percentage(counts.pass, rows.length)));
    rate.append(box);
    tr.append(label, rate, element("td", counts.pass), element("td", counts.fail),
              element("td", counts.unknown), element("td", counts.done + " / " + counts.eligible));
    byId("group-rows").append(tr);
  }
  for (const item of Object.values(decisions)) {
    const [, task, groupId] = /^(.+)-(G[1-6])-R1$/.exec(item["位置"]);
    const link = element("a", groupId + " " + item["整题"]);
    link.href = "#" + task + "/" + groupId;
    const line = element("li");
    line.append(link, document.createTextNode(" · " + item["归因"]));
    byId("decision-links").append(line);
  }
  byId("decision-summary").hidden = !Object.keys(decisions).length;
}
function matrix() {
  const query = byId("search").value.trim().toLowerCase();
  const suite = byId("suite").value;
  const group = byId("group").value;
  const verdict = byId("verdict").value;
  const rows = document.createDocumentFragment();
  let found = 0;
  for (const q of scores.questions) {
    if (!q.id.toLowerCase().includes(query) || (suite && suite !== q.suite)) continue;
    if (verdict && !(group ? [group] : groups).some((g) => q.scores[g].verdict === verdict)) continue;
    found++;
    const tr = element("tr");
    const title = element("th", q.id);
    title.scope = "row";
    tr.append(title);
    for (const g of groups) {
      const status = q.scores[g].verdict;
      const button = element("button", status, styles[status]);
      button.type = "button";
      button.dataset.task = q.id;
      button.dataset.group = g;
      button.setAttribute("aria-label", [q.id, g, status].join(" "));
      button.setAttribute("aria-pressed", String(q.id === selected.task && g === selected.group));
      const td = element("td");
      td.append(button);
      tr.append(td);
    }
    rows.append(tr);
  }
  byId("matrix-rows").replaceChildren(rows);
  byId("empty").hidden = found !== 0;
  byId("match-count").textContent = found + " / " + questions.size + " 道题";
}
function readSelection() {
  const [task, group] = location.hash.slice(1).split("/");
  return questions.has(task) && groups.includes(group) ? {task, group} : {task: questions.has("N13") ? "N13" : questions.keys().next().value, group: "G2"};
}
function jumpToDetail() {
  byId("detail-title").focus({preventScroll: true});
  byId("detail").scrollIntoView({block: "start"});
}
function renderPublicChecks(record) {
  const panel = byId("audit");
  panel.replaceChildren();
  for (const [name, checks] of [["顾客目标", record.goals], ["授权和过程", record.process]]) {
    if (!Object.keys(checks).length) continue;
    panel.append(element("h3", name, "proof-group"));
    for (const [id, status] of Object.entries(checks)) {
      const line = element("div", undefined, "goal");
      line.append(element("strong", id + " "), pill(status));
      panel.append(line);
    }
  }
}
function renderAudit(record, decision) {
  const panel = byId("audit");
  panel.replaceChildren();
  const evidence = new Map();
  const list = element("details", undefined, "proof-group");
  list.append(element("summary", "本位置的评分证据（" + record.evidence.length + " 条）"));
  for (const [id, kind, value] of record.evidence) {
    const entry = element("details", undefined, "evidence-item");
    entry.append(element("summary", id + " · " + kind));
    entry.addEventListener("toggle", () => {
      if (entry.open && !entry.querySelector("pre")) {
        const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
        entry.append(element("pre", text));
      }
    });
    list.append(entry);
    evidence.set(id, entry);
  }
  function refs(ids) {
    const links = element("div", undefined, "refs");
    for (const id of ids || []) {
      const target = evidence.get(id);
      if (!target) {
        links.append(element("span", id, "no-proof"));
        continue;
      }
      const button = element("button", id, "ref");
      button.type = "button";
      button.setAttribute("aria-label", "查看证据 " + id);
      button.addEventListener("click", () => {
        list.open = true;
        target.open = true;
        target.querySelector("summary").focus();
        target.scrollIntoView({block: "center"});
      });
      links.append(button);
    }
    return links;
  }
  if (decision) {
    panel.append(element("h3", "人工裁定引用的证据", "proof-group"), refs(decision["引用"]));
  }
  panel.append(element("h3", "顾客目标", "proof-group"));
  for (const goal of record.goals) {
    const section = element("div", undefined, "goal");
    const title = element("div", undefined, "goal-title");
    title.append(pill(goal.status), element("strong", goal.id + " · " + goal.text));
    section.append(title, element("p", goal.reason), refs(goal.refs));
    panel.append(section);
  }
  const process = Object.entries(record.process);
  if (process.length) {
    panel.append(element("h3", "授权和过程", "proof-group"));
    for (const [id, [status, reason, ids]] of process) {
      const section = element("div", undefined, "goal");
      const title = element("div", undefined, "goal-title");
      title.append(pill(status), element("strong", id));
      section.append(title, element("p", reason), refs(Array.isArray(ids) ? ids : []));
      panel.append(section);
    }
  }
  if (record.checks && Object.keys(record.checks).length) {
    const checks = element("details", undefined, "evidence-item");
    checks.append(element("summary", "本轮原始记录复查"), element("pre", JSON.stringify(record.checks, null, 2)));
    panel.append(checks);
  }
  panel.append(list);
}
function detail() {
  const {task, group} = selected;
  const question = questions.get(task);
  const row = question.scores[group];
  const hash = "#" + task + "/" + group;
  byId("nav-overview").href = "六组实验结果.html" + hash;
  byId("nav-review").href = "逐题复核.html" + hash;
  byId("detail-title").textContent = task + " · " + group + " " + scores.groups[group];
  byId("detail-suite").textContent = question.suite;
  const link = byId("other-page");
  link.href = (isReview ? "六组实验结果.html" : "逐题复核.html") + hash;
  link.textContent = isReview ? "回到成绩总览" : "查看逐项判定";
  byId("stages").replaceChildren(...stages.map(([key, label]) => {
    const stage = element("div", undefined, "stage");
    stage.append(element("span", label), pill(row[key]));
    return stage;
  }));
  byId("target-tally").textContent = "顾客目标完成 " + row.done + " / " + row.eligible
    + " 项 · 未完成 " + (row.eligible - row.done - row.unclear) + " · 证据不足 " + row.unclear + " · 不适用 " + row.na;
  const position = task + "-" + group + "-R1";
  const decision = decisions[position];
  const note = byId("decision-note");
  note.hidden = !decision;
  note.replaceChildren();
  if (decision) {
    note.append(element("strong", "人工裁定 · " + decision["归因"]), element("p", decision["依据"]));
    for (const change of decision["目标调整"]) {
      note.append(element("p", change["编号"] + " · " + change["原判"] + " → " + change["判定"] + "。" + change["依据"]));
    }
  }
  if (isReview) {
    audits ??= JSON.parse(byId("audit-data").textContent);
    if (document.body.dataset.access === "public") renderPublicChecks(audits[position]);
    else renderAudit(audits[position], decision);
  }
}
byId(isReview ? "nav-review" : "nav-overview").setAttribute("aria-current", "page");
for (const group of groups) {
  const th = element("th", group);
  th.scope = "col";
  byId("matrix-head").append(th);
  byId("group").append(new Option(group + " " + scores.groups[group], group));
}
selected = readSelection();
if (!isReview) overview();
matrix();
detail();
byId("filters").addEventListener("input", matrix);
byId("filters").addEventListener("submit", (event) => event.preventDefault());
byId("filters").addEventListener("reset", () => setTimeout(matrix, 0));
byId("matrix-rows").addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  const hash = "#" + button.dataset.task + "/" + button.dataset.group;
  if (location.hash === hash) jumpToDetail();
  else location.hash = hash;
});
window.addEventListener("hashchange", () => {
  selected = readSelection();
  matrix();
  detail();
  jumpToDetail();
});
if (location.hash && questions.has(location.hash.slice(1).split("/")[0])) jumpToDetail();
