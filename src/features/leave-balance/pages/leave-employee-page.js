import { forbidden, notFound } from "next/navigation";
import { BackButton } from "@/components/common/back-button";
import { holdsAnywhere, requireUser, resolveScope } from "@/lib/auth";
import { parsePage } from "@/lib/pagination";
import { campusToday } from "@/features/employee/rules/termRules";
import { leaveLedgerService } from "@/features/leave-balance/services/leaveLedgerService";
import { LeaveEmployeeView } from "../components/leave-employee-view";

export const metadata = { title: "Employee leave — Ahanex" };

// HRM -> Leave -> Balances -> one employee. No menu right is required here: an employee may open their OWN leave record, and anyone else
// needs HR.LEAVE.VIEW covering the record. The service decides (and says not found for an unknown id); this page only maps its refusals.
// Opening balance and Adjust are offered to a holder of HR.LEAVE.ADJUST for the whole campus (the service checks it again on save).
export default async function LeaveEmployeePage({ params, searchParams }) {
  const actor = await requireUser();
  const { employmentId } = await params;
  if (!/^[1-9]\d{0,9}$/.test(String(employmentId))) notFound(); // 0 and leading zeros are not ids (404, not a validation error)
  const query = (await searchParams) ?? {};

  let data;
  try {
    data = await leaveLedgerService.getEmployee(actor, Number(employmentId), { page: parsePage(query.page) });
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    if (error?.code === "NOT_FOUND") notFound();
    throw error;
  }
  const canAdjust = resolveScope(actor, "HR.LEAVE.ADJUST").all;
  const canSeeList = holdsAnywhere(actor, "HR.LEAVE.ACCESS");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        {canSeeList && <BackButton href="/hr/leave/balances" label="Back to leave balances" />}
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Leave</h1>
          <p className="text-sm text-muted-foreground">What this employee is allowed, what has been credited and used, and every entry in the leave ledger.</p>
        </div>
      </header>
      <LeaveEmployeeView data={data} canAdjust={canAdjust} today={campusToday()} basePath={`/hr/leave/balances/${data.header.employmentId}`} />
    </div>
  );
}
