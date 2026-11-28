import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { employeeService } from "@/features/employee/services/employeeService";
import { probationService } from "@/features/employee/services/probationService";
import { approvalService } from "@/features/approval/services/approvalService";
import { campusToday } from "@/features/employee/rules/termRules";
import { TermHistory } from "../components/term-history";
import { ProbationPanel } from "../components/probation-panel";
import { EmployeeForm } from "../components/employee-form";

export const metadata = { title: "Edit Employee — Ahanex" };

export default async function EditEmployeePage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.EMPLOYEE.ACCESS"); // the menu itself

  let employee;
  let options;
  try {
    employee = await employeeService.get(actor, id); // View right and data scope
    options = await employeeService.formOptions(actor);
  } catch (error) {
    if (error?.code === "EMPLOYEE_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canManage = holdsAnywhere(actor, "HR.EMPLOYEE.EDIT");
  // The probation card is shown only to a user who may see it, and only when this term has one.
  const probation = holdsAnywhere(actor, "HR.PROBATION.VIEW") ? await probationService.get(actor, id).catch((error) => (error?.code === "FORBIDDEN" ? null : Promise.reject(error))) : null;

  // Approval decides who may act on the probation: required = only "send for approval"; not required = review / extend / confirm directly.
  const approvalRequired = probation ? await approvalService.isRequired("PROBATION_CONFIRMATION") : true;
  const openRequest = probation && !probation.confirmedOn ? (await approvalService.openRequestsFor(actor, "PROBATION_CONFIRMATION", [employee.id])).get(Number(employee.id)) ?? null : null;
  // The Contract card's "Send for approval - contract renewal": only for someone who may renew this term, and only while it has a contract that ends.
  let renewal = null;
  const mayRenew = holdsAnywhere(actor, "HR.RENEWAL.EDIT") && holdsAnywhere(actor, "HR.RENEWAL.VIEW");
  if (mayRenew && employee.status === "ACTIVE" && employee.term_end && employee.stage !== "PERMANENT") {
    try {
      const [categories, contractApprovalRequired, open] = await Promise.all([
        employeeService.renewalCategories(actor),
        approvalService.isRequired("CONTRACT_RENEWAL"),
        approvalService.openRequestsFor(actor, "CONTRACT_RENEWAL", [employee.id]),
      ]);
      renewal = { categories, approvalRequired: contractApprovalRequired, openRequest: open.get(Number(employee.id)) ?? null };
    } catch (error) {
      if (error?.code !== "FORBIDDEN") throw error; // not allowed for this employee: no button
    }
  }
  const term = { stage: employee.stage, categoryName: employee.category_name, termStart: employee.term_start, termEnd: employee.term_end, status: employee.status };
  const hasContract = employee.status === "ACTIVE" && Boolean(employee.term_end) && employee.stage !== "PERMANENT";

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to employees">
          <Link href="/hr/employees">
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-1 flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">{canManage ? "Edit employee" : "View employee"}</h1>
          <p className="text-sm text-muted-foreground">
            {employee.full_name} · Emp No {employee.employee_no}
          </p>
        </div>
        {holdsAnywhere(actor, "HR.PROFILE.ACCESS") && (
          <Button asChild variant="outline" size="sm">
            <Link href={`/hr/employees/${employee.id}/profile`}>Profile</Link>
          </Button>
        )}
      </header>

      <EmployeeForm employee={employee} options={options} readOnly={!canManage} />

      {/* One card for what is due: the Contract and the Probation, each colored by how close its date is. */}
      {(probation || hasContract) && (
        <ProbationPanel
          employeeId={employee.id}
          employee={{ name: employee.full_name, empNo: employee.employee_no }}
          probation={probation}
          term={term}
          today={campusToday()}
          canEdit={holdsAnywhere(actor, "HR.PROBATION.EDIT")}
          approvalRequired={approvalRequired}
          openRequest={openRequest}
          renewal={renewal}
        />
      )}

      <TermHistory terms={employee.terms} currentId={employee.id} />

      <Card>
        <CardHeader>
          <CardTitle>Organization, department and designation history</CardTitle>
          <CardDescription>Newest first. Rows are never changed or removed.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Organization</TableHead>
                  <TableHead>Department</TableHead>
                  <TableHead>Designation</TableHead>
                  <TableHead>From</TableHead>
                  <TableHead>To</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {employee.assignments.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="h-16 text-center text-muted-foreground">
                      No history yet.
                    </TableCell>
                  </TableRow>
                ) : (
                  employee.assignments.map((a) => (
                    <TableRow key={a.id} className={a.effective_to ? "text-muted-foreground" : undefined}>
                      <TableCell>{a.organization_name}</TableCell>
                      <TableCell>{a.department_name}</TableCell>
                      <TableCell>{a.designation_name}</TableCell>
                      <TableCell className="font-mono text-xs">{a.effective_from}</TableCell>
                      <TableCell className={a.effective_to ? "font-mono text-xs" : "font-medium"}>{a.effective_to ?? "Current"}</TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
