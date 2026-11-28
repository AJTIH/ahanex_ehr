import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { departmentApproverService } from "@/features/department/services/departmentApproverService";
import { DepartmentApproversPanel } from "../components/department-approvers-panel";

export const metadata = { title: "Heads and incharges — Ahanex" };

export default async function ManageDepartmentApproversPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "DEPARTMENT_APPROVER.ACCESS");
  let view;
  try {
    view = await departmentApproverService.list(actor, id); // DEPARTMENT.VIEW in scope
  } catch (error) {
    if (error?.code === "DEPARTMENT_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to heads and incharges">
          <Link href="/department-approvers">
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">{view.department.name}</h1>
          <p className="text-sm text-muted-foreground">Head, incharge and acting incharge, with dates.</p>
        </div>
      </header>
      <DepartmentApproversPanel view={view} />
    </div>
  );
}
