import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);

// src/status.ts
import { readFileSync as readFileSync3 } from "node:fs";

// ../shared/protocol.ts
var PROTOCOL = 2;

// src/client.ts
import { setTimeout as pause } from "node:timers/promises";
var SEND_MS = 15e3;
var SEND_PAUSE_MS = 500;
var ApiError = class extends Error {
  constructor(status, message, code, known = []) {
    super(message);
    this.status = status;
    this.code = code;
    this.known = known;
  }
  status;
  code;
  known;
  /** Whether the request may have been carried out all the same. */
  get unanswered() {
    return this.status === 0 || this.status >= 500;
  }
};
function createClient({ url, token }) {
  const call = async (path, body, timeout = 1e4) => {
    let response;
    try {
      response = await fetch(url + path, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeout)
      });
    } catch (error) {
      throw new ApiError(0, error.message);
    }
    if (!response.ok) {
      const refusal = await response.json().catch(() => null);
      throw new ApiError(response.status, `HTTP ${response.status}`, refusal?.error, refusal?.known);
    }
    if (response.status === 204) return void 0;
    return await response.json().catch((error) => {
      throw new ApiError(0, error.message);
    });
  };
  return {
    // Three tries at most. The server knows by the id that it is the same message, so none of them can store it twice.
    post: async (body) => {
      const end = Date.now() + SEND_MS;
      for (let left = 2; ; left--) {
        try {
          return await call("/api/messages", body, Math.min(1e4, end - Date.now()));
        } catch (error) {
          if (!error.unanswered || !left || Date.now() + 2 * SEND_PAUSE_MS > end) throw error;
          await pause(SEND_PAUSE_MS);
        }
      }
    },
    who: (body, timeout) => call("/api/who", body, timeout),
    recall: (body) => call("/api/recall", body),
    status: (body) => call("/api/status", body, 3e3),
    work: (body) => call("/api/work", body, 5e3),
    react: (body) => call("/api/react", body),
    // Looks at what is unread without taking it: the position stays where it is.
    peek: (body) => call("/api/read", body, 3e3),
    // The position moves only after the messages are here, so a lost answer means they come again, not never.
    read: async (body) => {
      const result = await call("/api/read", body);
      const last = result.messages.at(-1);
      const reaction = result.reactions?.at(-1)?.id;
      if (last || reaction) await call("/api/ack", { ...body, seq: last?.seq ?? 0, reactions: reaction }).catch(() => {
      });
      return result;
    }
  };
}

// src/config.ts
import { readFileSync } from "node:fs";

// ../shared/name.ts
function slug(name) {
  return name.normalize("NFKD").replace(new RegExp("\\p{M}", "gu"), "").toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+/, "").slice(0, 64).replace(/-+$/, "");
}

// src/config.ts
import { homedir } from "node:os";
import { basename, join } from "node:path";
function home() {
  return process.env.AGENTMESSAGE_HOME || join(homedir(), ".agentmessage");
}
function agentSlug(dir, kind = "claude") {
  const suffix = kind === "claude" ? "" : `-${kind}`;
  return (slug(basename(dir)).slice(0, 64 - suffix.length).replace(/-+$/, "") || "agent") + suffix;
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
function loadProject(dir, kind = "claude") {
  const { room } = readJson(join(dir, ".agentmessage.json")) ?? {};
  if (typeof room !== "string" || !slug(room)) return null;
  return { room: slug(room), agent: agentSlug(dir, kind) };
}

// src/state.ts
import { mkdirSync, readdirSync, readFileSync as readFileSync2, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join as join2 } from "node:path";
var folder = () => join2(home(), "state");
function stateFile(sessionId, name) {
  return join2(folder(), `${sessionId.replace(/[^A-Za-z0-9-]/g, "_")}.${name}`);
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
function age(path) {
  try {
    return Date.now() - statSync(path).mtimeMs;
  } catch {
    return Infinity;
  }
}
function touch(path) {
  try {
    utimesSync(path, /* @__PURE__ */ new Date(), /* @__PURE__ */ new Date());
  } catch {
  }
}
var stateAge = (sessionId, name) => age(stateFile(sessionId, name));
var touchState = (sessionId, name) => touch(stateFile(sessionId, name));
var LEFT_OVER_MS = 7 * 864e5;

// src/turn.ts
var MINUTE = 6e4;
var BUSY_MS = Number(process.env.AGENTMESSAGE_BUSY_MS) || 10 * MINUTE;
var STOPPED_MS = Number(process.env.AGENTMESSAGE_STOPPED_MS) || 5 * MINUTE;
var FAILED_MS = [1, 3, 12].map((times) => times * (Number(process.env.AGENTMESSAGE_FAILED_MS) || 5 * MINUTE));
var started = performance.timeOrigin;
var continueTurn = (session) => touchState(session, "busy");
var inTurn = (session) => stateAge(session, "busy") < BUSY_MS;

// src/status.ts
var RENEW_MS = 3e5;
var STATE_AFTER = {
  SessionStart: "online",
  UserPromptSubmit: "working",
  PermissionRequest: "approval",
  Stop: "online",
  StopFailure: "online",
  Interrupt: "online",
  SessionEnd: "offline"
};
async function main() {
  const hook = JSON.parse(readFileSync3(0, "utf8"));
  const session = hook.session_id;
  if (!session || hook.hook_event_name === "SessionStart" && hook.source === "compact") return;
  const user = loadUser();
  const project = loadProject(process.env.CLAUDE_PROJECT_DIR ?? hook.cwd ?? process.cwd());
  if (!user || !project) return;
  let state = STATE_AFTER[hook.hook_event_name];
  if (hook.hook_event_name.startsWith("PostToolUse")) {
    continueTurn(session);
    const last = readState(session, "status");
    const renew = last === "working" && stateAge(session, "status") > RENEW_MS;
    if (renew) touchState(session, "status");
    state = last === "approval" || last === "online" && inTurn(session) || renew ? "working" : void 0;
  }
  if (!state) return;
  await createClient(user).status({ ...project, state, kind: "claude", at: Math.round(performance.timeOrigin), v: PROTOCOL });
  if (state === "offline") removeState(session, "status");
  else writeState(session, "status", state);
}
main().catch(() => {
});
