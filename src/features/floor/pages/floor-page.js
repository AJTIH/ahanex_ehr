import Link from "next/link";
import { forbidden } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BackToSettingsButton } from "@/components/common/back-to-settings-button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { floorService } from "@/features/floor/services/floorService";
import { FloorInfoDialog } from "../components/floor-info-dialog";
import { FloorsTable } from "../components/floors-table";

export const metadata = { title: "Floors — Ahanex" };

export default async function FloorPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "FLOOR.ACCESS"); // the menu itself
  let items;
  try {
    items = await floorService.list(actor); // View right, campus-wide, checked in the service
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canAdd = holdsAnywhere(actor, "FLOOR.ADD");
  const canEdit = holdsAnywhere(actor, "FLOOR.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <BackToSettingsButton />
          <div className="flex flex-col gap-0.5">
            <h1 className="font-heading text-2xl font-bold tracking-tight">Floors</h1>
            <p className="text-sm text-muted-foreground">
              {items.length} {items.length === 1 ? "floor" : "floors"} · the floors of the buildings.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <FloorInfoDialog />
          {canAdd && (
            <Button asChild>
              <Link href="/floors/new">
                <Plus />
                <span className="max-sm:sr-only">Add floor</span>
              </Link>
            </Button>
          )}
        </div>
      </header>

      <FloorsTable items={items} canManage={canEdit} />
    </div>
  );
}
