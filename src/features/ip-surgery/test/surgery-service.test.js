import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/ip-surgery/repositories/surgeryRepository", () => ({ listSurgeries: vi.fn(), getSurgery: vi.fn(), insertSurgery: vi.fn(), updateSurgery: vi.fn(), setSurgeryActive: vi.fn() }));

const repo = await import("@/features/ip-surgery/repositories/surgeryRepository");
const { auditService } = await import("@/services/auditService");
const { surgeryService } = await import("@/features/ip-surgery/services/surgeryService");

const manager = makeActor({ id: 96, permissions: ["IP.SURGERY.VIEW", "IP.SURGERY.ADD", "IP.SURGERY.EDIT"] });
const input = { code: "appx", name: "Appendectomy", theatreCharge: "5000", surgeonFee: "15000", anaesthesiaFee: "", operationCharge: "8000" };

beforeEach(() => {
  vi.clearAllMocks();
  repo.insertSurgery.mockResolvedValue(3);
  repo.getSurgery.mockResolvedValue({ id: 3, campusId: 1, code: "APPX" });
});

authorizationCases({ name: "surgeryService.create", right: "IP.SURGERY.ADD", call: (a) => surgeryService.create(a, input), untouched: () => expect(repo.insertSurgery).not.toHaveBeenCalled() });
authorizationCases({ name: "surgeryService.update", right: "IP.SURGERY.EDIT", call: (a) => surgeryService.update(a, 3, input), untouched: () => expect(repo.updateSurgery).not.toHaveBeenCalled() });

authorizationCases({ name: "surgeryService.setActive", right: "IP.SURGERY.EDIT", call: (a) => surgeryService.setActive(a, 3, false), untouched: () => expect(repo.setSurgeryActive).not.toHaveBeenCalled() });

describe("get and setActive", () => {
  it("deactivates with an audit in the same transaction", async () => {
    await surgeryService.setActive(manager, 3, false);
    expect(repo.setSurgeryActive).toHaveBeenCalledWith(3, { isActive: false, updatedBy: 96 }, TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "IP_SURGERY_MASTER_UPDATED" }), TX);
  });

  it("hides another campus's surgery", async () => {
    repo.getSurgery.mockResolvedValue({ id: 3, campusId: 2 });
    await expect(surgeryService.get(manager, 3)).rejects.toMatchObject({ status: 404 });
    await expect(surgeryService.setActive(manager, 3, false)).rejects.toMatchObject({ status: 404 });
  });
});

describe("create and update", () => {
  it("saves a blank charge as 0 with an audit in the same transaction", async () => {
    await surgeryService.create(manager, input);
    expect(repo.insertSurgery).toHaveBeenCalledWith(expect.objectContaining({ code: "APPX", anaesthesiaFee: "0", campusId: 1 }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "IP_SURGERY_MASTER_CREATED" }), TX);
  });

  it("refuses a surgery with no charge, a duplicate, and another campus's surgery", async () => {
    await expect(surgeryService.create(manager, { code: "X", name: "X" })).rejects.toThrow();
    repo.insertSurgery.mockRejectedValue(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" }));
    await expect(surgeryService.create(manager, input)).rejects.toMatchObject({ status: 409 });
    repo.getSurgery.mockResolvedValue({ id: 3, campusId: 2 });
    await expect(surgeryService.update(manager, 3, input)).rejects.toMatchObject({ status: 404 });
  });
});
