import Link from "next/link";
import { forbidden } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { ipAdmissionService } from "@/features/ip-admission/services/ipAdmissionService";
import { AdmissionForm } from "../components/admission-form";
import { paths } from "../constants/ip-admission-constants";

export const metadata = { title: "New admission — Ahanex" };

// A new admission: from a doctor's request (?request=<id>, which pre-fills the form) or direct (find the patient by UHID).
export default async function CreateAdmissionPage({ searchParams }) {
  const { request } = await searchParams;
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.ADMISSION.ACCESS"); // this page
  if (!holdsAnywhere(actor, "IP.ADMISSION.ADD")) forbidden();
  const requestId = Number(request) > 0 ? Number(request) : null;
  let options;
  let problem = null;
  try {
    options = await ipAdmissionService.formOptions(actor, { requestId });
    if (options.request && options.request.status !== "REQUESTED") problem = "That admission request has already been handled.";
    else if (options.request && options.request.consultationStatus !== "COMPLETED") problem = "The consultation of that request is not completed yet.";
  } catch (error) {
    if (error?.code === "VALIDATION_ERROR") problem = error.message;
    else throw error;
  }

  return (
    <div className="flex flex-col gap-3">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to the admissions">
          <Link href={requestId ? paths.requests : paths.admissions}>
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">New admission</h1>
          <p className="text-sm text-muted-foreground">{requestId ? "Filled from the doctor's request: check it and complete the bystander details." : "Find the patient, then fill the admission."}</p>
        </div>
      </header>
      {problem ? (
        <p role="alert" className="rounded-lg border p-4 text-sm">
          {problem}
        </p>
      ) : (
        <AdmissionForm options={options} />
      )}
    </div>
  );
}
