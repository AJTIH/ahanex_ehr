// The starting seniority levels: a name and a rank (higher = more senior; steps of 10 so a level can be inserted between two
// others). Loaded by database/seed.js for a fresh database; migration 0046 inserts the same rows for the campuses that already
// exist. Idempotent: a level that exists (same name or same rank) is left as it is, so an edit made on the Seniority levels screen
// is never overwritten by a later seed run.

// [name, rank]
export const SENIORITY_LEVELS = [
  ["Staff", 10],
  ["Senior staff", 20],
  ["Supervisor", 30],
  ["Assistant Manager", 40],
  ["Manager", 50],
  ["Senior Manager", 60],
  ["Head", 70],
];

export async function seedSeniorityLevels(conn, campusId) {
  for (const row of SENIORITY_LEVELS) {
    await conn.execute("INSERT IGNORE INTO seniority_levels (campus_id, name, level_rank) VALUES (?, ?, ?)", [campusId, ...row]);
  }
}
