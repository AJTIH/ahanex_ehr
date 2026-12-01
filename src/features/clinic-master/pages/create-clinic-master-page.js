import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { getClinicMaster, clinicMasterPath } from "@/features/clinic-master/constants/clinic-masters";
import { clinicMasterService } from "@/features/clinic-master/services/clinicMasterService";
import { ClinicMasterForm } from "../components/clinic-master-form";

export async function generateMetadata({ params }) {
  const { kind } = await params;
  const master = getClinicMaster(kind);
  return { title: `Add ${master?.singular ?? "record"} — Ahanex` };
}

export default async function CreateClinicMasterPage({ params }) {
  const { kind } = await params;
  const master = getClinicMaster(kind);
  if (!master) notFound();

  const actor = await requireUser();
  await requirePagePermission(actor, `${master.permission}.ACCESS`); // the menu itself
  if (!holdsAnywhere(actor, `${master.permission}.ADD`)) forbidden();
  const departments = await clinicMasterService.departmentChoices(actor, master.key); // [] for a list without a department link
  const specialities = await clinicMasterService.specialityChoices(actor, master.key); // [] for a list without a speciality link

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label={`Back to ${master.plural}`}>
          <Link href={clinicMasterPath(master)}>
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Add {master.singular}</h1>
          <p className="text-sm text-muted-foreground">Give it a short code and a name.</p>
        </div>
      </header>

      <ClinicMasterForm masterKey={master.key} departments={departments} specialities={specialities} />
    </div>
  );
}
