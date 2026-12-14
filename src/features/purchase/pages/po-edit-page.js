import { forbidden, notFound, redirect } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { purchaseOrderService } from "@/features/purchase/services/purchaseOrderService";
import { canTransition } from "../rules/purchase-rules";
import { PoScreen } from "../components/po-screen";

export const metadata = { title: "Edit purchase order — Ahanex" };

// A draft opened for editing. Only a draft can be changed; anything else goes back to the order's page.
export default async function PoEditPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "PUR.PO.ACCESS"); // this page
  if (!holdsAnywhere(actor, "PUR.PO.EDIT")) forbidden();
  let found;
  try {
    found = await purchaseOrderService.get(actor, id); // View right and campus checked in the service
  } catch (error) {
    if (error?.code === "PURCHASE_ORDER_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const { po, lines } = found;
  if (!canTransition(po.status, "edit")) redirect(`/purchase/orders/${po.id}`);
  // The screen's choices (suppliers, stores, items, GST rates) come from formOptions (ADD or EDIT may call it).
  const options = await purchaseOrderService.formOptions(actor);

  const initial = {
    id: po.id,
    poNo: po.poNo,
    poType: po.poType,
    supplierId: po.supplierId,
    departmentId: po.departmentId,
    poDate: po.poDate,
    expectedDate: po.expectedDate,
    notes: po.notes,
    lines: lines.map((l) => ({
      itemId: l.itemId,
      itemName: l.itemName,
      itemCode: l.itemCode,
      unit: l.unit,
      hsnCode: l.hsnCode,
      quantity: l.orderedQuantity,
      unitCost: l.unitCost,
      discountPercent: l.discountPercent,
      gstRate: l.gstRate,
    })),
  };
  return <PoScreen options={options} mode={po.poType === "DIRECT" ? "DIRECT" : "REGULAR"} initial={initial} canIssue={holdsAnywhere(actor, "PUR.PO.ADD")} />;
}
