# AI Task Workflow

Version: 1.0

Before modifying code, an AI coding agent follows this sequence:

```
1. Read architecture documentation.
2. Read coding standards.
3. Read relevant feature documentation.
4. Inspect existing implementation.
5. Reuse existing patterns.
6. Implement the smallest appropriate change.
7. Test the change.
8. Report what was changed and any remaining risks.
```

## Expanded

1. **Read architecture documentation** — [`../architecture/architecture.md`](../architecture/architecture.md),
   [`folder-structure.md`](../architecture/folder-structure.md),
   [`data-flow.md`](../architecture/data-flow.md), and the root
   [`../../CLAUDE.md`](../../CLAUDE.md).
2. **Read coding standards** — [`../development/coding-standard.md`](../development/coding-standard.md),
   [`api-standard.md`](../development/api-standard.md),
   [`security-standard.md`](../development/security-standard.md); for anything touching the
   database, [`../database/database-standard.md`](../database/database-standard.md),
   [`naming-standard.md`](../database/naming-standard.md),
   [`migration-standard.md`](../database/migration-standard.md).
3. **Read relevant feature documentation** — the current phase plan file in
   [`../plan/`](../plan/) for the module being worked on (the user writes this by hand before each
   phase begins; see "Plan workflow" in the root `CLAUDE.md`).
4. **Inspect existing implementation** — find the actual repository/service/component this change
   touches or extends; don't assume its shape from the docs alone once code exists.
5. **Reuse existing patterns** — same layer boundaries, same naming, same transaction helper, same
   response shape as neighboring code.
6. **Implement the smallest appropriate change** — see
   [`ai-development-rules.md`](./ai-development-rules.md) §2 ("don't improve unrelated code").
7. **Test the change** — write the unit, integration and e2e test code for it, but do **not** run the test commands
   (`npm test`, `test:integration`, `test:e2e`, `test:all`) until the user approves or runs them; lint/build may be run; for anything covered by
   [`../development/testing-standard.md`](../development/testing-standard.md) priorities
   (financial calculations, stock movements, transactions), verify manually if automated tests
   don't yet exist, and say so explicitly rather than claiming untested code works.
8. **Report what was changed and any remaining risks** — call out anything skipped, any assumption
   made where requirements were ambiguous, and anything that should be reviewed by a human before
   it touches production data (per [`ai-development-rules.md`](./ai-development-rules.md) §1,
   items 6–8).
