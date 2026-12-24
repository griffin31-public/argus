# Argus — Agent Instructions

`CLAUDE.md` is the **single source of truth** for this repository. Read [`CLAUDE.md`](./CLAUDE.md) before making changes.

## Quick Rules for Every Agent (AGY, Claude Code, Codex, Raycast, etc.)

1. **Read `CLAUDE.md`** for stack, conventions, UI rules (`docs/DESIGN.md`), and critical gotchas.
2. **Run `bun run check`** (`typecheck`, `lint`, `plugin:validate`, `arch:check`) before finishing; for `scripts/updater/` changes, also run the Linux Docker command in `docs/01-Architecture/TESTING.md`.
3. **Never squash `drizzle/0000`–`0043`** and **never break the `P1 ← … ← P8` dependency order** enforced by `bun run arch:check`.
4. **Commits:** Short plain-English Conventional Commits (`type(scope): summary`), always signed off with `git commit -s`.
