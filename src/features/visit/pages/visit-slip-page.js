import { forbidden, notFound } from "next/navigation";
import { FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PrintFacts, PrintSheet } from "@/components/common/print-sheet";
import { hasPermission, requirePagePermission, requireUser } from "@/lib/auth";
import { campusNameOf } from "@/lib/print/campus-name";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { patientService } from "@/features/patient/services/patientService";
import { ageSexText } from "@/features/patient/rules/patient-normalize";
import { visitService } from "@/features/visit/services/visitService";

export const metadata = { title: "Visit slip — Ahanex" };

const dmy = (iso) => iso.split("-").reverse().join("/");
const time = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
const MODE = { CASH: "Cash", UPI: "UPI", CARD: "Card" };

// The slip the patient takes to the doctor, and the receipt of what was paid for the visit: token or time, doctor, the fees and the payments.
export default async function VisitSlipPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "VISIT.ACCESS"); // this page
  let visit;
  let record;
  try {
    visit = await visitService.get(actor, id); // View right and campus checked in the service
    record = await patientService.get(actor, visit.patientId);
  } catch (error) {
    if (error?.code === "VISIT_NOT_FOUND" || error?.code === "PATIENT_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const { patient } = record;
  const cancelled = visit.status === "CANCELLED";
  const hasReg = Number(visit.registrationFee) > 0;
  const canPrint = hasPermission(actor, "VISIT.PRINT");

  return (
    <PrintSheet campusName={campusNameOf(actor)} title="Visit slip and receipt" number={visit.visitNo} dateText={dmy(visit.visitDate)} backHref={`/clinic/patients/${patient.id}`} backLabel="Back to the patient" status={cancelled ? "Cancelled" : null} canPrint={canPrint}>
      {canPrint && (
        <div className="flex justify-end print:hidden">
          <Button asChild variant="outline" size="sm">
            <a href={`/api/visits/${visit.id}/receipt`} target="_blank" rel="noreferrer">
              <FileText /> Receipt PDF
            </a>
          </Button>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-md border p-4">
        <div className="flex flex-col">
          <span className="text-xs text-muted-foreground uppercase">{visit.tokenNo ? "Token" : "Time"}</span>
          <span className="font-heading text-4xl font-bold tabular-nums">{visit.tokenNo ?? `${visit.slotStart}–${visit.slotEnd}`}</span>
        </div>
        <div className="flex flex-col text-right text-sm">
          <span className="font-medium">{visit.doctorName}</span>
          <span className="text-muted-foreground">
            {visit.sessionName} · {dmy(visit.visitDate)}
          </span>
        </div>
      </div>

      <PrintFacts
        facts={[
          ["Patient", patient.fullName],
          ["UHID", patient.uhid],
          ["Age / sex", ageSexText(patient, new Date(), { unit: "years" })],
          ["Mobile", patient.mobileNo],
          ["Visit", visit.visitType === "NEW" ? "New patient" : "Revisit"],
        ]}
      />

      <table className="w-full border-collapse text-sm">
        <tbody>
          {hasReg && (
            <tr className="border-b">
              <td className="py-1.5">Registration fee</td>
              <td className="py-1.5 text-right tabular-nums">{formatRupees(visit.registrationFee)}</td>
            </tr>
          )}
          <tr className="border-b">
            <td className="py-1.5">Consultation fee</td>
            <td className="py-1.5 text-right tabular-nums">{formatRupees(visit.consultationFee)}</td>
          </tr>
          <tr className="font-semibold">
            <td className="py-1.5">Total</td>
            <td className="py-1.5 text-right tabular-nums">{formatRupees(visit.totalAmount)}</td>
          </tr>
          <tr>
            <td className="py-1 text-muted-foreground">Paid (less refunds)</td>
            <td className="py-1 text-right tabular-nums">{formatRupees(visit.heldAmount)}</td>
          </tr>
          {!cancelled && Number(visit.balance) > 0 && (
            <tr className="font-semibold">
              <td className="py-1">Balance due</td>
              <td className="py-1 text-right tabular-nums">{formatRupees(visit.balance)}</td>
            </tr>
          )}
        </tbody>
      </table>

      {visit.payments.length > 0 && (
        <section className="flex flex-col gap-1">
          <h2 className="text-sm font-semibold">Payments received</h2>
          <table className="w-full border-collapse text-sm">
            <tbody>
              {visit.payments.map((p) => (
                <tr key={p.id} className="border-b">
                  <td className="py-1 pr-2 font-mono text-xs">{p.receiptNo}</td>
                  <td className="py-1 pr-2 text-muted-foreground">{time(p.receivedAt)}</td>
                  <td className="py-1 pr-2">
                    {MODE[p.mode] ?? p.mode}
                    {p.reference ? ` · ${p.reference}` : ""}
                  </td>
                  <td className="py-1 text-right tabular-nums">{formatRupees(p.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {visit.refunds.length > 0 && (
        <section className="flex flex-col gap-1 rounded-md border border-destructive/40 p-3 text-sm">
          <h2 className="font-semibold text-destructive">Refunds</h2>
          <ul>
            {visit.refunds.map((r) => (
              <li key={r.id}>
                <span className="font-mono text-xs">{r.refundNo}</span> · {formatRupees(r.amount)} by {MODE[r.mode] ?? r.mode}
                {r.reference ? ` · ${r.reference}` : ""} · {time(r.refundedAt)}. Reason: {r.reason}
              </li>
            ))}
          </ul>
        </section>
      )}
    </PrintSheet>
  );
}
