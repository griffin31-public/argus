# Historical release inputs

These are **migration test inputs**, not automatic upgrade routes. The tests check original tag identity and SQL, then apply the current migrator to disposable databases twice. They do not prove a container swap or recovery on a host. Follow the [manual bridge](../INSTALL.md#manual-bridge).

| Release | Source commit | SQL files | Starting point |
|---|---|---:|---|
| v0.5.0 | `b83497dfcda633e49e8ed2a753ceb5c9b754a2f6` | 21 | Legacy volume: identify the real source and key |
| v0.6.0 | `5e0b20d239e2dc5872e3a7b8187c6ba666c396cd` | 31 | Legacy volume: identify the real source and key |
| v0.6.1 | `008fda93f1824302ca634a121969bc582d039935` | 32 | Legacy volume: identify the real source and key |
| v0.6.3 | `bd2b449c43b6bc31df9c933b50f6df952cf41f6b` | 32 | Legacy volume: identify the real source and key |
| v0.7.0 | `dcbedaa8ce994b18449929b83f4b6b7436cbaa27` | 40 | Main-tracking host updater |
| v0.7.1 | `432d90cf87a20354953a14ed9b7ea335f5da8935` | 40 | Release-aware portal, older host protocol |

The changelog includes 0.6.2, but it is not a published stable input. Do not infer missing releases or recreate historical tags. Versions predating the listed inputs are unqualified. Use a locally verified backup and an isolated rehearsal. Never assume `latest` or a successful migration proves secret continuity, login, scheduled work or rollback.

The 0035 migration removes Operator privileges and disables Entra sign-ins. Confirm a local recovery administrator before going further. The 0037 fixture checks jobs, executions and logo conversion. Run from a full checkout:

```bash
bun test tests/release-history.test.ts tests/migration-0037.test.ts tests/update-recovery.test.ts
```
