import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BackButton } from "@/components/common/back-button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { getHrMaster, hrMasterPath } from "@/features/hr-master/constants/hr-masters";
import { hrMasterService } from "@/features/hr-master/services/hrMasterService";
import { HrMasterInfoDialog } from "../components/hr-master-info-dialog";
import { HrMastersTable } from "../components/hr-masters-table";

export async function generateMetadata({ params }) {
  const { kind } = await params;
  const master = getHrMaster(kind);
  return { title: `${master?.title ?? "HR masters"} — Ahanex` };
}

// One list page for all the HR lookup masters; `kind` in the URL picks the list. An unknown kind is a 404, never SQL.
export default async function HrMasterPage({ params }) {
  const { kind } = await params;
  const master = getHrMaster(kind);
  if (!master) notFound();

  const actor = await requireUser();
  await requirePagePermission(actor, `${master.permission}.ACCESS`); // the menu itself
  let items;
  try {
    items = await hrMasterService.list(actor, master.key); // View right, campus-wide, checked in the service
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canAdd = holdsAnywhere(actor, `${master.permission}.ADD`);
  const canEdit = holdsAnywhere(actor, `${master.permission}.EDIT`);

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <BackButton href="/hr" label="Back to HRM" />
          <div className="flex flex-col gap-0.5">
            <h1 className="font-heading text-2xl font-bold tracking-tight">{master.title}</h1>
            <p className="text-sm text-muted-foreground">
              {items.length} {items.length === 1 ? master.singular : master.plural} · {master.lead}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <HrMasterInfoDialog master={master} />
          {canAdd && (
            <Button asChild>
              <Link href={`${hrMasterPath(master)}/new`}>
                <Plus />
                <span className="max-sm:sr-only">Add {master.singular}</span>
              </Link>
            </Button>
          )}
        </div>
      </header>

      <HrMastersTable masterKey={master.key} items={items} canManage={canEdit} />
    </div>
  );
}
