import Link from "next/link";
import { forbidden } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { EmploymentCategoryForm } from "../components/employment-category-form";

export const metadata = { title: "Add employment category — Ahanex" };

export default async function CreateEmploymentCategoryPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "HR.CATEGORY.ACCESS");
  if (!holdsAnywhere(actor, "HR.CATEGORY.ADD")) forbidden();

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to employment categories">
          <Link href="/settings/hrm/categories">
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Add employment category</h1>
          <p className="text-sm text-muted-foreground">Choose the stage, the length of one term and the rules that follow it.</p>
        </div>
      </header>
      <EmploymentCategoryForm />
    </div>
  );
}
