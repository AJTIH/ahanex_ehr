import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { supplierService } from "@/features/inventory/services/supplierService";
import { paths } from "../constants/inventory-constants";
import { SupplierForm } from "../components/supplier-form";

export const metadata = { title: "Edit supplier — Ahanex" };

export default async function EditSupplierPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "INV.SUPPLIER.ACCESS"); // the menu itself
  const canEdit = holdsAnywhere(actor, "INV.SUPPLIER.EDIT");
  let supplier;
  try {
    supplier = await supplierService.get(actor, id); // View right and campus checked in the service
  } catch (error) {
    if (error?.code === "SUPPLIER_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to suppliers">
          <Link href={paths.suppliers}>
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">{canEdit ? "Edit" : "View"} supplier</h1>
          <p className="text-sm text-muted-foreground">{supplier.name}</p>
        </div>
      </header>

      <SupplierForm supplier={supplier} readOnly={!canEdit} />
    </div>
  );
}
