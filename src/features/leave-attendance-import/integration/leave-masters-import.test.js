import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { balanced, loadLeaveMasters } from "../../../../scripts/hr-import/leave-masters-load-core.mjs";
import { buildDepartmentMap, planDepartmentShift, planHoliday, planLeaveType, planShift } from "../leave-master-plan";
import { campusId, closePool, one, unique } from "../../../../test-support/integration-db.js";

let CAMPUS;
let ORG;
let n = 0;
const base = 800_000_000 + (process.pid % 100_000) * 100;
const next = () => base + (n += 1);
const short = (prefix) => `${prefix}${process.pid % 1000}${(n += 1)}${Date.now().toString(36).slice(-3)}`.toUpperCase().slice(0, 10);

beforeAll(async () => {
  CAMPUS = await campusId();
  ORG = Number((await one("SELECT o.id FROM organizations o WHERE o.campus_id = ? ORDER BY o.id LIMIT 1", [CAMPUS])).id);
});
afterAll(closePool);

async function run(plans, options = {}) {
  const conn = await db.getConnection();
  try {
    await conn.query("SET time_zone = '+00:00'");
    return await loadLeaveMasters(conn, plans, { apply: true, campusId: CAMPUS, ...options });
  } finally {
    conn.release();
  }
}
const tag = (master, plan) => ({ master, ...plan });
const leaveRow = (id, code, name, patch = {}) => ({ lvetype_slno: id, lvetype_desc: name, lvetype_code: code, half_day_allowed: 1, status: 1, is_lop: 0, is_holiday: 0, is_leave: 1, common_leave: 0, ...patch });
const shiftRow = (id, code, patch = {}) => ({
  shft_slno: id, shft_desc: `Shift ${code}`, shft_code: code, in_time: "07:00", out_time: "15:00", shft_cross_day: 0,
  in_start: null, in_end: null, out_start: null, out_end: null, brk_start: null, brk_end: null, night_off_flag: 0, shft_status: 1, ...patch,
});
const holidayRow = (id, name, date, patch = {}) => ({ hld_slno: id, hld_desc: name, lvetype_slno: 1, hld_date: date, hld_year: Number(date.slice(0, 4)), hld_status: 1, special_type: 0, ...patch });
const count = async (sql, params) => Number((await one(sql, params)).n);

describe("leave types", () => {
  it("stamps legacy_id on the CHAMS type with the same code instead of creating a duplicate, and creates an unknown type inactive with derived flags", async () => {
    const code = short("LT");
    const [seed] = await db.execute("INSERT INTO leave_types (campus_id, code, name, is_paid, half_day_allowed, counts_for_weekly_off) VALUES (?, ?, ?, 1, 0, 1)", [CAMPUS, code, unique("Seeded")]);
    const stampId = next();
    const newId = next();
    const newCode = short("LN");
    const plans = [
      tag("leave_types", planLeaveType(leaveRow(stampId, code, "Whatever the legacy calls it"))),
      tag("leave_types", planLeaveType(leaveRow(newId, newCode, unique("Brand new"), { is_lop: 1, is_leave: 1, half_day_allowed: 0 }))),
      tag("leave_types", planLeaveType(leaveRow(next(), "", "no code"))),
    ];
    const { counts, report, created } = await run(plans, { masters: ["leave_types"] });
    expect(counts.leave_types).toMatchObject({ total: 3, loaded: 2, skipped: 0, rejected: 1 });
    expect(balanced(counts)).toBe(true);
    const stamped = await one("SELECT * FROM leave_types WHERE id = ?", [seed.insertId]);
    expect(stamped).toMatchObject({ legacy_id: stampId, is_paid: 1, half_day_allowed: 0, counts_for_weekly_off: 1, is_active: 1 }); // its own flags are untouched
    expect(await count("SELECT COUNT(*) n FROM leave_types WHERE campus_id = ? AND code = ?", [CAMPUS, code])).toBe(1);
    const made = await one("SELECT * FROM leave_types WHERE legacy_id = ?", [newId]);
    expect(made).toMatchObject({ code: newCode, is_paid: 0, half_day_allowed: 0, counts_for_weekly_off: 0, gender_restriction: "ANY", doctors_only: 0, is_active: 0, created_by: null });
    expect(created).toEqual([{ legacy_id: newId, code: newCode }]);
    expect(report.map((r) => r.reason)).toEqual(expect.arrayContaining(["stamped_by_code", "created_inactive", "no_code"]));
  });

  it("a second run changes nothing and reports already_loaded; a dry run writes nothing", async () => {
    const code = short("LR");
    const id = next();
    const plans = [tag("leave_types", planLeaveType(leaveRow(id, code, unique("Rerun"))))];
    const dry = await run(plans, { masters: ["leave_types"], apply: false });
    expect(dry.counts.leave_types.loaded).toBe(1);
    expect(await count("SELECT COUNT(*) n FROM leave_types WHERE legacy_id = ?", [id])).toBe(0);
    await run(plans, { masters: ["leave_types"] });
    const again = await run(plans, { masters: ["leave_types"] });
    expect(again.counts.leave_types).toMatchObject({ loaded: 0, skipped: 1 });
    expect(again.report[0].reason).toBe("already_loaded");
    expect(await count("SELECT COUNT(*) n FROM leave_types WHERE legacy_id = ?", [id])).toBe(1);
  });

  it("a second legacy row for a type already mapped to another legacy id is skipped, not duplicated", async () => {
    const code = short("LD");
    const first = next();
    await run([tag("leave_types", planLeaveType(leaveRow(first, code, unique("Dup"))))], { masters: ["leave_types"] });
    const { counts, report } = await run([tag("leave_types", planLeaveType(leaveRow(next(), code, unique("Other name"))))], { masters: ["leave_types"] });
    expect(counts.leave_types).toMatchObject({ loaded: 0, skipped: 1 });
    expect(report[0].reason).toBe("target_has_other_legacy_id");
  });

  it("--limit loads only the first rows", async () => {
    const a = next();
    const b = next();
    const { counts } = await run([tag("leave_types", planLeaveType(leaveRow(a, short("LA"), unique("A")))), tag("leave_types", planLeaveType(leaveRow(b, short("LB"), unique("B"))))], { masters: ["leave_types"], limit: 1 });
    expect(counts.leave_types.total).toBe(1);
    expect(await count("SELECT COUNT(*) n FROM leave_types WHERE legacy_id IN (?, ?)", [a, b])).toBe(1);
  });
});

describe("shifts", () => {
  it("loads work and off shifts with the shift rules; a shift with one time only is rejected; a taken code gets the legacy id as a suffix", async () => {
    const work = next();
    const off = next();
    const bad = next();
    const clash = next();
    const code = short("SW");
    const [taken] = await db.execute("INSERT INTO shifts (campus_id, code, name, kind, start_time, end_time) VALUES (?, ?, ?, 'WORK', '08:00', '16:00')", [CAMPUS, code, unique("Typed")]);
    const plans = [
      tag("shifts", planShift(shiftRow(work, short("SN"), { in_time: "21:00", out_time: "06:00", shft_cross_day: 1, night_off_flag: 1, brk_start: "01:00", brk_end: "01:30" }))),
      tag("shifts", planShift(shiftRow(off, short("SO"), { in_time: null, out_time: null }))),
      tag("shifts", planShift(shiftRow(bad, short("SB"), { out_time: null }))),
      tag("shifts", planShift(shiftRow(clash, code))),
    ];
    const { counts, report } = await run(plans, { masters: ["shifts"] });
    expect(counts.shifts).toMatchObject({ total: 4, loaded: 3, rejected: 1, skipped: 0 });
    expect(balanced(counts)).toBe(true);
    expect(await one("SELECT * FROM shifts WHERE legacy_id = ?", [work])).toMatchObject({ kind: "WORK", start_time: "21:00:00", end_time: "06:00:00", crosses_midnight: 1, is_night_shift: 1, break_start: "01:00:00", is_active: 1, created_by: null });
    expect(await one("SELECT * FROM shifts WHERE legacy_id = ?", [off])).toMatchObject({ kind: "OTHER_OFF", start_time: null, end_time: null, crosses_midnight: 0 });
    expect(await count("SELECT COUNT(*) n FROM shifts WHERE legacy_id = ?", [bad])).toBe(0);
    const suffixed = await one("SELECT code FROM shifts WHERE legacy_id = ?", [clash]);
    expect(suffixed.code).toBe(`${code}${clash}`.length <= 20 ? `${code}${clash}` : `${code.slice(0, 20 - String(clash).length)}${clash}`);
    expect((await one("SELECT code FROM shifts WHERE id = ?", [taken.insertId])).code).toBe(code); // the typed row is untouched
    expect(report.find((r) => String(r.legacy_id) === String(bad)).reason).toBe("one_time_only");
  });

  it("a second run reports already_loaded and adds nothing", async () => {
    const id = next();
    const plans = [tag("shifts", planShift(shiftRow(id, short("SR"))))];
    await run(plans, { masters: ["shifts"] });
    const again = await run(plans, { masters: ["shifts"] });
    expect(again.counts.shifts).toMatchObject({ loaded: 0, skipped: 1 });
    expect(await count("SELECT COUNT(*) n FROM shifts WHERE legacy_id = ?", [id])).toBe(1);
  });
});

describe("holidays", () => {
  it("loads with the mapped type and no institution rows; the same date and name typed in the app is never duplicated; a bad date is rejected", async () => {
    const a = next();
    const b = next();
    const c = next();
    const d = next();
    const typedName = unique("Typed holiday");
    await db.execute("INSERT INTO holidays (campus_id, holiday_date, name) VALUES (?, '2031-03-03', ?)", [CAMPUS, typedName]);
    const plans = [
      tag("holidays", planHoliday(holidayRow(a, unique("Republic Day"), "2031-01-26"))),
      tag("holidays", planHoliday(holidayRow(b, unique("Festival"), "2031-04-14"))),
      tag("holidays", planHoliday(holidayRow(c, typedName, "2031-03-03"))),
      tag("holidays", planHoliday(holidayRow(d, "Bad day", "2031-02-30"))),
    ];
    const { counts, report } = await run(plans, { masters: ["holidays"] });
    expect(counts.holidays).toMatchObject({ total: 4, loaded: 2, skipped: 1, rejected: 1 });
    expect(balanced(counts)).toBe(true);
    expect(await one("SELECT holiday_type, is_active FROM holidays WHERE legacy_id = ?", [a])).toMatchObject({ holiday_type: "NATIONAL", is_active: 1 });
    expect((await one("SELECT holiday_type FROM holidays WHERE legacy_id = ?", [b])).holiday_type).toBe("FESTIVAL");
    expect(await count("SELECT COUNT(*) n FROM holiday_organizations ho JOIN holidays h ON h.id = ho.holiday_id WHERE h.legacy_id IN (?, ?)", [a, b])).toBe(0);
    expect(await count("SELECT COUNT(*) n FROM holidays WHERE campus_id = ? AND name = ?", [CAMPUS, typedName])).toBe(1);
    expect(report.map((r) => r.reason)).toEqual(expect.arrayContaining(["exists_same_date_name", "bad_date"]));
    const again = await run(plans, { masters: ["holidays"] });
    expect(again.counts.holidays).toMatchObject({ loaded: 0, skipped: 3, rejected: 1 });
  });
});

describe("department shift matrix", () => {
  async function newDepartment() {
    const [r] = await db.execute("INSERT INTO departments (organization_id, code, name) VALUES (?, ?, ?)", [ORG, short("DP"), unique("Dept")]);
    return Number(r.insertId);
  }

  it("maps the section's child department, falls back to the parent, lists unmatched rows, and is idempotent", async () => {
    const parent = await newDepartment();
    const child = await newDepartment();
    const [legacyDept, legacySect, legacyParentOnly, legacyNone] = [next(), next(), next(), next()];
    const s1 = next();
    const s2 = next();
    const c1 = short("MA");
    const c2 = short("MB");
    const map = buildDepartmentMap([
      { legacy_kind: "department", legacy_id: legacyDept, organization_code: "ORG", chams_id: parent },
      { legacy_kind: "section", legacy_id: legacySect, organization_code: "ORG", chams_id: child },
      { legacy_kind: "department", legacy_id: legacyParentOnly, organization_code: "ORG", chams_id: parent },
    ]);
    const shifts = [shiftRow(s1, c1), shiftRow(s2, c2)];
    const refs = { byCode: new Map([[c1, s1], [c2, s2]]), byId: new Map([[String(s1), s1], [String(s2), s2]]) };
    const plans = [
      ...shifts.map((r) => tag("shifts", planShift(r))),
      tag("department_shifts", planDepartmentShift({ dept_shift_Slno: next(), dept_id: legacyDept, sect_id: legacySect, shft_code: [c1, c2] }, refs)), // -> child
      tag("department_shifts", planDepartmentShift({ dept_shift_Slno: next(), dept_id: legacyParentOnly, sect_id: 0, shft_code: JSON.stringify([c1]) }, refs)), // -> parent
      tag("department_shifts", planDepartmentShift({ dept_shift_Slno: next(), dept_id: legacyNone, sect_id: 0, shft_code: [c1] }, refs)), // -> unmatched
    ];
    const { counts, report } = await run(plans, { masters: ["shifts", "department_shifts"], departmentMap: map });
    expect(counts.department_shifts).toMatchObject({ total: 3, loaded: 2, skipped: 1, rejected: 0 });
    expect(balanced(counts)).toBe(true);
    const shiftId = async (legacy) => Number((await one("SELECT id FROM shifts WHERE legacy_id = ?", [legacy])).id);
    expect(await count("SELECT COUNT(*) n FROM department_shifts WHERE department_id = ?", [child])).toBe(2);
    expect(await count("SELECT COUNT(*) n FROM department_shifts WHERE department_id = ? AND shift_id = ?", [parent, await shiftId(s1)])).toBe(1);
    expect(report.filter((r) => r.master === "department_shifts").map((r) => r.reason).sort()).toEqual(["mapped", "mapped", "unmatched_department"]);
    expect(report.find((r) => r.reason === "unmatched_department").detail).toBe(`dept ${legacyNone} sect 0`);

    const again = await run(plans, { masters: ["shifts", "department_shifts"], departmentMap: map });
    expect(again.counts.department_shifts).toMatchObject({ loaded: 0, skipped: 3 });
    expect(await count("SELECT COUNT(*) n FROM department_shifts WHERE department_id = ?", [child])).toBe(2);
  });

  it("a dry run of shifts and matrix together writes nothing yet reports the pairs it would map", async () => {
    const dept = await newDepartment();
    const legacyDept = next();
    const sid = next();
    const code = short("MD");
    const map = buildDepartmentMap([{ legacy_kind: "department", legacy_id: legacyDept, organization_code: "ORG", chams_id: dept }]);
    const refs = { byCode: new Map([[code, sid]]), byId: new Map([[String(sid), sid]]) };
    const plans = [tag("shifts", planShift(shiftRow(sid, code))), tag("department_shifts", planDepartmentShift({ dept_shift_Slno: next(), dept_id: legacyDept, sect_id: 0, shft_code: [code] }, refs))];
    const { counts } = await run(plans, { masters: ["shifts", "department_shifts"], departmentMap: map, apply: false });
    expect(counts.shifts.loaded).toBe(1);
    expect(counts.department_shifts).toMatchObject({ loaded: 1, rows: 1 });
    expect(await count("SELECT COUNT(*) n FROM shifts WHERE legacy_id = ?", [sid])).toBe(0);
    expect(await count("SELECT COUNT(*) n FROM department_shifts WHERE department_id = ?", [dept])).toBe(0);
  });
});

describe("audit", () => {
  it("writes one IMPORT row per master with counts only: no code, name or date", async () => {
    const code = short("AU");
    const name = unique("Audited secret name");
    const date = "2032-05-05";
    const plans = [
      tag("leave_types", planLeaveType(leaveRow(next(), code, name))),
      tag("holidays", planHoliday(holidayRow(next(), name, date))),
    ];
    await run(plans, { masters: ["leave_types", "holidays"] });
    const rows = (await db.query("SELECT entity_type, summary, new_values FROM audit_events WHERE event_type = 'IMPORT' AND entity_type IN ('leave_types', 'holidays') ORDER BY id DESC LIMIT 2"))[0];
    expect(rows.map((r) => r.entity_type).sort()).toEqual(["holidays", "leave_types"]);
    const text = rows.map((r) => `${r.summary} ${JSON.stringify(r.new_values)}`).join(" ");
    for (const secret of [code, name, date]) expect(text).not.toContain(secret);
  });
});
