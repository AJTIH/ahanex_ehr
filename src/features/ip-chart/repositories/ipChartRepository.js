import "server-only";
import { db } from "@/lib/db/mysql";
import { snake } from "@/features/ip-chart/constants/chart-sections";

// SQL only, for every section of the clinical chart. The table and the columns come from the section list (constants), never from a request; the values
// are always bound. Entries are append-only; a closable entry (diet order, care-plan item) is closed with one update. Lists are bounded (rule 16).
const LIST_LIMIT = 200;

const isoTime = (v) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
const isoDate = (v) => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));

function readField(f, value) {
  if (value == null) return null;
  if (f.type === "integer" || f.type === "decimal") return Number(value);
  if (f.type === "boolean") return Boolean(Number(value));
  if (f.type === "date") return isoDate(value);
  return value;
}

export async function insertEntry(section, d, conn = db) {
  const names = ["campus_id", "admission_id", "recorded_at", "created_by"];
  const values = [d.campusId, d.admissionId, d.recordedAt, d.createdBy];
  if (section.doctor) {
    names.push("doctor_id");
    values.push(d.doctorId);
  }
  for (const f of section.fields) {
    names.push(snake(f.name));
    const v = d.values[f.name];
    values.push(f.type === "boolean" ? (v ? 1 : 0) : (v ?? null));
  }
  for (const f of section.derived ?? []) {
    names.push(snake(f.name));
    values.push(d.derived[f.name]);
  }
  const [result] = await conn.execute(`INSERT INTO ${section.table} (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`, values);
  return Number(result.insertId);
}

// The entries of an admission, newest first, each with who wrote it (and the doctor of a round, and who closed it).
export async function listEntries(section, admissionId, conn = db) {
  const cols = [...section.fields, ...(section.derived ?? [])].map((f) => `t.${snake(f.name)}`).join(", ");
  const extra = `${section.doctor ? ", t.doctor_id, d.full_name AS doctor_name" : ""}${section.closable ? ", t.closed_at, t.close_note, cu.display_name AS closed_by_name" : ""}`;
  const joins = `${section.doctor ? " LEFT JOIN doctors d ON d.id = t.doctor_id" : ""}${section.closable ? " LEFT JOIN users cu ON cu.id = t.closed_by" : ""}`;
  const [rows] = await conn.execute(
    `SELECT t.id, t.recorded_at, u.display_name AS by_name, ${cols}${extra}
       FROM ${section.table} t JOIN users u ON u.id = t.created_by${joins}
      WHERE t.admission_id = ? ORDER BY t.recorded_at DESC, t.id DESC LIMIT ${LIST_LIMIT}`,
    [admissionId],
  );
  return rows.map((r) => {
    const out = { id: Number(r.id), recordedAt: isoTime(r.recorded_at), byName: r.by_name };
    for (const f of section.fields) out[f.name] = readField(f, r[snake(f.name)]);
    for (const f of section.derived ?? []) out[f.name] = r[snake(f.name)];
    if (section.doctor) {
      out.doctorId = r.doctor_id == null ? null : Number(r.doctor_id);
      out.doctorName = r.doctor_name ?? null;
    }
    if (section.closable) {
      out.closedAt = isoTime(r.closed_at);
      out.closeNote = r.close_note ?? null;
      out.closedByName = r.closed_by_name ?? null;
    }
    return out;
  });
}

// Closes one entry of a closable section. False = it is not this admission's, or it was closed already.
export async function closeEntry(section, { admissionId, id, userId, note }, conn = db) {
  const [result] = await conn.execute(
    `UPDATE ${section.table} SET closed_at = UTC_TIMESTAMP(3), closed_by = ?, close_note = ? WHERE id = ? AND admission_id = ? AND closed_at IS NULL`,
    [userId, note, id, admissionId],
  );
  return result.affectedRows === 1;
}
