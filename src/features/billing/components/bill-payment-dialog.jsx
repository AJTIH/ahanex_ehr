"use client";

import { useState, useTransition } from "react";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { paymentSchema } from "@/features/visit/validations/visit-validation";
import { PaymentSection } from "@/features/visit/components/consultation-fields";
import { emptyPayment, issuesToErrors } from "@/features/visit/components/consultation-payload";
import { fromPaise, toPaise } from "../rules/bill-rules";

const blank = (v) => v === undefined || v === null || String(v).trim() === "";
// A payment row with nothing in it is ignored rather than refused.
const usedPayment = (p) => !blank(p.amount) || !blank(p.reference);
const toPayload = (payments) => (payments ?? []).filter(usedPayment).map((p) => ({ mode: p.mode, amount: p.amount, reference: blank(p.reference) ? null : p.reference }));

// The payment rows of a bill in a dialog (cash / UPI / card, a reference for UPI and card, split payments). Used when the bill is
// saved (`allowSkip`: it can also be saved unpaid) and later for the balance of a bill that stands.
//   total: what the rows may add up to at most (the bill, or its balance)
//   onSubmit(payments): async, receives the payment payload (an empty list when skipped); throws to show an error in the dialog
export function BillPaymentDialog({ open, onOpenChange, title = "Payment", description, total, onSubmit, submitLabel = "Take payment", allowSkip = false, skipLabel = "Save without payment" }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">{open && <Body {...{ onOpenChange, title, description, total, onSubmit, submitLabel, allowSkip, skipLabel }} />}</DialogContent>
    </Dialog>
  );
}

function Body({ onOpenChange, title, description, total, onSubmit, submitLabel, allowSkip, skipLabel }) {
  const online = useOnlineStatus();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState(null);
  const {
    control,
    setValue,
    handleSubmit,
    formState: { errors },
  } = useForm({
    defaultValues: { consultation: { payments: toPaise(total) > 0 ? [emptyPayment(total)] : [] } },
    resolver: async (values) => {
      const payments = toPayload(values.consultation?.payments);
      const result = z.object({ payments: z.array(paymentSchema) }).safeParse({ payments });
      if (!result.success) return { values: {}, errors: issuesToErrors(result.error.issues, ["consultation"]) };
      const sum = payments.reduce((t, p) => t + toPaise(p.amount), 0);
      if (sum > toPaise(total)) return { values: {}, errors: { consultation: { payments: { root: { type: "validation", message: `The payments are more than ${formatRupees(total)}.` } } } } };
      return { values, errors: {} };
    },
  });
  const consultation = useWatch({ control, name: "consultation" });

  function send(payments) {
    setError(null);
    startTransition(async () => {
      try {
        await onSubmit(payments);
        onOpenChange(false);
      } catch (e) {
        setError(e?.message ?? "Something went wrong. Try again.");
      }
    });
  }

  const confirm = handleSubmit((data) => send(toPayload(data.consultation.payments)));
  const sumError = errors?.consultation?.payments?.root?.message;

  return (
    <>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      <PaymentSection
        control={control}
        errors={errors}
        setValue={setValue}
        values={consultation ?? { payments: [] }}
        total={toPaise(total) > 0 ? fromPaise(toPaise(total)) : null}
        required
        emptyHint={allowSkip ? "Nothing received yet. The bill stays unpaid and can be paid later." : "Add the payment received."}
      />
      {(error || sumError) && (
        <p role="alert" className="text-sm text-destructive">
          {error ?? sumError}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" disabled={pending} onClick={() => onOpenChange(false)}>
          Back
        </Button>
        {allowSkip && (
          <Button type="button" variant="secondary" disabled={pending || !online} onClick={() => send([])}>
            {skipLabel}
          </Button>
        )}
        <Button type="button" disabled={pending || !online} onClick={confirm}>
          {pending ? "Saving..." : submitLabel}
        </Button>
      </DialogFooter>
    </>
  );
}
