import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { designationService } from "@/features/designation/services/designationService";
import { DesignationForm } from "../components/designation-form";

export const metadata = { title: "Edit Designation — Ahanex" };

export default async function EditDesignationPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "DESIGNATION.ACCESS"); // the menu itself

  let designation;
  try {
    designation = await designationService.get(actor, id); // View right + data scope
  } catch (error) {
    if (error?.code === "DESIGNATION_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const options = await designationService.formOptions(actor);
  const canManage = holdsAnywhere(actor, "DESIGNATION.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to designations">
          <Link href="/designations">
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">{canManage ? "Edit designation" : "View designation"}</h1>
          <p className="text-sm text-muted-foreground">{designation.name}</p>
        </div>
      </header>

      <DesignationForm designation={designation} options={options} readOnly={!canManage} />
    </div>
  );
}
