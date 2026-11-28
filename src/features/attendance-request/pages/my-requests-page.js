import { BackButton } from "@/components/common/back-button";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { MyRequestsTable } from "../components/my-requests-table";
import { OneHourSheet } from "../components/one-hour-sheet";
import { RegularizationSheet } from "../components/regularization-sheet";
import { myRequestsReadService } from "../services/myRequestsReadService";

export const metadata = { title: "My requests — Ahanex" };

const first = (value) => (Array.isArray(value) ? value[0] : value);

function Notice({ children }) {
  return <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">{children}</p>;
}

// HRM -> Attendance -> My requests: the signed-in employee's own missed-punch requests and one-hour requests, with the two forms. Who the person is comes from the login,
// never from the address; the address holds only the year and the pages. A bad value does not break the page (the plain list is shown). The menu opens with
// HR.MYATTEND.ACCESS (the My attendance right).
export default async function MyRequestsPage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.MYATTEND.ACCESS");
  const query = (await searchParams) ?? {};
  const input = { year: first(query.year), regularizationPage: first(query.rp), permissionPage: first(query.pp) };

  let data;
  try {
    data = await myRequestsReadService.getMyRequests(actor, input);
  } catch (error) {
    if (error?.code !== "VALIDATION_ERROR") throw error;
    data = await myRequestsReadService.getMyRequests(actor, {});
  }

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-start gap-2">
        <BackButton href="/hr" label="Back to HRM" />
        <div className="flex flex-1 flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">My requests</h1>
          <p className="text-sm text-muted-foreground">Ask for a missed punch to be regularised, or to leave one hour early, and follow your requests. You can also ask from a day on My attendance.</p>
        </div>
        {data.state === "OK" && (
          <div className="flex flex-wrap gap-2">
            <RegularizationSheet />
            <OneHourSheet />
          </div>
        )}
      </header>

      {data.state === "NOT_LINKED" && <Notice>Your login is not linked to an employee record yet. Ask HR to link it.</Notice>}
      {data.state === "NO_EMPLOYMENT" && <Notice>There is no employment on your record, so there is nothing to ask for.</Notice>}
      {data.state === "OK" && <MyRequestsTable key={`${data.year}-${data.regularizations.page}-${data.permissions.page}`} data={data} />}
    </div>
  );
}
