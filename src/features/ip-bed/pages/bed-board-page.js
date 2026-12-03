import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { ipBedService } from "@/features/ip-bed/services/ipBedService";
import { BedBoard } from "../components/bed-board";

export const metadata = { title: "Bed board — Ahanex" };

// The live bed board: every bed by building, floor and room with its status and who lies in it.
export default async function BedBoardPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.BED.ACCESS"); // this page
  if (!holdsAnywhere(actor, "IP.BED.VIEW")) forbidden();
  const { beds, counts } = await ipBedService.board(actor);
  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">Bed board</h1>
        <p className="text-sm text-muted-foreground">Live bed availability. Use the menu of a bed to allocate a patient, transfer a patient or change the status (cleaning, maintenance, blocked, reserved).</p>
      </header>
      <BedBoard beds={beds} counts={counts} rights={{ canAllocate: holdsAnywhere(actor, "IP.BEDALLOC.ADD"), canManage: holdsAnywhere(actor, "IP.BED.EDIT"), canOpenAdmission: holdsAnywhere(actor, "IP.ADMISSION.VIEW") }} />
    </div>
  );
}
