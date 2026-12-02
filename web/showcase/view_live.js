function liveStudio(host) {
  const defaultBase =
    location.protocol.startsWith("http") && location.pathname.startsWith("/ui/")
      ? location.origin
      : "http://127.0.0.1:8000";
  host.innerHTML = panel(
    "连接本地 FastAPI",
    "在服务端设置 RETAILOPS_UI_DIR 为本地展示台所在目录，重启后从 /ui/ 同源打开。使用基准中的测试邮箱。",
    `<details open><summary>连接配置</summary><div class="controls"><label>服务地址 <input id="api-base" value="${esc(defaultBase)}"></label><label>测试邮箱 <input id="email" type="email" autocomplete="off"></label><button class="ro-btn" id="health">测试连通 /health</button><button class="ro-btn ro-btn-primary" id="login">登录 /sessions</button></div></details><p id="live-status" role="status"></p><div class="split"><div class="stack"><div id="live-history"></div><div id="live-plan"></div><label>顾客消息 <textarea rows="3" id="message"></textarea></label><div class="controls">${formSelect(
      "context-mode",
      "上下文",
      ["A", "B", "C"].map((k) => [k, k]),
      "C"
    )}<button class="ro-btn ro-btn-primary" id="send">发送消息</button><button class="ro-btn" id="cancel" hidden>取消生成</button></div></div><div class="box"><h3>服务端状态与进度</h3><p id="live-state" class="mono"></p><div id="live-events"></div></div></div>`
  );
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
    el("live-state").textContent = state
      ? `${state.phase} · revision=${state.revision} · version=${state.version}`
      : "尚未登录";
    el("live-plan").innerHTML =
      state?.phase === "待确认" || state?.phase === "已确认"
        ? draft(
            state,
            `<button class="ro-btn ro-btn-primary" id="live-confirm" ${busy ? "disabled" : ""}>确认执行第 ${state.version} 版方案</button>`
          )
        : "";
    const confirm = el("live-confirm");
    if (confirm) confirm.onclick = () => perform(execute);
    el("send").disabled = !state || busy;
    el("cancel").hidden = !request;
    el("login").disabled = !!token || busy;
    el("api-base").disabled = !!token || busy;
    if (token && state) document.querySelector("#edition").textContent = "Live 已连接";
  }
  function drawEvents() {
    el("live-events").innerHTML = events
      .slice(-60)
      .reverse()
      .map((e) => details(`${e.id} · ${e.stage}`, structured(e)))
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
      } catch (e) {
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
          e.message === "Failed to fetch" ? "无法连接。请核对地址，并从本机服务 /ui/ 同源打开。" : e.message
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
  el("health").onclick = () =>
    perform(async () => {
      status("服务状态 · " + (await http("/health")).status);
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
    controller.abort();
  };
  draw();
}
