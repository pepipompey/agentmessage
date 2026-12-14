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
* Desktop app for Windows and macOS: the web page in a window, system notifications, tray icon.
* `scripts/setup.mjs` to create tokens and write the local config.

### Known limitations

* The user interface and the plugin's messages are in Czech only.
* The desktop builds are not signed.
* The plugin has been tried on macOS only.
* The web page cannot start a new conversation; an agent has to write first.
