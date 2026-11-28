import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { toCsv } from "@/features/hr-master/import/csv";
import { campusId, closePool, one } from "../../../../test-support/integration-db.js";

// scripts/hr-import/load-employees.mjs against the throwaway test database, reading SYNTHETIC plans from a temporary folder (no real
// data). Emp IDs and Emp Nos are far above anything the sequences issue.
const BASE = 4_000_000_000 + Math.floor(Math.random() * 100_000_000) * 10;
let CAMPUS;
let ORG_CODE;
let dir;
let ids;

const placement = { branch: "TSTB", deptId: 9001, sectId: 9002, desgId: 9003, institutionTypeId: null };
const term = (n, patch = {}) => ({ employeeNo: BASE + n, stage: "PERMANENT", termStart: "2024-01-01", termEnd: null, status: "ACTIVE", closedReason: null, previousIndex: null, placement, probation: null, ...patch });
const planOf = (n, patch = {}) => ({
  emId: 1_000_000 + n,
  issues: [],
  blocking: [],
  plan: {
    person: { fullName: `Import Test ${BASE}-${n}`, mobileNo: "9847012345", email: null },
    employment: { empId: BASE + n, startedOn: "2024-01-01", endedOn: null, endReason: null },
    terms: [term(n)],
    numbers: [{ legacyEmNo: BASE + n, termIndex: 0, evidence: "master" }],
    ...patch,
  },
});
const write = (entries, rehire = null) => {
  fs.mkdirSync(path.join(dir, "private"), { recursive: true });
  fs.writeFileSync(path.join(dir, "private", "employee-plans.jsonl"), `${entries.map((e) => JSON.stringify(e)).join("\n")}\n`, "utf8");
  if (rehire) fs.writeFileSync(path.join(dir, "private", "rehire-decisions.csv"), toCsv(rehire, ["group", "em_id", "em_no", "decision"]), "utf8");
};
const run = (...flags) => spawnSync(process.execPath, ["scripts/hr-import/load-employees.mjs", "--dir", dir, "--allow-foreign", ...flags], { env: process.env, encoding: "utf8" });
const count = async (table, where, params = [BASE, BASE + 1_000_000]) => Number((await db.query(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`, params))[0][0].n);
const employmentsCount = () => count("employments", "emp_id >= ? AND emp_id < ?");

beforeAll(async () => {
  CAMPUS = await campusId();
  const org = await one("SELECT id, code FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS]);
  ORG_CODE = org.code;
  const [[dept]] = await db.query("SELECT id FROM departments WHERE organization_id = ? AND is_active = 1 ORDER BY id LIMIT 1", [org.id]);
  const [[sect]] = await db.query("SELECT id FROM departments WHERE organization_id = ? AND is_active = 1 ORDER BY id DESC LIMIT 1", [org.id]);
  const [[desg]] = await db.query("SELECT id FROM designations WHERE organization_id = ? AND is_active = 1 ORDER BY id LIMIT 1", [org.id]);
  ids = { dept: Number(dept.id), sect: Number(sect.id), desg: Number(desg.id) };
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "hr-employees-"));
  fs.writeFileSync(path.join(dir, "org-map.csv"), toCsv([{ branch: "TSTB", organization_code: ORG_CODE }], ["branch", "organization_code"]), "utf8");
  fs.writeFileSync(
    path.join(dir, "structure-map.csv"),
    toCsv(
      [
        { legacy_kind: "department", legacy_id: 9001, organization_code: ORG_CODE, chams_id: ids.dept },
        { legacy_kind: "section", legacy_id: 9002, organization_code: ORG_CODE, chams_id: ids.sect },
        { legacy_kind: "designation", legacy_id: 9003, organization_code: ORG_CODE, chams_id: ids.desg },
      ],
      ["legacy_kind", "legacy_id", "organization_code", "chams_id"],
    ),
    "utf8",
  );
});
afterAll(async () => {
  fs.rmSync(dir, { recursive: true, force: true });
  await closePool();
});

describe("scripts/hr-import/load-employees.mjs on MySQL", () => {
  it("a dry run writes nothing and says what it would load", async () => {
    write(Array.from({ length: 10 }, (_, i) => planOf(i + 1)));
    const result = run("--dry-run");
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("10 to load");
    expect(await employmentsCount()).toBe(0);
  });

  it("applies 40 people (single-term, renewed, left), keeps the legacy numbers, and reconciles", async () => {
    const entries = Array.from({ length: 40 }, (_, i) => planOf(i + 1));
    entries[0].plan.terms = [term(1, { stage: "CONTRACT", termEnd: "2024-12-31", status: "CLOSED", closedReason: "RENEWED" }), term(1001, { stage: "CONTRACT", termStart: "2025-01-01", previousIndex: 0 })];
    entries[0].plan.numbers = [{ legacyEmNo: BASE + 1, termIndex: 0, evidence: "contract" }, { legacyEmNo: BASE + 1001, termIndex: 1, evidence: "master" }];
    entries[1].plan.employment = { empId: BASE + 2, startedOn: "2020-01-01", endedOn: "2025-03-31", endReason: "RESIGNED" };
    entries[1].plan.terms = [term(2, { termStart: "2020-01-01", termEnd: "2025-03-31", status: "LEFT" })];
    entries[2].plan.terms = [term(3, { stage: "CONTRACT", termStart: "2026-10-01", termEnd: "2027-09-30", probation: { startedOn: "2026-10-01", confirmedOn: null } })];
    write(entries);
    const result = run("--apply");
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).not.toContain("DOES NOT BALANCE");
    expect(result.stdout).toContain("in 40 = 40 loaded");
    expect(await employmentsCount()).toBe(40);

    const [[row]] = await db.query("SELECT e.employee_no, e.status, e.closed_reason, m.emp_id FROM employees e JOIN employments m ON m.id = e.employment_id WHERE e.employee_no = ?", [BASE + 1]);
    expect(row).toMatchObject({ employee_no: BASE + 1, status: "CLOSED", closed_reason: "RENEWED", emp_id: BASE + 1 });
    const [[left]] = await db.query("SELECT m.ended_on IS NOT NULL AS ended, m.end_reason, e.status FROM employments m JOIN employees e ON e.employment_id = m.id WHERE m.emp_id = ?", [BASE + 2]);
    expect(left).toMatchObject({ end_reason: "RESIGNED", status: "LEFT" });
    expect(await count("employee_probations", "employee_id IN (SELECT id FROM employees WHERE employee_no >= ? AND employee_no < ?)")).toBe(1);
    const [[map]] = await db.query("SELECT COUNT(*) AS n, SUM(employee_id IS NULL) AS unplaced FROM legacy_employee_numbers WHERE legacy_em_no >= ? AND legacy_em_no < ?", [BASE, BASE + 1_000_000]);
    expect(Number(map.n)).toBe(41);
    expect(Number(map.unplaced)).toBe(0);
    const [[active]] = await db.query("SELECT COUNT(*) AS n FROM (SELECT employment_id FROM employees WHERE employee_no >= ? AND employee_no < ? AND status = 'ACTIVE' GROUP BY employment_id HAVING COUNT(*) > 1) x", [BASE, BASE + 1_000_000]);
    expect(Number(active.n)).toBe(0);
  });

  it("a second apply changes nothing and still reconciles (repeatable)", async () => {
    const result = run("--apply");
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("0 loaded + 40 skipped");
    expect(await employmentsCount()).toBe(40);
  });

  it("leaves both sequences at or above the highest legacy number, so the next issued number is new", async () => {
    for (const [type, column, table] of [["EMP_ID", "emp_id", "employments"], ["EMPLOYEE", "employee_no", "employees"]]) {
      const [[seq]] = await db.query("SELECT last_number FROM document_sequences WHERE campus_id = ? AND document_type = ? AND sequence_year = 0", [CAMPUS, type]);
      const [[max]] = await db.query(`SELECT MAX(${column}) AS n FROM ${table} WHERE campus_id = ?`, [CAMPUS]);
      expect(Number(seq.last_number)).toBeGreaterThanOrEqual(Number(max.n));
    }
  });

  it("a person that fails halfway leaves nothing behind, the run goes on, and a re-run loads them once fixed (Review Focus 1)", async () => {
    const good = planOf(50);
    const bad = planOf(51);
    bad.plan.terms[0].closedReason = "NOT_A_REAL_REASON";
    bad.plan.terms[0].status = "CLOSED";
    write([bad, good]);
    const first = run("--apply");
    expect(first.status, first.stderr).toBe(0);
    expect(first.stdout).toContain("1 loaded");
    expect(first.stdout).toContain("1 failed");
    expect(await count("employments", `emp_id = ${BASE + 51}`, [])).toBe(0);
    expect(await count("persons", "full_name = 'Import Test " + BASE + "-51'", [])).toBe(0);
    expect(await count("legacy_employee_numbers", "legacy_em_no = " + (BASE + 51) + "", [])).toBe(0);
    bad.plan.terms[0].closedReason = "RENEWED";
    write([bad, good]);
    const second = run("--apply");
    expect(second.stdout).toContain("1 loaded");
    expect(await count("employments", "emp_id = " + (BASE + 51) + "", [])).toBe(1);
  });

  it("refuses a number that already belongs to another person, a blocked person and an unmapped branch (Review Focus 2)", async () => {
    const clash = planOf(60);
    clash.plan.terms[0].employeeNo = BASE + 1; // already used by person 1
    const blocked = planOf(61);
    blocked.blocking = ["overlap_over_31_days"];
    const unmapped = planOf(62);
    unmapped.plan.terms[0].placement = { ...placement, branch: "NOWHERE" };
    write([clash, blocked, unmapped]);
    const result = run("--apply");
    expect(result.stdout).toContain("2 conflicts");
    expect(result.stdout).toContain("1 blocked");
    expect(await count("employments", "emp_id IN (" + [60, 61, 62].map((n) => BASE + n).join(",") + ")", [])).toBe(0);
  });

  it("merges a rehire group only on HR's 'same person', and refuses a pair whose employments overlap (Review Focus 3)", async () => {
    const a = planOf(70);
    a.plan.employment = { empId: BASE + 70, startedOn: "2020-01-01", endedOn: "2021-12-31", endReason: "RESIGNED" };
    a.plan.terms = [term(70, { termStart: "2020-01-01", termEnd: "2021-12-31", status: "LEFT" })];
    const b = planOf(71);
    b.plan.employment = { empId: BASE + 71, startedOn: "2023-01-01", endedOn: null, endReason: null };
    b.plan.terms = [term(71, { termStart: "2023-01-01" })];
    b.plan.person.fullName = a.plan.person.fullName;
    const twinA = planOf(72);
    const twinB = planOf(73);
    write([a, b, twinA, twinB], [
      { group: 1, em_id: a.emId, em_no: BASE + 70, decision: "same person" }, { group: 1, em_id: b.emId, em_no: BASE + 71, decision: "same person" },
      { group: 2, em_id: twinA.emId, em_no: BASE + 72, decision: "different people" }, { group: 2, em_id: twinB.emId, em_no: BASE + 73, decision: "different people" },
    ]);
    expect(run("--apply").status).toBe(0);
    const [[shared]] = await db.query("SELECT COUNT(DISTINCT person_id) AS people, COUNT(*) AS employments FROM employments WHERE emp_id IN (?, ?)", [BASE + 70, BASE + 71]);
    expect(Number(shared.people)).toBe(1);
    expect(Number(shared.employments)).toBe(2);
    const [[twins]] = await db.query("SELECT COUNT(DISTINCT person_id) AS people FROM employments WHERE emp_id IN (?, ?)", [BASE + 72, BASE + 73]);
    expect(Number(twins.people)).toBe(2);

    const c = planOf(80);
    c.plan.employment = { empId: BASE + 80, startedOn: "2020-01-01", endedOn: "2022-06-30", endReason: "RESIGNED" };
    c.plan.terms = [term(80, { termStart: "2020-01-01", termEnd: "2022-06-30", status: "LEFT" })];
    const d = planOf(81);
    d.plan.employment = { empId: BASE + 81, startedOn: "2021-06-01", endedOn: null, endReason: null };
    d.plan.terms = [term(81, { termStart: "2021-06-01" })];
    write([c, d], [{ group: 5, em_id: c.emId, em_no: BASE + 80, decision: "same person" }, { group: 5, em_id: d.emId, em_no: BASE + 81, decision: "same person" }]);
    const overlap = run("--apply");
    expect(overlap.stdout).toContain("2 conflicts");
    expect(await count("employments", "emp_id IN (" + [80, 81].map((n) => BASE + n).join(",") + ")", [])).toBe(0);
  });

  it("joins a later member of a 'same person' group to the person loaded in an earlier run", async () => {
    const a = planOf(90);
    a.plan.employment = { empId: BASE + 90, startedOn: "2018-01-01", endedOn: "2019-12-31", endReason: "RESIGNED" };
    a.plan.terms = [term(90, { termStart: "2018-01-01", termEnd: "2019-12-31", status: "LEFT" })];
    const b = planOf(91);
    b.plan.employment = { empId: BASE + 91, startedOn: "2022-01-01", endedOn: null, endReason: null };
    b.plan.terms = [term(91, { termStart: "2022-01-01" })];
    write([a, b], [
      { group: 9, em_id: a.emId, em_no: BASE + 90, decision: "same person" },
      { group: 9, em_id: b.emId, em_no: BASE + 91, decision: "same person" },
    ]);
    expect(run("--apply", "--em-id", String(a.emId)).status).toBe(0);
    expect(run("--apply", "--em-id", String(b.emId)).status).toBe(0);
    const [[r]] = await db.query("SELECT COUNT(DISTINCT person_id) AS people, COUNT(*) AS employments FROM employments WHERE emp_id IN (?, ?)", [BASE + 90, BASE + 91]);
    expect(Number(r.people)).toBe(1);
    expect(Number(r.employments)).toBe(2);
  });

  it("writes no personal data into the audit events (Review Focus 5)", async () => {
    const [rows] = await db.query("SELECT summary, new_values FROM audit_events WHERE event_type = 'IMPORT' AND entity_type = 'employees' AND campus_id = ?", [CAMPUS]);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(`${row.summary} ${JSON.stringify(row.new_values)}`).not.toContain("Import Test");
    }
  });
});
