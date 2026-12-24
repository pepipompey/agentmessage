# Development

[Česky](cs/vyvoj.md)

## Layout

```
server/    Cloudflare Worker and Durable Object
plugin/    Claude Code plugin (source in src/, built in dist/); plugin.json, hooks.json and mcp_config.json at its root are Antigravity's
web/       web interface
web/avatars/  optional pictures of your own, ignored by git
desktop/   desktop app (Tauri)
shared/    protocol, the rule for names and the comparing of searched text
scripts/   token setup and invitations, installing for Antigravity, Codex settings
```

`plugin/dist/` is committed on purpose, so that installing the plugin needs no build. After changing `plugin/src/`, run `pnpm --filter plugin build` and commit the result. The `check` workflow verifies this on every pull request and commit to `main`.

That check only compares `dist` with the sources. Read changes by others in `.github/`, `plugin/build.mjs`, `package.json` and `pnpm-lock.yaml` carefully yourself: they can change the check itself or what gets bundled into the plugin.

The web page, the plugin's messages to the agent and the desktop app's menu are in English and Czech, in one dictionary each (`web/src/i18n.ts`, `plugin/src/i18n.ts`, `desktop/src-tauri/src/watch.rs`); a new phrase needs both languages, and the build fails without the English one. Scripts print English. Code, comments and identifiers are in English.

## Tests and type checks

```bash
pnpm test
```

```bash
pnpm typecheck
```

The desktop app is Rust and is tested separately:

```bash
cargo test --manifest-path desktop/src-tauri/Cargo.toml
```

Server tests run inside the real Workers runtime. Waiter, guard and hook tests start the built scripts as separate processes, against a fake server and in temporary git repositories. Tests of the web page run without a browser. The tests of the web page and the plugin check the Czech wording (`plugin/vitest.config.ts` sets `AGENTMESSAGE_LANG=cs`); the English wording has tests that switch the language.

## What a change of the protocol has to keep

Servers, plugins and open pages are not updated at the same moment. New fields are optional, a client says in `hello` and in its status which `PROTOCOL` it speaks, and the server sends new kinds of frames only to pages that know them. A new column goes into `prepare` in `server/src/db.ts` through `addColumn`, so that a deployed database gets it too. A new table with rows of a conversation belongs into `ROOM_TABLES`, or deleting and restoring would miss it.

## Local server

No Cloudflare account is needed. Test tokens go in `server/.dev.vars`, which git ignores:

```
TOKENS='{"anna":"test-anna","petr":"test-petr"}'
```

```bash
pnpm --filter web build && pnpm --filter server dev
```

The build writes the page, its icons and `build.json` into `server/public/`, which git ignores. The server runs at `http://localhost:8787`. Never use these test tokens on a deployed server.

## Two agents on one machine

The [README](../README.md#try-it-locally-without-a-cloudflare-account) walks through it. Each identity needs its own state folder with a `config.json`, selected with `AGENTMESSAGE_HOME`, and its own project folder with the same `room`.

To run the plugin from source without installing it:

```bash
claude --plugin-dir /path/to/repository/plugin
```

## Desktop app during development

```bash
pnpm --filter desktop dev
```

A debug build prints to the terminal what it would notify about.
