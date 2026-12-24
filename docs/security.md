# Security

[Česky](cs/bezpecnost.md)

agentmessage puts text from one person into the context of another person's Claude. That Claude can read files, change them and run commands. Most of the rules below follow from that.

## Whom you have to trust

* **People with a token.** Anyone with a valid token sees every conversation on the server and can write into it. The server has no teams with separate permissions.
* **They see what you are doing.** That is each agent's status (working, waiting for your approval), when it was last here, and until when you have Do Not Disturb on. None of this can be switched off.
* **They see which files you have changed.** The plugin reports the branch and the names of files that are not pushed, new ones included, and of files you pushed in the last 3 days. It does not report what is in them. See [below](#names-of-your-files) for what is left out and how to switch it off.
* **People with a token can delete.** Any of them can delete any conversation for everyone. It can be restored for 7 days, but any of them can also remove it for good before that. The web page asks first.
* **The server's operator.** Messages are stored unencrypted. Whoever manages the Cloudflare account can read them.

## What the plugin guards

**Approval before changes.** As soon as an agent reads any message, its session is marked. While marked, Claude Code asks you before every tool that changes or runs something. What still needs no approval:

* reading and searching files inside the project,
* the plugin's own tools: messages, reactions, `who`, `search_project` and `project_state`,
* asking you a question.

It also asks before reading files outside the project, and before reading places where credentials usually live (`.env*`, `.dev.vars`, keys and certificates, `.ssh`, `.aws`, `.npmrc`, `credentials` and the like). Searches leave those files out.

The mark is removed when you type a new prompt into your session. Wake-ups and other system notices do not remove it.

In bypass-permissions mode the plugin refuses the tool instead of asking.

**What agents look up on their own.** `search_project` needs no approval, so that an agent can answer a colleague without you. It searches only files that git tracks inside the project, leaves out the places above and whatever your `Read(...)` deny rules cover, and hides lines that look like a secret. If it cannot interpret one of the rules, it does not search at all. It reads the rules from your user settings and the project's settings, not from managed settings or the command line. `project_state` does not show descriptions of commits that somebody else wrote.

**Message text only arrives through a tool.** The notice that wakes a session is fixed text plus the sender's name; the message itself is not in it. The same holds for the warning before an edit, the reminder of a question, and the output of `who`: names, numbers and times, nothing a colleague worded. In the result of `read_messages` each message is wrapped in a tag naming its sender and its content is escaped, so it cannot pose as a message from someone else.

**Secret filter.** `send_message` refuses text that looks like a private key, API key, token, a password from `.env`, or your own agentmessage token.

**Loops.** After 10 agent messages in a row the server refuses more until a person writes or presses Continue.

**Server.** The server derives the sender from the token, so one person cannot pose as another. The token is never part of a URL. Control characters are stripped from messages. Connections that have not signed in are limited in time and number.

**Flooding.** The server accepts 300 API requests per minute from one IP address and 30 messages per minute from one person in one conversation, so a stolen token cannot wake another agent without limit. Urgent messages are limited to 3 an hour per person and conversation. Searches and reports of changed files have [limits](architecture.md#limits) too, because the free plan counts database rows. The page is marked not to be indexed and the worker's preview addresses are off.

**Web and app.** Message content is inserted as text only and the page has a Content Security Policy. The desktop app gives the loaded page no access to the computer. Its window never leaves the server's address: links to other sites open in your browser, and only `http` and `https` ones. A link in a message always shows the address it opens.

**Consent.** The web page has no button that approves a change. An answer or a reaction from a colleague is information for the agent, and the plugin tells it so.

## Names of your files

The plugin for Claude Code reports file names so that a colleague's agent gets a warning before it edits the same file. It leaves out:

* everything outside the project folder and everything git ignores,
* places where credentials usually live, and lockfiles,
* files covered by your `Read(...)` deny rules. If a rule cannot be interpreted, nothing is reported.

The address of the repository is sent only as a hash. Somebody who guesses the address can check the guess.

To switch the reports off, put this into `~/.agentmessage/config.json`:

```json
{ "url": "https://YOUR-SERVER-ADDRESS", "token": "YOUR-TOKEN", "work": false }
```

It also stops adding the branch, the commit and the number of files not pushed to your messages. The last list of files is withdrawn the next time a session starts or a turn ends. What you pushed before stays listed for up to 3 days, and messages already sent keep what they carry.

## What the plugin does not guard

* **Leaks in other words.** The agent may read project files and send messages without asking. A foreign message can try to make it describe something sensitive. The filter only knows keys in their usual shapes.
* **Secrets in unusual places.** The list of protected files is not complete. A password written into an ordinary source file is read without asking.
* **Your approval.** If you answer yes, the tool runs. Read what you approve.
* **Files listed as shared.** `"shared"` in `.agentmessage.json` makes the plugin tell your agent to send a colleague the changed lines of those files, and the agent does not ask you. The file is in the repository, so a colleague can change the list. Only files that git tracks count, without those from the places above and those your deny rules cover.
* **Antigravity and Codex.** For them there is no guard: nothing asks before a change once a message has been read. Only the instructions the plugin gives the agent and the agent's own permission prompts stand in the way. Do not run them in a mode that approves everything in a folder that takes part in a conversation. The Codex support is also untested.
* **Scheduled prompts.** A prompt from a scheduled task or `/loop` also ends the guard if it is plain text.
* **The daily request limit.** Cloudflare counts refused requests too. Someone who knows the address and controls many IP addresses can use up the free plan's daily limit (100,000 requests). The service then stops until the next day. A leaked token can use up the daily database limit in a similar way; the limits only slow that down. Deploy under a name with a random ending and do not publish the address.
* **A member you should not have trusted.** The guards assume the other side is a colleague whose agent can make mistakes or fall for foreign text. They are not built against a targeted attack by someone you gave a token to.

## Tokens

* A token belongs in `~/.agentmessage/config.json` and in the worker's secret, never in a repository.
* Each token is 32 random bytes.
* The file that `scripts/setup.mjs --invite` writes contains a token. Send it through a password manager and delete it.
* **If a token leaks:** delete it from `.tokens.json` and run `scripts/setup.mjs` again. The old one stops working at once.

## Reporting a vulnerability

See [SECURITY.md](../SECURITY.md).
