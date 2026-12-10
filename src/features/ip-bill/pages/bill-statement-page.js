import { forbidden, notFound } from "next/navigation";
import { PrintFacts, PrintSheet } from "@/components/common/print-sheet";
import { holdsAnywhere, requireUser } from "@/lib/auth";
import { campusNameOf } from "@/lib/print/campus-name";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { ipBillService } from "@/features/ip-bill/services/ipBillService";
import { paths } from "../constants/ip-bill-constants";

export const metadata = { title: "Bill statement — Ahanex" };

const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

// An interim or final bill: the charges by category as they stood, with what was received and what was outstanding.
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
  // A final bill by procedure category carries gross and discount on its lines; interim and older bills carry the net only.
  const byCategory = b.lines.some((l) => l.gross != null);
  const row = (label, value, strong) => (
    <TableRow>
      <TableCell colSpan={byCategory ? 3 : 2} className={strong ? "font-semibold" : undefined}>{label}</TableCell>
      <TableCell className={`text-right tabular-nums ${strong ? "font-semibold" : ""}`}>{value}</TableCell>
    </TableRow>
  );
  return (
    <PrintSheet campusName={campusNameOf(actor)} title={b.billType === "FINAL" ? "Final bill" : "Interim bill"} number={b.billNo} dateText={when(b.generatedAt)} backHref={paths.admission(a.id)} backLabel="Back to the account">
      <PrintFacts facts={[["Patient", a.patientName], ["UHID", a.uhid], ["IP no.", a.ipNo], ["Admitted on", when(a.admittedAt)]]} />
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Category</TableHead>
            {byCategory ? (
              <>
                <TableHead className="text-right">Gross</TableHead>
                <TableHead className="text-right">Discount</TableHead>
                <TableHead className="text-right">Net</TableHead>
              </>
            ) : (
              <>
                <TableHead>Particulars</TableHead>
                <TableHead className="text-right">Amount</TableHead>
              </>
            )}
          </TableRow>
        </TableHeader>
        <TableBody>
          {b.lines.map((l, i) => (
            <TableRow key={i}>
              <TableCell>{l.category}</TableCell>
              {byCategory ? (
                <>
                  <TableCell className="text-right tabular-nums">{formatRupees(l.gross)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatRupees(l.discount)}</TableCell>
                </>
              ) : (
                <TableCell className="text-muted-foreground">{l.description}</TableCell>
              )}
              <TableCell className="text-right tabular-nums">{formatRupees(l.amount)}</TableCell>
            </TableRow>
          ))}
          {row("Gross charges", formatRupees(b.gross))}
          {Number(b.lineDiscount) > 0 && row("Item discounts", `- ${formatRupees(b.lineDiscount)}`)}
          {Number(b.accountDiscount) > 0 && row("Account discount", `- ${formatRupees(b.accountDiscount)}`)}
          {row("Payable", formatRupees(b.netPayable), true)}
          {row("Received", formatRupees(b.received))}
          {row(Number(b.balance) < 0 ? "Credit with the patient" : "Outstanding", formatRupees(Math.abs(Number(b.balance))), true)}
          {Number(b.depositHeld) > 0 && row("Security deposit held", formatRupees(b.depositHeld))}
        </TableBody>
      </Table>
      <p className="text-xs text-muted-foreground">{b.billType === "FINAL" ? "The final bill of the admission, as at the time above." : "An interim statement as at the time above; it is not the final bill."} Prepared by {b.generatedByName}.</p>
    </PrintSheet>
  );
}
