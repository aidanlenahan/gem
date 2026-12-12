# Decisions

One file per decision that someone would otherwise undo by accident. Each says
what was chosen, why, and what would make us revisit it. Add one when a choice
isn't obvious from the code. Mark it superseded rather than deleting it.

| # | Decision | Date |
|---|---|---|
| [001](001-web-on-cloudflare-pages.md) | Serve the web app from Cloudflare Pages | 2026-12-10 |
| [002](002-media-on-local-disk.md) | Store uploaded photos on the API server's disk | 2026-05-13 |
| [003](003-one-database-login-per-environment.md) | One database login per environment, no superuser | 2026-12-10 |
| [004](004-deploys-refuse-unchecked-code.md) | Deploys refuse uncommitted or unchecked code | 2026-12-11 |
| [005](005-ops-notes-stay-out-of-git.md) | Server notes stay out of the public repo | 2026-12-11 |
