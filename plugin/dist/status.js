import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);

// src/status.ts
import { readFileSync as readFileSync3 } from "node:fs";

// src/client.ts
var ApiError = class extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
  status;
  code;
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
      throw new ApiError(response.status, `HTTP ${response.status}`, refusal?.error);
    }
    return response.status === 204 ? void 0 : await response.json();
  };
  return {
    post: (body) => call("/api/messages", body),
    status: (body) => call("/api/status", body, 3e3),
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

// src/status.ts
var STATE_AFTER = {
  SessionStart: "online",
  UserPromptSubmit: "working",
  PermissionRequest: "approval",
  Stop: "online",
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
    state = readState(session, "status") === "approval" ? "working" : void 0;
  }
  if (!state) return;
  await createClient(user).status({ ...project, state, kind: "claude", at: Date.now() });
  if (state === "offline") removeState(session, "status");
  else writeState(session, "status", state);
}
main().catch(() => {
});
