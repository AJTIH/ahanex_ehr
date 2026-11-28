import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { employmentCategoryService } from "@/features/employment-category/services/employmentCategoryService";
import { EmploymentCategoryForm } from "../components/employment-category-form";

export const metadata = { title: "Edit employment category — Ahanex" };

export default async function EditEmploymentCategoryPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.CATEGORY.ACCESS");

  let record;
  try {
    record = await employmentCategoryService.get(actor, id);
  } catch (error) {
    if (error?.code === "EMPLOYMENT_CATEGORY_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canManage = holdsAnywhere(actor, "HR.CATEGORY.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to employment categories">
          <Link href="/settings/hrm/categories">
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">{canManage ? "Edit" : "View"} employment category</h1>
          <p className="text-sm text-muted-foreground">{record.name}</p>
        </div>
      </header>
      <EmploymentCategoryForm record={record} readOnly={!canManage} />
    </div>
  );
}
