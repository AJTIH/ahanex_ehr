import { forbidden } from "next/navigation";
import { BackButton } from "@/components/common/back-button";
import { requireUser } from "@/lib/auth";
import { parsePage, parsePageSize } from "@/lib/pagination";
import { FitPageSize } from "@/components/common/fit-page-size";
import { leaveLedgerService } from "@/features/leave-balance/services/leaveLedgerService";
import { AwaitingHrTable } from "../components/awaiting-hr-table";

export const metadata = { title: "Leave awaiting HR — Ahanex" };

// HRM -> Leave -> Awaiting HR: the old balances waiting for HR's decision after an employee's category changed (the policy "HR decides").
// Needs HR.LEAVE.ADJUST for the whole campus; the service enforces it and this page maps its refusal. The rows per page fit the
// window height (FitPageSize puts ?size= in the URL; without it the service uses 25).
export default async function AwaitingHrPage({ searchParams }) {
  const actor = await requireUser();
  const query = (await searchParams) ?? {};

  let result;
  try {
    result = await leaveLedgerService.listAwaiting(actor, { page: parsePage(query.page), pageSize: query.size ? parsePageSize(query.size) : undefined });
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }

  const size = query.size ? result.pageSize : "";

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <BackButton href="/hr" label="Back to HRM" />
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Awaiting HR</h1>
          <p className="text-sm text-muted-foreground">
            Leave left over from an employee&apos;s old category. Carry some or all of it into the new leave year, or let it lapse. Each decision needs a reason and is kept in the ledger.
          </p>
        </div>
      </header>
      <FitPageSize tableId="awaiting-hr-table" current={result.pageSize} />
      <AwaitingHrTable items={result.items} truncated={result.truncated} page={result.page} pageSize={result.pageSize} total={result.total} params={{ size }} />
    </div>
  );
}
