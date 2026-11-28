# Design — Add-employee intake, date rules, profile completion

Status: **built 2026-11-23. The profile approval and the Confirm gate described in goal 3 and in the Approach were removed with the approval engine the same day (owner decision); Confirm employee is direct again.** Owner words are marked (owner); everything else is the agent's call.

## Intent
HR enters a new employee's core details once, with strict checks, then is sent straight to the profile page to finish the rest.
HR and management can see who still has an incomplete profile and what share of employees are 100 % complete.

## Goals
1. Add-employee form (owner): mobile mandatory; permanent + present address; date of birth with auto age; blood group; landline;
   secondary phone; religion (select); grade (select); "is doctor" check; locality ("region") that fills district, state, nation.
2. Joining-date rules (owner): back-dating allowed up to a limit set on the master-settings page (default 30 days, never above 6 months);
   future dates allowed up to 30 days. Messages: "Joining date cannot be back-dated more than N days." / "…more than 6 months" when
   the setting itself is raised too far / "Joining date cannot be more than 30 days ahead."
3. Confirm-employee button (owner): active only after the **Employee Profile document is approved** in the approval workflow, by whoever
   the workflow marks as approver. Agent's design: a new approval subject `hr:employee_profile` (`src/features/approval/subjects.js`),
   a "Submit profile for approval" button on the profile page (requester = HR user), the approver decides in the normal approvals inbox.
   Confirm (probationService.confirm) is refused by the server unless the latest request for that person is APPROVED; the button shows
   why it is disabled. The final probation review is NOT the gate. Workflow definition + default approver seeded in
   `database/seeds/approval-workflows.js`, editable on the workflow setup screen.
4. After the first save, redirect to that employee's profile page for the balance of the entry (owner).
5. Profile completion (owner): record how much of the profile is complete; list incomplete-profile employees (with who entered them)
   in a left-side panel; dashboard shows % of employees at 100 % vs balance.

## Non-goals
No change to numbering (Emp ID / Emp No stay system-issued), the approval engine, or the probation rules beyond gating Confirm.

## Approach (one sensible way — reuse what exists)
- **Region = locality** (owner: "use localities"). `localities` → `districts` → `states` → `nationalities` already chain; picking a
  locality fills district, state, nation and pincode (read-only). No new region table.
- **Schema (needs approval, new migration):** `person_profiles` add `landline`, `secondary_phone`, `is_doctor`, `doctor_type_id` (NULL),
  `grade_id` (FK grades). `phone` stays the mobile. Addresses reuse `person_addresses` (PERMANENT/PRESENT; add a "same as permanent" tick in the UI only).
  `app_settings` rows: `hr.joining_backdate_max_days` (30, hard ceiling 183), `hr.joining_future_max_days` (30).
- **Add flow:** create employee + profile + both addresses in ONE transaction through the existing employee/profile services (no table writes
  across owners), audited. Then redirect to `/hr/employees/{id}/profile`.
- **Completion (owner: a master screen with a check option):** a new master table `profile_completion_fields` (field code, label,
  section, `counts` tick, sort order), one row per profile field the app knows (DOB, gender, marital status, blood group, religion,
  nationality, mobile, secondary phone, landline, permanent/present address, grade, languages, doctor type, council registration…).
  Settings screen (master-crud-pattern, Settings → HRM) lets an admin tick which fields count; new fields are added later by a migration/seed
  row plus one "is it filled?" rule in code. Percentage = filled counted fields / counted fields, computed from data (never stored, so it
  cannot drift); doctor-only fields count only for employees flagged doctor. Initial ticks (agent's default, owner edits on screen):
  DOB, gender, blood group, religion, mobile, both addresses, grade. One repository query serves the list and the dashboard figure.
- **UI:** "Incomplete profiles" panel (employee, % complete, entered-by user, link) in the HR sidebar area; dashboard card with
  complete vs balance (shadcn + Recharts, as the dashboard already uses). Lists are paginated.
- **Authorization:** reuse `HR.PROFILE.*` / `HR.PROBATION.EDIT`; sensitive-field rules unchanged; campus scope enforced per record.

## Constraints
Strict shadcn, JS only, layering Controller→Service→Repository, tests written but not run, lint + build before finishing, entry in `Version.MD`.

## Left to the builder
Exact field layout, migration number (next free), copy of messages, panel placement, test cases.
