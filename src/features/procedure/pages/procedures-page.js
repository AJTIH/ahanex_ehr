import Link from "next/link";
import { forbidden } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BackButton } from "@/components/common/back-button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { procedureService } from "@/features/procedure/services/procedureService";
import { proceduresPath } from "../constants/procedure-constants";
import { ProceduresTable } from "../components/procedures-table";

export const metadata = { title: "Procedures — Ahanex" };

export default async function ProceduresPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "CLINIC.PROCEDURE.ACCESS"); // the menu itself
  let items;
  try {
    items = await procedureService.listProcedures(actor); // View right checked in the service
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canAdd = holdsAnywhere(actor, "CLINIC.PROCEDURE.ADD");
  const canEdit = holdsAnywhere(actor, "CLINIC.PROCEDURE.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <BackButton href="/clinic" label="Back to Clinic" />
          <div className="flex flex-col gap-0.5">
            <h1 className="font-heading text-2xl font-bold tracking-tight">Procedures</h1>
            <p className="text-sm text-muted-foreground">
              {items.length} {items.length === 1 ? "procedure" : "procedures"} · what the clinic bills, with its rate.
            </p>
          </div>
        </div>
        {canAdd && (
          <Button asChild>
            <Link href={`${proceduresPath}/new`}>
              <Plus />
              <span className="max-sm:sr-only">Add procedure</span>
            </Link>
          </Button>
        )}
      </header>

      <ProceduresTable items={items} canEdit={canEdit} />
    </div>
  );
}
