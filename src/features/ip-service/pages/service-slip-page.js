import { forbidden, notFound } from "next/navigation";
import { PrintFacts, PrintSheet } from "@/components/common/print-sheet";
import { holdsAnywhere, requireUser } from "@/lib/auth";
import { campusNameOf } from "@/lib/print/campus-name";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { ageSexText } from "@/features/patient/rules/patient-normalize";
import { ipServiceService } from "@/features/ip-service/services/ipServiceService";
import { paths } from "../constants/service-constants";

export const metadata = { title: "Service entry slip — Ahanex" };

const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
const time = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: true }).format(new Date(iso));

// The slip of one numbered service entry: the patient, the lines that were saved under the Service #, and what they come to. A cancelled line is shown struck
// through and is not in the total.
export default async function ServiceSlipPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  if (!holdsAnywhere(actor, "IP.SERVICE.PRINT")) forbidden();
  let r;
  try {
    r = await ipServiceService.slip(actor, id);
  } catch (error) {
    if (error?.code === "SERVICE_ENTRY_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const { batch, lines, patient: p, totals } = r;
  const allCancelled = lines.length > 0 && lines.every((l) => l.status === "CANCELLED");
  return (
    <PrintSheet campusName={campusNameOf(actor)} title="Service entry slip" number={batch.serviceNo} dateText={when(batch.entryAt)} backHref={paths.patient(p.ipNo)} backLabel="Back to service entry" status={allCancelled ? "Cancelled" : null}>
      <PrintFacts
        facts={[
          ["Patient", p.patientName],
          ["Age / gender", ageSexText(p)],
          ["UHID", p.uhid],
          ["IP no.", p.ipNo],
          ["Room / bed", p.bedLabel],
          ["Consultant", p.consultantName],
          ["Entered by", batch.createdByName],
        ]}
      />
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b text-left">
            <th className="py-1.5 font-medium">Time</th>
            <th className="py-1.5 font-medium">Service</th>
            <th className="py-1.5 font-medium max-sm:hidden">Doctor</th>
            <th className="py-1.5 text-right font-medium">Units</th>
            <th className="py-1.5 text-right font-medium">Rate</th>
            <th className="py-1.5 text-right font-medium">Discount</th>
            <th className="py-1.5 text-right font-medium">Net</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.id} className={`border-b align-top ${l.status === "CANCELLED" ? "text-muted-foreground line-through" : ""}`}>
              <td className="py-1.5 whitespace-nowrap">{time(l.performedAt)}</td>
              <td className="py-1.5">
                {l.procedureName}
                <span className="block text-xs text-muted-foreground">{l.categoryName}{l.status === "CANCELLED" ? " · cancelled" : ""}</span>
              </td>
              <td className="py-1.5 max-sm:hidden">{l.doctorName ?? "—"}</td>
              <td className="py-1.5 text-right tabular-nums">{l.quantity}</td>
              <td className="py-1.5 text-right tabular-nums">{formatRupees(l.rate)}</td>
              <td className="py-1.5 text-right tabular-nums">{Number(l.discountAmount) > 0 ? formatRupees(l.discountAmount) : "—"}</td>
              <td className="py-1.5 text-right tabular-nums">{formatRupees(l.netAmount)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="font-semibold">
            <td className="py-1.5" colSpan={5}>Total (lines that stand)</td>
            <td className="py-1.5 text-right tabular-nums">{formatRupees(totals.discount)}</td>
            <td className="py-1.5 text-right tabular-nums">{formatRupees(totals.net)}</td>
          </tr>
        </tfoot>
      </table>
    </PrintSheet>
  );
}
