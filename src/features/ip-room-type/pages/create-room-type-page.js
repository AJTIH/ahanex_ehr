import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { ipRoomTypeService } from "@/features/ip-room-type/services/ipRoomTypeService";
import { RoomTypeForm } from "../components/room-type-form";

export const metadata = { title: "Add room type — Ahanex" };

export default async function CreateRoomTypePage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.ROOMTYPE.ACCESS"); // the menu itself
  await requirePagePermission(actor, "IP.ROOMTYPE.ADD");
  const form = await ipRoomTypeService.formData(actor);
  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to room types">
          <Link href="/settings/ip/room-types">
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Add room type</h1>
          <p className="text-sm text-muted-foreground">Name the room type and set the rate of each charge head.</p>
        </div>
      </header>
      <RoomTypeForm categories={form.categories} roomRentCategoryId={form.roomRentCategoryId} today={form.today} />
    </div>
  );
}
