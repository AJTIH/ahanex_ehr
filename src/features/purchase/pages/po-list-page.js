import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { purchaseOrderService } from "@/features/purchase/services/purchaseOrderService";
import { PoList } from "../components/po-list";
import { poRights } from "./po-rights";

export const metadata = { title: "Purchase orders — Ahanex" };

const text = (v) => (Array.isArray(v) ? v[0] : v) || undefined;

// The purchase orders of the last 30 days (or the dates asked for), a page at a time, with the filters.
export default async function PoListPage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "PUR.PO.ACCESS"); // this page
  if (!holdsAnywhere(actor, "PUR.PO.VIEW")) forbidden();
  const query = (await searchParams) ?? {};
  const current = {
    status: text(query.status),
    supplierId: text(query.supplierId),
    departmentId: text(query.departmentId),
    q: text(query.q),
    from: text(query.from),
    to: text(query.to),
    page: text(query.page),
  };
  const rights = poRights(actor);
  // The supplier and store choices come with the order form's options (the Add or Edit right); without it those two filters are left out.
  const [data, options] = await Promise.all([purchaseOrderService.list(actor, current), rights.canOptions ? purchaseOrderService.formOptions(actor) : Promise.resolve(null)]);

  return (
    <PoList
      data={data}
      current={{ status: current.status, supplierId: current.supplierId, departmentId: current.departmentId, q: current.q, from: current.from, to: current.to }}
      suppliers={options?.suppliers ?? null}
      stores={options?.stores ?? null}
      rights={rights}
    />
  );
}
