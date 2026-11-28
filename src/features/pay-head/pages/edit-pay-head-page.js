import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { earnTypeService } from "@/features/earn-type/services/earnTypeService";
import { payHeadService } from "@/features/pay-head/services/payHeadService";
import { PayHeadForm } from "../components/pay-head-form";

export const metadata = { title: "Edit pay head — Ahanex" };

export default async function EditPayHeadPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.PAYHEAD.ACCESS");

  let record;
  try {
    record = await payHeadService.get(actor, id);
  } catch (error) {
    if (error?.code === "PAY_HEAD_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canManage = holdsAnywhere(actor, "HR.PAYHEAD.EDIT");
  const earnTypes = (await earnTypeService.listActive(actor)).map((t) => ({ id: Number(t.id), name: t.name, kind: t.kind }));
  // The earn type the head already sits under stays choosable even if it was deactivated since.
  if (!earnTypes.some((t) => t.id === Number(record.earn_type_id))) earnTypes.push({ id: Number(record.earn_type_id), name: record.earn_type_name, kind: record.kind });

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to pay heads">
          <Link href="/settings/hrm/pay-heads">
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">{canManage ? "Edit" : "View"} pay head</h1>
          <p className="text-sm text-muted-foreground">{record.name}</p>
        </div>
      </header>
      <PayHeadForm record={record} earnTypes={earnTypes} readOnly={!canManage} />
    </div>
  );
}
