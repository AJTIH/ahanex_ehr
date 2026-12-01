"use client";

import { useState } from "react";
import Link from "next/link";
import { Ban, Pencil, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CancelVisitDialog } from "./cancel-visit-dialog";
import { VisitReceiptDialog } from "./visit-receipt-dialog";

// The icon buttons at the end of a visit row. Each shows only when the user holds the right and the visit is in the right state (the server checks again).
//   Edit (pencil): opens the patient's registration details (a visit itself has no edit; the token or time moves on the Appointment screen).
//   Reprint (printer): opens the receipt PDF of the visit again, for any visit (the receipt route checks the rights; a cancelled visit prints marked CANCELLED).
//   Cancel (ban): only a booked visit; opens the cancel dialog (reason and, when money was taken, the refund).
export function VisitRowActions({ visit, canEditPatient, canCancel, canRefund }) {
  const [cancelOpen, setCancelOpen] = useState(false);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const cancellable = canCancel && visit.status === "BOOKED";
  return (
    <div className="flex justify-end gap-1">
      <Button type="button" variant="ghost" size="icon" title="Reprint receipt" aria-label={`Reprint the receipt of visit ${visit.visitNo}`} onClick={() => setReceiptOpen(true)}>
        <Printer />
      </Button>
      {receiptOpen && <VisitReceiptDialog visitId={visit.id} visitNo={visit.visitNo} onClose={() => setReceiptOpen(false)} />}
      {canEditPatient && visit.status === "CANCELLED" && (
        <Button type="button" variant="ghost" size="icon" disabled title="A cancelled visit cannot be edited" aria-label={`Visit ${visit.visitNo} is cancelled and cannot be edited`}>
          <Pencil />
        </Button>
      )}
      {canEditPatient && visit.status !== "CANCELLED" && (
        <Button asChild variant="ghost" size="icon" title="Edit patient">
          <Link href={`/clinic/patients/${visit.patientId}/edit`} aria-label={`Edit patient of visit ${visit.visitNo}`}>
            <Pencil />
          </Link>
        </Button>
      )}
      {cancellable && (
        <>
          <Button type="button" variant="ghost" size="icon" title="Cancel visit" aria-label={`Cancel visit ${visit.visitNo}`} className="text-destructive hover:text-destructive" onClick={() => setCancelOpen(true)}>
            <Ban />
          </Button>
          <CancelVisitDialog
            visit={{ id: visit.id, visitNo: visit.visitNo, refundable: visit.refundable, registrationFee: visit.registrationFee }}
            canRefund={canRefund}
            open={cancelOpen}
            onOpenChange={setCancelOpen}
          />
        </>
      )}
    </div>
  );
}
