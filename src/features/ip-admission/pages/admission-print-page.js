import { forbidden, notFound } from "next/navigation";
import { PrintFacts, PrintSheet } from "@/components/common/print-sheet";
import { holdsAnywhere, requireUser } from "@/lib/auth";
import { campusNameOf } from "@/lib/print/campus-name";
import { ageSexText } from "@/features/patient/rules/patient-normalize";
import { ipAdmissionService } from "@/features/ip-admission/services/ipAdmissionService";
import { LABELS, paths } from "../constants/ip-admission-constants";

export const metadata = { title: "Admission form — Ahanex" };

const dmy = (iso) => (iso ? iso.split("-").reverse().join("/") : null);
const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

// The admission form on an A4 sheet (the patient, the admission, the doctors, the bystander, the documents received and the signature lines).
export default async function AdmissionPrintPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  if (!holdsAnywhere(actor, "IP.ADMISSION.PRINT")) forbidden();
  let a;
  try {
    a = await ipAdmissionService.printDocument(actor, id);
  } catch (error) {
    if (error?.code === "ADMISSION_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const received = new Map(a.documents.map((d) => [d.kind, d]));

  return (
    <PrintSheet campusName={campusNameOf(actor)} title="Admission form" number={a.ipNo} dateText={dmy(a.admittedAt.slice(0, 10))} backHref={paths.admission(a.id)} backLabel="Back to the admission" status={a.status === "CANCELLED" ? "Cancelled" : null}>
      <PrintFacts
        facts={[
          ["Patient", a.patient.fullName],
          ["UHID", a.patient.uhid],
          ["Age / sex", ageSexText(a.patient, new Date(), { unit: "years" })],
          ["Mobile", a.patient.mobileNo],
          ["Admitted on", when(a.admittedAt)],
          ["Type / source", `${LABELS.type[a.admissionType] ?? a.admissionType} / ${LABELS.source[a.admissionSource] ?? a.admissionSource}`],
          ["Department", a.departmentName],
          ["Admitting doctor", a.admittingDoctorName],
          ["Consultant", a.consultantDoctorName],
          ["Referring doctor", a.referringDoctorName],
          ["Payment", LABELS.insurance[a.insuranceType] ?? a.insuranceType],
          ["Expected discharge", dmy(a.expectedDischargeDate)],
        ]}
      />
      <section className="flex flex-col gap-1">
        <h2 className="text-sm font-semibold">Provisional diagnosis</h2>
        <p className="text-sm">{a.provisionalDiagnosis}</p>
      </section>
      <section className="flex flex-col gap-1">
        <h2 className="text-sm font-semibold">Reason for hospitalization</h2>
        <p className="text-sm whitespace-pre-wrap">{a.admissionReason}</p>
      </section>
      <section className="flex flex-col gap-1">
        <h2 className="text-sm font-semibold">Bystander</h2>
        <PrintFacts
          facts={[
            ["Name", a.bystanderName],
            ["Relationship", a.bystanderRelationship],
            ["Mobile", a.bystanderMobile],
            ["Address", a.bystanderAddress],
          ]}
        />
      </section>
      <section className="flex flex-col gap-1">
        <h2 className="text-sm font-semibold">Documents</h2>
        <ul className="grid gap-x-6 gap-y-0.5 text-sm sm:grid-cols-2">
          {Object.entries(LABELS.document).map(([kind, label]) => (
            <li key={kind}>
              <span className="font-mono">[{received.get(kind)?.receivedAt ? "x" : " "}]</span> {label}
            </li>
          ))}
        </ul>
      </section>
      <div className="mt-10 grid grid-cols-2 gap-8 text-center text-sm">
        <div className="border-t pt-2">Patient / bystander signature</div>
        <div className="border-t pt-2">Admitting officer</div>
      </div>
    </PrintSheet>
  );
}
