import { forbidden, notFound } from "next/navigation";
import { PrintFacts, PrintSheet } from "@/components/common/print-sheet";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { campusNameOf } from "@/lib/print/campus-name";
import { ageInYears } from "@/features/patient/rules/patient-normalize";
import { consultationService } from "@/features/consultation/services/consultationService";
import { paths } from "../constants/consultation-constants";

export const metadata = { title: "Prescription — Ahanex" };

const dmy = (iso) => iso.split("-").reverse().join("/");
const GENDER = { MALE: "Male", FEMALE: "Female", OTHER: "Other" };
const dash = <span className="text-muted-foreground">—</span>;

// The prescription handed to the patient, on screen and as a printed copy. Only for a completed consultation; opening it is audited.
export default async function PrescriptionPage({ params }) {
  const { visitId } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "OPD.QUEUE.ACCESS"); // this page
  let doc;
  let problem = null;
  try {
    doc = await consultationService.prescriptionDocument(actor, visitId); // View right and campus checked in the service
  } catch (error) {
    if (error?.code === "VISIT_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    if (error?.code === "VALIDATION_ERROR") problem = error.message;
    else throw error;
  }
  if (problem) {
    return (
      <div className="mx-auto flex max-w-3xl flex-col gap-3">
        <p role="alert" className="rounded-lg border p-4 text-sm">
          {problem}
        </p>
      </div>
    );
  }
  const { visit, doctor, patient } = doc;

  return (
    <PrintSheet campusName={campusNameOf(actor)} title="Prescription" number={visit.visitNo} dateText={dmy(visit.visitDate)} backHref={paths.record(visit.id)} backLabel="Back to the consultation">
      <PrintFacts
        facts={[
          ["Patient", patient.fullName],
          ["UHID", patient.uhid],
          ["Age / sex", `${ageInYears(patient.dateOfBirth)} years · ${GENDER[patient.gender] ?? patient.gender}`],
          ["Doctor", doctor?.fullName ?? visit.doctorName],
        ]}
      />

      {doc.diagnoses.length > 0 && (
        <section className="flex flex-col gap-1">
          <h2 className="text-sm font-semibold">Diagnosis</h2>
          <p className="text-sm">{doc.diagnoses.join("; ")}</p>
        </section>
      )}

      <section className="flex flex-col gap-1">
        <h2 className="text-sm font-semibold">Rx</h2>
        {doc.prescriptions.length === 0 ? (
          <p className="text-sm text-muted-foreground">No medicines prescribed.</p>
        ) : (
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground uppercase">
                <th className="w-8 py-1.5 pr-2 font-medium">#</th>
                <th className="py-1.5 pr-2 font-medium">Medicine</th>
                <th className="py-1.5 pr-2 font-medium">Dose</th>
                <th className="py-1.5 pr-2 font-medium">Frequency</th>
                <th className="py-1.5 pr-2 font-medium">Duration</th>
                <th className="py-1.5 font-medium">Instructions</th>
              </tr>
            </thead>
            <tbody>
              {doc.prescriptions.map((p, i) => (
                <tr key={i} className="border-b align-top">
                  <td className="py-1.5 pr-2 tabular-nums text-muted-foreground">{i + 1}</td>
                  <td className="py-1.5 pr-2 font-medium">
                    {p.medicineName}
                    {p.quantity != null && <span className="block text-xs font-normal text-muted-foreground">Quantity {p.quantity}</span>}
                  </td>
                  <td className="py-1.5 pr-2">{p.dose ?? dash}</td>
                  <td className="py-1.5 pr-2">{p.frequency ?? dash}</td>
                  <td className="py-1.5 pr-2">{p.duration ?? dash}</td>
                  <td className="py-1.5">{p.instructions ?? dash}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {doc.advice && (
        <section className="flex flex-col gap-1">
          <h2 className="text-sm font-semibold">Advice</h2>
          <p className="text-sm whitespace-pre-wrap">{doc.advice}</p>
        </section>
      )}
      {doc.followUpDate && (
        <p className="text-sm">
          <span className="font-semibold">Follow-up:</span> {dmy(doc.followUpDate)}
        </p>
      )}

      <div className="mt-8 ml-auto flex w-64 flex-col items-center gap-0.5 border-t pt-2 text-center text-sm">
        <span className="font-medium">{doctor?.fullName ?? visit.doctorName}</span>
        {doctor?.qualification && <span className="text-xs text-muted-foreground">{doctor.qualification}</span>}
        {doctor?.registrationNo && <span className="text-xs text-muted-foreground">Reg. no. {doctor.registrationNo}</span>}
      </div>
    </PrintSheet>
  );
}
