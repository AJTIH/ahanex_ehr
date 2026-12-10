import { forbidden, notFound, redirect } from "next/navigation";
import { PrintFacts, PrintSheet } from "@/components/common/print-sheet";
import { holdsAnywhere, requireUser } from "@/lib/auth";
import { campusNameOf } from "@/lib/print/campus-name";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { ageSexText } from "@/features/patient/rules/patient-normalize";
import { ipPartBillService } from "@/features/ip-part-bill/services/ipPartBillService";
import { MoneyBlock } from "../components/part-bill-view";
import { paths } from "../constants/part-bill-constants";

export const metadata = { title: "Part bill — Ahanex" };

const first = (v) => (Array.isArray(v) ? v[0] : v);
const dmy = (iso) => iso.split("-").reverse().join("/");
const when = (date) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(date);

// The part bill on paper: the same figures as the screen, headed as not being a numbered bill.
export default async function PartBillPrintPage({ params, searchParams }) {
  const { id } = await params;
  const raw = await searchParams;
  const actor = await requireUser();
  if (!holdsAnywhere(actor, "IP.PARTBILL.PRINT")) forbidden();
  let r;
  try {
    r = await ipPartBillService.forPrint(actor, id, first(raw.upTo));
  } catch (error) {
    if (error?.code === "ADMISSION_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    if (error?.code === "IP_PART_BILL_DISCHARGING") redirect(paths.home);
    throw error;
  }
  const { patient: p, upTo, partBill } = r;
  return (
    <PrintSheet campusName={campusNameOf(actor)} title="Part bill — not a numbered bill" dateText={`up to ${dmy(upTo)} · printed ${when(new Date())}`} backHref={paths.patient(p.ipNo, upTo)} backLabel="Back to the part bill">
      <PrintFacts
        facts={[
          ["Patient", p.patientName],
          ["Age / gender", ageSexText(p)],
          ["UHID", p.uhid],
          ["IP no.", p.ipNo],
          ["Bed", p.bedLabel],
          ["Consultant", p.consultantName],
          ["Admitted on", dmy(r.admittedOn)],
          ["Up to", dmy(upTo)],
        ]}
      />
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b text-left">
            <th className="py-1.5 font-medium">Category</th>
            <th className="py-1.5 text-right font-medium">Gross</th>
            <th className="py-1.5 text-right font-medium">Discount</th>
            <th className="py-1.5 text-right font-medium">Net</th>
          </tr>
        </thead>
        <tbody>
          {partBill.categories.length === 0 && (
            <tr>
              <td colSpan={4} className="py-4 text-center text-muted-foreground">Nothing is charged up to this date.</td>
            </tr>
          )}
          {partBill.categories.map((c) => (
            <tr key={c.category} className="border-b">
              <td className="py-1.5">{c.category}</td>
              <td className="py-1.5 text-right tabular-nums">{formatRupees(c.gross)}</td>
              <td className="py-1.5 text-right tabular-nums">{Number(c.discount) > 0 ? formatRupees(c.discount) : "—"}</td>
              <td className="py-1.5 text-right tabular-nums">{formatRupees(c.net)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="font-semibold">
            <td className="py-1.5">Total</td>
            <td className="py-1.5 text-right tabular-nums">{formatRupees(partBill.totals.gross)}</td>
            <td className="py-1.5 text-right tabular-nums">{formatRupees(partBill.totals.discount)}</td>
            <td className="py-1.5 text-right tabular-nums">{formatRupees(partBill.totals.net)}</td>
          </tr>
        </tfoot>
      </table>
      <MoneyBlock account={partBill.account} />
      <p className="text-xs text-muted-foreground">This is a statement of the charges so far, not a bill. Money is received only at the advance desk.</p>
    </PrintSheet>
  );
}
