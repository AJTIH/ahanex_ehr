import "server-only";
import { db } from "@/lib/db/mysql";

// SQL only. The ledger table is append-only: there is no UPDATE and no DELETE here (rule 7).
// Normalisation (binding, so the pure rules never see a JS Date or a decimal string): DATE columns are read as
// 'YYYY-MM-DD' text, `days` as INTEGER TENTHS, a missing credit_key as null; writes turn tenths back into '12.5'.
const DAY = (column) => `DATE_FORMAT(${column}, '%Y-%m-%d')`;
const TOKEN = "CONCAT(DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%s.'), LPAD(FLOOR(MICROSECOND(created_at) / 1000), 3, '0'), 'Z')";
const COLUMNS = `id, campus_id, employment_id, leave_type_id, ${DAY("cycle_start")} AS cycle_start, entry_kind, days,
       ${DAY("effective_on")} AS effective_on, credit_key, reverses_entry_id, leave_application_id, note, ${TOKEN} AS created_at, created_by`;

const PAGE_MAX = 500; // one page of the ledger screen
const ALL_LIMIT = 20000; // one employment's whole ledger (a few dozen rows per year); bounded all the same (rule 16)
const SUMS_MAX_IDS = 5000;
const OPENING_KEYS_MAX_IDS = 10000;

const toTenths = (days) => Math.round(Number(days) * 10);
const fromTenths = (tenths) => {
  if (!Number.isSafeInteger(tenths)) throw new Error("leave ledger: days must be an integer number of tenths");
  return (tenths / 10).toFixed(1);
};
const clamp = (value, max) => Math.min(Math.max(Math.trunc(Number(value)) || 0, 0), max);

function toRow(r) {
  return {
    id: Number(r.id),
    campusId: Number(r.campus_id),
    employmentId: Number(r.employment_id),
    leaveTypeId: Number(r.leave_type_id),
    cycleStart: r.cycle_start ?? null,
    entryKind: r.entry_kind,
    days: toTenths(r.days),
    effectiveOn: r.effective_on,
    creditKey: r.credit_key ?? null,
    reversesEntryId: r.reverses_entry_id == null ? null : Number(r.reverses_entry_id),
    leaveApplicationId: r.leave_application_id == null ? null : Number(r.leave_application_id),
    note: r.note ?? null,
    createdAt: r.created_at,
    createdBy: r.created_by == null ? null : Number(r.created_by),
  };
}

const INSERT_SQL = `INSERT INTO leave_balance_entries
  (campus_id, employment_id, leave_type_id, cycle_start, entry_kind, days, effective_on, credit_key, note, created_by, reverses_entry_id, leave_application_id)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

const insertParams = (e) => [
  e.campusId,
  e.employmentId,
  e.leaveTypeId,
  e.cycleStart ?? null,
  e.entryKind,
  fromTenths(e.days),
  e.effectiveOn,
  e.creditKey ?? null,
  e.note ?? null,
  e.createdBy ?? null,
  e.reversesEntryId ?? null,
  e.leaveApplicationId ?? null,
];

// entry: { campusId, employmentId, leaveTypeId, cycleStart, entryKind, days (signed tenths), effectiveOn, creditKey, note, createdBy, reversesEntryId?, leaveApplicationId? }.
// A duplicate (employment, leave type, kind, credit key) throws ER_DUP_ENTRY.
export async function insertEntry(entry, conn = db) {
  const [result] = await conn.execute(INSERT_SQL, insertParams(entry));
  return Number(result.insertId);
}

// The scheduled-credit insert: true when a row was written, false when the same key was already posted (a second HR user pressing
// Post at the same moment). Only ER_DUP_ENTRY is swallowed - INSERT IGNORE would also turn a CHECK / FK failure into a silent
// warning and lose the row. A duplicate-key error rolls back only that statement, so the caller's transaction carries on.
export async function insertEntryIgnoreDuplicate(entry, conn = db) {
  try {
    const [result] = await conn.execute(INSERT_SQL, insertParams(entry));
    return result.affectedRows === 1;
  } catch (error) {
    if (error?.code === "ER_DUP_ENTRY") return false;
    throw error;
  }
}

// One page of an employment's ledger, newest first (effective date, then id). limit/offset are integers the service has clamped.
export async function listForEmployment(employmentId, { leaveTypeId = null, limit = 200, offset = 0 } = {}, conn = db) {
  const type = leaveTypeId == null ? "" : "AND leave_type_id = ?";
  const params = leaveTypeId == null ? [employmentId] : [employmentId, leaveTypeId];
  const [rows] = await conn.execute(
    `SELECT ${COLUMNS} FROM leave_balance_entries WHERE employment_id = ? ${type}
      ORDER BY effective_on DESC, id DESC LIMIT ${clamp(limit, PAGE_MAX) || 1} OFFSET ${clamp(offset, 1_000_000)}`,
    params,
  );
  return rows.map(toRow);
}

export async function countForEmployment(employmentId, { leaveTypeId = null } = {}, conn = db) {
  const type = leaveTypeId == null ? "" : "AND leave_type_id = ?";
  const params = leaveTypeId == null ? [employmentId] : [employmentId, leaveTypeId];
  const [[row]] = await conn.execute(`SELECT COUNT(*) AS n FROM leave_balance_entries WHERE employment_id = ? ${type}`, params);
  return Number(row.n);
}

// Balance per employment and leave type, in integer tenths: Map<"employmentId:leaveTypeId", tenths>. Pairs with no rows are absent.
export async function sumsByType(employmentIds, conn = db) {
  const sums = new Map();
  if (!employmentIds || employmentIds.length === 0) return sums;
  if (employmentIds.length > SUMS_MAX_IDS) throw new Error("leave ledger: too many employments for one balance query");
  const [rows] = await conn.execute(
    `SELECT employment_id, leave_type_id, SUM(days) AS total FROM leave_balance_entries
      WHERE employment_id IN (${employmentIds.map(() => "?").join(", ")}) GROUP BY employment_id, leave_type_id`,
    employmentIds,
  );
  for (const r of rows) sums.set(`${Number(r.employment_id)}:${Number(r.leave_type_id)}`, toTenths(r.total));
  return sums;
}

// True when the campus has at least one scheduled-posting row (CREDIT, LAPSE or CARRY_FORWARD). Used to lock the policy
// settings the credit keys depend on (common year end, S2, S4) once anything has been posted.
export async function hasPostedCredits(campusId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT 1 AS found FROM leave_balance_entries
      WHERE campus_id = ? AND entry_kind IN ('CREDIT', 'LAPSE', 'CARRY_FORWARD') LIMIT 1`,
    [campusId],
  );
  return rows.length > 0;
}

// True when the leave type has any ledger row at all (of any kind). Used to lock the type's year basis.
export async function hasEntriesForLeaveType(leaveTypeId, conn = db) {
  const [rows] = await conn.execute("SELECT 1 AS found FROM leave_balance_entries WHERE leave_type_id = ? LIMIT 1", [leaveTypeId]);
  return rows.length > 0;
}

// The opening balances already recorded for some employments: Map "employmentId:leaveTypeId" -> days text with one decimal ("5.0").
// At most 10,000 employments (rule 16); no ids -> an empty map.
export async function listOpeningKeys(employmentIds, conn = db) {
  const ids = [...new Set((employmentIds ?? []).map(Number).filter((id) => Number.isInteger(id) && id > 0))].slice(0, OPENING_KEYS_MAX_IDS);
  if (ids.length === 0) return new Map();
  const [rows] = await conn.execute(
    `SELECT employment_id, leave_type_id, days FROM leave_balance_entries
      WHERE entry_kind = 'OPENING' AND credit_key = 'OPENING' AND employment_id IN (${ids.map(() => "?").join(",")})`,
    ids,
  );
  return new Map(rows.map((r) => [`${Number(r.employment_id)}:${Number(r.leave_type_id)}`, fromTenths(toTenths(r.days))]));
}

// The DEBIT and REVERSAL rows written for one leave application (oldest first): [{ id, leaveTypeId, entryKind, days (tenths), effectiveOn, cycleStart, reversesEntryId }].
export async function listForApplication(applicationId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT id, leave_type_id, entry_kind, days, ${DAY("effective_on")} AS effective_on, ${DAY("cycle_start")} AS cycle_start, reverses_entry_id
       FROM leave_balance_entries WHERE leave_application_id = ? ORDER BY id LIMIT 200`,
    [applicationId],
  );
  return rows.map((r) => ({
    id: Number(r.id),
    leaveTypeId: Number(r.leave_type_id),
    entryKind: r.entry_kind,
    days: toTenths(r.days),
    effectiveOn: r.effective_on,
    cycleStart: r.cycle_start ?? null,
    reversesEntryId: r.reverses_entry_id == null ? null : Number(r.reverses_entry_id),
  }));
}

// Every row of ONE employment, in the shape planPosting reads: { leaveTypeId, entryKind, creditKey, days (tenths), effectiveOn, cycleStart }.
export async function listAllForEmployment(employmentId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT leave_type_id, entry_kind, credit_key, days, ${DAY("effective_on")} AS effective_on, ${DAY("cycle_start")} AS cycle_start
       FROM leave_balance_entries WHERE employment_id = ? ORDER BY effective_on, id LIMIT ${ALL_LIMIT}`,
    [employmentId],
  );
  return rows.map((r) => ({
    leaveTypeId: Number(r.leave_type_id),
    entryKind: r.entry_kind,
    creditKey: r.credit_key ?? null,
    days: toTenths(r.days),
    effectiveOn: r.effective_on,
    cycleStart: r.cycle_start ?? null,
  }));
}
