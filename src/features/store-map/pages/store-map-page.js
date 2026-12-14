import { forbidden } from "next/navigation";
import { BackToSettingsButton } from "@/components/common/back-to-settings-button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { STORE_MODULES } from "@/features/inventory/constants/inventory-constants";
import { storeMapService } from "@/features/store-map/services/storeMapService";
import { StoreMapTable } from "../components/store-map-table";

export const metadata = { title: "Store map — Ahanex" };

export default async function StoreMapPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "INV.STOREMAP.ACCESS"); // the menu itself
  let data;
  try {
    data = await storeMapService.list(actor); // View right checked in the service
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canEdit = holdsAnywhere(actor, "INV.STOREMAP.EDIT");
  const rows = Object.entries(STORE_MODULES).map(([moduleCode, { label }]) => ({
    moduleCode,
    label,
    stores: data.map.filter((m) => m.moduleCode === moduleCode),
  }));

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <BackToSettingsButton />
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Store map</h1>
          <p className="text-sm text-muted-foreground">Which store or stores each module draws stock from, and its default.</p>
        </div>
      </header>

      <StoreMapTable rows={rows} canEdit={canEdit} />
    </div>
  );
}
