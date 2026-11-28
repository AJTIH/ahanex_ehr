# Testing Standard

Version: 2.0

Don't try to achieve 100% coverage initially. Start with the code where a bug is expensive or hard to
notice. These priorities follow the concept document's acceptance principles (§16).

## Priority order

```
Authentication (login, lockout, session expiry/revocation, password reset)
Authorization (permission + data scope enforced on the server, no self-approval)
Approval / workflow routing and history
Task engine rules (assignment, recurrence without duplicates, source-link validation, escalation)
Document access control and versioning
Sensitive-field protection
Database transactions (rollback on partial failure)
HR rules once encoded (probation dates, leave balances, effective-dated changes)
KPI / report formulas
BIS: extraction idempotency, watermarks, reconciliation
```

## Why this matters here

The platform's value is *trust*: one record per person, work that cannot silently disappear, decisions
that preserve their history, and documents only the right people can open. Bugs in those areas compound
across every module built on the shared engines, so the engines get tests first.

Pure calculations (leave accrual, probation end date, SLA due time, recurring-task occurrence dates,
KPI results, BIS margin/conversion formulas) belong in `domain/` as pure functions so they can be
unit-tested without a database (see
[`../architecture/folder-structure.md`](../architecture/folder-structure.md)).

Multi-step transactional operations (approval decision + follow-up task + notification, employee
activation, document version publish, role-assignment change) need tests that prove the transaction
**rolls back completely** on partial failure, not just that the happy path succeeds.

## Authorization tests (mandatory for every protected operation)

For each service function that is permission-gated, test at least: no session → rejected; session
without the permission → `forbidden`; permission in a *different* campus/department scope → rejected;
correct scope → allowed. Never rely on UI tests to prove authorization.

Do not hand-write these cases: call `authorizationCases()` from `test-support/authorization-cases.js` in the
service's test file (the repositories mocked, the authorization helpers real). It registers: **no session** (a null
caller is refused and nothing is touched) · **no permission** (FORBIDDEN) · **wrong campus** (the right held at another
campus) · **scoped only** (a right held for one organization / department / own records never opens a campus-wide
operation) · **right permission** (allowed). For scope-aware data pass `scoped: { allowed, notAllowed }` and the helper
adds **wrong scope** (refused, or `outsideSeesNothing(result)` for a list) and **right scope** (allowed) instead of
"scoped only". Examples: `src/lib/auth/test/authorization-pattern.test.js` (the pattern itself, campus-wide and
scope-aware), `session-admin-authorization.test.js`, `audit-view-authorization.test.js`, `review-authorization.test.js`.
A new protected service function is not done until it has its `authorizationCases` block.

## Performance

Operational lists are paginated and exercised against realistic volumes (the concept sizes for ~200
concurrent users — confirm with load tests rather than assumption). Record slow-query findings.

## What not to over-test

- Generic UI primitives in `components/ui/` with no business logic.
- Thin controller code that only validates and delegates to a service (test the service instead).

## Tooling and commands

Dev-only packages: Vitest, jsdom, Testing Library (`react`, `dom`, `user-event`) and Playwright
(Chromium). Nothing here ships to production. `@testing-library/jest-dom` is **not** installed — use the
plain DOM helpers in `test-support/dom.js` (`isChecked`, `isDisabled`, `slotOf`).

| Command | Layer | Needs | Config |
| --- | --- | --- | --- |
| `npm test` | **Unit + component** — services with mocked repositories, pure guards, validation, React forms/tables in jsdom | nothing | `vitest.config.mjs` |
| `npm run test:integration` | **Integration** — real SQL, transactions, migrations on MySQL 8 | MySQL from `.env` | `vitest.integration.config.mjs` |
| `npm run test:e2e` | **End-to-end** — real Chromium against a production build + MySQL | MySQL; first run builds (~1–2 min) | `playwright.config.mjs` |
| `npm run test:all` | **Automation** — lint → unit → integration → build → e2e; stops at the first failure | MySQL | `package.json` |

`npm run test:watch` reruns unit tests on save. One-time after `npm install` on a new machine:
`npx playwright install chromium`.

**The test database.** Integration and e2e tests use a throwaway database, `chams_test` by default
(`TEST_DB_NAME` overrides it). It is dropped and rebuilt from `database/migrations/` + `database/seed.js`
on every run and dropped afterwards (`KEEP_TEST_DB=1` keeps it for inspection). `test-support/test-database.js`
refuses any name that does not end in `_test` or that equals `DB_NAME`, so a run can never wipe the real
database. The e2e server builds into `.next-e2e/` on port 3100 (set `E2E_PORT` if that port is taken), so it never disturbs `npm run dev`. No
email is sent (`SMTP_HOST` is blanked). The Oracle EHR is **never** contacted by any test.

## Conventions

- **Where tests live:** a `test/` folder beside the code (`features/<domain>/test/`, `lib/auth/test/`) for
  unit and component tests; an `integration/` folder beside the code for real-database tests;
  `e2e/*.spec.js` for browser tests. Shared helpers live in `test-support/` (`actors.js` builds an
  `actor` with permissions per campus; `integration-db.js` gives integration helpers; `dom.js` gives DOM checks).
- **Component tests** are `*.test.jsx` and start with `// @vitest-environment jsdom`. Mock the feature's
  `actions/` module and `next/navigation`; never import a real Server Action into jsdom.
- **Services are tested with mocked repositories** and a fake `withTransaction` (`fakeWithTransaction`
  from `test-support/actors.js`) so a test can check that every write and the audit row used the same
  transaction. Anything that depends on SQL behaviour (constraints, rollbacks, `is_active` filters) goes
  in `integration/`.
- **Every new service function** gets: a permission-denied test (including the *wrong-campus* case), a
  validation test, an audit-row-in-the-same-transaction test, and a not-found / duplicate test where they apply.
- **Every new screen** gets component tests for its form (validation via shadcn `FieldError`, server error,
  pending/double-submit, offline) and table, and an e2e spec if it is a new user flow (including a
  read-only user being refused).
- **Every migration that changes data** gets an integration test that applies the migrations before it to
  a scratch `*_test` database, inserts representative rows, applies the new files and checks the result
  (see `src/lib/db/integration/migrations.test.js`).
- **Files and viruses.** Tests never contact a real SFTP server or a real antivirus: the SFTP driver is tested
  against a fake `ssh2-sftp-client`, Defender against a fake `execFile`, the local driver against a temp folder.
  `VIRUS_SCANNER=mock` recognises the EICAR test string, which `test-support/eicar.js` **assembles at runtime** so the
  repository never contains the whole string (a real antivirus would quarantine it). The e2e server is always
  `production`, so it opts in to the test backends with `ALLOW_INSECURE_TEST_BACKENDS=1` (set only in
  `playwright.config.mjs`; never on a real server) and stores into a throwaway `storage-e2e/` that is wiped each run.
  After a real deployment, check **Settings → File storage** shows three green checks and upload an EICAR file once
  to see Defender block it.
- **Viewer and settings.** pdf.js is replaced by a fake in jsdom (a document of N pages whose `render` records the call); the real renderer is exercised in e2e against a valid PDF built by `test-support/pdf.js` (`makePdf`) — assert the modal size, that canvases contain dark pixels, that there is no `iframe`/`embed`, and that `contextmenu`, Ctrl+S, Ctrl+P and PrintScreen are default-prevented (dispatch the events and read `defaultPrevented`; `emulateMedia({ media: "print" })` proves the print rule). The settings e2e spec flips each switch and checks BOTH the UI and a raw API call, plus a link issued before the switch was turned off; it always restores the settings and the storage folder it changed.
- **A test must be able to fail.** After writing one for a guard (permission, lock, read-only SQL), break
  the guard temporarily and confirm the test goes red, then restore it.
- **e2e:** each test gets its own `X-Forwarded-For` address (`e2e/support/test.js`) so login rate limits
  never leak between tests; the e2e server sets `TRUST_PROXY=true` because the header is ignored otherwise
  (`security-standard.md` §2). It also sets `MFA_REQUIRED_ROLES=""` so the seeded admin signs in with a password
  only — two-factor, the pepper, password history and the admin set-password link are covered by unit tests
  (`features/auth/test/`, `lib/auth/test/`), not yet by an e2e journey. The per-user login limit (5 / 15 min) fires before the account-lock check;
  a test that needs the lock path alone clears `rate_limits` in the test database first.
- **No browser automation, no e2e run, unless the user asks (owner rule 2026-11-24).** Never open a browser on your own: no Playwright (the MCP browser tools, `npx playwright`, screenshots of the running app) and no `npm run test:e2e` / `npm run test:all`. To check a screen, read the code and the unit tests; the user looks at the screen. Write the e2e spec code, but leave running it to the user.
- **Test policy — write all, run none until approved.** For every change write the unit tests (`test/`), integration tests (`integration/`) and e2e specs (`e2e/`) that apply: a service, validation or form change gets unit tests; a repository, migration or transaction gets integration tests; auth, authorization or a screen flow gets an e2e spec. **Do not run** `npm test`, `npm run test:integration`, `npm run test:e2e` or `npm run test:all` on your own — run them only after the user approves, or leave them for the user to run manually. In the hand-off, list the tests added and the command for each. `npm run lint` and `npm run build` are not tests and may still be run before saying a task is done.
