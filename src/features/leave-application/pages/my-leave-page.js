import { CalendarDays } from "lucide-react";
import { BackButton } from "@/components/common/back-button";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { LeaveBalanceTiles } from "@/features/leave-balance/components/my-leave-balance-card";
import { LeaveApplySheet } from "../components/leave-apply-sheet";
import { MyApplicationsTable } from "../components/my-applications-table";
import { leaveApplicationReadService } from "../services/leaveApplicationReadService";

export const metadata = { title: "My leave — Ahanex" };

const first = (value) => (Array.isArray(value) ? value[0] : value);

function Notice({ children }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed px-4 py-12 text-center">
      <CalendarDays className="size-8 text-muted-foreground" aria-hidden="true" />
      <p className="max-w-sm text-sm text-muted-foreground">{children}</p>
    </div>
  );
}

// HRM -> Leave -> My leave: the signed-in employee's own balances, "Apply for leave" (a sheet with a live preview of what will be counted and who will approve it),
// and their applications. Who the person is comes from the login (users.person_id), never from the URL. The menu opens with HR.MYLEAVE.ACCESS.
export default async function MyLeavePage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.MYLEAVE.ACCESS");
  const query = (await searchParams) ?? {};
  let data;
  try {
    data = await leaveApplicationReadService.getMyLeave(actor, { year: first(query.year), page: first(query.page) });
  } catch (error) {
    if (error?.code !== "VALIDATION_ERROR") throw error;
    data = await leaveApplicationReadService.getMyLeave(actor, {}); // a bad year or page in the address shows the current year
  }

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-col gap-3 rounded-2xl border bg-gradient-to-br from-primary/10 via-card to-card p-4 sm:flex-row sm:items-center sm:justify-between sm:p-6">
        <div className="flex items-start gap-2">
          <BackButton href="/hr" label="Back to HRM" />
          <div className="flex flex-col gap-1">
            <h1 className="font-heading text-2xl font-bold tracking-tight">My leave</h1>
            <p className="max-w-xl text-sm text-muted-foreground">See what you have left, apply for leave, and follow each request. Your head of department and HR approve it.</p>
          </div>
        </div>
        {data.state === "OK" && <div className="sm:shrink-0"><LeaveApplySheet types={data.types} today={data.today} /></div>}
      </header>

      {data.state === "NOT_LINKED" && <Notice>Your login is not linked to an employee. Ask HR to link it.</Notice>}
      {data.state === "NO_EMPLOYMENT" && <Notice>You have no employment record yet. Ask HR.</Notice>}
      {data.state === "OK" && (
        <>
          <section aria-label="My leave balances" className="flex flex-col gap-3">
            <h2 className="font-heading text-lg font-semibold">Balances</h2>
            <LeaveBalanceTiles cards={data.balances?.cards ?? []} />
          </section>
          <MyApplicationsTable data={data} />
        </>
      )}
    </div>
  );
}
