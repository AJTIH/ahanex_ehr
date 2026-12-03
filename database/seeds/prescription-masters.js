// The starting dosages and frequencies for prescriptions. Loaded by database/seed.js; idempotent: a row whose code or name already exists for
// the campus is left as it is.

// [code, name]
export const DOSAGES = [
  ["D250MG", "250 mg"],
  ["D500MG", "500 mg"],
  ["D650MG", "650 mg"],
  ["D1TAB", "1 tablet"],
  ["D2TAB", "2 tablets"],
  ["D5ML", "5 ml"],
  ["D10ML", "10 ml"],
  ["D1AMP", "1 ampoule"],
];

// [code, name, quantity per day] (null = not counted)
export const FREQUENCIES = [
  ["OD", "1-0-0 (once a day)", 1],
  ["BD", "1-0-1 (twice a day)", 2],
  ["TDS", "1-1-1 (three times a day)", 3],
  ["QID", "Four times a day", 4],
  ["HS", "At bedtime", 1],
  ["SOS", "SOS (only if needed)", null],
  ["STAT", "Immediately (once)", null],
  ["ALT", "Alternate days", 1],
];

export async function seedPrescriptionMasters(conn, campusId) {
  for (const [code, name] of DOSAGES) await conn.execute("INSERT IGNORE INTO dosages (campus_id, code, name) VALUES (?, ?, ?)", [campusId, code, name]);
  for (const [code, name, perDay] of FREQUENCIES) await conn.execute("INSERT IGNORE INTO frequencies (campus_id, code, name, qty_per_day) VALUES (?, ?, ?, ?)", [campusId, code, name, perDay]);
}
