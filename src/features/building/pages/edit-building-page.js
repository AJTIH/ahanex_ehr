import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { buildingService } from "@/features/building/services/buildingService";
import { BuildingForm } from "../components/building-form";

export const metadata = { title: "Edit Building — Ahanex" };

export default async function EditBuildingPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "BUILDING.ACCESS"); // the menu itself

  let building;
  try {
    building = await buildingService.get(actor, id); // View right, campus-wide
  } catch (error) {
    if (error?.code === "BUILDING_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const options = await buildingService.formOptions(actor);
  const canManage = holdsAnywhere(actor, "BUILDING.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to buildings">
          <Link href="/buildings">
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">{canManage ? "Edit building" : "View building"}</h1>
          <p className="text-sm text-muted-foreground">{building.name}</p>
        </div>
      </header>

      <BuildingForm building={building} options={options} readOnly={!canManage} />
    </div>
  );
}
