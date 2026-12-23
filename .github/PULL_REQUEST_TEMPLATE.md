## Target Branch
- [ ] Feature / bugfix targeting **`dev`**
- [ ] Promotion from **`dev` → `main`**

## Summary
<!-- Concise description of changes and affected subsystems -->

## Verification
- [ ] `bun run typecheck`
- [ ] `bun run lint`
- [ ] `bun test tests/`
- [ ] `bun run build`
- [ ] `bun run e2e:app`

## Community report (only if you added or changed one)

A report pull request changes only `community-reports/<id>.yaml`, `community-reports/<id>.md` and, if needed, `docs/04-Guides/report-catalog.md`. Anything else goes in a separate pull request; CI checks this.

### The five questions

1. **What real problem does this solve?**
2. **Who should receive it?** (identity admins, security, helpdesk, IT operations or management)
3. **What should that person do when they get it?**
4. **When should Argus stay silent?**
5. **Why isn't an existing report enough?**

### Test counts

Counts only: no names, addresses, IDs, domains or raw output from your tenant.

- Rows matched:
- Rows excluded:
- Rows uncertain (a value the report needs was missing):
- Data: fictional fixture / live tenant

### Review standard

A report is merged only when it meets every point.

- [ ] It solves a real problem and names who receives it.
- [ ] Findings name the exact setting or rule and show the expected and observed values. Inventory reports say which items are included and why.
- [ ] The recipient knows what to do, and the report says when Argus stays silent.
- [ ] No existing report already covers it.
- [ ] The query reads only the fields the report shows, with permissions Argus already holds.
- [ ] The fix steps are safe and correct, and links go where they say.
- [ ] The fixture is fictional (`*.example` domains, made-up IDs) and `bun run report:test <id>` passes.
- [ ] The test counts above say how it behaved, and on which kind of data.
