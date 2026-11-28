import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { roomService } from "@/features/room/services/roomService";
import { RoomForm } from "../components/room-form";

export const metadata = { title: "Edit Room — Ahanex" };

export default async function EditRoomPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "ROOM.ACCESS"); // the menu itself

  let room;
  try {
    room = await roomService.get(actor, id); // View right, campus-wide
  } catch (error) {
    if (error?.code === "ROOM_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canManage = holdsAnywhere(actor, "ROOM.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to rooms">
          <Link href="/rooms">
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">{canManage ? "Edit room" : "View room"}</h1>
          <p className="text-sm text-muted-foreground">{room.name}</p>
        </div>
      </header>

      <RoomForm room={room} options={{ floors: [] }} readOnly={!canManage} />
    </div>
  );
}
