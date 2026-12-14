import { forbidden, notFound } from "next/navigation";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { pharmacySaleReturnService } from "@/features/pharmacy/services/pharmacySaleReturnService";
import { RETURN_RIGHTS } from "../constants/pharmacy-constants";
import { SaleReturnScreen } from "../components/sale-return-screen";
import { pharmacyReturnRights } from "./pharmacy-return-rights";

export const metadata = { title: "Return medicine — Ahanex" };

const text = (v) => (Array.isArray(v) ? v[0] : v) || undefined;

// The sale return desk: "?sale=<id>" opens it against a sale (loaded with what was sold, already returned and returnable on each line);
// without it the user picks a sale first.
export default async function SaleReturnNewPage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, RETURN_RIGHTS.ACCESS); // this page
  const rights = pharmacyReturnRights(actor);
  if (!rights.canAdd) forbidden(); // a viewer who types the URL is refused here and again by the service
  const query = (await searchParams) ?? {};
  const saleId = text(query.sale);
  const options = await pharmacySaleReturnService.formOptions(actor);
  let initialSale = null;
  let loadError = null;
  if (saleId) {
    if (!/^\d+$/.test(saleId)) notFound();
    try {
      initialSale = await pharmacySaleReturnService.saleForReturn(actor, saleId);
    } catch (error) {
      if (error?.code === "SALE_NOT_FOUND" || error?.code === "VALIDATION_ERROR") notFound(); // not a sale of this campus, or a cancelled one
      if (error?.code === "FORBIDDEN") forbidden();
      if (error?.code === "SALE_NOT_RETURNABLE") loadError = error.message; // shown in the page, with the desk empty
      else throw error;
    }
  }
  // The key restarts the desk when another sale (or none) is chosen.
  return <SaleReturnScreen key={initialSale?.sale.id ?? (loadError ? "refused" : "none")} options={options} initialSale={initialSale} canPrint={rights.canPrint} loadError={loadError} />;
}
