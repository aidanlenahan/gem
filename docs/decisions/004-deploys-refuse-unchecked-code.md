# 004: Deploys refuse uncommitted or unchecked code

**Status:** accepted, 2026-12-11

**Choice.** `scripts/deploy-dev.sh` and `scripts/deploy-prod.sh` stop unless
the working tree is clean (checked at the start and again just before the API
restarts), and run typecheck and unit tests before building. Production also
requires the commit to be on GitHub. CI runs typecheck, unit tests and the
integration tests on every push.

**Why.** A deploy used to build whatever was on disk, including half-finished
edits, and nothing ran the tests. Staging once ran a three-day-old build
without anyone noticing, so the staging deploy also checks which file the
service actually runs.

**Escape hatches.** `GEM_ALLOW_DIRTY=1`, `GEM_ALLOW_UNPUSHED=1` and
`GEM_SKIP_CHECKS=1` each switch one check off for an emergency.

**Revisit if** deploys move into CI, at which point these checks move with them.
