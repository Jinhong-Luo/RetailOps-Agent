const quickNames = [
  "全部 106 题",
  "G2 胜 G1",
  "G1 胜 G2",
  "G4 ≠ G3",
  "G6 ≠ G3",
  "ECom 冲突题",
  "含人工裁定"
];
function auditEvidence([id, kind, v]) {
  let body;
  if (kind === "顾客原话" || kind === "客服可见答复")
    body = bubble(kind, v, kind === "顾客原话" ? "customer" : "model");
  else if (kind === "顾客交互或环境事件")
    body =
      bubble(v.角色, v.原话, v.角色 === "系统事件" ? "service" : "customer") +
      bubble("客服", v.答复, "model") +
      draft(v.展示方案) +
      (v.回执 ? details("版本回执", structured(v.回执)) : "") +
      diffTable(v.本轮账本变更);
  else if (kind.includes("账本") || kind.includes("终态的具体差异"))
    body = Array.isArray(v)
      ? diffTable(v)
      : Object.entries(v || {})
          .map(([k, x]) =>
            details(
              k,
              Array.isArray(x) && x.every((r) => Array.isArray(r) && r.length === 3)
                ? diffTable(x)
                : structured(x)
            )
          )
          .join("");
  else if (kind.includes("工具") || kind === "客服单次交互顺序" || kind === "服务实际事件") {
    const role =
      v?.调用者 === "user" || v?.stage === "用户确认"
        ? "customer"
        : kind.includes("回执") || v?.origin === "服务预算内查询"
          ? "service"
          : "model";
    body =
      pill(role === "customer" ? "顾客" : role === "service" ? "服务端" : "模型", role) +
      details(v?.工具 || v?.tool || v?.stage || kind, structured(v));
  } else body = structured(v);
  return `<article class="box"><h4>${mono(id)} · ${esc(kind)}</h4>${body}${raw(v)}</article>`;
}
views.audit = () => {
  let id = qs.has(params.get("case")) ? params.get("case") : "N13",
    group = groups.includes(params.get("group")) ? params.get("group") : "G2";
  let other = "",
    index = 0,
    filter = "",
    suite = "",
    outcome = "",
    stage = params.has("stage") ? Number(params.get("stage")) : -1,
    stamp = 0;
  const byDecision = (q) => groups.some((g) => Object.hasOwn(D.decisions, `${q.id}-${g}-R1`));
  const pass = (q, g) => score(q, g).pass;
  const rules = [
    () => true,
    (q) => pass(q, "G2") && !pass(q, "G1"),
    (q) => pass(q, "G1") && !pass(q, "G2"),
    (q) => pass(q, "G4") !== pass(q, "G3"),
    (q) => pass(q, "G6") !== pass(q, "G3"),
    (q) => Object.hasOwn(M.conflict, q.id),
    byDecision
  ];
  const options = groups.map((g) => [g, g + " · " + D.groups[g]]);
  main.innerHTML = `<div class="route-head"><div><p class="ro-eyebrow">六组同题配对 · 636 个评分位置</p><h1>逐题复核</h1></div></div>${panel("逐题证据矩阵", "先选题目与主组，再用对比组核对目标判定和位置成本。", `<div id="quick" class="ro-quick-filters"></div><div class="controls"><label>题号 <input id="query" type="search" placeholder="N13 / tau-32"></label>${formSelect("suite", "题集", [["", "全部"], ...Object.keys({ "τ-bench": 1, ECom: 1, 自建客服: 1 }).map((k) => [k, k])], "")}${formSelect("group", "主组", options, group)}${formSelect("outcome", "终评", [["", "全部"], ...D.verdicts.map((k) => [k, k])], "")}${formSelect("stage", "评分变化", [["-1", "全部"], ...stages.map((s, i) => [String(i), i ? s + "改判" : "冻结原分"])], String(stage))}</div><div id="matrix"></div>`)}<div id="audit-detail"></div>`;
  const target = main.querySelector("#audit-detail");
  function refresh() {
    const rows = questions.filter(
      (q) =>
        q.id.toLowerCase().includes(filter.toLowerCase()) &&
        (!suite || q.suite === suite) &&
        (!outcome || score(q, group).versions[4] === outcome) &&
        rules[index](q) &&
        (stage <= 0 || groups.some((g) => score(q, g).versions[stage] !== score(q, g).versions[stage - 1]))
    );
    main.querySelector("#quick").innerHTML = segment("快捷筛选", quickNames, index);
    bindSegment("快捷筛选", (i) => {
      index = i;
      refresh();
    });
    if (!rows.some((q) => q.id === id)) id = rows[0]?.id;
    main.querySelector("#matrix").innerHTML =
      `<p class="note">${mono(rows.length + " / " + questions.length)} 题 · 点击分数查看对应位置</p><div class="audit-list">${table(
        ["题号", ...groups],
        rows.map((q) => [
          mono(q.id),
          ...groups.map((g) => {
            const s = score(q, g);
            return `<button class="ro-btn" aria-pressed="${q.id === id && g === group}" data-id="${q.id}" data-group="${g}">${verdict(s.versions[4])} ${mono(s.counts[0] + "/" + s.counts[1])}</button>`;
          })
        ])
      )}</div>`;
    main.querySelectorAll("[data-group]").forEach(
      (b) =>
        (b.onclick = () => {
          id = b.dataset.id;
          group = b.dataset.group;
          if (other === group) other = "";
          main.querySelector("#group").value = group;
          refresh();
          target.scrollIntoView({ block: "start" });
        })
    );
    show();
  }
  function refs(g, arr) {
    return (arr || [])
      .map((r) => `<button class="ro-btn mono" data-ref="${esc(r)}" data-for="${g}">${esc(r)}</button>`)
      .join(" ");
  }
  function column(q, g, record) {
    const sc = score(q, g),
      compare = other ? score(q, g === group ? other : group) : null,
      pos = q.id + "-" + g + "-R1",
      decision = D.decisions[pos];
    let html = box(
      g + " · " + D.groups[g],
      positionStats(q, g) +
        table(
          ["评分阶段", "结论"],
          stages.map((s, i) => [esc(s), verdict(sc.versions[i])])
        ) +
        details("位置成本明细", structured(sc.cost))
    );
    for (const key of ["goals", "process"]) {
      const items = sc.checks[key],
        alt = compare?.checks[key] || {};
      const ids = new Set([...Object.keys(items), ...Object.keys(alt)]);
      html += box(
        key === "goals" ? "顾客目标" : "授权与过程",
        table(
          ["条款", "判定", "依据"],
          Array.from(ids, (k) => {
            const delta = compare && items[k] !== alt[k],
              goal = record?.goals.find((v) => v.id === k),
              process = record?.process[k];
            return [
              mono(k),
              `<span class="${delta ? "different" : ""}">${verdict(items[k] ?? "无此项")}${delta ? " · 差异" : ""}</span>`,
              goal
                ? esc(goal.text) + "<p>" + esc(goal.reason) + "</p>" + refs(g, goal.refs)
                : process
                  ? esc(process[1])
                  : D.local
                    ? "—"
                    : "公开脱敏"
            ];
          })
        )
      );
    }
    if (decision)
      html += box(
        "人工终评 · " + decision.归因,
        `<p>${verdict(decision.原整题)} → ${verdict(decision.整题)}</p><p>${esc(decision.依据)}</p>${D.local ? refs(g, decision.引用) : mono(decision.引用.join("、"))}`
      );
    if (record) {
      html +=
        details("原始核验", structured(record.checks)) +
        box(
          "按编号回看冻结证据",
          `<label>证据 <select data-evidence="${g}">${record.evidence.map(([ref, k]) => `<option value="${esc(ref)}">${esc(ref + " · " + k)}</option>`).join("")}</select></label><div id="evidence-${g}"></div>`
        );
    }
    if (record || (D.cases[q.id] && ["G1", "G2"].includes(g)))
      html += `<a class="ro-btn ro-btn-primary" href="#workbench?case=${q.id}&group=${g}&source=audit">在交互工作台中回放</a>`;
    return `<section class="stack">${html}</section>`;
  }
  async function show() {
    const revision = ++stamp;
    if (!id) {
      target.textContent = "没有匹配的题目。";
      return;
    }
    const q = qs.get(id),
      gs = other ? [group, other] : [group];
    target.innerHTML = panel(
      q.id + " · " + q.suite,
      "五阶段按同一冻结位置追溯。",
      `<div class="controls">${formSelect("other", "对比组", [["", "关闭"], ...options.filter(([g]) => g !== group)], other)}</div><div id="records">读取证据中…</div>`
    );
    main.querySelector("#other").onchange = (e) => {
      other = e.target.value;
      show();
    };
    let data = {};
    const records = target.querySelector("#records");
    if (D.local) {
      try {
        data = await chunk(q.suite);
      } catch (e) {
        if (revision === stamp) {
          records.textContent = e.message;
          const b = document.createElement("button");
          b.className = "ro-btn";
          b.textContent = "重新读取";
          b.onclick = show;
          records.append(b);
        }
        return;
      }
    }
    if (revision !== stamp || !target.isConnected) return;
    records.className = other ? "split" : "stack";
    records.innerHTML = gs.map((g) => column(q, g, data[q.id + "-" + g + "-R1"])).join("");
    function draw(g, ref) {
      const item = data[q.id + "-" + g + "-R1"]?.evidence.find((e) => e[0] === ref);
      if (item) records.querySelector("#evidence-" + g).innerHTML = auditEvidence(item);
    }
    records.querySelectorAll("[data-evidence]").forEach((s) => {
      s.onchange = () => draw(s.dataset.evidence, s.value);
      draw(s.dataset.evidence, s.value);
    });
    records.querySelectorAll("[data-ref]").forEach(
      (b) =>
        (b.onclick = () => {
          const s = records.querySelector(`[data-evidence="${b.dataset.for}"]`);
          s.value = b.dataset.ref;
          draw(b.dataset.for, s.value);
          s.scrollIntoView({ block: "center" });
        })
    );
  }
  main.querySelector("#query").oninput = (e) => {
    filter = e.target.value;
    refresh();
  };
  main.querySelector("#suite").onchange = (e) => {
    suite = e.target.value;
    refresh();
  };
  main.querySelector("#group").onchange = (e) => {
    group = e.target.value;
    if (other === group) other = "";
    refresh();
  };
  main.querySelector("#stage").onchange = (e) => {
    stage = +e.target.value;
    refresh();
  };
  main.querySelector("#outcome").onchange = (e) => {
    outcome = e.target.value;
    refresh();
  };
  refresh();
};
