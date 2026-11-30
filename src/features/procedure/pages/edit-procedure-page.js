import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { procedureService } from "@/features/procedure/services/procedureService";
import { ProcedureForm } from "../components/procedure-form";
import { proceduresPath } from "../constants/procedure-constants";

export const metadata = { title: "Edit procedure — Ahanex" };

export default async function EditProcedurePage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "CLINIC.PROCEDURE.ACCESS"); // the menu itself
  const canEdit = holdsAnywhere(actor, "CLINIC.PROCEDURE.EDIT");
  let procedure;
  let options;
  try {
    procedure = await procedureService.getProcedure(actor, id); // View right and campus checked in the service
    options = await procedureService.procedureFormOptions(actor, { includeCategoryId: procedure.categoryId });
  } catch (error) {
    if (error?.code === "PROCEDURE_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to procedures">
          <Link href={proceduresPath}>
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">{canEdit ? "Edit" : "View"} procedure</h1>
          <p className="text-sm text-muted-foreground">{procedure.name}</p>
        </div>
      </header>

      <ProcedureForm options={options} procedure={procedure} readOnly={!canEdit} />
    </div>
  );
}
