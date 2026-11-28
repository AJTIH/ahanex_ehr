import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { departmentService } from "@/features/department/services/departmentService";
import { departmentApproverService } from "@/features/department/services/departmentApproverService";
import { DepartmentApproversPanel } from "../components/department-approvers-panel";
import { DepartmentForm } from "../components/department-form";

export const metadata = { title: "Edit Department — Ahanex" };

export default async function EditDepartmentPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "DEPARTMENT.ACCESS"); // the menu itself

  let department;
  try {
    department = await departmentService.get(actor, id); // View right + data scope
  } catch (error) {
    if (error?.code === "DEPARTMENT_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const [options, approvers] = await Promise.all([departmentService.formOptions(actor), departmentApproverService.list(actor, id)]);
  const canManage = holdsAnywhere(actor, "DEPARTMENT.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to departments">
          <Link href="/departments">
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">{canManage ? "Edit department" : "View department"}</h1>
          <p className="text-sm text-muted-foreground">{department.name}</p>
        </div>
      </header>

      <DepartmentForm department={department} options={options} readOnly={!canManage} />

      {/* Who answers for this department (OQ14): dated head / incharge rows. */}
      <DepartmentApproversPanel view={approvers} />
    </div>
  );
}
