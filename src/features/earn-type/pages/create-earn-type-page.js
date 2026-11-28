import Link from "next/link";
import { forbidden } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { EarnTypeForm } from "../components/earn-type-form";

export const metadata = { title: "Add earn type — Ahanex" };

export default async function CreateEarnTypePage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.EARNTYPE.ACCESS");
  if (!holdsAnywhere(actor, "HR.EARNTYPE.ADD")) forbidden();

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to earn types">
          <Link href="/settings/hrm/earn-types">
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Add earn type</h1>
          <p className="text-sm text-muted-foreground">Name the group of pay and choose whether it is earned or deducted.</p>
        </div>
      </header>
      <EarnTypeForm />
    </div>
  );
}
