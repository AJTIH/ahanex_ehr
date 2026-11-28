import Link from "next/link";
import { forbidden } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { employeeService } from "@/features/employee/services/employeeService";
import { EmployeeForm } from "../components/employee-form";

export const metadata = { title: "Add Employee — Ahanex" };

export default async function CreateEmployeePage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.EMPLOYEE.ACCESS"); // the menu itself
  if (!holdsAnywhere(actor, "HR.EMPLOYEE.ADD")) forbidden();
  let options;
  try {
    options = await employeeService.formOptions(actor);
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to employees">
          <Link href="/hr/employees">
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Add employee</h1>
          <p className="text-sm text-muted-foreground">Enter the person and where they work. The employee number is generated when you save.</p>
        </div>
      </header>

      <EmployeeForm options={options} />
    </div>
  );
}
