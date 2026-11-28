import Link from "next/link";
import { forbidden } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BackButton } from "@/components/common/back-button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { holidayService } from "@/features/holiday/services/holidayService";
import { HolidayInfoDialog } from "../components/holiday-info-dialog";
import { HolidayInstitutionSelect } from "../components/holiday-institution-select";
import { HolidayYearSelect } from "../components/holiday-year-select";
import { HolidaysTable } from "../components/holidays-table";

export const metadata = { title: "Holidays — Ahanex" };

export default async function HolidayPage({ searchParams }) {
  const { year: yearParam, organizationId: organizationParam } = await searchParams;
  const first = (value) => (Array.isArray(value) ? value[0] : value);
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.HOLIDAY.ACCESS"); // the menu itself
  let result;
  let organizations;
  try {
    // An empty or invalid ?year= falls back to the campus's current year (Asia/Kolkata) inside the service; an invalid ?organizationId= means all.
    [result, organizations] = await Promise.all([
      holidayService.list(actor, { year: first(yearParam), organizationId: first(organizationParam), page: 1, pageSize: 200 }),
      holidayService.listInstitutions(actor),
    ]);
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const { items, year, organizationId } = result;
  const canAdd = holdsAnywhere(actor, "HR.HOLIDAY.ADD");
  const canEdit = holdsAnywhere(actor, "HR.HOLIDAY.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <BackButton href="/settings/hrm" label="Back to HRM settings" />
          <div className="flex flex-col gap-0.5">
            <h1 className="font-heading text-2xl font-bold tracking-tight">Holidays</h1>
            <p className="text-sm text-muted-foreground">
              {items.length} {items.length === 1 ? "holiday" : "holidays"} in {year} · the yearly holiday calendar of the campus, for all institutions or limited to some.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <HolidayYearSelect year={year} organizationId={organizationId} />
          <HolidayInstitutionSelect year={year} organizationId={organizationId} organizations={organizations} />
          <HolidayInfoDialog />
          {canAdd && (
            <Button asChild>
              <Link href={`/settings/hrm/holidays/new?year=${year}`}>
                <Plus />
                <span className="max-sm:sr-only">Add holiday</span>
              </Link>
            </Button>
          )}
        </div>
      </header>
      <HolidaysTable items={items} year={year} canManage={canEdit} />
    </div>
  );
}
