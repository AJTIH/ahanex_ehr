import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { Card, CardContent } from "@/components/ui/card";
import { ipStationService } from "@/features/ip-station/services/ipStationService";
import { StationMaster } from "../components/station-master";

export const metadata = { title: "Nursing stations — Ahanex" };

// The nursing stations: a fixed group of rooms, mapped to a department. The buildings, floors and rooms are set under Settings.
export default async function StationsPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.STATION.ACCESS"); // this page
  if (!holdsAnywhere(actor, "IP.STATION.VIEW")) forbidden();
  const { stations, departments, freeRooms, canAdd, canEdit } = await ipStationService.list(actor);
  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">Nursing stations</h1>
        <p className="text-sm text-muted-foreground">Floor → rooms → station. A station is a fixed group of rooms, mapped to a department. A patient belongs to the station of the room the bed is in.</p>
      </header>
      <Card size="sm">
        <CardContent>
          <StationMaster stations={stations} departments={departments} freeRooms={freeRooms} rights={{ canAdd, canEdit }} />
        </CardContent>
      </Card>
    </div>
  );
}
