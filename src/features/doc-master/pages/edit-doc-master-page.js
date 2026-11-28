import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { getDocMaster, docMasterPath } from "@/features/doc-master/constants/doc-masters";
import { docMasterService } from "@/features/doc-master/services/docMasterService";
import { DocMasterForm } from "../components/doc-master-form";

export async function generateMetadata({ params }) {
  const { kind } = await params;
  const master = getDocMaster(kind);
  return { title: `Edit ${master?.singular ?? "record"} — Ahanex` };
}

export default async function EditDocMasterPage({ params }) {
  const { kind, id } = await params;
  const master = getDocMaster(kind);
  if (!master) notFound();

  const actor = await requireUser();
  await requirePagePermission(actor, `${master.permission}.ACCESS`); // the menu itself

  let record;
  try {
    record = await docMasterService.get(actor, master.key, id); // View right, campus-wide
  } catch (error) {
    if (error?.code === "DOC_MASTER_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canManage = holdsAnywhere(actor, `${master.permission}.EDIT`);

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label={`Back to ${master.plural}`}>
          <Link href={docMasterPath(master)}>
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">
            {canManage ? "Edit" : "View"} {master.singular}
          </h1>
          <p className="text-sm text-muted-foreground">{record.name}</p>
        </div>
      </header>

      <DocMasterForm masterKey={master.key} record={record} readOnly={!canManage} />
    </div>
  );
}
