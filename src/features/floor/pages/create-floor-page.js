import Link from "next/link";
import { forbidden } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { floorService } from "@/features/floor/services/floorService";
import { FloorForm } from "../components/floor-form";

export const metadata = { title: "Add Floor — Ahanex" };

export default async function CreateFloorPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "FLOOR.ACCESS"); // the menu itself
  if (!holdsAnywhere(actor, "FLOOR.ADD")) forbidden();
  const options = await floorService.formOptions(actor);

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to floors">
          <Link href="/floors">
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Add floor</h1>
          <p className="text-sm text-muted-foreground">Choose the building it is in, then name it and give its level.</p>
        </div>
      </header>

      <FloorForm options={options} />
    </div>
  );
}
