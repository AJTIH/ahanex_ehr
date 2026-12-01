import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { patientService } from "@/features/patient/services/patientService";
import { patientDocumentService } from "@/features/patient/services/patientDocumentService";
import { PatientForm } from "../components/patient-form";
import { toFormValues } from "../components/patient-form-payload";

export const metadata = { title: "Edit patient — Ahanex" };

export default async function EditPatientPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "PATIENT.UPDATE.ACCESS"); // this page
  if (!holdsAnywhere(actor, "PATIENT.EDIT")) forbidden();

  let record;
  let options;
  try {
    // Edit right and campus are checked in the service.
    [record, options] = await Promise.all([patientService.getForEdit(actor, id), patientService.formOptions(actor)]);
  } catch (error) {
    if (error?.code === "PATIENT_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const { patient, address, contact } = record;
  const savedDocuments = await patientDocumentService.list(actor, patient.id); // { canView: false } without the Document View right

  // The lists offer active choices only; the patient's current category (or relationship) stays selectable even if it was deactivated since.
  const categories = patient.categoryId == null || options.categories.some((c) => c.id === patient.categoryId)
    ? options.categories
    : [...options.categories, { id: patient.categoryId, name: `${patient.categoryName} (no longer in use)` }];
  const relationships =
    !contact || options.relationships.some((r) => r.id === contact.relationshipId)
      ? options.relationships
      : [...options.relationships, { id: contact.relationshipId, name: `${contact.relationshipName} (no longer in use)` }];

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to the patient">
          <Link href={`/clinic/patients/${patient.id}`}>
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Edit patient</h1>
          <p className="text-sm text-muted-foreground">
            {patient.fullName} · {patient.uhid}. Allergies and medical history are edited on the patient record.
          </p>
        </div>
      </header>

      <PatientForm
        canOpenRecord={holdsAnywhere(actor, "PATIENT.RECORD.ACCESS")}
        options={{ categories, relationships }}
        initial={{ id: patient.id, uhid: patient.uhid, ids: patient.ids, values: toFormValues({ patient, address, contact }) }}
        rights={{ canPhoto: holdsAnywhere(actor, "PATIENT.PHOTO.EDIT"), canAddDocuments: holdsAnywhere(actor, "PATIENT.DOCUMENT.ADD"), canRevealIds: holdsAnywhere(actor, "PATIENT.ID.VIEW") }}
        savedDocuments={savedDocuments}
        viewerName={actor.displayName}
        savedPhotoUrl={patient.photoFileName ? `/api/patients/${patient.id}/photo?v=${patient.photoFileName}` : null}
      />
    </div>
  );
}
