import { forbidden, notFound } from "next/navigation";
import { PrintFacts, PrintSheet } from "@/components/common/print-sheet";
import { campusNameOf } from "@/lib/print/campus-name";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { gstRateLabel } from "@/features/gst-rate/rules/gst-rate-rules";
import { pharmacySaleReturnService } from "@/features/pharmacy/services/pharmacySaleReturnService";
import { RETURN_RIGHTS, paths } from "../constants/pharmacy-constants";

export const metadata = { title: "Credit note — Ahanex" };

const dmy = (iso) => (iso ? iso.split("T")[0].split("-").reverse().join("/") : "");
const has = (v) => Number(v) !== 0;
const signed = (v) => (String(v).startsWith("-") ? `−${formatRupees(String(v).slice(1))}` : formatRupees(v));

// A sale return as a printed credit note on the shared print layout (the one the sale and the purchase debit note use): the clinic with its
// GSTIN and state code, the patient and the sale it is against, the batches with CGST and SGST (a sale has no IGST) and the totals with the
// round-off. Printing is audited by the service (the Print right is checked there). Figures only: no amount in words.
export default async function SaleReturnPrintPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, RETURN_RIGHTS.ACCESS); // this page
  let doc;
  try {
    doc = await pharmacySaleReturnService.document(actor, id);
  } catch (error) {
    if (error?.code === "SALE_RETURN_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const { saleReturn: ret, lines, clinic, sale, tax, totals, refund } = doc;

  return (
    <PrintSheet campusName={clinic.name ?? campusNameOf(actor)} title="Credit note" number={ret.returnNo} dateText={dmy(ret.returnDate)} backHref={paths.returnView(ret.id)} backLabel="Back to the return">
      <div className="grid gap-4 sm:grid-cols-2">
        <section className="flex flex-col gap-1">
          <h2 className="text-sm font-semibold">Issued by</h2>
          <PrintFacts facts={[["Name", clinic.name], ["GSTIN", clinic.gstin ?? "Not set"], ["State code", clinic.stateCode ?? "Not set"], ["Store", ret.departmentName]]} />
        </section>
        <section className="flex flex-col gap-1">
          <h2 className="text-sm font-semibold">Patient</h2>
          <PrintFacts facts={[["Name", sale.partyName], ["UHID", sale.uhid ?? "Counter sale"]]} />
        </section>
      </div>
      <PrintFacts facts={[["Against sale", `${sale.saleNo} dated ${dmy(sale.saleDate)}`], ["Tax", "Same state: CGST and SGST"], ["Reason", ret.reason], ["Refunded with the return", has(refund.amount) ? formatRupees(refund.amount) : "No"]]} />

      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b text-left text-xs text-muted-foreground uppercase">
            <th className="w-8 py-1.5 pr-2 font-medium">#</th>
            <th className="py-1.5 pr-2 font-medium">Item</th>
            <th className="py-1.5 pr-2 font-medium">Batch</th>
            <th className="w-12 py-1.5 pr-2 text-right font-medium">Qty</th>
            <th className="w-24 py-1.5 pr-2 text-right font-medium">Taxable</th>
            <th className="w-14 py-1.5 pr-2 text-right font-medium">GST</th>
            <th className="w-20 py-1.5 pr-2 text-right font-medium">CGST</th>
            <th className="w-20 py-1.5 pr-2 text-right font-medium">SGST</th>
            <th className="w-24 py-1.5 text-right font-medium">Credit</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.id} className="border-b align-top">
              <td className="py-1.5 pr-2 tabular-nums text-muted-foreground">{l.lineNo}</td>
              <td className="py-1.5 pr-2">
                <span className="font-medium">{l.itemName}</span>
                <span className="block text-xs text-muted-foreground">{l.itemCode}</span>
              </td>
              <td className="py-1.5 pr-2 font-mono text-xs">
                {l.batchNo}
                {l.expiryDate ? <span className="block text-muted-foreground">exp {dmy(l.expiryDate)}</span> : null}
              </td>
              <td className="py-1.5 pr-2 text-right tabular-nums">{l.quantity}</td>
              <td className="py-1.5 pr-2 text-right tabular-nums">{formatRupees(l.taxableAmount)}</td>
              <td className="py-1.5 pr-2 text-right tabular-nums">{gstRateLabel(l.gstRate)}</td>
              <td className="py-1.5 pr-2 text-right tabular-nums">{formatRupees(l.cgstAmount)}</td>
              <td className="py-1.5 pr-2 text-right tabular-nums">{formatRupees(l.sgstAmount)}</td>
              <td className="py-1.5 text-right tabular-nums">{formatRupees(l.lineTotal)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <dl className="ml-auto flex w-full max-w-xs flex-col gap-1 text-sm">
        <Row label="Taxable value" value={formatRupees(totals.taxable)} />
        <Row label="CGST" value={formatRupees(tax.cgst)} />
        <Row label="SGST" value={formatRupees(tax.sgst)} />
        {has(totals.roundOff) && <Row label="Round-off" value={signed(totals.roundOff)} />}
        <Row label="Credit note value" value={formatRupees(totals.total)} strong />
      </dl>
    </PrintSheet>
  );
}

function Row({ label, value, strong = false }) {
  return (
    <div className={`flex justify-between gap-3 ${strong ? "border-t pt-1 text-base font-semibold" : ""}`}>
      <dt className={strong ? "" : "text-muted-foreground"}>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}
