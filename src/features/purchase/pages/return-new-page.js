import { forbidden, notFound } from "next/navigation";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { purchaseReturnService } from "@/features/purchase/services/purchaseReturnService";
import { ReturnScreen } from "../components/return-screen";
import { returnRights } from "./return-rights";

export const metadata = { title: "Return goods — Ahanex" };

const text = (v) => (Array.isArray(v) ? v[0] : v) || undefined;

// The purchase return desk: "?receipt=<id>" opens it against a goods receipt (loaded with what was received, already returned, on hand and
// returnable on each line); without it the user picks a receipt first.
export default async function ReturnNewPage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "PUR.RETURN.ACCESS"); // this page
  const rights = returnRights(actor);
  if (!rights.canAdd) forbidden(); // a viewer who types the URL is refused here and again by the service
  const query = (await searchParams) ?? {};
  const receiptId = text(query.receipt);
  const options = await purchaseReturnService.formOptions(actor);
  let initialReceipt = null;
  if (receiptId) {
    if (!/^\d+$/.test(receiptId)) notFound();
    try {
      initialReceipt = await purchaseReturnService.receiptForReturn(actor, receiptId);
    } catch (error) {
      if (error?.code === "GOODS_RECEIPT_NOT_FOUND") notFound();
      if (error?.code === "FORBIDDEN") forbidden();
      throw error;
    }
  }
  // The key restarts the desk when another receipt (or none) is chosen.
  return <ReturnScreen key={initialReceipt?.receipt.id ?? "none"} options={options} initialReceipt={initialReceipt} canPrint={rights.canPrint} />;
}
