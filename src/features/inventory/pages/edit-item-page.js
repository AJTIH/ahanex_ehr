import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { itemService } from "@/features/inventory/services/itemService";
import { paths } from "../constants/inventory-constants";
import { ItemForm } from "../components/item-form";

export const metadata = { title: "Edit item — Ahanex" };

export default async function EditItemPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "INV.ITEM.ACCESS"); // the menu itself
  const canEdit = holdsAnywhere(actor, "INV.ITEM.EDIT");
  let item;
  let categories;
  let purchase;
  try {
    item = await itemService.get(actor, id); // View right and campus checked in the service
    [categories, purchase] = await Promise.all([
      itemService.categoryOptions(actor, { includeCategoryId: item.categoryId }),
      itemService.purchaseOptions(actor, { includeRate: item.defaultGstRate, includeSupplierId: item.preferredSupplierId }),
    ]);
  } catch (error) {
    if (error?.code === "ITEM_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to items">
          <Link href={paths.items}>
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">{canEdit ? "Edit" : "View"} item</h1>
          <p className="text-sm text-muted-foreground">{item.name}</p>
        </div>
      </header>

      <ItemForm categories={categories} gstRates={purchase.gstRates} suppliers={purchase.suppliers} item={item} readOnly={!canEdit} />
    </div>
  );
}
