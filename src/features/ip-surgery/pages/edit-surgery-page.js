import { notFound } from "next/navigation";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { surgeryService } from "@/features/ip-surgery/services/surgeryService";
import { SurgeryForm } from "../components/surgery-form";
import { SurgeryPageHeader } from "../components/surgery-page-header";

export const metadata = { title: "Edit surgery — Ahanex" };

export default async function EditSurgeryPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.SURGERY.ACCESS");
  await requirePagePermission(actor, "IP.SURGERY.EDIT");
  let surgery;
  try {
    surgery = await surgeryService.get(actor, id);
  } catch (error) {
    if (error?.status === 404) notFound();
    throw error;
  }
  return (
    <div className="flex flex-col gap-3">
      <SurgeryPageHeader title="Edit surgery" description={surgery.name} />
      <SurgeryForm surgery={surgery} />
    </div>
  );
}
