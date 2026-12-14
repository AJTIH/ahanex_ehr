import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { itemService } from "@/features/inventory/services/itemService";
import { paths } from "../constants/inventory-constants";
import { ItemForm } from "../components/item-form";

export const metadata = { title: "Add item — Ahanex" };

export default async function CreateItemPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "INV.ITEM.ACCESS"); // the menu itself
  if (!holdsAnywhere(actor, "INV.ITEM.ADD")) forbidden();
  let categories;
  let purchase;
  try {
    [categories, purchase] = await Promise.all([itemService.categoryOptions(actor), itemService.purchaseOptions(actor)]);
  } catch (error) {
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
          <h1 className="font-heading text-2xl font-bold tracking-tight">Add item</h1>
          <p className="text-sm text-muted-foreground">A medicine or consumable the clinic keeps in stock.</p>
        </div>
      </header>

      <ItemForm categories={categories} gstRates={purchase.gstRates} suppliers={purchase.suppliers} />
    </div>
  );
}
