# Open Questions (do not guess)

Decisions the business must make before detailed design. Source: concept §15 (platform), §18.7–18.8 (BIS),
plus items found while scaffolding. When an agent has to *assume* an answer to proceed, record the
assumption here under "Working assumptions" and flag it to the user — never encode it silently.

## Platform (concept §15)

| # | Question | Blocks | Status |
| --- | --- | --- | --- |
| Q1 | Single hospital/campus initially, or multi-organization / multi-campus from day one? | M2 schema depth, scope model (M1) | **Decided 2026-10-27 (corrected): ONE campus with MANY organizations inside it** - hierarchy is `campus → organization → department` (not organization → campus). Campus: Travancore Medicity Campus. Organizations (ids as listed): 1 Travancore Medicity Hospital · 2 Travancore Dental College · 3 Travancore Medical College · 4 Quilon Super Speciality · 5 Travancore Poly Clinic · 6 Travancore Nursing College · 7 Travancore Allied Health School · 8 Travancore Allied Health College. No campus switcher is built. Data scopes: campus (everything) · organization · department · own record. Needs migration `0016` (see the M1 plan) - approval pending |
| Q2 | Which exact HR features must ship in Phase 1, especially payroll and statutory calculations? | M6 scope; payroll tables | **Partly answered 2026-11-25:** payroll generation slice 1 decided (`design-hr-payroll-generation.md`); TDS deferred; PF / ESI / PT / LWF rates and wage-base definitions to be supplied by the owner (effective-dated settings, slice 2); Finalise stays off until slice 3. Rounding: see P2 |
| Q3 | Which attendance devices / external systems must be integrated, and by what method? | M6 step 6 | Open |
| Q4 | Approval authorities and exceptions for each key HR and operational workflow | (the approval engine was removed 2026-11-23) | Void until approvals are designed again |
| Q5b | Moving stored files when the storage location changes (today the location is locked while any file exists), and the per-module default for View / Download / Delete once the Document module exists | M5 Document module | Open |
| Q5 | Document storage, e-signature, retention and backup requirements | M5 storage adapter | **Partly answered:** storage = separate SFTP server, encrypted at rest, Windows Defender scan (2026-10-21). **Still open:** e-signature, retention/disposal periods, backup + restore targets for the storage server and the encryption key |
| Q6 | Which roles may view or change sensitive employee fields and documents? | M1 sensitive permissions, M6 | **Decided 2026-10-27:** a per-user provision, like "Allow OTP sign-in": an **Allow sensitive-data access** switch on the user form that only a `SUPER_ADMIN` or `ADMIN` can see and change. **Confirmed:** access needs both keys - a role holding the sensitive permission (`HR.SENSITIVE.VIEW`, `PAYROLL.VIEW`, …) only enables the view; the user sees sensitive data only while their **Allow sensitive-data access** switch is on. Every read is audited. Migration for `users.sensitive_access` approved |
| Q7 | Legacy records to migrate: quality, source of truth during transition | M8 | Open |
| Q8 | Expected file volume, report volume, peak traffic, availability/recovery targets | M9 sizing | Open — concept suggests ~200 concurrent users, to be confirmed by load tests |
| Q9 | Acceptance criteria and pilot department for the first release | M10 | Open |

## Clinic (patient registration)

Source: `design_templates/basic_clinic_management_system_requirements.md` and `plan-patient-registration.md`. The build went ahead with the
default shown for each; tell me if you want any of them different.

| # | Question | Default used in the build |
| --- | --- | --- |
| D1 | Single clinic or multi-branch (requirements §8.1)? | One campus; every patient row carries `campus_id`, UHID series per campus. More branches later = more campus rows. |
| D2 | Is this repo the stripped Clinic app, or is the CHAMS strip done first? | The strip (`plan-clinic-rest-bootstrap.md`) is separate; patient registration does not depend on it. |
| D3 | The clinic's real UHID format | **Answered 2026-11-28 (owner): the prefix is a master setting, 1 or 2 letters** (Clinic -> Masters -> Numbering, migration `0088`). Default `UH` + 7 digits (`UH0000001`). A new prefix applies only to numbers issued afterwards; the counter keeps going, so nothing collides or is renumbered. |
| D4 | Age entered or computed? | Computed from `date_of_birth`. Only an age known = estimated date (1 January of the birth year), flagged. |
| D5 | Patient categories | General, Senior citizen, Staff, Insured (editable master). |
| D6 | Government ID (Aadhaar etc.) | **Answered 2026-12-01 (owner): collected, all optional.** Aadhaar, ABHA and one other ID (Passport, Voter ID, Driving licence, PAN) on tab 2 of the registration / edit form (migration `0104`). Stored encrypted (last four in clear); the full number only through an audited Show that needs `PATIENT.ID.VIEW` (Super admin, Admin). **Assumed, owner to confirm:** the ID types listed, Aadhaar must be 12 digits not starting with 0 or 1, ABHA 14 digits, no duplicate check across patients. |
| D7 | Who may see / edit allergies and medical history | Anyone who can view the patient sees them; only `PATIENT.CLINICAL.EDIT` (Doctor, Administrator) edits. |
| D8 | Patient photo (requirements §3.1 "optional") | **Built 2026-11-28 as a plain upload (owner: no file engine)**, kept like profile pictures: a generated file name in protected storage, served by an authorized route. This is an owner-approved exception to "files go through the file engine" (rule 12): photos are small (under 1 MB), not documents. |
| D9 | Clinic business decisions (requirements §8): billing style, pharmacy operation, consultation workflow | Not decided; they do not affect patient registration. Needed before the next clinic modules are designed. |
| D10 | Patient documents (2026-12-01) | Tab 3 of the form: ID proof, address proof, referral letter, previous report, other; PDF or image up to 10 MB, through the file engine (`PATIENT_DOCUMENT` purpose, never deleted, Remove only hides). At most 20 active per patient. **Assumed, owner to confirm:** the document types, the size limit, the 20-document bound, that Receptionist may upload and open them, and that retention follows the file-engine default (open document-retention question). |

## Added during scaffolding

| # | Question | Notes |
| --- | --- | --- |
| P1 | Official brand colour for Ahanex | `--brand` token is a placeholder; login uses the logo's gradient |
| P2 | Base currency, tax and rounding rules (for payroll, asset values, BIS) | Money columns are `DECIMAL`; currency stored beside values until decided. **Payroll assumption (2026-11-26): whole rupee, round half up** |
| P3 | Timezone and locale | `Asia/Kolkata` (confirmed) |
| P4 | Is MFA required, and for which roles (risk-based per concept §10)? | **Confirmed 2026-10-27:** `SUPER_ADMIN` and `ADMIN` are the default (`MFA_REQUIRED_ROLES`); more roles can be added in `.env`. Individual users can also be marked "Require two-factor" or "Allow OTP sign-in" on the user form |
| P5 | Password policy: keep 10+ chars / upper / lower / digit, or an approved identity provider (SSO)? | Concept allows either |
| P6 | Candidate portal: separate authentication boundary and hosting? | Affects M6 step 3 |
| P7 | Notification channels in scope (email, SMS, WhatsApp) and providers | M3b |
| P8 | Organization / campus codes and names for the seed | Seeded as `TMC` "Travancore Medicity" / campus `TMC` "Travancore Medicity Campus" (confirmed) |
| P9 | Employee/user identifier format ("User code" on the login screen): free-form vs generated from employee number | Login field maps to `users.username` |
| P10 | Background job technology (in-process vs worker vs BullMQ+Redis) | Decide with the first scheduled feature |
| P12 | SMS OTP: gateway response format (what a failed send looks like - today only an HTTP error counts as failure), whether the gateway wants 10 digits or `91` + number (`SMS_MOBILE_PREFIX`), and who owns/rotates the gateway password | Built behind `SMS_DRIVER`; the account password was shared in chat and should be rotated |
| P13 | SMS OTP policy: is SMS acceptable for privileged roles (ADMIN / SUPER_ADMIN) or must they use the authenticator app; should an OTP-only sign-in (no password) ever be allowed | Built as a second factor after the password, enabled per user by an administrator |
| P11 | HIMS integration beyond BIS (e.g. GRN data for assets): read path, owner, credentials | Oracle is read-only everywhere |

## Employee profile (Plan 1)

| # | Question | Notes |
| --- | --- | --- |
| PR1 | Leavers: the department / organization HR of the person's last term keep VIEW and EDIT of a leaver's profile (matches the approved design Q2). Should EDIT also survive for leavers? | Confirm before Plan 3 puts bank / Aadhaar behind the same gate |
| PR2 | Someone holding `HR.PROFILE.ACCESS` can tell a missing person id (404) from one outside their scope (403) | Same as `employeeService.get`; accepted for now |
| PR3 | Audit entity of the Contact and Languages sections | **Decided:** `persons` with the person id (entityType names the table whose primary key equals entityId); the section is named in the summary |
| PR4 | Religion and blood group in the audit trail | **Decided:** field names only, never values (medical / special personal data; audit rows cannot be scrubbed) |
| PR5 | Concurrency of the employee edit form on mobile number / e-mail | **Decided:** the form posts the values it loaded; an untouched field keeps the stored value, a changed one is refused (409) if someone else changed it meanwhile |
| PR6 | A profile save overwriting a stale employee form (mobile / e-mail) | Covered: the profile Contact token is bumped by the employee screen when either changes, so the stale profile page is refused |

## BIS definitions that must be approved before development (concept §18.7)

| # | Question |
| --- | --- |
| B1 | What counts as a sale: billed, paid, dispensed, net of returns, or another official definition? |
| B2 | Treatment of tax, discount, cancelled bills, credit notes, refunds and returns |
| B3 | Item cost method: moving average, FIFO, standard cost, or the EHR's official costing |
| B4 | Is margin sales − cost; reported as value, percentage, or both? |
| B5 | What is a *doctor request*, and which statuses count as converted to a bill? |
| B6 | Partial fills, duplicate/cancelled requests, requests spanning multiple bills |
| B7 | Which date controls reporting: request, bill, posting, receipt, or another business date? |
| B8 | Which historical years are available and reliable in Oracle; which dimensions support comparisons? |
| B9 | **Oracle version — answered: Oracle Database 11g Release 11.2.0.4.0, 64-bit, on Linux** (from the server banner). Driver decision: `oracledb` in thick mode with an Oracle Instant Client 19.x (`npm run bis:oracle-test` re-confirms it once the read-only account exists). **Connectivity verified 2026-10-15** (11.2.0.4.0, thick mode, read-only session). **Blocking issue:** the account currently configured has the DBA role and broad ALTER/CREATE ANY privileges — the DBA must replace it with a dedicated account holding SELECT on approved views only. **Still open:** read-only views, key/change-timestamp fields, timezone conventions, permitted extraction window |

## Working assumptions currently in the code

| Assumption | Where | Confirm via |
| --- | --- | --- |
| Hospital timezone `Asia/Kolkata` | `database/migrations/0001…`, `users-table.jsx` | P3 |
| Seed organization `TMC` / campus `TMC` | `database/seed.js` | P8 |
| Role assignments are scoped to a campus only | `user_role_assignments.campus_id` | M1 data scopes, Q1 |
| Session idle 30 min / absolute 12 h; lockout 5 failures / 15 min | `.env.example` | security review |
| A department's head is a **login user** (`departments.head_user_id`), not an employee; M6 can add a person link beside it | `0021_department_fields_and_permissions.sql`, Departments form | Q2 / M6 (persons) |
| A department's **cost centre** is free text (no lookup) until finance defines cost-centre rules | `departments.cost_centre` | Finance / payroll scope (Q2) |
| HR lookup masters are **campus-wide** lists (one list for the whole campus); designations stay per organization | `database/migrations/0042_create_hr_lookup_masters.sql`, `hrMasterService` | HRM design review |
| Specializations are one flat list (not tied to a course); duplicates across courses are merged on import | `scripts/hr-import/extract.mjs` | owner review of `specializations.review.csv` |
| Emp ID and Emp No are two separate series per campus; legacy numbers are written by the migration tool, HR never types a number | `design-hrm-masters-and-numbering.md` (Wave 2) | HRM design review |
| A re-engaged Trainee/NATS keeps the same Emp ID only if the gap is within a master setting (default 30 days) | Wave 2 design | HR policy owner |
| A post-retirement contract is a rehire: new Emp ID, then a new Emp No every 6 months (max 3 years) | Wave 2 design | HR policy owner |
| A post-retirement contract has **no probation** (category flag `has_probation` is off); the policy does not say | `0043` seed, `employment_categories` | HR policy owner |
| The **stage comes from the employment category** (no stage column on an employee term); probation is its own 1:1 table | `0043`, `0044` | HRM design review |
| After training the same Emp ID continues only for a Contract engagement within the gap; the term then serves probation as a new joiner | `employmentService.engage` | HR policy owner |
| A person who left and returns is a new employment (new Emp ID): the old "switch a left employee back to Active" is removed | `employeeService.update` | HR policy owner |
| `employments.started_on` is set when the employment opens; editing `joined_on` of a term does not change it | `employeeService.update` | HRM design review |
| Employee import: a probation category (4, 8, 9) becomes Contract when the person has a contract record, otherwise Permanent | `employee-map.js` | HR policy owner |
| Employee import: an earlier term of a person now Contract/Permanent is Trainee only when it is the first and about 12 months or less, otherwise Contract | `employee-plan.js` | HR |
| Employee import: an overlap of up to 31 days between two numbers is trimmed automatically; longer overlaps and gaps over 365 days need an HR decision | `employee-plan.js` | HR |
| Employee import: a left person with no end date anywhere ends on the joining date (flagged); left reason unknown = OTHER | `employee-plan.js` | HR |
| Employee import: only the structure used by employees is created in CHAMS; a legacy department used by two branches becomes two departments | `structure-map.js` | HRM design review |

## Leave and attendance masters (2026-11-22)
- **How is a person recognised as a doctor** for "conference leave, doctors only"? CHAMS has no doctor flag on employees (only the Doctor types master, With/Without TDS, not linked to employees). Options: by designation, by staff group, or a new doctor type on the employee. The leave type stores `doctors_only`; enforcement waits for this answer and for leave applications.
- Maternity (180 days, females only) and conference (7 a year) were given by the owner; their **employment categories** (seeded: Permanent and Contract) and whether conference leave lapses at year end (seeded: yes) are my defaults. Maternity eligibility (service period) is not modelled yet.
- Every other seeded entitlement comes from HR Policy Draft 2 (a draft); confirm each value when the policy is final.
- Seeded leave-type flags (paid / half-day allowed / counts toward the weekly-off count) in migration 0052 are my defaults, not policy text: HR should review each type's flags on the Leave types screen (notably: weekly-off count = yes for maternity, conference and national/festival holidays; half-day = no for maternity and conference).
- Shift **names** are not unique (only the shift code is, as the design says); legacy shifts may repeat descriptions. Decide whether a unique name should be enforced once the legacy shifts are reviewed.
- Leave policy values: should "leave above N days needs directors' approval" be required to be below "maximum consecutive days"? Not enforced today (only the pairs in the plan are).

## Leave masters import (2026-11-22)
Assumptions in the legacy import of leave types, shifts, holidays and the department matrix (design: design-hrm-leave-masters-import.md); each is the builder's reading, to be confirmed by HR against the real data:
- **night_off_flag (hrm_shift_mast):** read as "this work shift earns a night off" -> is_night_shift = 1 on a WORK shift; never used to turn a shift into an off shift. If it means something else, change planShift.
- **Shift kind:** a legacy shift with no start and end time is an off day (WEEKLY_OFF for code WO or "weekly off", else OTHER_OFF); a shift with only one time or equal times is rejected instead of guessed.
- **crosses_midnight** is computed from the times (end before start); the legacy cross-day flag is only compared.
- **Holiday type** from the name and special_type (national-day names -> NATIONAL, non-zero special_type -> SPECIAL, else FESTIVAL); lvetype_slno is not used. The real values of special_type are unknown (counts-only extraction).
- **Leave types:** a legacy type is matched to the seeded CHAMS type by code, then by name; the flags of a matched type are not changed. is_paid of a NEW type comes from is_lop / is_leave; counts_for_weekly_off is never derived (0). New types are created inactive.
- **Matrix shft_code:** a reference is read as the legacy shift code first, then as the shift id; a legacy department used by two branches maps the matrix to both CHAMS departments.
- **Shift code clash:** a legacy shift whose code is already used in CHAMS takes code + legacy id.

## Sensitive profile import (2026-11-22)
Builder's assumptions in the Statutory / Bank import (design: design-hrm-profile-import-sensitive.md), to be confirmed on the real snapshot:
- **Aadhaar** is not imported (owner decision) until a legal basis for storing it is confirmed; the loader has no Aadhaar code path. Reopen when legal answers.
- **Passport:** imported from `hrm_emp_personal.em_passport_no` when that column exists (the app has a passport field); the format is the app's (1 letter + 7 digits), so older passport formats are rejected `bad_passport` for HR to re-enter.
- **`hrm_emp_pfesi` has no known date column:** two rows for one em_id are resolved by row order (the later row wins) and counted `duplicate_pfesi_row`. Confirm the order means anything, or name a date column.
- **Rehired people:** "latest employment" = later `employments.started_on`, then the higher Emp ID (not the legacy update date).
- **Bank resolution:** the legacy bank's name (`bank_mastname` / `bank_name`) is matched to `banks.name`, then the IFSC prefix is used only when exactly one CHAMS bank carries it. Confirm the banks master was loaded from `hrm_bank` so `banks.legacy_id` resolves most people.
- **Bank branch** (`em_bank_branch`, an int with no branch master) and **salary type** (`salarytype`, an int; `person_bank.salary_type` is free text and no master carries a legacy id) are not imported; salary type is only counted. Needs an owner decision if either must be filled.
- **Placeholder list** (NA, N/A, NIL, NULL, NONE, NOT, NOT AVAILABLE, APPLIED, PENDING, zeros/marks) is the design's; tune after the first dry run's per-field counts.
- **PF/ESI status** with a number but status 0 stays 0 (flag `number_without_status`); status 1 without a number is imported as 1 (flag `status_without_number`).
- **Rollback** deletes imported rows (both audit columns NULL) with an `IMPORT_ROLLBACK` audit row instead of clearing them, because a cleared row would still count as `has_rows`; the owner sees the statements first.

## Shift roster (2026-11-22)

- **Decided 2026-11-22** (recorded in `design-hrm-shift-roster.md`, "Owner decisions 2026-11-22"): soft publish deadline ON at day 25; max
  consecutive days / min weekly offs stay OFF (numbers not given); R-A9 / R-A10 / R-A11 confirmed; incharge role + `roster_delegations` approved.
- Open: the policy numbers for the roster's max consecutive working days and min weekly offs (rules stay OFF until given).
- **The approval engine was removed on 2026-11-23** (owner decision). Every question and decision about it (engine v2, AW2b-AW5) was removed with
  it; where the roster design says "approval", it needs a new design before it is built.

## Duty roster, slice 1 (2026-11-25)

Built from `plan-hrm-duty-roster.md`. Assumptions made while building (confirm or correct; none is a business rule from the concept):

- **Copy from previous month** aligns by weekday in 4-week steps: a date takes the entry of the same weekday 28 days earlier, or 56 days earlier when 28 days back is still in the same month (so 29 March copies 1 February). It fills **empty cells only**, never overwrites, and writes directly after a confirm dialog that shows the counts. The design said "28 / 35 days back"; 35 days does not always land in the previous month.
- A department with sub-departments shows **only the staff assigned directly to it** (RD2); no picker handling for parents yet.
- Publishing an empty month is refused ("Nothing to publish."); there is no un-publish.
- Clearing a cell is allowed even on a day the employee is no longer in the department (it only removes a leftover entry); setting a duty code needs the assignment on that day.
- Roster rights come only from the two roles' scopes; `departments.head_user_id` gives none (RD1). Slice 1 has no delegation.
- A save changes at most 2,000 cells; a copy at most 20,000; a range at most 31 days.
- `HR_MANAGER` received view / edit (not publish) on rosters; publishing stays with the department head's role.

## Attendance punches (2026-11-25)

Decided 2026-11-25 (recorded in `design-hrm-attendance-punches.md`, P1–P13): all-new tables; read the ZK software's database first; early-going tolerance 0; the grace settings move into the attendance rules master; employees see their grace used; every device counts for attendance by default; all devices verify face + card but some employees are enrolled with face only; first import from 1 October 2026.

- Open: the **meaning of `verify_type`** on these devices (18 and 15 are the common values); Ahanex stores it and does not reject a face-only punch.
- Open: **retention** of `attendance_punches` (about 1.4 million rows a year); nothing is deleted yet.
- Open: the **production server** needs its own read-only grant on the ZK server (`runbook-punch-worker.md`, step 2).
- Open: which devices should **not** count for attendance (lifts and door controllers): HR switches them off on the Punch sync page once the first punches arrive.
- **Built in slice 2 as assumptions (shown on the Attendance rules screen, editable there; confirm or correct):** double taps within 5 minutes count as one (earliest IN, latest OUT); the search window of 2 hours before and 4 hours after a shift when it has no punch windows; a late "without valid reason" does not use up grace; late exactly equal to the daily limit (30) is still within grace; whole minutes only (30 seconds early is not an early going); a day is "in progress" until the shift has ended and its search window has closed; a day with no punch is "Absent" until leave and on-duty exist.
- **Built in slice 3 as assumptions (confirm or correct):** My attendance shows only the person's LATEST employment (a re-engaged person does not see the earlier one); a day with no published roster entry reads "Not rostered" (or "Holiday" on a holiday) and is never counted absent; leave and on-duty are not on the day list yet, so a day of approved leave still reads Absent until those modules exist; between two consecutive shifts the punch halfway between the first shift's end and the second shift's start decides which shift it belongs to; the right is given to the HR roles now and HR adds it to the employee roles.
- **Decided 2026-11-25 (owner):** a head of department is recognised automatically from the head records (live HEAD approver row, else the department's head; one-hop pointer) and sees the departments they head and all child departments. **Built as assumptions in slice 4 (confirm or correct):** a head sees people ASSIGNED to those departments in the month (someone transferred out mid-month shows for the month they were there; their day sheet is the whole month); the head's role must still carry some HR right (e.g. My attendance) for the HRM module to open; HR and directors have no all-campus view yet (would be a new right); the sheet's status codes are now HR's own list (given 2026-11-25; see plan-hrm-attendance-report-s5.md).
- **Decided 2026-11-25 (HR):** the attendance codes are HR's list (A, P, LWP, NJ, RD, ESI, HD, CHD, EGHD, WOFF, COFF, NOFF, SL, HSL, CL, HCL, EL, H, OHP, ODP, MPP, HP, ML, LC, OBS, HDCL, HDSL, DOFF). **Built as assumptions in slice 5 (confirm or correct):** late within grace shows P (the grace used shows in the LIN figure), late beyond it LC, early going EGHD, a missed punch A (an absence until regularised); NOFF for any other off day; HP for work on a holiday; until leave / on-duty / request modules exist a day of approved leave reads A; the new Attendance report right goes to SUPER_ADMIN, ADMIN, HR_MANAGER and HR_STAFF, and its data scope (campus / organization / department + children) is set in the role editor; our own codes NR (not rostered), IP (in progress), `-` (upcoming) and MP (missed punch, flagged only) fill what HR's list lacks.
- Open: one rule set for all organizations to start with (the Default); HR may add an own rule per organization when an institution needs a different policy.

## Employee intake and profile completion (2026-11-23)

Decided by the owner: region = locality; the joining-date back-dating limit is a setting (default 30 days, ceiling 6 months), the future limit is
30 days; the completion checklist is a master screen with a tick per field. The profile approval that was part of this work (and the Confirm gate)
was removed on 2026-11-23 together with the approval engine.

Assumptions made by the builder (change them if wrong):

- **Initial completion ticks:** date of birth, gender, blood group, religion, mobile, permanent and present address, grade. Edit on Settings -> HRM -> Profile completion.
- **Landline** is the existing profile `phone`; only `secondary_phone`, `is_doctor`, `doctor_type_id` and `grade_id` are new columns.
- **Profile-completion figures** are computed on read for the active employees in the viewer's scope (at most 20 000 rows); the percentage is rounded down.
- The role `HR_MANAGER` was created by migration 0060 for the (removed) profile approval; it stays and has no members.

## Approval workflow (2026-11-24)

Decided by the owner: workflows are built by hand per document kind; stage types Approval / Review / Acknowledgement; stage completion any one / all /
a set number; employee profile approval = a new employee's profile approved before the employee is confirmed.

Assumptions made by the builder (change them if wrong):

- **Employee profile approval records the approval only.** Approving it changes no employee field (no schema change); the profile page shows the newest request's status. A stored "profile approved on" flag, or a rule that blocks confirmation until the profile is approved, would be a later, approved change.
- **Signature use:** an approver's signature is stored and viewable by an administrator; it is not yet printed on any document.
- **A Review stage cannot reject** and an **Acknowledgement stage cannot reject or return**; one reject on an Approval stage ends the request.
- **Without an active workflow**, Confirm (probation) and Approve and issue next term (renewal) act directly, as before.
- **Acting incharge** is an incharge row whose note starts with "Acting incharge".
- **Delegation** reaches stages that are open when it starts and stages that open while it is in force; the delegator and the delegate can both act, the first decision settles the slot.
- **Settings URLs** are top level (`/approval-workflows`, `/department-approvers` ...), like `/departments`.

## Pay heads and wages (2026-11-24)

Decided by the owner: three screens (Earn types, Pay heads, Employee wages); pay heads follow the Indian labour standard through classified heads (approach B: tags, no rates);
wage data is sensitive data. Design: `design-hr-pay-heads-and-wages.md`; plan: `plan-hr-pay-heads-and-wages.md`. **Q2 (payroll scope) stays open.**

Assumptions made by the builder (change them if wrong):

- **No statutory rate, ceiling or slab is stored or calculated.** PF / ESI ceilings, Profession Tax slabs, LWF amounts and TDS come later as effective-dated settings that Finance confirms (the PF wage ceiling moved on 17 Sep 2026 and the Kerala PT / LWF figures could not be confirmed from the web sources).
- **An amount is a monthly rupee figure.** No per-day or percentage-of-basic pay heads (every legacy line is a positive whole-rupee amount).
- **Statutory deductions (PF, ESI, PT, LWF, TDS, NPS) are not pay heads and not pay lines;** they will be computed. Deduction heads are the recoveries HR enters (hostel fee, transport charge, loan instalment, apprenticeship deduction).
- **No approval workflow and no reason field for a wage change** (the policy asks for management approval of salary changes; that would be a new approval document kind).
- **A mistake is voided, not edited** (latest line of a head only); history is append-only.
- **Wage lists show no amount;** the "Pay lines" count is shown only to people holding both keys. The detail needs `PAYROLL.VIEW` (and `PAYROLL.EDIT` to change) plus the user's sensitive-data switch.
- **Copy from previous term** is a button, not automatic; a new term starts with no pay lines.
- **The 50% Code on Wages indicator is advisory** and never blocks a save.
- **Legacy import** (about 3.5k fixed, 3.6k earnings, 261 deduction lines and the 24k wage log) is a separate plan. One legacy fixed-wage line is 4,000,000, probably an entry error for HR to confirm.

### Change of call, 2026-11-25 (statutory deductions as pay lines)

The first design assumed PF, ESI, NPS, LWF, Profession Tax and TDS would be *computed* later and never entered as pay lines. At the owner's request the employee share of **PF, ESI, NPS and LWF** is now entered as ordinary Deduction pay lines (heads "Provident Fund (employee)", "ESI (employee)", "NPS (employee)", "Labour Welfare Fund (employee)") and shown on the Wages detail beside the masked registration numbers from the profile. Consequences to settle before the payroll slice: (1) when payroll starts to *compute* these, the entered lines must be retired or the computation must replace them, or they will be counted twice; (2) the amounts entered so far are **dummy test data** for the Information Technology department (PF 1,800, ESI 150, NPS 500, LWF 25), not rates; (3) the employer share is not entered at all. Profession Tax and TDS remain uncomputed and are not heads.

## Leave credits and balances (2026-11-25)

Decided by the owner: leave is credited from a ledger by a run HR starts (Process credits), per employment category, from 2027-01-01. Design: `design-hrm-leave-credits-and-balances.md`; plan: `plan-hrm-leave-credits-and-balances.md`.

Assumptions made by the builder (change them if wrong):

- **Month 1 is credited on the joining day** (setting "first credit"); the other choice, after the first month, applies only to a new joiner's first period.
- **Half-day rounding is cumulative:** the credit is worked out so far in the year and rounded to the nearest half day, and each month adds the difference.
- **A credit is capped against the balance as of its own date,** not today's balance.
- **A waiting "HR decides" balance counts toward the new category's cap** until HR decides.
- **Carry-forward into a leave type the new category does not allow is uncapped** (there is nothing to cap it against).
- **Carry-forward and lapse are refused until the old year's credits are posted** ("Run Process credits first").
- **Yearly leave is credited in full, not prorated,** including a part-year first cycle.
- **On-completion leave follows service anniversaries.**
- **A credit dated on the employment end date itself, and dates before the first term, use the first term's category.**
- **A run handles at most 500 employees;** a wider scope is refused and must be narrowed.
- **The Awaiting HR list is derived from existing data** (the newest 500 category changes), not stored separately.
- **"EL" means Annual leave (AL) by default** (the seed treats AL as the joining-date year).
- **Doctors-only leave types are not credited** until the doctor flag exists (open point already listed above).
- **Gender-restricted leave types are hidden from other people's cards** (a person never sees a type that does not apply to their gender).
- **"Allowed, no quota" rows (LOP, ESI, compensatory off) are stored with a visible note** "Allowed - no monthly credit", because a row with nothing filled in is not stored.
- **The ESI flag lives in the table `person_statutory`** (the design text said `person_sensitive`; corrected).
- **Settings locked once credits are posted:** the common year end (S1a), what happens to the leave year at a category change (S2) and when the first credit lands (S4) can no longer be changed once the campus has posted any credit, lapse or carry-forward; a leave type's year basis can no longer be changed once that type has any ledger row. Changing them would credit already-posted months a second time. To change one later the owner must decide a correction procedure (for example a controlled re-key of the posted rows).
- **A ledger out of step freezes crediting (LEDGER_OUT_OF_STEP):** a back-dated term (category change) or a corrected joining / term start date after credits were posted makes the posted credits no longer match the employee's terms; Process credits then posts nothing for the affected leave types of that employee (the preview says so). HR can correct the balance with an adjustment, but the ledger is append-only, so the mismatched credit rows stay and the type stays frozen for that employee until the owner decides a correction procedure (for example a controlled re-key) — owner decision needed.

Owner decision needed:

- **The preview shows "Not eligible" without saying why** (ESI or gender), but someone who knows a type's rules could still infer it. Is that acceptable?
- **The ledger service's awaiting list and the read service read the person's gender / ESI flag on the server only** (never returned, shown, logged or audited). This is a deliberate widening of "read only inside the posting service". Owner to confirm.


## Leave requests and approval (2026-11-25)

Design: `design-hrm-leave-requests-and-approval.md` (the full table of every question, with simple examples, is under "Questions for the owner" there). Plan for the engine part: `plan-hrm-leave-approval-engine-extensions.md` (built; migration `0079` applied).

Answered by the owner: Integliqo is a reference only; the approval engine extensions were approved; the Director is a named person (no role); a doctor is the existing "Is doctor" check box on the employee master; an **Employee** self-service role is created; **HR Manager may cancel an approved leave after it has started**; the second special leave in the draft policy means **without pay** (both need the Director, no balance, any days); **notice-period leave is built later**.

Open (each has an example in the design doc):

- **Q5 Go-live timing.** Owner: "not planned, maybe 1 January 2027". Treated as: staff apply in the new system from 1 January, Integliqo beside it until balances match; opening balances loaded and checked first.
- **Q6 Who approves a one-hour permission.** Owner: "incharge, if not HOD". Read as: the department incharge, or the HOD when there is no incharge. To confirm.
- **Q7 Unauthorised absence — answered 2026-11-25: the system marks it, code `UA`.** Assumption to confirm: a day turns from `A` to `UA` when the time to apply has passed (the day after the leave day plus one more day, or the 1st of the next month, whichever is earlier).

## Old leave / opening balances, bulk screen and Excel (2026-11-25)

Design: `design-hrm-leave-opening-balances-bulk.md` (screen by department and child departments, employee-wise opening entry, bulk save, Excel template download and import). Every question has an example in the design doc.

Answered 2026-11-25 (the owner accepted every suggestion):

- **O1** The npm package `exceljs` is approved.
- **O2** Default date of the balance 31 Dec 2026 (always before the accrual start 1 Jan 2027).
- **O3** A wrong saved opening balance is corrected with an Adjustment, never overwritten.
- **O4** An Excel file with bad rows: the good rows are saved, the bad ones are listed with the reason and can be downloaded to fix and upload again.


## Leave requests, first release LR1 (2026-11-25)

Plan: `plan-hrm-leave-requests-lr1.md` (the decisions D1-D9 are listed there). Each is a choice with a simple example; the plan goes ahead with my suggestion unless you say otherwise.

- **L1 Employees apply for their own leave without any data right.** Example: Anil signs in and sees "My leave" and can apply only for himself. HR applies for someone else with a separate right (screen comes later). Suggestion: yes.
- **L2 An `Employee` role** (My leave + My attendance menus) is created. HR gives it to employee logins in the role / user screens; nothing assigns it automatically yet. Example: Anil's login has no role, so he sees nothing until HR gives him "Employee". Suggestion: yes.
- **L3 No drafts.** Example: Anil presses "Send for approval" and the request goes straight to his head; to change it he withdraws and applies again. Suggestion: yes.
- **L4 Certificates later.** Example: Anil takes a second sick leave within 30 days; the screen says "Give the medical certificate to HR" and the request is flagged, but he cannot upload the file yet. Suggestion: yes (file upload is a later slice).
- **L5 HR must create the approval workflows first** (head of department, then HR; a second one with the Director). Example: until HR creates them, Anil's "Send" says "No workflow created for Leave application". Suggestion: yes.
- **L6 Leave that is applied for after it was taken** (emergency) needs a note "who sanctioned it by phone, and when"; if it is late it also goes to the Director; after the attendance lock it is refused. Example: Anil was off on the 3rd, applies on the 10th: he writes "Sr. Mary sanctioned by phone on the 3rd"; HR and the Director decide. Suggestion: yes.
- **L7 Leave types with no quota** (ESI, special leave) can be applied for without a balance check; types with a quota (casual, annual, sick, leave without pay) are checked against the balance. Example: Anil has 2 casual days left and asks for 3: refused; he asks for special leave with no quota: allowed, the Director decides. Suggestion: yes.
- **L8 The steps shown before sending are the stage names of the workflow.** Example: the screen says "Head of department -> HR"; for a head's own leave it also says the head step is skipped. Suggestion: yes.
- **L9 If the debit fails** (the balance changed after the request was sent) the request stays pending and shows on the Approval failures screen to be run again. Example: HR removed 2 days from Anil's balance while his request waited. Suggestion: yes.
- **L10 Maternity leave: do holidays and weekly offs count inside the 180 days? — answered 2026-11-25: yes.** Example: Meera starts maternity leave on 1 March; the 180 days are 180 calendar days, holidays and weekly offs included, so her leave ends 180 days later. Built: a leave type given per occasion counts every calendar day.
- **L11 An application HR sent on someone's behalf is withdrawn by that HR user — answered 2026-11-25: yes** (the approval engine lets only the sender take a request back). Example: HR applied for Anil; Anil cannot withdraw it, HR can.
- **L12 A leave whose request was approved but whose balance no longer covers it — answered 2026-11-25: yes, as built.** It shows "Approved, but not yet taken off the balance"; HR can close it (cancel with a reason) if the balance never recovers. Example: HR removed 2 days from Anil's balance while his request waited. Suggestion: yes.


## Leave on the attendance sheets, LR3 (2026-11-25)

Plan: `plan-hrm-leave-attendance-codes-lr3.md` (decisions D1-D6). Each is a choice with a simple example; the plan goes ahead with my suggestion unless you say otherwise.

- **A1 The code for each leave type is a setting on the Leave types screen** (three optional boxes: a full day, half a day with work, half a day with no punch). Example: Casual leave shows CL on the sheet; HR can change it to something else without a new release. This needs three new columns on the leave type (a database change). Suggestion: yes.
- **A2 The codes filled in at the start** (from HR's list): Casual CL / HCL / HDCL; Annual EL (HR's list has no half-day annual code, so EL for all three); Sick SL / HSL / HDSL; Leave without pay LWP / HD; Maternity ML; ESI leave ESI; Compensatory off COFF. A type HR's list does not cover (conference, special leave) shows its own short code (CNFL, SLP, SLW) until HR gives it another. Example: Anil takes annual leave and the sheet shows EL. Suggestion: yes; HR can change any of them.
- **A3 Approved leave wins over the duty plan and over punches.** Example: Meera has approved casual leave on a day that was on her roster, and she also punched in by mistake: the sheet shows CL, and her punch is still listed in the day's details. Suggestion: yes.
- **A4 Leave that is still waiting for approval does not count as leave and never becomes UA.** Example: Anil applied on the 8th for the 5th and his head has not decided yet: the 5th shows A with "a leave application for this day is waiting for approval". Once the head approves, it shows CL. Suggestion: yes.
- **A5 A half day of leave:** with punches it shows the half-day code (HCL) and **no late or early deduction**; with no punch it shows HDCL. Example: Anil takes the morning off and comes in at 1 pm; his shift starts at 9, but the sheet shows HCL, not "late". Suggestion: yes.
- **A6 UA (unauthorised absence) appears when the time to put it right has passed:** the day plus the "regularise within" days of the attendance rule (2 by default), or the 1st of the next month, whichever is earlier. Before that it shows A. Example: Anil is absent on 10 March with no leave and no regularisation: it reads A on 11 and 12 March and UA from 13 March. UA is only a code: no pay is cut here. Suggestion: yes.

## HR / HOD follow-up, LR4 (2026-11-25)

Plan: `plan-hrm-leave-followup-lr4.md` (decisions D1-D9). Each question has a simple example; the plan goes ahead with my suggestion unless you say otherwise.

- **B1 When is an application "overdue"?** The policy says the head of department decides within 3 days, or by the 1st of the next month. My suggestion: an application is overdue the day after the **earlier** of (the day it reached the step + the "HOD approval days" number on the policy page, 3) and (the 1st of the next month), and the same number applies to every step (head, Director, HR), not only the head. Example: Anil applies on 29 November and it reaches his head the same day. 29 Nov + 3 days is 2 December, but the 1st of December comes first, so it is **due on 1 December and shows Overdue from 2 December**. If it reaches the head on 10 November it is due on 13 November. **Decided 2026-11-25 (owner): the same rule applies to the head's step, the Director's step and HR's final step ("Director and then HR").**
- **B2 Should "Remind" send a message to the approver?** My suggestion: yes, a small note in the approver's bell (not e-mail), at most **once a day per application**, sent by HR from an Overdue row. Example: Anil's application has been with Dr. Mathew for 5 days; HR clicks Remind; Dr. Mathew's bell shows "Leave LV-2027-000123 (Emp No 4516) is waiting for you"; a second click the same day says "Already reminded today". Nothing is sent automatically, and nobody else (for example the Director) is told. **Decided 2026-11-25 (owner): bell note and an e-mail copy; no automatic note to the Director. The e-mail goes only if the approver has an address on file and the mail server (SMTP) is set up.**
- **B3 Who sees the department leave calendar, and what does it show?** My suggestion: only heads of department (their own department and the ones below it) and HR (their data scope); it showed the leave code in my first suggestion (the owner chose "On leave" only, see below); leave that is still waiting for approval is shown outlined. Example: Dr. Mathew opens the calendar for Paediatrics for December and sees "CL" under 12 Dec for Anil and an outlined "SL" under 14 Dec for Meera (not approved yet). An ordinary employee cannot open the calendar and never sees a colleague's leave. **Decided 2026-11-25 (owner): the calendar only says "On leave" (never the type or code), and an employee never sees a colleague's leave.** (The attendance sheets still show the code to a head: unchanged.)
- **B4 The "Not applied" list and the daily 11:00 message.** The policy says HR sends the unapplied and unapproved leaves to the heads daily by 11:00. My suggestion: build the **list** now (days when someone was absent and no leave was applied for, plus the applications still waiting for approval, in the head's departments), always live when opened, and **do not send a message at 11:00 yet** (that needs the scheduler, which is a later piece of work). Example: at 10:50 on the 12th Dr. Mathew opens Not applied and sees "Emp No 4516 - 10 Dec - UA - no punch" and, in the second block, "Meera's sick leave, waiting for you since 9 Dec". **Decided 2026-11-25 (owner): a list the head opens is enough for now; no 11:00 message.**

- **B5 (asked after building) Someone who is HR for one organization and also head of a department in another.** My build shows them the HR view only (the departments their HR right covers) and not the department they head, because the plan said "HR wins". Example: Meera has the Leave view right for the Hospital and is also the head of the Library in the College; on Not applied and Leave calendar she sees the Hospital but not the Library. *Question: should such a person see both (their HR departments and the departments they head), or is the HR view alone right?* Suggestion: show both together; it is a small change.
- **B6 (needs your approval: a database change) Remind checks "was a reminder already sent today?" by looking through the whole notifications table.** That is fine today and gets slower as the table grows (it is never cleaned out). Example: after a year with 200,000 notes, each click of Remind may take a second or two, and it holds the application locked meanwhile. A small index on the notifications table (kind, source) would make it instant. *Question: may I add that index in a new migration (0082)?* **Decided and done 2026-11-25 (owner: "run the migration"): migration `0082_notifications_source_index.sql` is applied.**
- **Attendance sheet totals (slice 6, built as assumptions - HR to confirm).** The sheet's right-hand columns come from each day's code: **P** counts P, LC, ODP, MPP and OHP (a late day is still a worked day); **HD** counts HD, CHD and EGHD and each pays half a day; **OFF** counts WOFF, NOFF, COFF and DOFF; **H** holidays, **HP** holiday present; **A** counts A and UA; **LV** is approved paid leave (LWP and ESI are not LV; ESI has its own column); **Days** is the length of the month. **Calc. Days = P + 0.5 x HD + OFF + H + HP + LV.** Example: 19 present, 5 weekly offs, 2 casual leave, 4 absent in a 30 day month = 26; the same with one half-day LOP instead of a present day = 25.5. A half day of leave counts 0.5 in LV; with a punch the other half counts 0.5 present, without a punch the other half pays nothing. Days not joined / resigned / not rostered / in progress / upcoming / flagged missed punch count nowhere. Files hold at most 1,500 people.

## Missed-punch regularisation and one-hour permission requests, AR1 (2026-11-25)

Plan: `plan-hrm-attendance-requests-ar1.md`; design: `design-hrm-attendance-requests.md`. Each question has a simple example; the plan goes ahead with my suggestion unless you say otherwise.

- **C1 Which "year" counts the 6 regularisations and the 6 one-hour permissions?** Example: Anil joined on 15 August 2025. On 10 November 2027 a **calendar year** counts from 1 January 2027; an **employee year** counts from his last joining anniversary, 15 August 2027. The policy says "employee year" and "twelve months of continuous service". **Decided 2026-11-25 (owner: "go with yours"): the employee year, from the joining date of his employment.**
- **C2 What does an approved missed punch do to the day?** Example: Anil forgot to punch out; his shift is 9 to 5 and he says he left at 5. Approved, the day shows MPP and counts as a full present day. And if he says he came at 9:40 (late) and forgot to punch in? *Suggestion: MPP either way, no deduction; the approvers see the time he gave and judge it. If you want a late arrival to still count as late, say so.* **Decided 2026-11-25 (owner: "go with yours"): MPP, no deduction.**
- **C3 More than one regularisation in the same month.** Example: Anil's 2nd request of the year (normally HOD and HR) is also his 2nd in March; the policy adds management. *Suggestion: that case goes HOD, HR, then Management (a fourth workflow, "Missed punch - second in a month"). A request that is already on a longer chain (4th to 6th of the year) uses the chain that ends with Management.* **Decided 2026-11-25 (owner: "go with yours").**
- **C4 Who approves a one-hour permission, exactly?** Example: Nurse Anil's ward has an incharge, Sr. Mary, and a head, Dr. Mathew. Owner: "incharge, if not HOD". Today a step can name both and either may decide. *Suggestion: a new choice in the workflow builder, "the incharge, or the HoD when the department has no incharge", so Dr. Mathew decides only on a ward with no incharge (a small, tested change to the approval engine). And when the head himself asks for an hour, who decides? Suggestion: the Head of HR.* **Decided 2026-11-25 (owner: "go with yours"): the new "incharge, or the HoD" choice is added; a head's own one-hour request goes to the Head of HR.** *Built as a separate approval kind, "One-hour request (head of department)" (`ONE_HOUR_HEAD`), chosen automatically when the person asking heads a department; HR builds its workflow with the Head of HR as the approver (one kind could not do both: the incharge of the head's own ward is the head's subordinate).*
- **C5 One-hour permission for today.** Example: Anil punches in at 9; at 11 his child is unwell and he asks for the 4 to 5 pm permission for today. *Suggestion: allowed as long as he asks before the permitted hour begins (before 4 pm for a 5 pm shift); past days are refused. The sheet shows OHP only if he punched in that day.* **Decided 2026-11-25 (owner: "go with yours").**

## Payroll generation, slice 1 (2026-11-26)

Design: `design-hr-payroll-generation.md`; plan: `plan-hr-payroll-generation-slice1.md`. Assumptions the builders recorded; the plan goes ahead with them unless you say otherwise.

- **Loss-of-pay days** stay an OK line (not an exception) with a note on the line.
- **Transfer inside a month:** fixed pay is split by days per organization; variable heads and deductions go to the **last** organization. Needs an owner rule if you want it different.
- **Renewal inside a month** may take the monthly deductions twice (once per term). **Open owner rule.** Merged (2026-11-26) into "**Two employment terms in one month: one line per term, deductions on each**" under "Payroll by department (2026-11-26)" below; answer it there.
- **Open-ended wage changes dated before a locked month are refused**, because they would change pay already run for that month.
- **Credits dated in a Finalised month stay deferred** by the system jobs. **Owner rule needed** for how they are paid.
- **Not locked (owner decision):** attendance rules, shifts, leave types and HR policy edits.
- **A punch matched to an employee after the lock but received before it is still counted** in the month.
- **Rounding:** whole rupee, round half up (P2) until the owner decides.

## Payroll by department (2026-11-26)

Design: `design-hr-payroll-by-department.md` (built 2026-11-26; unit and integration tests run and passing, e2e written and not run; migration `0085` applied). Answers the owner gave, and calls recorded for review.

- **Answered:** payroll generation runs **department by department** (own lock, pre-check, run, review, Finalise), for three reasons: one department must not hold up
  the rest, different people run different departments, departments are paid on different days. Approach A (the department is the unit).
- **Answered, replaces the "Transfer inside a month" assumption above:** a person who changes department or organization in a month gets **one payslip**, in the run
  of the department they are in on the last day they are employed that month. Not two pieces.
- **My calls, owner to review:** "Start all clean departments" skips blocked departments and lists them; each department starts in its own short transaction;
  an organization-wide change (a holiday limited to one organization) is refused while any department of it is Locked or Finalised in that month; a department
  change dated inside a month whose old or new paying department is Locked or Finalised is refused; child departments are separate units, included by a switch.
- **Touches the work of other sessions:** the payroll feature and migration 0084, three spots in the employee services, and the payroll calculation. Needs
  coordination before building; a new migration (`0085`) needs approval before it is applied.

**Decisions raised while building (owner to confirm).** The build went ahead with the answer shown for each; tell me if you want any of them different.

- **Moving between organizations in one month - DECIDED 2026-11-26 (owner): keep the calendar per organization.** Example: Rani works in organization A until 11 October; A has a holiday on 5 October, and Rani did not punch that day because it was a holiday for her. From 12 October she works in ICU of organization B, so ICU pays her whole October on one payslip. Each day is now read with **its own organization's holidays and attendance rules**: 5 October is A's holiday (paid), 20 October follows B's rules. *(My first build used B's calendar for the whole month; changed the same day, 2026-11-26.)* Built as: the attendance is read once per organization the person was in; the monthly late-grace allowance of an organization's rule counts that organization's days only (so a person who splits a month gets each organization's allowance for its own days). **One consequence to know:** a holiday of organization A is now also refused while a department of another organization that pays someone who was in A on that day is Locked or Finalised. Example: the Hospital adds a holiday on 5 October after the College's ICU has locked October; Rani was in the Hospital on 5 October and ICU pays her, so the Hospital's holiday is refused while ICU's October is Locked or Finalised (a cancelled run opens it again; a Finalised month stays closed).
- **Start all duration measured 2026-11-26 (synthetic, test database on the same machine):** 199 departments, 3,012 paid people (10 departments of 150, the rest of 8), all clean: Start all started all 199 in 12.2 s (about 61 ms a department; the pre-check of a 150-person department 0.3 s). Each department is its own short transaction, about 20 statements, so every extra millisecond of database round trip adds about 4 s to the whole run: 5 ms away would be about 30 s. Fine under a 60 s proxy limit with a database on the same network, tight with a slow link. The start itself keeps going on the server if the page times out; the departments show Locked on refresh. Not measured: a real database with real leave and attendance volumes.
- **Inactive departments that still pay people are shown and run (fixed 2026-11-26).** Example: the Old ward is closed at the end of October; its people move to other wards on 1 November and the Old ward is switched off on 2 November. Its October pay still has to be run. Payroll now offers an inactive department in the Department field marked "(inactive)", lists it in the department list for a month in which it still pays someone (October here; from November it is left out because it pays nobody), and "Start all" starts it like any other department. A scope on an inactive department still covers it and the departments below it. No decision needed unless you want closed departments handled differently.
- **A department's roster can be refused because of someone who is not on it.** Rani was in Nursing until 11 October and is paid by ICU for October. If ICU's October is Locked (its payroll is running), nobody can save Nursing's October duty roster, even a change that has nothing to do with Rani, because the system refuses whenever anyone assigned to Nursing in October is paid by a Locked department. *Question: is that what you want?* Built as: refuse.
- **Opening or listing a department you may not see is refused but not written to the audit trail.** Example: Meera may run Nursing only and changes the web address to open Housekeeping's October payroll. She is refused, but no PERMISSION_DENIED row is recorded; if she pressed Start run, Cancel or Exclude on Housekeeping, the refusal would be recorded. *Question: should refusals to open or list be recorded too?* Built as: not recorded.
- **A run whose background job failed shows as "Failed" inside the Running status, and there is no "Failed" choice in the status filter.** Example: Nursing's October run started but the calculation job crashed. The list shows Nursing as Running with the word "Failed"; HR who wants to find broken runs chooses Running and sees live runs and failed runs together. *Question: add a separate Failed filter?* Built as: no separate filter.
- **Two employment terms in one month: one line per term, deductions on each** (this merges the older "Renewal inside a month" question under "Payroll generation, slice 1" above). "One payslip per person" really means one line per employment term. Example: Devi's contract in ICU ends on 10 October and a new term in Housekeeping starts on 12 October. Because she has two terms in October she gets two lines, one in ICU's run and one in Housekeeping's, as it was before this change. Each line takes the monthly deductions, so a deduction of Rs 200 a month can be taken twice from Devi for October (Rs 400 in all). *Question: should the two terms of one month be paid as one line (the deductions taken once), or stay one line per term?* Built as: one line per term.
- **A person with bad department data is paid by no department and nobody is told.** Example: Arun's department assignment is recorded as starting on 20 October, but his last working day was 15 October (the dates are wrong). No department pays him, so he is in no department's run and in no pre-check. *Question: should HR get a warning list of such people?* Built as: no list.
- **A line with no counted days takes no variable earnings and no deductions, and HR sees it as an exception.** Example (odd data): Kiran's paying assignment ends on 3 October but his employment term only starts on 5 October, so no day of October is counted for him. His line shows up as an exception and carries no variable pay and no deductions. *Question: confirm?* Built as: exception, nothing added.
- **Moving a joining date is checked against the department the person first joined (fixed 2026-11-26).** Example: Rani joined Nursing on 1 September and moved to ICU on 1 October. HR moves her joining date back to 1 August. The added August days belong to her first assignment, in Nursing, so the change is now refused while Nursing's August is Locked or Finalised (ICU's months do not matter for those days). An earlier build checked her current department (ICU) instead, which let the August days land in a Locked Nursing run that does not include her; that is corrected. No decision needed.
- **Two people excluding or including the same payroll line at the same moment can write a duplicate record.** Example: two HR officers press Exclude on Rani's payroll line in the same second; both succeed and the history shows two "excluded" entries. This does not change any pay. It was already like this before the change; a small fix is queued, no decision needed unless you want it first.
- **"Start all clean departments" with no department chosen means every department of the organization that you may run, and ignores the search and the status filter above the list.** Example: you type "Nurs" and filter by Blocked, then press Start all with no department chosen: it still tries Nursing, ICU, Housekeeping and every other department you may run, not only the rows shown. *Question: confirm?* Built as: all you may run.

**Clinic - OP Initial Assessment (built 2026-12-01).** Defaults I chose; the clinic's doctors / nursing head to confirm.

- **Vital-sign alert limits are my defaults** (adult and under-12 bands, `src/features/assessment/constants/assessment-constants.js`): temperature 35.5-37.5 C, pulse 60-100 (child 70-120), respiratory rate 12-20 (child 18-30), BP 90-140 / 60-90 (child 85-120 / 50-80), SpO2 below 95, random blood sugar 70-140, pain score above 6, adult BMI 18.5-25. *Question: confirm the numbers, and should they be editable in Settings (a master with its own screen) instead of one constants file?* Built as: constants file.
- **Fall-risk classification is calculated** from the four tick boxes: none = Low, one or two = Moderate, three or four = High (`fallRiskFrom` in `assessment-rules.js`). No scale was given. *Question: is there a scale (for example Morse) to use instead?* Built as: this count rule.
- **A completed assessment can still be corrected** while the visit is booked (the doctor has not completed the consultation); every save is audited with the field names. *Question: lock it on completion instead?* Built as: correctable until the consultation is completed.
- **No nurse role exists yet.** The new `OPD.ASSESS.ADD` right goes to Super admin and Admin; give it to the nurse / clinical-assistant role in the role editor (the Doctor role reads).
- **Pregnancy section (built 2026-12-01).** Shown for female patients only, at any age (decided by the owner 2026-12-01; `pregnancyEligible` in `assessment-rules.js`). The concept also names a per-department setting; there is no department configuration yet. *Question: should some departments hide it?* Built as: patient gender only. EDD = LMP + 280 days (editable); gestational age is calculated from the LMP on the visit date and not stored; gravida must not be less than para + abortions.

**IP module - IP Admission (built 2026-12-02).** Defaults I chose from the IP functional design; the clinic to confirm.

- **One admission stands at a time per patient.** The design says a patient can have many admissions under one UHID, each with its own IP number, record and billing account. I also refuse a second admission while one is standing (status Admitted), so a patient cannot be in two beds. *Question: confirm, or allow overlap (for example a day-care admission inside an inpatient stay)?* Built as: one at a time.
- **The documents list is a checklist, not file storage.** The six admission documents (consent, patient ID, insurance, initial assessment, doctor admission notes, declaration) are ticked when received; the scanned files themselves are not stored yet (the file engine is not wired into the IP module). *Question: should the files be uploaded here?* Built as: checklist only.
- **A cancelled admission does not put the doctor's request back.** The request stays Admitted; a new admission is made with "New admission". *Question: should cancelling reopen the request?* Built as: no.
- **Admission request statuses.** Requested -> Admitted or Declined (with a reason by the IP desk). Cancelled / discharged come with later parts.
- **The IP number format is a prefix plus a 6-digit number** (for example IP000125) from the IP_ADMISSION series; the design sample shows IP-2026-00125. *Question: should the year be part of the number?* Built as: prefix + running number (the prefix can be changed under Numbering).
- **The admission date and time are the clinic's clock (Asia/Kolkata)**, cannot be in the future, and the expected discharge cannot be before the admission.
- **IP investigation: a test is charged when the sample is collected / the test is done**, not when ordered, and not held back until the result or the approval. The rate is the Procedure master's rate of that day, without a discount; a test cancelled after collection (before the result) is not charged. *Question: charge at order, at collection, or at result? And should the person who approves be different from the one who entered the result?* Built as collection, no separation of duties.
- **IP investigation: results are free text with a normal / abnormal / critical flag** (no reference ranges, no per-test fields, no file or image attachment, no printed report yet). *Question: structured lab results and radiology reports with images?*
- **IP discharge: clinical approval and the clearances are separate; the discharge needs both.** Nursing, pharmacy and billing clearances are always required, insurance when the admission is not cash, belongings never. A billing clearance needs a final bill that matches the account and nothing open on it (no balance, no credit, no deposit held), or the override right with a reason. A patient who left (death, LAMA, absconded) can be discharged with clearances open only with the override right and a reason. *Question: who may override, and should the clearances be the same for every discharge type (a death, a day-care case)?*
- **IP discharge: the summary is locked after the doctor's approval** (cancel and start again to change it); it holds the doctor's text plus the investigation results and services from the record. No e-signature, no discharge-medication link to the pharmacy, no death certificate or MLC handling. *Question: summary sections per discharge type, a signature, and a copy given to the patient?*
- **IP discharge: the final bill is the account at that moment** (room rent finished up to now); payments after discharge are still taken on the account page. Pending doses of a discharged patient simply stop showing (their lists are of admitted patients).

**Purchase & Pharmacy, Slice 1 - stores, store map, GST masters (built 2026-12-12).** From `doc/plan/design-purchase-pharmacy-modules.md`; the clinic to confirm.

- **GST slabs.** The GST rates master holds the rates in use (rate %, effective from / to) instead of a fixed list, because the slabs were revised in Sept 2025. *Question (accountant): which rates apply to the clinic's medicines and consumables today (believed mostly 0 / 5 / 18)?* Built as: migration 0148 seeds 0, 5, 12, 18 and 28 as active and the clinic adds or retires rates (accountant to confirm today's slabs); a batch keeps the rate of its goods receipt.
- **Drug schedule (H, H1, narcotics).** Not captured on the item or the sale in this slice. *Question: must the schedule be recorded on the item, and must a scheduled sale record the prescriber / prescription?* Built as: not captured.
- **Main store.** Every campus gets a department coded MAIN ("Main store") that holds what was the central stock; the pharmacy, IP medicines and purchase draw from it by default (Store map). *Question: confirm, or name the stores the clinic really has?* Built as: MAIN by default.

**Purchase & Pharmacy, Slice 2 - Purchase module (built 2026-12-13).** From `doc/plan/plan-purchase-slice2-purchase.md`; the clinic to confirm.

- **Purchase approval limits.** No approval flow is built. *Question: who may issue a PO above an amount?* Built as: anyone with the PO add right may issue.
- **Free quantity valuation.** *Question: is free quantity valued, and should the batch cost be the weighted cost including free goods?* Built as: free quantity adds stock, is not billed, and the batch cost is the billed rate.
- **Over-receipt and re-opening.** *Question: an over-receipt tolerance, and may a closed PO be re-opened?* Built as: over-receipt is refused and a closed PO stays closed.
- **Supplier payments.** *Question: do the supplier credit period / due date and supplier payments belong to Purchase?* Built as: no payment or accounts payable.
- **PO print layout.** Uses the shared print layout until the business supplies a format.
- **Reorder shortfall is not re-checked when the PO is created.** Two forms can draft the same shortfall. *Question: should the second be blocked?*
- **Reorder on-hand counts expired batches.** *Question: should expired stock be left out of the on-hand figure?*
- **Reorder list is capped at 500 rows.** The screen says when it is cut.
- **PO view has no "Receive" shortcut** (follow-up); receive from Goods receipts, which can pick the PO.
- **Same item and batch twice in one goods receipt is refused,** even across two PO lines. *Question: is receiving one batch against two PO lines needed?*

**Purchase & Pharmacy, Slice 3 - purchase return and stock transfer (built 2026-12-13).** From `doc/plan/plan-purchase-slice3-return-transfer.md`; the clinic to confirm.

- **Transfer acknowledgement and store limits.** *Question: does a transfer need the receiving store to acknowledge it, and should users be limited to the stores they work in?* Built as: single-step, immediate, no acknowledgement; any holder of PUR.TRANSFER.ADD may transfer between any two stores of the campus.
- **Return from another store.** *Question: may returned stock leave a store other than the one the goods were received into?* Built as: not possible; a return always comes from the receipt's store.
- **Free goods on return.** *Question: how are free units valued on return?* Built as: free units are returned first at no credit (a simplification). Credit is computed cumulatively per receipt line over all returns so partial returns add up exactly to the line.
- **Supplier's credit note.** *Question: must the supplier's own credit note value be captured and reconciled against the debit note?* Built as: only its number is kept (optional).
- **Debit note print layout.** Uses the shared print layout until the business supplies a format.
- **Return date rule.** A return date cannot be in the future and cannot be before the receipt date. *Question: confirm?*
- **Transfer date rule.** A transfer date cannot be in the future (the screens block future dates). *Question: confirm, or allow back-dated entry rules?*
- **Reason.** Required on a return, optional on a transfer. *Question: confirm?*
- **Expired stock.** Expired stock can be returned to the supplier but cannot be transferred. *Question: confirm?*
- **Return picker window.** The return screen lists receipts of the last 12 months (200 rows); an older receipt is reached by its link. *Question: is a longer window needed?*

**Purchase & Pharmacy, Slice 4 - Pharmacy module and sale return (built 2026-12-13).** From `doc/plan/plan-pharmacy-slice4-module-and-sale-return.md`; the clinic to confirm.

- **Prescription not reopened.** *Question: may a return reopen "still to dispense" on the prescription?* Built as: no, the prescription is untouched.
- **Credit note series.** *Question: its own series or the shared REFUND series?* Built as: own series SALE_CREDIT_NOTE, prefix CN; RF stays for cancels and patient refunds.
- **Returns block cancel and edit.** *Question: should a sale with a partial return still be cancellable or editable?* Built as: refused ("Return the rest instead").
- **Sidebar without Stock and Reports links.** *Question: should the Pharmacy sidebar carry Stock and Reports?* Built as: only Sales and Sale returns (those links sit in Clinic / Inventory and would switch the sidebar).
- **Return window and condition.** *Question: how old may a sale be to return, and do expired or damaged goods go to a quarantine / write-off instead of the batch?* Built as: no window (the picker lists 12 months, 200 rows); returned goods go back to the batch as saleable stock (an expired batch stays unsellable).
- **Credit note print layout.** Uses the shared print layout until the business supplies a format.
- **Rupee rounding.** The credit note face value is rounded to the rupee (signed round-off up to 0.50); money (refund due, refund now, balance) uses the exact credit. *Question: confirm?*
- **Refund now cap.** Refund now is capped at the refund due after this return (paid net of exact credit, less refunded); the rest stays due. *Question: confirm?*
- **Payments after a return.** Payments are allowed only up to the balance net of returns. *Question: confirm?*
- **Return date rules.** Not in the future and not before the sale date; a reason of at least 3 characters is required. *Question: confirm?*
- **Sales before GST (pre-0145) credit no tax.** *Question: confirm?*
- **IGST is not representable on pharmacy sales.** The sale stores CGST + SGST only, so a return reverses CGST + SGST. *Question: is an inter-state pharmacy sale possible?*
- **Old discounted sales cannot be returned.** A pharmacy sale made before GST (migration 0145) with a whole-sale discount has lines whose taxable amounts were backfilled before the discount, so they add up to more than the sale total. Built as: such a sale is refused for return (`SALE_NOT_RETURNABLE`; cancel it instead), shown disabled in the picker. *Question: how many are there (runbook step 6b counts them), and should a scaled credit be built for them?*
- **Open follow-ups.** "Return items" still shows on a fully returned sale; the sale's own Total is unchanged (the balance is net); the outstanding and sales reports use the exact credit while report rows use the line-net basis (+-0.01 across several partial returns of one line).

## Doc masters in Settings and the Doc unlock code (2026-12-14)
The Doc masters (categories, trusts and companies, streams, groups) moved to Settings → Doc settings. The Doc module asks for a one-time unlock code before it opens (`DocUnlockGate`); the masters no longer sit behind it, because they are lookup data and their services never checked the unlock. Decision needed: should the master screens still require the Doc unlock? Default until answered: no.
