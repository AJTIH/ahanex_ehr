import { beforeEach, describe, expect, it, vi } from "vitest";
import { TX, fakeWithTransaction, makeActor } from "../../../../../test-support/actors.js";
import { authorizationCases } from "../../../../../test-support/authorization-cases.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/lib/db/transaction", () => ({ withTransaction: vi.fn(fakeWithTransaction) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/profile/completion/repositories/completionFieldRepository", () => ({ listByCampus: vi.fn(), getByCode: vi.fn(), setLevel: vi.fn() }));
vi.mock("@/features/auth/repositories/appSettingsRepository", () => ({ getSetting: vi.fn(), upsertSetting: vi.fn() }));

const repo = await import("@/features/profile/completion/repositories/completionFieldRepository");
const settings = await import("@/features/auth/repositories/appSettingsRepository");
const { auditService } = await import("@/services/auditService");
const { completionFieldService } = await import("@/features/profile/completion/services/completionFieldService");

const ROW = { id: 5, field_code: "GRADE", label: "Grade", section: "PERSONAL", doctor_only: 0, counts: 1, level_no: 1, sort_order: 70 };
const editor = makeActor({ permissions: ["HR.COMPLETION.ACCESS", "HR.COMPLETION.VIEW", "HR.COMPLETION.EDIT"] });

beforeEach(() => {
  vi.clearAllMocks();
  repo.listByCampus.mockResolvedValue([ROW, { ...ROW, id: 6, field_code: "LANDLINE", label: "Landline", counts: 0 }]);
  repo.getByCode.mockResolvedValue(ROW);
  repo.setLevel.mockResolvedValue(true);
  settings.getSetting.mockResolvedValue(null);
});

authorizationCases({ name: "completionFieldService.list", right: "HR.COMPLETION.VIEW", call: (a) => completionFieldService.list(a), untouched: () => expect(repo.listByCampus).not.toHaveBeenCalled() });
authorizationCases({ name: "completionFieldService.setLevel", right: "HR.COMPLETION.EDIT", call: (a) => completionFieldService.setLevel(a, { fieldCode: "GRADE", level: 2 }), untouched: () => expect(repo.setLevel).not.toHaveBeenCalled() });
authorizationCases({ name: "completionFieldService.setDueDays", right: "HR.COMPLETION.EDIT", call: (a) => completionFieldService.setDueDays(a, { level1: 5, level2: 20, fromDate: "" }), untouched: () => expect(settings.upsertSetting).not.toHaveBeenCalled() });

describe("completionFieldService", () => {
  it("lists the checklist with booleans", async () => {
    const list = await completionFieldService.list(editor);
    expect(list[0]).toEqual({ id: 5, fieldCode: "GRADE", label: "Grade", section: "PERSONAL", doctorOnly: false, counts: true, level: 1 });
  });

  it("countedForCampus: Level 1 = the Level 1 fields, Level 2 = Level 1 and Level 2 fields, no level = every required field", async () => {
    repo.listByCampus.mockResolvedValue([
      { ...ROW, field_code: "GRADE", level_no: 1, counts: 1 },
      { ...ROW, id: 6, field_code: "LANDLINE", level_no: 2, counts: 1 },
      { ...ROW, id: 7, field_code: "LANGUAGES", level_no: 0, counts: 0 },
    ]);
    expect((await completionFieldService.countedForCampus(1, 1)).map((f) => f.fieldCode)).toEqual(["GRADE"]);
    expect((await completionFieldService.countedForCampus(1, 2)).map((f) => f.fieldCode)).toEqual(["GRADE", "LANDLINE"]);
    expect((await completionFieldService.countedForCampus(1)).map((f) => f.fieldCode)).toEqual(["GRADE", "LANDLINE"]);
  });

  it("moving a field to another level writes it and audits the change in the same transaction", async () => {
    await expect(completionFieldService.setLevel(editor, { fieldCode: "GRADE", level: 2 })).resolves.toEqual({ changed: true });
    expect(repo.setLevel).toHaveBeenCalledWith(1, "GRADE", 2, editor.id, TX);
    expect(auditService.record).toHaveBeenCalledWith(expect.objectContaining({ entityType: "profile_completion_fields", oldValues: { level: 1 }, newValues: { level: 2 } }), TX);
  });

  it("changes nothing and writes no audit row when the field is already at that level", async () => {
    await expect(completionFieldService.setLevel(editor, { fieldCode: "GRADE", level: 1 })).resolves.toEqual({ changed: false });
    expect(repo.setLevel).not.toHaveBeenCalled();
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it("refuses an unknown field, a malformed code and a level outside 0 to 2", async () => {
    repo.getByCode.mockResolvedValue(null);
    await expect(completionFieldService.setLevel(editor, { fieldCode: "NOPE", level: 1 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(completionFieldService.setLevel(editor, { fieldCode: "grade; DROP", level: 1 })).rejects.toBeTruthy();
    await expect(completionFieldService.setLevel(editor, { fieldCode: "GRADE", level: 3 })).rejects.toBeTruthy();
  });

  it("dueDays falls back to 7 and 30 when nothing valid is stored", async () => {
    settings.getSetting.mockResolvedValueOnce("abc").mockResolvedValueOnce(null).mockResolvedValueOnce("not a date");
    await expect(completionFieldService.dueDays()).resolves.toEqual({ level1: 7, level2: 30, fromDate: null });
  });

  it("dueDays reads the date the due dates start to apply from", async () => {
    settings.getSetting.mockResolvedValueOnce("7").mockResolvedValueOnce("30").mockResolvedValueOnce("2026-11-24");
    await expect(completionFieldService.dueDays()).resolves.toEqual({ level1: 7, level2: 30, fromDate: "2026-11-24" });
  });

  it("setDueDays stores both values and audits once; an unchanged pair writes nothing", async () => {
    settings.getSetting.mockResolvedValueOnce("7").mockResolvedValueOnce("30").mockResolvedValueOnce("2026-11-24");
    await expect(completionFieldService.setDueDays(editor, { level1: 7, level2: 30, fromDate: "2026-11-24" })).resolves.toEqual({ changed: false });
    expect(settings.upsertSetting).not.toHaveBeenCalled();
    settings.getSetting.mockResolvedValueOnce("7").mockResolvedValueOnce("30").mockResolvedValueOnce("2026-11-24");
    await expect(completionFieldService.setDueDays(editor, { level1: 5, level2: 20, fromDate: "" })).resolves.toEqual({ changed: true });
    expect(settings.upsertSetting).toHaveBeenCalledTimes(3);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    await expect(completionFieldService.setDueDays(editor, { level1: 0, level2: 20, fromDate: "" })).rejects.toBeTruthy();
  });
});
