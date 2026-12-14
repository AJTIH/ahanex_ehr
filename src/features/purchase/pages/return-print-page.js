import { forbidden, notFound } from "next/navigation";
import { PrintFacts, PrintSheet } from "@/components/common/print-sheet";
import { campusNameOf } from "@/lib/print/campus-name";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { gstRateLabel } from "@/features/gst-rate/rules/gst-rate-rules";
import { purchaseReturnService } from "@/features/purchase/services/purchaseReturnService";
import { paths } from "../constants/purchase-constants";

export const metadata = { title: "Debit note — Ahanex" };

const dmy = (iso) => (iso ? iso.split("T")[0].split("-").reverse().join("/") : "");
const has = (v) => Number(v) !== 0;
const signed = (v) => (String(v).startsWith("-") ? `−${formatRupees(String(v).slice(1))}` : formatRupees(v));

// A purchase return as a printed debit note, with both GSTINs and state codes, the batches and the tax columns. Printing is audited by the
// service (the Print right is checked there). Figures only: no amount in words.
export default async function ReturnPrintPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "PUR.RETURN.ACCESS"); // this page
  let doc;
  try {
    doc = await purchaseReturnService.document(actor, id);
  } catch (error) {
    if (error?.code === "PURCHASE_RETURN_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const { purchaseReturn: ret, lines, clinic, supplier, tax, totals } = doc;
  const inter = tax.supplyType === "INTER";

  return (
    <PrintSheet campusName={clinic.name ?? campusNameOf(actor)} title="Debit note" number={ret.returnNo} dateText={dmy(ret.returnDate)} backHref={paths.returnView(ret.id)} backLabel="Back to the return">
      <div className="grid gap-4 sm:grid-cols-2">
        <section className="flex flex-col gap-1">
          <h2 className="text-sm font-semibold">Issued by</h2>
          <PrintFacts facts={[["Name", clinic.name], ["GSTIN", clinic.gstin ?? "Not set"], ["State code", clinic.stateCode ?? "Not set"], ["Store", ret.departmentName]]} />
        </section>
        <section className="flex flex-col gap-1">
          <h2 className="text-sm font-semibold">Supplier</h2>
          <PrintFacts facts={[["Name", `${supplier.name} (${supplier.code})`], ["GSTIN", supplier.gstin ?? "Not set"], ["State code", supplier.stateCode ?? "Not set"]]} />
        </section>
      </div>
      <PrintFacts facts={[["Goods receipt", ret.receiptNo], ["Supplier invoice", `${ret.supplierInvoiceNo} dated ${dmy(ret.invoiceDate)}`], ["Supplier credit note", ret.supplierCreditNoteNo], ["Tax", inter ? "Other state: IGST" : "Same state: CGST and SGST"], ["Reason", ret.reason]]} />

      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b text-left text-xs text-muted-foreground uppercase">
            <th className="w-8 py-1.5 pr-2 font-medium">#</th>
            <th className="py-1.5 pr-2 font-medium">Item</th>
            <th className="py-1.5 pr-2 font-medium">Batch</th>
            <th className="w-12 py-1.5 pr-2 text-right font-medium">Qty</th>
            <th className="w-14 py-1.5 pr-2 text-right font-medium">Credit</th>
            <th className="w-20 py-1.5 pr-2 text-right font-medium">Rate</th>
            <th className="w-24 py-1.5 pr-2 text-right font-medium">Taxable</th>
            <th className="w-14 py-1.5 pr-2 text-right font-medium">GST</th>
            {inter ? (
              <th className="w-20 py-1.5 pr-2 text-right font-medium">IGST</th>
            ) : (
              <>
                <th className="w-20 py-1.5 pr-2 text-right font-medium">CGST</th>
                <th className="w-20 py-1.5 pr-2 text-right font-medium">SGST</th>
              </>
            )}
            <th className="w-24 py-1.5 text-right font-medium">Total</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.id} className="border-b align-top">
              <td className="py-1.5 pr-2 tabular-nums text-muted-foreground">{l.lineNo}</td>
              <td className="py-1.5 pr-2">
                <span className="font-medium">{l.itemName}</span>
                <span className="block text-xs text-muted-foreground">
                  {l.itemCode}
                  {l.hsnCode ? ` · HSN ${l.hsnCode}` : ""}
                </span>
              </td>
              <td className="py-1.5 pr-2 font-mono text-xs">{l.batchNo}</td>
              <td className="py-1.5 pr-2 text-right tabular-nums">{l.quantity}</td>
              <td className="py-1.5 pr-2 text-right tabular-nums">{l.creditQuantity}</td>
              <td className="py-1.5 pr-2 text-right tabular-nums">{formatRupees(l.unitCost)}</td>
              <td className="py-1.5 pr-2 text-right tabular-nums">{formatRupees(l.taxableAmount)}</td>
              <td className="py-1.5 pr-2 text-right tabular-nums">{gstRateLabel(l.gstRate)}</td>
              {inter ? (
                <td className="py-1.5 pr-2 text-right tabular-nums">{formatRupees(l.igstAmount)}</td>
              ) : (
                <>
                  <td className="py-1.5 pr-2 text-right tabular-nums">{formatRupees(l.cgstAmount)}</td>
                  <td className="py-1.5 pr-2 text-right tabular-nums">{formatRupees(l.sgstAmount)}</td>
                </>
              )}
              <td className="py-1.5 text-right tabular-nums">{formatRupees(l.lineTotal)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <dl className="ml-auto flex w-full max-w-xs flex-col gap-1 text-sm">
        <Row label="Taxable value" value={formatRupees(totals.taxable)} />
        {inter ? (
          <Row label="IGST" value={formatRupees(tax.igst)} />
        ) : (
          <>
            <Row label="CGST" value={formatRupees(tax.cgst)} />
            <Row label="SGST" value={formatRupees(tax.sgst)} />
          </>
        )}
        {has(totals.roundOff) && <Row label="Round-off" value={signed(totals.roundOff)} />}
        <Row label="Debit note value" value={formatRupees(totals.total)} strong />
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
