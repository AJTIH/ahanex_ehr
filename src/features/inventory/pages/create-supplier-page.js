import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { paths } from "../constants/inventory-constants";
import { SupplierForm } from "../components/supplier-form";

export const metadata = { title: "Add supplier — Ahanex" };

export default async function CreateSupplierPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "INV.SUPPLIER.ACCESS"); // the menu itself
  if (!holdsAnywhere(actor, "INV.SUPPLIER.ADD")) forbidden();

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to suppliers">
          <Link href={paths.suppliers}>
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Add supplier</h1>
          <p className="text-sm text-muted-foreground">Who the clinic buys stock from.</p>
        </div>
      </header>

      <SupplierForm />
    </div>
  );
}
