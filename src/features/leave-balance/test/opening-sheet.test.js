import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { MAX_BYTES, MAX_ROWS, buildErrorFile, buildTemplate, parseSheet } from "@/features/leave-balance/lib/opening-sheet";

const columns = [{ code: "CL", name: "Casual" }, { code: "AL", name: "Annual" }];
const rows = [{ empNo: 4516, fullName: "Anil K", category: "Permanent", department: "Nursing", existing: { CL: "5.0" } }];

// A workbook shaped like the template, with the cells a test wants to control.
async function sheetBuffer(fill) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Opening balances");
  ws.getCell("B1").value = "2026-12-31";
  ["Emp No", "Name", "Category", "Department", "CL", "AL"].forEach((h, i) => (ws.getRow(3).getCell(i + 1).value = h));
  fill(ws);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe("buildTemplate / parseSheet", () => {
  it("round-trips the date, the leave type columns and the employee, and a recorded cell comes back as its days", async () => {
    const parsed = await parseSheet(await buildTemplate({ asOn: "2026-12-31", columns, rows }));
    expect(parsed.asOn).toBe("2026-12-31");
    expect(parsed.columns).toEqual(["CL", "AL"]);
    expect(parsed.rows).toEqual([{ rowNo: 4, empNo: "4516", cells: { CL: "5.0" } }]);
    expect(parsed.problems).toEqual([]);
  });

  it("an empty template has no cells to save", async () => {
    const parsed = await parseSheet(await buildTemplate({ asOn: "2026-12-31", columns, rows: [{ ...rows[0], existing: {} }] }));
    expect(parsed.rows[0].cells).toEqual({});
  });

  it("writes a name that starts with = as a plain string, never a formula", async () => {
    const buffer = await buildTemplate({ asOn: "2026-12-31", columns, rows: [{ ...rows[0], fullName: "=cmd|' /C calc'!A0", existing: {} }] });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);
    const cell = wb.getWorksheet("Opening balances").getCell("B4");
    expect(cell.type).toBe(ExcelJS.ValueType.String);
    expect(cell.value).toBe("=cmd|' /C calc'!A0");
  });
});

describe("parseSheet", () => {
  it("reads a number cell and a text cell as text", async () => {
    const parsed = await parseSheet(await sheetBuffer((ws) => {
      ws.getRow(4).getCell(1).value = 4516;
      ws.getRow(4).getCell(5).value = 2.5;
      ws.getRow(4).getCell(6).value = " 3 ";
    }));
    expect(parsed.rows).toEqual([{ rowNo: 4, empNo: "4516", cells: { CL: "2.5", AL: "3" } }]);
  });

  it("reports a formula cell and does not add it to the cells", async () => {
    const parsed = await parseSheet(await sheetBuffer((ws) => {
      ws.getRow(4).getCell(1).value = 4516;
      ws.getRow(4).getCell(5).value = { formula: "1+1", result: 2 };
    }));
    expect(parsed.problems).toEqual([{ rowNo: 4, message: "CL: Type a number, not a formula." }]);
    expect(parsed.rows[0].cells).toEqual({});
  });

  it("reports a column that is not a known leave type once and ignores its cells", async () => {
    const parsed = await parseSheet(await sheetBuffer((ws) => {
      ws.getRow(3).getCell(7).value = "XYZ";
      ws.getRow(4).getCell(1).value = 4516;
      ws.getRow(4).getCell(7).value = 4;
    }), { knownCodes: ["CL", "AL"] });
    expect(parsed.problems).toEqual([{ rowNo: 3, message: 'The column "XYZ" is not a leave type and was ignored.' }]);
    expect(parsed.columns).toEqual(["CL", "AL"]);
    expect(parsed.rows).toEqual([{ rowNo: 4, empNo: "4516", cells: {} }]);
  });

  it("refuses a file with no Emp No header", async () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet("x").getCell("A1").value = "Name";
    await expect(parseSheet(Buffer.from(await wb.xlsx.writeBuffer()))).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("refuses a file over 2 MB, a text file renamed to .xlsx, and an empty buffer", async () => {
    await expect(parseSheet(Buffer.alloc(MAX_BYTES + 1))).rejects.toThrow(/larger than 2 MB/);
    await expect(parseSheet(Buffer.from("Emp No,CL\n4516,2\n"))).rejects.toThrow(/not an Excel/);
    await expect(parseSheet(Buffer.alloc(0))).rejects.toThrow(/Choose an Excel file/);
  });

  it("refuses more than 5,000 data rows", async () => {
    const buffer = await sheetBuffer((ws) => {
      for (let i = 0; i < MAX_ROWS + 1; i += 1) ws.getRow(4 + i).getCell(1).value = 1000 + i;
    });
    await expect(parseSheet(buffer)).rejects.toThrow(/more than 5000 rows/);
  });
});

describe("buildErrorFile", () => {
  it("lists one row per problem under the header", async () => {
    const buffer = await buildErrorFile([{ rowNo: 7, empNo: "9999", leaveTypeCode: "CL", message: "Emp No 9999 was not found." }]);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);
    const ws = wb.getWorksheet("Problems");
    expect(ws.getRow(1).values.slice(1)).toEqual(["Row", "Emp No", "Leave type", "Problem"]);
    expect(ws.getRow(2).values.slice(1)).toEqual(["7", "9999", "CL", "Emp No 9999 was not found."]);
  });
});
