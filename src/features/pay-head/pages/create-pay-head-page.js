import Link from "next/link";
import { forbidden } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { earnTypeService } from "@/features/earn-type/services/earnTypeService";
import { PayHeadForm } from "../components/pay-head-form";

export const metadata = { title: "Add pay head — Ahanex" };

export default async function CreatePayHeadPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.PAYHEAD.ACCESS");
  if (!holdsAnywhere(actor, "HR.PAYHEAD.ADD")) forbidden();
  const earnTypes = (await earnTypeService.listActive(actor)).map((t) => ({ id: Number(t.id), name: t.name, kind: t.kind }));

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to pay heads">
          <Link href="/settings/hrm/pay-heads">
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Add pay head</h1>
          <p className="text-sm text-muted-foreground">Name the item of pay, choose its earn type and what it counts toward.</p>
        </div>
      </header>
      <PayHeadForm earnTypes={earnTypes} />
    </div>
  );
}
