import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { earnTypeService } from "@/features/earn-type/services/earnTypeService";
import { EarnTypeForm } from "../components/earn-type-form";

export const metadata = { title: "Edit earn type — Ahanex" };

export default async function EditEarnTypePage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.EARNTYPE.ACCESS");

  let record;
  try {
    record = await earnTypeService.get(actor, id);
  } catch (error) {
    if (error?.code === "EARN_TYPE_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canManage = holdsAnywhere(actor, "HR.EARNTYPE.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to earn types">
          <Link href="/settings/hrm/earn-types">
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">{canManage ? "Edit" : "View"} earn type</h1>
          <p className="text-sm text-muted-foreground">{record.name}</p>
        </div>
      </header>
      <EarnTypeForm record={record} readOnly={!canManage} />
    </div>
  );
}
