import { forbidden } from "next/navigation";
import { BackButton } from "@/components/common/back-button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { docCategoryService } from "@/features/doc-category/services/docCategoryService";
import { DocCategoryBrowser } from "../components/doc-category-browser";
import { DocCategoryInfoDialog } from "../components/doc-category-info-dialog";

export const metadata = { title: "Document categories — Ahanex" };

export default async function DocCategoryPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "DOC.CATEGORY.ACCESS"); // the menu itself
  let tree;
  try {
    tree = await docCategoryService.tree(actor); // View right, campus-wide, checked in the service
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const masters = tree.categories.filter((c) => c.levelNo === 1).length;

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <BackButton href="/doc" label="Back to Doc" />
          <div className="flex flex-col gap-0.5">
            <h1 className="font-heading text-2xl font-bold tracking-tight">Document categories</h1>
            <p className="text-sm text-muted-foreground">
              {masters} master {masters === 1 ? "category" : "categories"} · three levels, shared by every trust and company.
            </p>
          </div>
        </div>
        <DocCategoryInfoDialog />
      </header>

      <DocCategoryBrowser
        categories={tree.categories}
        entities={tree.entities}
        canAdd={holdsAnywhere(actor, "DOC.CATEGORY.ADD")}
        canEdit={holdsAnywhere(actor, "DOC.CATEGORY.EDIT")}
      />
    </div>
  );
}
