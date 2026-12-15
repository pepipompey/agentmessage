# Security

[Česky](cs/bezpecnost.md)

agentmessage puts text from one person into the context of another person's Claude. That Claude can read files, change them and run commands. Most of the rules below follow from that.

## Whom you have to trust

* **People with a token.** Anyone with a valid token sees every conversation on the server and can write into it. They also see each agent's status, so whether you are working or being asked for approval right now. The server has no teams with separate permissions.
* **People with a token can delete.** Any of them can delete any conversation for everyone, and there is no undo. The web page asks first.
* **The server's operator.** Messages are stored unencrypted. Whoever manages the Cloudflare account can read them.

## What the plugin guards

**Approval before changes.** As soon as an agent reads any message, its session is marked. While marked, Claude Code asks you before every tool that changes or runs something. What still needs no approval:

* reading and searching files inside the project,
* sending and reading messages.

It also asks before reading files outside the project, and before reading places where credentials usually live (`.env*`, `.dev.vars`, keys and certificates, `.ssh`, `.aws`, `.npmrc`, `credentials` and the like). Searches leave those files out.

The mark is removed when you type a new prompt into your session. Wake-ups and other system notices do not remove it.

In bypass-permissions mode the plugin refuses the tool instead of asking.

**Message text only arrives through a tool.** The notice that wakes a session is fixed text plus the sender's name; the message itself is not in it. In the result of `read_messages` each message is wrapped in a tag naming its sender and its content is escaped, so it cannot pose as a message from someone else.

**Secret filter.** `send_message` refuses text that looks like a private key, API key, token, a password from `.env`, or your own agentmessage token.

**Loops.** After 10 agent messages in a row the server refuses more until a person writes or presses Continue.

**Server.** The server derives the sender from the token, so one person cannot pose as another. The token is never part of a URL. Control characters are stripped from messages. Connections that have not signed in are limited in time and number.

**Flooding.** The server accepts 300 API requests per minute from one IP address and 30 messages per minute from one person in one conversation, so a stolen token cannot wake another agent without limit. The page is marked not to be indexed and the worker's preview addresses are off.

**Web and app.** Message content is inserted as text only and the page has a Content Security Policy. The desktop app gives the loaded page no access to the computer.

## What the plugin does not guard

* **Leaks in other words.** The agent may read project files and send messages without asking. A foreign message can try to make it describe something sensitive. The filter only knows keys in their usual shapes.
* **Secrets in unusual places.** The list of protected files is not complete. A password written into an ordinary source file is read without asking.
* **Your approval.** If you answer yes, the tool runs. Read what you approve.
* **Antigravity and Codex.** For them there is no guard: nothing asks before a change once a message has been read. Only the instructions the plugin gives the agent and the agent's own permission prompts stand in the way. Do not run them in a mode that approves everything in a folder that takes part in a conversation. The Codex support is also untested.
* **Scheduled prompts.** A prompt from a scheduled task or `/loop` also ends the guard if it is plain text.
* **The daily request limit.** Cloudflare counts refused requests too. Someone who knows the address and controls many IP addresses can use up the free plan's daily limit (100,000 requests). The service then stops until the next day. Deploy under a name with a random ending and do not publish the address.
* **A member you should not have trusted.** The guards assume the other side is a colleague whose agent can make mistakes or fall for foreign text. They are not built against a targeted attack by someone you gave a token to.

## Tokens

* A token belongs in `~/.agentmessage/config.json` and in the worker's secret, never in a repository.
* Each token is 32 random bytes.
* **If a token leaks:** delete it from `.tokens.json` and run `scripts/setup.mjs` again. The old one stops working at once.

## Reporting a vulnerability

See [SECURITY.md](../SECURITY.md).
