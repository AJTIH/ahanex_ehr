import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { purchaseOrderService } from "@/features/purchase/services/purchaseOrderService";
import { PoScreen } from "../components/po-screen";

export const metadata = { title: "New purchase order — Ahanex" };

// The purchase order desk for a new order: a regular order (save a draft or issue) or a direct one (issued as it is made).
//   mode: "REGULAR" | "DIRECT" (the route decides)
export default async function PoNewPage({ mode = "REGULAR" }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "PUR.PO.ACCESS"); // this page
  if (!holdsAnywhere(actor, "PUR.PO.ADD")) forbidden(); // a viewer who types the URL is refused here and again by the service
  const options = await purchaseOrderService.formOptions(actor);
  return <PoScreen options={options} mode={mode} />;
}
