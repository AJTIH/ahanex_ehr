import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { procedureService } from "@/features/procedure/services/procedureService";
import { CategoryForm } from "../components/category-form";
import { categoriesPath } from "../constants/procedure-constants";

export const metadata = { title: "Edit procedure category — Ahanex" };

export default async function EditCategoryPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "CLINIC.PROCCAT.ACCESS"); // the menu itself
  const canEdit = holdsAnywhere(actor, "CLINIC.PROCCAT.EDIT");
  let category;
  let groups;
  try {
    category = await procedureService.getCategory(actor, id); // View right and campus checked in the service
    groups = await procedureService.categoryFormOptions(actor, { includeGroupId: category.groupId });
  } catch (error) {
    if (error?.code === "PROCEDURE_CATEGORY_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to procedure categories">
          <Link href={categoriesPath}>
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">{canEdit ? "Edit" : "View"} procedure category</h1>
          <p className="text-sm text-muted-foreground">{category.name}</p>
        </div>
      </header>

      <CategoryForm groups={groups} category={category} readOnly={!canEdit} />
    </div>
  );
}
