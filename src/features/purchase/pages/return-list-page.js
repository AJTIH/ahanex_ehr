import { forbidden } from "next/navigation";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { validationMessage } from "@/lib/errors";
import { purchaseReturnService } from "@/features/purchase/services/purchaseReturnService";
import { ReturnList } from "../components/return-list";
import { returnRights } from "./return-rights";

export const metadata = { title: "Purchase returns — Ahanex" };

const text = (v) => (Array.isArray(v) ? v[0] : v) || undefined;

// The purchase returns of the last 30 days (or the dates asked for), a page at a time, with the filters.
export default async function ReturnListPage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "PUR.RETURN.ACCESS"); // this page
  const rights = returnRights(actor);
  if (!rights.canView) forbidden();
  const query = (await searchParams) ?? {};
  const current = { q: text(query.q), supplierId: text(query.supplierId), from: text(query.from), to: text(query.to), page: text(query.page) };
  // The supplier choices come from the suppliers of the recent receipts (the Add right); without it that filter is left out.
  // A bad range (over a year, From after To) is shown above the list, which then falls back to the default range, rather than the error page.
  const listed = purchaseReturnService.listRecent(actor, current).then(
    (data) => ({ data, rangeError: null }),
    async (error) => {
      const rangeError = validationMessage(error);
      if (rangeError === null) throw error;
      return { data: await purchaseReturnService.listRecent(actor, { ...current, from: undefined, to: undefined, page: undefined }), rangeError };
    },
  );
  const [{ data, rangeError }, options] = await Promise.all([listed, rights.canAdd ? purchaseReturnService.formOptions(actor) : Promise.resolve(null)]);
  const suppliers = options ? [...new Map(options.receipts.map((r) => [r.supplierId, { id: r.supplierId, name: r.supplierName, code: r.supplierCode }])).values()] : null;

  return <ReturnList key={rangeError ?? "ok"} data={data} current={{ q: current.q, supplierId: current.supplierId, from: rangeError ? undefined : current.from, to: rangeError ? undefined : current.to }} suppliers={suppliers} rights={rights} error={rangeError} />;
}
