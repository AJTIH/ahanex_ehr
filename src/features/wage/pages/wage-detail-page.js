import { forbidden, notFound } from "next/navigation";
import { LockKeyhole } from "lucide-react";
import { BackButton } from "@/components/common/back-button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { wageService } from "@/features/wage/services/wageService";
import { AddPayLineDialog } from "../components/add-pay-line-dialog";
import { CopyPayLinesButton } from "../components/copy-pay-lines-button";
import { PayLineHistory } from "../components/pay-line-history";
import { PayLinesTable } from "../components/pay-lines-table";
import { StatutoryRegistrations } from "../components/statutory-registrations";
import { WageSummary } from "../components/wage-summary";

export const metadata = { title: "Wages — Ahanex" };

export default async function WageDetailPage({ params }) {
  const { employeeId } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.WAGE.ACCESS"); // the menu itself; the keys are checked in the service

  let detail;
  try {
    detail = await wageService.get(actor, employeeId); // both keys, the data scope and one audited read
  } catch (error) {
    if (error?.code === "EMPLOYEE_NOT_FOUND" || error?.name === "ZodError") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }

  if (detail.restricted) {
    return (
      <div className="flex flex-col gap-5">
        <header className="flex items-start gap-2">
          <BackButton href="/hr/wages" label="Back to wages" />
          <h1 className="font-heading text-2xl font-bold tracking-tight">Wages</h1>
        </header>
        <Card>
          <CardHeader>
            <div className="flex items-center gap-3">
              <LockKeyhole className="size-5 text-muted-foreground" aria-hidden="true" />
              <div className="flex flex-col gap-0.5">
                <CardTitle>Wage details are restricted</CardTitle>
                <CardDescription>They need the Payroll rights and the sensitive-data switch on your account. Ask a Super Administrator or an Administrator.</CardDescription>
              </div>
            </div>
          </CardHeader>
        </Card>
      </div>
    );
  }

  const { employee, readOnly, canEdit, canCopy } = detail;
  const earnings = detail.current.filter((line) => line.kind === "EARNING");
  const deductions = detail.current.filter((line) => line.kind === "DEDUCTION");
  const editable = canEdit && !readOnly;

  return (
    <div className="flex flex-col gap-3">
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <BackButton href="/hr/wages" label="Back to wages" />
          <div className="flex flex-col gap-0.5">
            <h1 className="font-heading text-2xl font-bold tracking-tight">{employee.fullName}</h1>
            <p className="text-sm text-muted-foreground">
              Emp No <span className="font-mono">{employee.employeeNo}</span> · term from {employee.termStart}
              {employee.leftOn ? ` · left on ${employee.leftOn}` : employee.termEnd ? ` · to ${employee.termEnd}` : ""}
            </p>
          </div>
        </div>
        <div className="flex items-start gap-2">
          {editable && canCopy && <CopyPayLinesButton employeeId={employee.id} />}
          {editable && <AddPayLineDialog employeeId={employee.id} heads={detail.heads} />}
        </div>
      </header>

      {readOnly && (
        <p role="status" className="rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">
          This term has ended, so its pay lines are read only. Nothing here counts toward today&apos;s gross.
        </p>
      )}

      <WageSummary grossAmount={detail.grossAmount} recoveriesAmount={detail.recoveriesAmount} netAmount={detail.netAmount} wagesShare={detail.wagesShare} />

      <StatutoryRegistrations statutory={detail.statutory} employeeId={employee.id} canOpenProfile={holdsAnywhere(actor, "HR.PROFILE.ACCESS")} />

      <div className="grid gap-3 lg:grid-cols-2">
        <PayLinesTable title="Earnings" lines={earnings} canEdit={editable} emptyText="No earnings in force." />
        <PayLinesTable title="Deductions" lines={deductions} canEdit={editable} emptyText="No deductions in force." />
      </div>
      {detail.upcoming.length > 0 && <PayLinesTable title="Upcoming" lines={detail.upcoming} canEdit={editable} />}
      <PayLineHistory lines={detail.history} />
    </div>
  );
}
