import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { Card, CardContent } from "@/components/ui/card";
import { roomRentService } from "@/features/ip-room-rent/services/roomRentService";
import { TariffView } from "../components/tariff-view";

export const metadata = { title: "Room tariff — Ahanex" };

// The daily rate of each bed category and add-on, per payer, with its history. A rate is never changed: a new rate starts from a date.
export default async function RoomTariffPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.RENTTARIFF.ACCESS"); // this page
  if (!holdsAnywhere(actor, "IP.RENTTARIFF.VIEW")) forbidden();
  const data = await roomRentService.tariff(actor);
  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">Room tariff</h1>
        <p className="text-sm text-muted-foreground">The rate per day of each bed category (and of one bed, if it differs), and of an extra bed, attendant bed or isolation, for cash, insurance, corporate and government patients.</p>
      </header>
      <Card size="sm">
        <CardContent>
          <TariffView rows={data.rows} beds={data.beds} today={data.today} canAdd={data.canAdd} />
        </CardContent>
      </Card>
    </div>
  );
}
