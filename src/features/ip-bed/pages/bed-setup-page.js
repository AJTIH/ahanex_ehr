import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { Card, CardContent } from "@/components/ui/card";
import { ipBedService } from "@/features/ip-bed/services/ipBedService";
import { BedSetup } from "../components/bed-setup";

export const metadata = { title: "Bed setup — Ahanex" };

// Beds by room: add a bed, change its category, take it out of use. The buildings, floors and rooms are set under Settings.
export default async function BedSetupPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.BED.ACCESS"); // this page
  if (!holdsAnywhere(actor, "IP.BED.VIEW")) forbidden();
  const { beds, rooms } = await ipBedService.setup(actor);
  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">Bed setup</h1>
        <p className="text-sm text-muted-foreground">Hospital → building → floor → room → bed. A bed has a number and a category (general ward, semi-private, private, ICU ...).</p>
      </header>
      <Card size="sm">
        <CardContent>
          <BedSetup beds={beds} rooms={rooms} rights={{ canAdd: holdsAnywhere(actor, "IP.BED.ADD"), canEdit: holdsAnywhere(actor, "IP.BED.EDIT") }} />
        </CardContent>
      </Card>
    </div>
  );
}
