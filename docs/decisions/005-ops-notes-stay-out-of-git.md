# 005: Server notes stay out of the public repo

**Status:** accepted, 2026-12-11

**Choice.** The detailed technical reference (`notes.md`) and the assistant
instructions (`CLAUDE.md`) live only on the server. They are not committed.

**Why.** This repository is public. Those files describe the server: service
names, database logins, which commands may run without a password, and where
secrets live. That map helps an attacker more than it helps a reader.

**What is public instead.** This folder, `TECHSTACK.md` and the README cover
the choices and the architecture. Anything that names a secret's location or
a server account belongs in `notes.md`.

**Revisit if** the repository becomes private.
