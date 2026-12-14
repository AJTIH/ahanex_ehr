import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { purchaseOrderService } from "@/features/purchase/services/purchaseOrderService";
import { reorderService } from "@/features/purchase/services/reorderService";
import { ReorderScreen } from "../components/reorder-screen";

export const metadata = { title: "Create PO from reorder — Ahanex" };

const text = (v) => (Array.isArray(v) ? v[0] : v) || undefined;

// The reorder list of a store ("?store=<id>", default Purchase's default store). Creating the orders needs both the reorder right and the
// right to make purchase orders (the service checks both); the supplier choices come with the order form's options (the Add right).
export default async function ReorderPage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "PUR.REORDER.ACCESS"); // this page
  if (!holdsAnywhere(actor, "PUR.REORDER.ADD") || !holdsAnywhere(actor, "PUR.PO.ADD")) forbidden();
  const query = (await searchParams) ?? {};
  const [options, data] = await Promise.all([purchaseOrderService.formOptions(actor), reorderService.suggestions(actor, { departmentId: text(query.store) })]);
  return <ReorderScreen key={data.store.id} options={{ suppliers: options.suppliers, stores: options.stores }} data={data} />;
}
