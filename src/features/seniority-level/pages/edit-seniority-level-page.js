import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { seniorityLevelService } from "@/features/seniority-level/services/seniorityLevelService";
import { SeniorityLevelForm } from "../components/seniority-level-form";

export const metadata = { title: "Edit seniority level — Ahanex" };

export default async function EditSeniorityLevelPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.SENIORITY.ACCESS");

  let record;
  try {
    record = await seniorityLevelService.get(actor, id);
  } catch (error) {
    if (error?.code === "SENIORITY_LEVEL_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canManage = holdsAnywhere(actor, "HR.SENIORITY.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to seniority levels">
          <Link href="/settings/hrm/seniority">
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">{canManage ? "Edit" : "View"} seniority level</h1>
          <p className="text-sm text-muted-foreground">{record.name}</p>
        </div>
      </header>
      <SeniorityLevelForm record={record} readOnly={!canManage} />
    </div>
  );
}
