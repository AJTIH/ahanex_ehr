import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/profile/repositories/profileRepository", () => ({
  getPerson: vi.fn(),
  getCurrentTerm: vi.fn(),
  getPersonIdOfEmployee: vi.fn(),
}));

const repo = await import("@/features/profile/repositories/profileRepository");
const { requireProfileAccess } = await import("@/features/profile/services/profileAccess");

const person = (patch = {}) => ({ id: 70, campus_id: 1, full_name: "Asha Nair", mobile_no: null, email: null, ...patch });
// The person's current term: organization 3, department 30.
const term = (patch = {}) => ({ employee_id: 41, employee_no: 7000000001, emp_id: 17000000001, status: "ACTIVE", organization_id: 3, organization_name: "Hospital", department_id: 30, department_name: "Lab", designation_id: 5, designation_name: "Technician", term_start: "2026-01-05", term_end: null, ...patch });

const VIEW = "HR.PROFILE.VIEW";
const EDIT = "HR.PROFILE.EDIT";
const campusWide = (...codes) => makeActor({ permissions: codes });
const scopedTo = (code, grant, extra = {}) => makeActor({ permissions: [], scoped: { [code]: grant, ...extra } });
const open = (actor, right = VIEW, id = 70) => requireProfileAccess(actor, id, right);

beforeEach(() => {
  vi.clearAllMocks();
  repo.getPerson.mockResolvedValue(person());
  repo.getCurrentTerm.mockResolvedValue(term());
});

authorizationCases({
  name: "requireProfileAccess (person 70, term in organization 3 / department 30)",
  right: VIEW,
  call: (actor) => requireProfileAccess(actor, 70, VIEW),
  untouched: () => expect(repo.getPerson).not.toHaveBeenCalled(),
  scoped: { allowed: { organizationIds: [3] }, notAllowed: { organizationIds: [9] } },
});

authorizationCases({
  name: "requireProfileAccess for EDIT",
  right: EDIT,
  call: (actor) => requireProfileAccess(actor, 70, EDIT),
  untouched: () => expect(repo.getPerson).not.toHaveBeenCalled(),
  scoped: { allowed: { departmentIds: [30] }, notAllowed: { departmentIds: [31] } },
});

describe("requireProfileAccess: the scope of a person is the CURRENT term", () => {
  it("lets a campus-wide user open anyone, including a person with no employment", async () => {
    repo.getCurrentTerm.mockResolvedValue(null);
    const result = await open(campusWide(VIEW));
    expect(result.term).toBeNull();
    expect(result.person.id).toBe(70);
  });

  it("lets HR of organization A open a person whose term is in A", async () => {
    const result = await open(scopedTo(VIEW, { organizationIds: [3] }));
    expect(result.term.employee_id).toBe(41);
  });

  it("refuses HR of organization A for a person whose term is in organization B", async () => {
    repo.getCurrentTerm.mockResolvedValue(term({ organization_id: 4, department_id: 40 }));
    await expect(open(scopedTo(VIEW, { organizationIds: [3] }))).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
  });

  it("lets a user scoped to organization B, and a campus-wide user, open that person", async () => {
    repo.getCurrentTerm.mockResolvedValue(term({ organization_id: 4, department_id: 40 }));
    await expect(open(scopedTo(VIEW, { organizationIds: [4] }))).resolves.toBeTruthy();
    await expect(open(campusWide(VIEW))).resolves.toBeTruthy();
  });

  it("lets a department-scoped user open a person of that department only", async () => {
    await expect(open(scopedTo(VIEW, { departmentIds: [30] }))).resolves.toBeTruthy();
    await expect(open(scopedTo(VIEW, { departmentIds: [31] }))).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("refuses a scoped user for a person with no employment", async () => {
    repo.getCurrentTerm.mockResolvedValue(null);
    await expect(open(scopedTo(VIEW, { organizationIds: [3] }))).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(open(scopedTo(VIEW, { departmentIds: [30] }))).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("follows the last term for a person who LEFT", async () => {
    repo.getCurrentTerm.mockResolvedValue(term({ status: "LEFT", organization_id: 4, department_id: 40 }));
    await expect(open(scopedTo(VIEW, { organizationIds: [4] }))).resolves.toBeTruthy();
    await expect(open(scopedTo(VIEW, { organizationIds: [3] }))).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("covers a term with no placement only through its organization", async () => {
    repo.getCurrentTerm.mockResolvedValue(term({ department_id: null, department_name: null }));
    await expect(open(scopedTo(VIEW, { departmentIds: [30] }))).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(open(scopedTo(VIEW, { organizationIds: [3] }))).resolves.toBeTruthy();
  });

  it("never lets a SELF-only right open someone else's profile", async () => {
    await expect(open(scopedTo(VIEW, { self: true }))).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("asks the repository for the term of the same person", async () => {
    await open(campusWide(VIEW));
    expect(repo.getCurrentTerm).toHaveBeenCalledWith(70, undefined);
  });
});

describe("requireProfileAccess: the person", () => {
  it("is not found when the person does not exist", async () => {
    repo.getPerson.mockResolvedValue(null);
    await expect(open(campusWide(VIEW))).rejects.toMatchObject({ code: "PERSON_NOT_FOUND", status: 404 });
  });

  it("is not found when the person belongs to another campus, even for a campus-wide user", async () => {
    repo.getPerson.mockResolvedValue(person({ campus_id: 2 }));
    await expect(open(campusWide(VIEW))).rejects.toMatchObject({ code: "PERSON_NOT_FOUND", status: 404 });
    await expect(open(scopedTo(VIEW, { organizationIds: [3] }))).rejects.toMatchObject({ code: "PERSON_NOT_FOUND" });
    expect(repo.getCurrentTerm).not.toHaveBeenCalled();
  });

  it("passes the transaction connection to the repository", async () => {
    const conn = { tx: true };
    await requireProfileAccess(campusWide(VIEW), 70, VIEW, conn);
    expect(repo.getPerson).toHaveBeenCalledWith(70, conn);
    expect(repo.getCurrentTerm).toHaveBeenCalledWith(70, conn);
  });
});

describe("requireProfileAccess: canEdit", () => {
  it("is false with the VIEW right only", async () => {
    expect((await open(campusWide(VIEW))).canEdit).toBe(false);
  });

  it("is true when the right asked for is EDIT", async () => {
    expect((await open(campusWide(EDIT), EDIT)).canEdit).toBe(true);
    expect((await open(scopedTo(EDIT, { organizationIds: [3] }), EDIT)).canEdit).toBe(true);
  });

  it("is true for a viewer who also holds EDIT campus-wide", async () => {
    expect((await open(campusWide(VIEW, EDIT))).canEdit).toBe(true);
  });

  it("is true for a viewer whose EDIT scope covers this record, false when it covers another", async () => {
    expect((await open(scopedTo(VIEW, { organizationIds: [3] }, { [EDIT]: { organizationIds: [3] } }))).canEdit).toBe(true);
    expect((await open(scopedTo(VIEW, { organizationIds: [3] }, { [EDIT]: { organizationIds: [4] } }))).canEdit).toBe(false);
  });

  it("does not throw and is false when the EDIT scope exists but the person has no employment", async () => {
    repo.getCurrentTerm.mockResolvedValue(null);
    const actor = makeActor({ permissions: [VIEW], scoped: { [EDIT]: { organizationIds: [3] } } });
    expect((await open(actor)).canEdit).toBe(false);
  });

  it("is true for a campus-wide EDIT holder on a person with no employment", async () => {
    repo.getCurrentTerm.mockResolvedValue(null);
    expect((await open(campusWide(VIEW, EDIT))).canEdit).toBe(true);
  });
});
