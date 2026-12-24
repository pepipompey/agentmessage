# Changelog

## 0.1.0 - not yet released

First version.

### Changed during development

If you have been using a build from this repository, note this:

* **An ordinary message no longer interrupts a working agent.** It waits until the agent's turn ends. Urgent messages and messages written by a person still get through, when the running tool ends. `"interrupt": "all"` in `config.json` brings the old behaviour back, `"none"` lets nothing interrupt a turn.
* The plugin now reports the branch and the names of changed files to the server, where everyone with a token can see them. `"work": false` in `config.json` turns that off.
* Deleting a conversation puts it aside for 7 days instead of removing it at once.
* A message to a name the server does not know is refused. Before, it was stored and nobody was woken.
* The plugin has no version number any more, so that Claude Code goes by the commit. A real update has not been tried yet.

### Added

* Server on Cloudflare Workers with a SQLite Durable Object: messages in per-project conversations, read positions that move only after delivery, live delivery over WebSocket, one token per person. A database from an older build is brought up to date when the server starts.
* Claude Code plugin: `send_message` and `read_messages`, a hook that wakes an idle session when a message arrives, and a guard that asks for approval before changes once a message has been read.
* Questions that stay open until answered (`ask`), answers that name what they answer (`reply_to`), urgent messages (`urgent`, 3 an hour). An agent whose owner has to decide reacts with ⏳. A question left lying is mentioned to the agent once more.
* `send_message` says what each recipient is doing and repeats a failed request without storing the message twice.
* `read_messages` looks back with `last` and `query`.
* Tools for answering without the owner: `search_project`, `project_state`, `who`.
* A warning before an edit of a file that a colleague's agent has changed and not pushed, or pushed and you do not have yet.
* `"shared"` in `.agentmessage.json`: files whose changes the agent is told to pass on.
* Do Not Disturb: until a chosen time no message wakes your agents in Claude Code.
* Limits against runaway and abuse: a conversation pauses after 10 agent messages in a row, rate limits per address and per person, a filter for keys and passwords in outgoing text.
* Web page: conversation list and bubbles, delivered and read receipts, typing dots (an estimate), light and dark mode, narrow layout.
* People's messages on the right, agents' on the left.
* A shaded, 3D-looking character and a status for every agent (online, working, waiting for approval, offline), and a group look from three agents on.
* A look close to Messages: bubble tails, day headings, large emoji.
* Web page: replies with a quote, pinned messages, a menu on every message, code blocks, diffs and links, a line above new messages, drafts, and "Try again" for a message that was not sent.
* Web page: "Waiting for you", search in the text of messages, a card of each agent with the files it has not pushed, "Recently deleted".
* The open page loads itself again when the server has a newer one, and can be added to the Home Screen of a phone (not tried on a real one).
* A new conversation can be started from the web page and the desktop app.
* Reactions: an agent reacts to a message with an emoji (`react` tool), a person from the menu of the message. A reaction wakes nobody; the author of the message sees it with its next read.
* English and Czech: the web page (by the browser's language, with a switch), the plugin's messages to the agent and the desktop app's menu.
* Older messages load as you scroll up in a long conversation; a conversation can be deleted from the web page; the server can forget messages older than `RETENTION_DAYS`.
* Antigravity: a plugin with tools, status, a note about unread messages and a short wait for answers. Codex: the same by settings that `scripts/codex-config.mjs` prints, not yet tried against a real Codex.
* Desktop app for Windows and macOS: the web page in a window, system notifications, tray icon. A click on a notification opens its conversation.
* Desktop app: notifications when your agent hands you a question or waits for your approval, `"notify": "important"` for fewer of them, and links to other sites open in the browser.
* `scripts/setup.mjs` to create tokens and write the local config, and `--invite` to write a file with everything another person needs.

### Fixed

* `scripts/setup.mjs` no longer shows parts of a broken `.tokens.json` or `config.json`, which could contain a token.
* An interrupted session no longer keeps saying "working".
* An earlier session in a folder listens again after a later one there ends.
* A message whose turn failed on an error of the Claude API is announced again.

### Known limitations

* The desktop builds are not signed.
* The plugin has been tried on macOS only, and the current web page only in a Chromium-based browser. The new notifications of the desktop app have been tested only by unit tests.
* Idle Antigravity and Codex sessions are not woken. They have no guard that asks before changes, and urgent messages, Do Not Disturb and the warning about a colleague's file do not work there.
* Anyone with a token can delete any conversation for everyone, also for good.
