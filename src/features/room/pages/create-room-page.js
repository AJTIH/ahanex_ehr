import Link from "next/link";
import { forbidden } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { roomService } from "@/features/room/services/roomService";
import { RoomForm } from "../components/room-form";

export const metadata = { title: "Add Room — Ahanex" };

export default async function CreateRoomPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "ROOM.ACCESS"); // the menu itself
  if (!holdsAnywhere(actor, "ROOM.ADD")) forbidden();
  const options = await roomService.formOptions(actor);

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to rooms">
          <Link href="/rooms">
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Add room</h1>
          <p className="text-sm text-muted-foreground">Choose the floor it is on, then name it.</p>
        </div>
      </header>

      <RoomForm options={options} />
    </div>
  );
}
