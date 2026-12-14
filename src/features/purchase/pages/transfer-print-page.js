import { forbidden, notFound } from "next/navigation";
import { PrintFacts, PrintSheet } from "@/components/common/print-sheet";
import { campusNameOf } from "@/lib/print/campus-name";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { stockTransferService } from "@/features/purchase/services/stockTransferService";
import { paths } from "../constants/purchase-constants";

export const metadata = { title: "Stock transfer note — Ahanex" };

const dmy = (iso) => (iso ? iso.split("T")[0].split("-").reverse().join("/") : "");

// A stock transfer as a printed transfer note: both stores and the batches moved. No tax columns. Printing is audited by the service (the Print
// right is checked there).
export default async function TransferPrintPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "PUR.TRANSFER.ACCESS"); // this page
  let doc;
  try {
    doc = await stockTransferService.document(actor, id);
  } catch (error) {
    if (error?.code === "STOCK_TRANSFER_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const { transfer, lines, clinic, totals } = doc;

  return (
    <PrintSheet campusName={clinic.name ?? campusNameOf(actor)} title="Stock transfer note" number={transfer.transferNo} dateText={dmy(transfer.transferDate)} backHref={paths.transferView(transfer.id)} backLabel="Back to the transfer">
      <PrintFacts facts={[["From store", `${transfer.fromDepartmentName} (${transfer.fromDepartmentCode})`], ["To store", `${transfer.toDepartmentName} (${transfer.toDepartmentCode})`], ["Reason", transfer.reason]]} />

      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b text-left text-xs text-muted-foreground uppercase">
            <th className="w-8 py-1.5 pr-2 font-medium">#</th>
            <th className="py-1.5 pr-2 font-medium">Item</th>
            <th className="py-1.5 pr-2 font-medium">Batch</th>
            <th className="w-24 py-1.5 pr-2 font-medium">Expiry</th>
            <th className="w-20 py-1.5 text-right font-medium">Quantity</th>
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
              <td className="py-1.5 pr-2 font-mono text-xs">{l.batchNo}</td>
              <td className="py-1.5 pr-2 tabular-nums">{dmy(l.expiryDate)}</td>
              <td className="py-1.5 text-right tabular-nums">
                {l.quantity} {l.unit}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <dl className="ml-auto flex w-full max-w-xs flex-col gap-1 text-sm">
        <div className="flex justify-between gap-3">
          <dt className="text-muted-foreground">Lines</dt>
          <dd className="tabular-nums">{totals.lineCount}</dd>
        </div>
        <div className="flex justify-between gap-3 border-t pt-1 text-base font-semibold">
          <dt>Total units</dt>
          <dd className="tabular-nums">{totals.quantity}</dd>
        </div>
      </dl>
    </PrintSheet>
  );
}
