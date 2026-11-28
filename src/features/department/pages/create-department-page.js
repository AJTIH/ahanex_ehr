import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { forbidden } from "next/navigation";
import { departmentService } from "@/features/department/services/departmentService";
import { DepartmentForm } from "../components/department-form";

export const metadata = { title: "Add Department — Ahanex" };

export default async function CreateDepartmentPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "DEPARTMENT.ACCESS"); // the menu itself
  if (!holdsAnywhere(actor, "DEPARTMENT.ADD")) forbidden();
  let options;
  try {
    options = await departmentService.formOptions(actor);
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to departments">
          <Link href="/departments">
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Add department</h1>
          <p className="text-sm text-muted-foreground">Create a department inside one of the campus organizations.</p>
        </div>
      </header>

      <DepartmentForm options={options} />
    </div>
  );
}
