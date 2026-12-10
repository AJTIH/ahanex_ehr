import { beforeEach, describe, expect, it, vi } from "vitest";
import { grantAlso, makeActor } from "../../../../test-support/actors.js";
import { authorizationCases } from "../../../../test-support/authorization-cases.js";
import { averageStayText, mergeStatistics, percentText } from "../rules/ip-report-rules.js";

vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.2" })) }));
vi.mock("@/services/auditService", () => ({ auditService: { record: vi.fn(), recordSafe: vi.fn() } }));
vi.mock("@/features/ip-report/repositories/ipReportRepository", () => ({
  bedRows: vi.fn(),
  activeBedCount: vi.fn(),
  censusRows: vi.fn(),
  revenueRows: vi.fn(),
  ledgerTotals: vi.fn(),
  admissionsByDepartment: vi.fn(),
  dischargesByDepartment: vi.fn(),
  standingCount: vi.fn(),
}));

const repo = await import("@/features/ip-report/repositories/ipReportRepository");
const { auditService } = await import("@/services/auditService");
const { ipReportService } = await import("@/features/ip-report/services/ipReportService");

const viewer = makeActor({ id: 60, permissions: ["IP.REPORT.ACCESS", "IP.REPORT.VIEW"] });
const exporter = makeActor({ id: 61, permissions: ["IP.REPORT.ACCESS", "IP.REPORT.VIEW", "IP.REPORT.EXPORT"] });

beforeEach(() => {
  vi.clearAllMocks();
  repo.bedRows.mockResolvedValue([
    { category: "General ward", beds: 10, occupied: 7, available: 2, reserved: 0, cleaning: 1, outOfService: 0 },
    { category: "ICU", beds: 4, occupied: 4, available: 0, reserved: 0, cleaning: 0, outOfService: 0 },
  ]);
  repo.revenueRows.mockResolvedValue([
    { category: "Pharmacy", lines: 3, gross: "300.50", discount: "0.00", net: "300.50" },
    { category: "Room rent", lines: 2, gross: "2000.00", discount: "100.00", net: "1900.00" },
  ]);
  repo.ledgerTotals.mockResolvedValue({ ADVANCE: "1000.00", PAYMENT: "500.25", REFUND_ADVANCE: "50.00", DISCOUNT: "20.00" });
});

authorizationCases({ name: "ipReportService.run", right: "IP.REPORT.VIEW", call: (a) => ipReportService.run(a, "occupancy"), untouched: () => expect(repo.bedRows).not.toHaveBeenCalled() });
authorizationCases({ name: "ipReportService.exportCsv", right: "IP.REPORT.EXPORT", call: (a) => ipReportService.exportCsv(grantAlso(a, ["IP.REPORT.VIEW"]), "occupancy"), untouched: () => expect(repo.bedRows).not.toHaveBeenCalled() });

describe("rules", () => {
  it("percentages and the average stay, in whole numbers", () => {
    expect(percentText(11, 14)).toBe("78.6%");
    expect(percentText(0, 0)).toBe("—");
    expect(averageStayText(3 * 1440 + 720, 2)).toBe("1.8");
    expect(averageStayText(0, 0)).toBe("—");
  });
  it("merges admissions and discharges into one row per department", () => {
    const rows = mergeStatistics([{ department: "Medicine", count: 5 }, { department: "Surgery", count: 2 }], [{ department: "Medicine", count: 4, deaths: 1, leftEarly: 1, minutes: 4 * 1440 }, { department: "Ortho", count: 1, deaths: 0, leftEarly: 0, minutes: 720 }]);
    expect(rows.map((r) => r.department)).toEqual(["Medicine", "Ortho", "Surgery"]);
    expect(rows[0]).toMatchObject({ admissions: 5, discharges: 4, deaths: 1, leftEarly: 1, averageStay: "1.0" });
    expect(rows[2]).toMatchObject({ admissions: 2, discharges: 0, averageStay: "—" });
  });
});

describe("reports", () => {
  it("occupancy: categories with names and the totals", async () => {
    const r = await ipReportService.run(viewer, "occupancy");
    expect(r.rows[0]).toMatchObject({ category: "General ward", percent: "70.0%" });
    expect(r.totals).toMatchObject({ beds: "14", occupied: "11", percent: "78.6%" });
  });
  it("revenue: the totals in paise and the money of the ledgers", async () => {
    const r = await ipReportService.run(viewer, "revenue", { from: "2026-12-01", to: "2026-12-31" });
    expect(r.totals).toMatchObject({ lines: "5", gross: "2300.50", discount: "100.00", net: "2200.50" });
    expect(r.tiles.map((t) => t.value)).toEqual(["2200.50", "1500.25", "50.00", "20.00"]);
  });
  it("a range that cannot be used is refused, and an unknown report is not found", async () => {
    await expect(ipReportService.run(viewer, "revenue", { from: "2026-12-31", to: "2026-12-01" })).rejects.toThrow(/after the end date/);
    await expect(ipReportService.run(viewer, "revenue", { from: "2024-01-01", to: "2026-12-01" })).rejects.toThrow(/at most/);
    await expect(ipReportService.run(viewer, "nothing")).rejects.toMatchObject({ code: "REPORT_NOT_FOUND" });
  });
  it("a download is audited and its cells cannot run as formulas", async () => {
    repo.bedRows.mockResolvedValue([{ category: "=HYPERLINK(1)", beds: 1, occupied: 0, available: 1, reserved: 0, cleaning: 0, outOfService: 0 }]);
    const file = await ipReportService.exportCsv(exporter, "occupancy");
    expect(file.filename).toMatch(/^ip-bed-occupancy_/);
    expect(file.body).toContain("'=HYPERLINK(1)");
    expect(auditService.recordSafe).toHaveBeenCalledWith(expect.objectContaining({ eventType: "IP_REPORT_EXPORTED" }));
  });
});
