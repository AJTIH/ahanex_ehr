import Link from "next/link";
import { Pencil, ShieldAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ageInYears } from "../rules/patient-normalize";
import { PatientPhotoEditor } from "./patient-photo-editor";
import { PatientStatusButton } from "./patient-status-button";

const GENDER_LABEL = { MALE: "Male", FEMALE: "Female", OTHER: "Other" };

// The top of the patient record: who this is at a glance, with the photo, the allergy alert (it must be impossible to miss) and the
// status action. `allergies` are the active ones.
export function PatientRecordHeader({ patient, allergies, canDeactivate, canEdit = false, canPhoto = false, today = new Date() }) {
  const age = ageInYears(patient.dateOfBirth, today);
  const severe = allergies.filter((a) => a.severity === "SEVERE").length;

  return (
    <Card>
      <CardContent className="flex flex-wrap items-center gap-4">
        <PatientPhotoEditor patientId={patient.id} version={patient.photoFileName} gender={patient.gender} canEdit={canPhoto} />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-heading text-2xl font-bold tracking-tight">{patient.fullName}</h1>
            {patient.isActive ? (
              <Badge variant="outline" className="border-transparent bg-chart-2/15 text-chart-2">Active</Badge>
            ) : (
              <Badge variant="outline" className="border-transparent bg-muted text-muted-foreground">Inactive</Badge>
            )}
          </div>
          <p className="text-sm text-muted-foreground">
            <span className="font-mono text-foreground">{patient.uhid}</span> · {patient.dobIsEstimated ? "~" : ""}
            {age} years · {GENDER_LABEL[patient.gender] ?? patient.gender} · {patient.categoryName}
          </p>
          {allergies.length > 0 && (
            <p
              role="status"
              className={`flex w-fit items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium ${severe > 0 ? "bg-chart-5/15 text-chart-5" : "bg-chart-3/15 text-chart-3"}`}
            >
              <ShieldAlert className="size-3.5" />
              {allergies.length === 1 ? "1 allergy" : `${allergies.length} allergies`}
              {severe > 0 ? ` · ${severe} severe` : ""}: {allergies.map((a) => a.allergen).join(", ")}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2">
          {canEdit && (
            <Button asChild variant="outline" size="sm">
              <Link href={`/clinic/patients/${patient.id}/edit`}>
                <Pencil /> Edit
              </Link>
            </Button>
          )}
          {canDeactivate && <PatientStatusButton patientId={patient.id} uhid={patient.uhid} isActive={patient.isActive} />}
        </div>
      </CardContent>
    </Card>
  );
}
