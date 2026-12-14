import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);

// src/waiter.ts
import { readFileSync as readFileSync3 } from "node:fs";

// ../shared/protocol.ts
var CLOSE_REPLACED = 4001;
var CLOSE_AUTH = 4003;

// src/config.ts
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
function home() {
  return process.env.AGENTMESSAGE_HOME || join(homedir(), ".agentmessage");
}
function slug(name) {
  return name.normalize("NFKD").replace(new RegExp("\\p{M}", "gu"), "").toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+/, "").slice(0, 64).replace(/-+$/, "");
}
function agentSlug(dir) {
  return slug(basename(dir)) || "agent";
}
function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}
function loadUser() {
  const { url, token } = readJson(join(home(), "config.json")) ?? {};
  if (typeof url !== "string" || typeof token !== "string" || !url || !token) return null;
  const address = serverUrl(url);
  return address ? { url: address, token } : null;
}
function serverUrl(value) {
  const text = value.trim();
  try {
    const url = new URL(text.includes("://") ? text : `https://${text}`);
    if (!["http:", "https:"].includes(url.protocol)) return null;
    return url.href.replace(/\/+$/, "");
  } catch {
    return null;
  }
}
function loadProject(dir) {
  const { room } = readJson(join(dir, ".agentmessage.json")) ?? {};
  if (typeof room !== "string" || !slug(room)) return null;
  return { room: slug(room), agent: agentSlug(dir) };
}

// src/state.ts
import { mkdirSync, readFileSync as readFileSync2, rmSync, writeFileSync } from "node:fs";
import { dirname, join as join2 } from "node:path";
function stateFile(sessionId, name) {
  return join2(home(), "state", `${sessionId.replace(/[^A-Za-z0-9-]/g, "_")}.${name}`);
}
function readState(sessionId, name) {
  try {
    return readFileSync2(stateFile(sessionId, name), "utf8");
  } catch {
    return null;
  }
}
function writeState(sessionId, name, value, flag = "w") {
  const path = stateFile(sessionId, name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, value, { flag });
}
function removeState(sessionId, ...names) {
  for (const name of names) rmSync(stateFile(sessionId, name), { force: true });
}

// src/waiter.ts
var PING_MS = Number(process.env.AGENTMESSAGE_PING_MS) || 3e4;
var PONG_WAIT_MS = Math.min(1e4, PING_MS);
var FIRST_RETRY_MS = Math.min(1e3, PING_MS);
var MAX_RETRY_MS = 3e4;
var BATCH_MS = Math.min(300, PING_MS);
function input() {
  try {
    return JSON.parse(readFileSync3(0, "utf8"));
  } catch {
    return {};
  }
}
function main() {
  const hook = input();
  const session = hook.session_id;
  if (!session) return;
  if (hook.hook_event_name === "SessionEnd") return removeState(session, "waiter.pid", "started", "notified", "authfail");
  const user = loadUser();
  const project = loadProject(process.env.CLAUDE_PROJECT_DIR ?? hook.cwd ?? process.cwd());
  if (!user || !project) return;
  if (hook.hook_event_name === "SessionStart") removeState(session, "notified");
  writeState(session, "waiter.pid", String(process.pid));
  try {
    writeState(session, "started", String(Date.now()), "wx");
  } catch {
  }
  const since = Number(readState(session, "started"));
  setInterval(() => {
    if (readState(session, "waiter.pid") !== String(process.pid)) process.exit(0);
  }, Math.min(1e3, PING_MS));
  const wakeWith = (text) => process.stderr.write(text + "\n", () => process.exit(2));
  const unread = /* @__PURE__ */ new Map();
  let me = "";
  let waking = false;
  const consider = (messages) => {
    for (const m of messages) if (m.from !== me && (m.to === null || m.to === me)) unread.set(m.seq, m.from);
    const newest = () => Math.max(0, ...unread.keys());
    if (waking || newest() <= Number(readState(session, "notified") ?? 0)) return;
    waking = true;
    setTimeout(() => {
      writeState(session, "notified", String(newest()));
      wakeWith(`agentmessage: nov\xE1 zpr\xE1va od ${unread.get(newest())} (nep\u0159e\u010Dten\xFDch: ${unread.size}). Zavolej n\xE1stroj read_messages.`);
    }, BATCH_MS);
  };
  const badToken = () => {
    if (readState(session, "authfail") !== null) return process.exit(0);
    writeState(session, "authfail", "1");
    wakeWith("agentmessage: server odm\xEDtl token. Zpr\xE1vy nep\u0159ijdou, dokud ho majitel neoprav\xED v ~/.agentmessage/config.json. \u0158ekni mu to.");
  };
  let retry = FIRST_RETRY_MS;
  const connect = () => {
    const socket = new WebSocket(`${user.url.replace(/^http/, "ws")}/api/ws`);
    let dropped = false;
    let pong;
    const drop = () => {
      if (dropped) return;
      dropped = true;
      clearInterval(ping);
      clearTimeout(pong);
      socket.close();
      setTimeout(connect, retry);
      retry = Math.min(retry * 2, MAX_RETRY_MS);
    };
    const ping = setInterval(() => {
      if (socket.readyState !== WebSocket.OPEN) return drop();
      socket.send("ping");
      pong ??= setTimeout(drop, PONG_WAIT_MS);
    }, PING_MS);
    socket.addEventListener("open", () => {
      const hello = { type: "hello", token: user.token, role: "waiter", room: project.room, agent: project.agent, since, kind: "claude" };
      socket.send(JSON.stringify(hello));
    });
    socket.addEventListener("message", (event) => {
      if (dropped) return;
      if (event.data === "pong") {
        clearTimeout(pong);
        pong = void 0;
        return;
      }
      let frame;
      try {
        frame = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (frame.type === "ready") {
        retry = FIRST_RETRY_MS;
        me = `${frame.person}/${project.agent}`;
        removeState(session, "authfail");
        consider(frame.unread ?? []);
      } else if (frame.type === "message") {
        consider([frame.message]);
      }
    });
    socket.addEventListener("close", (event) => {
      if (dropped) return;
      if (event.code === CLOSE_REPLACED) process.exit(0);
      if (event.code === CLOSE_AUTH) {
        clearInterval(ping);
        return badToken();
      }
      drop();
    });
    socket.addEventListener("error", drop);
  };
  connect();
}
main();
