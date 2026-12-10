# IP room shift — Implementation Plan

> For agentic workers: use superpowers:executing-plans; execute task by task and tick the boxes. Project rules override skill ceremony: the user commits manually, and
> **unit / integration / e2e tests are written but not run until the user approves** (`CLAUDE.md`). Run only `npm run lint` and `npm run build` before finishing.

**Goal:** a Room shift screen that moves an admitted patient to another available bed at a stated date and time, shows the rent effect first, and reprices the rent
from the shift date, all in one transaction.

**Architecture:** new feature `src/features/ip-room-shift/` (screen, rights, preview, orchestration) calling `ipBedService` (stays) and `roomRentService` (rent
lines) in one transaction; neither writes the other's tables. The repricing is a pure rule over the existing rent rules.

**Tech stack:** Next.js 16 JS, MySQL 8 (`mysql2`), zod, shadcn, vitest.

**Spec:** `doc/plan/design-ip-room-shift.md` (approved 2026-12-10). The three open points were not answered, so the proposals stand: the Bed board and Bed card
**Transfer** buttons open the Room shift screen; a shift dated before today needs `IP.ROOMSHIFT.BACKDATE.ADD`; discounts on replaced lines are shown, not copied.

## Global constraints

- Layering: page / action → service (permission, validation, rules, transaction + audit) → repository (SQL only).
- Money in paise; times are UTC `DATETIME(3)`, the clinic day is Asia/Kolkata (`todayInClinic`, `clinicMinutes` of `rent-rules.js`).
- A rent line is never edited or deleted. A replaced line is cancelled with the reason "Room shift"; its replacement is a new row whose `period_key` is the period's
  key plus `~<n>` (fits the 40 characters). The generator skips a period whose base key exists, so a replacement is never charged twice. A period's **base key** is
  its key with the `~<n>` removed.
- Order inside Save: lock admission → check state (ADMITTED, has a bed, no discharge entry) → check the time → bed shift → reprice. All or nothing; a missing rate
  for the new room refuses the whole save naming the day.
- Rights: page `IP.ROOMSHIFT.ACCESS`, figures `IP.ROOMSHIFT.VIEW` (audited), save `IP.ROOMSHIFT.ADD`, a shift dated before today also `IP.ROOMSHIFT.BACKDATE.ADD`.
  The old Transfer action keeps its own right `IP.BEDALLOC.ADD`; the screen does not need it.
- No browser, no tests run, no `git add` / commit.

## Review focus (each has a test)

1. After a shift the account differs from before only by the rent of the rooms; the stay's charges (services, medicines) are unchanged — Task 3 / 6.
2. Shifting to another room and back on the same day leaves one active rent line for that day, and no day is charged twice — Task 3 / 6.
3. A missing rate for the new room refuses the save and changes nothing (stays, bed status, rent) — Task 3 / 6.
4. A shift dated before today without the back-date right, in the future, before the current stay began, or after a discharge entry is refused — Task 2 / 4 / 6.
5. A shift into days already on an interim bill leaves that bill unchanged; the final bill takes the new rent — Task 6.

---

### Task 1: Migration 0138 and rights

**Files:** Create `database/migrations/0138_ip_room_shift.sql`; Modify `src/constants/permission-catalogue.js`.

- [x] Header comment. Rights `IP.ROOMSHIFT.ACCESS`, `VIEW`, `ADD`, `BACKDATE.ADD`; `INSERT IGNORE` grants to SUPER_ADMIN, ADMIN. No tables.
- [x] Catalogue codes and groups `IP.ROOMSHIFT` ("Room shift"), `IP.ROOMSHIFT.BACKDATE` ("Back-dated room shift").
- [x] After approval run `npm run db:migrate`; check the 4 rights.

### Task 2: Bed shift at a given time (ip-bed)

**Files:** Modify `ip-bed/services/ipBedService.js`, `repositories/ipBedRepository.js`, `test/ip-bed-service.test.js`.

**Produces:**
- Repository `insertAllocation` takes `allocatedAt = null` (null = now) and `closeAllocation` takes `releasedAt = null`.
- `ipBedService.shiftInTransaction(actor, conn, { admissionId, bedId, reason, shiftedAt })`: the body of today's `transfer` (same refusals and audit), with the
  stay closed and opened at `shiftedAt`; refuses a time before the current stay's start or in the future. `transfer` calls it with `shiftedAt` null (behaviour
  unchanged). The caller has checked the right and locked nothing yet: it locks the admission itself, as `transfer` does.
- Returns `{ allocationId, from, to }` with both beds' `{ id, roomTypeId, label }`.

- [x] Tests first: shift writes both stays at the given time and sets the old bed CLEANING; a time in the future, or before the current stay began, is refused and
      nothing is written; `transfer` still passes its existing tests.
- [x] Implement.

### Task 3: Rent repricing (ip-room-rent)

**Files:** Modify `ip-room-rent/rules/rent-rules.js`, `services/roomRentService.js`, `repositories/roomRentRepository.js`, tests.

**Produces:**
- Rule `repricePlan({ wanted, lines })` (pure): `wanted` = the periods the stays earn now (`{ key, chargeDate, bedId, roomTypeId, head }`); `lines` = the active
  lines of the admission with their base key. Returns `{ keep, replace: [{ line, wanted }] }`: a line is replaced when the period it belongs to now has another bed
  or room type; a period with no active line is left to the generator.
- `roomRentService.repriceInTransaction(actor, conn, admissionId, { stays, fromDate })` → `{ replaced: [{ chargeDate, oldAmount, newAmount, discount }] }`: with
  `stays` the admission's stays as they will be (the caller's), cancels each line to replace with the reason "Room shift", writes its replacement under
  `<baseKey>~<n>` at the rate in force that day for the new room, then lets the normal generation fill anything missing. Missing room rent rate → `errors.validation`
  naming the day.
- `roomRentService.previewReprice(actor, admissionId, { stays, fromDate })` → the same list without writing (read only; for the screen).
- Repository: `listActiveLines(admissionId, fromDate, conn)`, and `insertCharge` accepts the suffixed key.

- [x] Tests first: the rule keeps matching lines and replaces only those whose bed / room type changed; a base key is found through the suffix; a second shift the
      same day replaces the `~1` line with a `~2` line; the service cancels with the reason, writes the replacement, refuses a missing rate and writes nothing;
      preview writes nothing and agrees with the saved result.
- [x] Implement. Existing generation behaviour and tests are unchanged.

### Task 4: Room shift service and action

**Files:** Create `ip-room-shift/constants/room-shift-constants.js`, `validations/room-shift-validation.js`, `repositories/ipRoomShiftRepository.js`,
`services/ipRoomShiftService.js`, `actions/ip-room-shift-actions.js`, tests.

**Produces:**
- `shiftSchema`: `{ admissionId, bedId, reason (3–250), shiftedDate, shiftedTime }` (both empty = now).
- `ipRoomShiftRepository.findByNumber(campusId, number)`: the patient's newest ADMITTED admission with that IP no or UHID, with the header, payer and current bed.
- `ipRoomShiftService.byNumber(actor, number, { bedId, shiftedAt })` → `{ found: false }` or `{ found: true, state: "NO_BED" | "DISCHARGING" | "OPEN", patient,
  current, stays, availableBeds (with room type and day rate of the room rent head), preview (when a bed is given), rights }`; audits `IP_ROOM_SHIFT_VIEWED`.
- `ipRoomShiftService.save(actor, input)` → `{ allocationId, replaced }`: rights → validate → one transaction: lock admission → state checks → `shiftInTransaction`
  → `repriceInTransaction` → audit `IP_ROOM_SHIFTED` (ids, rooms, the rent change; not the reason text beyond the stay's note).
- Action `saveRoomShiftAction` (`runAction`, revalidates the screen, the bed board, the rent page and IP billing).

- [x] Tests first: rights (page, view, save; back-date right for a past time, with nothing written without it); no bed / discharge entry / discharged refused;
      order of the two writes; the audit; a refused reprice rolls the bed shift back (the service test checks the transaction is not committed on error).
- [x] Implement.

### Task 5: Screen, menu and the two doors

**Files:** Create `ip-room-shift/components/{room-shift-view,shift-form}.jsx`, `pages/room-shift-page.js`, route `(portal)/(ip)/ip/room-shift/{page,loading}.js`;
Modify `src/constants/nav.js`, `ip-bed/components/bed-board.jsx`, `ip-bed/components/admission-bed-card.jsx`.

- [ ] Nav: Billing → **Room shift** (`IP.ROOMSHIFT.ACCESS`); remove it from `soon`.
- [ ] `ServiceLookup`, patient header, **Current room** card, **New room** form (searchable available beds with day rate, date and time, reason), live **Rent effect**
      panel (refetched when the bed or time changes), **Save shift**, **Shifts so far**; link to the rent page afterwards.
- [ ] Bed board "Transfer to another bed" and the Bed card "Transfer" become links to `/ip/room-shift?patient=<IP no>` (shown to people with
      `IP.ROOMSHIFT.ACCESS`); the old Transfer dialog and action are kept in code and tests but no longer reachable from the screens (nothing is deleted).
- [ ] Mobile, light and dark, theme tokens only.

### Task 6: Integration test, docs, finish

**Files:** Create `ip-room-shift/integration/room-shift.test.js`; Modify `Version.MD`, this plan's checkboxes.

- [ ] Integration (written, not run): the five review-focus cases; a dated shift into yesterday reprices yesterday's line; the final bill after a shift matches its
      categories; the bed board shows the new bed and the old one CLEANING.
- [ ] `Version.MD` entry under Unreleased.
- [ ] `npm run lint` and `npm run build` pass. Report the test commands.
