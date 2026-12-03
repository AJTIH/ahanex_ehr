import { forbidden, notFound } from "next/navigation";
import { CommercialDocument } from "@/components/common/commercial-document";
import { hasPermission, requirePagePermission, requireUser } from "@/lib/auth";
import { campusNameOf } from "@/lib/print/campus-name";
import { pharmacyService } from "@/features/pharmacy/services/pharmacyService";

export const metadata = { title: "Pharmacy sale — Ahanex" };

const time = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
const dmy = (iso) => (iso ? iso.split("-").reverse().join("/") : null);

// One pharmacy sale, on screen and as a printed copy: the medicines with batch and expiry, the discounts, the payments and, if it was cancelled, the credit note.
export default async function SaleDocumentPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "PHARM.ACCESS"); // this page
  let sale;
  try {
    sale = await pharmacyService.get(actor, id); // View right and campus checked in the service
  } catch (error) {
    if (error?.code === "SALE_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }

  const doc = {
    campusName: campusNameOf(actor),
    title: sale.saleType === "PRESCRIPTION" ? "Pharmacy sale (prescription)" : "Pharmacy sale (counter)",
    number: sale.saleNo,
    canPrint: hasPermission(actor, "PHARM.PRINT"),
    date: sale.saleDate,
    backHref: "/clinic/pharmacy/sales",
    backLabel: "Back to pharmacy",
    party: [
      ["Patient", sale.patient?.name ?? sale.customerName ?? "Counter customer"],
      ["UHID", sale.patient?.uhid],
      ["Mobile", sale.patient?.mobile ?? sale.customerMobile],
      ["Sold at", time(sale.createdAt)],
      ["Sold by", sale.createdByName],
    ],
    lines: sale.lines.map((l) => ({
      name: l.name,
      detail: `${l.code} · batch ${l.batchNo}${l.expiryDate ? ` · exp ${dmy(l.expiryDate)}` : ""}`,
      quantity: l.quantity,
      rate: l.rate,
      amount: l.amount,
      discount: l.discountAmount,
      discountReason: l.discountReason,
      net: l.netAmount,
    })),
    totals: {
      gross: sale.grossAmount,
      lineDiscount: sale.lineDiscountTotal,
      billDiscount: sale.billDiscountAmount,
      billDiscountReason: sale.billDiscountReason,
      total: sale.totalAmount,
      paid: sale.paidAmount,
      balance: sale.balance,
      refundDue: sale.refundDue,
    },
    payments: sale.payments,
    refunds: sale.refunds,
    cancelled: sale.status === "CANCELLED" ? { creditNoteNo: sale.creditNoteNo, at: sale.cancelledAt, reason: sale.cancelReason } : null,
  };
  return <CommercialDocument doc={doc} />;
}
