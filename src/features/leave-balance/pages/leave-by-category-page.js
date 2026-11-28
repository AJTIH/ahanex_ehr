import { forbidden } from "next/navigation";
import { BackButton } from "@/components/common/back-button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { leaveTypeService } from "@/features/leave-type/services/leaveTypeService";
import { employmentCategoryService } from "@/features/employment-category/services/employmentCategoryService";
import { STAGES } from "@/features/employment-category/constants/stages";
import { LeaveByCategoryTable } from "../components/leave-by-category-table";

export const metadata = { title: "Leave by category — Ahanex" };

// ?category=<id> picks the category; without it (or with an id that is not an active category) the first active category is shown.
export default async function LeaveByCategoryPage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.LEAVETYPE.ACCESS"); // the menu itself
  const { category } = (await searchParams) ?? {};
  let categories;
  let matrix = null;
  try {
    categories = (await employmentCategoryService.listActiveByStages(actor, STAGES)).map((entry) => ({ id: Number(entry.id), name: entry.name, stage: entry.stage }));
    const wanted = Number(Array.isArray(category) ? category[0] : category);
    const chosen = categories.find((entry) => entry.id === wanted) ?? categories[0];
    if (chosen) matrix = await leaveTypeService.getCategoryMatrix(actor, chosen.id);
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canEdit = holdsAnywhere(actor, "HR.LEAVETYPE.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <BackButton href="/settings/hrm" label="Back to HRM settings" />
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Leave by category</h1>
          <p className="text-sm text-muted-foreground">
            Choose an employment category to see every leave type it gets and change the rules in one place. Leave that is allowed but never credited (for example LOP) is shown as &quot;Allowed, no monthly credit&quot;.
          </p>
        </div>
      </header>
      {matrix ? (
        <LeaveByCategoryTable key={matrix.category.id} categories={categories} matrix={matrix} canManage={canEdit} />
      ) : (
        <p className="text-sm text-muted-foreground">There are no active employment categories. Add one under Employment categories first.</p>
      )}
    </div>
  );
}
