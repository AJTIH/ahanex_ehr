import { beforeEach, describe, expect, it, vi } from "vitest";
import { sheetFileName, sheetScopeText } from "../lib/sheet-names";

vi.mock("@/lib/auth", () => ({ requireUserOrThrow: vi.fn(async () => ({ id: 1 })) }));
vi.mock("@/features/attendance/services/attendanceReportService", () => ({ attendanceReportService: { getSheetForExport: vi.fn() } }));
vi.mock("@/features/attendance/lib/sheet-xlsx", () => ({ buildSheetWorkbook: vi.fn(async () => Buffer.from("XLSX")) }));
vi.mock("@/features/attendance/lib/sheet-pdf", () => ({ buildSheetPdf: vi.fn(async () => Buffer.from("%PDF")) }));

const { attendanceReportService } = await import("@/features/attendance/services/attendanceReportService");
const { GET } = await import("@/app/api/attendance/sheet/route");

const DATA = { month: "2026-11", days: ["2026-11-01"], people: [], selected: { organizationId: 3, departmentId: 1, includeChildren: true, q: "" }, organizations: [{ id: 3, name: 'Hos"pital\r\n' }], departments: [{ id: 1, name: "Medicine" }] };
const call = (query) => GET({ nextUrl: new URL(`http://localhost/api/attendance/sheet?${query}`), headers: new Headers() }, { params: Promise.resolve({}) });

beforeEach(() => {
  vi.clearAllMocks();
  attendanceReportService.getSheetForExport.mockResolvedValue(DATA);
});

describe("GET /api/attendance/sheet", () => {
  it("returns an xlsx attachment", async () => {
    const response = await call("format=xlsx&month=2026-11&organization=3&department=1");
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("spreadsheetml");
    expect(response.headers.get("Content-Disposition")).toMatch(/^attachment; filename="attendance-sheet-[A-Za-z0-9-]+-2026-11\.xlsx"$/);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  });

  it("returns a pdf attachment", async () => {
    const response = await call("format=pdf&month=2026-11");
    expect(response.headers.get("Content-Type")).toBe("application/pdf");
  });

  it("refuses an unknown format with 400 and reads nothing", async () => {
    const response = await call("format=csv");
    expect(response.status).toBe(400);
    expect(attendanceReportService.getSheetForExport).not.toHaveBeenCalled();
  });

  it("a service NOT_FOUND is a 404 and no file", async () => {
    const { errors } = await import("@/lib/errors");
    attendanceReportService.getSheetForExport.mockRejectedValue(errors.notFound("Department not found."));
    const response = await call("format=pdf&department=99");
    expect(response.status).toBe(404);
  });
});

describe("sheet names", () => {
  it("the file name keeps only letters, digits and hyphens", () => {
    const text = sheetScopeText(DATA);
    expect(sheetFileName(text, "2026-11", "pdf")).toMatch(/^attendance-sheet-[A-Za-z0-9-]+-2026-11\.pdf$/);
    expect(sheetFileName('a"b\r\nc/d', "2026-11", "xlsx")).toBe("attendance-sheet-a-b-c-d-2026-11.xlsx");
  });

  it("scope words", () => {
    expect(sheetScopeText({ selected: { organizationId: null, departmentId: null, includeChildren: true }, organizations: [], departments: [] })).toBe("Whole campus");
    expect(sheetScopeText({ selected: { organizationId: 3, departmentId: null, includeChildren: true }, organizations: [{ id: 3, name: "Hospital" }], departments: [] })).toBe("Hospital");
  });
});
