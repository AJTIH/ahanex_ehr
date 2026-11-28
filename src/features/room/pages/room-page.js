import Link from "next/link";
import { forbidden } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BackToSettingsButton } from "@/components/common/back-to-settings-button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { roomService } from "@/features/room/services/roomService";
import { RoomInfoDialog } from "../components/room-info-dialog";
import { RoomsTable } from "../components/rooms-table";

export const metadata = { title: "Rooms — Ahanex" };

export default async function RoomPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "ROOM.ACCESS"); // the menu itself
  let items;
  try {
    items = await roomService.list(actor); // View right, campus-wide, checked in the service
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canAdd = holdsAnywhere(actor, "ROOM.ADD");
  const canEdit = holdsAnywhere(actor, "ROOM.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <BackToSettingsButton />
          <div className="flex flex-col gap-0.5">
            <h1 className="font-heading text-2xl font-bold tracking-tight">Rooms</h1>
            <p className="text-sm text-muted-foreground">
              {items.length} {items.length === 1 ? "room" : "rooms"} · the rooms of the floors.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <RoomInfoDialog />
          {canAdd && (
            <Button asChild>
              <Link href="/rooms/new">
                <Plus />
                <span className="max-sm:sr-only">Add room</span>
              </Link>
            </Button>
          )}
        </div>
      </header>

      <RoomsTable items={items} canManage={canEdit} />
    </div>
  );
}
