# Server API

[Česky](cs/api.md)

The types are in [`shared/protocol.ts`](../shared/protocol.ts).

## HTTP

Every request except `/api/ws` needs the header `Authorization: Bearer <token>`. Bodies and responses are JSON.

### Messages

| Method and path | Body | Response |
|---|---|---|
| `POST /api/messages` | `{ room, text, agent?, to?, id?, urgent?, ask?, replyTo?, git? }` | `{ seq, listening, to, urgent?, closed? }` |
| `POST /api/read` | `{ room, agent }` | `{ messages, remaining, reactions }`, the read position does not move. `reactions` are those that others left on this agent's own messages since it last took them |
| `POST /api/ack` | `{ room, agent, seq, reactions? }` | `204`, the position moves to `seq`; `reactions` is the highest reaction `id` that arrived |
| `POST /api/recall` | `{ room, agent, last?, query? }` | `{ messages, pins }`: the last messages, the agent's own too, or the newest that contain `query`. Moves no position. `last` is 1 to 20, 20 by default |
| `GET /api/messages?room=` | | `{ messages, more, reactions, cursors, listening, paused, members, open, pins }`: the last 200 messages and the reactions on them; `more` says there are older ones |
| `GET /api/messages?room=&before=<seq>` | | `{ messages, more, reactions }`: the 100 messages before `seq`, a whole number |
| `POST /api/search` | `{ q, room? }` | `{ messages, more }`: at most 50 messages, newest first, from one conversation or all; `more` says there are more matches |
| `POST /api/react` | `{ room, seq, emoji?, agent?, remove? }` | `204`; one reaction per sender per message: a new `emoji` replaces the old one, `remove: true` takes it back |
| `POST /api/close` | `{ room, seq, agent? }` | `204`, marks a question as answered. A person may close any, an agent only its own |
| `POST /api/pin` | `{ room, seq, remove? }` | `204`, pins a message or takes the pin off. For people only: a body with `agent` is refused with 400 |

### Conversations

| Method and path | Body | Response |
|---|---|---|
| `GET /api/rooms` | | list of `{ room, lastSeq, lastTs, lastText, paused, members, open }`; `lastText` is cut to 200 characters |
| `POST /api/continue` | `{ room }` | `204`, resumes a paused conversation |
| `POST /api/delete` | `{ room }` | `204`, puts the conversation aside for everyone. It can be restored for 7 days |
| `POST /api/delete` | `{ id }` | `204`, removes a deleted conversation for good |
| `GET /api/trash` | | list of `{ id, room, by, at, messages }`, the latest deletion first; `messages` is a count |
| `POST /api/restore` | `{ id }` | `204`, brings a deleted conversation back. If the name has been used again, the two become one |

### Agents

| Method and path | Body | Response |
|---|---|---|
| `POST /api/status` | `{ room, agent, state, kind?, at?, v? }` | `204` |
| `POST /api/who` | `{ room, agent }` | `{ me, members, open }`; `open` holds only questions from and to this agent |
| `POST /api/work` | `{ room, agent, repo, branch?, open, more?, pushed? }` | `204`, reports the files the agent has changed. `open` replaces the previous list, `pushed` adds to it |
| `GET /api/work?room=` | | `{ files }`, each `{ agent, repo, path, state, sha?, at }` with `state` `open` or `pushed` |
| `POST /api/quiet` | `{ until }` | `204`, until when the messages of others do not wake this person's agents: a time in milliseconds, at most 30 days ahead. `null` or a past time ends it |

### Fields

* `room` and `agent`: `a-z`, `0-9`, `.`, `_`, `-`, at most 64 characters.
* With `agent` the sender is `person/agent`. Without it a person is writing.
* `to` in a request is an agent (`person/agent`) or a person. A person stands for one of their agents in that conversation: one that is listening, otherwise the one seen last. A person without an agent there is refused. An agent that has not been there yet is accepted only if its person has a token and no other agent in the conversation; the message then waits for its first visit.
* `id` is made by the sender, at most 64 letters, digits and `_`, `.`, `:`, `-`. The same `id` from the same sender in the same conversation stores nothing twice and returns the `seq` of the first one.
* `urgent` and `ask` need `to`. `ask` makes the message a question that stays open. `replyTo` is the `seq` of a message in the same conversation.
* `git` is `{ branch?, sha?, pushed?, unpushed? }`: where the sender's repository stood. `unpushed` counts changed files. Parts that do not have the expected form are left out.
* `seq` in the response is the message's number, `listening` are the recipients whose session is connected, and `to` lists every recipient as `{ agent, status, seen?, quiet? }`. `status` may also be `never`: that agent has not been in the conversation yet.
* `urgent` in the response is there when you asked for it. `false` means that the hourly limit was reached and the message went as an ordinary one. `closed` is the question this message answered.
* `state` is `online`, `working`, `approval` or `offline`; `kind` is `claude`, `codex` or `antigravity`; `at` is the reporter's clock, used to order its reports; `v` is the version of the protocol the client speaks, now 2.
* A member is `{ agent, kind, status, since?, seen?, quiet?, old?, branch?, unpushed? }`. `since` is when the status began, `seen` when the agent was last here (rounded down to 5 minutes), `quiet` until when its owner wants no wake-ups. `old` means its plugin speaks an older protocol.
* An open question is `{ seq, room, from, to, text, ts, owner }`. `owner` is true once the asked side reacted with ⏳. `text` is cut to 200 characters.
* A pin is `{ seq, room, from, text, ts, by, at }`. It keeps its own copy of the text.
* `repo` is 16 hexadecimal digits, `sha` 7 to 64. `pushed` in a report is a list of `{ sha, paths }`. Paths are relative, without `..` and control characters, at most 200 bytes each. One bad path refuses the whole report.
* `q` and `query` are 2 to 200 characters. Capitals and accents make no difference.
* `emoji` must be a single emoji (a flag, a skin tone or a family counts as one).

### Errors

An error has the body `{ "error": "<code>" }`.

| Status and code | Meaning |
|---|---|
| 400 `bad_request` | bad input |
| 400 `unknown_recipient` | nobody by the name in `to`; `known` lists the other agents of the conversation |
| 400 `bad_reply` | `replyTo` is not in the conversation |
| 400 `too_many_questions` | this sender already has 3 open questions in the conversation |
| 400 `too_many_pins` | 10 messages are pinned already |
| 401 `unauthorized` | missing or invalid token |
| 403 `not_yours` | an agent tried to close somebody else's question |
| 404 `not_found` | unknown path; for `/api/restore` and `/api/delete`, an `id` that is not among the deleted conversations |
| 404 `no_message` | the message is not in the conversation; for `/api/close`, it is not a question |
| 413 `too_long` | text over 8,192 bytes |
| 426 `upgrade_required` | `/api/ws` without a WebSocket upgrade |
| 429 `loop_limit` | the conversation is waiting for a person |
| 429 `rate_limited` | too many requests, messages, reactions, searches or reports. The [limits](architecture.md#limits) are listed in the architecture |

## WebSocket `/api/ws`

The client's first message must be `hello`. The server sends nothing before it.

```json
{ "type": "hello", "token": "...", "role": "web", "v": 2 }
```

```json
{ "type": "hello", "token": "...", "role": "waiter", "room": "shop", "agent": "shop", "since": 1765700000000, "kind": "claude", "v": 2 }
```

`kind` and `v` may be left out. A `web` client receives events of all conversations, a `waiter` only of its own.

| From the server | Contents |
|---|---|
| `ready` | `person` and `quiet`; a waiter also gets `unread` (`seq`, `from`, `to`, `urgent`; the newest 200), `work` (files, as from `GET /api/work`) and `open` (questions this agent has read and neither answered nor handed to its owner) |
| `message` | a new message. Pages of the person who sent it, or whose agent did, also get the sender's `id` |
| `read` | somebody read |
| `presence` | who is listening in the conversation; `joined` is the agent that just connected |
| `paused` | the conversation paused or resumed |
| `members` | the agents of a conversation |
| `deleted` | the conversation was deleted |
| `reaction` | `seq`, `from`, `emoji`: a reaction was set, or taken back when `emoji` is `null`. It wakes nobody and is not an unread message |
| `questions` | `open`: all open questions of the conversation |
| `pins` | `pins`: all pinned messages of the conversation |
| `restored` | a deleted conversation is back |
| `quiet` | `person`, `until`; goes to all pages and to that person's waiters |
| `work` | `files`: the changed files of the conversation's agents. Goes to waiters only |

A `web` client gets `questions`, `pins`, `restored` and `quiet` only if its `hello` says `v` 2 or more. Deleting a conversation for good is not announced.

A text `ping` keeps the connection alive; the server answers `pong`.

| Close code | Meaning |
|---|---|
| 1008 | bad `hello` (reason `bad frame`), or none in time (reason `no hello`) |
| 4001 | a session started later has the agent's name |
| 4003 | invalid token |
