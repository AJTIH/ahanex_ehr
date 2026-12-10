"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Printer, X } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifyWarning } from "@/lib/notify";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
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

// The advances taken on the admission, newest first, with Print and Cancel.   rights: { print, cancel }
export function AdvanceList({ advances, rights }) {
  const [cancelling, setCancelling] = useState(null);
  return (
    <Card size="sm">
      <CardHeader className="border-b">
        <CardTitle>Advances taken on this admission</CardTitle>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Advance no.</TableHead>
              <TableHead>Date</TableHead>
              <TableHead>Paid by</TableHead>
              <TableHead className="text-right">Total</TableHead>
              <TableHead className="max-md:hidden">Taken by</TableHead>
              <TableHead className="w-28" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {advances.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">No advance taken yet.</TableCell>
              </TableRow>
            )}
            {advances.map((a) => (
              <TableRow key={a.id} className={a.status === "CANCELLED" ? "text-muted-foreground line-through" : undefined}>
                <TableCell className="font-mono">
                  {a.advanceNo}
                  {a.status === "CANCELLED" && <Badge variant="outline" className="ml-1 no-underline">Cancelled</Badge>}
                </TableCell>
                <TableCell>{dmy(a.advanceDate)}</TableCell>
                <TableCell className="text-xs">
                  {a.lines.map((l) => (
                    <span key={l.id} className="block">{lineText(l)}</span>
                  ))}
                  {a.description && <span className="block text-muted-foreground">{a.description}</span>}
                  {a.cancelReason && <span className="block no-underline">Cancelled: {a.cancelReason}</span>}
                </TableCell>
                <TableCell className="text-right font-medium tabular-nums">{formatRupees(a.total)}</TableCell>
                <TableCell className="max-md:hidden">{a.createdByName}</TableCell>
                <TableCell>
                  <div className="flex justify-end">
                    {rights.print && (
                      <Button asChild variant="ghost" size="icon-sm" aria-label={`Print advance ${a.advanceNo}`} title="Print">
                        <Link href={paths.receipt(a.id)}>
                          <Printer />
                        </Link>
                      </Button>
                    )}
                    {rights.cancel && a.status === "ACTIVE" && (
                      <Button type="button" variant="ghost" size="icon-sm" className="text-destructive hover:text-destructive" aria-label={`Cancel advance ${a.advanceNo}`} title="Cancel this advance" onClick={() => setCancelling(a)}>
                        <X />
                      </Button>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
      {cancelling && <CancelDialog advance={cancelling} onClose={() => setCancelling(null)} />}
    </Card>
  );
}
