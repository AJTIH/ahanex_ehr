# Design — Punches from the ZK software, attendance rules master, "My attendance" screen

Status: **approved by the owner 2026-11-25** (answers below). Three slices, each its own plan. **Slice 1 (punches in) is built** per `plan-hrm-attendance-punches-s1.md` with migration `0075` (awaiting apply); **slice 2 (rules master with examples, rule engine) is built** per `plan-hrm-attendance-rules-s2.md` with migration `0076` (awaiting apply); **slice 3 (My attendance) is built** per `plan-hrm-my-attendance-s3.md` with migration `0077` (awaiting apply).
Source of the rules: HR Policy - TMC Draft 2 (a **draft**), "Late arrivals & early goings", "Attendance punching" (`design_templates/hr_Policy/`, text read 2026-11-25).
Builds on: shifts with punch windows (`0052`), the roster (`0074`, published entries only), holidays, `users.person_id` (`0059`), the HR policy settings, the BIS worker pattern (`doc/architecture/bis-architecture.md`).

## Owner decisions (2026-11-25, binding)

| # | Decision |
| --- | --- |
| P1 | **Every table is new, in the Ahanex schema, with no relation to the legacy `medi_hrm` schema.** No old punch data is migrated. |
| P2 | Devices are **ZKTeco MiniAC Plus** (face + RFID card). Today the **ZK software** (its own MySQL database) holds the employees, registered with the **same Emp No**, and pushes them to each device; InteliQo copies the new punches from the ZK database. |
| P3 | **Start by reading the ZK database** (new punches copied into Ahanex by a worker). A direct Ahanex-to-device link (pull on port 4370 or ADMS push) stays a later, separate spike; it is not part of this design. |
| P4 | A **master screen for the late-coming / early-going policy**, from the policy document, **with worked examples on the screen**. |
| P5 | A **"My attendance" screen** for employees: their in / out punches against their duty plan, with Late, Early going, Absent, Present and the other relevant statuses. |
| P6 | The two grace settings **move from the HR policy page into the Attendance rules master** (the policy page then points to it). |
| P7 | **Early going: zero minutes of tolerance** — any early going counts. |
| P8 | Employees **see their own "grace used so far (45 of 90)"** on My attendance. |
| P9 | The ZK database is `zketco_tmck`, table `iclock_transaction`, on the ZK server (host and port in `.env`, never in the repository). |
| P10 | **A read-only MySQL account was created for Ahanex on 2026-11-25** (`medinex_ro`, `SELECT` on `zketco_tmck.iclock_transaction` only, allowed from the development server's address only; checked: INSERT / UPDATE / DELETE / CREATE and other tables are refused). Its settings are in `.env` (`ZK_DB_*`, git-ignored). A production server with another address needs the same grant for its address. |
| P11 | **Every device counts for attendance by default** (HR can switch a lift or door controller off on the Punch sync page). |
| P12 | **All devices verify face + card, but some employees are enrolled with face only**: the device decides what it records; Ahanex stores `verify_type` and does **not** reject a face-only punch (A6 holds). |
| P13 | The first import starts on **1 October 2026** (`start_date`, editable on the Punch sync page). |

## Intent and why

Employees need to see what the system recorded for them and how it was judged; HR needs the late / early policy as data it can change, not as code. Today Ahanex has the duty plan (roster) but no punches, so nothing can be compared. The ZK software already collects the punches reliably and is the system of record for the devices; reading its database is the lowest-risk way to get them into Ahanex without touching the devices.

## Goals

1. **Punch ingestion (slice 1):** a worker polls the ZK database **read-only**, copies every new punch into `attendance_punches` (idempotent, watermarked, bounded), matches it to an employment by Emp No, and keeps unmatched punches for later matching. A Settings page shows the sync status.
2. **Attendance rules master (slice 2):** Settings → HRM → **Attendance rules**: grace per day and per month, what a late beyond grace costs, early-going tolerance and cost, missed-punch treatment, punch windows. The form shows **worked examples** that recompute live from the values on the screen.
3. **A pure rule engine (slice 2)** that turns (planned duty, punches, rules, grace used so far this month) into a day status. The master's examples and the employee screen use the **same** function, so what HR sees in an example is exactly what an employee gets.
4. **My attendance (slice 3):** a month view for the signed-in employee: date, duty plan, in, out, worked time, status chips, month summary (present days, lates, grace used x of 90, early goings, absences, missed punches).

## Non-goals / anti-goals

- **Not in this design:** a direct device connection; pushing employees to devices (the ZK software keeps doing it); face or card enrolment; regularisation requests and their approvals; leave applications (no leave data exists, so "on leave" cannot be shown yet); on-duty; overtime; payroll or any salary deduction (the screen shows "half-day deduction" as a flag only); HOD / HR views of other people's attendance (own record only in slice 3); migration of legacy punches or duty plans.
- **Anti-goals:** any write to the ZK database or to a device; a punch counted twice; a punch lost because the worker restarted; a status that differs between the master's example and the employee's screen; a policy number in code; an employee seeing another employee's punches; the internal Emp ID anywhere (Emp No only); a status computed from a **draft** roster.

## Constraints

CLAUDE.md rules 1-17. Worker, never a web request, reads the ZK database (like BIS); credentials only in `.env`, never in the browser. The ZK connection is **SELECT-only** (a guard like `withOracleReadOnly`: READ ONLY transaction, SELECT-only statements). Timestamps UTC `DATETIME(3)`: the ZK `punch_time` is the device's local clock (assumed Asia/Kolkata, question Q2) and is converted on the way in. Lists paginated and date-bounded. New migrations are shown to the owner before they are applied. **No new npm package** (`mysql2` already reads the ZK database; the worker uses `node-cron`, already installed). Tests are written, run only when the owner approves.

## What already exists (checked 2026-11-25)

- `shifts`: `start_time`, `end_time`, `crosses_midnight`, `in_window_start/end`, `out_window_start/end` (punch windows, all optional), `kind WORK / WEEKLY_OFF / OTHER_OFF`; the roster (`roster_entries`, published periods) says which shift an employee works on a date, or that it is an off day.
- `holidays` per campus and organization; `users.person_id` links a login to a person; employments / terms give Emp No (`employees.employee_no`).
- Policy settings `hr.grace_month_minutes` 90 and `hr.grace_day_max_minutes` 30 (seeded, on the HR policy page) and `hr.regularize_level1_max` 3 / `level2_max` 6.
- The BIS worker (`worker/bis-worker.js`: named MySQL lock, heartbeat, runs table, tracking page) is the pattern to copy.
- **The ZK database, read on 2026-11-25 (read-only session, structure and counts only, no one's punches listed):** MySQL 8.0.29, ZKBio Time schema. `iclock_transaction`: `id INT` (primary key, auto-increment), `emp_code VARCHAR(20)`, `punch_time DATETIME(6)`, `punch_state VARCHAR(5)`, `verify_type INT`, `work_code`, `terminal_sn VARCHAR(50)`, `terminal_alias`, `area_alias`, `upload_time DATETIME(6)`, `terminal_id`, `emp_id` and other columns Ahanex ignores; a unique key on (`emp_code, punch_time, terminal_sn, company_id`).
  - **Live:** 5.6 million rows, 21 devices, last punch seconds old, about **4,000 punches a day from about 1,900 people** (so about 1.4 million rows a year: smaller than first estimated). `emp_code` is always numeric, 1 to 7 digits: it matches the Emp No.
  - **Time zone:** the hour-of-day curve peaks at 07-09, 16-17 and 19-20 (shift starts and ends), so `punch_time` is **India local time** (A5 holds).
  - **Junk dates:** the first row is year 2000 (a device with a reset clock). The id has gaps (max id 6.2 million for 5.6 million rows): the watermark is by id, never by count.
  - **`punch_state` is not reliable as in / out:** 0 = 2.1 million, **1 = 3.5 million**, 255 = 55 thousand, 2-5 a few hundred. So Ahanex pairs punches **by time** and never trusts the state (the design already does); the state is stored only as information.
  - **`verify_type`:** 18 = 3.7 million, 15 = 2.0 million, 4 = 4 thousand, 3 = 458. Their meaning on these devices is asked (Q3).
  - **Devices:** many are **lift and entrance controllers** ("3RD FLOOR LIFT", "ICU INSIDE", "GROUND A LIFT" ...), next to department and college devices. A lift tap is not an attendance punch, so each device carries a **"counts for attendance"** flag (Q2).
- **The `webadmin` account supplied for the reading has every privilege (`ALL PRIVILEGES ... WITH GRANT OPTION`, `SUPER`).** Ahanex will **not** store it: the worker needs a dedicated account with `SELECT` on this one table (SQL in the owner questions). Until it exists nothing is configured and nothing connects.

## Approaches

| | What it is | Cost now | Risks |
| --- | --- | --- | --- |
| **A (picked, P3)** | Worker polls the ZK database read-only by id watermark into Ahanex | One worker + 4 tables; no device change; ZK software stays the enrolment tool | Depends on the ZK software staying up and its schema; delay = poll interval |
| B | Pull straight from each device on TCP 4370 | A device library or a hand-written client, one connection per device, device list in Ahanex | Writing users to a MiniAC Plus is **unconfirmed**; devices allow few concurrent connections; the ZK software also connects |
| C | Devices push to a Ahanex HTTP endpoint (ADMS / PUSH SDK) | An endpoint speaking the ZK protocol, a command queue to add users | A device has **one** server address, so Ahanex and the ZK software compete; exact commands need the ZK PUSH SDK document and a test device |

A gives the screens now. B / C are worth a spike only if the ZK software is to be retired.

## Design

### Data (new migration, next free number after `0074`)

**`attendance_punches`** — one row per punch, append-only (a correction is a new row elsewhere, never an update):
`id, campus_id, source_id BIGINT UNSIGNED` (the ZK row id), `source_code VARCHAR(20)` (the ZK `emp_code` as received), `employment_id NULL` (matched), `punched_at DATETIME(3)` (UTC), `punch_state VARCHAR(5) NULL`, `verify_type VARCHAR(10) NULL`, `terminal_sn VARCHAR(40) NULL`, `terminal_alias VARCHAR(80) NULL`, `match_status ENUM('MATCHED','UNMATCHED','BAD_TIME')` (BAD_TIME = a `punch_time` before 2020-01-01 or more than one day in the future, i.e. a device clock gone wrong: kept for the record, never used), `received_at DATETIME(3)`. UNIQUE (`campus_id, source_id`) (idempotency); INDEX (`employment_id, punched_at`); INDEX (`match_status, source_code`). The only later change is `employment_id` / `match_status` when an unmatched punch is matched (one allowed UPDATE, audited in the run log counts, never the punch itself).

**`attendance_terminals`** — the devices seen, filled by the worker: `id, campus_id, terminal_sn` (unique per campus), `alias, area, counts_for_attendance TINYINT(1) DEFAULT 1, first_seen_at, last_punch_at, punch_count`. Only punches of terminals with `counts_for_attendance = 1` are used by the rule engine; the Punch sync page lists the devices and lets HR switch the flag (a lift or door controller is switched off).
**`attendance_sync_state`** — one row: `source_name` ('ZK'), `last_source_id` (the watermark), `start_date DATE` (the first punch day to import), `enabled TINYINT(1)`, `interval_minutes`, `heartbeat_at`, `updated_at`. **First run:** the watermark starts at the last id uploaded before `start_date` (default: the first day of the current month, so the current month can be shown; the five million older rows are not copied).
**`attendance_sync_runs`** — one row per poll: `id, started_at, finished_at, status ENUM('RUNNING','OK','FAILED'), from_source_id, to_source_id, rows_read, rows_inserted, rows_matched, rows_unmatched, error_message VARCHAR(300)` (no connection string, no SQL with data).
**`attendance_rules`** — the master (one row = one rule set): `id, campus_id, code, name, organization_id NULL` (NULL = every organization; a rule for an organization wins), `is_active`, then the values of the next section, `created_at/by, updated_at/by`. Exactly one active rule set with `organization_id NULL` must exist (seeded "Default", values from the policy document and the two existing settings).

### Reading the ZK database (slice 1)

`.env`: `ZK_DB_HOST / PORT / USER / PASSWORD / NAME`, `ZK_PUNCH_TABLE` (default `iclock_transaction`); `.env.example` kept in step. `src/lib/zk/zk-readonly.js` opens a pool to it with a READ ONLY session and a SELECT-only guard; nothing else in the app may import it. `worker/punch-worker.js` (`npm run punch:worker`, one at a time by a named MySQL lock, heartbeat like the HR worker) every `interval_minutes` (default 2):
1. read `last_source_id`; `SELECT id, emp_code, punch_time, punch_state, verify_type, terminal_sn, terminal_alias FROM <table> WHERE id > ? ORDER BY id LIMIT 5000`;
2. convert `punch_time` (device local, Asia/Kolkata) to UTC; match `emp_code` to `employees.employee_no` (live employment on that date); insert in one transaction with `INSERT IGNORE` on the unique key, advance the watermark **in the same transaction**, write the run row;
3. repeat until a batch is short; a failure records the run as FAILED and leaves the watermark untouched, so the next poll retries the same rows (no punch lost, none doubled);
4. each run also re-matches the oldest 5,000 `UNMATCHED` punches (an employee added to Ahanex later gets the earlier punches).
Volume (measured): about 4,000 punches a day, about 1.4 million rows a year: InnoDB with the two indexes is fine; reads are always by employment and a date range.
**Settings → HRM → Punch sync** (`HR.PUNCHSYNC.VIEW / EDIT`): on / off, interval, last run, watermark, rows today, unmatched count, last errors, "Run now" queues one poll. It never shows credentials.

### Attendance rules master (slice 2) — the policy as data

Fields (defaults from the policy document where it gives a number; every other default is an assumption, A1-A6):

| Field | Default | Source |
| --- | --- | --- |
| Late grace per day (minutes) | 30 | policy: "late by more than 30 minutes on any single day" |
| Late grace per month (minutes) | 90 | policy: "total monthly grace period of up to 90 minutes" |
| A late beyond the grace costs | Half day | policy: "deduction of half a day's salary" per instance |
| Early-going tolerance (minutes) | 0 | policy: "not permitted to leave before the scheduled end" (A1) |
| An early going costs | Half day | policy: "half a day's salary ... every instance" |
| A missed punch is treated as | Unauthorised absence unless regularised | policy, "Attendance punching" |
| Regularise within (days) | 2 | policy (shown, not enforced here) |
| Punches closer than (minutes) count as one | 5 | A2 (double taps) |
| Look for the IN punch from (minutes before the shift start) | 120 | A3 (used only when the shift has no in window) |
| Look for the OUT punch until (minutes after the shift end) | 240 | A3 (used only when the shift has no out window) |

The two grace numbers move here from the HR policy page: the migration copies the stored values into the Default rule set, and the policy page then shows "managed in Attendance rules" with a link (the keys stay in `app_settings` untouched; nothing reads them any more). Master CRUD follows `master-crud-pattern` (list, add, edit, info dialog). **Example panel** (on the add / edit form and the info dialog), recomputed live from the form values with the rule engine, for a 09:00-17:00 day shift:

```
 Worked examples            (grace used earlier this month: 60 of 90 min)   [ Try your own ]
 ───────────────────────────────────────────────────────────────────────────────────────
  In     Out    What the employee gets
  09:10  17:05  Present. Late 10 min, within grace (grace used 70 of 90).
  09:35  17:00  Late without valid reason: 35 min is over the 30-minute daily limit.
                Half-day deduction.
  09:20  17:00  (if 85 of 90 min had been used) Late without valid reason: 20 min would take
                the month to 105 of 90. Half-day deduction.
  08:55  16:40  Early going 20 min. Half-day deduction.
  09:00  —      Missed punch: unauthorised absence unless regularised within 2 days.
  —      —      Absent (rostered, no punch).
  Week-off day, no punches: Week off.
```
**Try your own:** shift start / end, in, out, "grace used earlier this month" -> the status the engine returns, with the reason in one sentence. The wording above is illustrative; the real sentences, and the grace figures in them, come from the engine, never from text typed per example.

### Rule engine (slice 2, pure, `src/features/attendance/rules/`)

`deriveDay({ date, plan, punches, rules, graceUsedBefore, now })` -> `{ status, in, out, workedMinutes, lateMinutes, earlyMinutes, graceUsed, flags[], reason }`.
- **plan:** from the published roster: `WORK` with shift times (crossing midnight belongs to the day it starts), `WEEKLY_OFF`, `OTHER_OFF`, a calendar holiday, or none ("Not rostered"). A draft roster is never read.
- **Punch pairing (by time, never by `punch_state`, which is unreliable on these devices):** candidates are the employee's punches, from terminals that count for attendance, in the search window (the shift's in / out windows, else the rule's before / after minutes). Punches that follow each other within the "count as one" gap (5 minutes) form one **cluster** (a double tap, or a tap on two devices in a row). **IN** = the **earliest** punch of the first cluster; **OUT** = the **latest** punch of the last cluster; this favours the employee (never a false late or a false early from a double tap). Only **one cluster** = **Missed punch**.
  - *Example 1 — double tap at the door:* 08:58:10 and 09:00:40 (2.5 minutes apart) are one cluster, so **IN = 08:58**; the 17:02 punch is the OUT. Present. Without the rule the 09:00 tap would count as a second punch.
  - *Example 2 — two taps, nothing else:* 08:58 and 09:02 are one cluster, so there is no OUT: **Missed punch** (not "worked 4 minutes").
  - *Example 3 — two taps on the way out:* 16:58, 17:01 and 17:03 are one cluster, so **OUT = 17:03** (for a 17:00 shift end: no early going).
  - *Example 4 — 7 minutes apart:* 09:00 and 09:07 are two clusters, so IN 09:00 and OUT 09:07: worked 7 minutes, **Early going**. The 5 minutes is a number in the master; HR can raise it.
- **Late:** `late = max(0, IN - shift start)` in whole minutes. Evaluated in date order within the calendar month: if `late > day limit` **or** `graceUsedBefore + late > month limit` it is **Late without valid reason** (cost per rule; it does not consume grace, A4); otherwise it is **Late within grace** and consumes `late` minutes of the month's grace.
- **Early going:** `early = max(0, shift end - OUT)`; if `early > tolerance`, **Early going** (cost per rule).
- **Statuses:** Present · Present, late within grace · Late without valid reason · Early going · Late and early (both flags) · Missed punch · Absent (rostered work day, no punch, today excluded until the shift end + window) · In progress (today, only an IN so far) · Week off / Night off (off day) · Worked on an off day (info, punches on an off day) · Holiday · Not rostered (punches still shown) · Future (blank).
- **Not decided here (no data yet):** leave, on duty, regularised punches; until they exist an unexplained rostered day with no punch reads **Absent**.

### My attendance (slice 3)

`/hr/attendance` (HRM -> Attendance -> **My attendance**): month picker (default the current month), own record only (found through `users.person_id`; no employment id in the URL), a summary strip, then one row per day. Mobile: rows become cards.

```
 My attendance      [<] November 2026 [>]                       Emp No 7019910801
 Present 18 · Late within grace 3 (grace 45/90) · Late w/o reason 1 · Early 1 · Absent 0 · Missed punch 1
 ─────────────────────────────────────────────────────────────────────────────────
  Date        Duty plan        In     Out    Worked   Status
  Mon 2 Nov   M1 09:00-17:00   09:10  17:05  7h55     Present - late 10 min (grace)
  Tue 3 Nov   M1 09:00-17:00   09:35  17:00  7h25     Late without valid reason - half-day deduction
  Sun 8 Nov   Weekly off       —      —      —        Week off
  Mon 9 Nov   M1 09:00-17:00   09:00  —      —        Missed punch - regularise within 2 days
```
Each row has a tooltip with the exact punches (time, device, verify type). Reads are one bounded month: the employee's punches in the range plus a day either side (night shifts), the published roster entries, the holidays, the rule set.

### Rights

`HR.PUNCHSYNC.ACCESS / VIEW / EDIT` (the sync page; administrators), `HR.ATTENDRULE.ACCESS / VIEW / ADD / EDIT` (the master; HR roles), `HR.MYATTEND.ACCESS` (the employee screen; given to the employee roles; it shows only the signed-in person's own record, so no scope is needed and no other person can be requested). Seeded for `SUPER_ADMIN` / `ADMIN`; `HR_MANAGER` gets the rules master.

## Assumptions (my reading; each to be confirmed or corrected)

- **A1** Early-going tolerance 0 minutes. **A2** Punches within 5 minutes count as one. **A3** Default search window 120 minutes before the shift start to 240 after its end when the shift has no punch windows. **A4** A late "without valid reason" does not consume grace. **A5** `punch_time` in the ZK database is Asia/Kolkata local time. **A6** The device's verify mode (face + card) is enforced **on the device**, so every ZK row is already a valid dual punch; Ahanex stores `verify_type` and does not re-check it. **A7** Day statuses are computed when the screen is opened (not stored) in this design. **A8** The ZK software keeps its own copy for as long as it likes; Ahanex keeps punches until a retention rule is decided (not decided).

## Risks

- **Unknown ZK schema / time zone / state codes** (Q1-Q3): the reader maps columns in one constants file so a different column name is a one-line change; a wrong time zone shifts every punch, so it is verified on real rows before go-live.
- **ZK software downtime** delays punches; the worker shows "last punch received" and a stale warning.
- **Emp No mismatch** (the ZK `emp_code` is not an Emp No): shows as UNMATCHED with a count on the sync page; nothing is guessed.
- **A shift with no times** (the new Weekly off / Night off) is an off day, never rated late or early.

## Slicing (one plan each, in order)

1. **S1 — Punches in:** migration (4 tables + rights + Default rules row), `src/lib/zk` read-only reader, `punch-worker`, sync service and repository, Settings -> HRM -> Punch sync page. *Exit: a test ZK table is polled; new rows appear once; a failed poll changes nothing; unmatched rows match later; credentials never shown.*
2. **S2 — Attendance rules master with examples:** the master screen and info dialog, the pure engine and its examples / "Try your own", the policy-page note. *Exit: changing a number on the form changes the examples at once; the engine's table tests (grace boundaries, month limit, night shift, missed punch, off day) pass.*
3. **S3 — My attendance:** the screen, own-record-only service, summary, tooltips, mobile cards. *Exit: an employee sees their month with the right statuses; another person's data cannot be requested.*

## Tests and gates

Written with each plan, **run only when the owner approves**. Unit: the engine (daily limit 30 / 31, month limit 90 / 91 across days, grace not consumed by a late without reason, night shift across midnight, two taps, one punch, no punch, today in progress, off day with punches, holiday, not rostered, draft roster ignored); time-zone conversion; matching. Integration (`chams_test`, a throwaway `zk_test` schema standing in for the ZK database): idempotent insert, watermark moves only on commit, read-only guard refuses a write, unmatched re-match. Component: rules form with live examples, sync page, My attendance table. E2E: HR edits the grace and sees the examples change; an employee sees their punches. `npm run lint`, `npm run build`, phase checklist, `Version.MD`.

## Answered (2026-11-25) and still open

Answered: ZK software / table / schema (read above); `punch_time` is local time (curve, A5); early-going tolerance 0 (P7); grace moves to the master (P6); employees see their grace used (P8).

1. **Q1 A read-only account (blocks go-live, not the build).** Please have your DBA create one for Ahanex, for example (run on the ZK server, with the Ahanex server's address):
   `CREATE USER 'medinex_ro'@'<medinex-server-ip>' IDENTIFIED BY '<new password>'; GRANT SELECT ON zketco_tmck.iclock_transaction TO 'medinex_ro'@'<medinex-server-ip>';`
   and tell Ahanex only that user, the password (into `.env`, by you) and that the server is reachable on port 3306 from the Ahanex server. The `webadmin` account has full administrator rights and should not be used by an application; it was only used for the structure check above.
2. **Q2 Which devices count for attendance?** 21 devices punch into the table, several of them lifts and doors. The design imports every device and lets HR flag each one "counts for attendance" (default: all on). Should the default be **all on** (HR switches the lifts off), or **all off** until HR turns on the real attendance devices?
3. **Q3 What do the verify types mean on your devices?** 18 (3.7 million), 15 (2.0 million), 4 (4 thousand), 3 (458). The policy asks for face **and** card. Is 18 "face + card" and 15 "face only"? (A6 assumes the device already enforces both.)
4. **Q4 The start day of the first import.** Default: the first day of the current month (November 2026).
5. The assumptions A1-A8 above that are not answered (A2 now has the worked examples above).
