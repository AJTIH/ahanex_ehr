import Link from "next/link";
import { forbidden } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BackToSettingsButton } from "@/components/common/back-to-settings-button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { departmentService } from "@/features/department/services/departmentService";
import { DepartmentInfoDialog } from "../components/department-info-dialog";
import { DepartmentsTable } from "../components/departments-table";

export const metadata = { title: "Departments — Ahanex" };

export default async function DepartmentPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "DEPARTMENT.ACCESS"); // the menu itself
  let items;
  try {
    items = await departmentService.list(actor); // View right + data scope, checked in the service
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canAdd = holdsAnywhere(actor, "DEPARTMENT.ADD");
  const canEdit = holdsAnywhere(actor, "DEPARTMENT.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <BackToSettingsButton />
          <div className="flex flex-col gap-0.5">
            <h1 className="font-heading text-2xl font-bold tracking-tight">Departments</h1>
            <p className="text-sm text-muted-foreground">
              {items.length} {items.length === 1 ? "department" : "departments"} · the units that own people, work and budgets.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <DepartmentInfoDialog />
          {canAdd && (
            <Button asChild>
              <Link href="/departments/new">
                <Plus />
                <span className="max-sm:sr-only">Add department</span>
              </Link>
            </Button>
          )}
        </div>
      </header>

      <DepartmentsTable items={items} canManage={canEdit} />
    </div>
  );
}
