import { requirePagePermission, requireUser } from "@/lib/auth";
import { SurgeryForm } from "../components/surgery-form";
import { SurgeryPageHeader } from "../components/surgery-page-header";

export const metadata = { title: "Add surgery — Ahanex" };

export default async function CreateSurgeryPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.SURGERY.ACCESS");
  await requirePagePermission(actor, "IP.SURGERY.ADD");
  return (
    <div className="flex flex-col gap-3">
      <SurgeryPageHeader title="Add surgery" description="The charges fill in when the surgery is entered for a patient." />
      <SurgeryForm />
    </div>
  );
}
