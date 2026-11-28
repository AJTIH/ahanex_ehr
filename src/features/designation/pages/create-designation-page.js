import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { forbidden } from "next/navigation";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { designationService } from "@/features/designation/services/designationService";
import { DesignationForm } from "../components/designation-form";

export const metadata = { title: "Add Designation — Ahanex" };

export default async function CreateDesignationPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "DESIGNATION.ACCESS"); // the menu itself
  if (!holdsAnywhere(actor, "DESIGNATION.ADD")) forbidden();
  let options;
  try {
    options = await designationService.formOptions(actor);
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to designations">
          <Link href="/designations">
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Add designation</h1>
          <p className="text-sm text-muted-foreground">Create a job title inside one of the campus organizations.</p>
        </div>
      </header>

      <DesignationForm options={options} />
    </div>
  );
}
