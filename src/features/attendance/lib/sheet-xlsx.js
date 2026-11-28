import "server-only";
import ExcelJS from "exceljs";

// The Excel file of the Attendance sheet, built IN MEMORY from the sheet model (rules/sheet-model.js). Every value is a plain text cell (numFmt "@"), so a
// name or code that starts with = + - or @ is shown as typed and never runs as a formula; the totals are real numbers.
const FIXED_COLUMNS = 3; // Emp No, Name, Department
const TONE_FILL = { danger: "FFFEE2E2", warn: "FFFEF3C7", off: "FFDCFCE7", leave: "FFDBEAFE", none: null };
const TONE_FONT = { danger: "FFB91C1C", warn: "FFB45309", off: "FF4B5563", leave: "FF1D4ED8", none: "FF111827" };
const HEADER_FILL = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE5E7EB" } };

function setText(cell, text) {
  cell.value = String(text ?? "");
  cell.numFmt = "@";
}

export async function buildSheetWorkbook(model) {
  const workbook = new ExcelJS.Workbook();
  workbook.created = new Date();
  const sheet = workbook.addWorksheet("Attendance sheet", { views: [{ state: "frozen", xSplit: FIXED_COLUMNS, ySplit: 5 }] });

  setText(sheet.getCell("A1"), `${model.title} - ${model.monthLabel}`);
  sheet.getCell("A1").font = { bold: true, size: 14 };
  setText(sheet.getCell("A2"), model.subtitle);
  setText(sheet.getCell("A3"), model.generatedAtText ? `Generated ${model.generatedAtText}` : "");

  // Row 4: weekdays, row 5: day numbers and the column names.
  const weekdayRow = sheet.getRow(4);
  const headerRow = sheet.getRow(5);
  ["Emp No", "Name", "Department"].forEach((text, i) => setText(headerRow.getCell(i + 1), text));
  model.dayColumns.forEach((day, i) => {
    setText(weekdayRow.getCell(FIXED_COLUMNS + 1 + i), day.weekday);
    setText(headerRow.getCell(FIXED_COLUMNS + 1 + i), String(day.day));
  });
  const totalsStart = FIXED_COLUMNS + model.dayColumns.length + 1;
  model.totalColumns.forEach((column, i) => setText(headerRow.getCell(totalsStart + i), column.label));
  for (const row of [weekdayRow, headerRow]) {
    row.font = { bold: true };
    row.alignment = { horizontal: "center" };
    row.eachCell((cell) => {
      cell.fill = HEADER_FILL;
    });
  }

  if (model.rows.length === 0) {
    setText(sheet.getCell("A6"), "No employees for this selection.");
  }
  model.rows.forEach((person, index) => {
    const row = sheet.getRow(6 + index);
    setText(row.getCell(1), person.empNo);
    setText(row.getCell(2), person.fullName);
    setText(row.getCell(3), person.departmentName);
    person.cells.forEach((cell, i) => {
      const target = row.getCell(FIXED_COLUMNS + 1 + i);
      setText(target, cell.code);
      target.alignment = { horizontal: "center" };
      const fill = TONE_FILL[cell.tone];
      if (fill) target.fill = { type: "pattern", pattern: "solid", fgColor: { argb: fill } };
      target.font = { color: { argb: TONE_FONT[cell.tone] ?? TONE_FONT.none }, bold: cell.tone === "danger" || cell.tone === "warn" };
    });
    if (person.totals) {
      model.totalColumns.forEach((column, i) => {
        const target = row.getCell(totalsStart + i);
        target.value = Number(person.totals[column.key]);
        target.alignment = { horizontal: "center" };
        target.font = { bold: true };
      });
    }
  });

  sheet.getColumn(1).width = 10;
  sheet.getColumn(2).width = 28;
  sheet.getColumn(3).width = 24;
  model.dayColumns.forEach((_, i) => {
    sheet.getColumn(FIXED_COLUMNS + 1 + i).width = 5;
  });
  model.totalColumns.forEach((column, i) => {
    sheet.getColumn(totalsStart + i).width = column.key === "calcDays" ? 11 : 6;
  });

  const legend = workbook.addWorksheet("Legend");
  setText(legend.getCell("A1"), "Code");
  setText(legend.getCell("B1"), "Meaning");
  legend.getRow(1).font = { bold: true };
  model.legend.forEach((item, i) => {
    setText(legend.getCell(i + 2, 1), item.code);
    setText(legend.getCell(i + 2, 2), item.label);
  });
  legend.getColumn(1).width = 10;
  legend.getColumn(2).width = 40;

  return Buffer.from(await workbook.xlsx.writeBuffer());
}
