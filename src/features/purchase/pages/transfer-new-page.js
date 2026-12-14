import { forbidden, notFound } from "next/navigation";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { stockTransferService } from "@/features/purchase/services/stockTransferService";
import { TransferScreen } from "../components/transfer-screen";
import { transferRights } from "./transfer-rights";

export const metadata = { title: "Transfer stock — Ahanex" };

const text = (v) => (Array.isArray(v) ? v[0] : v) || undefined;

// The stock transfer desk: "?from=<departmentId>" chooses the source store and loads the batches it holds (on hand above 0, not expired);
// without it the user picks the source store first (the screen navigates here with the choice).
export default async function TransferNewPage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "PUR.TRANSFER.ACCESS"); // this page
  const rights = transferRights(actor);
  if (!rights.canAdd) forbidden(); // a viewer who types the URL is refused here and again by the service
  const query = (await searchParams) ?? {};
  const from = text(query.from);
  if (from && !/^\d+$/.test(from)) notFound();
  let options;
  try {
    options = await stockTransferService.formOptions(actor, { fromDepartmentId: from });
  } catch (error) {
    if (error?.code === "VALIDATION_ERROR" && from) notFound(); // not an active store of this campus
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  // The key restarts the desk when another source store (or none) is chosen.
  return <TransferScreen key={from ?? "none"} options={options} fromDepartmentId={from ? Number(from) : null} canPrint={rights.canPrint} />;
}
