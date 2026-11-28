# Definition of Done

Version: 2.0

A feature is **Done** only when every applicable item below is true — not simply when it "works on my
machine."

```
[ ] Requirement understood and traced to the active phase plan (doc/plan/)
[ ] Database changes completed (database-standard.md, naming-standard.md, migration-standard.md)
[ ] Validation implemented at the boundary (api-standard.md)
[ ] Authentication + authorization implemented on the server, including data scope for the record
    (security-standard.md); authorization tests added
[ ] Business logic lives in the service layer, not the controller or UI
[ ] Audit event recorded in the same transaction for every state-changing operation
[ ] Sensitive fields protected and access audited, where applicable
[ ] API / Server Action follows the standard response shape
[ ] UI implemented with shadcn/ui and theme tokens (works in light and dark, and at mobile width)
[ ] Error handling implemented (no swallowed errors, no leaked internal errors)
[ ] Loading, empty and offline states implemented
[ ] Lists are paginated / bounded
[ ] Logging implemented where required (no secrets, no sensitive personal data)
[ ] Tests added for critical logic (testing-standard.md)
[ ] No console errors; npm run lint and npm run build succeed
[ ] Unit, integration and e2e test code written for the change — NOT run until the user approves or runs them
    (testing-standard.md "Test policy"; hand-off lists the tests added and the commands)
[ ] No hard-coded secrets; .env.example in sync
[ ] No unnecessary dependencies added (any new dependency was approved)
[ ] Phase plan checklist updated; Version.MD updated for user-visible changes
[ ] Documentation updated (and doc/plan/open-questions.md if a business rule was assumed)
```

This checklist forces an explicit check of the parts that are easy to skip under time pressure (empty
states, authorization tests, audit, docs).
