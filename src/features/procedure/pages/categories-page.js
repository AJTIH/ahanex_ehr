import Link from "next/link";
import { forbidden } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BackButton } from "@/components/common/back-button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { procedureService } from "@/features/procedure/services/procedureService";
import { categoriesPath } from "../constants/procedure-constants";
import { CategoriesTable } from "../components/categories-table";

export const metadata = { title: "Procedure categories — Ahanex" };

export default async function CategoriesPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "CLINIC.PROCCAT.ACCESS"); // the menu itself
  let items;
  try {
    items = await procedureService.listCategories(actor); // View right checked in the service
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canAdd = holdsAnywhere(actor, "CLINIC.PROCCAT.ADD");
  const canEdit = holdsAnywhere(actor, "CLINIC.PROCCAT.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <BackButton href="/clinic" label="Back to Clinic" />
          <div className="flex flex-col gap-0.5">
            <h1 className="font-heading text-2xl font-bold tracking-tight">Procedure categories</h1>
            <p className="text-sm text-muted-foreground">
              {items.length} {items.length === 1 ? "procedure category" : "procedure categories"} · a heading inside a procedure group.
            </p>
          </div>
        </div>
        {canAdd && (
          <Button asChild>
            <Link href={`${categoriesPath}/new`}>
              <Plus />
              <span className="max-sm:sr-only">Add category</span>
            </Link>
          </Button>
        )}
      </header>

      <CategoriesTable items={items} canEdit={canEdit} />
    </div>
  );
}
