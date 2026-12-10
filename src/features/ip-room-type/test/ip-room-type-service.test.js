import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/consultation-fee/rules/fee-rules", () => ({ todayInClinic: vi.fn(() => "2026-12-06") }));
vi.mock("@/features/ip-room-type/repositories/ipRoomTypeRepository", () => ({
  listRoomTypes: vi.fn(),
  listActive: vi.fn(),
  getRoomType: vi.fn(),
  lockRoomType: vi.fn(),
  insertRoomType: vi.fn(),
  updateRoomType: vi.fn(),
  countActiveBeds: vi.fn(),
  getRoomRentCategoryId: vi.fn(),
  listCategories: vi.fn(),
  activeCategoryIds: vi.fn(),
  listBaseRates: vi.fn(),
  insertRate: vi.fn(),
}));

const repo = await import("@/features/ip-room-type/repositories/ipRoomTypeRepository");
const { auditService } = await import("@/services/auditService");
const { ipRoomTypeService } = await import("@/features/ip-room-type/services/ipRoomTypeService");

const ALL = ["IP.ROOMTYPE.ACCESS", "IP.ROOMTYPE.VIEW", "IP.ROOMTYPE.ADD", "IP.ROOMTYPE.EDIT"];
const manager = makeActor({ id: 70, permissions: ALL });

const roomType = (extra = {}) => ({ id: 9, campusId: 1, code: "ACDLX", name: "A/C Deluxe", shortName: "ACDLX", isIcu: false, isActive: true, ...extra });
const rateRow = (id, categoryId, dayRate, hourlyRate = "0.00", effectiveFrom = "2026-01-01") => ({ id, categoryId, categoryName: `Head ${categoryId}`, dayRate, hourlyRate, effectiveFrom });
const input = (extra = {}) => ({ code: "acdlx", name: "A/C Deluxe", shortName: "ACDLX", effectiveFrom: "2026-12-10", rates: [{ categoryId: 79, dayRate: "3000", hourlyRate: "125" }, { categoryId: 80, dayRate: "700", hourlyRate: "0" }], ...extra });
const update = (extra = {}) => ({ name: "A/C Deluxe", shortName: "ACDLX", effectiveFrom: "2026-12-10", isActive: true, rates: [{ categoryId: 79, dayRate: "3000", hourlyRate: "125" }], ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  repo.activeCategoryIds.mockImplementation(async (campusId, ids) => ids);
  repo.getRoomRentCategoryId.mockResolvedValue(79);
  repo.insertRoomType.mockResolvedValue(9);
  repo.lockRoomType.mockResolvedValue(roomType());
  repo.getRoomType.mockResolvedValue(roomType());
  repo.listBaseRates.mockResolvedValue([]);
  repo.countActiveBeds.mockResolvedValue(0);
  repo.listRoomTypes.mockResolvedValue([roomType({ bedCount: 2 })]);
  repo.listActive.mockResolvedValue([roomType()]);
  repo.listCategories.mockResolvedValue([]);
});

authorizationCases({ name: "ipRoomTypeService.list", right: "IP.ROOMTYPE.VIEW", call: (a) => ipRoomTypeService.list(a), untouched: () => expect(repo.listRoomTypes).not.toHaveBeenCalled() });
authorizationCases({ name: "ipRoomTypeService.options", right: "IP.ROOMTYPE.VIEW", call: (a) => ipRoomTypeService.options(a), untouched: () => expect(repo.listActive).not.toHaveBeenCalled() });
authorizationCases({ name: "ipRoomTypeService.get", right: "IP.ROOMTYPE.VIEW", call: (a) => ipRoomTypeService.get(a, 9), untouched: () => expect(repo.getRoomType).not.toHaveBeenCalled() });
authorizationCases({ name: "ipRoomTypeService.create", right: "IP.ROOMTYPE.ADD", call: (a) => ipRoomTypeService.create(a, input()), untouched: () => expect(repo.insertRoomType).not.toHaveBeenCalled() });
authorizationCases({ name: "ipRoomTypeService.update", right: "IP.ROOMTYPE.EDIT", call: (a) => ipRoomTypeService.update(a, 9, update()), untouched: () => expect(repo.updateRoomType).not.toHaveBeenCalled() });

describe("create", () => {
  it("saves the room type and a rate row for each head in one transaction and audits", async () => {
    expect(await ipRoomTypeService.create(manager, input())).toEqual({ id: 9 });
    expect(repo.insertRoomType).toHaveBeenCalledWith(expect.objectContaining({ code: "ACDLX", campusId: 1, createdBy: manager.id }), TX);
    expect(repo.insertRate).toHaveBeenCalledTimes(2);
    expect(repo.insertRate).toHaveBeenCalledWith(expect.objectContaining({ roomTypeId: 9, categoryId: 79, dayRate: "3000.00", hourlyRate: "125.00", effectiveFrom: "2026-12-10" }), TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "IP_ROOM_TYPE_CREATED", entityType: "room_types", entityId: 9 }), TX);
  });

  it("refuses a head that is not an active procedure category of this campus", async () => {
    repo.activeCategoryIds.mockResolvedValue([79]);
    await expect(ipRoomTypeService.create(manager, input())).rejects.toMatchObject({ status: 400 });
    expect(repo.insertRoomType).not.toHaveBeenCalled();
  });

  it("refuses a room type without the Room rent head", async () => {
    await expect(ipRoomTypeService.create(manager, input({ rates: [{ categoryId: 80, dayRate: "700", hourlyRate: "0" }] }))).rejects.toThrow(/Room rent/);
    expect(repo.insertRoomType).not.toHaveBeenCalled();
  });

  it("turns a duplicate code or name into a conflict", async () => {
    repo.insertRoomType.mockRejectedValue(Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY", errno: 1062 }));
    await expect(ipRoomTypeService.create(manager, input())).rejects.toMatchObject({ status: 409 });
  });
});

describe("update", () => {
  it("writes a new dated row only for a rate that changed", async () => {
    repo.listBaseRates.mockResolvedValue([rateRow(1, 79, "3000.00", "125.00"), rateRow(2, 80, "700.00")]);
    await ipRoomTypeService.update(manager, 9, update({ rates: [{ categoryId: 79, dayRate: "3500", hourlyRate: "125" }, { categoryId: 80, dayRate: "700", hourlyRate: "0" }] }));
    expect(repo.insertRate).toHaveBeenCalledTimes(1);
    expect(repo.insertRate).toHaveBeenCalledWith(expect.objectContaining({ categoryId: 79, dayRate: "3500.00", effectiveFrom: "2026-12-10" }), TX);
  });

  it("writes nothing for rates that did not change", async () => {
    repo.listBaseRates.mockResolvedValue([rateRow(1, 79, "3000.00", "125.00")]);
    await ipRoomTypeService.update(manager, 9, update());
    expect(repo.insertRate).not.toHaveBeenCalled();
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ eventType: "IP_ROOM_TYPE_UPDATED", entityId: 9 }), TX);
  });

  it("sets a head taken off the list to 0.00 from the date, never deleting history", async () => {
    repo.listBaseRates.mockResolvedValue([rateRow(1, 79, "3000.00", "125.00"), rateRow(2, 80, "700.00")]);
    await ipRoomTypeService.update(manager, 9, update());
    expect(repo.insertRate).toHaveBeenCalledWith(expect.objectContaining({ categoryId: 80, dayRate: "0.00", hourlyRate: "0.00" }), TX);
  });

  it("refuses to deactivate a room type that an active bed uses (review focus 3)", async () => {
    repo.countActiveBeds.mockResolvedValue(3);
    await expect(ipRoomTypeService.update(manager, 9, update({ isActive: false }))).rejects.toMatchObject({ status: 409 });
    expect(repo.updateRoomType).not.toHaveBeenCalled();
  });

  it("refuses a past date, a room type of another campus and an unknown one", async () => {
    await expect(ipRoomTypeService.update(manager, 9, update({ effectiveFrom: "2026-12-01" }))).rejects.toMatchObject({ status: 400 });
    repo.lockRoomType.mockResolvedValue(roomType({ campusId: 2 }));
    await expect(ipRoomTypeService.update(manager, 9, update())).rejects.toMatchObject({ status: 404 });
    repo.lockRoomType.mockResolvedValue(null);
    await expect(ipRoomTypeService.update(manager, 9, update())).rejects.toMatchObject({ status: 404 });
  });
});

describe("get", () => {
  it("returns the rate of each head in force today, the ones still to start, and the history", async () => {
    repo.listBaseRates.mockResolvedValue([rateRow(4, 79, "4000.00", "0.00", "2026-12-20"), rateRow(3, 79, "3500.00", "0.00", "2026-12-01"), rateRow(2, 79, "3000.00"), rateRow(1, 80, "0.00")]);
    const result = await ipRoomTypeService.get(manager, 9);
    expect(result.rates.map((r) => [r.categoryId, r.dayRate])).toEqual([[79, "3500.00"]]);
    expect(result.upcoming.map((r) => r.dayRate)).toEqual(["4000.00"]);
    expect(result.history).toHaveLength(4);
  });

  it("does not find a room type of another campus or a bad id", async () => {
    repo.getRoomType.mockResolvedValue(roomType({ campusId: 2 }));
    await expect(ipRoomTypeService.get(manager, 9)).rejects.toMatchObject({ status: 404 });
    await expect(ipRoomTypeService.get(manager, "abc")).rejects.toMatchObject({ status: 404 });
  });
});
