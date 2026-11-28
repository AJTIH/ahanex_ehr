import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { getHrMaster, hrMasterPath } from "@/features/hr-master/constants/hr-masters";
import { hrMasterService } from "@/features/hr-master/services/hrMasterService";
import { HrMasterForm } from "../components/hr-master-form";

export async function generateMetadata({ params }) {
  const { kind } = await params;
  const master = getHrMaster(kind);
  return { title: `Add ${master?.singular ?? "record"} — Ahanex` };
}

export default async function CreateHrMasterPage({ params }) {
  const { kind } = await params;
  const master = getHrMaster(kind);
  if (!master) notFound();

  const actor = await requireUser();
  await requirePagePermission(actor, `${master.permission}.ACCESS`); // the menu itself
  if (!holdsAnywhere(actor, `${master.permission}.ADD`)) forbidden();
  const parents = master.parent ? await hrMasterService.parentOptions(actor, master.key) : [];

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label={`Back to ${master.plural}`}>
          <Link href={hrMasterPath(master)}>
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Add {master.singular}</h1>
          <p className="text-sm text-muted-foreground">{master.parent ? `Choose the ${master.parent.label.toLowerCase()} and give it a name.` : "Give it a name."}</p>
        </div>
      </header>

      <HrMasterForm masterKey={master.key} parents={parents} />
    </div>
  );
}
