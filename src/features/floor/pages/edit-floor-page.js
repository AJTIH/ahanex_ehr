import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { floorService } from "@/features/floor/services/floorService";
import { FloorForm } from "../components/floor-form";

export const metadata = { title: "Edit Floor — Ahanex" };

export default async function EditFloorPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "FLOOR.ACCESS"); // the menu itself

  let floor;
  try {
    floor = await floorService.get(actor, id); // View right, campus-wide
  } catch (error) {
    if (error?.code === "FLOOR_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canManage = holdsAnywhere(actor, "FLOOR.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to floors">
          <Link href="/floors">
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">{canManage ? "Edit floor" : "View floor"}</h1>
          <p className="text-sm text-muted-foreground">{floor.name}</p>
        </div>
      </header>

      <FloorForm floor={floor} options={{ buildings: [] }} readOnly={!canManage} />
    </div>
  );
}
