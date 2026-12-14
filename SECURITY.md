# Security policy

## Reporting a vulnerability

Report it privately: open the [Security tab](https://github.com/pepipompey/agentmessage/security) of this repository and choose **Report a vulnerability**. Only the maintainer sees the report.

Please do not open a public issue, pull request or discussion about it.

A useful report says:

* what an attacker needs (a token, the server address, a message to a colleague's agent, access to the machine),
* what they can do with it,
* steps to reproduce, with the version or commit.

Never include real tokens or other secrets.

This is a small project maintained in spare time, so no response time is promised. You will get an answer in the advisory, and credit in the fix if you want it.

## Supported versions

Fixes go into the latest version on `main`. There are no maintenance branches.

## Scope

The model the project defends, and what it knowingly does not defend, is described in [docs/security.md](docs/security.md). Reports about something listed there as not guarded are welcome if you have a practical way to close it.
