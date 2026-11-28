// The testable core of load-leave-masters.mjs: plans (extract-leave-masters.mjs) -> CHAMS leave_types, shifts, holidays, department_shifts. No file or argument
// handling here. `conn` is a mysql2/promise connection to the CHAMS database (UTC session). Design: doc/plan/design-hrm-leave-masters-import.md.
// One transaction PER MASTER (the department matrix: per department). Idempotent through legacy_id (the matrix through its primary key). Nothing is written
// without `apply`; a dry run decides exactly like an apply (the decisions run against an in-memory copy of what the campus holds) and rolls nothing
// back because it starts nothing. Output has legacy ids and codes only (no descriptions, no dates).
import { chooseShiftCode, decideLeaveType, resolveDepartments } from "../../src/features/leave-attendance-import/leave-master-plan.js";

export const MASTERS = ["leave_types", "shifts", "holidays", "department_shifts"];
const TABLE = { leave_types: "leave_types", shifts: "shifts", holidays: "holidays", department_shifts: "department_shifts" };
const LABEL = { leave_types: "Leave types", shifts: "Shifts", holidays: "Holidays", department_shifts: "Department shift matrix" };
const chunks = (list, size = 500) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
const SHIFT_COLUMNS = ["campus_id", "code", "name", "kind", "start_time", "end_time", "crosses_midnight", "break_start", "break_end", "in_window_start", "in_window_end", "out_window_start", "out_window_end", "is_night_shift", "is_active", "legacy_id"];

// Returns { counts: { [master]: { total, loaded, skipped, rejected, rows } }, report: [...], created: [...] }.
// `plans`: every line of leave-master-plans.jsonl ({ master, ...plan }). `departmentMap`: buildDepartmentMap(structure-map.csv rows).
export async function loadLeaveMasters(conn, plans, { apply = false, campusId, limit = Infinity, masters = MASTERS, departmentMap = new Map() } = {}) {
  const counts = Object.fromEntries(masters.map((m) => [m, { total: 0, loaded: 0, skipped: 0, rejected: 0, rows: 0 }]));
  const report = [];
  const ctx = { shiftIdByLegacy: new Map() }; // legacy shift id -> CHAMS shift id (a negative placeholder in a dry run)
  const lock = apply ? " FOR UPDATE" : "";

  const record = (master, entry, result, reason, n = 0) => {
    const c = counts[master];
    c.total += 1;
    c[result === "loaded" || result === "would load" ? "loaded" : result] += 1;
    c.rows += n;
    report.push({
      master,
      legacy_id: entry.legacyId ?? "",
      chams_id: entry.chamsId ?? "",
      code: entry.code ?? "",
      result,
      reason,
      issues: [...new Set((entry.issues ?? []).map((i) => i.code))].join(" "),
      detail: entry.detail ?? "",
    });
  };
  const loadedWord = apply ? "loaded" : "would load";
  const created = [];
  const auditRow = async (master, c) => {
    if (!apply || !c.loaded) return;
    await conn.execute("INSERT INTO audit_events (actor_user_id, campus_id, event_type, entity_type, entity_id, summary, new_values) VALUES (NULL, ?, 'IMPORT', ?, NULL, ?, ?)", [
      campusId,
      TABLE[master],
      `${LABEL[master]} imported from the legacy system (${c.loaded} loaded, ${c.skipped} skipped, ${c.rejected} rejected)`,
      JSON.stringify({ total: c.total, loaded: c.loaded, skipped: c.skipped, rejected: c.rejected, rows: c.rows }),
    ]);
  };
  // One transaction around a whole master; an unexpected error rolls the master back and is rethrown.
  const inTransaction = async (work) => {
    if (apply) await conn.beginTransaction();
    try {
      await work();
      if (apply) await conn.commit();
    } catch (error) {
      if (apply) await conn.rollback();
      throw error;
    }
  };
  const pick = (master) => plans.filter((p) => p.master === master).slice(0, limit);
  const fatal = (master, p) => record(master, p, "rejected", p.fatal);

  if (masters.includes("leave_types")) {
    await inTransaction(async () => {
      const existing = (await conn.query(`SELECT id, code, name, legacy_id FROM leave_types WHERE campus_id = ?${lock}`, [campusId]))[0].map((r) => ({ ...r, id: Number(r.id), legacy_id: r.legacy_id === null ? null : Number(r.legacy_id) }));
      for (const p of pick("leave_types")) {
        if (p.fatal) {
          fatal("leave_types", p);
          continue;
        }
        const decision = decideLeaveType(p, existing);
        if (decision.action === "skip") {
          record("leave_types", { ...p, chamsId: decision.target?.id, code: decision.target?.code ?? p.code }, "skipped", decision.reason);
        } else if (decision.action === "stamp") {
          try {
            if (apply) await conn.execute("UPDATE leave_types SET legacy_id = ? WHERE id = ? AND legacy_id IS NULL", [p.legacyId, decision.target.id]);
            decision.target.legacy_id = p.legacyId;
            record("leave_types", { ...p, chamsId: decision.target.id, code: decision.target.code }, loadedWord, decision.reason, 1);
          } catch (error) {
            record("leave_types", p, "rejected", error?.code ?? "error"); // never the message: it can quote a value
          }
        } else {
          try {
            let id = -p.legacyId;
            if (apply) {
              [{ insertId: id }] = await conn.execute(
                "INSERT INTO leave_types (campus_id, code, name, is_paid, half_day_allowed, counts_for_weekly_off, gender_restriction, doctors_only, is_active, legacy_id) VALUES (?, ?, ?, ?, ?, 0, 'ANY', 0, 0, ?)",
                [campusId, p.code, p.name, p.isPaid, p.halfDayAllowed, p.legacyId],
              );
            }
            existing.push({ id: Number(id), code: p.code, name: p.name, legacy_id: p.legacyId });
            created.push({ legacy_id: p.legacyId, code: p.code });
            record("leave_types", { ...p, chamsId: apply ? Number(id) : "" }, loadedWord, decision.reason, 1);
          } catch (error) {
            record("leave_types", p, "rejected", error?.code ?? "error");
          }
        }
      }
      await auditRow("leave_types", counts.leave_types);
    });
  }

  // Shifts load before the matrix; the matrix needs every shift's CHAMS id, so the map is kept for the whole run.
  const shiftRows = (await conn.query("SELECT id, code, legacy_id FROM shifts WHERE campus_id = ?", [campusId]))[0];
  for (const r of shiftRows) if (r.legacy_id !== null) ctx.shiftIdByLegacy.set(Number(r.legacy_id), Number(r.id));
  if (masters.includes("shifts")) {
    await inTransaction(async () => {
      const rows = (await conn.query(`SELECT id, code, legacy_id FROM shifts WHERE campus_id = ?${lock}`, [campusId]))[0];
      const taken = new Set(rows.map((r) => String(r.code)));
      for (const p of pick("shifts")) {
        if (p.fatal) {
          fatal("shifts", p);
          continue;
        }
        if (ctx.shiftIdByLegacy.has(p.legacyId)) {
          record("shifts", { ...p, chamsId: ctx.shiftIdByLegacy.get(p.legacyId) > 0 ? ctx.shiftIdByLegacy.get(p.legacyId) : "" }, "skipped", "already_loaded");
          continue;
        }
        const chosen = chooseShiftCode(p, taken);
        if (!chosen) {
          record("shifts", p, "rejected", "code_taken");
          continue;
        }
        const row = {
          campus_id: campusId, code: chosen.code, name: p.name, kind: p.kind, start_time: p.startTime, end_time: p.endTime, crosses_midnight: p.crossesMidnight,
          break_start: p.breakStart, break_end: p.breakEnd, in_window_start: p.inWindowStart, in_window_end: p.inWindowEnd, out_window_start: p.outWindowStart,
          out_window_end: p.outWindowEnd, is_night_shift: p.isNightShift, is_active: p.isActive, legacy_id: p.legacyId,
        };
        try {
          let id = -p.legacyId;
          if (apply) [{ insertId: id }] = await conn.execute(`INSERT INTO shifts (${SHIFT_COLUMNS.join(", ")}) VALUES (${SHIFT_COLUMNS.map(() => "?").join(", ")})`, SHIFT_COLUMNS.map((c) => row[c] ?? null));
          taken.add(chosen.code);
          ctx.shiftIdByLegacy.set(p.legacyId, Number(id));
          record("shifts", { ...p, code: chosen.code, chamsId: apply ? Number(id) : "", issues: chosen.suffixed ? [...p.issues, { code: "code_suffixed" }] : p.issues }, loadedWord, chosen.suffixed ? "created_code_suffixed" : "created", 1);
        } catch (error) {
          record("shifts", p, "rejected", error?.code ?? "error");
        }
      }
      await auditRow("shifts", counts.shifts);
    });
  }

  if (masters.includes("holidays")) {
    await inTransaction(async () => {
      const rows = (await conn.query(`SELECT id, DATE_FORMAT(holiday_date, '%Y-%m-%d') AS day, name, legacy_id FROM holidays WHERE campus_id = ?${lock}`, [campusId]))[0];
      const byLegacy = new Map(rows.filter((r) => r.legacy_id !== null).map((r) => [Number(r.legacy_id), Number(r.id)]));
      const keys = new Set(rows.map((r) => `${r.day}|${String(r.name).toLowerCase()}`));
      for (const p of pick("holidays")) {
        if (p.fatal) {
          fatal("holidays", p);
          continue;
        }
        if (byLegacy.has(p.legacyId)) {
          record("holidays", { ...p, chamsId: byLegacy.get(p.legacyId) }, "skipped", "already_loaded");
          continue;
        }
        const key = `${p.date}|${p.name.toLowerCase()}`;
        if (keys.has(key)) {
          record("holidays", p, "skipped", "exists_same_date_name"); // a holiday typed in the app, or a legacy duplicate: never a second row, never changed
          continue;
        }
        try {
          let id = "";
          // No holiday_organizations row: an imported holiday applies to all institutions.
          if (apply) [{ insertId: id }] = await conn.execute("INSERT INTO holidays (campus_id, holiday_date, name, holiday_type, is_active, legacy_id) VALUES (?, ?, ?, ?, ?, ?)", [campusId, p.date, p.name, p.type, p.isActive, p.legacyId]);
          keys.add(key);
          byLegacy.set(p.legacyId, Number(id) || 0);
          record("holidays", { ...p, chamsId: id }, loadedWord, "created", 1);
        } catch (error) {
          record("holidays", p, "rejected", error?.code ?? "error");
        }
      }
      await auditRow("holidays", counts.holidays);
    });
  }

  if (masters.includes("department_shifts")) {
    // Resolve every legacy row to CHAMS departments first, then one transaction per department.
    const perDepartment = new Map(); // department id -> { shifts: Set<legacy shift id>, sources: [legacy slno], issues }
    const candidates = [];
    for (const p of pick("department_shifts")) {
      if (p.fatal) {
        fatal("department_shifts", p);
        continue;
      }
      const { ids } = resolveDepartments(p, departmentMap);
      if (!ids.length) {
        record("department_shifts", { ...p, detail: `dept ${p.deptLegacyId ?? 0} sect ${p.sectLegacyId ?? 0}` }, "skipped", "unmatched_department");
        continue;
      }
      candidates.push({ p, ids });
    }
    const allIds = [...new Set(candidates.flatMap((c) => c.ids))];
    const inCampus = new Set();
    for (const part of chunks(allIds)) {
      const [rows] = await conn.query("SELECT d.id FROM departments d JOIN organizations o ON o.id = d.organization_id WHERE o.campus_id = ? AND d.id IN (?)", [campusId, part]);
      for (const r of rows) inCampus.add(Number(r.id));
    }
    for (const { p, ids } of candidates) {
      const valid = ids.filter((id) => inCampus.has(id));
      if (!valid.length) {
        record("department_shifts", { ...p, detail: `dept ${p.deptLegacyId ?? 0} sect ${p.sectLegacyId ?? 0}` }, "skipped", "department_not_in_campus");
        continue;
      }
      for (const id of valid) {
        const entry = perDepartment.get(id) ?? perDepartment.set(id, { shifts: new Set(), sources: [], issues: [] }).get(id);
        for (const s of p.shiftLegacyIds) entry.shifts.add(s);
        entry.sources.push(p.legacyId);
        entry.issues.push(...p.issues);
      }
    }

    for (const [departmentId, entry] of [...perDepartment].sort((a, b) => a[0] - b[0])) {
      const unit = { legacyId: entry.sources.join(" "), chamsId: departmentId, issues: entry.issues };
      const shiftIds = [];
      for (const legacyShift of entry.shifts) {
        const id = ctx.shiftIdByLegacy.get(legacyShift);
        if (id === undefined) unit.issues = [...unit.issues, { code: "shift_not_loaded" }];
        else shiftIds.push(id);
      }
      if (!shiftIds.length) {
        record("department_shifts", unit, "skipped", "no_shift_loaded");
        continue;
      }
      if (apply) await conn.beginTransaction();
      try {
        const have = new Set();
        if (apply) for (const r of (await conn.query(`SELECT shift_id FROM department_shifts WHERE department_id = ?${lock}`, [departmentId]))[0]) have.add(Number(r.shift_id));
        const fresh = shiftIds.filter((id) => !have.has(id));
        if (!fresh.length) {
          if (apply) await conn.rollback();
          record("department_shifts", unit, "skipped", "already_mapped");
          continue;
        }
        if (apply) {
          for (const id of fresh) await conn.execute("INSERT INTO department_shifts (department_id, shift_id) VALUES (?, ?)", [departmentId, id]);
          await conn.commit();
        }
        record("department_shifts", unit, loadedWord, "mapped", fresh.length);
      } catch (error) {
        if (apply) await conn.rollback();
        record("department_shifts", unit, "rejected", error?.code ?? "error");
      }
    }
    await auditRow("department_shifts", counts.department_shifts);
  }

  return { counts, report, created };
}

export const balanced = (counts) => Object.values(counts).every((c) => c.total === c.loaded + c.skipped + c.rejected);
