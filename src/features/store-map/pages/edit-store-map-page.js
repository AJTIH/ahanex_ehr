import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { STORE_MODULES } from "@/features/inventory/constants/inventory-constants";
import { storeMapService } from "@/features/store-map/services/storeMapService";
import { STORE_MAP_PATH } from "../constants/store-map-constants";
import { StoreMapForm } from "../components/store-map-form";

export const metadata = { title: "Edit store map — Ahanex" };

export default async function EditStoreMapPage({ params }) {
  const { moduleCode } = await params;
  const storeModule = Object.hasOwn(STORE_MODULES, moduleCode) ? STORE_MODULES[moduleCode] : null;
  if (!storeModule) notFound();
  const actor = await requireUser();
  await requirePagePermission(actor, "INV.STOREMAP.ACCESS"); // the menu itself
  const canEdit = holdsAnywhere(actor, "INV.STOREMAP.EDIT");
  let data;
  try {
    data = await storeMapService.list(actor); // View right checked in the service
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to Store map">
          <Link href={STORE_MAP_PATH}>
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">{canEdit ? "Edit" : "View"} store map</h1>
          <p className="text-sm text-muted-foreground">{storeModule.label}</p>
        </div>
      </header>

      <StoreMapForm
        moduleCode={moduleCode}
        moduleLabel={storeModule.label}
        stores={data.departmentsByModule[moduleCode] ?? []}
        mapped={data.map.filter((m) => m.moduleCode === moduleCode)}
        readOnly={!canEdit}
      />
    </div>
  );
}
