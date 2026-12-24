# Contributing

Ideas, bug reports and changes are welcome. Issues and pull requests can be in English or Czech.

## Reporting a bug or an idea

Open an issue. For a bug, say what you did, what happened and what you expected, plus your operating system and Claude Code version. For a security problem, follow [SECURITY.md](SECURITY.md) instead.

## Sending a change

1. Set the project up as described in [development](docs/development.md). No Cloudflare account is needed.
2. A change in behaviour comes with a test.
3. Run the checks:

   ```bash
   pnpm test
   ```

   ```bash
   pnpm typecheck
   ```

   For the desktop app also:

   ```bash
   cargo test --manifest-path desktop/src-tauri/Cargo.toml
   ```

4. If you changed `plugin/src/`, rebuild with `pnpm --filter plugin build` and commit `plugin/dist/`. CI verifies that it matches the sources.
5. If you changed a document that has a Czech twin in `docs/cs/` or `README.cs.md`, update both, or say in the pull request that the Czech one still needs it.

## Style

Two spaces, no semicolons in TypeScript, comments that explain why rather than what. Text shown to users is in English and Czech; add both.

By contributing you agree that your work is licensed under [MIT](LICENSE).
