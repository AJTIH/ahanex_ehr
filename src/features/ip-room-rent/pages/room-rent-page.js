import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { Card, CardContent } from "@/components/ui/card";
import { roomRentService } from "@/features/ip-room-rent/services/roomRentService";
import { RentOverview } from "../components/rent-overview";

export const metadata = { title: "Room rent — Ahanex" };

// The admissions that stand and the room rent charged to each so far. The rent is worked out from the bed allocations, the policy and the tariff.
export default async function RoomRentPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.ROOMRENT.ACCESS"); // this page
  if (!holdsAnywhere(actor, "IP.ROOMRENT.VIEW")) forbidden();
  const { admissions, canRun } = await roomRentService.overview(actor);
  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">Room rent</h1>
        <p className="text-sm text-muted-foreground">Daily accommodation charges, worked out from where each patient lay, the billing policy and the room tariff. Open an admission for its lines, discounts and add-ons.</p>
      </header>
      <Card size="sm">
        <CardContent>
          <RentOverview admissions={admissions} canRun={canRun} />
        </CardContent>
      </Card>
    </div>
  );
}
