import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { hasPermission, requirePagePermission, requireUser } from "@/lib/auth";
import { ipRoomTypeService } from "@/features/ip-room-type/services/ipRoomTypeService";
import { RoomTypeForm } from "../components/room-type-form";

export const metadata = { title: "Edit room type — Ahanex" };

export default async function EditRoomTypePage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.ROOMTYPE.ACCESS"); // the menu itself
  await requirePagePermission(actor, "IP.ROOMTYPE.VIEW");
  let roomType;
  try {
    roomType = await ipRoomTypeService.get(actor, id);
  } catch (error) {
    if (error?.status === 404) notFound();
    throw error;
  }
  const form = await ipRoomTypeService.formData(actor);
  const canEdit = hasPermission(actor, "IP.ROOMTYPE.EDIT");
  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to room types">
          <Link href="/settings/ip/room-types">
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">{canEdit ? "Edit room type" : "View room type"}</h1>
          <p className="text-sm text-muted-foreground">{roomType.name}</p>
        </div>
      </header>
      <RoomTypeForm roomType={roomType} categories={form.categories} roomRentCategoryId={form.roomRentCategoryId} today={form.today} readOnly={!canEdit} />
    </div>
  );
}
