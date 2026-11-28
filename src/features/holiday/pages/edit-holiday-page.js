import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { holidayService } from "@/features/holiday/services/holidayService";
import { HolidayForm } from "../components/holiday-form";

export const metadata = { title: "Edit holiday — Ahanex" };

export default async function EditHolidayPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.HOLIDAY.ACCESS");

  let record;
  try {
    record = await holidayService.get(actor, id);
  } catch (error) {
    if (error?.code === "HOLIDAY_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canManage = holdsAnywhere(actor, "HR.HOLIDAY.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to holidays">
          <Link href={`/settings/hrm/holidays?year=${record.holiday_date.slice(0, 4)}`}>
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">{canManage ? "Edit" : "View"} holiday</h1>
          <p className="text-sm text-muted-foreground">{record.name}</p>
        </div>
      </header>
      <HolidayForm record={record} readOnly={!canManage} />
    </div>
  );
}
