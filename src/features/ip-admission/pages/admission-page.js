import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft, ClipboardList, Pencil, Printer } from "lucide-react";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ageSexText } from "@/features/patient/rules/patient-normalize";
import { ipAdmissionService } from "@/features/ip-admission/services/ipAdmissionService";
import { AdmissionBedCard } from "@/features/ip-bed/components/admission-bed-card";
import { CancelAdmissionButton, DocumentsChecklist } from "../components/admission-actions";
import { LABELS, STATUS_LABELS, paths } from "../constants/ip-admission-constants";

export const metadata = { title: "Admission — Ahanex" };

const dmy = (iso) => (iso ? iso.split("-").reverse().join("/") : null);
const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

function Facts({ rows }) {
  return (
    <dl className="grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
      {rows.map(([label, value]) => (
        <div key={label} className="flex gap-2">
          <dt className="w-36 shrink-0 text-muted-foreground">{label}</dt>
          <dd className="min-w-0 font-medium break-words whitespace-pre-wrap">{value || <span className="font-normal text-muted-foreground">—</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

// One admission: who, when, doctors, diagnosis, bystander, payment and the documents checklist. Reading it is audited by the service.
export default async function AdmissionPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.ADMISSION.ACCESS"); // this page
  let a;
  try {
    a = await ipAdmissionService.get(actor, id); // View right and campus checked in the service
  } catch (error) {
    if (error?.code === "ADMISSION_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const standing = a.status === "ADMITTED";
  const canEdit = standing && holdsAnywhere(actor, "IP.ADMISSION.EDIT");

  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-wrap items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to the admissions">
          <Link href={paths.admissions}>
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="flex items-center gap-2 font-heading text-2xl font-bold tracking-tight">
            <span className="font-mono">{a.ipNo}</span>
            <Badge variant="outline" className={standing ? "border-transparent bg-chart-2/15 text-chart-2" : "border-transparent bg-muted text-muted-foreground"}>{STATUS_LABELS[a.status] ?? a.status}</Badge>
          </h1>
          <p className="text-sm text-muted-foreground">
            {a.patient.fullName} · {a.patient.uhid} · {ageSexText(a.patient, new Date(), { unit: "years" })}
          </p>
        </div>
        <div className="ml-auto flex flex-wrap gap-2">
          {holdsAnywhere(actor, "IP.CHART.ACCESS") && (
            <Button asChild variant="outline" size="sm">
              <Link href={paths.chart(a.id)}>
                <ClipboardList /> Clinical chart
              </Link>
            </Button>
          )}
          {holdsAnywhere(actor, "IP.MEDICINE.ACCESS") && (
            <Button asChild variant="outline" size="sm">
              <Link href={`/ip/admissions/${a.id}/medicines`}>Medicines</Link>
            </Button>
          )}
          {holdsAnywhere(actor, "IP.INVEST.ACCESS") && (
            <Button asChild variant="outline" size="sm">
              <Link href={`/ip/admissions/${a.id}/investigations`}>Investigations</Link>
            </Button>
          )}
          {holdsAnywhere(actor, "IP.DISCHARGE.ACCESS") && (
            <Button asChild variant="outline" size="sm">
              <Link href={`/ip/admissions/${a.id}/discharge`}>Discharge</Link>
            </Button>
          )}
          {holdsAnywhere(actor, "IP.BILL.ACCESS") && (
            <Button asChild variant="outline" size="sm">
              <Link href={`/ip/admissions/${a.id}/bill`}>IP bill</Link>
            </Button>
          )}
          {holdsAnywhere(actor, "IP.SERVICE.ACCESS") && (
            <Button asChild variant="outline" size="sm">
              <Link href={`/ip/admissions/${a.id}/services`}>Services</Link>
            </Button>
          )}
          {holdsAnywhere(actor, "IP.ROOMRENT.ACCESS") && (
            <Button asChild variant="outline" size="sm">
              <Link href={`/ip/admissions/${a.id}/rent`}>Room rent</Link>
            </Button>
          )}
          {holdsAnywhere(actor, "IP.ADMISSION.PRINT") && (
            <Button asChild variant="outline" size="sm">
              <Link href={paths.print(a.id)}>
                <Printer /> Admission form
              </Link>
            </Button>
          )}
          {canEdit && (
            <Button asChild variant="outline" size="sm">
              <Link href={paths.edit(a.id)}>
                <Pencil /> Edit
              </Link>
            </Button>
          )}
          {standing && holdsAnywhere(actor, "IP.ADMISSION.CANCEL.ADD") && <CancelAdmissionButton admission={{ id: a.id, ipNo: a.ipNo }} />}
        </div>
      </header>

      {!standing && (
        <p role="status" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive dark:text-stone-100">
          Cancelled {a.cancelledAt ? when(a.cancelledAt) : ""}. Reason: {a.cancelReason}
        </p>
      )}

      <div className="grid gap-3 lg:grid-cols-2">
        <Card size="sm">
          <CardHeader className="border-b">
            <CardTitle>Admission</CardTitle>
          </CardHeader>
          <CardContent>
            <Facts
              rows={[
                ["Admitted on", when(a.admittedAt)],
                ["Type", LABELS.type[a.admissionType] ?? a.admissionType],
                ["Source", LABELS.source[a.admissionSource] ?? a.admissionSource],
                ["Department", a.departmentName],
                ["Admitting doctor", a.admittingDoctorName],
                ["Consultant", a.consultantDoctorName],
                ["Referring doctor", a.referringDoctorName],
                ["Payment", LABELS.insurance[a.insuranceType] ?? a.insuranceType],
                ["Expected discharge", dmy(a.expectedDischargeDate)],
                ["Admitted by", a.createdByName],
              ]}
            />
          </CardContent>
        </Card>

        <Card size="sm">
          <CardHeader className="border-b">
            <CardTitle>Diagnosis and bystander</CardTitle>
          </CardHeader>
          <CardContent>
            <Facts
              rows={[
                ["Provisional diagnosis", a.provisionalDiagnosis],
                ["Reason", a.admissionReason],
                ["Bystander", a.bystanderName],
                ["Relationship", a.bystanderRelationship],
                ["Bystander mobile", a.bystanderMobile],
                ["Bystander address", a.bystanderAddress],
              ]}
            />
          </CardContent>
        </Card>
      </div>

      <AdmissionBedCard admission={{ id: a.id, ipNo: a.ipNo, patientName: a.patient.fullName, standing }} bed={a.bed} canAllocate={holdsAnywhere(actor, "IP.BEDALLOC.ADD")} />

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Documents</CardTitle>
        </CardHeader>
        <CardContent>
          <DocumentsChecklist admissionId={a.id} documents={a.documents} canEdit={canEdit} />
        </CardContent>
      </Card>
    </div>
  );
}
