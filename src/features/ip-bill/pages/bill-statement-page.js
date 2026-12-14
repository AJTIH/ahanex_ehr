import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PrintButton } from "@/components/common/print-button";
import { holdsAnywhere, requireUser } from "@/lib/auth";
import { campusNameOf } from "@/lib/print/campus-name";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { LABELS } from "@/features/ip-discharge/constants/discharge-constants";
import { ipBillService } from "@/features/ip-bill/services/ipBillService";
import { ipDischargeBillService } from "@/features/ip-discharge-bill/services/ipDischargeBillService";

export const metadata = { title: "Bill statement — Ahanex" };

const when = (iso) => (iso ? new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso)) : null);

const Cell = ({ label, children, wide = false }) => (
  <div className={`flex flex-col border-b border-r border-foreground/30 px-2 py-1 ${wide ? "col-span-2" : ""}`}>
    <span className="text-[9px] tracking-wider text-muted-foreground uppercase">{label}</span>
    <span className="text-[13px] font-semibold break-words">{children || "—"}</span>
  </div>
);

// An interim or final bill as a document: an A4 sheet with the letterhead, the patient block, the charges by category with gross, discount and net, the totals,
// how it was settled and the signature block. Print / Save as PDF produces the same A4 page.
export default async function BillStatementPage({ params }) {
  const { id, billId } = await params;
  const actor = await requireUser();
  if (!holdsAnywhere(actor, "IP.BILL.PRINT")) forbidden();
  let r;
  try {
    r = await ipBillService.statement(actor, id, billId);
  } catch (error) {
    if (error?.code === "ADMISSION_NOT_FOUND" || error?.code === "IP_BILL_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const { admission: a, bill: b } = r;
  const final = b.billType === "FINAL";
  const info = final ? await ipDischargeBillService.printInfo(actor, a.id) : null;
  // A final bill by procedure category carries gross and discount on its lines; interim and older bills carry the net only.
  const byCategory = b.lines.some((l) => l.gross != null);
  const cols = byCategory ? 3 : 2;
  const owed = Number(b.balance);
  const total = (label, value, strong) => (
    <tr className={strong ? "border-t border-foreground font-bold" : ""}>
      <td colSpan={cols} className="px-2 py-1 text-right">{label}</td>
      <td className="px-2 py-1 text-right tabular-nums">{value}</td>
    </tr>
  );

  return (
    <div className="mx-auto flex w-full max-w-[210mm] flex-col gap-3 print:max-w-none">
      <style>{`@page { size: A4; margin: 12mm; } @media print { body { background: white !important; } }`}</style>
      <div className="flex items-center justify-between gap-2 print:hidden">
        <Button asChild variant="ghost" size="sm">
          <Link href={`/ip/discharge-billing?patient=${encodeURIComponent(a.ipNo)}`}><ArrowLeft /> Back to discharge billing</Link>
        </Button>
        <PrintButton label="Print / Save as PDF" />
      </div>

      <article className="flex min-h-[270mm] flex-col gap-4 bg-white p-[12mm] text-black shadow-md ring-1 ring-black/10 print:min-h-0 print:p-0 print:shadow-none print:ring-0">
        <header className="flex items-start justify-between gap-4 border-b-2 border-foreground pb-3">
          <div className="flex flex-col gap-0.5">
            <p className="font-heading text-2xl leading-tight font-bold tracking-tight">{campusNameOf(actor)}</p>
            <p className="text-[11px] tracking-[0.2em] text-muted-foreground uppercase">Inpatient services</p>
          </div>
          <div className="flex flex-col items-end gap-0.5 text-right">
            <p className="font-heading text-lg font-bold tracking-wide uppercase">{final ? "Final bill" : "Interim bill"}</p>
            <p className="font-mono text-sm font-semibold">{b.billNo}</p>
            <p className="text-[11px] text-muted-foreground">{when(b.generatedAt)}</p>
          </div>
        </header>

        <div className="grid grid-cols-4 border-t border-l border-foreground/30">
          <Cell label="Patient name" wide>{a.patientName}</Cell>
          <Cell label="UHID">{a.uhid}</Cell>
          <Cell label="IP no.">{a.ipNo}</Cell>
          <Cell label="Admitted on" wide>{when(a.admittedAt)}</Cell>
          <Cell label="Discharged on" wide>{when(info?.dischargedAt)}</Cell>
          {info && <Cell label="Discharge type" wide>{LABELS.type[info.dischargeType] ?? info.dischargeType}</Cell>}
          {info?.payType && <Cell label="Bill pay type">{info.payType === "CREDIT" ? "Credit" : "Cash"}</Cell>}
          {info?.payType === "CREDIT" && <Cell label="Credit customer" wide>{info.creditCustomerName}</Cell>}
        </div>

        <table className="w-full border-collapse text-[13px]">
          <thead>
            <tr className="border-y-2 border-foreground text-[11px] tracking-wider uppercase">
              <th className="px-2 py-1 text-left">Category</th>
              {byCategory ? (
                <>
                  <th className="px-2 py-1 text-right">Gross</th>
                  <th className="px-2 py-1 text-right">Discount</th>
                </>
              ) : (
                <th className="px-2 py-1 text-left">Particulars</th>
              )}
              <th className="px-2 py-1 text-right">{byCategory ? "Net" : "Amount"}</th>
            </tr>
          </thead>
          <tbody>
            {b.lines.map((l, i) => (
              <tr key={i} className="border-b border-foreground/20">
                <td className="px-2 py-1">{l.category}</td>
                {byCategory ? (
                  <>
                    <td className="px-2 py-1 text-right tabular-nums">{formatRupees(l.gross)}</td>
                    <td className="px-2 py-1 text-right tabular-nums">{formatRupees(l.discount)}</td>
                  </>
                ) : (
                  <td className="px-2 py-1 text-muted-foreground">{l.description}</td>
                )}
                <td className="px-2 py-1 text-right tabular-nums">{formatRupees(l.amount)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            {total("Gross charges", formatRupees(b.gross))}
            {Number(b.lineDiscount) > 0 && total("Item discounts", `- ${formatRupees(b.lineDiscount)}`)}
            {Number(b.accountDiscount) > 0 && total("Account discount", `- ${formatRupees(b.accountDiscount)}`)}
            {total("Net payable", formatRupees(b.netPayable), true)}
            {total("Received", formatRupees(b.received))}
            {Number(b.depositHeld) > 0 && total("Security deposit held", formatRupees(b.depositHeld))}
            {total(owed < 0 ? "Credit with the patient" : info?.payType === "CREDIT" && owed > 0 ? `Balance on credit to ${info.creditCustomerName ?? "the credit customer"}` : "Balance outstanding", formatRupees(Math.abs(owed)), true)}
          </tfoot>
        </table>

        <p className="text-[11px] text-muted-foreground">{final ? "The final bill of the admission, as at the time above." : "An interim statement as at the time above; it is not the final bill."}</p>

        <footer className="mt-auto flex flex-col gap-6 pt-10">
          <div className="grid grid-cols-3 gap-8 text-center text-[11px]">
            {["Prepared by", "Patient / attendant", "Authorised signatory"].map((label) => (
              <div key={label} className="flex flex-col gap-1 border-t border-foreground pt-1 tracking-wider uppercase">{label}</div>
            ))}
          </div>
          <p className="text-center text-[10px] text-muted-foreground">This is a computer-generated document. Prepared by {actor.displayName ?? "the billing desk"}.</p>
        </footer>
      </article>
    </div>
  );
}
