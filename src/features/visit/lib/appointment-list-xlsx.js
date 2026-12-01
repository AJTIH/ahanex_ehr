import "server-only";
import ExcelJS from "exceljs";

// The token list of one day as an Excel file, built IN MEMORY from the rows the visit service returns. Every value is a plain text cell (numFmt "@"), so a
// name that starts with = + - or @ is shown as typed and never runs as a formula.
const COLUMNS = [
  { key: "speciality", label: "Speciality", width: 22 },
  { key: "doctor", label: "Doctor", width: 24 },
  { key: "session", label: "Session", width: 22 },
  { key: "entry", label: "Token / time", width: 16 },
  { key: "status", label: "Status", width: 10 },
  { key: "kind", label: "New / Revisit", width: 13 },
  { key: "uhid", label: "UHID", width: 14 },
  { key: "name", label: "Patient", width: 28 },
  { key: "mobileNo", label: "Mobile", width: 14 },
];
const STATUS_FILL = { Booked: "FFFEE2E2", Visit: "FFDCFCE7" };

export const APPOINTMENT_LIST_COLUMNS = COLUMNS;

function setText(cell, text) {
  cell.value = String(text ?? "");
  cell.numFmt = "@";
}

export async function buildAppointmentWorkbook({ title, subtitle, rows }) {
  const workbook = new ExcelJS.Workbook();
  workbook.created = new Date();
  const sheet = workbook.addWorksheet("Token list", { views: [{ state: "frozen", ySplit: 4 }] });
  setText(sheet.getCell("A1"), title);
  sheet.getCell("A1").font = { bold: true, size: 14 };
  setText(sheet.getCell("A2"), subtitle);
  const header = sheet.getRow(4);
  COLUMNS.forEach((col, i) => {
    setText(header.getCell(i + 1), col.label);
    sheet.getColumn(i + 1).width = col.width;
  });
  header.font = { bold: true };
  header.eachCell((cell) => {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE5E7EB" } };
  });
  if (rows.length === 0) setText(sheet.getCell("A5"), "No tokens for this selection.");
  rows.forEach((row, index) => {
    const line = sheet.getRow(5 + index);
    COLUMNS.forEach((col, i) => setText(line.getCell(i + 1), row[col.key]));
    const fill = STATUS_FILL[row.status];
    if (fill) line.getCell(5).fill = { type: "pattern", pattern: "solid", fgColor: { argb: fill } };
  });
  return workbook.xlsx.writeBuffer();
}
