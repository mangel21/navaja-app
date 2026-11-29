# Security

Navaja runs on your PC and, if you turn on phone access, serves a small web app that other devices can reach through
Tailscale. That part (`navaja/remote.py` and `ui/remote/`) is where security matters most. Its design and defences are
described in [docs/REMOTE_API.md](docs/REMOTE_API.md).

## Reporting a vulnerability

Please report it privately through GitHub:
[Security → Report a vulnerability](https://github.com/mangel21/navaja-app/security/advisories/new).
Don't open a public issue.

Include what an attacker needs (for example, a paired phone, another device on the same tailnet, or a local
program), the steps to reproduce it and what they get. You'll get an answer as soon as possible. Once a fix is
released, the advisory is published with credit to you, unless you'd rather stay anonymous.

## Supported versions

Only the latest release gets security fixes.
