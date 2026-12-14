import { forbidden, notFound, redirect } from "next/navigation";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { goodsReceiptService } from "@/features/purchase/services/goodsReceiptService";
import { paths } from "../constants/purchase-constants";
import { GrnScreen } from "../components/grn-screen";
import { grnRights } from "./grn-rights";

export const metadata = { title: "Receive goods — Ahanex" };

const text = (v) => (Array.isArray(v) ? v[0] : v) || undefined;

// The goods receipt desk: a direct receipt, or "?po=<id>" to receive against a purchase order (loaded with what is still to receive on each line).
// An order that can no longer be received (closed, cancelled, still a draft) sends the user back to the plain desk.
export default async function GrnNewPage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "PUR.GRN.ACCESS"); // this page
  const rights = grnRights(actor);
  if (!rights.canAdd) forbidden(); // a viewer who types the URL is refused here and again by the service
  const query = (await searchParams) ?? {};
  const poId = text(query.po);
  const options = await goodsReceiptService.formOptions(actor);
  let order = null;
  if (poId) {
    if (!/^\d+$/.test(poId)) notFound();
    try {
      order = await goodsReceiptService.orderForReceipt(actor, poId);
    } catch (error) {
      if (error?.code === "PURCHASE_ORDER_NOT_FOUND") notFound();
      if (error?.code === "FORBIDDEN") forbidden();
      if (error?.status === 409) redirect(paths.newReceipt);
      throw error;
    }
  }
  // The key restarts the desk when another order (or none) is chosen.
  return <GrnScreen key={order?.po.id ?? "direct"} options={options} initialOrder={order} canPrint={rights.canPrint} />;
}
