import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { procedureService } from "@/features/procedure/services/procedureService";
import { ProcedureForm } from "../components/procedure-form";
import { proceduresPath } from "../constants/procedure-constants";

export const metadata = { title: "Add procedure — Ahanex" };

export default async function CreateProcedurePage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "CLINIC.PROCEDURE.ACCESS"); // the menu itself
  if (!holdsAnywhere(actor, "CLINIC.PROCEDURE.ADD")) forbidden();
  let options;
  try {
    options = await procedureService.procedureFormOptions(actor);
  } catch (error) {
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
          <h1 className="font-heading text-2xl font-bold tracking-tight">Add procedure</h1>
          <p className="text-sm text-muted-foreground">Link it to a group and category and set its rate.</p>
        </div>
      </header>

      <ProcedureForm options={options} />
    </div>
  );
}
