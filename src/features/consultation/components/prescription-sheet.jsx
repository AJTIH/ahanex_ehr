import { PrintFacts, PrintSheet } from "@/components/common/print-sheet";
import { ageSexText } from "@/features/patient/rules/patient-normalize";
import { REQUEST_SCHEDULE_LABELS } from "../constants/consultation-constants";

const dmy = (iso) => iso.split("-").reverse().join("/");
const dash = <span className="text-muted-foreground">—</span>;

// The prescription handed to the patient, on screen and as a printed copy (A4): the patient, the diagnosis (not on a counter copy), the medicines,
// the procedures requested, the advice, the follow-up and the doctor's signature block.
//   doc: consultationService.prescriptionDocument()    campusName    backHref / backLabel: where Back goes
export function PrescriptionSheet({ doc, campusName, backHref, backLabel }) {
  const { visit, doctor, patient } = doc;
  const procedures = doc.procedures ?? [];
  return (
    <PrintSheet campusName={campusName} title="Prescription" number={visit.visitNo} dateText={dmy(visit.visitDate)} backHref={backHref} backLabel={backLabel}>
      <PrintFacts
        facts={[
          ["Patient", patient.fullName],
          ["UHID", patient.uhid],
          ["Age / sex", ageSexText(patient, new Date(), { unit: "years" })],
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
                <tr key={i} className="break-inside-avoid border-b align-top">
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

      {[["Procedures advised", procedures, "Procedure"], ["Investigations advised", doc.investigations ?? [], "Investigation"]].map(([title, list, noun]) => list.length > 0 && (
        <section key={noun} className="flex flex-col gap-1">
          <h2 className="text-sm font-semibold">{title}</h2>
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground uppercase">
                <th className="w-8 py-1.5 pr-2 font-medium">#</th>
                <th className="py-1.5 pr-2 font-medium">{noun}</th>
                <th className="py-1.5 pr-2 font-medium">When</th>
                <th className="py-1.5 pr-2 text-right font-medium">Days / sessions</th>
                <th className="py-1.5 font-medium">Instructions</th>
              </tr>
            </thead>
            <tbody>
              {list.map((p, i) => (
                <tr key={i} className="break-inside-avoid border-b align-top">
                  <td className="py-1.5 pr-2 tabular-nums text-muted-foreground">{i + 1}</td>
                  <td className="py-1.5 pr-2 font-medium">{p.name}</td>
                  <td className="py-1.5 pr-2">{REQUEST_SCHEDULE_LABELS[p.schedule] ?? p.schedule}</td>
                  <td className="py-1.5 pr-2 text-right tabular-nums">{p.sessions ?? dash}</td>
                  <td className="py-1.5">{p.instructions ?? dash}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}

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
