// Reconciliation of the employee import: what the plans say should be in CHAMS against what is there. Pure: no I/O.

// expected / actual: { employments, activeTerms, endedEmployments, byOrg: { TMH: n, ... } } counted the same way on both sides.
// problems (target side only): counts of things that must be zero.
export function compareCounts(expected, actual, problems, sequences, maxima) {
  const lines = [];
  const check = (name, ok, detail) => lines.push({ check: name, ok, detail });
  check("employments = people loaded", expected.employments === actual.employments, `expected ${expected.employments}, found ${actual.employments}`);
  check("active terms = active people", expected.activeTerms === actual.activeTerms, `expected ${expected.activeTerms}, found ${actual.activeTerms}`);
  check("ended employments = people who left", expected.endedEmployments === actual.endedEmployments, `expected ${expected.endedEmployments}, found ${actual.endedEmployments}`);
  const orgs = new Set([...Object.keys(expected.byOrg), ...Object.keys(actual.byOrg)]);
  for (const org of [...orgs].sort()) check(`people in ${org}`, (expected.byOrg[org] ?? 0) === (actual.byOrg[org] ?? 0), `expected ${expected.byOrg[org] ?? 0}, found ${actual.byOrg[org] ?? 0}`);
  for (const [name, count] of Object.entries(problems)) check(`no ${name}`, Number(count) === 0, `${count} found`);
  check("Emp ID sequence at or above the highest Emp ID", Number(sequences.empId) >= Number(maxima.empId), `sequence ${sequences.empId}, highest ${maxima.empId}`);
  check("Emp No sequence at or above the highest Emp No", Number(sequences.employeeNo) >= Number(maxima.employeeNo), `sequence ${sequences.employeeNo}, highest ${maxima.employeeNo}`);
  return { ok: lines.every((l) => l.ok), lines };
}

// Field-by-field equality of one person: the plan against the rows found in CHAMS. Returns the names of the fields that differ.
export function comparePlanToRows(plan, actual) {
  const differs = [];
  const eq = (name, a, b) => String(a ?? "") === String(b ?? "") || differs.push(name);
  eq("fullName", plan.person.fullName, actual.person.fullName);
  eq("mobileNo", plan.person.mobileNo, actual.person.mobileNo);
  eq("email", plan.person.email, actual.person.email);
  eq("empId", plan.employment.empId, actual.employment.empId);
  eq("startedOn", plan.employment.startedOn, actual.employment.startedOn);
  eq("endedOn", plan.employment.endedOn, actual.employment.endedOn);
  eq("endReason", plan.employment.endReason, actual.employment.endReason);
  if (plan.terms.length !== actual.terms.length) differs.push("termCount");
  else {
    const byNo = new Map(actual.terms.map((t) => [Number(t.employeeNo), t]));
    for (const t of plan.terms) {
      const found = byNo.get(Number(t.employeeNo));
      if (!found) { differs.push("employeeNo"); continue; }
      eq("status", t.status, found.status);
      eq("termStart", t.termStart, found.termStart);
      eq("termEnd", t.termEnd, found.termEnd);
      eq("stage", t.stage, found.stage);
    }
  }
  return [...new Set(differs)];
}

// A small repeatable sample: the same seed gives the same people. Mulberry32, no dependency.
export function sampleIds(ids, count, seed = 20261121) {
  let a = seed >>> 0;
  const random = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pool = [...ids];
  const target = Math.min(count, pool.length);
  const picked = [];
  while (picked.length < target) picked.push(pool.splice(Math.floor(random() * pool.length), 1)[0]);
  return picked;
}
