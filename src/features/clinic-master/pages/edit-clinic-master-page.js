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
  return { title: `Edit ${master?.singular ?? "record"} — Ahanex` };
}

export default async function EditClinicMasterPage({ params }) {
  const { kind, id } = await params;
  const master = getClinicMaster(kind);
  if (!master) notFound();

  const actor = await requireUser();
  await requirePagePermission(actor, `${master.permission}.ACCESS`); // the menu itself

  let record;
  let departments = [];
  let specialities = [];
  try {
    record = await clinicMasterService.get(actor, master.key, id); // View right, campus-wide
    departments = await clinicMasterService.departmentChoices(actor, master.key); // [] for a list without a department link
    specialities = await clinicMasterService.specialityChoices(actor, master.key); // [] for a list without a speciality link
  } catch (error) {
    if (error?.code === "CLINIC_MASTER_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canManage = holdsAnywhere(actor, `${master.permission}.EDIT`);
  // The record's own department stays selectable even if it was deactivated since.
  if (record.department_id && !departments.some((d) => d.id === Number(record.department_id))) {
    departments = [...departments, { id: Number(record.department_id), name: record.department_name }];
  }

  if (record.speciality_id && !specialities.some((s) => s.id === Number(record.speciality_id))) {
    specialities = [...specialities, { id: Number(record.speciality_id), name: record.speciality_name }];
  }

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label={`Back to ${master.plural}`}>
          <Link href={clinicMasterPath(master)}>
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">
            {canManage ? "Edit" : "View"} {master.singular}
          </h1>
          <p className="text-sm text-muted-foreground">{record.name}</p>
        </div>
      </header>

      <ClinicMasterForm masterKey={master.key} record={record} departments={departments} specialities={specialities} readOnly={!canManage} />
    </div>
  );
}
