import Link from "next/link";
import { forbidden } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BackButton } from "@/components/common/back-button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { supplierService } from "@/features/inventory/services/supplierService";
import { paths } from "../constants/inventory-constants";
import { SuppliersTable } from "../components/master-tables";

export const metadata = { title: "Suppliers — Ahanex" };

export default async function SuppliersPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "INV.SUPPLIER.ACCESS"); // the menu itself
  let items;
  try {
    items = await supplierService.list(actor); // View right checked in the service
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canAdd = holdsAnywhere(actor, "INV.SUPPLIER.ADD");
  const canEdit = holdsAnywhere(actor, "INV.SUPPLIER.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <BackButton href="/clinic" label="Back to Clinic" />
          <div className="flex flex-col gap-0.5">
            <h1 className="font-heading text-2xl font-bold tracking-tight">Suppliers</h1>
            <p className="text-sm text-muted-foreground">
              {items.length} {items.length === 1 ? "supplier" : "suppliers"} · who the stock is bought from.
            </p>
          </div>
        </div>
        {canAdd && (
          <Button asChild>
            <Link href={`${paths.suppliers}/new`}>
              <Plus />
              <span className="max-sm:sr-only">Add supplier</span>
            </Link>
          </Button>
        )}
      </header>

      <SuppliersTable items={items} canEdit={canEdit} />
    </div>
  );
}
