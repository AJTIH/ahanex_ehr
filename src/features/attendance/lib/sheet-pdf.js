import "server-only";
import PDFDocument from "pdfkit";

// The PDF of the Attendance sheet, built IN MEMORY from the sheet model (rules/sheet-model.js): A4 landscape, the title block and the column header repeated
// on every page, rows never split across pages, "Page n of m" in the footer, the legend at the end. Standard Helvetica (no font files to ship).
const MARGIN = 24;
const ROW_H = 14;
const HEAD_H = 26;
const FIXED = [
  { key: "empNo", label: "Emp No", w: 40, align: "left" },
  { key: "fullName", label: "Name", w: 96, align: "left" },
];
const TONE_COLOR = { danger: "#b91c1c", warn: "#b45309", off: "#6b7280", leave: "#1d4ed8", none: "#111827" };
const TONE_FILL = { danger: "#fee2e2", warn: "#fef3c7", off: "#dcfce7", leave: "#dbeafe" };
const clip = (doc, text, width) => {
  let out = String(text ?? "");
  if (doc.widthOfString(out) <= width) return out;
  while (out.length > 1 && doc.widthOfString(`${out}…`) > width) out = out.slice(0, -1);
  return `${out}…`;
};

export function buildSheetPdf(model) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", layout: "landscape", margin: MARGIN, bufferPages: true, info: { Title: `${model.title} - ${model.monthLabel}` } });
    const chunks = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const usable = doc.page.width - 2 * MARGIN;
    const bottom = doc.page.height - MARGIN - 14; // room for the footer
    const totalsW = 22;
    const calcW = 34;
    const totalsWidth = model.totalColumns.reduce((sum, c) => sum + (c.key === "calcDays" ? calcW : totalsW), 0);
    const fixedWidth = FIXED.reduce((sum, c) => sum + c.w, 0);
    const dayW = Math.max((usable - fixedWidth - totalsWidth) / Math.max(model.dayColumns.length, 1), 6);

    const header = () => {
      doc.font("Helvetica-Bold").fontSize(13).fillColor("#111827").text(`${model.title} - ${model.monthLabel}`, MARGIN, MARGIN, { lineBreak: false });
      doc.font("Helvetica").fontSize(8).fillColor("#4b5563");
      doc.text(clip(doc, model.subtitle, usable), MARGIN, MARGIN + 17, { lineBreak: false });
      if (model.generatedAtText) doc.text(`Generated ${model.generatedAtText}`, MARGIN, MARGIN + 17, { width: usable, align: "right", lineBreak: false });
      const top = MARGIN + 32;
      doc.rect(MARGIN, top, usable, HEAD_H).fill("#e5e7eb");
      doc.fillColor("#111827").font("Helvetica-Bold").fontSize(6.5);
      let x = MARGIN;
      for (const col of FIXED) {
        doc.text(col.label, x + 2, top + 9, { width: col.w - 4, lineBreak: false });
        x += col.w;
      }
      for (const day of model.dayColumns) {
        doc.text(day.weekday.slice(0, 2), x, top + 4, { width: dayW, align: "center", lineBreak: false });
        doc.text(String(day.day), x, top + 14, { width: dayW, align: "center", lineBreak: false });
        x += dayW;
      }
      for (const col of model.totalColumns) {
        const w = col.key === "calcDays" ? calcW : totalsW;
        doc.text(col.key === "calcDays" ? "Calc" : col.label, x, top + (col.key === "calcDays" ? 4 : 9), { width: w, align: "center", lineBreak: false });
        if (col.key === "calcDays") doc.text("Days", x, top + 14, { width: w, align: "center", lineBreak: false });
        x += w;
      }
      return top + HEAD_H;
    };

    let y = header();
    if (model.rows.length === 0) {
      doc.font("Helvetica").fontSize(9).fillColor("#4b5563").text("No employees for this selection.", MARGIN, y + 8, { lineBreak: false });
      y += 24;
    }
    model.rows.forEach((person, index) => {
      if (y + ROW_H > bottom) {
        doc.addPage();
        y = header();
      }
      if (index % 2 === 1) doc.rect(MARGIN, y, usable, ROW_H).fill("#f9fafb");
      doc.font("Helvetica").fontSize(6.5).fillColor("#111827");
      let x = MARGIN;
      doc.text(clip(doc, person.empNo, FIXED[0].w - 4), x + 2, y + 4, { lineBreak: false });
      x += FIXED[0].w;
      doc.text(clip(doc, person.fullName, FIXED[1].w - 4), x + 2, y + 4, { lineBreak: false });
      x += FIXED[1].w;
      for (const cell of person.cells) {
        if (TONE_FILL[cell.tone]) doc.rect(x, y, dayW, ROW_H).fill(TONE_FILL[cell.tone]);
        doc.font(cell.tone === "danger" || cell.tone === "warn" ? "Helvetica-Bold" : "Helvetica").fontSize(5.5).fillColor(TONE_COLOR[cell.tone] ?? TONE_COLOR.none);
        doc.text(cell.code, x, y + 4.5, { width: dayW, align: "center", lineBreak: false });
        x += dayW;
      }
      doc.font("Helvetica-Bold").fontSize(6.5).fillColor("#111827");
      for (const col of model.totalColumns) {
        const w = col.key === "calcDays" ? calcW : totalsW;
        if (person.totals) doc.text(String(person.totals[col.key]), x, y + 4, { width: w, align: "center", lineBreak: false });
        x += w;
      }
      doc.moveTo(MARGIN, y + ROW_H).lineTo(MARGIN + usable, y + ROW_H).lineWidth(0.25).strokeColor("#d1d5db").stroke();
      y += ROW_H;
    });

    // The legend, after the last row (a new page when it does not fit).
    if (model.legend.length > 0) {
      const lines = Math.ceil(model.legend.length / 4);
      if (y + 20 + lines * 10 > bottom) {
        doc.addPage();
        y = header();
      }
      y += 10;
      doc.font("Helvetica-Bold").fontSize(7).fillColor("#111827").text("Legend", MARGIN, y, { lineBreak: false });
      y += 10;
      const colW = usable / 4;
      doc.font("Helvetica").fontSize(6.5);
      model.legend.forEach((item, i) => {
        doc.text(clip(doc, `${item.code} = ${item.label}`, colW - 6), MARGIN + (i % 4) * colW, y + Math.floor(i / 4) * 10, { lineBreak: false });
      });
    }

    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i += 1) {
      doc.switchToPage(range.start + i);
      // The footer must end above the page's bottom margin (maxY); lower than that pdfkit starts a new, blank page for it.
      doc.font("Helvetica").fontSize(7).fillColor("#6b7280").text(`Page ${i + 1} of ${range.count}`, MARGIN, doc.page.height - MARGIN - 12, { width: usable, align: "center", lineBreak: false });
    }
    doc.end();
  });
}
