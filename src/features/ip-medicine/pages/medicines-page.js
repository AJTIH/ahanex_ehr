import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { ipMedicineService } from "@/features/ip-medicine/services/ipMedicineService";
import { MedicineOverview } from "../components/medicine-overview";

export const metadata = { title: "Medicine usage — Ahanex" };

// The medicine desk: doses due, orders waiting for the pharmacy, and what each admission is charged for medicine.
export default async function MedicinesPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.MEDICINE.ACCESS"); // this page
  if (!holdsAnywhere(actor, "IP.MEDICINE.VIEW")) forbidden();
  const data = await ipMedicineService.overview(actor);
  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">Medicine usage</h1>
        <p className="text-sm text-muted-foreground">The doctor orders, the pharmacy issues from the batches, and the nurse records each dose given. Issuing and giving are separate steps.</p>
      </header>
      <MedicineOverview {...data} />
    </div>
  );
}
