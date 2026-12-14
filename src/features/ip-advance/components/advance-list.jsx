"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Banknote, CreditCard, Landmark, Printer, X } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifyWarning } from "@/lib/notify";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { LEDGER_MODES } from "@/features/ip-bill/constants/ip-bill-constants";
import { cancelAdvanceAction } from "../actions/ip-advance-actions";
import { paths } from "../constants/ip-advance-constants";

const dmy = (iso) => (iso ? iso.split("-").reverse().join("/") : "");
const lineText = (l) => `${LEDGER_MODES[l.mode]?.label ?? l.mode} ${formatRupees(l.amount)}${l.reference ? ` · ${l.reference}` : ""}${l.cardLast4 ? ` · ····${l.cardLast4}` : ""}`;

function CancelDialog({ advance, onClose }) {
  const router = useRouter();
  const [reason, setReason] = useState("");
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();
  function submit(event) {
    event.preventDefault();
    if (reason.trim().length < 3) return setError("Give a reason.");
    setError(null);
    startTransition(async () => {
      try {
        await unwrapAction(cancelAdvanceAction(advance.id, { reason: reason.trim() }));
        notifyWarning("Advance cancelled", `${advance.advanceNo} stays on the record as cancelled.`);
        onClose();
        router.refresh();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't cancel the advance", message);
      }
    });
  }
  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="flex flex-col gap-3">
          <DialogHeader>
            <DialogTitle>Cancel advance {advance.advanceNo}?</DialogTitle>
            <DialogDescription>{formatRupees(advance.total)} taken on {dmy(advance.advanceDate)}. The advance and its entries stay on the record as cancelled. This cannot be done once money from it was given back.</DialogDescription>
          </DialogHeader>
          <Field className="gap-1">
            <FieldLabel htmlFor="advCancelReason" className="text-xs">Reason</FieldLabel>
            <Textarea id="advCancelReason" rows={2} maxLength={250} value={reason} onChange={(e) => setReason(e.target.value)} />
            {error && <FieldError className="text-xs">{error}</FieldError>}
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={onClose}>Keep it</Button>
            <Button type="submit" variant="destructive" disabled={pending}>{pending ? "Cancelling..." : "Cancel advance"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const MODE_ICON = { CASH: Banknote, CARD: CreditCard, CHQ: Landmark, DD: Landmark, TRF: Landmark };

// The advances taken on the admission, newest first, each with how it was paid, Print and Cancel.   rights: { print, cancel }
export function AdvanceList({ advances, rights }) {
  const [cancelling, setCancelling] = useState(null);
  const live = advances.filter((a) => a.status === "ACTIVE");
  const liveTotal = live.reduce((t, a) => t + Math.round(Number(a.total) * 100), 0) / 100;
  return (
    <Card size="sm">
      <CardHeader className="flex flex-wrap items-center gap-3 border-b">
        <CardTitle>Advances on this admission</CardTitle>
        <Badge variant="secondary" className="tabular-nums">{live.length}</Badge>
        <p className="ml-auto flex items-baseline gap-2">
          <span className="text-xs text-muted-foreground">Collected</span>
          <span className="text-lg font-semibold text-chart-2 tabular-nums">{formatRupees(liveTotal.toFixed(2))}</span>
        </p>
      </CardHeader>
      <CardContent>
        {advances.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">No advance taken yet.</p>
        ) : (
          <ul className="flex flex-col divide-y">
            {advances.map((a) => {
              const cancelled = a.status === "CANCELLED";
              return (
                <li key={a.id} className="flex flex-wrap items-start gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
                  <div className="flex min-w-36 flex-col">
                    <span className={`font-mono text-sm font-semibold ${cancelled ? "text-muted-foreground line-through" : ""}`}>{a.advanceNo}</span>
                    <span className="text-xs text-muted-foreground">{dmy(a.advanceDate)} · {a.createdByName}</span>
                    {cancelled && <Badge variant="outline" className="mt-1 w-fit">Cancelled</Badge>}
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <div className="flex flex-wrap gap-1.5">
                      {a.lines.map((l) => {
                        const Icon = MODE_ICON[l.mode] ?? Banknote;
                        return (
                          <Badge key={l.id} variant="outline" className="gap-1 font-normal">
                            <Icon className="size-3" /> {lineText(l)}
                          </Badge>
                        );
                      })}
                    </div>
                    {a.description && <span className="text-xs text-muted-foreground">{a.description}</span>}
                    {a.cancelReason && <span className="text-xs text-destructive">Cancelled: {a.cancelReason}</span>}
                  </div>
                  <div className="ml-auto flex items-center gap-1">
                    <span className={`font-heading text-lg font-bold tabular-nums ${cancelled ? "text-muted-foreground line-through" : ""}`}>{formatRupees(a.total)}</span>
                    {rights.print && (
                      <Button asChild variant="ghost" size="icon-sm" aria-label={`Print advance ${a.advanceNo}`} title="Print">
                        <Link href={paths.receipt(a.id)}>
                          <Printer />
                        </Link>
                      </Button>
                    )}
                    {rights.cancel && !cancelled && (
                      <Button type="button" variant="ghost" size="icon-sm" className="text-destructive hover:text-destructive" aria-label={`Cancel advance ${a.advanceNo}`} title="Cancel this advance" onClick={() => setCancelling(a)}>
                        <X />
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
      {cancelling && <CancelDialog advance={cancelling} onClose={() => setCancelling(null)} />}
    </Card>
  );
}
