import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db/mysql";
import * as verificationRepository from "@/features/profile/verification/repositories/verificationRepository";
import { actorFor } from "../../../../test-support/integration-actor.js";
import { createTestEmployee } from "../../../../test-support/employees.js";
import { campusId, closePool, createUserWithRole, one, unique } from "../../../../test-support/integration-db.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));

const { verificationService } = await import("@/features/profile/verification/services/verificationService");

// The "Profile verification pending" chip of the profile page: which level is still to be verified, against a real MySQL and a real actor.
let CAMPUS;
let ORG;
let admin;
let verifier;

async function newEmployee(label) {
  const personId = (await db.execute("INSERT INTO persons (campus_id, full_name) VALUES (?, ?)", [CAMPUS, unique(label)]))[0].insertId;
  const employeeId = await createTestEmployee({ campusId: CAMPUS, personId, organizationId: ORG });
  return { employeeId, term: { employee_id: employeeId, status: "ACTIVE", organization_id: ORG, department_id: null } };
}
const verify = (employeeId, level) => verificationRepository.insert({ campusId: CAMPUS, employeeId, level, percent: 100, verifiedBy: verifier }, db);

beforeAll(async () => {
  CAMPUS = await campusId();
  ORG = Number((await one("SELECT id FROM organizations WHERE campus_id = ? ORDER BY id LIMIT 1", [CAMPUS])).id);
  verifier = await createUserWithRole({ roleCode: "SUPER_ADMIN", campus: CAMPUS });
  admin = await actorFor(verifier, CAMPUS);
});
afterAll(closePool);

describe("verificationService.pendingFor", () => {
  it("walks Level 1, then Level 2, then nothing, as the levels are verified", async () => {
    const { employeeId, term } = await newEmployee("Walk");
    expect(await verificationService.pendingFor(admin, term)).toEqual({ level: 1 });
    await verify(employeeId, 1);
    expect(await verificationService.pendingFor(admin, term)).toEqual({ level: 2 });
    await verify(employeeId, 2);
    expect(await verificationService.pendingFor(admin, term)).toBeNull();
  });

  it("only looks at the employee it is asked about", async () => {
    const done = await newEmployee("Done");
    const other = await newEmployee("Other");
    await verify(done.employeeId, 1);
    await verify(done.employeeId, 2);
    expect(await verificationService.pendingFor(admin, done.term)).toBeNull();
    expect(await verificationService.pendingFor(admin, other.term)).toEqual({ level: 1 });
  });

  it("says nothing for a term that is not the current one", async () => {
    const { term } = await newEmployee("Closed");
    expect(await verificationService.pendingFor(admin, { ...term, status: "CLOSED" })).toBeNull();
    expect(await verificationService.pendingFor(admin, { ...term, status: "LEFT" })).toBeNull();
  });

  it("is refused for a login without the verification View right", async () => {
    const { term } = await newEmployee("Refused");
    const nobodyId = (await db.execute("INSERT INTO users (username, display_name, password_hash, status) VALUES (?, 'None', 'x', 'ACTIVE')", [unique("it_none").toLowerCase()]))[0].insertId;
    const nobody = await actorFor(nobodyId, CAMPUS);
    await expect(verificationService.pendingFor(nobody, term)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
