import { forbidden } from "next/navigation";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { goodsReceiptService } from "@/features/purchase/services/goodsReceiptService";
import { GrnList } from "../components/grn-list";
import { grnRights } from "./grn-rights";

export const metadata = { title: "Goods receipts — Ahanex" };

const text = (v) => (Array.isArray(v) ? v[0] : v) || undefined;

// The goods receipts of the last 30 days (or the dates asked for), a page at a time, with the filters.
export default async function GrnListPage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "PUR.GRN.ACCESS"); // this page
  const rights = grnRights(actor);
  if (!rights.canView) forbidden();
  const query = (await searchParams) ?? {};
  const current = {
    q: text(query.q),
    receiptType: text(query.receiptType),
    supplierId: text(query.supplierId),
    departmentId: text(query.departmentId),
    from: text(query.from),
    to: text(query.to),
    page: text(query.page),
  };
  // The supplier and store choices come with the receipt desk's options (the Add right); without it those two filters are left out.
  const [data, options] = await Promise.all([goodsReceiptService.listRecent(actor, current), rights.canAdd ? goodsReceiptService.formOptions(actor) : Promise.resolve(null)]);

  return (
    <GrnList
      data={data}
      current={{ q: current.q, receiptType: current.receiptType, supplierId: current.supplierId, departmentId: current.departmentId, from: current.from, to: current.to }}
      suppliers={options?.suppliers ?? null}
      stores={options?.stores ?? null}
      rights={rights}
    />
  );
}
