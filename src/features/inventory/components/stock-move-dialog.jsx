"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeftRight } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { moveStockAction } from "../actions/inventory-actions";
import { MOVE_KINDS, UNITS } from "../constants/inventory-constants";

const CENTRAL = "central"; // not a department

// Issue for use / adjust up / adjust down for one batch. Only the kinds the user holds the right for are offered (the server checks again).
//   batch: a row of stockService.overview().batches      rights: { canIssue, canAdjust }
export function StockMoveButton({ batch, rights, departments = [] }) {
  const kinds = Object.values(MOVE_KINDS).filter((k) => (k.value === "ISSUE" ? rights.canIssue : rights.canAdjust));
  const [open, setOpen] = useState(false);
  if (kinds.length === 0) return null;
  return (
    <>
      <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(true)} aria-label={`Issue or adjust batch ${batch.batchNo} of ${batch.itemName}`}>
        <ArrowLeftRight /> Move
      </Button>
      {open && <MoveDialog batch={batch} kinds={kinds} departments={departments} onClose={() => setOpen(false)} />}
    </>
  );
}

function MoveDialog({ batch, kinds, departments, onClose }) {
  const router = useRouter();
  const online = useOnlineStatus();
  const [kind, setKind] = useState(kinds[0].value);
  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState("");
  const [departmentId, setDepartmentId] = useState(CENTRAL);
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();
  const unit = UNITS[batch.unit] ?? batch.unit;
  const sign = MOVE_KINDS[kind].sign;

  function submit(event) {
    event.preventDefault();
    const qty = Number(quantity);
    if (!Number.isInteger(qty) || qty < 1) return setError("The quantity must be a whole number, at least 1.");
    if (sign < 0 && qty > batch.qtyOnHand) return setError(`Only ${batch.qtyOnHand} ${unit} is in this batch.`);
    if (reason.trim().length < 3) return setError("Give a reason.");
    setError(null);
    startTransition(async () => {
      try {
        const result = await unwrapAction(moveStockAction({ batchId: batch.id, kind, quantity: qty, reason: reason.trim(), departmentId: kind === "ISSUE" && departmentId !== CENTRAL ? Number(departmentId) : null }));
        notifySaved({ entity: "stock movement", name: `${MOVE_KINDS[kind].label}: ${qty} ${unit} · balance ${result.balance}`, isEdit: false });
        onClose();
        router.refresh();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't change the stock", message);
      }
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{batch.itemName}</DialogTitle>
            <DialogDescription>
              Batch {batch.batchNo} · {batch.qtyOnHand} {unit} on hand{batch.expiryDate ? ` · expires ${batch.expiryDate}` : ""}.
            </DialogDescription>
          </DialogHeader>
          <Field className="gap-1">
            <FieldLabel htmlFor="mvKind" className="text-xs">What to do</FieldLabel>
            <Select value={kind} onValueChange={setKind}>
              <SelectTrigger id="mvKind" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {kinds.map((k) => (
                  <SelectItem key={k.value} value={k.value}>
                    {k.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldDescription className="text-xs">{MOVE_KINDS[kind].help}</FieldDescription>
          </Field>
          {kind === "ISSUE" && departments.length > 0 && (
            <Field className="gap-1">
              <FieldLabel htmlFor="mvDepartment" className="text-xs">Issue to</FieldLabel>
              <Select value={departmentId} onValueChange={setDepartmentId}>
                <SelectTrigger id="mvDepartment" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={CENTRAL}>Used (not kept as stock)</SelectItem>
                  {departments.map((d) => (
                    <SelectItem key={d.id} value={String(d.id)}>
                      {d.name} (department stock)
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldDescription className="text-xs">A stockable department keeps what it is issued as its own stock.</FieldDescription>
            </Field>
          )}
          <Field className="gap-1">
            <FieldLabel htmlFor="mvQty" className="text-xs">Quantity ({unit})</FieldLabel>
            <Input id="mvQty" inputMode="numeric" value={quantity} maxLength={7} autoComplete="off" onChange={(e) => setQuantity(e.target.value.replace(/\D/g, ""))} />
          </Field>
          <Field className="gap-1">
            <FieldLabel htmlFor="mvReason" className="text-xs">Reason</FieldLabel>
            <Textarea id="mvReason" value={reason} rows={2} maxLength={250} onChange={(e) => setReason(e.target.value)} placeholder={kind === "ISSUE" ? "For example: used in the dressing room" : "For example: damaged in storage"} />
          </Field>
          {error && <FieldError className="text-xs">{error}</FieldError>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending || !online}>
              {pending ? "Saving..." : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
