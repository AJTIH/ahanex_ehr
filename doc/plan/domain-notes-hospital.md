# Domain Notes — Hospital Campus Administration

Distilled from the concept document (v0.2 BIS). These are *direction*, to be validated with process owners.
Anything undecided is in [`open-questions.md`](./open-questions.md).

## Shared entities (concept §4)

| Entity / service | Purpose | Ownership rule |
| --- | --- | --- |
| Organization / campus / building / floor / room | Operational location hierarchy | `organization` feature |
| Department & designation | Structure, reporting relationships, approved positions | `organization` feature |
| Person / candidate / employee | Candidate history → employee via an approved hiring workflow; employment assignments with history | `hr` feature |
| User & access identity | Login, role, permission, data scope — **not the same as an employee record** | `user`/`role` + `lib/auth` |
| Asset & vendor | Equipment, facilities, suppliers (later modules) | `asset` / `vendor` |
| Task engine | One lifecycle, many assignees, source links | `task` feature |
| Document engine | Metadata, versions, access, review, expiry | `document` feature |
| Workflow / approval | Versioned routes, decisions, delegation, escalation | `approval` feature |
| Audit & notification | Traceability and reminders | `auditService`, `notification` |

## Employee & candidate lifecycle (concept §5)

```
Manpower plan / requisition → Candidate sourcing → Application → Screening → Interview → Reference checks
 → Selection and offer → Pre-joining → Onboarding → Employee
Employee → Induction & training → Probation → Attendance & leave → Tasks & goals
 → Performance / appraisal → Payroll & benefits → Separation
```

Rules: preserve candidate/recruitment history on hire; keep employment status and category transitions
explicit and traceable; use **effective dates** for department, designation, reporting manager, shift,
employment; link employee documents, induction completion, training, assigned assets and exit clearances to
the employee; payroll, bank, identity, medical and disciplinary data are **restricted**. The supplied HR
policy is a discovery source — capture its rules as *configurable* requirements and validate with HR/legal
before encoding.

## Task engine (concept §6)

Assignment (one/many employees, department, cross-department; owner vs collaborators) · hierarchy (task,
subtask, checklist, dependencies) · lifecycle (configurable statuses, due dates, priority, comments,
attachments, full status history) · recurrence (daily/weekly/monthly/rule-based, no duplicates) · source
links (tickets, incidents, maintenance, audits, meeting minutes, requests, goals) · goals & KPIs · SLA,
overdue alerts, escalation · reporting (open/overdue/completed by employee, department, source, priority,
SLA, period).

**Design decision:** a task link = source module + source record; integrity and authorization are validated
in application logic (no DB-level polymorphic FK).

## KPI & performance model (concept §7)

```
Organization goal → Department goal → Employee goal → KPI definition & target → Operational evidence → KPI result → Review / appraisal
```

Define owner, formula, unit, target, frequency, source data, exception rules. Store **period snapshots** so
history doesn't change when current records are edited. Allow documented manager adjustments. Never equate
task completion volume with performance without agreed quality/context measures.

## Document management (concept §8)

Coverage: employee files, recruitment, training, assets, buildings, legal records, government documents,
AMC/CMC, warranty, SOPs, manuals, licences, accreditation evidence. Capabilities: metadata & classification,
version control, review/approval/publication/expiry, access by role/department/relationship/sensitivity,
reminders and retention, access/download audit. Files in protected storage, never in ordinary relational
columns; a URL never grants access.

## Workflow & approval (concept §9)

Workflow definition & version → instance → step → assigned approver → action → comments → timestamps.
Approver resolution by role, reporting line, department, designated authority or named user. Actions:
approve, reject, return for correction, delegate, cancel, escalate. Capture the rule version at start;
prevent self-approval; exceptions need an explicit permission and a recorded justification.

## Security & audit (concept §10)

Authentication (secure sessions, strong passwords or approved IdP, optional risk-based MFA, expiry,
revocation) · Authorization (RBAC + data scope: own record / own department / campus / organization) ·
sensitive fields restricted independently · audit trail (actor, action, entity, time, outcome, change
metadata) · file security · application security (server validation, parameterised SQL, CSRF, XSS, rate
limiting, secrets) · operational security (TLS, protected & restore-tested backups, least-privilege DB
accounts, monitoring) · privacy & retention rules.

## BIS (concept §18)

Oracle 11g EHR (read-only source) → scheduled extraction → validate/transform → MySQL BIS tables → BIS
APIs → role-protected dashboards. Subject areas: pharmacy sales, doctor requests to pharmacy, pharmacy
margin, purchase, historical analysis, data quality & reconciliation. Detail:
[`../architecture/bis-architecture.md`](../architecture/bis-architecture.md).

## Initial acceptance principles (concept §16)

1. One person/employee record relates to authorized modules without duplicates.
2. Tasks can be created by users or linked from another module, assigned to many, tracked and audited.
3. A workflow routes an item to configured approvers and preserves its full decision history.
4. A document can be securely uploaded, versioned, linked, and accessed only by authorized users.
5. Permissions are enforced on the server, not only by hiding UI elements.
6. Critical actions and sensitive record changes have a traceable audit history.
7. Operational lists are paginated and tested against realistic data volumes.
8. Documented backup, restore, error monitoring and release procedures exist.
