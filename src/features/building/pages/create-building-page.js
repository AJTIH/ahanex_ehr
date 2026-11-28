import Link from "next/link";
import { forbidden } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { buildingService } from "@/features/building/services/buildingService";
import { BuildingForm } from "../components/building-form";

export const metadata = { title: "Add Building — Ahanex" };

export default async function CreateBuildingPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "BUILDING.ACCESS"); // the menu itself
  if (!holdsAnywhere(actor, "BUILDING.ADD")) forbidden();
  let options;
  try {
    options = await buildingService.formOptions(actor);
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to buildings">
          <Link href="/buildings">
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Add building</h1>
          <p className="text-sm text-muted-foreground">Name the building. Its code is generated when you save.</p>
        </div>
      </header>

      <BuildingForm options={options} />
    </div>
  );
}
