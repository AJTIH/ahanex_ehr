# Phase 1 · M6a — Minimal employee list

Status: **Approved 2026-11-19 and built** (checklist in §8, differences in §9). Migration not yet applied; tests not yet run.
Parent: [`phase-1-platform-foundation.md`](./phase-1-platform-foundation.md) M6 increment 1 (person / employee master).

## 1. Purpose

The Doc module needs real people to name as custodians of a document
([`phase-1-m5b-documents.md`](./phase-1-m5b-documents.md), decision Q-D, 2026-11-19: "build a minimal
HR employee list first"). This slice is the smallest part of the HR employee master that makes that
possible: who the person is, their employee number, and where they work. Everything else in M6 stays
gated by open question Q2 (exact HR scope) and is not touched.

## 2. What is in, what is out

**In:** person name and contact, employee number, organization, current department and designation
(with history), active / left.

**Out (later M6 increments):** salary, bank, government IDs, medical and disciplinary records (the
sensitive tables), reporting manager, shift, employment category, attendance, leave, recruitment,
candidate records, documents of the employee, linking an employee to a login account, import from
the old HR system.

## 3. Tables (one migration, next free number)

Conventions as in `naming-standard.md`. Rows are never deleted.

### `persons` — the human being (one row per person, for life)

| Column | Notes |
| --- | --- |
| `campus_id` | FK `campuses` |
| `full_name` | As it should be shown |
| `mobile_no`, `email` | Optional contact details |

Kept separate from `employees` from day one, because a candidate who is hired must keep one person
record (CLAUDE.md rule 1). No login link yet: a user account is not an employee.

### `employees` — the employment

| Column | Notes |
| --- | --- |
| `person_id` | FK `persons` |
| `organization_id` | FK `organizations`: the employer among the eight |
| `employee_no` | Unique per campus; issued on create, editable afterwards (see Q-1) |
| `joined_on` | `DATE`, optional |
| `status` | `ENUM('ACTIVE','LEFT')`: a real lifecycle, so `status`, not `is_active` |
| `left_on` | `DATE`, set when status becomes `LEFT` |

### `employment_assignments` — department and designation, effective-dated

| Column | Notes |
| --- | --- |
| `employee_id` | FK `employees` |
| `department_id`, `designation_id` | FK to the existing masters; both of the employee's organization |
| `effective_from`, `effective_to` | `DATE`; the current row has `effective_to` empty |

Changing department or designation closes the current row and adds a new one (rule 7); the old row
is never overwritten.

## 4. Rules

- The department and designation must be active and belong to the employee's organization.
- One current assignment per employee; the service closes the previous one in the same transaction.
- `employee_no` is unique; a duplicate is refused with a clear message.
- Marking an employee as left needs `left_on`; it closes the current assignment. A left employee
  stays in history and can no longer be chosen as a custodian (existing custodian rows are kept).
- Every create and change is audited in the same transaction.

## 5. Permissions and data scope

`HR.EMPLOYEE.ACCESS`, `.VIEW`, `.ADD`, `.EDIT`. Scope-aware like departments: a role granted for one
organization or one department sees and changes only those employees
(`src/lib/auth/scope.js`). No sensitive field exists in this slice, so the sensitive-data switch is
not involved.

## 6. Screens (HRM module sidebar, group "Employees")

- **`/hr/employees`** — server-paginated list: number, name, organization, department, designation,
  status. Filters: organization, department, status; search on number and name.
- **`/hr/employees/new`** and **`/hr/employees/[id]/edit`** — one form (the standard master form
  layout): name, mobile, email, employee number, organization, department, designation, joined on;
  on edit also "effective from" for a department / designation change, and status with "left on".
  The edit page shows the assignment history.

## 7. Decisions (answered by the user, 2026-11-19)

| # | Question | Decision |
| --- | --- | --- |
| Q-1 | Employee number: typed or issued by the system? | **Issued by the system** (`EMP0001`, `EMP0002` … from `document_sequences`, type `EMPLOYEE`). It **can be changed afterwards** on the edit page (to the number HR already uses); a changed number must still be unique and the change is audited. |
| Q-2 | How do the first employees get in? | **Typed one by one** in this slice. A bulk load from the old HR system is a later, separate task (M8 migration). |

## 8. Checklist

- [x] Q-1, Q-2 answered; plan approved (2026-11-19)
- [x] Screen mockup approved (2026-11-19)
- [x] Migration `0031_create_employees.sql`: three tables, permissions (**written, not yet applied to the database**)
- [x] Repository, service (rules in §4), validation, actions (`src/features/employee/`)
- [x] List, create and edit pages; nav entry; permission catalogue
- [x] `employeeService.searchForPicker()` for other modules (active employees: id, number, name, department)
- [ ] Unit, integration and e2e tests written (not run)
- [x] `npm run lint`, `npm run build`; `Version.MD`; phase file
- [x] On the database: `npm run db:migrate` (0031 applied 2026-11-19)

## 9. Built differently from the plan above

- **Organization is fixed after the employee is added.** Moving to another organization is a new employment, so the
  edit page shows it but does not let it change.
- **A person who left can be set back to Active** with a new department / designation and an effective date after the
  leaving date; the gap stays visible in the history.
- **`employees.campus_id`** was added so the employee number can be unique per campus.
- **The Viewer role does not get the employee rights**; only Super Admin and Admin do. Grant them in the role editor
  where needed.
