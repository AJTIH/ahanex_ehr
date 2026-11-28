import Link from "next/link";
import { forbidden } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BackButton } from "@/components/common/back-button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { employmentCategoryService } from "@/features/employment-category/services/employmentCategoryService";
import { EmploymentCategoryInfoDialog } from "../components/employment-category-info-dialog";
import { EmploymentCategoriesTable } from "../components/employment-categories-table";

export const metadata = { title: "Employment categories — Ahanex" };

export default async function EmploymentCategoryPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.CATEGORY.ACCESS"); // the menu itself
  let items;
  try {
    items = await employmentCategoryService.list(actor);
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canAdd = holdsAnywhere(actor, "HR.CATEGORY.ADD");
  const canEdit = holdsAnywhere(actor, "HR.CATEGORY.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <BackButton href="/settings/hrm" label="Back to HRM settings" />
          <div className="flex flex-col gap-0.5">
            <h1 className="font-heading text-2xl font-bold tracking-tight">Employment categories</h1>
            <p className="text-sm text-muted-foreground">
              {items.length} {items.length === 1 ? "category" : "categories"} · the kinds of employment in HR Policy - TMC.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <EmploymentCategoryInfoDialog />
          {canAdd && (
            <Button asChild>
              <Link href="/settings/hrm/categories/new">
                <Plus />
                <span className="max-sm:sr-only">Add category</span>
              </Link>
            </Button>
          )}
        </div>
      </header>
      <EmploymentCategoriesTable items={items} canManage={canEdit} />
    </div>
  );
}
