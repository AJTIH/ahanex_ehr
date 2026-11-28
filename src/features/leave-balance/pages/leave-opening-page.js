import { forbidden, notFound } from "next/navigation";
import { BackButton } from "@/components/common/back-button";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { parsePage, parsePageSize } from "@/lib/pagination";
import { leaveOpeningBulkService } from "@/features/leave-balance/services/leaveOpeningBulkService";
import { OpeningBalancesGrid } from "../components/opening-balances-grid";
import { OpeningFilters } from "../components/opening-filters";

export const metadata = { title: "Opening balances — Ahanex" };

const first = (value) => (Array.isArray(value) ? value[0] : value);
const idOf = (value) => {
  const n = Number.parseInt(first(value), 10);
  return Number.isInteger(n) && n >= 1 ? n : undefined;
};

// HRM -> Leave -> Opening balances (old leave): choose an organization or department (child departments are included unless switched off), type what each
// employee had on the date of the balance, save the page in bulk, or download the Excel template and import it. The Leave menu opens it (HR.LEAVE.ACCESS);
// the service needs HR.LEAVE.ADJUST held campus-wide, as the single opening dialog does (anything else is the 403 page).
export default async function LeaveOpeningPage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.LEAVE.ACCESS");
  const query = (await searchParams) ?? {};
  const selected = {
    organizationId: idOf(query.organizationId) ?? null,
    departmentId: idOf(query.departmentId) ?? null,
    includeChildren: first(query.children) !== "0",
    q: String(first(query.q) ?? "").trim().slice(0, 60),
  };

  let sheet;
  try {
    sheet = await leaveOpeningBulkService.listSheet(actor, { ...selected, page: parsePage(query.page), pageSize: query.size ? parsePageSize(query.size) : undefined });
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    if (error?.code === "NOT_FOUND") notFound();
    throw error;
  }
  const chosen = selected.departmentId != null || selected.organizationId != null;
  const templateParams = new URLSearchParams();
  if (selected.organizationId) templateParams.set("organizationId", String(selected.organizationId));
  if (selected.departmentId) templateParams.set("departmentId", String(selected.departmentId));
  templateParams.set("includeChildren", selected.includeChildren ? "1" : "0");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <BackButton href="/hr" label="Back to HRM" />
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Opening balances (old leave)</h1>
          <p className="text-sm text-muted-foreground">
            The leave each employee had on the day before the new credits start. Choose a department, type the days from the old system and save, or use the Excel template.
            A balance that is already recorded is locked; correct it with an adjustment.
          </p>
        </div>
      </header>

      <OpeningFilters key={JSON.stringify(selected)} selected={selected} organizations={sheet.organizations} departments={sheet.departments} />
      <OpeningBalancesGrid
        key={`${selected.organizationId}-${selected.departmentId}-${selected.includeChildren}`}
        sheet={sheet}
        chosen={chosen}
        templateHref={chosen && selected.departmentId ? `/api/leave/opening/template?${templateParams.toString()}` : null}
        params={{ organizationId: selected.organizationId, departmentId: selected.departmentId, children: selected.includeChildren ? "" : "0", q: selected.q }}
      />
    </div>
  );
}
