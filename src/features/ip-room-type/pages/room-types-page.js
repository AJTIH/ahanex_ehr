import Link from "next/link";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BackToSettingsButton } from "@/components/common/back-to-settings-button";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { ipRoomTypeService } from "@/features/ip-room-type/services/ipRoomTypeService";
import { RoomTypeInfoDialog } from "../components/room-type-info-dialog";
import { RoomTypesTable } from "../components/room-types-table";

export const metadata = { title: "Room types — Ahanex" };

export default async function RoomTypesPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.ROOMTYPE.ACCESS"); // the menu itself
  await requirePagePermission(actor, "IP.ROOMTYPE.VIEW");
  const { items, canAdd, canEdit } = await ipRoomTypeService.list(actor);
  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <BackToSettingsButton />
          <div className="flex flex-col gap-0.5">
            <h1 className="font-heading text-2xl font-bold tracking-tight">Room types</h1>
            <p className="text-sm text-muted-foreground">{items.length} {items.length === 1 ? "room type" : "room types"} · each bed has one, and room rent is charged by its heads.</p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <RoomTypeInfoDialog />
          {canAdd && (
            <Button asChild>
              <Link href="/settings/ip/room-types/new">
                <Plus />
                <span className="max-sm:sr-only">Add room type</span>
              </Link>
            </Button>
          )}
        </div>
      </header>
      <RoomTypesTable items={items} canEdit={canEdit} />
    </div>
  );
}
