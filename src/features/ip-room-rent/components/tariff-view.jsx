"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SearchableSelect } from "@/components/common/searchable-select";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { addTariffAction } from "../actions/room-rent-actions";
import { ITEM_LABELS, LABELS, PAYERS, TARIFF_ITEMS } from "../constants/room-rent-constants";
import { resolveRate } from "../rules/rent-rules";

const dmy = (iso) => iso.split("-").reverse().join("/");
const BED_WIDE = "__category__";

function AddRateDialog({ beds, today, onClose }) {
  const router = useRouter();
  const [itemCode, setItemCode] = useState("GENERAL");
  const [bedId, setBedId] = useState(BED_WIDE);
  const [payer, setPayer] = useState("ALL");
  const [rate, setRate] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState(today);
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();
  const isRoom = TARIFF_ITEMS.find((i) => i.value === itemCode)?.kind === "ROOM";
  const bedOptions = beds.filter((b) => b.category === itemCode).map((b) => ({ value: String(b.id), label: b.label }));

  function submit(event) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      try {
        await unwrapAction(addTariffAction({ itemCode, bedId: isRoom && bedId !== BED_WIDE ? Number(bedId) : null, payer, rate: rate.trim(), effectiveFrom }));
        notifySaved({ entity: "rate", name: `${ITEM_LABELS[itemCode]} from ${dmy(effectiveFrom)}`, isEdit: false });
        onClose();
        router.refresh();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't save the rate", message);
      }
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="flex flex-col gap-3">
          <DialogHeader>
            <DialogTitle>Set a daily rate</DialogTitle>
            <DialogDescription>A rate is never changed: a new rate starts from its date and the old one stays in the history.</DialogDescription>
          </DialogHeader>
          <Field className="gap-1">
            <FieldLabel htmlFor="rtItem" className="text-xs">Bed category or add-on</FieldLabel>
            <Select value={itemCode} onValueChange={(v) => { setItemCode(v); setBedId(BED_WIDE); }}>
              <SelectTrigger id="rtItem" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TARIFF_ITEMS.map((i) => (
                  <SelectItem key={i.value} value={i.value}>{i.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          {isRoom && (
            <Field className="gap-1">
              <FieldLabel htmlFor="rtBed" className="text-xs">For</FieldLabel>
              <SearchableSelect id="rtBed" value={bedId} onValueChange={setBedId} noneLabel="The whole category" options={bedOptions} placeholder="Or one bed (bed-wise rate)" />
              <FieldDescription className="text-xs">A bed&apos;s own rate overrides the category rate for that bed.</FieldDescription>
            </Field>
          )}
          <Field className="gap-1">
            <FieldLabel htmlFor="rtPayer" className="text-xs">Whose rate</FieldLabel>
            <Select value={payer} onValueChange={setPayer}>
              <SelectTrigger id="rtPayer" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PAYERS.map((p) => (
                  <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field className="gap-1">
              <FieldLabel htmlFor="rtRate" className="text-xs">Rate per day (₹)</FieldLabel>
              <Input id="rtRate" inputMode="decimal" autoComplete="off" value={rate} onChange={(e) => setRate(e.target.value)} />
            </Field>
            <Field className="gap-1">
              <FieldLabel htmlFor="rtFrom" className="text-xs">From</FieldLabel>
              <Input id="rtFrom" type="date" value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} />
            </Field>
          </div>
          {error && <FieldError className="text-xs">{error}</FieldError>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={pending}>{pending ? "Saving..." : "Save rate"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// The room tariff: the rate in force today for each category and add-on (per payer, "All patients" is the fallback), the bed-wise rates, and every rate ever
// set with its date.
export function TariffView({ rows, beds, today, canAdd }) {
  const [adding, setAdding] = useState(false);
  const current = useMemo(() => {
    const items = TARIFF_ITEMS.filter((i) => rows.some((r) => r.itemCode === i.value));
    return items.map((i) => ({ item: i, byPayer: Object.fromEntries(PAYERS.map((p) => [p.value, resolveRate(rows.filter((r) => r.bedId == null), { itemCode: i.value, payer: p.value, onDate: today })])) }));
  }, [rows, today]);
  const bedRows = rows.filter((r) => r.bedId != null);

  return (
    <div className="flex flex-col gap-4">
      {canAdd && (
        <div>
          <Button type="button" onClick={() => setAdding(true)}>
            <Plus /> Set a rate
          </Button>
        </div>
      )}
      <div className="flex flex-col gap-1">
        <h2 className="text-sm font-semibold">In force today (per day)</h2>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Bed category / add-on</TableHead>
              {PAYERS.map((p) => (
                <TableHead key={p.value} className="text-right">{p.label}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {current.length === 0 && (
              <TableRow>
                <TableCell colSpan={PAYERS.length + 1} className="py-8 text-center text-muted-foreground">
                  No rate is set yet. Without a rate, room rent cannot be worked out.
                </TableCell>
              </TableRow>
            )}
            {current.map(({ item, byPayer }) => (
              <TableRow key={item.value}>
                <TableCell className="font-medium">{item.label}</TableCell>
                {PAYERS.map((p) => (
                  <TableCell key={p.value} className="text-right tabular-nums">
                    {byPayer[p.value] ? formatRupees(byPayer[p.value].rate) : <span className="text-muted-foreground">—</span>}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <p className="text-xs text-muted-foreground">A dash means that payer has no rate of its own: it is charged the &ldquo;All patients&rdquo; rate.</p>
      </div>

      {bedRows.length > 0 && (
        <div className="flex flex-col gap-1">
          <h2 className="text-sm font-semibold">Bed-wise rates</h2>
          <ul className="flex flex-col divide-y rounded-md border text-sm">
            {bedRows.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-3 px-3 py-1.5">
                <span className="font-medium">{r.bedLabel}</span>
                <span className="text-muted-foreground">{LABELS.payer[r.payer]}</span>
                <span className="tabular-nums">{formatRupees(r.rate)}</span>
                <span className="text-xs text-muted-foreground">from {dmy(r.effectiveFrom)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-col gap-1">
        <h2 className="text-sm font-semibold">History (every rate that was set)</h2>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>From</TableHead>
              <TableHead>Item</TableHead>
              <TableHead>For</TableHead>
              <TableHead>Payer</TableHead>
              <TableHead className="text-right">Rate / day</TableHead>
              <TableHead className="max-md:hidden">Set by</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {[...rows].sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom) || b.id - a.id).map((r) => (
              <TableRow key={r.id}>
                <TableCell>{dmy(r.effectiveFrom)}</TableCell>
                <TableCell>{ITEM_LABELS[r.itemCode] ?? r.itemCode}</TableCell>
                <TableCell>{r.bedLabel ?? "Whole category"}</TableCell>
                <TableCell>{LABELS.payer[r.payer]}</TableCell>
                <TableCell className="text-right tabular-nums">{formatRupees(r.rate)}</TableCell>
                <TableCell className="text-xs max-md:hidden">{r.createdByName}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {adding && <AddRateDialog beds={beds} today={today} onClose={() => setAdding(false)} />}
    </div>
  );
}
