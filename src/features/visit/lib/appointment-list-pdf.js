import "server-only";
import PDFDocument from "pdfkit";

// The token list of one day as a PDF, built IN MEMORY from the rows the visit service returns: A4 landscape, the title and the column header repeated on
// every page, rows never split across pages, "Page n of m" in the footer. Standard Helvetica (no font files to ship).
const MARGIN = 28;
const ROW_H = 16;
const HEAD_H = 18;
const COLUMNS = [
  { key: "speciality", label: "Speciality", w: 100 },
  { key: "doctor", label: "Doctor", w: 110 },
  { key: "session", label: "Session", w: 110 },
  { key: "entry", label: "Token / time", w: 70 },
  { key: "status", label: "Status", w: 46 },
  { key: "kind", label: "New/Revisit", w: 56 },
  { key: "uhid", label: "UHID", w: 70 },
  { key: "name", label: "Patient", w: 140 },
  { key: "mobileNo", label: "Mobile", w: 70 },
];
const STATUS_FILL = { Booked: "#fee2e2", Visit: "#dcfce7" };

const clip = (doc, text, width) => {
  let out = String(text ?? "");
  if (doc.widthOfString(out) <= width) return out;
  while (out.length > 1 && doc.widthOfString(`${out}…`) > width) out = out.slice(0, -1);
  return `${out}…`;
};

export function buildAppointmentPdf({ title, subtitle, rows }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", layout: "landscape", margin: MARGIN, bufferPages: true, info: { Title: title } });
    const chunks = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const usable = doc.page.width - 2 * MARGIN;
    const bottom = doc.page.height - MARGIN - 14;
    const header = () => {
      doc.font("Helvetica-Bold").fontSize(13).fillColor("#111827").text(title, MARGIN, MARGIN, { lineBreak: false });
      doc.font("Helvetica").fontSize(8).fillColor("#4b5563").text(clip(doc, subtitle, usable), MARGIN, MARGIN + 17, { lineBreak: false });
      const top = MARGIN + 32;
      doc.rect(MARGIN, top, usable, HEAD_H).fill("#e5e7eb");
      doc.fillColor("#111827").font("Helvetica-Bold").fontSize(7.5);
      let x = MARGIN;
      for (const col of COLUMNS) {
        doc.text(col.label, x + 3, top + 5, { width: col.w - 6, lineBreak: false });
        x += col.w;
      }
      return top + HEAD_H;
    };

    let y = header();
    if (rows.length === 0) doc.font("Helvetica").fontSize(9).fillColor("#4b5563").text("No tokens for this selection.", MARGIN, y + 8, { lineBreak: false });
    for (const row of rows) {
      if (y + ROW_H > bottom) {
        doc.addPage();
        y = header();
      }
      let x = MARGIN;
      for (const col of COLUMNS) {
        if (col.key === "status" && STATUS_FILL[row.status]) doc.rect(x, y, col.w, ROW_H).fill(STATUS_FILL[row.status]);
        doc.font(col.key === "status" ? "Helvetica-Bold" : "Helvetica").fontSize(7.5).fillColor("#111827");
        doc.text(clip(doc, row[col.key], col.w - 6), x + 3, y + 4.5, { lineBreak: false });
        x += col.w;
      }
      doc.moveTo(MARGIN, y + ROW_H).lineTo(MARGIN + usable, y + ROW_H).lineWidth(0.25).strokeColor("#d1d5db").stroke();
      y += ROW_H;
    }

    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i += 1) {
      doc.switchToPage(range.start + i);
      doc.font("Helvetica").fontSize(7).fillColor("#6b7280").text(`Page ${i + 1} of ${range.count}`, MARGIN, doc.page.height - MARGIN - 12, { width: usable, align: "center", lineBreak: false });
    }
    doc.end();
  });
}
