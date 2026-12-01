import "server-only";
import PDFDocument from "pdfkit";

// The registration / visit receipt as a PDF, built IN MEMORY from values the page or route already authorised: A5 portrait, standard Helvetica
// (no font files to ship; it has no rupee sign, so amounts read "Rs. 300.00"). It is always ONE page: the page never breaks by itself, and a long
// payment / refund list is cut with "+ n more" so the footer stays on the sheet.
const MARGIN = 32;
const MODE = { CASH: "Cash", UPI: "UPI", CARD: "Card" };
const rs = (amount) => {
  const [rupees, paise = "0"] = String(amount ?? "0").split(".");
  return `Rs. ${new Intl.NumberFormat("en-IN").format(Number(rupees))}.${paise.padEnd(2, "0").slice(0, 2)}`;
};
const dmy = (iso) => String(iso ?? "").split("-").reverse().join("/");
const stamp = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

export function buildVisitReceiptPdf({ campusName, visit, patient, ageSex }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A5", margin: MARGIN, info: { Title: `Receipt ${visit.visitNo}` } });
    doc.page.margins.bottom = 0; // pdfkit must never start a second page by itself
    const chunks = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const left = MARGIN;
    const width = doc.page.width - 2 * MARGIN;
    const right = left + width;
    const limit = doc.page.height - MARGIN - 14; // nothing is drawn below this line (the footer sits under it)
    const rule = () => doc.moveTo(left, doc.y).lineTo(right, doc.y).lineWidth(0.5).strokeColor("#9ca3af").stroke();
    // A label on the left, its value on the right of the same line.
    const line = (label, value, { bold = false, color = "#111827" } = {}) => {
      const y = doc.y;
      doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(9).fillColor(color);
      doc.text(label, left, y, { width: width * 0.55, lineBreak: false });
      doc.text(String(value ?? ""), left + width * 0.45, y, { width: width * 0.55, align: "right", lineBreak: false });
      doc.y = y + 15;
    };

    // Letterhead
    doc.font("Helvetica-Bold").fontSize(15).fillColor("#111827").text(campusName, left, MARGIN, { width });
    doc.font("Helvetica").fontSize(9).fillColor("#4b5563").text(visit.visitType === "NEW" ? "Registration and consultation receipt" : "Consultation receipt", left, doc.y + 1, { width });
    if (visit.status === "CANCELLED") doc.font("Helvetica-Bold").fontSize(9).fillColor("#b91c1c").text("CANCELLED", left, doc.y + 2, { width });
    doc.moveDown(0.6);
    rule();
    doc.y += 8;
    line("Visit no.", visit.visitNo, { bold: true });
    line("Date", dmy(visit.visitDate));
    doc.y += 4;

    // Token or time: the thing the patient waits for
    doc.font("Helvetica").fontSize(8).fillColor("#6b7280").text(visit.tokenNo ? "TOKEN" : "TIME", left, doc.y, { width });
    doc.font("Helvetica-Bold").fontSize(26).fillColor("#111827").text(visit.tokenNo ? String(visit.tokenNo) : `${String(visit.slotStart).slice(0, 5)} - ${String(visit.slotEnd).slice(0, 5)}`, left, doc.y, { width });
    doc.font("Helvetica").fontSize(9).fillColor("#4b5563").text(`${visit.doctorName} - ${visit.sessionName}`, left, doc.y + 1, { width });
    doc.y += 10;
    rule();
    doc.y += 8;

    line("Patient", patient.fullName, { bold: true });
    line("UHID", patient.uhid);
    line("Age / sex", ageSex);
    line("Mobile", patient.mobileNo);
    doc.y += 4;
    rule();
    doc.y += 8;

    if (Number(visit.registrationFee) > 0) line("Registration fee", rs(visit.registrationFee));
    line("Consultation fee", rs(visit.consultationFee));
    line("Total", rs(visit.totalAmount), { bold: true });
    line("Paid (less refunds)", rs(visit.heldAmount));
    if (visit.status !== "CANCELLED" && Number(visit.balance) > 0) line("Balance due", rs(visit.balance), { bold: true, color: "#b91c1c" });

    if (visit.payments.length > 0) {
      doc.y += 4;
      rule();
      doc.y += 8;
      doc.font("Helvetica-Bold").fontSize(9).fillColor("#111827").text("Payments received", left, doc.y, { width });
      doc.y += 4;
      let shown = 0;
      for (const p of visit.payments) {
        if (doc.y + 30 > limit) break;
        shown += 1;
        line(`${p.receiptNo}  ${MODE[p.mode] ?? p.mode}${p.reference ? ` (${p.reference})` : ""}`, rs(p.amount));
        doc.font("Helvetica").fontSize(7.5).fillColor("#6b7280").text(stamp(p.receivedAt), left, doc.y - 4, { width, lineBreak: false });
        doc.y += 6;
      }
      if (shown < visit.payments.length) doc.font("Helvetica").fontSize(7.5).fillColor("#6b7280").text(`+ ${visit.payments.length - shown} more payment(s) - see the visit slip`, left, doc.y, { width, lineBreak: false });
    }
    for (const r of visit.refunds) {
      if (doc.y + 24 > limit) break;
      doc.font("Helvetica").fontSize(8).fillColor("#b91c1c").text(`Refund ${r.refundNo}: ${rs(r.amount)} by ${MODE[r.mode] ?? r.mode} - ${r.reason}`, left, doc.y + 2, { width });
    }

    doc.font("Helvetica").fontSize(7).fillColor("#6b7280").text("This is a computer-generated receipt.", left, doc.page.height - MARGIN - 8, { width, align: "center", lineBreak: false });
    doc.end();
  });
}
