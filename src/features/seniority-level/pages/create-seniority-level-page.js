import Link from "next/link";
import { forbidden } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { SeniorityLevelForm } from "../components/seniority-level-form";

export const metadata = { title: "Add seniority level — Ahanex" };

export default async function CreateSeniorityLevelPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.SENIORITY.ACCESS");
  if (!holdsAnywhere(actor, "HR.SENIORITY.ADD")) forbidden();

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to seniority levels">
          <Link href="/settings/hrm/seniority">
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Add seniority level</h1>
          <p className="text-sm text-muted-foreground">Give the level a name and a rank. A higher rank is more senior.</p>
        </div>
      </header>
      <SeniorityLevelForm />
    </div>
  );
}
