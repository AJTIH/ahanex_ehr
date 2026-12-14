import { forbidden, notFound } from "next/navigation";
import { CommercialDocument } from "@/components/common/commercial-document";
import { hasPermission, requirePagePermission, requireUser } from "@/lib/auth";
import { campusNameOf } from "@/lib/print/campus-name";
import { billService } from "@/features/billing/services/billService";

export const metadata = { title: "Bill — Ahanex" };

const time = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

// One procedure bill, on screen and as a printed copy: the lines, the discounts, the payments (the receipts) and, if it was cancelled, the credit note.
export default async function BillDocumentPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "BILL.ACCESS"); // this page
  let bill;
  try {
    bill = await billService.get(actor, id); // View right and campus checked in the service
  } catch (error) {
    if (error?.code === "BILL_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }

  const doc = {
    campusName: campusNameOf(actor),
    title: "Procedure bill",
    canPrint: hasPermission(actor, "BILL.PRINT"),
    number: bill.billNo,
    date: bill.billDate,
    backHref: "/clinic/billing",
    backLabel: "Back to billing",
    party: [
      ["Patient", bill.patient?.name ?? bill.walkInName],
      ["UHID", bill.patient?.uhid ?? "Direct bill (no UHID)"],
      ["Mobile", bill.patient?.mobile ?? bill.walkInMobile],
      ...(bill.patient ? [] : [
        ["Age / sex", [bill.walkInAge != null ? `${bill.walkInAge} yrs` : null, bill.walkInSex ? bill.walkInSex[0] + bill.walkInSex.slice(1).toLowerCase() : null].filter(Boolean).join(" / ") || null],
        ["Address", bill.walkInAddress],
      ]),
      ["Billed at", time(bill.createdAt)],
      ["Billed by", bill.createdByName],
    ],
    lines: bill.lines.map((l) => ({
      name: l.name,
      detail: `${l.code} · ${l.groupName} / ${l.categoryName}`,
      quantity: l.quantity,
      rate: l.rate,
      amount: l.amount,
      discount: l.discountAmount,
      discountReason: l.discountReason,
      net: l.netAmount,
    })),
    totals: {
      gross: bill.grossAmount,
      lineDiscount: bill.lineDiscountTotal,
      billDiscount: bill.billDiscountAmount,
      billDiscountReason: bill.billDiscountReason,
      total: bill.totalAmount,
      paid: bill.paidAmount,
      balance: bill.balance,
      refundDue: bill.refundDue,
    },
    payments: bill.payments,
    refunds: bill.refunds,
    cancelled: bill.status === "CANCELLED" ? { creditNoteNo: bill.creditNoteNo, at: bill.cancelledAt, reason: bill.cancelReason } : null,
  };
  return <CommercialDocument doc={doc} />;
}
