import { forbidden } from "next/navigation";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { validationMessage } from "@/lib/errors";
import { pharmacySaleReturnService } from "@/features/pharmacy/services/pharmacySaleReturnService";
import { RETURN_RIGHTS } from "../constants/pharmacy-constants";
import { SaleReturnList } from "../components/sale-return-list";
import { pharmacyReturnRights } from "./pharmacy-return-rights";

export const metadata = { title: "Sale returns — Ahanex" };

const text = (v) => (Array.isArray(v) ? v[0] : v) || undefined;

// The sale returns of the last 30 days (or the dates asked for), a page at a time, with the filters.
export default async function SaleReturnListPage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, RETURN_RIGHTS.ACCESS); // this page
  const rights = pharmacyReturnRights(actor);
  if (!rights.canView) forbidden();
  const query = (await searchParams) ?? {};
  const current = { q: text(query.q), from: text(query.from), to: text(query.to), page: text(query.page) };
  // A bad range (over 366 days, From after To) is shown above the list, which then falls back to the default range, rather than the error page.
  let rangeError = null;
  let data;
  try {
    data = await pharmacySaleReturnService.listRecent(actor, current);
  } catch (error) {
    rangeError = validationMessage(error);
    if (rangeError === null) throw error;
    data = await pharmacySaleReturnService.listRecent(actor, { ...current, from: undefined, to: undefined, page: undefined });
  }

  return <SaleReturnList key={rangeError ?? "ok"} data={data} current={{ q: current.q }} rights={rights} error={rangeError} />;
}
