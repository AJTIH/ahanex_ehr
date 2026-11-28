// The nine pay heads InteliQo uses today (medi_hrm.hrm_earning_deduction, read-only look on 2026-11-25), under the three earn types of migration 0072.
// Loaded by database/seed.js after the earn types. Idempotent: a head that exists (same name, or the same legacy id) is left as it is, so an edit made on the
// Pay heads screen is never overwritten by a later seed run.
//
// The four legacy flags map one to one: include_pf -> in_pf_wages, include_esi -> in_esi_wages, include_lwf -> in_lwf_base, include_protax -> in_pt_base.
// The other tags (TDS, bonus, gratuity) have no legacy source and stay 0 until HR confirms them on the Pay heads screen. Counts-as-wages (Code on Wages s.2(y):
// basic, dearness allowance) is set for "Basic + DA" only, which is wages by its own definition. Every head is FIXED: each one is a standing amount in InteliQo.
// Names are written in normal case (InteliQo stores them in capitals).

// [legacy earnded_id, name, earn type, PF, ESI, LWF, Profession Tax, counts as wages]
export const PAY_HEADS = [
  [5, "Basic + DA", "Fixed wages", 1, 1, 0, 0, 1],
  [2, "House rent allowance (HRA)", "Earnings", 0, 1, 0, 0, 0],
  [1, "Refreshment allowance", "Earnings", 0, 0, 0, 0, 0],
  [4, "Travelling allowance (TA)", "Earnings", 0, 0, 0, 0, 0],
  [6, "Fixed OT", "Earnings", 0, 1, 0, 0, 0],
  [9, "Stipend", "Earnings", 0, 0, 0, 0, 0],
  [3, "Others", "Earnings", 0, 1, 0, 0, 0],
  [8, "Apprenticeship deduction", "Deductions", 0, 0, 0, 0, 0],
  [10, "Hostel fee", "Deductions", 0, 0, 0, 0, 0],
];

// The employee share of the four statutory schemes, as Deduction heads (owner request 2026-11-25: enter and show these amounts on the Wages screen). They are not
// from InteliQo (no legacy id) and carry no treatment tag. Until the payroll slice computes them, HR enters the monthly amount as an ordinary pay line.
// [name, earn type]
export const STATUTORY_HEADS = [
  ["Provident Fund (employee)", "Deductions"],
  ["ESI (employee)", "Deductions"],
  ["NPS (employee)", "Deductions"],
  ["Labour Welfare Fund (employee)", "Deductions"],
];

export async function seedPayHeads(conn, campusId) {
  for (const [name, earnType] of STATUTORY_HEADS) {
    const [[type]] = await conn.execute("SELECT id FROM earn_types WHERE campus_id = ? AND name = ? LIMIT 1", [campusId, earnType]);
    if (!type) continue;
    await conn.execute("INSERT IGNORE INTO pay_heads (campus_id, earn_type_id, name, nature) VALUES (?, ?, ?, 'FIXED')", [campusId, type.id, name]);
  }
  for (const [legacyId, name, earnType, pf, esi, lwf, professionTax, codeWage] of PAY_HEADS) {
    const [[type]] = await conn.execute("SELECT id FROM earn_types WHERE campus_id = ? AND name = ? LIMIT 1", [campusId, earnType]);
    if (!type) continue; // the earn types are seeded just before; a campus that renamed one gets the head when it is added by hand
    await conn.execute(
      `INSERT IGNORE INTO pay_heads (campus_id, earn_type_id, name, nature, is_code_wage, in_pf_wages, in_esi_wages, in_pt_base, in_lwf_base, legacy_id)
       VALUES (?, ?, ?, 'FIXED', ?, ?, ?, ?, ?, ?)`,
      [campusId, type.id, name, codeWage, pf, esi, professionTax, lwf, legacyId],
    );
  }
}
