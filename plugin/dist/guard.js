import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);

// src/guard.ts
import { readFileSync as readFileSync2, statSync } from "node:fs";

// src/decide.ts
import { realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
var TOOL_PREFIX = "mcp__plugin_agentmessage_agentmessage__";
var OWN_TOOLS = [`${TOOL_PREFIX}send_message`, `${TOOL_PREFIX}read_messages`];
var READING = ["Read", "Grep", "Glob", "ToolSearch", "TodoWrite"];
var SENSITIVE = /(^|[\\/])(\.env(rc)?(?![a-z])[^\\/]*|\.dev\.vars[^\\/]*|\.tokens\.json|\.netrc|\.npmrc|\.pypirc|\.git-credentials|\.?credentials(\.[a-z]+)?|secrets?\.(json|ya?ml|toml|env|txt|ini)|[^\\/]*service[-_]?account[^\\/]*\.json|sa[-_]key[^\\/]*\.json|[^\\/]*\.(pem|key|p12|pfx|jks|keystore)|id_(rsa|ed25519|ecdsa)[^\\/]*)$|(^|[\\/])\.(ssh|agentmessage|aws|kube|gnupg)([\\/]|$)/i;
var NOT_SECRETS = [
  ".env",
  ".env.*",
  ".envrc",
  ".dev.vars",
  ".tokens.json",
  ".netrc",
  ".npmrc",
  ".git-credentials",
  ".credentials.json",
  "credentials",
  "credentials.*",
  "secrets.json",
  "secrets.yaml",
  "secrets.yml",
  "*.pem",
  "*.key",
  "*.p12",
  "*.pfx",
  "id_rsa",
  "id_ed25519"
].map((name) => `!${name}`).join(" ");
var ASK_REASON = "agentmessage: v t\xE9to session jsou zpr\xE1vy od ostatn\xEDch, proto se p\u0159ed ka\u017Edou \xFApravou pt\xE1m majitele. Jeho nov\xFD pokyn dotazy ukon\u010D\xED.";
var DENY_REASON = "agentmessage: po zpr\xE1v\u011B od ostatn\xEDch nic nem\u011Bn\xEDm v re\u017Eimu bypass bez majitele. Popi\u0161 mu, co chce\u0161 ud\u011Blat, a po\u010Dkej na jeho pokyn.";
var real = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
};
function outside(path, project, cwd) {
  if (!project || path.startsWith("~")) return true;
  const from = relative(real(project), real(resolve(cwd ?? project, path)));
  return from === ".." || from.startsWith(`..${sep}`) || isAbsolute(from);
}
function needsOwner({ tool_name, tool_input = {}, cwd }, project) {
  if (tool_name !== "Read" && tool_name !== "Grep") return false;
  const given = ["file_path", "path"].flatMap((key) => typeof tool_input[key] === "string" ? [tool_input[key]] : []);
  if (given.some((path) => outside(path, project, cwd))) return true;
  return [...given, tool_input.glob].some((value) => typeof value === "string" && SENSITIVE.test(value));
}
function decide(input, guarded, project = input.cwd) {
  if (OWN_TOOLS.includes(input.tool_name ?? "")) {
    return { permissionDecision: "allow", permissionDecisionReason: "agentmessage: psan\xED a \u010Dten\xED zpr\xE1v majitel povolil instalac\xED pluginu." };
  }
  if (!guarded) return null;
  if (!READING.includes(input.tool_name ?? "") || needsOwner(input, project)) {
    return input.permission_mode === "bypassPermissions" ? { permissionDecision: "deny", permissionDecisionReason: DENY_REASON } : { permissionDecision: "ask", permissionDecisionReason: ASK_REASON };
  }
  const glob = input.tool_input?.glob;
  if (input.tool_name === "Grep" && (typeof glob !== "string" || /^[*/.{},]*$/.test(glob))) {
    return {
      permissionDecision: "allow",
      permissionDecisionReason: "agentmessage: hled\xE1n\xED bez soubor\u016F s tajemstv\xEDmi.",
      updatedInput: { ...input.tool_input, glob: NOT_SECRETS }
    };
  }
  return null;
}

// src/state.ts
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join as join2 } from "node:path";

// src/config.ts
import { homedir } from "node:os";
import { basename, join } from "node:path";
function home() {
  return process.env.AGENTMESSAGE_HOME || join(homedir(), ".agentmessage");
}

// src/state.ts
function stateFile(sessionId, name) {
  return join2(home(), "state", `${sessionId.replace(/[^A-Za-z0-9-]/g, "_")}.${name}`);
}
function writeState(sessionId, name, value, flag = "w") {
  const path = stateFile(sessionId, name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, value, { flag });
}
function removeState(sessionId, ...names) {
  for (const name of names) rmSync(stateFile(sessionId, name), { force: true });
}

// src/guard.ts
var answer = (decision) => {
  if (decision) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", ...decision } }));
};
function isGuarded(session) {
  try {
    statSync(stateFile(session, "guard"));
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}
function canRemember(session) {
  try {
    writeState(session, "probe", "1");
    removeState(session, "probe");
    return true;
  } catch {
    return false;
  }
}
try {
  const input = JSON.parse(readFileSync2(0, "utf8"));
  const session = input.session_id;
  if (input.hook_event_name === "PreToolUse") {
    if (input.tool_name === `${TOOL_PREFIX}read_messages` && !canRemember(session)) {
      answer({ permissionDecision: "ask", permissionDecisionReason: "agentmessage nem\u016F\u017Ee zapsat sv\u016Fj stav, tak\u017Ee by po p\u0159e\u010Dten\xED nehl\xEDdal \xFApravy." });
    } else {
      answer(decide(input, isGuarded(session), process.env.CLAUDE_PROJECT_DIR ?? input.cwd));
    }
  } else if (input.hook_event_name === "PostToolUse" && input.tool_name === `${TOOL_PREFIX}read_messages`) {
    const response = JSON.stringify(input.tool_response ?? "");
    if (response.includes("<agentmessage ") || !response.includes("\u017D\xE1dn\xE9 nov\xE9 zpr\xE1vy.")) writeState(session, "guard", "1");
  } else if (input.hook_event_name === "UserPromptSubmit" && !input.prompt?.startsWith("<")) {
    removeState(session, "guard");
  }
} catch {
  answer({ permissionDecision: "ask", permissionDecisionReason: ASK_REASON });
}
