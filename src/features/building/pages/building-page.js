import Link from "next/link";
import { forbidden } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BackToSettingsButton } from "@/components/common/back-to-settings-button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { buildingService } from "@/features/building/services/buildingService";
import { BuildingInfoDialog } from "../components/building-info-dialog";
import { BuildingsTable } from "../components/buildings-table";

export const metadata = { title: "Buildings — Ahanex" };

export default async function BuildingPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "BUILDING.ACCESS"); // the menu itself
  let items;
  try {
    items = await buildingService.list(actor); // View right, campus-wide, checked in the service
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canAdd = holdsAnywhere(actor, "BUILDING.ADD");
  const canEdit = holdsAnywhere(actor, "BUILDING.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <BackToSettingsButton />
          <div className="flex flex-col gap-0.5">
            <h1 className="font-heading text-2xl font-bold tracking-tight">Buildings</h1>
            <p className="text-sm text-muted-foreground">
              {items.length} {items.length === 1 ? "building" : "buildings"} · the buildings of the campus.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <BuildingInfoDialog />
          {canAdd && (
            <Button asChild>
              <Link href="/buildings/new">
                <Plus />
                <span className="max-sm:sr-only">Add building</span>
              </Link>
            </Button>
          )}
        </div>
      </header>

      <BuildingsTable items={items} canManage={canEdit} />
    </div>
  );
}
