import { describe, expect, it } from "vitest";
import { assertSelectOnly } from "@/features/hr-master/import/sql-guard";
import { ALL_LEAVE_MASTER_QUERIES } from "../leave-master-queries";
import {
  buildDepartmentMap, buildShiftRefs, chooseShiftCode, decideLeaveType, derivePaid, describeShape, holidayTypeOf, parseShiftRefs, planDepartmentShift,
  planHoliday, planLeaveType, planShift, resolveDepartments,
} from "../leave-master-plan";

const codes = (plan) => plan.issues.map((i) => i.code);
const leave = (patch = {}) => ({ lvetype_slno: 1, lvetype_desc: "Casual leave", lvetype_code: "cl", half_day_allowed: 1, status: 1, is_lop: 0, is_holiday: 0, is_leave: 1, common_leave: 0, ...patch });
const shift = (patch = {}) => ({
  shft_slno: 5, shft_desc: "Morning", shft_code: "m1", in_time: "07:00", out_time: "15:00", shft_cross_day: 0,
  in_start: null, in_end: null, out_start: null, out_end: null, brk_start: null, brk_end: null, night_off_flag: 0, shft_status: 1, ...patch,
});

describe("the legacy queries", () => {
  it("are SELECT-only", () => {
    for (const sql of ALL_LEAVE_MASTER_QUERIES) expect(() => assertSelectOnly(sql)).not.toThrow();
  });
});

describe("planLeaveType", () => {
  it("upper-cases and cleans the code, keeps the name and the half-day flag", () => {
    expect(planLeaveType(leave({ lvetype_code: " c.l " }))).toMatchObject({ legacyId: 1, code: "CL", name: "Casual leave", halfDayAllowed: 1, isActive: 1, fatal: null });
  });
  it("derives is_paid only where plain: loss of pay = unpaid, a real non-LOP leave = paid, anything else unpaid", () => {
    expect(derivePaid({ isLop: 1, isLeave: 1 })).toBe(0);
    expect(derivePaid({ isLop: 0, isLeave: 1 })).toBe(1);
    expect(derivePaid({ isLop: 0, isLeave: 0 })).toBe(0);
    expect(derivePaid({ isLop: null, isLeave: 1 })).toBe(0);
  });
  it("rejects a row with no code or no id, falls back to the code as name, reads status 0 as inactive", () => {
    expect(planLeaveType(leave({ lvetype_code: "  " })).fatal).toBe("no_code");
    expect(planLeaveType(leave({ lvetype_slno: 0 })).fatal).toBe("no_legacy_id");
    const noName = planLeaveType(leave({ lvetype_desc: "", status: 0 }));
    expect(noName).toMatchObject({ name: "CL", isActive: 0 });
    expect(codes(noName)).toContain("name_from_code");
    expect(planLeaveType(leave({ status: null })).isActive).toBe(1);
  });
});

describe("decideLeaveType", () => {
  const existing = [
    { id: 1, code: "CL", name: "Casual", legacy_id: null },
    { id: 2, code: "SL", name: "Sick", legacy_id: 77 },
    { id: 3, code: "AL", name: "Annual", legacy_id: null },
  ];
  it("skips a row that already carries the legacy id", () => {
    expect(decideLeaveType({ legacyId: 77, code: "XX", name: "x" }, existing)).toMatchObject({ action: "skip", reason: "already_loaded" });
  });
  it("stamps the seeded type with the same code, or failing that the same name, and never creates a duplicate", () => {
    expect(decideLeaveType({ legacyId: 1, code: "CL", name: "Casual leave" }, existing)).toMatchObject({ action: "stamp", target: { id: 1 }, reason: "stamped_by_code" });
    expect(decideLeaveType({ legacyId: 9, code: "ANN", name: "annual" }, existing)).toMatchObject({ action: "stamp", target: { id: 3 }, reason: "stamped_by_name" });
  });
  it("skips a second legacy row that points at a type already mapped to another legacy id", () => {
    expect(decideLeaveType({ legacyId: 12, code: "SL", name: "Sick leave 2" }, existing)).toMatchObject({ action: "skip", reason: "target_has_other_legacy_id" });
  });
  it("creates a type with no CHAMS equivalent", () => {
    expect(decideLeaveType({ legacyId: 30, code: "PAT", name: "Paternity" }, existing)).toMatchObject({ action: "create" });
  });
});

describe("planShift", () => {
  it("a work shift keeps its times, computes crosses_midnight from them and flags nothing for a clean row", () => {
    expect(planShift(shift())).toMatchObject({ kind: "WORK", code: "M1", startTime: "07:00", endTime: "15:00", crossesMidnight: 0, isNightShift: 0, isActive: 1, fatal: null, issues: [] });
    const night = planShift(shift({ in_time: "21:00", out_time: "06:00", shft_cross_day: 1, night_off_flag: 1 }));
    expect(night).toMatchObject({ crossesMidnight: 1, isNightShift: 1, fatal: null });
    expect(night.issues).toEqual([]);
  });
  it("reports a cross-day flag that disagrees with the times; the times win", () => {
    const plan = planShift(shift({ shft_cross_day: 1 }));
    expect(plan.crossesMidnight).toBe(0);
    expect(codes(plan)).toContain("cross_flag_mismatch");
  });
  it("no times means an off day: WO or 'weekly off' is WEEKLY_OFF, anything else OTHER_OFF; every time and flag is dropped", () => {
    const weekly = planShift(shift({ shft_code: "wo", shft_desc: "x", in_time: null, out_time: null }));
    expect(weekly).toMatchObject({ kind: "WEEKLY_OFF", startTime: null, endTime: null, crossesMidnight: 0, isNightShift: 0 });
    expect(planShift(shift({ shft_desc: "Weekly Off", shft_code: "ZZ", in_time: null, out_time: null })).kind).toBe("WEEKLY_OFF");
    expect(planShift(shift({ shft_code: "NO", shft_desc: "Night off", in_time: null, out_time: null, night_off_flag: 1 }))).toMatchObject({ kind: "OTHER_OFF", isNightShift: 0 });
  });
  it("rejects one time only and equal times instead of inventing a shift", () => {
    expect(planShift(shift({ out_time: null })).fatal).toBe("one_time_only");
    expect(planShift(shift({ out_time: "07:00" })).fatal).toBe("same_start_end");
  });
  it("drops a break outside the shift or half given, and a bad punch window, but keeps the shift", () => {
    const badBreak = planShift(shift({ brk_start: "16:00", brk_end: "16:30" }));
    expect(badBreak).toMatchObject({ breakStart: null, breakEnd: null, fatal: null });
    expect(codes(badBreak)).toContain("bad_break");
    expect(codes(planShift(shift({ brk_start: "11:00" })))).toContain("bad_break");
    const good = planShift(shift({ brk_start: "11:00", brk_end: "11:30", in_start: "06:30", in_end: "07:30", out_start: "15:00", out_end: "16:00" }));
    expect(good).toMatchObject({ breakStart: "11:00", breakEnd: "11:30", inWindowStart: "06:30", inWindowEnd: "07:30", outWindowStart: "15:00", outWindowEnd: "16:00" });
    expect(good.issues).toEqual([]);
    const badWindow = planShift(shift({ in_start: "08:00", in_end: "07:00" }));
    expect(badWindow.inWindowStart).toBeNull();
    expect(codes(badWindow)).toContain("bad_in_window");
  });
  it("a break after midnight of a night shift is inside the shift", () => {
    const plan = planShift(shift({ in_time: "21:00", out_time: "06:00", brk_start: "01:00", brk_end: "01:30" }));
    expect(plan).toMatchObject({ breakStart: "01:00", breakEnd: "01:30" });
  });
  it("builds a code from the id when the legacy code is empty, name from code, status 0 inactive", () => {
    const plan = planShift(shift({ shft_code: "--", shft_desc: "", shft_status: 0 }));
    expect(plan).toMatchObject({ code: "S5", name: "S5", isActive: 0 });
    expect(codes(plan)).toContain("code_from_id");
  });
  it("chooseShiftCode keeps a free code, suffixes a taken one with the legacy id, and gives up when that is taken too", () => {
    const plan = { code: "M1", legacyId: 5 };
    expect(chooseShiftCode(plan, new Set())).toEqual({ code: "M1", suffixed: false });
    expect(chooseShiftCode(plan, new Set(["M1"]))).toEqual({ code: "M15", suffixed: true });
    expect(chooseShiftCode(plan, new Set(["M1", "M15"]))).toBeNull();
    expect(chooseShiftCode({ code: "A".repeat(20), legacyId: 123 }, new Set(["A".repeat(20)])).code).toHaveLength(20);
  });
});

describe("planHoliday", () => {
  const row = (patch = {}) => ({ hld_slno: 1, hld_desc: "Onam", lvetype_slno: 3, hld_date: "2025-09-05", hld_year: 2025, hld_status: 1, special_type: 0, ...patch });
  it("maps the type: national-day names NATIONAL, a non-zero special_type SPECIAL, everything else FESTIVAL", () => {
    expect(holidayTypeOf("Republic Day", 0)).toBe("NATIONAL");
    expect(holidayTypeOf("Independence day", 1)).toBe("NATIONAL");
    expect(holidayTypeOf("Founders day", 1)).toBe("SPECIAL");
    expect(holidayTypeOf("Onam", 0)).toBe("FESTIVAL");
    expect(holidayTypeOf("Onam", null)).toBe("FESTIVAL");
    expect(holidayTypeOf("Onam", "")).toBe("FESTIVAL");
  });
  it("keeps a good row and flags a year that differs from the date", () => {
    expect(planHoliday(row())).toMatchObject({ legacyId: 1, date: "2025-09-05", name: "Onam", type: "FESTIVAL", isActive: 1, fatal: null });
    expect(codes(planHoliday(row({ hld_year: 2024 })))).toContain("year_mismatch");
  });
  it("rejects a missing name, an impossible or out-of-range date", () => {
    expect(planHoliday(row({ hld_desc: " " })).fatal).toBe("no_name");
    for (const d of [null, "2025-02-30", "1999-12-31", "2101-01-01", "not a date"]) expect(planHoliday(row({ hld_date: d })).fatal).toBe("bad_date");
  });
  it("cuts the name to 150 characters", () => {
    expect(planHoliday(row({ hld_desc: "x".repeat(200) })).name).toHaveLength(150);
  });
});

describe("department shift matrix", () => {
  const refs = buildShiftRefs([{ shft_slno: 5, shft_code: "m1" }, { shft_slno: 6, shft_code: "e1" }]);
  const row = (patch = {}) => ({ dept_shift_Slno: 1, dept_id: 10, sect_id: 20, shft_code: "[\"M1\",\"E1\"]", ...patch });

  it("describes the column shape without exposing data", () => {
    expect(describeShape(["a"])).toBe("array");
    expect(describeShape("[\"a\"]")).toBe("json_text");
    expect(describeShape("a,b")).toBe("text");
    expect(describeShape(7)).toBe("number");
    expect(describeShape(null)).toBe("null");
    expect(describeShape({ a: 1 })).toBe("object");
  });
  it("parses an array, JSON text, a number and a comma list, dropping blanks, zeros and duplicates", () => {
    expect(parseShiftRefs(["M1", " e1 ", "M1", "", 0])).toEqual(["M1", "e1"]);
    expect(parseShiftRefs("[5, 6]")).toEqual(["5", "6"]);
    expect(parseShiftRefs(5)).toEqual(["5"]);
    expect(parseShiftRefs("M1, E1")).toEqual(["M1", "E1"]);
    expect(parseShiftRefs(null)).toEqual([]);
    // the real column: objects whose `shiftcode` is the legacy shift id
    expect(parseShiftRefs([{ id: 91, shiftcode: 7, shiftDescription: "x" }, { id: 92, shiftcode: 7 }, { id: 93, shiftcode: 8 }])).toEqual(["7", "8"]);
    const refs = buildShiftRefs([{ shft_slno: 7, shft_code: "M" }, { shft_slno: 8, shft_code: "7" }]);
    const plan = planDepartmentShift({ dept_shift_Slno: 1, dept_id: 2, sect_id: 0, shft_code: [{ id: 99, shiftcode: 7 }] }, refs);
    expect(plan.fatal).toBeNull();
    expect(plan.shiftLegacyIds).toEqual([7]);
  });
  it("reads a reference as the legacy shift code first, then as the legacy shift id; unknown ones are issues", () => {
    expect(planDepartmentShift(row(), refs).shiftLegacyIds).toEqual([5, 6]);
    expect(planDepartmentShift(row({ shft_code: [5, 6] }), refs).shiftLegacyIds).toEqual([5, 6]);
    const partial = planDepartmentShift(row({ shft_code: ["M1", "ZZ"] }), refs);
    expect(partial).toMatchObject({ shiftLegacyIds: [5], fatal: null });
    expect(codes(partial)).toContain("unknown_shift");
    expect(planDepartmentShift(row({ shft_code: ["ZZ"] }), refs).fatal).toBe("no_known_shift");
    expect(planDepartmentShift(row({ shft_code: [] }), refs).fatal).toBe("no_shifts");
    expect(planDepartmentShift(row({ dept_id: 0, sect_id: 0 }), refs).fatal).toBe("no_department");
  });

  const map = buildDepartmentMap([
    { legacy_kind: "department", legacy_id: "10", organization_code: "TMH", chams_id: "100" },
    { legacy_kind: "department", legacy_id: "10", organization_code: "QSS", chams_id: "101" },
    { legacy_kind: "section", legacy_id: "20", organization_code: "TMH", chams_id: "200" },
    { legacy_kind: "section", legacy_id: "21", organization_code: "TMH", chams_id: "100" }, // merged: the department itself
    { legacy_kind: "designation", legacy_id: "30", organization_code: "TMH", chams_id: "300" },
  ]);
  it("maps to the section's child department when matched (only within the department's organizations), else to the parent department, else none", () => {
    expect(resolveDepartments({ deptLegacyId: 10, sectLegacyId: 20 }, map)).toEqual({ ids: [200], via: "section" });
    expect(resolveDepartments({ deptLegacyId: 10, sectLegacyId: 21 }, map)).toEqual({ ids: [100], via: "section" });
    expect(resolveDepartments({ deptLegacyId: 10, sectLegacyId: 99 }, map)).toEqual({ ids: [100, 101], via: "department" }); // used by two branches: both
    expect(resolveDepartments({ deptLegacyId: 10, sectLegacyId: null }, map).ids).toEqual([100, 101]);
    expect(resolveDepartments({ deptLegacyId: null, sectLegacyId: 20 }, map).ids).toEqual([200]);
    expect(resolveDepartments({ deptLegacyId: 99, sectLegacyId: 98 }, map)).toEqual({ ids: [], via: "none" });
    expect(map.has("designation|30")).toBe(false);
  });
});
