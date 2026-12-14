function liveStudio(host, caseId) {
  const badge = document.querySelector("#edition");
  const oldLabel = badge.textContent;
  const defaultBase =
    location.protocol.startsWith("http") &&
    ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)
      ? location.origin
      : "http://127.0.0.1:8000";
  host.innerHTML = panel(
    "连接本地 FastAPI",
    "按题开局会新建独立账本，使用当前项目服务与 G2 配置。发送消息需要本机模型桥，结果不会计入冻结实验。通用测试服务仍可用邮箱登录。",
    `<details open><summary>连接配置</summary><div class="controls"><label>服务地址 <input id="api-base" value="${esc(defaultBase)}"></label><label>测试邮箱 <input id="email" type="email" autocomplete="off"></label><button type="button" class="ro-btn" id="health">测试连通 /health</button><button type="button" class="ro-btn ro-btn-primary" id="login">登录 /sessions</button></div></details><p id="live-status" role="status"></p><div class="split"><div class="stack"><div id="live-history" class="chat-feed"></div><div id="live-plan"></div><label>顾客消息 <textarea rows="3" id="message" style="width:100%"></textarea></label><div class="controls">${formSelect(
      "context-mode",
      "上下文",
      ["A", "B", "C"].map((k) => [k, k]),
      "C"
    )}<button type="button" class="ro-btn ro-btn-primary" id="send">发送消息</button><button type="button" class="ro-btn ro-btn-danger" id="cancel" hidden>取消生成</button></div></div><div class="box"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;"><h3 style="margin:0;">服务端状态与进度</h3><button type="button" class="ro-btn ro-btn-sm" id="refresh-state" disabled>刷新状态</button></div><p id="live-state" class="mono" style="margin-top:8px;"></p><div id="live-needs"></div><div id="live-waits"></div><h4 style="margin-top:12px;">SSE 实时事件流</h4><div id="live-events" class="stack"></div></div></div>`
  );
  if (D.local && caseId) {
    const intro = document.createElement("div");
    intro.className = "box";
    const link = `http://127.0.0.1:8014/#experience?case=${encodeURIComponent(caseId)}&group=G2&mode=live`;
    intro.innerHTML = `<div class="controls">${formSelect("demo-key", "测试题", questions.map(x => [x.id, x.id + " · " + caseTitle(x.id)]), caseId)}
      ${location.origin === "http://127.0.0.1:8014" ? '<button id="start-case" type="button" class="ro-btn ro-btn-primary">按本题初态开局</button>' :
      `<a class="ro-btn ro-btn-primary" href="${link}" target="_blank" rel="noopener">打开本机按题演示</a>`}</div>
      <p class="note">在项目根目录启动独立演示服务 · <code>./.venv/Scripts/python.exe -X utf8 web/showcase/demo_service.py</code>。单人演示，重新开局会替换上一次测试会话。</p>`;
    host.prepend(intro);
    intro.querySelector("#demo-key").onchange = (ev) => go("experience", { case: ev.target.value, group: "G2", mode: "live", turn: 0 });
  }
  const el = (id) => host.querySelector("#" + id);
  let base,
    token = "",
    state,
    request = "",
    busy = false,
    closed = false,
    cursor = 0,
    execVersion,
    execKey;
  const events = [],
    chat = [],
    controller = new AbortController();

  function source() {
    const u = new URL(el("api-base").value);
    if (
      !["localhost", "127.0.0.1", "[::1]"].includes(u.hostname) ||
      !["http:", "https:"].includes(u.protocol) ||
      u.username ||
      u.password
    )
      throw Error("请输入本机 HTTP 服务地址。");
    return u.origin;
  }
  function status(text) {
    el("live-status").textContent = text;
  }
  async function http(path, method = "GET", body) {
    const r = await fetch((token ? base : source()) + path, {
      method,
      headers: {
        ...(token ? { Authorization: "Bearer " + token } : {}),
        ...(body ? { "Content-Type": "application/json" } : {})
      },
      body: body && JSON.stringify(body),
      signal: controller.signal,
      redirect: "error"
    });
    const data = await r.json();
    if (!r.ok)
      throw Error(`${r.status} · ${data.reason || data.code || JSON.stringify(data.detail || data)}`);
    return data;
  }
  function draw() {
    el("live-history").innerHTML = chat.map((r) => bubble(...r)).join("");
    el("live-history").scrollTop = el("live-history").scrollHeight;
    el("live-state").textContent = state
      ? `${state.phase} · revision=${state.revision} · version=${state.version}`
      : "尚未登录";
    el("live-needs").innerHTML = state?.needs?.length
      ? `<h4>需求登记 needs</h4>${table(
          ["工具", "状态", "原话"],
          state.needs.map((n) => [mono(n.tool), pill(n.status, statusRole(n.status)), esc(n.evidence)])
        )}`
      : "";
    const waits = state?.booking_waits?.length ? state.booking_waits : state?.booking_wait ? [state.booking_wait] : [];
    el("live-waits").innerHTML = waits.length ? `<h4>预约等待 booking_waits</h4>${kvList(waits)}` : "";
    el("live-plan").innerHTML =
      state?.phase === "待确认" || state?.phase === "已确认"
        ? draft(
            state,
            `<button type="button" class="ro-btn ro-btn-primary" id="live-confirm" ${busy ? "disabled" : ""}>确认执行第 ${state.version} 版方案</button>`
          )
        : "";
    const confirm = el("live-confirm");
    if (confirm) confirm.onclick = () => perform(execute);
    el("send").disabled = !state || busy;
    el("refresh-state").disabled = !token || busy;
    el("cancel").hidden = !request;
    el("login").disabled = !!token || busy;
    el("api-base").disabled = !!token || busy;
    if (el("start-case")) el("start-case").disabled = busy;
    if (token && state) badge.textContent = "Live 已连接";
  }
  function eventRole(stage) {
    if (["接收消息", "用户确认"].includes(stage)) return ["顾客", "customer"];
    if (["模型往返", "输出解析"].includes(stage)) return ["模型", "model"];
    return ["服务端", "service"];
  }
  function drawEvents() {
    el("live-events").innerHTML = events
      .slice(-60)
      .reverse()
      .map((e) => {
        const [label, role] = eventRole(e.stage);
        return `<details><summary>${pill(label, role)} ${mono("#" + e.id)} ${esc(e.stage)}</summary>${kvList(e)}</details>`;
      })
      .join("");
  }
  async function stream() {
    while (!closed) {
      try {
        const res = await fetch(`${base}/events?after=${cursor}&follow=true`, {
          headers: { Authorization: "Bearer " + token },
          signal: controller.signal,
          redirect: "error"
        });
        if (!res.ok) throw Error(String(res.status));
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        let buffer = "";
        try {
          while (!closed) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += value;
            let match;
            while ((match = /\r?\n\r?\n/.exec(buffer))) {
              const frame = buffer.slice(0, match.index);
              buffer = buffer.slice(match.index + match[0].length);
              const lines = frame.split(/\r?\n/),
                data = lines
                  .filter((s) => s.startsWith("data:"))
                  .map((s) => s.slice(5).trimStart())
                  .join("\n");
              if (data) {
                const e = JSON.parse(data);
                if (e.id > cursor) {
                  cursor = e.id;
                  events.push(e);
                  if (events.length > 60) events.shift();
                  drawEvents();
                }
              }
            }
          }
        } finally {
          reader.releaseLock();
        }
      } catch {
        if (closed) return;
        status("进度连接中断，将从游标 " + cursor + " 续读。");
      }
      if (!closed) await new Promise((r) => setTimeout(r, 1000));
    }
  }
  async function perform(fn) {
    if (busy) return;
    busy = true;
    draw();
    try {
      await fn();
    } catch (e) {
      if (!closed) {
        status(
          e.message === "Failed to fetch"
            ? "无法连接。请核对地址，并从本机服务 /（或 /ui/）同源打开。"
            : e.message
        );
        if (token) {
          try {
            state = await http("/state");
          } catch {
            /* 保留最近一次已核验状态。 */
          }
        }
      }
    } finally {
      busy = false;
      if (!closed) draw();
    }
  }
  async function execute() {
    const v = state.version;
    if (v !== execVersion) {
      execVersion = v;
      execKey = crypto.randomUUID();
    }
    await http("/confirm", "POST", { version: v });
    const check = await http("/preflight", "POST", { version: v });
    if (!check.allowed) throw Error(check.code + " · " + check.reason);
    const receipt = await http("/execute", "POST", { version: v, request_id: execKey });
    chat.push([
      "执行回执",
      `第 ${receipt.version} 版 · replayed=${receipt.replayed}\n${receipt.results.map((v) => (typeof v === "string" ? v : JSON.stringify(v))).join("\n")}`,
      "service"
    ]);
    state = await http("/state");
    status("已收到执行回执。");
  }
  if (el("start-case")) el("start-case").onclick = () => perform(async () => {
    if (token) {
      cleanup();
      liveStudio(host, caseId);
      host.querySelector("#start-case").click();
      return;
    }
    base = location.origin;
    el("api-base").value = base;
    const session = await http("/demo/" + encodeURIComponent(caseId), "POST");
    token = session.token;
    state = await http("/state");
    el("context-mode").value = "C";
    el("context-mode").disabled = true;
    status(caseId + " · 已按本题初态开局，可输入新的顾客消息。");
    stream();
  });
  el("health").onclick = () =>
    perform(async () => {
      status("服务状态 · " + (await http("/health")).status);
    });
  el("refresh-state").onclick = () =>
    perform(async () => {
      state = await http("/state");
      status("已刷新服务端最新状态。");
    });
  el("login").onclick = () =>
    perform(async () => {
      const email = el("email").value.trim();
      if (!email) throw Error("请输入测试邮箱。");
      base = source();
      const session = await http("/sessions", "POST", { email });
      token = session.token;
      try {
        state = await http("/state");
      } catch (e) {
        token = "";
        throw e;
      }
      status("会话已建立。");
      stream();
    });
  el("send").onclick = () =>
    perform(async () => {
      const message = el("message").value.trim();
      if (!message) throw Error("请输入顾客消息。");
      request = crypto.randomUUID();
      chat.push(["顾客", message, "customer"]);
      el("message").value = "";
      draw();
      try {
        const reply = await http("/messages", "POST", {
          message,
          revision: state.revision,
          request_id: request,
          mode: el("context-mode").value
        });
        state = reply.state;
        chat.push(["客服", reply.reply, "model"]);
        status("已收到答复。");
      } finally {
        request = "";
      }
    });
  el("cancel").onclick = async () => {
    if (request) {
      try {
        await http("/messages/" + encodeURIComponent(request), "DELETE");
        status("已请求取消。");
      } catch (e) {
        status(e.message);
      }
    }
  };
  cleanup = () => {
    closed = true;
    badge.textContent = oldLabel;
    controller.abort();
  };
  draw();
}
