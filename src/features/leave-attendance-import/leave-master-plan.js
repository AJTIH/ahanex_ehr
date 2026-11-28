// Pure planning for the leave and attendance masters of the legacy InteliQo import (leave types, shifts, yearly holidays, department shift matrix).
// No I/O and no "@/" aliases (the .mjs scripts import it with plain node): legacy rows in, plans out, plus the pure decisions the loader needs.
// Each plan is { legacyId, ...CHAMS fields, issues: [{ code }], fatal: null | code }. A fatal plan is never loaded; the loader reports it `rejected`
// so the counts balance. Design: doc/plan/design-hrm-leave-masters-import.md. Rules mirror the shift / holiday / leave-type validation schemas.

export const HOLIDAY_MIN_DATE = "2000-01-01";
export const HOLIDAY_MAX_DATE = "2100-12-31";

// Legacy columns that have no CHAMS column. Nothing is imported from them (owner decision: import only what the CHAMS columns hold, no schema change).
export const UNMAPPED_COLUMNS = {
  leave_types: ["is_holiday", "is_leave", "common_leave", "is_lop (only used to derive is_paid on a NEW row)", "everything else of hrm_leave_type"],
  shifts: ["shft_cross_day (recomputed from the times)", "everything else of hrm_shift_mast (e.g. audit, creator and update columns)"],
  holidays: ["lvetype_slno", "special_type (only used to pick the holiday type)", "hld_year (the year is the date's year)", "no institution column: holidays stay 'all institutions'"],
  department_shifts: ["dept_shift_Slno (the matrix has no row id)", "everything else of hrm_department_shift_master"],
};

const issue = (code) => ({ code });
const text = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const legacyIdOf = (value) => (Number.isInteger(Number(value)) && Number(value) > 0 ? Number(value) : null);
const flag = (value) => (value === null || value === undefined || String(value).trim() === "" ? null : Number(value) === 1 ? 1 : Number(value) === 0 ? 0 : null);
// A status other than an explicit 0 means active (a missing status must not switch a master off).
const isActiveOf = (value) => (Number(value) === 0 && value !== null && value !== undefined && String(value).trim() !== "" ? 0 : 1);
// Upper-case letters and digits only (the code rule of the leave type and shift schemas).
export const cleanCode = (value, max) => String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, max);
export const normName = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const fatalPlan = (legacyId, code, extra = {}) => ({ legacyId, issues: [], ...extra, fatal: code });

// ---------------------------------------------------------------- leave types

// is_paid is derived only where the legacy flags say it plainly: a loss-of-pay type is unpaid; a real leave (is_leave = 1) that is not loss-of-pay is paid.
// Anything else is unpaid (the conservative default). It is used ONLY for a type CHAMS does not have yet; a type CHAMS already has keeps its own flags.
export function derivePaid({ isLop, isLeave }) {
  if (isLop === 1) return 0;
  if (isLop === 0 && isLeave === 1) return 1;
  return 0;
}

export function planLeaveType(row) {
  const legacyId = legacyIdOf(row.lvetype_slno);
  if (!legacyId) return fatalPlan(null, "no_legacy_id");
  const issues = [];
  const code = cleanCode(row.lvetype_code, 10);
  let name = text(row.lvetype_desc).slice(0, 100);
  if (!code) return fatalPlan(legacyId, "no_code", { code: "", name });
  if (!name) {
    name = code;
    issues.push(issue("name_from_code"));
  }
  const isLop = flag(row.is_lop);
  const isLeave = flag(row.is_leave);
  const halfDay = flag(row.half_day_allowed);
  if (flag(row.half_day_allowed) === null && String(row.half_day_allowed ?? "").trim() !== "") issues.push(issue("odd_half_day_flag"));
  return {
    legacyId,
    code,
    name,
    isPaid: derivePaid({ isLop, isLeave }),
    halfDayAllowed: halfDay ?? 0,
    isActive: isActiveOf(row.status),
    issues,
    fatal: null,
  };
}

// existing: the campus's leave types [{ id, code, name, legacy_id }]. Returns { action: 'skip' | 'stamp' | 'create', target?, reason }.
//   a row already carrying this legacy id          -> skip  already_loaded
//   the same code, else the same name (spacing, case and punctuation ignored), with no legacy id yet -> stamp (only legacy_id is written)
//   a code/name match that already carries ANOTHER legacy id -> skip target_has_other_legacy_id (two legacy rows for one CHAMS type: the first wins)
//   otherwise -> create (inactive, conservative defaults)
export function decideLeaveType(plan, existing) {
  const mine = existing.find((e) => Number(e.legacy_id) === plan.legacyId);
  if (mine) return { action: "skip", target: mine, reason: "already_loaded" };
  const byCode = existing.find((e) => String(e.code).toUpperCase() === plan.code);
  const byName = existing.find((e) => normName(e.name) === normName(plan.name));
  const target = byCode ?? byName;
  if (!target) return { action: "create", reason: "created_inactive" };
  if (target.legacy_id !== null && target.legacy_id !== undefined) return { action: "skip", target, reason: "target_has_other_legacy_id" };
  return { action: "stamp", target, reason: byCode ? "stamped_by_code" : "stamped_by_name" };
}

// ---------------------------------------------------------------- shifts

const cleanTime = (value) => {
  const match = /^(\d{1,2}):(\d{2})/.exec(String(value ?? "").trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  return h <= 23 && m <= 59 ? `${String(h).padStart(2, "0")}:${match[2]}` : null;
};
const minutes = (value) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));

// kind: no usable start and end time -> an off day: 'WEEKLY_OFF' when the code is WO or the description says "weekly off", else 'OTHER_OFF'.
//       both times (and different) -> 'WORK'. Only one of the two, or equal times -> fatal (a WORK shift needs both; guessing would invent a shift).
// crosses_midnight is computed from the times (end before start); a legacy shft_cross_day that disagrees is reported, the times win.
// is_night_shift = night_off_flag = 1 on a WORK shift (ASSUMPTION, open-questions); on an off day the flag is dropped like every off-shift flag.
// An optional break / punch window that does not fit the shift rules is dropped with an issue; the shift itself still loads.
export function planShift(row) {
  const legacyId = legacyIdOf(row.shft_slno);
  if (!legacyId) return fatalPlan(null, "no_legacy_id");
  const issues = [];
  let code = cleanCode(row.shft_code, 20);
  if (!code) {
    code = `S${legacyId}`.slice(0, 20);
    issues.push(issue("code_from_id"));
  }
  const name = text(row.shft_desc).slice(0, 100) || code;
  const base = { legacyId, code, name, isActive: isActiveOf(row.shft_status) };

  const start = cleanTime(row.in_time);
  const end = cleanTime(row.out_time);
  const off = {
    startTime: null, endTime: null, crossesMidnight: 0, breakStart: null, breakEnd: null,
    inWindowStart: null, inWindowEnd: null, outWindowStart: null, outWindowEnd: null, isNightShift: 0,
  };
  if (!start && !end) {
    const weekly = code === "WO" || /weekly\s*off/i.test(text(row.shft_desc));
    return { ...base, kind: weekly ? "WEEKLY_OFF" : "OTHER_OFF", ...off, issues, fatal: null };
  }
  if (!start || !end) return fatalPlan(legacyId, "one_time_only", { ...base, kind: "WORK", ...off });
  const s = minutes(start);
  const e = minutes(end);
  if (s === e) return fatalPlan(legacyId, "same_start_end", { ...base, kind: "WORK", ...off });

  const crosses = e < s ? 1 : 0;
  const legacyCross = flag(row.shft_cross_day);
  if (legacyCross !== null && legacyCross !== crosses) issues.push(issue("cross_flag_mismatch"));
  const length = crosses ? (e - s + 1440) % 1440 : e - s;
  const offset = (value) => (minutes(value) - s + 1440) % 1440;

  let breakStart = cleanTime(row.brk_start);
  let breakEnd = cleanTime(row.brk_end);
  if (breakStart || breakEnd) {
    const bad = !breakStart || !breakEnd || offset(breakStart) >= offset(breakEnd) || offset(breakEnd) > length || offset(breakStart) > length;
    if (bad) {
      issues.push(issue("bad_break"));
      breakStart = null;
      breakEnd = null;
    }
  }
  const windowOf = (a, b, name) => {
    const x = cleanTime(a);
    const y = cleanTime(b);
    if (!x && !y) return [null, null];
    if (!x || !y || minutes(x) === minutes(y) || (!crosses && minutes(x) > minutes(y))) {
      issues.push(issue(name));
      return [null, null];
    }
    return [x, y];
  };
  const [inWindowStart, inWindowEnd] = windowOf(row.in_start, row.in_end, "bad_in_window");
  const [outWindowStart, outWindowEnd] = windowOf(row.out_start, row.out_end, "bad_out_window");
  return {
    ...base,
    kind: "WORK",
    startTime: start,
    endTime: end,
    crossesMidnight: crosses,
    breakStart,
    breakEnd,
    inWindowStart,
    inWindowEnd,
    outWindowStart,
    outWindowEnd,
    isNightShift: flag(row.night_off_flag) === 1 ? 1 : 0,
    issues,
    fatal: null,
  };
}

// The code a shift is created under: its own, or - when the campus already has that code for another row - the code + the legacy id (cut to 20).
// `taken` is a Set of codes in use. Returns { code, suffixed } or null when even the suffixed code is taken.
export function chooseShiftCode(plan, taken) {
  if (!taken.has(plan.code)) return { code: plan.code, suffixed: false };
  const suffix = String(plan.legacyId);
  const code = `${plan.code.slice(0, 20 - suffix.length)}${suffix}`;
  return taken.has(code) ? null : { code, suffixed: true };
}

// ---------------------------------------------------------------- holidays

const NATIONAL_NAME = /republic\s*day|independence\s*day|gandhi\s*jayanti|national\s*holiday/i;

// holiday_type rule (documented default FESTIVAL): a national-day name -> NATIONAL; else a non-zero special_type -> SPECIAL; else FESTIVAL.
// lvetype_slno is NOT used: it only says which leave type the day is booked under, not what kind of day it is.
export function holidayTypeOf(name, specialType) {
  if (NATIONAL_NAME.test(name)) return "NATIONAL";
  const special = String(specialType ?? "").trim();
  if (special !== "" && special !== "0" && Number(special) !== 0) return "SPECIAL";
  return "FESTIVAL";
}

const realDay = (value) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? ""));
  if (!match) return false;
  const d = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return d.getUTCFullYear() === Number(match[1]) && d.getUTCMonth() === Number(match[2]) - 1 && d.getUTCDate() === Number(match[3]);
};

export function planHoliday(row) {
  const legacyId = legacyIdOf(row.hld_slno);
  if (!legacyId) return fatalPlan(null, "no_legacy_id");
  const name = text(row.hld_desc).slice(0, 150);
  const date = String(row.hld_date ?? "");
  if (!name) return fatalPlan(legacyId, "no_name", { date });
  if (!realDay(date) || date < HOLIDAY_MIN_DATE || date > HOLIDAY_MAX_DATE) return fatalPlan(legacyId, "bad_date", { name });
  const issues = [];
  if (!empty(row.hld_year) && Number(row.hld_year) !== Number(date.slice(0, 4))) issues.push(issue("year_mismatch"));
  return { legacyId, date, name, type: holidayTypeOf(name, row.special_type), isActive: isActiveOf(row.hld_status), issues, fatal: null };
}
function empty(value) {
  return value === null || value === undefined || String(value).trim() === "";
}

// ---------------------------------------------------------------- department shift matrix

// What shape the shft_code column has (counts only, never the data): array | json_text | text | number | null | object | other.
export function describeShape(raw) {
  if (raw === null || raw === undefined || raw === "") return "null";
  if (Array.isArray(raw)) return "array";
  if (typeof raw === "number") return "number";
  if (typeof raw === "object") return "object";
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? "json_text" : typeof parsed === "object" && parsed !== null ? "object" : "text";
    } catch {
      return "text";
    }
  }
  return "other";
}

// The shift references of one row as strings: a JSON array (already parsed by the driver, or text), a lone number / string, or a comma separated text.
export function parseShiftRefs(raw) {
  let value = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      value = value.split(",");
    }
  }
  if (value === null || value === undefined) return [];
  const list = Array.isArray(value) ? value : [value];
  // The real column holds objects [{ id, shiftcode, shiftDescription }]; `shiftcode` is the legacy shift id (shft_slno), `id` is something else.
  return [...new Set(list.map((v) => String(v !== null && typeof v === "object" ? (v.shiftcode ?? "") : (v ?? "")).trim()).filter((v) => v !== "" && v !== "0"))];
}

const holdsObjects = (raw) => {
  try {
    const v = typeof raw === "string" ? JSON.parse(raw) : raw;
    return Array.isArray(v) && v.some((x) => x !== null && typeof x === "object");
  } catch {
    return false;
  }
};

// shifts: the planned shifts plus their raw code text [{ legacyId, rawCode }]. A reference is read as the legacy shift CODE first (the column is called shft_code),
// then as the legacy shift id (shft_slno). Unknown references are issues.
export function planDepartmentShift(row, shiftRefs) {
  const legacyId = legacyIdOf(row.dept_shift_Slno);
  const deptLegacyId = legacyIdOf(row.dept_id);
  const sectLegacyId = legacyIdOf(row.sect_id);
  const issues = [];
  if (!deptLegacyId && !sectLegacyId) return fatalPlan(legacyId, "no_department", { deptLegacyId, sectLegacyId, shiftLegacyIds: [] });
  const refs = parseShiftRefs(row.shft_code);
  const objectEntries = holdsObjects(row.shft_code);
  const shiftLegacyIds = [];
  for (const ref of refs) {
    const byCode = shiftRefs.byCode.get(ref.toUpperCase());
    const byId = shiftRefs.byId.get(ref);
    // object entries carry the shift id; plain values are read as a code first
    const found = objectEntries ? (byId ?? byCode) : (byCode ?? byId);
    if (!found) issues.push(issue("unknown_shift"));
    else if (!shiftLegacyIds.includes(found)) shiftLegacyIds.push(found);
  }
  if (!refs.length) return fatalPlan(legacyId, "no_shifts", { deptLegacyId, sectLegacyId, shiftLegacyIds: [], issues });
  return { legacyId, deptLegacyId, sectLegacyId, shiftLegacyIds, issues, fatal: shiftLegacyIds.length ? null : "no_known_shift" };
}

export function buildShiftRefs(shiftRows) {
  const byCode = new Map();
  const byId = new Map();
  for (const r of shiftRows) {
    const id = legacyIdOf(r.shft_slno);
    if (!id) continue;
    byId.set(String(id), id);
    const code = String(r.shft_code ?? "").trim().toUpperCase();
    if (code && !byCode.has(code)) byCode.set(code, id);
  }
  return { byCode, byId };
}

// map: Map<'department|<legacyId>' | 'section|<legacyId>', [{ id, org }]> from structure-map.csv. A legacy department used by two branches has two entries.
// Rule (owner): the section's child department when the structure import matched it, otherwise the parent department; neither -> unmatched.
// A section entry is only used for the organizations of the department entries (when the department is known).
export function resolveDepartments(plan, map) {
  const dept = plan.deptLegacyId ? (map.get(`department|${plan.deptLegacyId}`) ?? []) : [];
  let sect = plan.sectLegacyId ? (map.get(`section|${plan.sectLegacyId}`) ?? []) : [];
  if (sect.length && dept.length) {
    const orgs = new Set(dept.map((d) => d.org));
    const inSameOrg = sect.filter((s) => orgs.has(s.org));
    if (inSameOrg.length) sect = inSameOrg;
  }
  const chosen = sect.length ? sect : dept;
  const ids = [...new Set(chosen.map((c) => Number(c.id)))];
  return { ids, via: !ids.length ? "none" : sect.length ? "section" : "department" };
}

// structure-map.csv rows -> the Map resolveDepartments reads.
export function buildDepartmentMap(rows) {
  const map = new Map();
  for (const r of rows) {
    if (r.legacy_kind !== "department" && r.legacy_kind !== "section") continue;
    const key = `${r.legacy_kind}|${Number(r.legacy_id)}`;
    const list = map.get(key) ?? map.set(key, []).get(key);
    if (!list.some((x) => x.id === Number(r.chams_id) && x.org === r.organization_code)) list.push({ id: Number(r.chams_id), org: r.organization_code });
  }
  return map;
}
