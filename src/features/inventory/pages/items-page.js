import Link from "next/link";
import { forbidden } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BackButton } from "@/components/common/back-button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { itemService } from "@/features/inventory/services/itemService";
import { paths } from "../constants/inventory-constants";
import { ItemsTable } from "../components/master-tables";

export const metadata = { title: "Items — Ahanex" };

export default async function ItemsPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "INV.ITEM.ACCESS"); // the menu itself
  let items;
  try {
    items = await itemService.list(actor); // View right checked in the service
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canAdd = holdsAnywhere(actor, "INV.ITEM.ADD");
  const canEdit = holdsAnywhere(actor, "INV.ITEM.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <BackButton href="/clinic" label="Back to Clinic" />
          <div className="flex flex-col gap-0.5">
            <h1 className="font-heading text-2xl font-bold tracking-tight">Items</h1>
            <p className="text-sm text-muted-foreground">
              {items.length} {items.length === 1 ? "item" : "items"} · medicines and consumables kept in stock.
            </p>
          </div>
        </div>
        {canAdd && (
          <Button asChild>
            <Link href={`${paths.items}/new`}>
              <Plus />
              <span className="max-sm:sr-only">Add item</span>
            </Link>
          </Button>
        )}
      </header>

      <ItemsTable items={items} canEdit={canEdit} />
    </div>
  );
}
