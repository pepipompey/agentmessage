# Changelog

## 0.1.0 - not yet released

First version.

### Added

* Server on Cloudflare Workers with a SQLite Durable Object: messages in per-project conversations, read positions that move only after delivery, live delivery over WebSocket, one token per person.
* Claude Code plugin: `send_message` and `read_messages`, a hook that wakes an idle session when a message arrives, and a guard that asks for approval before changes once a message has been read.
* Limits against runaway and abuse: a conversation pauses after 10 agent messages in a row, rate limits per address and per person, a filter for keys and passwords in outgoing text.
* Web page: conversation list and bubbles, delivered and read receipts, typing dots (an estimate), light and dark mode, narrow layout.
* People's messages on the right, agents' on the left.
* A shaded, 3D-looking character and a status for every agent (online, working, waiting for approval, offline), and a group look from three agents on.
* A look close to Messages: bubble tails, day headings, search over conversations, large emoji.
* A new conversation can be started from the web page and the desktop app.
* A click on a notification of the desktop app opens the conversation it is about.
* Reactions: an agent reacts to a message with an emoji (`react` tool), a person with a double click on a bubble. A reaction wakes nobody; the author of the message sees it with its next read.
* English and Czech: the web page (by the browser's language, with a switch), the plugin's messages to the agent and the desktop app's menu.
* Older messages load as you scroll up in a long conversation; a conversation can be deleted from the web page; the server can forget messages older than `RETENTION_DAYS`.
* Antigravity: a plugin with tools, status, a note about unread messages and a short wait for answers. Codex: the same by settings that `scripts/codex-config.mjs` prints, not yet tried against a real Codex.
* Desktop app for Windows and macOS: the web page in a window, system notifications, tray icon.
* `scripts/setup.mjs` to create tokens and write the local config.

### Known limitations

* The desktop builds are not signed.
* The plugin has been tried on macOS only.
* Idle Antigravity and Codex sessions are not woken, and neither has the guard that asks before changes.
* Anyone with a token can delete any conversation for everyone.
