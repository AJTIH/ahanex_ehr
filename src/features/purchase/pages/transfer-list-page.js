import { forbidden } from "next/navigation";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { stockTransferService } from "@/features/purchase/services/stockTransferService";
import { TransferList } from "../components/transfer-list";
import { transferRights } from "./transfer-rights";

export const metadata = { title: "Stock transfers — Ahanex" };

const text = (v) => (Array.isArray(v) ? v[0] : v) || undefined;

// The stock transfers of the last 30 days (or the dates asked for), a page at a time, with the filters.
export default async function TransferListPage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "PUR.TRANSFER.ACCESS"); // this page
  const rights = transferRights(actor);
  if (!rights.canView) forbidden();
  const query = (await searchParams) ?? {};
  const current = { q: text(query.q), departmentId: text(query.departmentId), from: text(query.from), to: text(query.to), page: text(query.page) };
  // The store choices come from the form options (the Add right); without it that filter is left out.
  const [data, options] = await Promise.all([stockTransferService.listRecent(actor, current), rights.canAdd ? stockTransferService.formOptions(actor) : Promise.resolve(null)]);

  return <TransferList data={data} current={{ q: current.q, departmentId: current.departmentId, from: current.from, to: current.to }} stores={options?.stores ?? null} rights={rights} />;
}
