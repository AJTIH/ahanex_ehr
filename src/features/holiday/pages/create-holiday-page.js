import Link from "next/link";
import { forbidden } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { MAX_HOLIDAY_YEAR, MIN_HOLIDAY_YEAR } from "@/features/holiday/constants/holiday-constants";
import { HolidayForm } from "../components/holiday-form";

export const metadata = { title: "Add holiday — Ahanex" };

export default async function CreateHolidayPage({ searchParams }) {
  const { year: yearParam } = await searchParams;
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.HOLIDAY.ACCESS");
  if (!holdsAnywhere(actor, "HR.HOLIDAY.ADD")) forbidden();
  const year = Number(Array.isArray(yearParam) ? yearParam[0] : yearParam);
  const defaultYear = Number.isInteger(year) && year >= MIN_HOLIDAY_YEAR && year <= MAX_HOLIDAY_YEAR ? year : undefined;

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to holidays">
          <Link href={defaultYear ? `/settings/hrm/holidays?year=${defaultYear}` : "/settings/hrm/holidays"}>
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Add holiday</h1>
          <p className="text-sm text-muted-foreground">Give the holiday a date, a name and a type.</p>
        </div>
      </header>
      <HolidayForm defaultYear={defaultYear} />
    </div>
  );
}
