# Development

[Česky](cs/vyvoj.md)

## Layout

```
server/    Cloudflare Worker and Durable Object
plugin/    Claude Code plugin (source in src/, built in dist/)
web/       web interface
web/avatars/  optional pictures of your own, ignored by git
desktop/   desktop app (Tauri)
shared/    protocol
scripts/   token setup
```

`plugin/dist/` is committed on purpose, so that installing the plugin needs no build. After changing `plugin/src/`, run `pnpm --filter plugin build` and commit the result. The `check` workflow verifies this on every pull request and commit to `main`.

That check only compares `dist` with the sources. Read changes by others in `.github/`, `plugin/build.mjs`, `package.json` and `pnpm-lock.yaml` carefully yourself: they can change the check itself or what gets bundled into the plugin.

The user interface, plugin messages and code paths that talk to people are in Czech. Code, comments and identifiers are in English.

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

Server tests run inside the real Workers runtime. Waiter and guard tests start the built scripts as separate processes.

## Local server

No Cloudflare account is needed. Test tokens go in `server/.dev.vars`, which git ignores:

```
TOKENS='{"anna":"test-anna","petr":"test-petr"}'
```

```bash
pnpm --filter web build && pnpm --filter server dev
```

The server runs at `http://localhost:8787`. Never use these test tokens on a deployed server.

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
