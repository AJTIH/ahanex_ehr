import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { buildSheetModel } from "../rules/sheet-model";
import { buildSheetWorkbook } from "../lib/sheet-xlsx";
import { buildSheetPdf } from "../lib/sheet-pdf";

const days = Array.from({ length: 30 }, (_, i) => `2026-11-${String(i + 1).padStart(2, "0")}`);
const rowsFor = (code) => days.map((date) => ({ date, statusCode: code, status: "X", leave: null, codeLabel: null }));
const personOf = (n, name = `Person ${n}`, code = "P") => ({ empNo: String(4000 + n), fullName: name, departmentName: "Medicine", month: { rows: rowsFor(code) } });
const modelOf = (people) => buildSheetModel({ month: "2026-11", days, people }, { scopeText: "Hospital / Medicine", generatedAtText: "25 Nov 2026" });

describe("buildSheetWorkbook", () => {
  it("writes the header, a person's codes and totals", async () => {
    const buffer = await buildSheetWorkbook(modelOf([personOf(1)]));
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);
    const sheet = workbook.getWorksheet("Attendance sheet");
    expect(sheet.getCell("A5").value).toBe("Emp No");
    expect(sheet.getCell("D5").value).toBe("1");
    expect(sheet.getCell("A6").value).toBe("4001");
    expect(sheet.getCell("D6").value).toBe("P");
    expect(sheet.getCell(5, 3 + 30 + 1).value).toBe("P"); // first totals column
    expect(sheet.getCell(6, 3 + 30 + 1).value).toBe(30);
    expect(sheet.getCell(5, 3 + 30 + 9).value).toBe("Calc. Days");
    expect(workbook.getWorksheet("Legend").getCell("A2").value).toBe("P");
  });

  it("writes a name that looks like a formula as plain text", async () => {
    const buffer = await buildSheetWorkbook(modelOf([personOf(1, '=HYPERLINK("http://x")')]));
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);
    const cell = workbook.getWorksheet("Attendance sheet").getCell("B6");
    expect(cell.value).toBe('=HYPERLINK("http://x")');
    expect(cell.formula).toBeUndefined();
  });

  it("an empty selection still makes a file with a clear row", async () => {
    const buffer = await buildSheetWorkbook(modelOf([]));
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);
    expect(workbook.getWorksheet("Attendance sheet").getCell("A6").value).toBe("No employees for this selection.");
  });
});

describe("buildSheetPdf", () => {
  const pages = (buffer) => (buffer.toString("latin1").match(/\/Type \/Page\b/g) ?? []).length;

  it("makes a PDF of several pages for 120 people", async () => {
    const buffer = await buildSheetPdf(modelOf(Array.from({ length: 120 }, (_, i) => personOf(i + 1, `Person ${i + 1}`, i % 7 === 0 ? "A" : "P"))));
    expect(buffer.subarray(0, 4).toString()).toBe("%PDF");
    expect(pages(buffer)).toBeGreaterThanOrEqual(2);
  });

  it("makes a valid PDF for an empty selection", async () => {
    const buffer = await buildSheetPdf(modelOf([]));
    expect(buffer.subarray(0, 4).toString()).toBe("%PDF");
    expect(pages(buffer)).toBe(1);
  });
});
