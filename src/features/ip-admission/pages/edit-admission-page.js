import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { ipAdmissionService } from "@/features/ip-admission/services/ipAdmissionService";
import { AdmissionForm } from "../components/admission-form";
import { paths } from "../constants/ip-admission-constants";

export const metadata = { title: "Edit admission — Ahanex" };

// What can change after the admission: the consultant, the referring doctor, the diagnosis and reason, the bystander, the payment, the expected discharge.
export default async function EditAdmissionPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.ADMISSION.ACCESS"); // this page
  if (!holdsAnywhere(actor, "IP.ADMISSION.EDIT")) forbidden();
  let admission;
  let options;
  try {
    admission = await ipAdmissionService.get(actor, id);
    options = await ipAdmissionService.editOptions(actor);
  } catch (error) {
    if (error?.code === "ADMISSION_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  if (admission.status !== "ADMITTED") {
    return (
      <p role="alert" className="rounded-lg border p-4 text-sm">
        A cancelled admission cannot be changed.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to the admission">
          <Link href={paths.admission(admission.id)}>
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Edit {admission.ipNo}</h1>
          <p className="text-sm text-muted-foreground">The IP number, the patient, the date and the department do not change.</p>
        </div>
      </header>
      <AdmissionForm options={options} admission={admission} />
    </div>
  );
}
