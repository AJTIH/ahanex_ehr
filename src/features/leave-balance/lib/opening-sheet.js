import "server-only";
import ExcelJS from "exceljs";
import { errors } from "@/lib/errors";

// The Excel side of the opening-balance bulk entry (doc/plan/design-hrm-leave-opening-balances-bulk.md): build the template for a department, read a
// filled file, build the file of problem rows. Everything is read and written IN MEMORY; an uploaded file is never stored. Cells are always read as
// text (a number through String(value)), so a float is never summed; a formula cell is refused (never evaluated); every text written to a sheet is a plain
// string cell, so a name that starts with = + - or @ is shown as typed and never runs.

export const MAX_BYTES = 2 * 1024 * 1024;
export const MAX_ROWS = 5000;
const TEMPLATE_SHEET = "Opening balances";
const HEADER_ROW = 3; // the template's header row; a read file may have it elsewhere in the first 10 rows
const FIRST_TYPE_COLUMN = 5; // A Emp No, B Name, C Category, D Department, then one column per leave type
const ZIP_SIGNATURE = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

function setText(cell, text) {
  cell.value = String(text ?? "");
  cell.numFmt = "@"; // text format: the spreadsheet never turns it into a number, date or formula
}

export async function buildTemplate({ asOn, columns, rows }) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(TEMPLATE_SHEET);
  setText(sheet.getCell("A1"), "Date of the balance (YYYY-MM-DD)");
  sheet.getCell("A1").font = { bold: true };
  setText(sheet.getCell("B1"), asOn);

  const header = sheet.getRow(HEADER_ROW);
  ["Emp No", "Name", "Category", "Department"].forEach((text, i) => setText(header.getCell(i + 1), text));
  columns.forEach((column, i) => {
    const cell = header.getCell(FIRST_TYPE_COLUMN + i);
    setText(cell, column.code);
    cell.note = String(column.name ?? "");
  });
  header.font = { bold: true };
  header.eachCell((cell) => {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE5E7EB" } };
  });

  rows.forEach((row, index) => {
    const excelRow = sheet.getRow(HEADER_ROW + 1 + index);
    setText(excelRow.getCell(1), row.empNo);
    setText(excelRow.getCell(2), row.fullName);
    setText(excelRow.getCell(3), row.category);
    setText(excelRow.getCell(4), row.department);
    columns.forEach((column, i) => {
      const cell = excelRow.getCell(FIRST_TYPE_COLUMN + i);
      const recorded = row.existing?.[column.code];
      if (recorded != null) {
        setText(cell, recorded);
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFD1D5DB" } };
        cell.note = "Already recorded. Correct it with an adjustment, not in this file.";
      }
    });
  });
  sheet.getColumn(1).width = 10;
  sheet.getColumn(2).width = 28;
  sheet.getColumn(3).width = 16;
  sheet.getColumn(4).width = 24;
  sheet.views = [{ state: "frozen", xSplit: 2, ySplit: HEADER_ROW }];

  const help = workbook.addWorksheet("How to fill");
  [
    "How to fill this file",
    "1. Type the leave each person has on the date of the balance in the matching leave type column (for example 5 or 2.5 days).",
    "2. Leave a cell empty (or 0) when there is nothing to record. Grey cells are already recorded and are skipped.",
    "3. Days: more than 0, at most one decimal place, up to 999.9. Type a number, not a formula.",
    "4. Keep the Emp No column. Do not change the header names or the order of the columns.",
    "5. The date of the balance (cell B1) must be before the day new leave credits start.",
    "6. Rows that have a problem are listed after you upload; the good rows are saved and you can fix the others and upload them again.",
  ].forEach((text, i) => setText(help.getCell(i + 1, 1), text));
  help.getColumn(1).width = 120;
  help.getCell("A1").font = { bold: true };

  return Buffer.from(await workbook.xlsx.writeBuffer());
}

// Text of one cell value; `problem` is set for a value that is never accepted (formula, date, error, boolean).
function readCell(value) {
  if (value == null) return { text: "" };
  if (typeof value === "string") return { text: value.trim() };
  if (typeof value === "number") return { text: String(value) };
  if (typeof value === "boolean") return { text: "", problem: "Type a number." };
  if (value instanceof Date) return { text: "", problem: "Type a number, not a date." };
  if (typeof value === "object") {
    if ("formula" in value || "sharedFormula" in value) return { text: "", problem: "Type a number, not a formula." };
    if ("error" in value) return { text: "", problem: "This cell has an error." };
    if (Array.isArray(value.richText)) return { text: value.richText.map((part) => part.text).join("").trim() };
    if (typeof value.text === "string") return { text: value.text.trim() };
  }
  return { text: "", problem: "Type a number." };
}

function looksLikeXlsx(buffer) {
  return buffer.length > 4 && buffer.subarray(0, 4).equals(ZIP_SIGNATURE) && buffer.includes("[Content_Types].xml") && buffer.includes("xl/workbook.xml");
}

// A filled file -> { asOn, columns, rows: [{ rowNo, empNo, cells: { CODE: "text" } }], problems: [{ rowNo, message }] }. `knownCodes` (optional, upper-case
// leave type codes): a header that is not one is reported once on its row and its cells are ignored.
export async function parseSheet(buffer, { knownCodes = null } = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw errors.validation("Choose an Excel file (.xlsx).");
  if (buffer.length > MAX_BYTES) throw errors.validation("The file is larger than 2 MB.");
  if (!looksLikeXlsx(buffer)) throw errors.validation("This is not an Excel (.xlsx) file.");

  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer);
  } catch {
    throw errors.validation("This Excel file could not be read.");
  }
  const sheet = workbook.worksheets[0];
  if (!sheet) throw errors.validation("The file has no sheet.");

  let headerRowNo = null;
  for (let r = 1; r <= Math.min(10, sheet.rowCount); r += 1) {
    if (readCell(sheet.getRow(r).getCell(1).value).text.toLowerCase() === "emp no") {
      headerRowNo = r;
      break;
    }
  }
  if (headerRowNo === null) throw errors.validation("The Emp No column was not found.");

  const problems = [];
  const headerRow = sheet.getRow(headerRowNo);
  const columns = [];
  const typeColumns = [];
  for (let c = FIRST_TYPE_COLUMN; c <= Math.max(headerRow.cellCount, FIRST_TYPE_COLUMN - 1); c += 1) {
    const code = readCell(headerRow.getCell(c).value).text.toUpperCase();
    if (!code) continue;
    if (knownCodes && !knownCodes.includes(code)) {
      problems.push({ rowNo: headerRowNo, message: `The column "${code}" is not a leave type and was ignored.` });
      continue;
    }
    columns.push(code);
    typeColumns.push({ col: c, code });
  }

  const asOnCell = sheet.getCell("B1").value;
  let asOn = null;
  if (asOnCell instanceof Date) asOn = asOnCell.toISOString().slice(0, 10);
  else {
    const text = readCell(asOnCell).text;
    asOn = /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
  }

  const rows = [];
  for (let r = headerRowNo + 1; r <= sheet.rowCount; r += 1) {
    const row = sheet.getRow(r);
    const emp = readCell(row.getCell(1).value);
    const cells = {};
    let any = Boolean(emp.text);
    for (const { col, code } of typeColumns) {
      const cell = readCell(row.getCell(col).value);
      if (cell.problem) {
        problems.push({ rowNo: r, message: `${code}: ${cell.problem}` });
        any = true;
      } else if (cell.text) {
        cells[code] = cell.text;
        any = true;
      }
    }
    if (emp.problem) problems.push({ rowNo: r, message: `Emp No: ${emp.problem}` });
    if (!any) continue;
    if (rows.length >= MAX_ROWS) throw errors.validation(`The file has more than ${MAX_ROWS} rows.`);
    rows.push({ rowNo: r, empNo: emp.text, cells });
  }
  return { asOn, columns, rows, problems };
}

export async function buildErrorFile(problems) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Problems");
  ["Row", "Emp No", "Leave type", "Problem"].forEach((text, i) => setText(sheet.getRow(1).getCell(i + 1), text));
  sheet.getRow(1).font = { bold: true };
  problems.forEach((p, index) => {
    const row = sheet.getRow(index + 2);
    setText(row.getCell(1), p.rowNo);
    setText(row.getCell(2), p.empNo ?? "");
    setText(row.getCell(3), p.leaveTypeCode ?? "");
    setText(row.getCell(4), p.message);
  });
  sheet.getColumn(4).width = 70;
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
